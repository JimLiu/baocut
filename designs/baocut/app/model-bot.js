/* BaoCut 原型 — bot 的对话（代码里叫频道 channel）、任务与时间线的纯函数（docs/design/bots/bots-design.md §11，
   底层规则见 docs/design/bot-mode/bot-mode-requirements.md §11）。window.BC_BOT。无 React、无 DOM；只在 App 入口加载（Web 没有 Bots）。
   内置 bot 与两份智能体设置在 model-bots.js（BC_BOTS），演示数据在 model-bot-demo.js（BC_BOT_DEMO），假装干活的步骤在 model-bot-sim.js（BC_BOT_SIM）。

   分组、排序与状态对照照 packages/ui 的 model/bot.ts 与 work-item-status.ts 抄：原型和实现读同一份规则。
   任务的形状是 WorkItem 的简化：
     {id, channelId, title, status: 'suggested'|'upNext'|'scheduled'|'active'|'resolved', owner: 'user'|'agent',
      active?: {state, reason?}, resolution?: {kind: 'done'|'dismissed'|'merged', at}, priority, dueOn?, startAt?, recurring?（周期任务）, updatedAt,
      description?, outcome?, question?: {text, options: [{label, description?}], pick?}, fix?: {id, label, need?}（停下时能点的那个按钮）,
      usedModel?（按默认规则换过模型时，实际用的那个）, started?（开工时用的 {driverId, model, effort}）, overrides?（只给这一件换的，可以只有几项）, steps: [{text, state}],
      finishedSteps: [{text, result?, at}], outputs: [{kind, label, at?, project?, body?, images?, cues?}], updates: [{text, by, at}], suggestion?: {reason, kind?}, thread?}
   产物可以在右栏推开看（需求 §11.6 修订）：视频带 project（原型里的视频 id，开嵌入的编辑器），文档带 body（几行 Markdown），
   图片带 images（每张的说明），字幕带 cues（[{t, src, dst}]），下载好的文件带 path（不在右栏打开，在文件夹中显示）。任务线程里智能体的消息可以带 outputs（产物下标），画成产物卡。
   频道时间线的条目：{kind: 'message', role, text, at} / {kind: 'work-item-ref', workItemId} /
     {kind: 'relay', direction, text, workItemId?, cited: [{author, text}]}；最后一条智能体消息可以带 chips（输入框上方的提示芯片）。 */
