/* Agent 会话线程的工具步骤行、工作记录折叠与回合页脚（只在 App 入口加载）。

   - 步骤行：固定的类别名（运行命令 / 读取文件 / 修改文件 / 搜索 / 其他工具）+ 次级摘要（命令、相对路径、查询词）；
     BaoCut 自己的工具按工具与参数另起类别名与图标（「转录 · moss-transcribe · 3 分 26 秒」，model-agent-tools.js），摘要用正文字体。
     运行中标签上一道扫光代替转圈，类别图标换成像素加载图形（PixelLoader，按类别轮换几个图）；折叠行右侧是非零退出码与耗时；失败换警示色图标，展开后多一段「错误」；
     合成语音 / 生成图片失败且有去处时，「错误」下面多一个去处按钮（去登录 / 去设置启用 / 重试）。
     运行中还没有输出时展开区是 3 行骨架，完成后才写「没有输出」；输出是 unified diff 时按行上色。
   - 工作记录：两段文字之间的工具与变更回执收成一行灰字摘要（BC_AGENT.workSummary）+ 箭头，有失败也是灰字、只多写「N 项失败」（2026-10-09，
     product-design §3.2.2）；点开是一个带边框的框，按先后一行一步、一行一张回执（回执的撤销 / 恢复在行里），行间分隔线；
     框里每一行还能再点开看输入、输出与错误。
     会话在跑、这一组里有一步在跑时，摘要行换成那一步：加载图形 + 扫光的类别名 + 进度与已用时间，默认也折叠；点开后框里那一行换成静止图标。
   - 回合页脚：运行中「正在工作 · 0:42」每秒跳（只有这个小组件与摘要行上的那一步自己计时，线程不跟着每秒重渲），前面一个通用序列的加载图形（与正文左边对齐，不进头像那一列），等你允许时不放；
     完成后「已工作 1:03」，hover 换成结束时刻；右侧复制这一轮的回复正文（Markdown 源码，不含工具与思考）。
   - 子智能体（issue 149，model-agent-subagents.js）：那一步的状态跟子智能体本身走——在后台跑的，交出它的调用当场返回，
     这一轮结束了它也还转着、计着时；标签写类型 · 后台 · 步数 · 用时，行尾「查看」在功能区开它的标签。展开是交给它的话（任务）、
     它走的工具步骤、在跑时它此刻在做的、失败的原因、交回来的结论。它说的话只在功能区的标签里看。
     这一组里有在跑的后台子智能体时，摘要行即使这一轮已经结束也换成它（加载图形 + 扫光 + 已用时间）。
   - 加载图形（product-design §3.2.2 的「进行状态」）：@react-spectrum/ai 的 PixelLoader。哪个类别用哪几个图只写在
     model-agent-loader.js（BC_AGENT_LOADER），这里按键把名字换成像素格并缓存——PixelLoader 拿到新的数组引用会从头播。
     一个会话里最多两处在动：正在跑的那一步（在工作记录的摘要行上）与回合页脚；跑完的摘要行与会话输入框不放动画。 */
