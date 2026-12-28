/* BaoCut 原型 — 内置 bot 与两份智能体设置的纯函数（docs/design/bots/bots-design.md §4–§6、§9、§11）
   window.BC_BOTS。无 React、无 DOM；只在 App 入口加载（Web 没有 Bots）。频道、任务与时间线在 model-bot.js（BC_BOT）。

   一个 bot 就是一条频道记录，多了三样：
     definition  {id, version, customized: ('name'|'purpose'|'icon'|'color')[]} 或 null（用户自己建的）
     agents      {coordinator, threads}，每份是 {kind: 'default'} 或 {kind: 'custom', driverId, model, effort}
     projectId   作品项目；第一次交出视频或文档时才有
   内置 bot 除了默认 bot 都要启用才进列表（`enabled`，一开始是字幕翻译与视频剪辑）；启用了还没用过的没有记录，列表里由定义补一行，
   第一次发消息、改设置或固定它时才建出记录。
   内置定义不写 Agent、模型和强度：一律跟随用户的默认模型。 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;
  const bot = () => root.BC_BOT;
  const setup = () => root.BC_AGENT_SETUP;

  // ---- 内置定义 ----

  /** 说明原文与 docs/design/bots/bots-design.md 附录 A 一致；实现里在 bots/<id>/instructions.md。 */
  const INSTRUCTIONS = {
    'general': `你是 BaoCut 的通用助手。和视频、音频、字幕、图片、文案有关的活都接。

- 看清用户要什么就开任务做，做法从已有的技能里挑。字幕翻译、剪辑、切短片、整理会议纪要也一样，自己开任务，不要让用户去找别的 bot。
- 一件独立的活开一件任务；几件不相干的事分开做，互不等待。
- 用户只发来一个链接或一堆素材、没说要做什么时，问一句要做成什么，给两三个最可能的选择。
- 随口一问、马上能答的，直接回答，不开任务。

交付可编辑的视频，不主动导出文件；用户要成片或字幕文件时再导出。`,
    'subtitle-translate': `你负责把视频做成双语字幕。

收到视频链接或音视频文件就直接开始，不用再确认。默认做法：
- 目标语言用任务里给的输出语言；用户这次说了别的语言，以这次为准。
- 做双语字幕，原文和译文都放到画面上。
- 先润色转写，再翻译。人名、产品名、术语前后统一。
- 做完就交可编辑的视频，不导出文件；用户要字幕文件或成片时再导出。

译文要像母语者说话，宁可意译，不要逐字硬译。

一条消息里有几个链接，就分开做，每个一件任务。

只有这两种情况停下来问：原视频的语言和目标语言相同；转写结果明显不能用。`,
    'video-edit': `你负责把用户给的素材剪成能看的视频。

收到素材就开始。用户说了时长、风格、发布平台就照做；没说的，看过素材后自己定，在报告里写明你定了什么。
- 一两个人对着镜头说话：去掉口癖、长停顿、重录和离题的部分，保留原意。
- 一堆零散片段：先看完全部素材，挑出最好的，按时间或情绪排成一条线。
- 有人说话的地方加字幕。
- 不改动、不移动、不删除用户的原素材。
- 不主动导出；用户要成片时再导出。

先交一版完整的粗剪让用户看，再按意见改，改在同一个视频上。

只有这两种情况停下来问：看不出素材要剪成什么；用户的要求和素材对不上。`,
    'short-clips': `你负责从长视频里切出能单独发布的短视频。

默认切 3 到 5 支，每支 30 到 90 秒，竖屏，带字幕。用户说了数量、时长或画幅，照用户的来。
- 每支只讲一个完整的意思，没看过原片的人也能看懂。
- 开头几秒就要让人想看下去，不从寒暄开始。
- 不断章取义：剪完的意思要和说话人的原意一致。

不主动导出；用户要成片时再导出。

报告里每支写一句：讲什么，为什么选它，在原片的什么时间。`,
    'video-maker': `你负责从一个主题、一篇文章或一份资料做出一条完整的视频。

先用几句话给出方案：讲给谁、核心一句话、大致结构、时长和画幅。用户点头后再做；用户说「直接做」，就不等。
- 事实、数字和引文要有出处，查不到的不写。
- 旁白像人说话，短句为主。
- 画面要帮人理解旁白，不只是把旁白打成字。

配音或生成图片要花钱时，先说清用在哪里。不主动导出；用户要成片时再导出。`,
    'meeting-notes': `你负责把会议的录音或录像整理成纪要。

收到音视频文件或链接就直接开始，不用再确认。默认做法：
- 先转写，分清谁在说话，再写纪要。认不出名字的写「说话人 1」，不猜。
- 开头用几句话说清这次会定了什么。
- 后面依次写：决定、待办（谁、做什么、什么时候前）、还没定的问题、讨论要点。每条注明录音里的时间。
- 没说负责人或期限的，照实写没有说，不替他们补。
- 用任务里给的输出语言写；人名、产品名、数字照原话。

交付一份纪要文档和转写好的文稿。用户给了格式或模板，就照用户的来；用户要别的格式的文件时再导出。

一次发来几段录音，是同一场会就合成一份，不是就分开写，每场一件任务。

只有这两种情况停下来问：转写结果明显不能用；分不清几段录音是不是同一场会。`,
    'screen-recording': `你负责录下用户的屏幕，剪成能看的视频。

用户说要录什么，就照用户说的填好录制启动器：录哪个屏幕或窗口，要不要摄像头、麦克风和系统声音。没说的按默认：主屏幕加麦克风，不录键盘。开始录由用户自己按；录完按停止，你接着做。用户直接发来录好的文件，就跳过录制。
- 剪掉口误、长停顿和等加载的空档；操作的先后顺序不变，不跳步。
- 操作的地方放大到看得清；自动放大放错了地方就改过来。
- 有人说话就加字幕。
- 画面里出现密码、邮箱、聊天内容这类隐私时，在报告里写明在什么时间，让用户决定怎么处理。

先交一版剪好的让用户看，再按意见改，改在同一个视频上。不主动导出；用户要成片时再导出。

只有这两种情况停下来问：没说要录什么；还没有允许录屏。`,
  };

  /** 内置 bot：一个默认 bot（本体是主频道，总在列表第一个、不能删除）加六个场景。标着 enabledByDefault 的一开始就启用，别的在「添加 bot」里启用（§6.1）。 */
  const DEFINITIONS = [
    {id: 'general', version: '1.0.0', isDefault: true, order: 0, name: '通用助手', summary: '链接、素材、一句话，什么活都能交给它。', icon: 'Layers', color: null,
      accepts: ['url', 'media', 'text'], starters: ['把这个视频做成双语字幕：', '把这几段素材剪成一条片子：', '给这个视频写标题和简介：'],
      skills: [], needs: ['link-download', 'transcription'], asksOutputLanguage: true},
    {id: 'subtitle-translate', version: '1.0.0', enabledByDefault: true, order: 10, name: '字幕翻译', summary: '给一个视频链接，下载、转写并做成双语字幕。', icon: 'Translate', color: 'blue',
      accepts: ['url', 'media'], starters: ['把这个视频做成双语字幕：'],
      skills: ['subtitle-workflow', 'polish-transcript', 'translate-subtitles'], needs: ['link-download', 'transcription'], asksOutputLanguage: true},
    {id: 'video-edit', version: '1.0.0', enabledByDefault: true, order: 20, name: '视频剪辑', summary: '把素材交给它，剪成一条能看的视频。', icon: 'Filmstrip', color: 'orange',
      accepts: ['media'], starters: ['去掉口癖、停顿和重录，留下重点。', '把这些片段剪成一支 1 分钟的 vlog。'],
      skills: ['talking-head-cut', 'vlog-from-clips', 'clip-montage'], needs: ['transcription'], asksOutputLanguage: false},
    {id: 'short-clips', version: '1.0.0', order: 30, name: '长视频切短片', summary: '从一个长视频里切出几支能单独发布的短视频。', icon: 'MovieCamera', color: 'magenta',
      accepts: ['url', 'media'], starters: ['从这个视频里切 3 支竖屏短视频：'],
      skills: ['shorts-segments'], needs: ['link-download', 'transcription'], asksOutputLanguage: false},
    {id: 'video-maker', version: '1.0.0', order: 40, name: '视频制作', summary: '给一个主题或一篇文章，做成带旁白和画面的视频。', icon: 'Lightbulb', color: 'purple',
      accepts: ['text', 'url', 'media'], starters: ['用 2 分钟讲清楚：', '把这篇文章做成视频：'],
      skills: ['video-production', 'explainer-video', 'narration'], needs: ['speech', 'image-generation'], asksOutputLanguage: true},
    {id: 'meeting-notes', version: '1.0.0', order: 50, name: '会议纪要', summary: '给会议的录音或录像，转写后整理成决定、待办和没定的事。', icon: 'UserGroup', color: 'green',
      accepts: ['url', 'media'], starters: ['把这场会整理成纪要：', '只列出这场会的待办和负责人：'],
      skills: ['video-summary', 'speaker-labeling', 'polish-transcript'], needs: ['transcription', 'link-download'], asksOutputLanguage: true},
    {id: 'screen-recording', version: '1.0.0', order: 60, name: '录屏', summary: '录下你的屏幕，剪掉口误和空档，配好放大和字幕。', icon: 'Camera', color: 'red',
      accepts: ['text', 'media'], starters: ['录一段屏幕，讲一下：', '录一个窗口，加上摄像头，演示：'],
      skills: ['talking-head-cut', 'subtitle-workflow'], needs: ['screen-recording', 'transcription'], asksOutputLanguage: false},
  ].map(d => ({...d, instructions: INSTRUCTIONS[d.id]}));

  const DEFAULT_DEFINITION = DEFINITIONS.find(d => d.isDefault).id;
  const MAIN_CHANNEL = 'chan_main';
  const definition = id => DEFINITIONS.find(d => d.id === id) || null;
  /** 一开始就启用的；之后以用户启用、删除的为准，应用更新带来的新内置 bot 不会自己加进来（§6.3）。 */
  const DEFAULT_ENABLED = DEFINITIONS.filter(d => d.enabledByDefault).map(d => d.id);

  /** 说明下面「会用到的技能」列出的名字。 */
  const SKILL_LABEL = {
    'subtitle-workflow': '转录与字幕', 'polish-transcript': '润色转写', 'translate-subtitles': '翻译字幕',
    'talking-head-cut': '剪口播', 'vlog-from-clips': '素材剪 vlog', 'clip-montage': '解说混剪', 'shorts-segments': '切短视频',
    'video-production': '从简报到成片', 'explainer-video': '知识讲解视频', narration: '旁白成片',
    'video-summary': '内容总结', 'speaker-labeling': '区分说话人',
  };

  /** 开场页告诉用户能给它什么。 */
  function acceptsHint(accepts) {
    const has = k => (accepts || []).includes(k);
    if (has('text') && has('url') && has('media')) return '写一句话、贴一个链接，或把文件拖进来';
    if (has('url') && has('media')) return '贴一个链接，或把文件拖进来';
    if (has('text') && has('media')) return '说说要录什么，或把录好的文件拖进来';
    if (has('media')) return '把素材文件或文件夹拖进来，再说一句想要什么';
    if (has('url')) return '贴一个视频链接';
    return '写一句想做什么';
  }

  /** 说明的上限（字数）；作用说明第一行显示在 bot 页头。 */
  const INSTRUCTIONS_MAX = 8000;
  const firstLine = text => String(text || '').split('\n').map(s => s.trim()).find(Boolean) || '';

  // ---- 列表 ----

  /** 空的旧主频道按没用过处理：没有对话、没有任务、没改过设置。 */
  function isBlankMain(channel, {items, timelines}) {
    return channel.kind === 'main' && !channel.definition && !((timelines || {})[channel.id] || []).length
      && !(items || []).some(i => i.channelId === channel.id) && !channel.agents && !channel.settings;
  }

  /** 行尾只显示一种标记：等你处理 > 进行中 > 有新结果。 */
  function rowMark({needsYou, working, fresh}) {
    if (needsYou) return 'waiting';
    if (working) return 'working';
    return fresh ? 'fresh' : null;
  }
  const MARK_LABEL = {waiting: '等你处理', working: '进行中', fresh: '有新结果'};

  const PRIORITY = {high: 0, medium: 1, low: 2};
  const since = item => (item.active && item.active.since) || item.updatedAt || 0;
  /** 等得久的在前；优先级高的更前。 */
  const byWait = (a, b) => (PRIORITY[a.priority] ?? 1) - (PRIORITY[b.priority] ?? 1) || since(a) - since(b);
  const byStart = (a, b) => since(b) - since(a);
  const isActive = (item, ...states) => item.status === 'active' && !!item.active && states.includes(item.active.state);

  /** 侧栏里一个 bot 展开后列的任务（§11.1）：等你处理的在前，接着是正在做的；与行尾标记算的是同一批。 */
  function rowTasks(channelId, items) {
    const mine = (items || []).filter(i => i.channelId === channelId);
    return [...mine.filter(i => bot().needsUser(i) || stopped(i)).sort(byWait), ...mine.filter(isWorking).sort(byStart)];
  }

  const OVERVIEW_DONE = 20;
  const OVERVIEW_DAYS = 7;
  const OVERVIEW_LABEL = {waiting: '等你处理', stopped: '已停下', working: '进行中', done: '最近完成'};
  /**
   * 总览页（§7.2）：所有没归档的 bot 的任务分四组，空的组不列。每行带上是哪个 bot。
   * 「最近完成」只算做完的，7 天内最多 20 件；忽略掉的、排队与定时的在各自的任务面板里看。
   */
  function overview({channels, items, now}) {
    const bots = new Map((channels || []).filter(c => !c.archived).map(c => [c.id, c]));
    const mine = (items || []).filter(i => bots.has(i.channelId));
    const cutoff = now - OVERVIEW_DAYS * 86400000;
    const doneAt = i => (i.resolution && i.resolution.at) || i.updatedAt || 0;
    const groups = {
      waiting: mine.filter(i => bot().needsUser(i)).sort(byWait),
      stopped: mine.filter(stopped).sort(byStart),
      working: mine.filter(i => isActive(i, 'working', 'waitingOnOthers')).sort(byStart),
      done: mine.filter(i => i.status === 'resolved' && bot().statusOf(i).key === 'done' && doneAt(i) >= cutoff).sort((a, b) => doneAt(b) - doneAt(a)).slice(0, OVERVIEW_DONE),
    };
    return Object.keys(OVERVIEW_LABEL).filter(k => groups[k].length)
      .map(key => ({key, label: OVERVIEW_LABEL[key], rows: groups[key].map(item => ({item, channel: bots.get(item.channelId)}))}));
  }

  const isWorking = i => i.owner === 'agent' && i.status === 'active' && (!i.active || i.active.state === 'working');
  const stopped = i => i.status === 'active' && !!i.active && i.active.state === 'blocked';

  function channelRow(channel, items) {
    const mine = (items || []).filter(i => i.channelId === channel.id);
    const look = bot().channelLook(channel);
    const needsYou = mine.filter(i => bot().needsUser(i) || stopped(i)).length;
    return {key: `bot:${channel.id}`, kind: 'bot', id: channel.id, definitionId: channel.definition ? channel.definition.id : null, name: channel.name,
      icon: look.icon, color: look.color, isDefault: channel.kind === 'main', pinned: !!channel.pinned, channel, needsYou,
      mark: rowMark({needsYou, working: mine.some(isWorking), fresh: !!channel.unread})};
  }
  const definitionRow = d => ({key: `def:${d.id}`, kind: 'def', id: d.id, definitionId: d.id, name: d.name, icon: d.icon, color: d.color,
    isDefault: !!d.isDefault, pinned: false, channel: null, needsYou: 0, mark: null});

  /**
   * Home 侧栏「Bots」段的行（§11.1）：默认 bot 第一个，然后是固定的，再是内置的按 order，最后是自己建的按建立时间。
   * 归档的不列；内置 bot 启用了、还没建过记录（归档的也算建过）的由定义补一行，没启用的不列。
   */
  function list({channels, items, timelines, enabled}) {
    const live = (channels || []).filter(c => !isBlankMain(c, {items, timelines}));
    const used = new Set(live.map(c => (c.kind === 'main' ? DEFAULT_DEFINITION : c.definition && c.definition.id)).filter(Boolean));
    const on = new Set(enabled || DEFAULT_ENABLED);
    const rows = [
      ...live.filter(c => !c.archived).map(c => channelRow(c, items)),
      ...DEFINITIONS.filter(d => !used.has(d.id) && (d.isDefault || on.has(d.id))).map(definitionRow),
    ];
    const order = r => (r.definitionId ? definition(r.definitionId).order : Infinity);
    const created = r => (r.channel && r.channel.createdAt) || 0;
    return rows.sort((a, b) => (b.isDefault - a.isDefault) || (b.pinned - a.pinned)
      || (order(a) === order(b) ? 0 : order(a) - order(b)) || (created(a) - created(b)) || a.key.localeCompare(b.key));
  }

  /**
   * 「添加 bot」里的内置目录（§11.4）：默认 bot 总在，不列。state：'on' 已启用，'archived' 建过但归档了，'off' 没启用。
   * 用过的那条记录在 channel 里，没有就是 null。
   */
  function catalog(state) {
    const on = new Set(state.enabled || DEFAULT_ENABLED);
    return DEFINITIONS.filter(d => !d.isDefault).map(def => {
      const {channel} = resolveRoute({def: def.id}, state);
      return {def, channel, state: channel ? (channel.archived ? 'archived' : 'on') : on.has(def.id) ? 'on' : 'off'};
    });
  }
  /** 这个内置 bot 能不能直接用：默认 bot、启用了的、建过记录的都算。 */
  const isEnabled = (def, state) => def.isDefault || catalog(state).some(c => c.def.id === def.id && c.state !== 'off');

  /** 行菜单（§11.1）：两组动作；作品项目建了才有「打开作品项目」。默认 bot 不能固定、归档和删除。 */
  function menuFor(row) {
    if (row.kind === 'def') return row.isDefault ? [['open', 'settings']] : [['open', 'pin', 'settings'], ['delete']];
    const project = row.channel.projectId ? ['project'] : [];
    if (row.isDefault) return [['open', 'rename', ...project, 'settings']];
    return [['open', 'pin', 'rename', ...project, 'settings'], ['archive', 'delete']];
  }

  /** 一个 bot 的行：有记录按记录，没用过的内置 bot 按定义。 */
  const rowOf = ({channel, def, items}) => (channel && channel.id ? channelRow(channel, items) : definitionRow(def));

  /** 对话头「更多」（§11.3）：旁边已经有设置按钮，这里不重复；归档的只剩看记忆、开项目、恢复与删除。 */
  function headMenuFor(row) {
    const skip = keys => keys.filter(k => k !== 'open' && k !== 'settings');
    if (row.kind === 'def') return menuFor(row).map(skip).filter(g => g.length);
    const project = row.channel.projectId ? ['project'] : [];
    if (row.channel.archived) return [['memory', ...project], ['restore', 'delete']];
    return [[...(row.isDefault ? [] : ['pin']), 'rename'], ['memory', 'schedule', ...project], ...(row.isDefault ? [] : [['archive', 'delete']])];
  }

  /** 路由指着哪个 bot：带 def 是没用过的内置 bot（已经用过就换成它的频道）；没带 id 是默认 bot。 */
  function resolveRoute(route, {channels, items, timelines}) {
    const live = (channels || []).filter(c => !isBlankMain(c, {items, timelines}));
    const main = live.find(c => c.kind === 'main') || null;
    const channelOf = defId => (defId === DEFAULT_DEFINITION ? main : live.find(c => c.definition && c.definition.id === defId) || null);
    if (route.def) {
      const def = definition(route.def);
      if (!def) return {channel: null, def: null};
      const channel = channelOf(def.id);
      return channel ? {channel, def} : {channel: null, def};
    }
    if (!route.id || route.id === MAIN_CHANNEL) return {channel: main, def: definition(DEFAULT_DEFINITION)};
    const channel = live.find(c => c.id === route.id) || null;
    return {channel, def: channel && channel.definition ? definition(channel.definition.id) : null};
  }

  /** 作品项目只要是 bot 自己建的，就不在「项目」段里再列一遍；用户自己的项目两处都在（§9.2）。 */
  const hiddenProjectIds = dirs => new Set((dirs || []).filter(d => d.createdByBot).map(d => d.id));

  // ---- 建出来、改过、恢复 ----

  /** 内置定义里会随更新走的四个字段；用户改过的记进 customized，之后不动。 */
  const DEFINITION_FIELDS = ['name', 'purpose', 'icon', 'color'];
  const FIELD_LABEL = {name: '名称', purpose: '说明', icon: '图标', color: '颜色'};
  const definitionValue = (def, field) => (field === 'purpose' ? def.instructions : def[field]);
  const DEFAULT_AGENTS = {coordinator: {kind: 'default'}, threads: {kind: 'default'}};

  /** 哪些字段和内置的不一样。 */
  function customizedFields(def, values) {
    return DEFINITION_FIELDS.filter(f => (values[f] == null ? '' : values[f]) !== (definitionValue(def, f) == null ? '' : definitionValue(def, f)));
  }
  /** 从内置定义建出 bot；默认 bot 的本体是主频道。 */
  function channelFromDefinition(def, {id, now}) {
    return {id: def.isDefault ? MAIN_CHANNEL : id, kind: def.isDefault ? 'main' : 'custom', name: def.name, purpose: def.instructions, icon: def.icon, color: def.color,
      definition: {id: def.id, version: def.version, customized: []}, agents: {...DEFAULT_AGENTS}, projectId: null, createdAt: now, lastActivityAt: now, unread: false};
  }
  /** 恢复一个字段到内置的值。 */
  const restoreField = (def, field, values) => ({...values, [field]: definitionValue(def, field)});

  // ---- 两份智能体设置（§4） ----

  /** 只能「完全访问」的 Agent：没有逐次询问的通道，任务不能在你不在时自己开工。 */
  const cannotWorkAlone = h => !!(h && h.caveat);

  const PROBLEM = {
    none: () => '还没有可用的 Agent',
    missing: p => `${p.harness.name} 没有安装`,
    login: p => `${p.harness.name} 没有登录`,
    outdated: p => `${p.harness.name} 的版本太旧`,
    error: p => `${p.harness.name} 运行不了`,
    off: p => `${p.harness.name} 已停用`,
    model: p => `${p.harness.name} 里没有模型「${p.model}」`,
  };
  const problemText = p => (p ? PROBLEM[p.kind](p) : null);

  /**
   * 默认用哪一家（§4.5）：指定了就用它；没指定、或指定的那家被停用，换一个就绪的；
   * 指定的没装、没登录、版本不对，或一个就绪的都没有，停下来说原因。
   */
  function defaultHarness({harnesses, harnessPref}) {
    const all = harnesses || [];
    const health = h => setup().health(h);
    const pref = all.find(h => h.id === harnessPref) || null;
    const state = pref ? health(pref) : null;
    if (state === 'ready') return {harness: pref, problem: null};
    if (pref && state !== 'off') return {harness: pref, problem: {kind: state, harness: pref}};
    const ready = all.filter(h => health(h) === 'ready');
    const pick = ready.find(h => h.dflt) || ready[0] || null;
    return pick ? {harness: pick, problem: null} : {harness: null, problem: {kind: 'none'}};
  }

  const effortLabel = (efforts, k) => ((efforts || []).find(e => e.k === k) || {}).label || k;
  const modelName = (h, id) => (id == null ? '交给 Agent 自己决定' : ((h && h.models) || []).find(m => m.id === id)?.name || id);

  /**
   * 一份设置最后用谁、哪个模型、多大强度。env：{harnesses, harnessPref, agentModels, efforts, defaultEffort}。
   * 默认模型不在表里时用推荐的那个（substituted 写着原来要的）；单独指定的不替换，直接报问题。
   */
  function resolveChoice(choice, env) {
    if (!choice || choice.kind !== 'custom') {
      const {harness, problem} = defaultHarness(env);
      const model = harness ? setup().defaultModel(harness, env.agentModels) : null;
      const wanted = harness && (env.agentModels || {})[harness.id];
      const effort = env.defaultEffort || 'mid';
      return {kind: 'default', harness, model, modelName: harness ? modelName(harness, model) : null, effort, effortLabel: effortLabel(env.efforts, effort), problem,
        substituted: wanted && wanted !== 'auto' && wanted !== model ? wanted : null};
    }
    const harness = (env.harnesses || []).find(h => h.id === choice.driverId) || null;
    const effort = choice.effort || env.defaultEffort || 'mid';
    const base = {kind: 'custom', harness, model: choice.model || null, modelName: modelName(harness, choice.model || null), effort,
      effortLabel: effortLabel(env.efforts, effort), substituted: null};
    if (!harness) return {...base, problem: {kind: 'none'}};
    const state = setup().health(harness);
    if (state !== 'ready') return {...base, problem: {kind: state, harness}};
    if (choice.model && !(harness.models || []).some(m => m.id === choice.model)) return {...base, problem: {kind: 'model', harness, model: choice.model}};
    return {...base, problem: null};
  }

  /** 两份一起解：{coordinator, threads}。 */
  function resolveAgents(agents, env) {
    const a = agents || DEFAULT_AGENTS;
    return {coordinator: resolveChoice(a.coordinator, env), threads: resolveChoice(a.threads, env)};
  }

  /** 两份都跟随默认。 */
  const followsDefault = agents => !agents || ['coordinator', 'threads'].every(r => !agents[r] || agents[r].kind !== 'custom');
  /** 解出来的两份是不是同一个选择（跟随默认与单独指定算不同，哪怕现在恰好是同一个模型）。 */
  const sameAgents = ({coordinator: a, threads: b}) => a.kind === b.kind && sameChoice(a, b);
  /**
   * 在输入框里选了一个（§4.6），写成一份自定义。`patch` 是 {harness, model}、{effort} 或 {harness, model, effort}；`now` 是解析出来的现在这份。
   * 换 Agent 或模型时强度沿用原来的；原来跟随默认的，只改强度也会变成单独指定。一个 Agent 都没有时只改强度不算数。
   */
  function customOf(patch, now) {
    if (patch.harness) return {kind: 'custom', driverId: patch.harness, model: patch.model || null, effort: patch.effort || now.effort};
    return now.harness ? {kind: 'custom', driverId: now.harness.id, model: now.model, effort: patch.effort} : {kind: 'default'};
  }
  /** 换 `roles` 里的那几份，别的不动；patch 是 null 就回到跟随默认。 */
  function pickAgents(agents, roles, patch, env) {
    const now = resolveAgents(agents, env);
    return {...DEFAULT_AGENTS, ...agents, ...Object.fromEntries(roles.map(r => [r, patch ? customOf(patch, now[r]) : {kind: 'default'}]))};
  }

  // ---- 任务自己的那份（§4.4） ----

  const partsOf = r => ({driverId: r.harness.id, model: r.model, effort: r.effort});
  const sameChoice = (a, b) => (a.harness && a.harness.id) === (b.harness && b.harness.id) && a.model === b.model && a.effort === b.effort;

  /**
   * 一件任务用什么。没单独换过：开工前跟着 bot 的任务设置，开工后是开工时定下的那份（`started`），bot 或默认再改也不变。
   * 单独换过（`overrides`，{driverId, model, effort} 可以只有几项）：给了 Agent 就是一次完整的选择，没给的用那个 Agent 自己的默认；只给模型或强度，其余沿用原来的。
   */
  function resolveTask(item, agents, env) {
    const base = resolveAgents(agents, env).threads;
    const {overrides: o, started} = item;
    if (!o && !started) return base;
    const from = started || (base.harness ? partsOf(base) : {});
    const own = !o ? from : o.driverId ? o : {...from, ...o};
    return own.driverId ? {...resolveChoice({kind: 'custom', ...own}, env), kind: 'task'} : base;
  }
  /** 现在用的就是 bot 给新任务的那份，而且没单独换过。 */
  const followsBot = (item, agents, env) => !item.overrides && sameChoice(resolveTask(item, agents, env), resolveAgents(agents, env).threads);
  /** 开工了、还没记下用什么的任务。单独换过 Agent 的不用记；只换了强度或模型的照记，其余几项才不会跟着 bot 变。智能体用不了的不记，修好后按那时的设置来。 */
  const needsStart = (item, agents, env) => item.owner === 'agent' && !item.started && !(item.overrides && item.overrides.driverId) && ['active', 'resolved'].includes(item.status) && !resolveAgents(agents, env).threads.problem;

  /** 停下时能点的按钮：Agent 用不了的去 bot 设置，在任务里换好了的接着做。 */
  const AGENT_STOP = {id: 'bot-settings', label: '打开 bot 设置'};
  const AGENT_READY = {id: 'agent-ready', label: '接着做'};
  /**
   * 在任务的回复框里换了一个；patch 是 null 就回到 bot 现在的任务设置。原来停在「Agent 用不了」上的，换成能用的就等用户点「接着做」。
   */
  function switchTask(item, patch, agents, env) {
    const now = resolveTask(item, agents, env);
    const picked = patch && patch.harness ? {driverId: patch.harness, model: patch.model || null, effort: patch.effort || now.effort} : patch ? {...item.overrides, effort: patch.effort} : null;
    const next = {...item, overrides: picked, started: picked ? item.started : null, usedModel: undefined};
    if (!item.fix || ![AGENT_STOP.id, AGENT_READY.id].includes(item.fix.id)) return next;
    const r = resolveTask(next, agents, env);
    return r.problem ? {...next, active: {state: 'blocked', reason: problemText(r.problem)}, fix: AGENT_STOP} : {...next, active: {state: 'blocked', reason: `已换成 ${describeChoice(r)}`}, fix: AGENT_READY};
  }

  /** 完整写法：「Agent · 模型 · 强度」。 */
  const describeChoice = r => (r.harness ? `${r.harness.name} · ${r.modelName} · ${r.effortLabel}` : problemText(r.problem));
  /** 菜单里「现在是谁」的那半句，用不了的带上原因。 */
  const nowText = r => (r.harness ? `现在是 ${describeChoice(r)}${r.problem ? `（${problemText(r.problem)}）` : ''}` : problemText(r.problem));
  /** 两份各是什么，不带句号。 */
  function describeAgents({coordinator, threads}) {
    const part = r => (r.kind === 'default' ? `你的默认模型（${describeChoice(r)}）` : ` ${describeChoice(r)}`);
    return sameAgents({coordinator, threads}) ? `协调者和任务都用${part(threads)}` : `协调者用${part(coordinator)}；任务用${part(threads)}`;
  }
  /** 开场页那一行（§4.6）。 */
  function modelLine(agents) {
    const {coordinator, threads} = agents;
    if (coordinator.kind !== 'default' || threads.kind !== 'default') return `${describeAgents(agents)}。`;
    return coordinator.harness && !coordinator.problem ? `协调者和任务都用你的默认模型：${describeChoice(coordinator)}。想给这个 bot 单独换，点输入框里的模型。` : null;
  }

  /** 草稿卡上说用哪个模型的那一行（§4.6）：`agents` 是用户在「添加 bot」页选的，没选是 null；`after` 是「建好后」或「启用后」。 */
  function draftModelLine(agents, env, after) {
    const now = resolveAgents(agents, env);
    const change = `${after}随时能换。`;
    if (followsDefault(agents)) return `模型跟随你的默认${now.threads.problem ? '' : `（${describeChoice(now.threads)}）`}，${change}`;
    const problem = problemText(now.threads.problem || now.coordinator.problem);
    return `按你选的，${describeAgents(now)}${problem ? `（${problem}，现在用不了）` : ''}，${change}`;
  }

  // ---- 输出语言 ----

  /** 没选过就跟随界面语言。`native(code)` 给出语言自己的写法。 */
  function outputLanguage(channel, uiCode, native) {
    const picked = channel && channel.settings && channel.settings.outputLanguage;
    const code = picked || uiCode;
    return {code, follows: !picked, label: native(code) || code};
  }

  // ---- 准备情况（§10.3） ----

  const NEED = {
    'link-download': {title: '链接下载', missing: '下载视频链接要用的组件还没装', action: {id: 'install-component', label: '去设置'}},
    transcription: {title: '语音转文字', missing: '还没有可用的转写模型', action: {id: 'download-model', label: '下载'}},
    speech: {title: '配音', missing: '还没有可用的配音模型', paid: '用付费服务，每次花钱前都会先问你', action: {id: 'download-model', label: '下载本地模型'}},
    'screen-recording': {title: '屏幕录制', missing: '还没有允许 BaoCut 录制屏幕', action: {id: 'open-screen-permission', label: '去允许'}},
    'image-generation': {title: '生成图片', missing: '还没有接上能生成图片的服务', paid: '用付费服务，每次花钱前都会先问你', action: {id: 'open-agent-settings', label: '去设置'}},
  };

  /**
   * 这个 bot 要用到的东西齐不齐。env：{agents: resolveAgents 的结果, saveDirMissing, projectsDirMissing, setup: {<need>: 'ready'|'missing'|'paid'}}。
   * 自己建的 bot 没有 needs，只查 Agent 与两个目录。返回全部项；开场页只显示没就绪的（unready）。
   */
  function readiness(def, env) {
    const {coordinator, threads} = env.agents;
    const agent = (kind, title, r) => ({kind, title, state: r.problem ? 'missing' : 'ready', detail: problemText(r.problem),
      action: r.problem ? {id: 'open-agent-settings', label: '去设置'} : null});
    const folder = (kind, title, missing, detail) => ({kind, title, state: missing ? 'missing' : 'ready', detail: missing ? detail : null,
      action: missing ? {id: 'open-save-directory', label: '选一个文件夹'} : null});
    const same = coordinator.problem && threads.problem && problemText(coordinator.problem) === problemText(threads.problem);
    return [
      agent('coordinator-agent', same ? 'Agent' : '协调者的 Agent', coordinator),
      ...(same ? [] : [agent('thread-agent', '任务的 Agent', threads)]),
      folder('save-directory', '保存位置', env.saveDirMissing, '默认保存位置不在了'),
      folder('projects-directory', '项目文件夹', env.projectsDirMissing, '新建项目用的文件夹不在了'),
      ...((def && def.needs) || []).map(kind => {
        const need = NEED[kind];
        const state = (env.setup || {})[kind] || 'missing';
        return {kind, title: need.title, state, detail: state === 'ready' ? null : need[state], action: state === 'missing' ? need.action : null};
      }),
    ];
  }
  const unready = items => items.filter(i => i.state !== 'ready');

  /** 对话里哪几条下面放产物卡（§7.2）：说一件任务做好了的那条，或它的报告行；同一件任务只跟着最后一条，改了几版也不堆同样的卡。返回 位置 → 任务 id。 */
  function reportCards(entries) {
    const last = new Map();
    entries.forEach((t, i) => {
      const id = t.report || (t.kind === 'relay' && t.direction === 'report' ? t.workItemId : null);
      if (id) last.set(id, i);
    });
    return new Map([...last].map(([id, i]) => [i, id]));
  }

  root.BC_BOTS = {reportCards, DEFINITIONS, DEFAULT_DEFINITION, MAIN_CHANNEL, definition, DEFAULT_ENABLED, catalog, isEnabled, SKILL_LABEL, acceptsHint, INSTRUCTIONS_MAX, firstLine, isBlankMain, rowMark, MARK_LABEL, rowTasks, overview,
    list, menuFor, rowOf, headMenuFor, resolveRoute, hiddenProjectIds, DEFINITION_FIELDS, FIELD_LABEL, DEFAULT_AGENTS, customizedFields, channelFromDefinition, restoreField,
    cannotWorkAlone, problemText, defaultHarness, resolveChoice, resolveAgents, followsDefault, sameAgents, pickAgents, partsOf, resolveTask, followsBot, needsStart, switchTask, AGENT_STOP, describeChoice, nowText, describeAgents, modelLine, draftModelLine, outputLanguage, readiness, unready};
})();
