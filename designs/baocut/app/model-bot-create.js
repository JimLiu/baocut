/* BaoCut 原型 — 用对话新建 bot（docs/design/bots/bots-design.md §5.3、§11.4）
   window.BC_BOT_CREATE。无 React、无 DOM；只在 App 入口加载。真实实现里由智能体起草，原型按关键词拼一份说明。

   在任何 bot 的对话里说「建一个 bot，专门……」，它回一张草稿卡（时间线里的 `proposal` 条目）：
     {kind: 'proposal', id, status: 'pending'|'accepted'|'declined'|'stale', resultId, proposal}
     proposal 是 {type: 'channel', name, purpose, icon, color, scene, brief}，或内置的已经能做这件事时的 {type: 'definition', definitionId, brief}
   只有用户点卡上的按钮才建；打字说「好」不算。卡还待定时接着说的话是在改草稿：旧卡作废（stale），出一张新的。
   草稿只有名称、说明、图标与颜色，访问模式与预算只能由用户在设置里改。模型也不归智能体定：用户在「添加 bot」页选了的，
   记在卡片条目的 `agents` 上（和 proposal 平级），改草稿、另起一份时跟着走；没选是 null，跟随默认。 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;
  const B = () => root.BC_BOT;
  const BOTS = () => root.BC_BOTS;
  const SIM = () => root.BC_BOT_SIM;

  // ---- 这句话是不是在说建 bot ----

  /** 从句首认：「帮我建一个……的 bot」「新建一个 bot：……」。bot 后面跟着别的词（bot 怎么用、bot 的视频）说的是内容，不算。 */
  const WANTS = /^(?:请|麻烦|帮我|给我|我想要?|我要|想要?|再|另外|[，,\s])*(?:新建|创建|建立|建|做|加|弄|来|要)?(?:一个|个|一)?([^\n。？?]{0,40}?)(?:bot|机器人)(?=\s*(?:$|[，,。：:；;！!]|帮|专门|负责|来|用来|每|把|给|替|叫|名))/i;
  const VERB = /^(?:请|麻烦|帮我|给我|我想要?|我要|想要?|再|另外|[，,\s])*(?:新建|创建|建立|建|做|加|弄|来|要)/;
  function wants(text) {
    const s = String(text || '').trim();
    const m = WANTS.exec(s);
    return !!m && (VERB.test(s) || /^(我想要|想要|我要)/.test(s)) && !/怎么|如何|怎样/.test(m[0]);
  }
  /** 「添加 bot」页里写的那句：没提到 bot 就补上，对话里看到的就是发出去的。 */
  const ask = text => (wants(text) ? text.trim() : `新建一个 bot：${text.trim()}`);

  const LEAD = /^(?:这个|它|他|能够?|可以|会(?!议)|要(?!点)|来|用来|专门|负责|帮我|给我|替我|[，,：:。\s])+/;
  /** 去掉「建一个 bot」这层壳，留下它要做的事；壳前面的修饰（「翻译日语视频的 bot」）也算。 */
  function briefOf(text) {
    const s = String(text || '').trim();
    const m = WANTS.exec(s);
    if (!m) return s.replace(LEAD, '').trim();
    const before = m[1].replace(/的\s*$/, '').trim();
    const after = s.slice(m[0].length).replace(LEAD, '').trim();
    return [before, after].filter(Boolean).join('，').replace(LEAD, '');
  }

  // ---- 内置的能不能直接用 ----

  const SCENE = {subtitles: 'subtitle-translate', edit: 'video-edit', shorts: 'short-clips', make: 'video-maker', notes: 'meeting-notes', record: 'screen-recording'};
  const PLAIN = {
    subtitles: /双语|字幕|翻译|视频|外语/g, edit: /剪辑|剪成|剪|视频|素材|片子/g, shorts: /长视频|短视频|短片|切|竖屏|视频/g,
    make: /讲解视频|做成视频|视频/g, notes: /会议|开会|纪要|录音|录像|整理|总结|转录|转写/g, record: /录屏|录制|屏幕|录/g,
  };
  const FILLER = /帮我|我的?|专门|负责|用来|自动|一下|把|成|的|给|做|写|加上?|和|并|[，,。；;：:、\s]/g;
  /** 先看第一个分句：「把播客切成短片，标题用疑问句」是切短片，不是写标题。 */
  const kindOf = brief => SIM().kindOf(brief.split(/[，,。；;\n]/)[0]) || SIM().kindOf(brief);
  /** 话里除了这类活本身没有别的要求，内置的就够用；有要求就另写一份。 */
  function plainDefinition(brief) {
    const kind = kindOf(brief);
    if (!SCENE[kind]) return null;
    return brief.replace(PLAIN[kind], '').replace(FILLER, '').length <= 1 ? SCENE[kind] : null;
  }

  // ---- 起草 ----

  const TOPIC = /播客|课程|直播|访谈|游戏|产品|新闻|教程|讲座|电影|旅行|美食|会议/;
  const DOES = /汇总|整理|总结|收集|搜集|检查|查找|提醒|对比|归类|改写|校对|润色|配音|配乐|封面|画图/;
  const KIND_NAME = {subtitles: '字幕', shorts: '短片', edit: '剪辑', make: '视频', notes: '纪要', record: '录屏', publish: '发布文案'};
  const OPENING = {make: '收到主题或资料先出方案。默认做法：', record: '用户说要录什么就开始准备。默认做法：'};
  const HOW = {
    subtitles: () => ['先润色转写，再翻译；人名、产品名、术语前后统一。', '原文和译文都放到画面上，译文要像母语者说话。'],
    shorts: b => ['每支只讲一个完整的意思，没看过原片的人也能看懂。', `${/横屏/.test(b) ? '横屏' : '竖屏'}${/不(要|加|用|带)字幕/.test(b) ? '' : '，带字幕'}，开头几秒就要让人想看下去。`],
    edit: b => ['先看完全部素材再剪，保留原意。', `${/不(要|加|用|带)字幕/.test(b) ? '' : '有人说话的地方加字幕；'}不改动、不删除原素材。`],
    make: () => ['先用几句话给出方案，用户点头后再做。', '事实、数字和引文要有出处，查不到的不写。'],
    notes: b => ['先转写，分清谁在说话；认不出名字的写「说话人 1」，不猜。', /只/.test(b) ? '每条注明录音里的时间。' : '依次写决定、待办、没定的问题，每条注明录音里的时间。'],
    record: () => ['照用户说的填好录制启动器，开始录由用户自己按。', '剪掉口误、停顿和等加载的空档，操作的地方放大到看得清。'],
    publish: () => ['标题给几个不同角度的，标出最推荐的一个。', '只写视频里讲到的，不夸大。'],
    other: () => ['一件独立的活开一件任务。', '用户没说清的，自己定一个合理的做法，在报告里写明。'],
  };
  const NAMED = /^(?:名字|名称)?(?:就|改|要)*(?:叫(?:做|作)?|改名(?:叫|为|成)?|(?:名字|名称)(?:是|用|改成|改为|换成))\s*[「“"]?([^」”"，。]+)[」”"]?$/;
  const asUser = s => s.replace(/我们|我/g, '用户');
  const sentence = s => asUser(s.replace(/[。；;，,\s]+$/, '')) + '。';

  function nameOf(brief, kind, taken) {
    const topic = (TOPIC.exec(brief) || [''])[0];
    const lang = kind === 'subtitles' ? (SIM().askedLanguage(brief) || '') : '';
    // 没认出主题：第一句够短就直接当名字，否则退到「汇总助手」「新助手」。
    const short = brief.split(/[，,。；;\n]+/)[0].trim().replace(LEAD, '').replace(/^给/, '');
    const does = DOES.exec(brief);
    const plain = topic || does ? `${topic || does[0]}助手` : short && short.length <= 8 ? short : '新助手';
    const base = kind ? `${kind === 'notes' && !topic ? '会议' : topic}${lang}${KIND_NAME[kind]}` : plain;
    return unique(base, taken);
  }
  function unique(base, taken) {
    let name = base;
    for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
    return name;
  }
  /** 已经有的名字，没启用的内置 bot 也算。 */
  const namesIn = state => [...BOTS().DEFINITIONS, ...(state.channels || []).filter(c => !c.archived)].map(c => c.name);

  /** 按一句话起草：第一个分句是它负责的事，后面的分句各成一条要求，再补上这类活的默认做法。 */
  function draft(brief, state) {
    const kind = kindOf(brief);
    const taken = namesIn(state);
    const parts = brief.split(/[，,。；;\n]+/).map(s => s.trim()).filter(Boolean);
    const named = parts.map(p => NAMED.exec(p)).find(Boolean);
    const [task = '', ...rules] = parts.filter(p => !NAMED.test(p));
    const def = SCENE[kind] ? BOTS().definition(SCENE[kind]) : null;
    const used = (state.channels || []).map(c => B().channelLook(c).color);
    const purpose = [
      `你负责${sentence(task.replace(LEAD, '') || '用户交给你的活')}`,
      '',
      OPENING[kind] || '收到东西就直接开始，不用再确认。默认做法：',
      ...rules.map(r => `- ${sentence(r)}`),
      ...HOW[kind || 'other'](brief).map(l => `- ${l}`),
      '- 用户这次说了别的要求，以这次为准。',
      '',
      '不主动导出文件；用户要成片或字幕文件时再导出。',
      '',
      '只有这种情况停下来问：给的东西和要做的事对不上。',
    ].join('\n');
    return {type: 'channel', name: named ? named[1].trim().slice(0, B().NAME_MAX) : nameOf(brief, kind, taken), purpose,
      icon: def ? def.icon : kind === 'publish' ? 'Edit' : B().DEFAULT_CHANNEL_ICON, color: B().CHANNEL_COLORS.find(c => !used.includes(c)) || 'blue', scene: def ? def.id : null, brief};
  }

  const COLOR = {红: 'red', 橙: 'orange', 黄: 'yellow', 绿: 'green', 青: 'cyan', 蓝: 'blue', 紫: 'purple', 粉: 'magenta'};
  /** 接着说的一句改在草稿上：改名、换颜色，别的都当成一条新要求，插在「默认做法」的最前面。 */
  function revise(p, words) {
    const named = NAMED.exec(words);
    if (named) { const name = named[1].trim().slice(0, B().NAME_MAX); return {proposal: {...p, name}, what: `名字换成了「${name}」`}; }
    const hue = /颜色|色/.test(words) && Object.keys(COLOR).find(k => words.includes(k));
    if (hue) return {proposal: {...p, color: COLOR[hue]}, what: `颜色换成了${hue}色`};
    const rule = words.replace(/^(?:再|另外|还有|然后|还要|也要|[，,\s])*(?:(?:加|补)上?(?:一条|一句|一点)?[：:，,]?)?/, '').trim() || words;
    const lines = p.purpose.split('\n');
    const at = lines.findIndex(l => l.endsWith('默认做法：'));
    lines.splice(at < 0 ? lines.length : at + 1, 0, `- ${sentence(rule)}`);
    return {proposal: {...p, purpose: lines.join('\n')}, what: '说明里加了一条'};
  }

  // ---- 一回合 ----

  const DROP = /^(算了|不用了?|不建了?|不要了|先不建|先不用)[吧了。！!\s]*$/;
  const YES = /^(好的?|可以|行|嗯|对|建吧|建立|启用|就这样|没问题|确认|同意|ok)[吧了啊呀的。！!\s]*$/i;
  /** 模型、权限与预算不归它定：草稿里没有，说到时告诉用户去哪里改。 */
  const SETTINGS = /模型|推理强度|访问模式|权限|预算/;
  /** 还待定、而且之后用户没再说过别的话的那张卡；只是问它或说「好」的（aside）不算。 */
  function openProposal(entries) {
    for (let i = entries.length - 1; i >= 0; i--) {
      const t = entries[i];
      if (t.kind === 'proposal') return t.status === 'pending' ? t : null;
      if (t.kind === 'message' && t.role === 'user' && !t.aside) return null;
    }
    return null;
  }
  /** 上一句是在问「它负责什么」：返回那句问话，否则 null。 */
  const askedForBrief = entries => { const last = entries.filter(t => t.kind === 'message').pop(); return last && last.asksBot ? last : null; };

  /** 用户选的模型跟着新卡走；还在问「它负责什么」时先记在那句问话上。 */
  const withAgents = (made, agents) => (agents && (made.proposal || made.asksBot) ? {...made, agents} : made);

  function propose(brief, state, force) {
    if (!brief) return {say: '它负责什么？说一句就行，比如「每周把播客切成 3 条竖屏短片」。', asksBot: true};
    const definitionId = force ? null : plainDefinition(brief);
    if (!definitionId) return {say: '按你说的起草了一份。要改哪里直接说，合适就点「建立」。', proposal: draft(brief, state)};
    const {def, channel, state: s} = BOTS().catalog(state).find(c => c.def.id === definitionId);
    const name = channel ? channel.name : def.name;
    return {proposal: {type: 'definition', definitionId, brief}, say: s === 'on' ? `你已经有「${name}」了，把东西给它就行。想要不一样的，说说哪里不一样，我另外起草一个。`
      : s === 'archived' ? `你归档过一个「${name}」，恢复就能接着用。想要不一样的，说说哪里不一样，我另外起草一个。`
        : `内置的「${name}」就是做这个的，启用就能用。想要不一样的，说说哪里不一样，我另外起草一个。`};
  }

  /** 内置的就能做，但用户还是要自己的一个：照原话起草。 */
  const another = ({id, proposal, agents}, state) => withAgents({...propose(proposal.brief, state, true), settle: {id, status: 'stale'}}, agents);

  /**
   * 这一句归不归「建 bot」管：不归是 null，照平常接活。归它管时是 {say, proposal?, agents?, asksBot?, settle?, aside?}；`agents` 是在「添加 bot」页选的模型；
   * `settle` 是上一张卡怎么收场 {id, status}，`aside` 是没动那张卡、接着还能改。明说要建 bot 的，带着链接也算；接着改草稿的话里有链接或文件，就当成新的活。
   */
  function turn({text, files, entries, state, agents}) {
    const words = String(text || '').trim();
    if (wants(words)) return withAgents(propose(briefOf(words), state), agents);
    if (!words || (files || []).length || SIM().linksOf(words).length) return null;
    const asked = askedForBrief(entries);
    if (asked) return DROP.test(words) ? {say: '好，先不建。'} : withAgents(propose(briefOf(words), state), asked.agents);
    const open = openProposal(entries);
    if (!open) return null;
    const p = open.proposal;
    // 已经有的 bot 用它自己的设置，不提默认
    const own = p.type === 'definition' && BOTS().catalog(state).find(c => c.def.id === p.definitionId).state !== 'off';
    const now = own ? '' : open.agents ? '，模型先用你选的那个' : '，先跟随你的默认';
    if (SETTINGS.test(words)) return {say: `模型、权限和预算不由我定${now}。要换的话，${p.type === 'channel' ? '建好后在它的设置里改，或者点「先改再建」' : '在它的设置里改'}。`, aside: true};
    if (/[?？]$/.test(words)) return null;
    if (DROP.test(words)) return {say: '好，先不建。', settle: {id: open.id, status: 'declined'}};
    if (YES.test(words)) return {say: `点卡片上的${p.type === 'channel' ? '「建立」' : '按钮'}就好，这一下要你自己点。`, aside: true};
    if (kindOf(words) === 'record') return null;
    const settle = {id: open.id, status: 'stale'};
    if (p.type === 'definition') return /^(还是)?(新建|自己建|另建|另外建|再建)/.test(words) ? another(open, state) : withAgents({...propose(`${p.brief}，${words}`, state, true), settle}, open.agents);
    const {proposal, what} = revise(p, words);
    return withAgents({say: `改好了：${what}。合适就点「建立」。`, proposal, settle}, open.agents);
  }

  root.BC_BOT_CREATE = {wants, ask, briefOf, plainDefinition, draft, revise, openProposal, another, turn};
})();