(function () {
  const {useState, useEffect} = React;
  const AG = window.BC_AGENT;
  const TURN = window.BC_AGENT_TURN;
  const A = window.RSP.AI;
  const {AgentCopyButton: CopyButton} = window;

  const SUB = window.BC_AGENT_SUBAGENTS;
  /* 这些行属于哪条会话：子智能体的「查看」要开那条会话的功能区标签（编辑器侧栏里的会话也一样）。AgentThread 在列表外提供。 */
  const SessionScope = React.createContext(null);
  const KIND_ICON = {command: 'tools', read: 'folder', edit: 'edit', search: 'search', fetch: 'web', agent: 'sparkle', other: 'more'};

  /* 加载图形：'thinking' 是通用序列，其余是步骤类别。按键缓存，数组引用稳定；一个图都取不到时返回 undefined（PixelLoader 用默认图形）。 */
  const LOADER_CACHE = new Map();
  function agentLoader(key) {
    if (!LOADER_CACHE.has(key)) {
      const L = window.BC_AGENT_LOADER;
      const names = !L ? null : key === 'thinking' ? L.THINKING : L.forKind(key);
      LOADER_CACHE.set(key, (L && L.resolve(names, A.loader)) || undefined);
    }
    return LOADER_CACHE.get(key);
  }

  function DiffView({text}) {
    return <pre tabIndex={0} className="astep__diff">{TURN.diffLines(text).map((l, i) =>
      <span key={i} className={`astep__dl astep__dl--${l.type}`}>{l.text || ' '}{'\n'}</span>)}</pre>;
  }

  function Skeleton() {
    return <div className="astep__skel" aria-label="等待输出"><span /><span /><span /></div>;
  }

  /* 子智能体在跑时的已用时间：按它的开始时刻自己每秒跳，只重渲这一个字。 */
  function SubClock({m, className}) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
    const ms = SUB.elapsedMs(m, now);
    return ms == null ? null : <span className={className}>{TURN.formatElapsed(ms)}</span>;
  }

  /* 子智能体那一步展开后的内容：任务、步骤、此刻在做的、错误、结论。前台的旧数据没有 `agent`，照旧写「输出」。 */
  function SubagentDetail({m, still}) {
    const a = m.agent || {};
    const state = SUB.state(m);
    const nested = SUB.steps(m);
    const now = SUB.current(m, TURN.toolStep);
    const result = a.result || (SUB.background(m) ? null : m.out);
    return <>
      {a.prompt ? <section className="astep__sec"><header>任务<CopyButton text={a.prompt} /></header>
        <pre tabIndex={0} className="astep__prose">{a.prompt}</pre></section> : null}
      {nested.length ? <ol className="asteps asteps--nested" aria-label="子智能体的步骤">
        {nested.map((s) => <ToolStep key={s.id} m={s} still={still} />)}</ol> : null}
      {now ? <p className="astep__now"><span className="astep__now-k">现在</span><span className="astep__now-v">{now}</span></p> : null}
      {state === 'failed' ? <section className="astep__sec astep__sec--err"><header>错误</header>
        <pre tabIndex={0}>{a.error || m.error || '子智能体没有完成'}</pre></section> : null}
      {result && state !== 'run' ? <section className="astep__sec"><header>{a.result ? '结论' : '输出'}<CopyButton text={result} /></header>
        {/* 交回来的结论是它的最后一段回复（Markdown），照回复正文渲染；旧数据的输出照旧等宽 */}
        {a.result ? <div tabIndex={0} className="astep__md"><window.AgentMarkdown text={result} /></div> : <pre tabIndex={0}>{result}</pre>}</section>
        : state === 'done' && !nested.length ? <p className="astep__none">没有输出</p> : null}
    </>;
  }

  /** 一次工具调用。跑着的写入任务的进度读任务记录（同源，不另存）。`still`：加载图形已在工作记录的摘要行上，这一行用静止图标。
      交给子智能体的一步带 `substeps`：子智能体自己走的步骤，展开后排在详情最前面，一步一行，也能再展开。 */
  function ToolStep({m, still}) {
    const app = useApp();
    const scopeSid = React.useContext(SessionScope);
    const [open, setOpen] = useState(false);
    const step = TURN.toolStep(m);
    /* 子智能体：状态与标签跟它自己走（后台的那一步早就返回了） */
    const sub = !!(SUB && SUB.isSubagent(m));
    const subState = sub ? SUB.state(m) : null;
    const status = sub ? (subState === 'run' || subState === 'failed' ? subState : 'done') : TURN.toolStatus(m.status);
    const task = m.taskId ? app.tasks.find((t) => t.id === m.taskId) : null;
    const pct = status === 'run' && task && task.status === 'running' ? task.pct : null;
    const meta = sub ? SUB.meta(m, null, TURN.formatElapsed) : TURN.stepMeta(m);
    if (pct != null) meta.unshift(`${pct}%`);
    const diff = m.out && (step.kind === 'edit' || TURN.looksLikeDiff(m.out));
    const input = m.cmd || (m.tool && window.BC_AGENT_TOOLS ? window.BC_AGENT_TOOLS.callText(m.tool, m.args) : null);
    /* 合成语音 / 生成图片失败不另出卡（视频卡与下载卡只收视频上的活）：去处按钮留在展开的步骤行里 */
    const CARDS = window.BC_AGENT_CARDS;
    const fix = status === 'failed' && task && CARDS && CARDS.CANDIDATE_KINDS[task.kind] && task.status === 'error' ? CARDS.remedy(task) : null;
    /* 内置浏览器的一步（docs/design/browser §5、§9）：行尾一个「查看」，在功能区显示那个标签；与展开行的按钮并排，不套在里面 */
    const browse = window.BC_HOME_BROWSER && app.showBrowserTab ? window.BC_HOME_BROWSER.stepTarget(m) : null;
    /* 子智能体的一步同样一个「查看」：在功能区开它的标签（交给它的话 + 完整记录） */
    const view = browse ? {label: `查看 ${step.summary || '这个标签'}`, run: () => app.showBrowserTab(browse)}
      : sub && app.openWorkspaceSubagent ? {label: `查看子智能体：${step.summary || '完整记录'}`, run: () => app.openWorkspaceSubagent(m.id, scopeSid || undefined)} : null;
    const row = <BCAction className="astep__row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {/* 14px 的像素图放进 16px 的图标画布（S2 图标的紧凑档），换图标时这一行不动 */}
        {status === 'run' && !still ? <span className="astep__ic astep__loader"><A.PixelLoader icon={agentLoader(step.kind)} size={14} /></span>
          : <Ic n={status === 'failed' ? 'alert' : subState === 'stopped' ? 'stop' : step.icon || KIND_ICON[step.kind]} className="ic--14 astep__ic" />}
        <span className={cx('astep__label', status === 'run' && 'is-shimmer')}>{step.label}</span>
        <span className={cx('astep__sum', (step.icon || sub) && 'astep__sum--plain')}>{step.summary}</span>
        {/* 子智能体的类型与「后台」在窄处先让位，给交给它的事留地方（agent-subagents.css） */}
        {meta.map((x) => <span key={x} className={cx('astep__meta', sub && (x === m.info.agentType || x === '后台') && 'astep__meta--opt')}>{x}</span>)}
        {sub && status === 'run' ? <SubClock m={m} className="astep__meta" /> : null}
        <Ic n={open ? 'chevdown' : 'chevright'} className="ic--14 astep__chev" />
      </BCAction>;
    return <li className={cx('astep', `is-${status}`)}>
      {view ? <div className="astep__line">{row}
        <window.RSP.ActionButton size="XS" isQuiet UNSAFE_className="astep__view" aria-label={view.label}
          onPress={view.run}>查看</window.RSP.ActionButton></div> : row}
      {open && sub ? <div className="astep__detail"><SubagentDetail m={m} still={still} /></div> : null}
      {open && !sub ? <div className="astep__detail">
        {m.substeps && m.substeps.length ? <ol className="asteps asteps--nested" aria-label={step.label}>
          {m.substeps.map((s) => <ToolStep key={s.id} m={s} still={still} />)}</ol> : null}
        {pct != null ? <Progress value={pct} /> : null}
        {input ? <section className="astep__sec"><header>输入<CopyButton text={input} /></header><pre tabIndex={0}>{input}</pre></section> : null}
        {status === 'failed' ? <section className="astep__sec astep__sec--err"><header>错误</header>
          <pre tabIndex={0}>{m.error || (m.exitCode != null ? `命令以退出码 ${m.exitCode} 结束` : m.took || '这一步没有完成')}</pre></section> : null}
        {fix ? <div className="astep__fix"><Btn variant="secondary" size="s"
          onClick={() => (fix.k === 'retry' ? app.retryAgentTask(task.id) : app.go(fix.route))}>{fix.label}</Btn></div> : null}
        {m.out ? <section className="astep__sec"><header>输出<CopyButton text={m.out} /></header>
          {diff ? <DiffView text={m.out} /> : <pre tabIndex={0}>{m.out}</pre>}</section>
          : status === 'run' && !(m.substeps && m.substeps.length) ? <Skeleton />
          : status === 'done' ? <p className="astep__none">没有输出</p> : null}
      </div> : null}
    </li>;
  }

  /* 变更回执：写进视频的一笔修改，收在工作记录里（展开后与步骤按先后排）。撤销位存在任务记录上（与后台任务页同源）。 */
  function ReceiptStep({m}) {
    const app = useApp();
    const task = m.taskId ? app.tasks.find((t) => t.id === m.taskId) : null;
    const undone = !!(task && task.undone);
    const canUndo = !!(task && task.undoable);
    return (
      <li className={cx('arcpt', undone && 'is-undone')}>
        <Ic n={undone ? 'undo' : 'ok'} className="ic--16 arcpt__ic" />
        <span className="arcpt__t">{undone ? '已撤销 · 改动已还原' : m.text}</span>
        {canUndo
          ? (undone
              ? <BCAction className="ccbtn ccbtn--redo" onClick={() => { app.patchTask(task.id, {undone: false}); app.toast('已恢复', 'positive'); }}>恢复</BCAction>
              : <BCAction className="ccbtn ccbtn--undo" onClick={() => app.confirm({
                  title: '撤销这一步？', body: (task.undoBody || '这一跑写进视频的改动会被移除。') + '随时可以按「恢复」放回去。',
                  tone: 'negative', confirmLabel: '撤销',
                  run: () => { app.patchTask(task.id, {undone: true}); app.toast('已撤销'); },
                })}>撤销</BCAction>)
          : null}
      </li>
    );
  }

  /* `boxed`：工作记录点开后的列表，一个带边框的框，一步一行、行间分隔线。 */
  function ToolSteps({items, boxed, still}) {
    return <ol className={cx('asteps', boxed && 'asteps--box')}>
      {items.map((a) => (a.role === 'receipt' ? <ReceiptStep key={a.id} m={a} /> : <ToolStep key={a.id} m={a} still={still} />))}
    </ol>;
  }

  /* 摘要行上那一步的已用时间：自己每秒跳（同回合页脚），线程不跟着重渲。 */
  function StepClock({elapsedMs}) {
    const [start] = useState(() => Date.now() - elapsedMs);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
    return <span className="awork__meta">{TURN.formatElapsed(now - start)}</span>;
  }

  /* 摘要行跑完后不放图标、不放动画，有失败也不变色：失败是过程常态，点开看那一步的「错误」。
     在跑时写最后开始的那一步，进度与已用时间读它的任务记录；几步一起跑时只写「等 N 项」（进度只属于其中一步，不写）。 */
  function WorkMsg({m, live, className}) {
    const app = useApp();
    const [open, setOpen] = useState(false);
    const steps = m.items.filter((a) => a.role !== 'receipt');
    const isSub = (a) => !!(SUB && SUB.isSubagent(a));
    const stateOf = (a) => (isSub(a) ? SUB.state(a) : TURN.toolStatus(a.status));
    const failed = steps.filter((a) => stateOf(a) === 'failed').length;
    /* 后台子智能体不随这一轮结束：这一轮停了，它在跑也算在跑 */
    const running = steps.filter((a) => stateOf(a) === 'run' && (live || (isSub(a) && SUB.background(a))));
    const current = running[running.length - 1];
    let head;
    if (current && isSub(current)) {
      const one = running.length === 1;
      head = <>
        <span className="awork__loader"><A.PixelLoader icon={agentLoader('agent')} size={14} /></span>
        <span className="awork__sum is-shimmer">{TURN.toolStep(current).label}</span>
        <span className="awork__meta awork__meta--grow">{one ? current.info.description : `等 ${running.length} 项`}</span>
        {one ? <SubClock m={current} className="awork__meta" /> : null}
      </>;
    } else if (current) {
      const step = TURN.toolStep(current);
      const task = current.taskId ? app.tasks.find((t) => t.id === current.taskId) : null;
      const one = running.length === 1;
      const pct = one && task && task.status === 'running' && task.pct != null ? `${task.pct}%` : null;
      head = <>
        <span className="awork__loader"><A.PixelLoader icon={agentLoader(step.kind)} size={14} /></span>
        <span className="awork__sum is-shimmer">{step.label}</span>
        {one ? null : <span className="awork__meta">{`等 ${running.length} 项`}</span>}
        {pct ? <span className="awork__meta">{pct}</span> : null}
        {one && task && task.elapsedMs != null ? <StepClock key={current.id} elapsedMs={task.elapsedMs} /> : null}
      </>;
    } else {
      head = <span className="awork__sum">{[AG.workSummary(m.items), failed ? `${failed} 项失败` : null].filter(Boolean).join(' · ')}</span>;
    }
    return <section className={cx('awork', current && 'is-live', className)}>
      <BCAction className="awork__head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {head}
        <Ic n={open ? 'chevdown' : 'chevright'} className="ic--14 awork__chev" />
      </BCAction>
      {open ? <ToolSteps items={m.items} boxed still={!!current} /> : null}
    </section>;
  }

  /* ---------- 回合页脚 ---------- */
  function LiveClock({startedAt, waiting}) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
    /* 加载图形是扫光文字的兄弟节点（扫光把文字色设成透明，放进去 currentColor 就没了）；等你允许时不放 */
    return <>
      {waiting ? null : <A.PixelLoader icon={agentLoader('thinking')} size={14} className="aturn__loader" />}
      <span className={cx('aturn__live', !waiting && 'is-shimmer')}>{TURN.footerLabel({live: true, waiting, startedAt, now})}</span>
    </>;
  }

  /* 完成后的时长；hover 换成结束时刻。隐藏的 sizer 占住两种文案里较长的宽度，换字时不抖。 */
  function DoneClock({startedAt, endedAt}) {
    const spent = TURN.footerLabel({startedAt, endedAt});
    if (!spent) return null;
    const at = TURN.clockLabel(endedAt);
    return <span className="aturn__time">
      <span className="aturn__sizer" aria-hidden="true">{spent.length >= at.length ? spent : at}</span>
      <span className="aturn__spent">{spent}</span>
      <span className="aturn__at" aria-hidden="true">{at}</span>
    </span>;
  }

  function TurnFooter({turn, live, waiting, sess, className}) {
    const u = turn.user || {};
    return <div className={cx('aturn', className)}>
      {live ? <LiveClock startedAt={u.startedAt} waiting={waiting} /> : <DoneClock startedAt={u.startedAt} endedAt={u.endedAt} />}
      <span className="grow" />
      {/* 分叉（产品设计 §3.2.2「分叉」）：只在已结束、有问有答的回合上 */}
      {sess && window.AgentForkButton && window.BC_AGENT_FORK.forkable(turn, live) ? <window.AgentForkButton sess={sess} turn={turn} /> : null}
      {!live && turn.text ? <CopyButton text={turn.text} label="复制" title="复制这一轮的回复" /> : null}
    </div>;
  }

  /* 网页要用户来（docs/design/browser §7 的 barrier：login、human-verification）：线程里一条提示，带「显示这个标签」。
     消息是 {role: 'browser-notice', kind, tab, url}。 */
  function BrowserNotice({m}) {
    const app = useApp();
    const text = window.BC_HOME_BROWSER && window.BC_HOME_BROWSER.notice(m.kind);
    if (!text) return null;
    return <div className="abnote" role="note" data-find-id={m.id}>
      <Ic n="web" className="ic--16 abnote__ic" />
      <div className="abnote__body"><b>{text.title}</b><span>{m.site ? `${m.site} · ` : ''}{text.body}</span></div>
      {app.showBrowserTab ? <Btn variant="secondary" size="s" onClick={() => app.showBrowserTab({tab: m.tab, url: m.url})}>显示这个标签</Btn> : null}
    </div>;
  }

  Object.assign(window, {AgentWorkMsg: WorkMsg, AgentToolSteps: ToolSteps, AgentTurnFooter: TurnFooter, AgentBrowserNotice: BrowserNotice,
    AgentSubClock: SubClock, AgentSessionScope: SessionScope.Provider});
})();
