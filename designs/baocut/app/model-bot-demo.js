/* BaoCut 原型 — Bots 的演示数据（docs/design/bots/bots-design.md §11）
   window.BC_BOT_DEMO。无 React、无 DOM；只在 App 入口加载。时间相对 `now` 生成；演示文字不出现真实品牌名。

   七个内置 bot 里用过五个（长视频切短片与会议纪要是在「添加 bot」里手动启用的），另有一个在对话里建的和一个归档的，每个在用的都带一段示例对话；
   凑齐侧栏的三种行尾标记、两份模型的几种写法与任务智能体没装的情况。第一次打开时的样子（只有默认启用的三个，一个都没用过）在右下角
   「原型」开关里切，等于地址的 hash 前加 `?bots=new`。 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;
  const S = () => root.BC_BOTS;

  /** bot 自己建的作品项目：并进 Home 的项目表（apprail-store.jsx），「项目」段不列它。 */
  const dirs = [{id: 'dbot-subtitle', name: '字幕翻译', path: '~/BaoCut/字幕翻译/', mtime: 26, createdByBot: true}];

  const CUT_NOTES = [
    '# 第 12 期 · 剪辑说明',
    '原片 42 分钟，粗剪后 11 分 40 秒。保留三段演示，按「问题 → 演示 → 小结」重排了章节。',
    '## 删掉的',
    '- 61 处口误和超过 1.5 秒的停顿',
    '- 开头 2 分钟的调试麦克风',
    '- 第三段演示里重复的一次导出',
    '## 要你看的',
    '- 06:12 第二段演示有一处画面跳切，可以补一个 0.3 秒的溶解',
    '- 09:40 的口播语速偏快，要不要放慢到 0.9 倍',
  ].join('\n');
  const SUB_CUES = [
    {t: '00:00:03', src: '这一期我们讲怎么把录屏剪成讲解视频。', dst: 'This episode covers turning a screen recording into an explainer.'},
    {t: '00:00:08', src: '先看原片：四十二分钟，有两个人在说话。', dst: 'First, the raw footage: 42 minutes, two speakers.'},
    {t: '00:00:14', src: '我们只留三段演示，其余的都可以删。', dst: 'We keep only the three demos; the rest can go.'},
    {t: '00:00:21', src: '转录好以后，口误和停顿会自动标出来。', dst: 'Once transcribed, slips and pauses are marked automatically.'},
    {t: '00:00:27', src: '你只要确认一遍，再按章节排好。', dst: 'You just confirm them, then arrange by chapter.'},
  ];
  /** 记忆的演示文本（bot-mode 需求 §11.7 的五节：目标、规则、人与对象、未了的事、已谈过）。 */
  const MEMORIES = {
    chan_main: ['## 目标', '- 每周一期产品讲解，周五前出粗剪', '## 规则', '- 成片控制在 12 分钟以内', '- 字幕中英双语，术语按词表', '## 人与对象',
      '- 嘉宾：产品经理小林，说话快，口误多', '## 未了的事', '- 第 12 期封面还没定', '## 已谈过', '- 第 11 期片头 8 秒的版本用户满意'].join('\n'),
    chan_subtitle: ['## 规则', '- 「local-first」一律译成「本地优先」', '- 说话人名字保留英文'].join('\n'),
    user: ['- 回复用中文，结论先说', '- 导出默认 1080p、H.264', '- 不要在晚上十点以后提醒'].join('\n'),
  };

  const SETUP = {'link-download': 'ready', transcription: 'ready', speech: 'paid', 'image-generation': 'missing', 'screen-recording': 'missing'};
  /** 第一次打开：默认 bot、字幕翻译与视频剪辑，都没用过，主频道也是空的。 */
  const fresh = () => ({channels: [{id: 'chan_main', kind: 'main', name: '通用助手', purpose: '', lastActivityAt: 0, unread: false}],
    items: [], timelines: {chan_main: []}, memories: {}, enabled: [...S().DEFAULT_ENABLED], setup: {...SETUP}});
  const isFresh = search => /[?&]bots=new(?:&|$)/.test(String(search || ''));

  /** 原型开关：'demo' 有示例对话，'new' 第一次用。换的时候整页重载，各处的演示数据从头来。 */
  const SCENARIOS = [{k: 'demo', label: '有示例对话'}, {k: 'new', label: '第一次用'}];
  const scenarioUrl = (href, k) => { const u = new URL(href); u.searchParams.delete('bots'); if (k === 'new') u.searchParams.set('bots', 'new'); u.hash = '#/bots'; return u.href; };

  function demo(now) {
    const m = n => now - n * 60000;
    const h = n => now - n * 3600000;
    const d = n => now - n * 86400000;
    const step = (text, state) => ({text, state});
    const user = (text, at, files) => ({kind: 'message', role: 'user', text, at, ...(files ? {files} : {})});
    const reply = (text, at, chips) => ({kind: 'message', role: 'assistant', text, at, ...(chips ? {chips} : {})});
    /** 说一件任务做好了的那句：下面放它的产物卡。 */
    const done = (id, text, at, chips) => ({...reply(text, at, chips), report: id});
    const card = workItemId => ({kind: 'work-item-ref', workItemId});
    const builtin = (defId, patch) => ({...S().channelFromDefinition(S().definition(defId), {id: patch.id, now: patch.createdAt}), ...patch});
    const custom = (driverId, model, effort) => ({kind: 'custom', driverId, model, effort});
    const def = {kind: 'default'};
    const EDIT = S().definition('video-edit');
    const NOTES = root.BC_BOT_SIM.RECIPES.notes;
    const WEEKLY = {name: '每周讲解', purpose: '每周一期产品讲解视频：粗剪、字幕和封面。\n预告 30 秒以内，竖版另出一版。', icon: 'Video', color: 'purple'};

    const channels = [
      builtin('general', {id: 'chan_main', lastActivityAt: m(4), createdAt: d(60)}),
      builtin('subtitle-translate', {id: 'chan_subtitle', lastActivityAt: m(2), createdAt: d(20), projectId: 'dbot-subtitle'}),
      /* 说明改过：旁边有「已修改」；两份模型各选各的；作品项目选了用户自己的那个 */
      builtin('video-edit', {id: 'chan_edit', lastActivityAt: m(9), createdAt: d(15), projectId: 'd6', purpose: `${EDIT.instructions}\n\n我的视频发在竖屏平台，默认剪成 9:16，不超过 90 秒。`,
        definition: {id: 'video-edit', version: EDIT.version, customized: ['purpose']}, agents: {coordinator: custom('claude', 'haiku', 'low'), threads: custom('claude', 'opus', 'high')}}),
      builtin('short-clips', {id: 'chan_shorts', lastActivityAt: h(3), createdAt: d(9), unread: true}),
      builtin('meeting-notes', {id: 'chan_notes', lastActivityAt: h(10), createdAt: d(6)}),
      /* 在通用助手的对话里建的：任务智能体没装，任务停在开工那一步 */
      {id: 'chan_weekly', kind: 'custom', ...WEEKLY, pinned: true, lastActivityAt: m(30), createdAt: d(30), unread: false,
        definition: null, agents: {coordinator: def, threads: custom('codex', null, 'mid')}, projectId: null},
      {id: 'chan_old', kind: 'custom', name: '旧版教程', purpose: '', archived: true, lastActivityAt: d(40), createdAt: d(90), unread: false, icon: 'Education', color: 'seafoam', definition: null, projectId: null},
    ];

    const blank = {steps: [], finishedSteps: [], outputs: [], updates: [], thread: []};
    const G = 'chan_main';
    const items = [
      // ---- 通用助手：一句话拆成三件 ----
      {...blank, id: 'wi_cut', channelId: G, title: '粗剪第 12 期讲解', status: 'active', owner: 'agent', active: {state: 'needsReview'}, priority: 'high', updatedAt: m(6),
        description: '把 42 分钟的录屏剪到 12 分钟以内，保留三段演示。', steps: [step('等你看粗剪', 'active')],
        finishedSteps: [{text: '转录全片', result: '42 分钟，2 位说话人', at: m(40)}, {text: '标出口误与停顿', result: '删掉 61 处', at: m(25)}, {text: '按章节重排', at: m(9)}],
        outputs: [{kind: 'video', label: '第 12 期 · 粗剪', at: m(6), project: 'p12'}, {kind: 'doc', label: '第 12 期 · 剪辑说明.md', at: m(7), body: CUT_NOTES}],
        updates: [{text: '粗剪好了，11 分 40 秒，等你看', by: 'agent', at: m(6)}],
        thread: [
          {role: 'user', text: '把第 12 期粗剪一下，控制在 12 分钟内', at: m(48)},
          {role: 'assistant', text: '先转录全片、标出口误和长停顿，再按三段演示重排。剪好了我在这里叫你。', at: m(47)},
          {role: 'assistant', text: '粗剪好了：11 分 40 秒，删了 61 处口误和停顿。第二段演示里有一处画面跳切，你看看要不要补一个转场。', at: m(6), outputs: [0, 1], chips: [{label: '看起来不错', recommended: true}, {label: '补一个转场'}]},
        ]},
      {...blank, id: 'wi_cover', channelId: G, title: '选第 12 期的封面', status: 'active', owner: 'agent', active: {state: 'needsInput'}, priority: 'medium', updatedAt: m(15),
        question: {text: '三张封面里用哪一张？', options: [{label: '第一张', description: '人物特写，标题在左'}, {label: '第二张', description: '产品界面截图'}, {label: '第三张', description: '纯文字'}], pick: 0},
        steps: [step('等你选封面', 'active')], finishedSteps: [{text: '从粗剪里挑出 3 帧', at: m(18)}], outputs: [{kind: 'image', label: '封面候选 3 张', at: m(15), images: ['人物特写，标题在左', '产品界面截图', '纯文字']}],
        thread: [{role: 'assistant', text: '挑了三张候选封面，你选一张，我再把标题排上去。', at: m(15), outputs: [0], chips: [{label: '第一张', recommended: true}, {label: '第二张'}, {label: '第三张'}]}]},
      {...blank, id: 'wi_sub', channelId: G, title: '给第 12 期配双语字幕', status: 'active', owner: 'agent', active: {state: 'working'}, priority: 'medium', updatedAt: m(3),
        steps: [step('翻译第 2 章', 'active'), step('校对术语', 'pending')], finishedSteps: [{text: '翻译第 1 章', at: m(8)}],
        outputs: [{kind: 'subtitle', label: '第 12 期 · 双语字幕（第 1 章）', at: m(8), cues: SUB_CUES}],
        thread: [{role: 'assistant', text: '在翻第 2 章，术语按你的词表来。', at: m(3)}]},
      {...blank, id: 'wi_review', channelId: G, title: '等同事确认第 11 期的数据', status: 'active', owner: 'user', active: {state: 'waitingOnOthers', reason: '同事周五回复'}, priority: 'medium', updatedAt: h(5)},
      {...blank, id: 'wi_script', channelId: G, title: '写第 13 期的提纲', status: 'upNext', owner: 'user', priority: 'high', updatedAt: h(4)},
      {...blank, id: 'wi_weekly', channelId: G, title: '每周汇总观看数据', status: 'scheduled', recurring: true, every: '每周一 09:00', owner: 'agent', priority: 'medium', updatedAt: d(1), startAt: now + 2 * 86400000},
      {...blank, id: 'wi_intro', channelId: G, title: '剪第 11 期的片头', status: 'resolved', owner: 'agent', resolution: {kind: 'done', at: d(1)}, priority: 'medium', updatedAt: d(1),
        outcome: '片头 8 秒，已放进时间线', outputs: [{kind: 'video', label: '第 11 期 · 片头', at: d(1), project: 'p14'}]},
      {...blank, id: 'wi_logo', channelId: G, title: '换掉片尾的旧标志', status: 'resolved', owner: 'user', resolution: {kind: 'dismissed', at: d(3)}, priority: 'low', updatedAt: d(3)},

      // ---- 字幕翻译：两个链接两件任务，一件做完、一件在做 ----
      {...blank, id: 'wi_tr_done', channelId: 'chan_subtitle', title: '双语字幕：Code & Wander 第 42 期', status: 'resolved', owner: 'agent', resolution: {kind: 'done', at: m(4)}, priority: 'medium', updatedAt: m(4),
        outcome: '双语字幕已放到画面上，译成简体中文',
        finishedSteps: [{text: '下载视频', result: '1080p，3 分 26 秒', at: m(24)}, {text: '转写', result: '英语，3 位说话人', at: m(20)}, {text: '润色转写', result: '统一了 4 处人名和术语', at: m(16)}, {text: '翻译成简体中文', result: '62 条', at: m(8)}, {text: '把双语字幕放到画面上', at: m(4)}],
        outputs: [{kind: 'video', label: 'Code & Wander 第 42 期 · 双语字幕', at: m(4), project: 'p7'}, {kind: 'file', label: '下载的原视频', at: m(24), path: '~/Downloads/code-wander-ep42-en.mp4'}],
        thread: [{role: 'user', text: 'https://codeandwander.example/42', at: m(26)},
          {role: 'assistant', text: '双语字幕做好了，译成简体中文，共 62 条。片名和人名我保留了英文。', at: m(4), outputs: [0, 1]}]},
      {...blank, id: 'wi_tr_work', channelId: 'chan_subtitle', title: '双语字幕：Code & Wander 第 43 期', status: 'active', owner: 'agent', active: {state: 'working'}, priority: 'medium', updatedAt: m(1),
        steps: [step('翻译成简体中文', 'active'), step('把双语字幕放到画面上', 'pending')],
        finishedSteps: [{text: '下载视频', result: '1080p，48 分 10 秒', at: m(19)}, {text: '转写', result: '英语，2 位说话人', at: m(9)}, {text: '润色转写', result: '统一了 11 处人名和术语', at: m(3)}],
        thread: [{role: 'user', text: 'https://codeandwander.example/43', at: m(26)}]},
      // 一个视频要几种语言：每种一件任务，合成一张进度卡；先做的那件下载、转写，其余的复制它的视频
      {...blank, id: 'wi_lang_en', channelId: 'chan_subtitle', title: '新版发布会 · 英语', batch: {id: 'batch_launch', index: 0, language: '英语', title: '新版发布会'}, status: 'resolved', owner: 'agent', resolution: {kind: 'done', at: m(40)}, priority: 'medium', updatedAt: m(40),
        outcome: '英语字幕已放到画面上',
        finishedSteps: [{text: '下载视频', result: '1080p，6 分 12 秒', at: m(66)}, {text: '转写', result: '中文，1 位说话人', at: m(55)}, {text: '翻译成英语', result: '96 条', at: m(40)}],
        outputs: [{kind: 'video', label: '新版发布会 · 英语', at: m(40), project: 'p7'}, {kind: 'file', label: '新版发布会.en.srt', at: m(40), path: '~/Downloads/launch.en.srt'}],
        thread: [{role: 'user', text: '出成英语、日语和西班牙语三个版本', at: m(70)}]},
      {...blank, id: 'wi_lang_ja', channelId: 'chan_subtitle', title: '新版发布会 · 日语', batch: {id: 'batch_launch', index: 1, language: '日语', title: '新版发布会'}, status: 'active', owner: 'agent', active: {state: 'working'}, priority: 'medium', updatedAt: m(1),
        steps: [step('翻译成日语', 'active'), step('把日语字幕放到画面上', 'pending')],
        finishedSteps: [{text: '复制英语版的视频和转写', at: m(38)}],
        thread: [{role: 'user', text: '出成英语、日语和西班牙语三个版本', at: m(70)}]},
      {...blank, id: 'wi_lang_es', channelId: 'chan_subtitle', title: '新版发布会 · 西班牙语', batch: {id: 'batch_launch', index: 2, language: '西班牙语', title: '新版发布会'}, status: 'upNext', owner: 'agent', priority: 'medium', updatedAt: m(1), description: '同时做的任务满了，前面的做完就开始',
        thread: [{role: 'user', text: '出成英语、日语和西班牙语三个版本', at: m(70)}]},

      // ---- 视频剪辑：等你看粗剪 ----
      {...blank, id: 'wi_vlog', channelId: 'chan_edit', title: '剪辑：周末露营 等 14 个素材', status: 'active', owner: 'agent', active: {state: 'needsReview'}, priority: 'medium', updatedAt: m(9),
        steps: [step('等你看粗剪', 'active')], finishedSteps: [{text: '看一遍素材', result: '14 段，共 31 分钟', at: m(50)}, {text: '挑出要留的段落', result: '留了 9 段', at: m(31)}, {text: '剪成粗剪并加字幕', at: m(24)}, {text: '按你说的改', result: '日出那段留 3 秒', at: m(9)}],
        outputs: [{kind: 'video', label: '周末露营 · 粗剪', at: m(9), project: 'p8'}],
        thread: [{role: 'assistant', text: '粗剪好了：竖屏，58 秒，9 段素材按时间排。开头用了日出那一段。', at: m(24), outputs: [0]},
          {role: 'user', text: '开头慢了点，日出那段留 3 秒就行', at: m(18)},
          {role: 'assistant', text: '改好了：日出那段留了 3 秒，全片 54 秒。', at: m(9), outputs: [0], chips: [{label: '看起来不错', recommended: true}, {label: '节奏再快一点'}]}]},

      // ---- 会议纪要：做完了，又追问过一句 ----
      {...blank, id: 'wi_notes', channelId: 'chan_notes', title: '会议纪要：新版试用讨论', status: 'resolved', owner: 'agent', resolution: {kind: 'done', at: h(21)}, priority: 'medium', updatedAt: h(21),
        outcome: NOTES.outcome(), finishedSteps: [{text: '转写', result: '52 分钟', at: h(22)}, {text: '分清谁在说话', result: '4 位，认出了 3 位的名字', at: h(22)}, {text: '用简体中文写纪要', at: h(21)}],
        outputs: NOTES.outputs().map(o => ({...o, at: h(21)})),
        thread: [{role: 'user', text: '把这场会整理成纪要，待办写清楚谁负责', at: h(23)}, {role: 'assistant', text: NOTES.report(), at: h(21), outputs: [0, 1]}]},

      // ---- 会议纪要：两件在做的时候退出了 BaoCut，等用户接着做 ----
      ...[['wi_notes_plan', '第四季度规划'], ['wi_notes_retro', '发布复盘']].map(([id, source]) => ({...blank, id, channelId: 'chan_notes', title: `会议纪要：${source}`, status: 'active', owner: 'agent',
        active: {state: 'blocked', code: 'interrupted', reason: '上次退出 BaoCut 时被打断'}, priority: 'medium', updatedAt: h(10),
        finishedSteps: [{text: '转写', result: '52 分钟', at: h(11)}], steps: ['分清谁在说话', '用简体中文写纪要', '列出待办'].map((text, n) => step(text, n ? 'pending' : 'active')),
        sim: {kind: 'notes', source, link: null, lang: '简体中文', saveDir: '~/Downloads', paidOk: [], approved: true}})),

      // ---- 长视频切短片：做完了还没看；原来选的模型不在了，按默认规则换过 ----
      {...blank, id: 'wi_short', channelId: 'chan_shorts', title: '切短片：科浪访谈 第 42 期', status: 'resolved', owner: 'agent', resolution: {kind: 'done', at: h(3)}, priority: 'medium', updatedAt: h(3),
        usedModel: 'Claude Code · Sonnet 5.6', outcome: '切了 3 支，都是竖屏、带字幕',
        finishedSteps: [{text: '转写', result: '58 分钟', at: h(4)}, {text: '找出能单独看的段落', result: '挑了 3 段', at: h(4)}, {text: '剪成竖屏并加字幕', at: h(3)}],
        outputs: [{kind: 'video', label: '第 1 支 · 为什么放在本机做', at: h(3), project: 'p12'}, {kind: 'video', label: '第 2 支 · 嘉宾最意外的一次', at: h(3), project: 'p14'}, {kind: 'video', label: '第 3 支 · 一句话讲清渲染', at: h(3), project: 'p5'}]},

      // ---- 每周讲解：指定的 Agent 没装，任务停下；带 sim，换好 Agent 后能接着做 ----
      {...blank, id: 'wi_clip', channelId: 'chan_weekly', title: '剪第 12 期的预告', status: 'active', owner: 'agent', active: {state: 'blocked', reason: 'Codex CLI 没有安装'}, fix: {id: 'bot-settings', label: '打开 bot 设置'}, priority: 'medium', updatedAt: m(30),
        steps: ['看一遍素材', '挑出要留的段落', '剪成 30 秒预告'].map((text, n) => step(text, n ? 'pending' : 'active')),
        sim: {kind: 'edit', source: '第 12 期的预告', link: null, lang: '简体中文', saveDir: '~/Downloads', paidOk: [], approved: true}},
    ];

    const timelines = {
      chan_main: [
        user('帮我建一个 bot，每周做一期产品讲解视频：粗剪、字幕和封面，预告 30 秒以内。', d(30)),
        reply('起草好了，名称和说明都在下面。合适就点「建立」。', d(30)),
        {kind: 'proposal', id: 'prop_weekly', status: 'accepted', resultId: 'chan_weekly', agents: null, proposal: {type: 'channel', brief: WEEKLY.purpose, scene: null, ...WEEKLY}},
        user('第 11 期的片头太长了，重新剪一个 10 秒以内的', d(1)),
        reply('好，开始做了，做好在这里告诉你。', d(1)),
        card('wi_intro'),
        done('wi_intro', '片头剪好了，8 秒，已经放进第 11 期的时间线。', d(1)),
        user('以后每周一汇总一下上周的观看数据', d(1)),
        reply('好，定在每周一早上，汇总好发在这里。要改时间，在右边的「定时」里改。', d(1)),
        card('wi_weekly'),
        user('把第 12 期粗剪一下，控制在 12 分钟内；顺便配上双语字幕，再挑几张封面给我选。', m(50)),
        reply('好，分成三件事做：粗剪、双语字幕、封面候选。做完或者要你决定的时候，会在这里告诉你。', m(49)),
        card('wi_cut'), card('wi_sub'), card('wi_cover'),
        {kind: 'relay', direction: 'report', workItemId: 'wi_cut', text: '粗剪好了，11 分 40 秒，删了 61 处口误和停顿。\n第二段演示里有一处画面跳切。', rules: ['口误和超过 1 秒的停顿都剪掉'], cited: [{author: 'user', text: '控制在 12 分钟内'}]},
        reply('粗剪好了，等你看一眼；封面也挑好了三张。字幕还在翻第 2 章。', m(5), [{label: '先选封面', recommended: true}, {label: '字幕好了再叫我'}]),
      ],
      chan_subtitle: [
        user('https://example.com/launch 出成英语、日语和西班牙语三个版本', m(70)),
        reply('开始了，三种语言各出一部。', m(70)),
        card('wi_lang_en'), card('wi_lang_ja'), card('wi_lang_es'),
        done('wi_lang_en', '英语版做好了，96 条字幕，已经放到画面上。', m(40)),
        user('https://codeandwander.example/42\nhttps://codeandwander.example/43', m(26)),
        reply('2 个分开做，每个一件任务，做好一个告诉你一个。', m(26)),
        card('wi_tr_done'), card('wi_tr_work'),
        done('wi_tr_done', '第 42 期的双语字幕做好了，译成简体中文，共 62 条。可以直接打开视频看、改字幕；要字幕文件或成片，跟我说一声。', m(4)),
      ],
      chan_edit: [
        user('这个文件夹是周末露营拍的，剪成一条 vlog', m(55), ['周末露营']),
        reply('收到，先看一遍素材，剪好粗剪叫你。', m(55)),
        card('wi_vlog'),
        done('wi_vlog', '粗剪好了，竖屏，58 秒。时长和配乐你没说，我定了一分钟以内、轻快一点的节奏。', m(24)),
        user('开头慢了点，日出那段留 3 秒就行', m(18)),
        reply('好，在「剪辑：周末露营 等 14 个素材」上改，改好告诉你。', m(18)),
        done('wi_vlog', '改好了：日出那段留了 3 秒，全片 54 秒。', m(9), [{label: '看起来不错', recommended: true}, {label: '节奏再快一点'}]),
      ],
      chan_shorts: [
        user('从科浪访谈第 42 期里切 3 支竖屏短视频', h(5)),
        reply('好，开始做了，做好在这里告诉你。', h(5)),
        card('wi_short'),
        done('wi_short', '切好了 3 支：第 1 支讲为什么放在本机做（原片 04:12），第 2 支是嘉宾最意外的一次（18:30），第 3 支一句话讲清渲染（41:05）。', h(3)),
      ],
      chan_notes: [
        user('把这场会整理成纪要，待办写清楚谁负责', h(23), ['新版试用讨论.m4a']),
        reply('好，开始做了，做好在这里告诉你。', h(23)),
        card('wi_notes'),
        done('wi_notes', NOTES.report(), h(21)),
        user('没定的那个问题是什么？', h(20)),
        reply('试用期间收到的意见由谁汇总，42:00 提到的，当时没有人接。要不要我把它加进下次会的议题？', h(20)),
        user('这两场也各整理一份', h(11), ['第四季度规划.m4a', '发布复盘.m4a']),
        reply('好，两份一起做，做好在这里告诉你。', h(11)),
        card('wi_notes_plan'),
        card('wi_notes_retro'),
      ],
      chan_weekly: [
        user('这周的预告也剪一下，30 秒以内', m(31)),
        reply('好，开始做了，做好在这里告诉你。', m(31)),
        card('wi_clip'),
        reply('「剪第 12 期的预告」停下了：Codex CLI 没有安装。打开这个任务可以给它换一个 Agent；弄好原来的就点「重试」。', m(30)),
      ],
      chan_old: [],
    };
    return {channels, items, timelines, memories: {...MEMORIES}, enabled: [...S().DEFAULT_ENABLED, 'short-clips', 'meeting-notes'], setup: {...SETUP}};
  }

  root.BC_BOT_DEMO = {dirs, demo, fresh, isFresh, SCENARIOS, scenarioUrl};
})();