(function () {
  /** 任务状态的唯一对照表（需求 §11.5）：图标、色调、文字；状态从不只靠颜色。working 画转圈，没有图标。 */
  const STATUS = {
    suggested:       {icon: 'Lightbulb',       tone: 'neutral',   label: '建议'},
    upNext:          {icon: 'Circle',          tone: 'neutral',   label: '接下来'},
    scheduled:       {icon: 'Calendar',        tone: 'neutral',   label: '定时'},
    working:         {icon: null,              tone: 'neutral',   label: '工作中'},
    needsReview:     {icon: 'Visibility',      tone: 'attention', label: '待你审阅', badge: true},
    needsInput:      {icon: 'HelpCircle',      tone: 'attention', label: '需要你输入', badge: true},
    blocked:         {icon: 'StopProcessing',  tone: 'negative',  label: '已停下'},
    waitingOnOthers: {icon: 'Clock',           tone: 'neutral',   label: '等别人'},
    done:            {icon: 'CheckmarkCircle', tone: 'positive',  label: '已完成'},
    dismissed:       {icon: 'RemoveCircle',    tone: 'neutral',   label: '已放弃', strike: true},
    merged:          {icon: 'RemoveCircle',    tone: 'neutral',   label: '已合并', strike: true},
  };

  /** 运行记录行的种类（技术方案 §4.3）。 */
  /** 访问模式（同会话），从最谨慎到最放手。 */
  const ACCESS_LABEL = {plan: '先给方案', ask: '监督', autoAcceptEdits: '自动接受修改', auto: '自动', fullAccess: '完全访问'};

  const RELAY = {report: '报告', brief: '简报', relay: '转交', refresh: '刷新', schedule: '定时运行', make: '建议', moved: '已移动'};

  /** 界面上的状态键：进行中按子状态，已解决按结局。 */
  function statusKey(item) {
    if (item.status === 'active') return (item.active && item.active.state) || 'working';
    if (item.status === 'resolved') return (item.resolution && item.resolution.kind) || 'done';
    return item.status;
  }
  const statusOf = item => ({key: statusKey(item), ...STATUS[statusKey(item)]});
  /** 等你：待你审阅或需要你输入。 */
  const needsUser = item => item.status === 'active' && !!item.active && (item.active.state === 'needsReview' || item.active.state === 'needsInput');

  /** 任务的「下一步」一行：问题 → 进行中的原因 → 当前步骤 → 结论 → 描述。 */
  function nextLine(item, items) {
    if (item.question) return item.question.text;
    const waits = item.status === 'upNext' && waitsFor(item, items || []);
    if (waits) return `等「${waits.title}」做完`;
    if (item.status === 'active' && item.active && item.active.reason) return item.active.reason;
    const steps = item.steps || [];
    const step = steps.find(s => s.state === 'active') || steps[0];
    if (step) return step.text;
    if (item.status === 'resolved' && item.outcome) return item.outcome;
    return item.description || null;
  }

  /** 接下来的任务排在哪一件后面：依赖里第一件还没解决的；都解决了就是 null。 */
  function waitsFor(item, items) {
    const dep = (item.dependsOn || []).map(id => items.find(i => i.id === id)).find(i => i && i.status !== 'resolved');
    if (dep || !item.batch) return dep || null;
    // 同一个视频要几种语言：先做的那件做出视频之前，其余的等着它，做出来再各自复制一份
    const mates = batchOf(item, items).filter(i => i.id !== item.id);
    const ready = mates.some(i => (i.status === 'resolved' || statusKey(i) === 'needsReview') && i.outputs.some(o => o.kind === 'video'));
    return ready ? null : mates.find(i => i.status === 'active') || null;
  }
  /** 同一批的几件（一个视频要几种语言，每种一件），按给的次序；单独的任务只有它自己。 */
  const batchOf = (item, items) => (item.batch ? items.filter(i => i.batch && i.batch.id === item.batch.id).sort((a, b) => a.batch.index - b.batch.index) : [item]);
  /** 批里做好了几件：待你审阅或已经完成。 */
  const batchReady = items => items.filter(i => ['needsReview', 'done'].includes(statusKey(i))).length;

  // ---- 频道 ----

  /** 频道摘要：等你的任务数从任务算（需求 §11.2）。 */
  function channelSummaries(channels, items) {
    return channels.map(channel => ({
      channel,
      unread: !!channel.unread,
      counts: {needsYou: items.filter(i => i.channelId === channel.id && needsUser(i)).length},
    }));
  }
  // ---- 频道的图标、名字与确认框里的数 ----

  /** 频道图标可选的 S2 workflow 图标（24 个，三行八列）；默认 bot 没选过时用 Layers，不在里面。 */
  const CHANNEL_ICONS = [
    'Chat', 'Video', 'MovieCamera', 'Filmstrip', 'Microphone', 'MusicNote', 'Camera', 'Image',
    'Edit', 'Brush', 'Translate', 'Education', 'Lightbulb', 'Code', 'ChartBarVert', 'Target',
    'Calendar', 'Email', 'Briefcase', 'UserGroup', 'Heart', 'Star', 'GlobeGrid', 'Home',
  ];
  const CHANNEL_ICON_LABEL = {
    Chat: '对话', Video: '视频', MovieCamera: '摄像机', Filmstrip: '胶片', Microphone: '话筒', MusicNote: '音乐', Camera: '相机', Image: '图片',
    Edit: '笔', Brush: '画笔', Translate: '翻译', Education: '书', Lightbulb: '灯泡', Code: '代码', ChartBarVert: '图表', Target: '目标',
    Calendar: '日历', Email: '邮件', Briefcase: '公文包', UserGroup: '人', Heart: '心', Star: '星', GlobeGrid: '地球', Home: '家',
  };
  /** 频道颜色：S2 色板里有 200（底色）与 1000（图标）两档的色相，两行各五个。 */
  const CHANNEL_COLORS = ['magenta', 'red', 'orange', 'yellow', 'green', 'seafoam', 'cyan', 'blue', 'indigo', 'purple'];
  const CHANNEL_COLOR_LABEL = {magenta: '品红', red: '红', orange: '橙', yellow: '黄', green: '绿', seafoam: '海绿', cyan: '青', blue: '蓝', indigo: '靛蓝', purple: '紫'};
  const DEFAULT_CHANNEL_ICON = 'Chat';

  /** 没选过颜色的频道按 id 取一个，同一个频道每次一样。 */
  function defaultChannelColor(id) {
    let h = 0;
    for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return CHANNEL_COLORS[h % CHANNEL_COLORS.length];
  }
  /** bot 在侧栏与页头的图标与颜色：默认 bot 没选过时是 Layers、不着色；其余没选过的用对话气泡与按 id 取的颜色。 */
  function channelLook(channel) {
    const icon = CHANNEL_ICONS.includes(channel.icon) ? channel.icon : null;
    const color = CHANNEL_COLORS.includes(channel.color) ? channel.color : null;
    if (channel.kind === 'main') return {icon: icon || 'Layers', color};
    return {icon: icon || DEFAULT_CHANNEL_ICON, color: color || defaultChannelColor(channel.id)};
  }

  const NAME_MAX = 40;
  /** bot 的名字：必填，最多 40 字。 */
  function nameError(name) {
    const value = String(name || '').trim();
    if (!value) return '给这个 bot 起个名字';
    if (value.length > NAME_MAX) return `最多 ${NAME_MAX} 个字`;
    return null;
  }

  /** 归档确认框里的数（需求 §2.3）：还没解决的任务（建议与周期任务不算）、其中定时的（先不开始）、周期任务（会暂停）。 */
  function archiveImpact(items, channelId) {
    const open = items.filter(i => i.channelId === channelId && i.status !== 'resolved' && i.status !== 'suggested');
    const recurring = open.filter(i => i.recurring).length;
    return {open: open.length - recurring, scheduled: open.filter(i => i.status === 'scheduled' && !i.recurring).length, recurring};
  }
  /** 删除确认框里的数（需求 §2.3）：会停掉的进行中智能体任务、会删掉的任务（建议不算）与定时任务。 */
  function deleteImpact(items, channelId) {
    const mine = items.filter(i => i.channelId === channelId && i.status !== 'suggested');
    return {
      working: mine.filter(i => i.owner === 'agent' && i.status === 'active' && (!i.active || i.active.state === 'working')).length,
      tasks: mine.length,
      scheduled: mine.filter(i => i.status === 'scheduled').length,
    };
  }

  // ---- 频道设置与记忆 ----

  /** 频道设置（需求 §2.3、BOT-CH-03）：没写的项跟随全局；Agent 为 null 表示用 Bot 的默认 Agent。同时工作的任务数 1–6。 */
  const CHANNEL_SETTINGS = {driverId: null, model: null, defaultAccessMode: null, maxAccessMode: null, outputLanguage: '', private: false,
    concurrentThreads: 3, stallMinutes: null, dailyBudget: '', monthlyBudget: '', currency: 'USD'};
  const MAX_CONCURRENT = 6;
  function channelSettings(channel) {
    return {...CHANNEL_SETTINGS, ...(channel && channel.settings)};
  }

  /** 记忆的上限（需求 §11.7）：频道 16 KB，所有频道共用的偏好 8 KB；九成以上算快满。 */
  const MEMORY_LIMIT = {channel: 16 * 1024, user: 8 * 1024};
  const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`;
  function memoryUsage(text, scope) {
    const limit = MEMORY_LIMIT[scope === 'user' ? 'user' : 'channel'];
    const bytes = new TextEncoder().encode(String(text || '')).length;
    const over = bytes > limit;
    const near = !over && bytes > limit * 0.9;
    return {bytes, limit, over, near, label: [`${kb(bytes)} / ${kb(limit)}`, over ? '太长，没法保存。先删短一些。' : near ? '快满了：智能体会先整理再往里加。' : null].filter(Boolean).join(' · ')};
  }

  // ---- 右栏宽度 ----

  /** 右栏能拖的范围：至少 300，中间至少留 360。 */
  const SIDE_MIN = 300;
  const CENTER_MIN = 360;
  /**
   * 右栏各形态的默认宽：任务面板 340；任务详情占主区的 45%（480–640）；推进来的产物（视频编辑器、文档……）
   * 把中间压到 440 左右，至少 560。
   */
  function sideDefault(mode, available) {
    if (mode === 'detail') return Math.min(640, Math.max(480, Math.round(available * 0.45)));
    if (mode === 'output') return Math.max(560, available - 440);
    return 340;
  }
  /** 实际宽：拖过的用拖过的，否则用默认；都夹在 [300, 主区 − 360] 里。 */
  function sideWidth(mode, stored, available) {
    const max = Math.max(SIDE_MIN, available - CENTER_MIN);
    const want = stored == null ? sideDefault(mode, available) : stored;
    return {width: Math.round(Math.min(max, Math.max(SIDE_MIN, want))), min: SIDE_MIN, max};
  }

  // ---- 右栏页签（照 Home 功能区的页签，product-design §3.3）----
  /*
   * 右栏顶上是一条页签条：最前面固定「任务」页签（不在 tabs 里），后面是打开的任务与产物。
   * 页签簿 {tabs, active} 按频道各记一份；路由的 task / out 指当前的任务或产物页签，
   * 没有就是 active: null，显示固定页签。开与关用 Home 的 BC_HOME_WORKSPACE.open / close（只认 {tabs, active} 与 key）。
   */
  const workspaceTabs = () => root.BC_HOME_WORKSPACE;
  const emptyTabs = () => ({tabs: [], active: null});
  /** 页签簿的键：频道 id（没有就是默认频道）。 */
  const sideTabBook = r => r.id || 'chan_main';
  /** 路由里的页签：带 out 是那个任务的第 out 个产物，只带 task 是任务；都没有是 null。 */
  function sideTabFromRoute(r) {
    if (!r || !r.task) return null;
    const out = r.out == null || r.out === '' ? NaN : Number(r.out);
    return Number.isInteger(out) && out >= 0 ? {key: `out:${r.task}:${out}`, kind: 'output', task: r.task, index: out}
      : {key: `task:${r.task}`, kind: 'task', task: r.task};
  }
  /** 页签回到路由：任务只带 task，产物再带 out；null（固定页签）两个都清掉。 */
  const sideTabRoute = tab => (!tab ? {task: null, out: null} : tab.kind === 'output' ? {task: tab.task, out: String(tab.index)} : {task: tab.task, out: null});
  /** 按路由对齐页签簿：路由里的任务或产物没开就开在最后并选中；路由里没有就选固定页签，已开的都留着。没变时原样返回。 */
  function reconcileSideTabs(book, r) {
    const key = sideTabBook(r);
    const s = book[key] || emptyTabs();
    const tab = sideTabFromRoute(r);
    const next = tab ? workspaceTabs().open(s, tab) : {...s, active: null};
    return book[key] && JSON.stringify(next) === JSON.stringify(s) ? book : {...book, [key]: next};
  }
  /** 关掉一个页签；关的是当前的就选它右边那个（最后一个就选左边），一个不剩就回到固定页签。 */
  const closeSideTab = (state, key) => workspaceTabs().close(state, key);
  /** 排在最前的固定页签：只有「任务」。它也能关，页头的开关再打开。 */
  const FIXED_SIDE_TABS = ['tasks'];
  const openFixedTab = (open, kind) => FIXED_SIDE_TABS.filter(k => k === kind || open.includes(k));
  /**
   * 关掉正选着的固定页签后选谁：照关页签的规矩选它右边那个（第一个打开的页签）；
   * 一个不剩是 null（右栏收起，窄时回到对话）。返回页签键，固定页签是 `fixed:tasks`。
   */
  function afterFixedClose(open, kind, tabs) {
    const order = [...open.map(k => `fixed:${k}`), ...tabs.map(t => t.key)];
    const at = order.indexOf(`fixed:${kind}`);
    const rest = order.filter((_, i) => i !== at);
    return at < 0 ? null : rest[Math.min(at, rest.length - 1)] || null;
  }
  /** 右栏的形态（定宽用）：产物、任务详情，或固定页签自己（tasks）。 */
  const sideMode = (active, fixed) => (active ? (active.kind === 'output' ? 'output' : 'detail') : fixed);
  /**
   * 右栏占满（中间收起）时的两栏：左边是当前页签的上一层，右边是当前页签。
   * 产物 → 它的任务 | 产物；任务 → 任务列表 | 任务；固定页签 → 它自己 | 提示。
   */
  function fullColumns(active, fixed) {
    if (active && active.kind === 'output') return {left: {kind: 'task', task: active.task}, right: active};
    if (active) return {left: {kind: 'tasks'}, right: active};
    return {left: {kind: fixed}, right: null};
  }
  /** 占满时左栏的默认宽：任务列表 340、任务 440；右栏至少留 480。 */
  const FULL_LEFT = {tasks: 340, task: 440};
  const FULL_RIGHT_MIN = 480;
  function fullSplit(kind, stored, available) {
    const max = Math.max(SIDE_MIN, available - FULL_RIGHT_MIN);
    const want = stored == null ? FULL_LEFT[kind] || 360 : stored;
    return {width: Math.round(Math.min(max, Math.max(SIDE_MIN, want))), min: SIDE_MIN, max};
  }

  // ---- 任务面板 ----

  const PRIORITY_RANK = {high: 0, medium: 1, low: 2};
  /** 进行中段内的顺序（需求 §11.5）：待你审阅 → 需要你输入 → 已停下 → 工作中 → 等别人。 */
  const ACTIVE_RANK = {needsReview: 0, needsInput: 1, blocked: 2, working: 3, waitingOnOthers: 4};
  const RESOLVED_DAYS = 30;
  const RESOLVED_TAIL = 20;
  const SUGGESTIONS_MAX = 3;

  /** 同组内按优先级、截止日（没有的在后）、最近更新排。 */
  function compareWorkItems(a, b) {
    const rank = PRIORITY_RANK[a.priority || 'medium'] - PRIORITY_RANK[b.priority || 'medium'];
    if (rank) return rank;
    if ((a.dueOn || null) !== (b.dueOn || null)) {
      if (!a.dueOn) return 1;
      if (!b.dueOn) return -1;
      return a.dueOn.localeCompare(b.dueOn);
    }
    return b.updatedAt - a.updatedAt;
  }
  const activeState = item => (item.active && item.active.state) || 'working';
  const compareActive = (a, b) => ACTIVE_RANK[activeState(a)] - ACTIVE_RANK[activeState(b)] || compareWorkItems(a, b);
  const resolvedAt = item => (item.resolution && item.resolution.at) || item.updatedAt;

  function matchesFilter(item, filter) {
    if (filter === 'mine') return item.owner === 'user';
    if (filter === 'agent') return item.owner === 'agent';
    return true;
  }

  /** 任务面板的四个页签（需求 §11.5）；建议不在页签里，另放在页签上方。 */
  const TASK_TABS = ['active', 'upNext', 'scheduled', 'resolved'];
  /** 上次退出 BaoCut 时被打断、还没接着做的任务：有两件以上时任务面板顶上给「全部继续」。 */
  const interrupted = items => items.filter(i => i.status === 'active' && i.active && i.active.state === 'blocked' && i.active.code === 'interrupted');

  const TAB_LABEL = {active: '进行中', upNext: '接下来', scheduled: '定时', resolved: '已解决'};
  /** 一条任务落在哪个页签；建议不落在任何页签。 */
  const tabOf = item => (item.status === 'suggested' ? null : item.status);

  /**
   * 任务面板的四个页签（需求 §11.5）：进行中（按子状态分组：待你审阅 → 需要你输入 → 已停下 → 工作中 → 等别人，空组不列）、
   * 接下来、定时（按开始时刻）、已解决（最近 20 条、30 天内）；建议另放，最多 3 条。
   */
  function taskSections(items, filter, now, showAllDone) {
    const shown = items.filter(i => matchesFilter(i, filter));
    const active = [];
    for (const item of shown.filter(i => i.status === 'active').sort(compareActive)) {
      const state = activeState(item);
      const group = active[active.length - 1];
      if (group && group.state === state) group.items.push(item);
      else active.push({state, items: [item]});
    }
    const cutoff = now - RESOLVED_DAYS * 86400000;
    const resolved = shown.filter(i => i.status === 'resolved').sort((a, b) => resolvedAt(b) - resolvedAt(a));
    const recent = showAllDone ? resolved : resolved.filter(i => resolvedAt(i) >= cutoff).slice(0, RESOLVED_TAIL);
    return {
      suggested: shown.filter(i => i.status === 'suggested').sort(compareWorkItems).slice(0, SUGGESTIONS_MAX),
      active,
      upNext: shown.filter(i => i.status === 'upNext').sort(compareWorkItems),
      scheduled: shown.filter(i => i.status === 'scheduled').sort((a, b) => (a.startAt || 0) - (b.startAt || 0) || compareWorkItems(a, b)),
      done: recent,
      moreDone: resolved.length - recent.length,
    };
  }

  /** 页签上的条数；已解决只列一段，不计数。 */
  function tabCounts(sections) {
    return {
      active: sections.active.reduce((n, g) => n + g.items.length, 0),
      upNext: sections.upNext.length,
      scheduled: sections.scheduled.length,
      resolved: 0,
    };
  }

  /** 打开面板时选中的页签：第一个有任务的页签，都空时是进行中（需求 §11.5）。 */
  function defaultTab(sections) {
    const counts = tabCounts(sections);
    return TASK_TABS.find(k => (k === 'resolved' ? sections.done.length > 0 || sections.moreDone > 0 : counts[k] > 0)) || 'active';
  }

  /** 批里一件任务的标题拆成前半与语言名：同一批的前半都一样，地方窄时只截前半（BOT-VE-09）。 */
  function splitBatchTitle(item) {
    const at = item.batch ? item.title.lastIndexOf(' · ') : -1;
    return at > 0 ? {head: item.title.slice(0, at), tail: item.title.slice(at)} : {head: item.title, tail: ''};
  }
  /** 任务行「⋯」里的快捷操作（需求 §11.5）。 */
  function quickActions(item) {
    if (item.recurring) return [item.paused ? 'resume' : 'pause'];
    if (item.status === 'upNext' || item.status === 'scheduled') return item.owner === 'agent' ? ['start', 'markDone', 'dismiss'] : ['markDone', 'dismiss'];
    if (item.status === 'active') {
      if (item.owner === 'user') return ['markDone', 'dismiss'];
      return activeState(item) === 'blocked' ? ['refresh', 'markDone', 'dismiss'] : ['stop', 'refresh', 'markDone'];
    }
    if (item.status === 'resolved') return ['reopen'];
    return [];
  }
  const refText = (sign, text) => sign + (/[\s"']/.test(text) ? `"${text.replace(/"/g, '\\"')}"` : text);
  /** 输入框里 @ 与 # 的候选（BOT-SG-06）：@ 是这个 bot 的任务做出来的视频与文件，# 是它的任务，没做完的在前。 */
  function composerRefs(filter, items) {
    const sign = String(filter || '')[0];
    const q = String(filter || '').slice(1).toLowerCase();
    const hit = label => !q || label.toLowerCase().includes(q);
    if (sign === '#') {
      const closed = i => Number(i.status === 'resolved');
      return items.filter(i => hit(i.title) && !(i.resolution && i.resolution.kind === 'merged'))
        .sort((a, b) => closed(a) - closed(b) || (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 20)
        .map(i => ({id: i.id, label: i.title, sub: statusOf(i).label, insert: refText('#', i.title)}));
    }
    const seen = new Set();
    return items.flatMap(i => (i.outputs || []).map((o, n) => ({id: `${i.id}/${n}`, label: o.label, sub: i.title, insert: refText('@', o.label)})))
      .filter(r => r.label && hit(r.label) && !seen.has(r.label) && seen.add(r.label)).slice(0, 20);
  }
  const QUICK_LABEL = {start: '开始', markDone: '标为完成', dismiss: '放弃', stop: '停止', refresh: '刷新', reopen: '重新打开', pause: '暂停这个定时', resume: '恢复这个定时'};

  /** 快捷操作落到任务上（演示：只改状态，不跑智能体）。 */
  function applyAction(item, action, now) {
    if (action === 'pause' || action === 'resume') return {...item, paused: action === 'pause'};
    const base = {...item, updatedAt: now};
    if (action === 'start') return {...base, status: 'active', active: {state: 'working'}};
    if (action === 'markDone') return {...base, status: 'resolved', active: undefined, question: undefined, resolution: {kind: 'done', at: now}};
    if (action === 'dismiss') return {...base, status: 'resolved', active: undefined, question: undefined, resolution: {kind: 'dismissed', at: now}};
    if (action === 'stop') return {...base, active: {state: 'blocked', reason: '你停下了这个任务'}};
    if (action === 'reopen') return {...base, status: 'upNext', resolution: undefined};
    if (action === 'refresh') return {...base, active: {state: 'working'}};
    return item;
  }

  /** 新建任务（需求 §4.4）：默认「我来做」、进「接下来」；交给智能体且勾了「现在开始」才直接开始。 */
  const NEW_TASK_DEFAULTS = {owner: 'user', start: false};
  function newTask({id, channelId, title, owner, start}, now) {
    const go = owner === 'agent' && !!start;
    return {id, channelId, title: String(title).trim(), owner, priority: 'medium', updatedAt: now,
      status: go ? 'active' : 'upNext', ...(go ? {active: {state: 'working'}} : {}),
      steps: [], finishedSteps: [], outputs: [], updates: []};
  }

  // ---- 产物与周期任务 ----

  /** 产物的种类：图标与文字（任务卡与任务详情的产物）。`file` 是下载好的原文件，在文件夹中显示，不在右栏打开。 */
  const OUTPUT_KIND = {
    video:    {icon: 'Video',          label: '视频'},
    image:    {icon: 'Image',          label: '图片'},
    subtitle: {icon: 'CloseCaptions',  label: '字幕'},
    doc:      {icon: 'FileText',       label: '文档'},
    file:     {icon: 'Folder',         label: '文件'},
  };
  /** 建一条周期任务：交给智能体，到点自己开工。`template` 是 {title, text, every, next(now)}。 */
  function taskFromTemplate({id, channelId, template}, now) {
    return {...newTask({id, channelId, title: template.title, owner: 'agent', start: false}, now),
      status: 'scheduled', recurring: true, every: template.every, startAt: template.next(now), description: `${template.every}：${template.text}`};
  }

  /**
   * 把一条普通会话收进 bot（BOT-TK-10）：一件停在「待你审阅」的任务，`marker` 是任务会话开头那条「分叉自…」（带着原会话的记录）。
   * 不自动开工，在任务里回一句才接着做；原会话不动。
   */
  function taskFromSession({id, channelId, session, marker}, now) {
    return {...newTask({id, channelId, title: session.title || '新会话', owner: 'agent', start: false}, now),
      status: 'active', active: {state: 'needsReview', reason: `从会话「${session.title || '新会话'}」收进来的。在任务里回一句就接着做。`},
      importedFrom: session.id, marker, thread: []};
  }
  /** 这条会话在这个 bot 里还没做完的那件任务；有就打开它，不再收一次。 */
  const importedTask = (items, channelId, sessionId) =>
    items.find(i => i.channelId === channelId && i.importedFrom === sessionId && i.status !== 'resolved') || null;
  /** 会话在跑或在等你时不能收。 */
  const canImportSession = session => session.status !== 'running' && session.status !== 'waiting' && (session.messages || []).some(m => m.role === 'user');

  /** 最后一条智能体消息带的提示芯片；之后用户又说了话就不再显示（BOT-SG-01）。 */
  function openChips(timeline) {
    for (let i = timeline.length - 1; i >= 0; i--) {
      const t = timeline[i];
      if (t.kind !== 'message') continue;
      return t.role === 'assistant' && t.chips && t.chips.length ? t.chips : null;
    }
    return null;
  }

  const root = typeof window !== 'undefined' ? window : globalThis;
  root.BC_BOT = {composerRefs, STATUS, ACCESS_LABEL, RELAY, QUICK_LABEL, NEW_TASK_DEFAULTS, statusKey, statusOf, needsUser, nextLine, waitsFor, batchOf, batchReady, channelSummaries,
    CHANNEL_ICONS, CHANNEL_ICON_LABEL, CHANNEL_COLORS, CHANNEL_COLOR_LABEL, DEFAULT_CHANNEL_ICON,
    defaultChannelColor, channelLook, NAME_MAX, nameError, archiveImpact, deleteImpact, compareWorkItems, matchesFilter, TASK_TABS, TAB_LABEL, interrupted, tabOf, taskSections, tabCounts, defaultTab, splitBatchTitle, quickActions, applyAction, newTask, openChips,
    OUTPUT_KIND, taskFromTemplate, taskFromSession, importedTask, canImportSession, CHANNEL_SETTINGS, MAX_CONCURRENT, channelSettings,
    MEMORY_LIMIT, memoryUsage, SIDE_MIN, CENTER_MIN, sideDefault, sideWidth, sideTabBook, sideTabFromRoute, sideTabRoute, reconcileSideTabs, closeSideTab,
    FIXED_SIDE_TABS, openFixedTab, afterFixedClose,
    sideMode, fullColumns, FULL_LEFT, FULL_RIGHT_MIN, fullSplit};
})();
