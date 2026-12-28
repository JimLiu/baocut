/* BaoCut 原型 — bot 假装干活：一句话落成几件任务、每件任务一步步往下走（docs/design/bots/bots-design.md §5、§8、§9、§10.3）
   window.BC_BOT_SIM。无 React、无 DOM；只在 App 入口加载。真实实现里这些由协调者与任务智能体决定，原型只按关键词挑一套步骤。

   任务带一个 `sim`：{kind, source, link, lang, given: 录屏任务给了录好的文件, paidOk: [准过付费的准备项], approved: 方案点过头, recorded: 录完了}。
   录屏任务等你录的时候多一个 `recording`：录制卡（new-recording.jsx 的 RecordingCard）要的请求，录完由 page-bot-store.jsx 报回来（recordingDone）。
   没有 sim 的任务（演示数据里大部分）不会自己动。 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;

  // ---- 从一句话里拆输入 ----

  const LINK = /https?:\/\/[^\s，。；、）)」】]+/g;
  const linksOf = text => [...new Set(String(text || '').match(LINK) || [])];
  /** 链接在标题里的写法：去掉协议与 www，最多 32 个字。 */
  const shortLink = url => { const s = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''); return s.length > 32 ? s.slice(0, 31) + '…' : s; };
  const baseName = path => String(path).split('/').pop().replace(/\.[^.]+$/, '');
  /** 去掉链接后剩下的话。 */
  const wordsOf = text => String(text || '').replace(LINK, '').replace(/[：:\s]+$/, '').trim();

  // ---- 各类活的步骤 ----

  /** 一步：{text, need?（要用到的准备项）, ask?（做到这步先问）, link?（只有给链接时才有这步）, record?（等用户录，给了文件就没有这步）, result}。文字可以是 (sim) => string。 */
  const CUT_NOTES = [
    '# 剪辑说明', '原片 42 分钟，粗剪后 11 分 40 秒。', '## 我定的', '- 横屏，不加片头', '- 保留三段演示，按「问题 → 演示 → 小结」排', '## 删掉的', '- 61 处口癖和超过 1.5 秒的停顿', '- 开头 2 分钟的调试麦克风',
  ].join('\n');
  const PUBLISH_DOC = [
    '# 发布文案', '## 标题', '- 推荐：把 42 分钟的录屏剪到 12 分钟，我做了三件事', '- 录屏太长没人看？先删这三种内容', '- 一个人也能做的讲解视频流程', '- 剪录屏，先别急着打开时间线', '- 从录屏到讲解视频：完整过一遍',
    '## 简介', '看完你能照着把自己的录屏剪成一条讲解视频：哪些该删，三段演示怎么排，字幕什么时候加。', '## 章节', '- 00:00 为什么要剪', '- 01:20 先删什么', '- 05:40 重排三段演示', '- 09:10 加字幕',
  ].join('\n');
  const MEETING_NOTES = [
    '# 会议纪要', '这次会定了新版先给老用户试两周，再决定要不要全部放开。', '## 决定', '- 新版先给老用户试两周（08:20）', '- 帮助文档和新版一起上线（19:45）', '- 旧的导入方式再留一个版本（31:10）',
    '## 待办', '- 小林：整理试用名单，周三前（10:05）', '- 阿哲：补完导入的帮助文档，周五前（21:30）', '- 说话人 1：查清两次导入失败的原因，没有说期限（33:40）', '- 约下次开会的时间，没有说由谁来约（50:15）',
    '## 还没定的问题', '- 试用期间收到的意见由谁汇总（42:00）', '## 讨论要点', '- 老用户最担心的是原来的文件打不开（05:30）', '- 导入失败都出在很大的文件上（32:15）',
  ].join('\n');
  const MEETING_TRANSCRIPT = [
    '# 文稿', '- 05:30 小林：来问的人大多在问一件事，换了新版，原来的文件还能不能打开。', '- 08:20 阿哲：那就先给老用户试两周，没有大问题再放开。', '- 10:05 小林：名单我来整理，周三前给大家。',
    '- 32:15 说话人 1：两次失败都是很大的文件，小文件没有出过问题。', '- 42:00 小林：试用的时候意见会很多，谁来汇总？',
  ].join('\n');
  const RECIPES = {
    subtitles: {
      title: s => `双语字幕：${s.source}`,
      steps: [{text: '下载视频', link: true, need: 'link-download', result: '1080p，12 分 08 秒'}, {text: '转写', need: 'transcription', result: '英语，1 位说话人'}, {text: '润色转写', result: '统一了 6 处人名和术语'},
        {text: s => `翻译成${s.lang}`, result: '186 条'}, {text: '把双语字幕放到画面上'}],
      outputs: s => [{kind: 'video', label: `${s.source} · 双语字幕`, project: 'p7'}, ...(s.link ? [{kind: 'file', label: '下载的原视频', path: `${s.saveDir}/${s.file}.mp4`}] : [])],
      outcome: s => `双语字幕已放到画面上，译成${s.lang}`,
      report: s => `「${s.source}」的双语字幕做好了，译成${s.lang}。可以直接打开视频看、改字幕${s.exports ? '。' : '；要字幕文件或成片，跟我说一声。'}`,
      makesVideo: true,
    },
    edit: {
      title: s => `剪辑：${s.source}`,
      steps: [{text: '下载视频', link: true, need: 'link-download'}, {text: '看一遍素材', result: '共 42 分钟'}, {text: '转写说话的部分', need: 'transcription', result: '2 位说话人'}, {text: '挑出要留的段落', result: '删掉 61 处口癖和停顿'}, {text: '剪成粗剪'}, {text: '加字幕'}],
      outputs: s => [{kind: 'video', label: `${s.source} · 粗剪`, project: 'p8'}, {kind: 'doc', label: '剪辑说明.md', body: CUT_NOTES}],
      outcome: () => '粗剪 11 分 40 秒',
      report: () => '粗剪好了，11 分 40 秒。画幅和时长你没说，我定了横屏、12 分钟以内。看完告诉我哪里要改，我在同一个视频上改。',
      makesVideo: true,
    },
    shorts: {
      title: s => `切短片：${s.source}`,
      steps: [{text: '下载视频', link: true, need: 'link-download'}, {text: '转写', need: 'transcription', result: '58 分钟'}, {text: '找出能单独看的段落', result: '挑了 3 段'}, {text: '剪成竖屏并加字幕'}],
      outputs: () => [{kind: 'video', label: '第 1 支 · 为什么放在本机做', project: 'p12'}, {kind: 'video', label: '第 2 支 · 嘉宾最意外的一次', project: 'p14'}, {kind: 'video', label: '第 3 支 · 一句话讲清渲染', project: 'p5'}],
      outcome: () => '切了 3 支，都是竖屏、带字幕',
      report: () => '切好了 3 支：第 1 支讲为什么放在本机做（原片 04:12），第 2 支是嘉宾最意外的一次（18:30），第 3 支一句话讲清渲染（41:05）。',
      makesVideo: true,
    },
    notes: {
      title: s => `会议纪要：${s.source}`,
      steps: [{text: '下载录像', link: true, need: 'link-download'}, {text: '转写', need: 'transcription', result: '52 分钟'}, {text: '分清谁在说话', result: '4 位，认出了 3 位的名字'}, {text: s => `用${s.lang}写纪要`}],
      outputs: () => [{kind: 'doc', label: '会议纪要.md', body: MEETING_NOTES}, {kind: 'doc', label: '文稿.md', body: MEETING_TRANSCRIPT}],
      outcome: () => '定了 3 件事，4 项待办，1 个问题没定',
      report: () => '纪要写好了：定了 3 件事，4 项待办，1 个问题没定。有 1 项待办没说谁负责，我照实写了；「说话人 1」没听出名字，告诉我是谁我就改过来。',
    },
    record: {
      title: s => `${s.given ? '剪录屏' : '录屏'}：${s.source}`,
      steps: [{text: '等你录制', record: true, need: 'screen-recording'}, {text: '转写', need: 'transcription'}, {text: '剪掉口误、停顿和等加载的空档', result: '剪掉 9 处'}, {text: '检查放大的位置', result: '改了 2 处'}, {text: '加字幕'}],
      outputs: s => [{kind: 'video', label: s.source, project: 'p17'}],
      outcome: () => '剪好了，带放大和字幕',
      report: s => `「${s.source}」剪好了：剪掉 9 处口误和空档，改了 2 处放大，加了字幕。01:12 的画面里露出了一个邮箱地址，要不要遮住你来定。`,
      makesVideo: true,
    },
    make: {
      title: s => `做视频：${s.source}`,
      steps: [{text: '定方案', ask: {text: '方案：讲给第一次听说的人；核心一句话是「先看结果，再讲原理」；三段，约 2 分钟，横屏。这样做可以吗？', options: [{label: '就这样做'}, {label: '改短到 1 分钟'}]}},
        {text: '写旁白', result: '约 420 字'}, {text: '配音', need: 'speech'}, {text: '画插图', need: 'image-generation'}, {text: '把旁白和画面排成视频'}],
      outputs: s => [{kind: 'video', label: s.source, project: 'p15'}],
      outcome: () => '约 2 分钟，带旁白和画面',
      report: s => `「${s.source}」做好了，约 2 分钟。引用的数字都在视频说明里写了出处。`,
      makesVideo: true,
    },
    publish: {
      title: s => `发布文案：${s.source}`,
      steps: [{text: '下载视频', link: true, need: 'link-download'}, {text: '转写并读完文稿', need: 'transcription'}, {text: '写标题和简介'}, {text: '分章节'}, {text: '出两个封面方案'}],
      outputs: () => [{kind: 'doc', label: '发布文案.md', body: PUBLISH_DOC}, {kind: 'image', label: '封面方案 2 个', images: ['大字「42 分钟 → 12 分钟」，用 05:40 那一帧', '大字「先删这三种」，用 01:20 那一帧']}],
      outcome: () => '5 个标题、一段简介、4 个章节、2 个封面方案',
      report: () => '写好了：5 个标题（最推荐第一个，它把结果说在前面）、一段简介、4 个章节和 2 个封面方案。',
    },
    export: {
      title: () => '导出成片和字幕文件',
      steps: [{text: '导出视频'}, {text: '导出字幕文件'}],
      outputs: s => [{kind: 'file', label: '成片.mp4', path: `${s.saveDir}/成片.mp4`}, {kind: 'file', label: '双语字幕.srt', path: `${s.saveDir}/双语字幕.srt`}],
      outcome: () => '导出到了默认保存位置',
      report: s => `导出好了，成片和字幕文件都在 ${s.saveDir}。`,
    },
    general: {
      title: s => s.source,
      steps: [{text: '看清楚要做什么'}, {text: '动手做'}, {text: '检查一遍'}],
      outputs: s => [{kind: 'doc', label: '结果.md', body: `# ${s.source}\n原型里智能体不会真的干活，这里会是它交出来的东西。`}],
      outcome: () => '做完了',
      report: s => `「${s.source}」做完了，结果在任务里。`,
    },
    revise: {
      title: s => s.source,
      steps: [{text: '按你说的改'}],
      outputs: () => [],
      outcome: () => '按你的意见改好了',
      report: s => `「${s.source}」改好了，还是同一个视频，打开就能看到。`,
    },
  };
  const BY_DEFINITION = {'subtitle-translate': 'subtitles', 'video-edit': 'edit', 'short-clips': 'shorts', 'video-maker': 'make', 'meeting-notes': 'notes', 'screen-recording': 'record'};
  const say = (v, s) => (typeof v === 'function' ? v(s) : v);

  /** 用户在话里点名要的目标语言（「译成日语」）；没点名是 null，按 bot 的输出语言。 */
  const askedLanguage = text => (/(?:翻?译成|翻成)\s*([\u4e00-\u9fff]{1,5}?[语文])/.exec(wordsOf(text)) || [])[1] || null;
  /** 不导出，除非用户要求（§8）：话里提到这些才算要求。 */
  const EXPORT = /导出|成片|字幕文件|srt/i;

  /** 话里在说「帮我录」，不是在说一段已经录好的东西。 */
  const RECORD = /^录(?!音|像)|帮我录|录一?[段个下]|录(我的|整个)?屏幕/;
  /** 只说了怎么录、没说录什么的那些词；全去掉以后剩下的就是要录的内容。 */
  const RECORD_FILLER = /^(请|麻烦|改成|换成|只|不要|帮我|我想|我要|来|先|录制|录屏|录|一?[段个下]|我的?|整个?|电脑|屏幕|屏|窗口|区域|视频|加上?|和|摄像头|麦克风|系统声音|不要声音|讲一下|讲讲|讲|演示一下|演示|吧|[，,、。：:\s])+/;
  const recordTopic = words => words.replace(RECORD_FILLER, '').split(/[。；;\n]/)[0].trim();
  const RECORD_SETTING = /窗口|区域|屏幕|摄像头|露脸|出镜|麦克风|声音/;
  /** 录制启动器预先填什么（§10.4）：没说的按默认——主屏幕、系统默认麦克风、光标另画、不录键盘；`base` 是这次改动之前的。 */
  function recordingRequest(words, base = {source: 'display', camera: 'none', mic: 'default', system: false, cursor: 'separate'}) {
    const no = what => new RegExp(`(不要|不录|不用|没有|去掉)(${what})`).test(words);
    return {...base,
      source: /窗口/.test(words) ? 'window' : /区域/.test(words) ? 'area' : /屏幕/.test(words) ? 'display' : base.source,
      camera: no('摄像头') ? 'none' : /摄像头|露脸|出镜/.test(words) ? 'c1' : base.camera,
      mic: no('声音|麦克风') ? 'none' : /麦克风/.test(words) ? 'default' : base.mic,
      system: no('系统声音') ? false : /系统声音|电脑(里的?)?声音/.test(words) || base.system};
  }
  const describeRecording = r => [{window: '一个窗口', area: '一个区域', display: '主屏幕'}[r.source], r.camera === 'none' ? null : '摄像头', r.mic === 'none' ? null : '麦克风', r.system ? '系统声音' : null].filter(Boolean).join('加');

  /** 通用助手与自己建的 bot 按话里的词挑；挑不出来是 null。 */
  function kindOf(words) {
    if (RECORD.test(words)) return 'record';
    if (/会议|开会|纪要/.test(words)) return 'notes';
    if (/标题|简介|封面|章节|发布文案/.test(words)) return 'publish';
    if (/短视频|短片|切条|竖屏|竖版/.test(words)) return 'shorts';
    if (/字幕|翻译|双语/.test(words)) return 'subtitles';
    if (/剪|vlog/i.test(words)) return 'edit';
    if (/做成视频|讲清楚|讲解视频|做一条视频|做个视频/.test(words)) return 'make';
    return null;
  }

  const ASK_SOURCE = {
    subtitles: '把视频链接贴过来，或者把视频文件拖进来，我就开始做双语字幕。', edit: '把素材拖进来（文件或整个文件夹），再说一句想要什么样的。',
    shorts: '把长视频的链接贴过来，或者把文件拖进来。', notes: '把会议的录音或录像拖进来，或者贴一个链接。', record: '要录什么？说一句讲什么，再说录整个屏幕还是一个窗口。', publish: '是哪个视频？贴链接，或者把文件拖进来。',
  };
  const MULTI_CHIPS = [{label: '做成双语字幕', recommended: true}, {label: '切成短视频'}, {label: '写发布文案'}];

  const SAME_MEETING = [{label: '同一场会，合成一份', recommended: true}, {label: '不是，分开写'}];
  const merged = (sources, unit) => (sources.length > 1 ? {source: `${sources[0].source} 等 ${sources.length} 个${unit}`, link: sources[0].link} : sources[0]);

  /**
   * 用户说了一句话，落成什么：{works: [{kind, source, link}], say} 开几件任务并回一句，或 {works: [], say, chips, keep} 只回一句。
   * `keep` 是还没说要做成什么的链接与文件，下一句接着用。一条消息里几个链接（或几个文件）就是几件任务；剪辑与录屏合在一起剪，几段会议录音先问是不是同一场。
   */
  function intake({definitionId, text, files, keep, hasVideo}) {
    const own = [...linksOf(text).map(url => ({link: url, source: shortLink(url)})), ...(files || []).map(f => ({link: null, source: baseName(f)}))];
    const sources = own.length ? own : keep || [];
    const words = wordsOf(text);
    if (!own.length && hasVideo && EXPORT.test(words) && !RECORD.test(words)) return {works: [{kind: 'export', source: words, link: null}], say: '好，现在导出。'};
    const fixed = BY_DEFINITION[definitionId] || null;
    const kind = fixed || kindOf(words);
    if (!kind) {
      if (sources.length && !words) return {works: [], say: `收到${sources.length > 1 ? `这 ${sources.length} 个` : ''}。要做成什么？`, chips: MULTI_CHIPS, keep: sources};
      if (!sources.length && /[?？]$/.test(words)) return {works: [], say: '这种问题会直接在这里回答，不开任务。（原型里智能体不会真的回答。）'};
      return {works: [{kind: 'general', source: clip(words || sources[0].source), link: null}], say: '好，开始做了，做好在这里告诉你。'};
    }
    if (kind === 'make') return {works: [{kind, source: clip(words || (sources[0] || {}).source || '新视频'), link: null}], say: '先想一个方案，你点头了再做。'};
    if (kind === 'record') {
      if (sources.length) return {works: [{kind, ...merged(sources, '文件'), given: true}], say: '收到录好的，直接开始剪，剪好叫你。'};
      const topic = recordTopic(words);
      return topic ? {works: [{kind, source: clip(topic), link: null}], say: '好，录制启动器我来填，开始由你按。'} : {works: [], say: ASK_SOURCE.record};
    }
    if (!sources.length) return {works: [], say: ASK_SOURCE[kind]};
    if (kind === 'notes' && sources.length > 1 && !/不是|分开|各写/.test(words)) {
      if (!/同一场|合成|一份/.test(words)) return {works: [], say: `收到 ${sources.length} 段。是同一场会吗？`, chips: SAME_MEETING, keep: sources};
      return {works: [{kind, ...merged(sources, '文件')}], say: '好，合成一份，写好在这里告诉你。'};
    }
    if (kind === 'edit') return {works: [{kind, ...merged(sources, '素材')}], say: '收到，先看一遍素材，剪好粗剪叫你。'};
    return {works: sources.map(s => ({kind, ...s})), say: sources.length > 1 ? `${sources.length} 个分开做，每个一件任务，做好一个告诉你一个。` : '开始做了，做好在这里告诉你。'};
  }
  const clip = s => (s.length > 28 ? s.slice(0, 27) + '…' : s);

  /** 把一件活写成任务。 */
  function startWork(work, {id, channelId, lang, saveDir, now, text}) {
    const recipe = RECIPES[work.kind];
    const words = wordsOf(text);
    // 「录一段怎么导出」说的是录什么，不是要导出
    const exports = !!recipe.makesVideo && (work.kind === 'record' ? /导出成片|字幕文件|srt/i : EXPORT).test(words);
    const sim = {kind: work.kind, source: work.source, link: work.link || null, given: !!work.given, ...(work.kind === 'record' && !work.given ? {request: recordingRequest(words)} : {}), file: work.link ? work.source.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'video' : null, lang: askedLanguage(text) || lang, saveDir, exports, paidOk: [], approved: false};
    const steps = [...recipe.steps, ...(exports ? [{text: '导出成片和字幕文件'}] : [])].filter(s => (!s.link || sim.link) && (!s.record || !sim.given))
      .map((s, n) => ({text: say(s.text, sim), state: n ? 'pending' : 'active', need: s.need || null, ask: s.ask || null, record: !!s.record, result: s.result || null}));
    return {id, channelId, title: recipe.title(sim), status: 'active', owner: 'agent', active: {state: 'working'}, priority: 'medium', updatedAt: now, steps, finishedSteps: [], outputs: [], updates: [],
      thread: text ? [{role: 'user', text, at: now}] : [], sim};
  }

  // ---- 往下走一步 ----

  const NEED_STOP = {
    'link-download': {reason: '下载视频链接要用的组件还没装', fix: {id: 'setup', need: 'link-download', label: '安装'}},
    transcription: {reason: '还没有可用的转写模型', fix: {id: 'setup', need: 'transcription', label: '下载模型'}},
    'screen-recording': {reason: '还没有允许 BaoCut 录制屏幕', fix: {id: 'setup', need: 'screen-recording', label: '去允许'}},
    speech: {reason: '还没有可用的配音模型', fix: {id: 'setup', need: 'speech', label: '下载模型'}},
    'image-generation': {reason: '还没有接上能生成图片的服务', fix: {id: 'setup', need: 'image-generation', label: '去设置'}},
  };
  const PAID = {speech: '配音要用付费服务，这条约 2 分钟。要继续吗？', 'image-generation': '画插图要用付费服务，大约 6 张。要继续吗？'};
  const STOP_LABEL = '先停下';
  const reportOf = sim => RECIPES[sim.kind].report(sim) + (sim.exports ? `成片和字幕文件也导出了，在 ${sim.saveDir}。` : '');

  const stop = (item, now, reason, fix) => ({...item, updatedAt: now, active: {state: 'blocked', reason}, fix: fix || null});

  /**
   * 工作中的任务往下走一步（原型每两秒一次）。env：{setup, problem（任务智能体用不了时的说明）, usedModel（按默认规则换过模型时的名字）}。
   * 缺准备项就停下并带上能点的按钮；要花钱、要点头的先问；做完写结论与产物。没有 sim 或不在工作中的原样返回。
   */
  function advance(item, env, now) {
    if (!item.sim || item.status !== 'active' || (item.active && item.active.state !== 'working')) return item;
    if (env.problem) return stop(item, now, env.problem, root.BC_BOTS.AGENT_STOP);
    const at = item.steps.findIndex(s => s.state === 'active');
    const step = item.steps[at];
    const need = step && step.need;
    const state = need ? (env.setup || {})[need] : 'ready';
    if (need && (!state || state === 'missing')) return stop(item, now, NEED_STOP[need].reason, NEED_STOP[need].fix);
    if (need && state === 'paid' && !item.sim.paidOk.includes(need)) {
      return {...item, updatedAt: now, active: {state: 'needsInput'}, question: {text: PAID[need] || '这一步要花钱，要继续吗？', options: [{label: '继续'}, {label: STOP_LABEL}], pick: 0, paid: need}};
    }
    if (step && step.ask && !item.sim.approved) return {...item, updatedAt: now, active: {state: 'needsInput'}, question: {...step.ask, pick: 0}};
    // 等用户按「开始录制」：这一下就是批准（§10.4）。取消过再来是一次新的请求
    if (step && step.record && !item.sim.recorded) {
      const takes = (item.sim.takes || 0) + 1;
      return {...item, updatedAt: now, active: {state: 'needsInput'}, sim: {...item.sim, takes}, recording: {id: `${item.id}-take-${takes}`, project: 'p17', dir: env.projectId || null, note: item.sim.source, ...item.sim.request}};
    }
    const finished = step ? [...item.finishedSteps, {text: step.text, ...(step.result ? {result: step.result} : {}), at: now}] : item.finishedSteps;
    const rest = item.steps.slice(at + 1).map((s, n) => (n ? s : {...s, state: 'active'}));
    const next = {...item, updatedAt: now, fix: null, steps: rest, finishedSteps: finished, ...(env.usedModel ? {usedModel: env.usedModel} : {})};
    if (rest.length) return next;
    const recipe = RECIPES[item.sim.kind];
    const outputs = [...item.outputs, ...recipe.outputs(item.sim), ...(item.sim.exports ? RECIPES.export.outputs(item.sim) : [])].map((o, n) => (n < item.outputs.length ? o : {...o, at: now}));
    return {...next, status: 'resolved', active: undefined, resolution: {kind: 'done', at: now}, outcome: recipe.outcome(item.sim), outputs,
      thread: [...(item.thread || []), {role: 'assistant', text: reportOf(item.sim), at: now, outputs: outputs.map((_, n) => n)}]};
  }

  /** 任务停下、要问或做完时，在对话里告诉用户的那句；没有变化是 null。 */
  function announce(before, after) {
    if (before === after || !after.sim) return null;
    if (after.status === 'resolved' && before.status !== 'resolved') return {text: reportOf(after.sim), report: after.id};
    const state = after.active && after.active.state;
    if (state === (before.active && before.active.state)) return null;
    // 缺准备项的弄好后自己接着做；Agent 用不了的在任务里换一个，或弄好它再点「重试」；用户叫停、取消录制的点「接着做」
    const then = !after.fix ? '想继续就点「接着做」。' : after.fix.need ? '处理好以后它会接着做。' : '打开这个任务可以给它换一个 Agent；弄好原来的就点「重试」。';
    if (state === 'blocked') return {text: `「${after.title}」停下了：${after.active.reason}。${then}`};
    if (state === 'needsInput' && after.recording) return {text: `录制启动器填好了：${describeRecording(after.recording)}，不录键盘。核对一下，准备好了按「开始录制」；录完按停止，我接着剪。`};
    if (state === 'needsInput') return {text: after.question.text, chips: after.question.options.map((o, n) => ({label: o.label, recommended: n === 0})), workItemId: after.id};
    return null;
  }

  /** 看过产物后说「可以」的那几句：任务就算做完，不再开工。 */
  const APPROVE = ['看起来不错', '可以', '就这样'];

  /** 用户回答一件任务：准了付费或方案就接着做，叫停就停下；看过产物点头就完成；别的话都当成修改意见再做一轮。 */
  function answer(item, text, now) {
    const q = item.question;
    const said = {...item, question: undefined, updatedAt: now, thread: [...(item.thread || []), {role: 'user', text, at: now}]};
    if (item.status === 'active' && item.active && item.active.state === 'needsReview' && APPROVE.includes(text)) {
      return {...said, status: 'resolved', active: undefined, steps: [], resolution: {kind: 'done', at: now}, outcome: item.outcome || '你看过了，可以'};
    }
    if (q && q.paid && text === STOP_LABEL) return stop(said, now, '你停下了这个任务');
    if (q && item.sim) return {...said, active: {state: 'working'}, sim: {...item.sim, ...(q.paid ? {paidOk: [...item.sim.paidOk, q.paid]} : {approved: true})}};
    // 还没开始录就改主意：按新说的重新填一遍录制启动器
    if (item.recording) return {...said, recording: undefined, active: {state: 'working'}, sim: {...item.sim, request: recordingRequest(wordsOf(text), item.sim.request)}};
    if (item.sim && item.status === 'active') return {...said, active: {state: 'working'}, fix: null};
    return {...said, status: 'active', resolution: undefined, active: {state: 'working'}, fix: null, steps: [{text: q ? `按「${clip(text)}」接着做` : '按你说的改', state: 'active'}],
      sim: {kind: 'revise', source: item.title, link: null, paidOk: [], approved: true}};
  }

  /** 录制走完了：录好就接着做；取消、丢弃或失败就停下，点「接着做」再录一次。`length` 是录了多久的写法。 */
  function recordingDone(item, {state, length, error}, now) {
    if (!item.recording) return item;
    const {recording: _r, ...rest} = item;
    if (state !== 'done') return stop(rest, now, state === 'failed' ? error || '录制没有完成' : state === 'discarded' ? '你丢弃了这次录制' : '你取消了录制');
    return {...rest, updatedAt: now, active: {state: 'working'}, steps: item.steps.map(s => (s.record ? {...s, text: '录制', result: length ? `录了 ${length}` : null} : s)), sim: {...item.sim, recorded: true}};
  }

  /** 准备项弄好了：停在它上面的任务接着做。 */
  const resume = (item, need) => (item.fix && item.fix.need === need ? {...item, active: {state: 'working'}, fix: null} : item);
  /** 交出了视频或文档：都放在作品项目里，第一次做到时建它（§9.2）。导出的文件进保存位置，不算。 */
  const fillsProject = item => (item.outputs || []).some(o => ['video', 'doc', 'image'].includes(o.kind));

  /** 像是在说改哪里，而不是派新活。 */
  const CHANGE = /改|换成|调整|重做|再(来|做|短|长|快|慢|大|小|剪)|(快|慢|短|长|大|小)一点|不要|去掉|删掉|加上/;
  /**
   * 对话里这句话是不是在说已经交过东西的那件任务：没带新素材、不是要导出，最近一件有产物的智能体任务就是它。
   * 场景 bot 只做一件事，有产物之后说的话都算；通用助手、自己建的 bot、视频制作与录屏（一句话就能开新活）要像是在说改哪里才算。
   * 正等着你录、话里说的是怎么录，也算在说那一件。没有就是 null，按新活处理。
   */
  function followUp({definitionId, text, files, keep, items}) {
    if (linksOf(text).length || (files || []).length || (keep || []).length) return null;
    const words = wordsOf(text);
    const waiting = (items || []).find(i => i.recording);
    if (waiting && RECORD_SETTING.test(words) && !(RECORD.test(words) && recordTopic(words))) return waiting;
    if (!words || EXPORT.test(words) || RECORD.test(words)) return null;
    if (!CHANGE.test(words) && [undefined, 'make', 'record'].includes(BY_DEFINITION[definitionId])) return null;
    const done = (items || []).filter(i => i.owner === 'agent' && i.outputs.length && (i.status === 'resolved' || (i.active && i.active.state === 'needsReview')));
    return done.sort((a, b) => b.updatedAt - a.updatedAt)[0] || null;
  }

  root.BC_BOT_SIM = {RECIPES, linksOf, shortLink, askedLanguage, kindOf, intake, startWork, advance, announce, answer, resume, recordingDone, followUp, fillsProject, STOP_LABEL};
})();
