/* bot 页的任务面板与任务详情（docs/design/bots/bots-design.md §11.3；面板与详情的结构沿用 Bot 需求 §11.5–§11.6、§4.4）—— 只在 App 入口加载。
   面板：顶上一行是「显示哪些任务」与新任务；四个页签：进行中（按子状态分组，组头带条数）、接下来、定时、已解决。新任务在面板头下面直接输入。
   详情：头部一行（状态、标题与「状态 · 下一步 · N 条进展」、展开、⋯），下面是停下的原因与能点的按钮、问题、步骤、产物、进展与这件任务的对话。 */
(function () {
  const {useState} = React;
  const B = window.BC_BOT;

  /** 一行里的任务标题：同一批的几件只有结尾的语言名不同，地方不够时截前半，语言名一直看得到。 */
  function BotTaskTitle({item}) {
    const {head, tail} = B.splitBatchTitle(item);
    return tail ? <span className="bot-title"><span className="bot-title__head">{head}</span><span className="bot-title__tail">{tail}</span></span> : head;
  }

  /** 任务面板里的一行：状态图标、标题（解决了划掉）、下一步或截止日；行尾「⋯」是快捷操作（需求 §11.5）。 */
  function BotTaskRow({item, selected, onOpen}) {
    const R = window.RSP;
    const {items} = window.useBot();
    const status = B.statusOf(item);
    const day = item.startAt ? new Date(item.startAt).toLocaleDateString('zh-CN', {month: 'numeric', day: 'numeric', weekday: 'short'}) : null;
    const sub = item.recurring ? [item.every, item.paused ? '已暂停' : day && `下次 ${day}`].filter(Boolean).join(' · ')
      : item.status === 'scheduled' && day ? `${day} 开始`
      : B.nextLine(item, items) || (item.dueOn ? `${item.dueOn.slice(5).replace('-', '/')} 截止` : null);
    const actions = B.quickActions(item);
    return <li className={cx('bot-row', selected && 'is-selected')}>
      <button type="button" className="bot-row__main" aria-current={selected || undefined} onClick={onOpen}
        aria-label={sub ? `${item.title}，${status.label}，${sub}` : `${item.title}，${status.label}`}>
        <window.BotStatusIcon statusKey={status.key} chip />
        <span className="bot-row__text">
          <span className={cx('bot-row__title', status.strike && 'is-struck')}><BotTaskTitle item={item} /></span>
          {sub ? <span className="bot-row__sub">{sub}</span> : null}
        </span>
      </button>
      {actions.length ? <span className="bot-row__end">
        <R.ActionMenu aria-label="更多操作" isQuiet size="S" onAction={key => window.BOT_ACTIONS.act(item.id, String(key))}>
          {actions.map(a => <R.MenuItem key={a} id={a} textValue={B.QUICK_LABEL[a]}><R.Text>{B.QUICK_LABEL[a]}</R.Text></R.MenuItem>)}
        </R.ActionMenu>
      </span> : null}
    </li>;
  }

  function BotSection({title, count, children}) {
    return <section className="bot-section" aria-label={count ? `${title}，${count} 个` : title}>
      <h3 className="bot-section__title">{title}{count ? <span className="bot-section__count">{count}</span> : null}</h3>
      <ul className="bot-list">{children}</ul>
    </section>;
  }

  /** 新任务「谁来做」（BOT-TK-02、需求 §4.4）：默认我来做、进接下来；交给智能体时默认也先排着，选「并现在开始」才直接开始。 */
  const ADD_OWNERS = [
    {id: 'user', label: '我来做', owner: 'user', start: false},
    {id: 'agent', label: '交给智能体', owner: 'agent', start: false},
    {id: 'agentNow', label: '交给智能体并现在开始', owner: 'agent', start: true},
  ];

  /**
   * 面板头下面的新任务输入行：回车添加，Esc 收起。添加后切到新任务所在的页签，输入行与「谁来做」留着可以接着加。
   */
  function BotAddTask({channelId, onAdded, onClose}) {
    const R = window.RSP;
    const [title, setTitle] = useState('');
    const [ownerId, setOwnerId] = useState(B.NEW_TASK_DEFAULTS.owner);
    const pick = ADD_OWNERS.find(o => o.id === ownerId);
    const submit = e => {
      e.preventDefault();
      if (!title.trim()) return;
      const task = window.BOT_ACTIONS.addTask({channelId, title, owner: pick.owner, start: pick.start});
      setTitle('');
      onAdded(task);
    };
    return <form className="bot-add" onSubmit={submit} aria-label="新任务">
      <R.TextField aria-label="任务标题" placeholder="添加一个任务…" value={title} onChange={setTitle} autoFocus UNSAFE_className="bot-add__field"
        onKeyDown={e => { if (e.key === 'Escape') onClose(); else e.continuePropagation(); }} />
      <div className="bot-add__bar">
        <R.MenuTrigger>
          <R.ActionButton isQuiet size="S" aria-label={`谁来做：${pick.label}`}>
            {pick.owner === 'user' ? <R.Icons.User /> : <Ic n="agent" className="ic--14" />}<R.Text>{pick.label}</R.Text><R.Icons.ChevronDown />
          </R.ActionButton>
          <R.Menu aria-label="谁来做" selectionMode="single" selectedKeys={[ownerId]} onSelectionChange={keys => setOwnerId([...keys][0] || ownerId)}>
            {ADD_OWNERS.map(o => <R.MenuItem key={o.id} id={o.id} textValue={o.label}><R.Text>{o.label}</R.Text></R.MenuItem>)}
          </R.Menu>
        </R.MenuTrigger>
        <span className="bot-grow" />
        <R.Button size="S" variant="secondary" fillStyle="outline" onPress={onClose}>取消</R.Button>
        <R.Button size="S" variant="accent" type="submit" isDisabled={!title.trim()}>添加</R.Button>
      </div>
    </form>;
  }

  const FILTER_LABEL = {all: '全部', mine: '我的', agent: '智能体的'};
  const TAB_EMPTY = {active: '没有进行中的任务。', upNext: '接下来没有排着的任务。', scheduled: '没有定时的任务。', resolved: '最近 30 天没有解决的任务。'};

  /**
   * 右栏「任务」页签的内容（BOT-TK-01…05、需求 §11.5）：顶上一行是筛选与新任务，标题与收起在右栏的页签条上。
   * 没用过的内置 bot（`channelId` 是空的）没有任务，也不能在这里加：先在对话里说一句。
   * `selectedId` 是正打开的任务（占满时左栏的列表高亮它）。
   */
  /** 上次退出时被打断的有两件以上：一次全部接着做。一件时它自己的卡上有「接着做」。 */
  function BotInterrupted({items}) {
    const R = window.RSP;
    const left = B.interrupted(items);
    if (left.length < 2) return null;
    const resume = () => left.forEach(i => window.BOT_ACTIONS.retry(i.id));
    return <div className="bot-panel__interrupted">
      <window.BotNotice actions={<R.Button size="S" variant="accent" onPress={resume}>全部继续</R.Button>}>{`上次退出时有 ${left.length} 件被打断`}</window.BotNotice>
    </div>;
  }

  function BotTaskPanel({channelId, selectedId}) {
    const app = useApp();
    const R = window.RSP;
    const bot = window.useBot();
    const [filter, setFilter] = useState('all');
    const [picked, setTab] = useState(null);
    const [allDone, setAllDone] = useState(false);
    const [adding, setAdding] = useState(false);
    const items = bot.items.filter(i => i.channelId === channelId);
    const sections = B.taskSections(items, filter, Date.now(), allDone);
    const counts = B.tabCounts(sections);
    const tab = picked || B.defaultTab(sections);
    const open = id => app.go({r: 'bot', id: channelId, task: id});
    const rows = list => list.map(i => <BotTaskRow key={i.id} item={i} selected={i.id === selectedId} onOpen={() => open(i.id)} />);
    const added = task => setTab(B.tabOf(task) || tab);
    const body = k => {
      if (k === 'active') return sections.active.map(g => <BotSection key={g.state} title={B.STATUS[g.state].label} count={g.items.length}>{rows(g.items)}</BotSection>);
      if (k === 'resolved') return sections.done.length || sections.moreDone ? <ul className="bot-list">
        {rows(sections.done)}
        {sections.moreDone && !allDone ? <li><R.ActionButton isQuiet size="S" onPress={() => setAllDone(true)}>{`再显示 ${sections.moreDone} 条`}</R.ActionButton></li> : null}
      </ul> : null;
      return sections[k].length ? <ul className="bot-list">{rows(sections[k])}</ul> : null;
    };
    const empty = k => (k === 'active' && !items.length ? '你交代的事会出现在这里。' : TAB_EMPTY[k]);
    return <section className="bot-panel" aria-label="任务">
      <div className="bot-panel__head bot-panel__head--tools">
        <R.MenuTrigger>
          <R.ActionButton isQuiet size="S" aria-label={`显示哪些任务：${FILTER_LABEL[filter]}`}>
            <R.Icons.Filter />{filter === 'all' ? null : <R.Text>{FILTER_LABEL[filter]}</R.Text>}
          </R.ActionButton>
          <R.Menu aria-label="显示哪些任务" selectionMode="single" selectedKeys={[filter]} onSelectionChange={keys => setFilter([...keys][0] || filter)}>
            {Object.keys(FILTER_LABEL).map(k => <R.MenuItem key={k} id={k} textValue={FILTER_LABEL[k]}><R.Text>{FILTER_LABEL[k]}</R.Text></R.MenuItem>)}
          </R.Menu>
        </R.MenuTrigger>
        {channelId ? <R.ActionButton isQuiet size="S" aria-label="新任务" aria-expanded={adding} onPress={() => setAdding(!adding)}><R.Icons.Add /></R.ActionButton> : null}
      </div>
      {adding ? <BotAddTask channelId={channelId} onAdded={added} onClose={() => setAdding(false)} /> : null}
      <BotInterrupted items={items} />
      <R.Tabs aria-label="任务" density="compact" selectedKey={tab} onSelectionChange={k => setTab(String(k))} UNSAFE_className="bot-tabs">
        <R.TabList aria-label="任务">{B.TASK_TABS.map(k => <R.Tab key={k} id={k}>{counts[k] ? `${B.TAB_LABEL[k]} ${counts[k]}` : B.TAB_LABEL[k]}</R.Tab>)}</R.TabList>
        {B.TASK_TABS.map(k => <R.TabPanel key={k} id={k} UNSAFE_className="bot-tabs__panel">
          <div className="bot-panel__scroll bc-scroll">
            {body(k) || <p className="bot-empty">{empty(k)}</p>}
          </div>
        </R.TabPanel>)}
      </R.Tabs>
    </section>;
  }

  const MENU_LABEL = {...B.QUICK_LABEL, edit: '编辑任务…', redirect: '改变方向…', move: '移到另一个 bot…', revertAll: '撤销这个任务的改动…', deleteRecord: '删除记录…'};

  function BotBlock({label, children}) {
    return <section className="bot-detail__block" aria-label={label}><h3 className="bot-detail__block-title">{label}</h3>{children}</section>;
  }

  /** 任务信息展开还是收起，按任务记着：换页签、进出占满再回来照旧。 */
  const infoOpen = {};

  /**
   * 任务页签（BOT-TK-06、需求 §11.6）：一栏一起滚——上面是任务信息，下面接这个任务的对话，输入框钉在底下。
   * 头一行吸在顶上：状态、标题与一行「状态 · 下一步 · N 条进展」、展开或收起信息、⋯；返回、占满与关闭都在右栏的页签条上。
   * 「等你」（要你回答的问题，或等你录的那张录制卡）一直显示；优先级、说明、步骤、产物、进展可以收起，收起后对话紧跟在头下面。
   * 栏宽时内容居中、最宽 760（同中间的对话）。由你来做的任务没有对话与输入框。改方向、撤销与删除记录的对话框原型里不画。
   * 停下的任务在最上面写原因，带和任务卡一样的按钮（BotFixActions）。
   * 「产物」的每一行与任务消息下的产物卡按下都交给 `onOpenOutput(下标)`：在右栏开那个产物的页签（page-bot-side.jsx）。
   */
  function BotTaskDetail({id, onOpenOutput}) {
    const app = useApp();
    const R = window.RSP;
    const bot = window.useBot();
    const [open, setOpen] = useState(infoOpen[id] !== false);
    const item = bot.items.find(i => i.id === id);
    if (!item) return <div className="bot-missing"><span>这个任务已经不在了。</span></div>;
    const status = B.statusOf(item);
    const movable = !(item.active && ['working', 'needsInput'].includes(item.active.state));
    const actions = ['edit', ...B.quickActions(item), ...(item.owner === 'agent' && item.status === 'active' ? ['redirect'] : []), ...(movable ? ['move'] : []), 'revertAll', 'deleteRecord'];
    const line = B.nextLine(item, bot.items);
    const subline = [status.label, line, item.updates.length ? `${item.updates.length} 条进展` : null].filter(Boolean).join(' · ');
    const run = key => (B.QUICK_LABEL[key] ? window.BOT_ACTIONS.act(item.id, key)
      : key === 'edit' ? window.openBotDialog({kind: 'editTask', channelId: item.channelId, workItemId: item.id})
      : key === 'move' ? window.openBotDialog({kind: 'moveTask', channelId: item.channelId, workItemId: item.id}) : app.toast(`原型里没有画「${MENU_LABEL[key].replace('…', '')}」对话框`));
    const toggle = () => { infoOpen[id] = !open; setOpen(!open); };
    const q = item.question;
    const thread = item.thread || [];
    const agent = item.owner === 'agent';
    const placeholder = item.status === 'resolved' ? '重新打开前，这里的话会让它再做一遍' : q ? '回答它的问题，或者说说别的' : '给这个任务补充点什么';
    const infoId = `bot-detail-info-${id}`;
    const stopped = item.status === 'active' && item.active && item.active.state === 'blocked';
    const recording = item.recording;
    const divided = agent && thread.length > 0 && (!!q || !!recording || stopped || open);
    return <section className="bot-detail" aria-label="任务">
      <div className="bot-detail__scroll bc-scroll">
        <div className="bot-detail__bar"><div className="bot-detail__head">
          <window.BotStatusIcon statusKey={status.key} chip />
          <div className="bot-detail__heading">
            <h2 className={cx('bot-detail__title', status.strike && 'is-struck')} title={item.title}>{item.title}</h2>
            <span className="bot-detail__subline" title={subline}>{subline}</span>
          </div>
          <R.TooltipTrigger>
            <R.ActionButton isQuiet size="S" aria-label={open ? '收起任务信息' : '展开任务信息'} aria-expanded={open} aria-controls={infoId} onPress={toggle}>
              {open ? <R.Icons.ChevronUp /> : <R.Icons.ChevronDown />}
            </R.ActionButton>
            <R.Tooltip>{open ? '收起任务信息' : '展开任务信息'}</R.Tooltip>
          </R.TooltipTrigger>
          <R.ActionMenu aria-label="更多操作" isQuiet size="S" onAction={key => run(String(key))}>
            {actions.map(a => <R.MenuItem key={a} id={a} textValue={MENU_LABEL[a]}><R.Text>{MENU_LABEL[a]}</R.Text></R.MenuItem>)}
          </R.ActionMenu>
        </div></div>
        <div className="bot-detail__column">
          <div className={cx('bot-detail__info', divided && 'bot-detail__info--divided')} hidden={!q && !recording && !stopped && !open}>
            {stopped ? <section className="bot-detail__waiting" aria-label="停下了">
              <h3 className="bot-detail__block-title">停下了</h3>
              <p className="bot-detail__text">{line}</p>
              {item.fix && item.fix.id === 'bot-settings' ? <p className="bot-detail__note">在下面的输入框里可以只给这个任务换一个</p> : null}
              <div className="bot-detail__options"><window.BotFixActions item={item} /></div>
            </section> : null}
            {recording ? <section className="bot-detail__waiting" aria-label="等你">
              <h3 className="bot-detail__block-title">等你</h3>
              <window.RecordingCard key={recording.id} request={recording} />
            </section> : null}
            {q ? <section className="bot-detail__waiting" aria-label="等你">
              <h3 className="bot-detail__block-title">等你</h3>
              <p className="bot-detail__text">{q.text}</p>
              <div className="bot-detail__options">{q.options.map((o, n) => <R.Button key={o.label} size="S" variant={q.pick === n ? 'accent' : 'secondary'}
                onPress={() => window.BOT_ACTIONS.reply(item.id, o.label)}>{o.label}</R.Button>)}</div>
              {q.options.some(o => o.description) ? <ul className="bot-detail__items">{q.options.filter(o => o.description).map(o => <li key={o.label} className="bot-detail__note">{`${o.label}：${o.description}`}</li>)}</ul> : null}
            </section> : null}
            <div id={infoId} className="bot-detail__more" hidden={!open}>
              <div className="bot-detail__facts">
                <span>{`优先级：${{high: '高', medium: '中', low: '低'}[item.priority || 'medium']}`}</span>
                {item.dueOn ? <span>{`截止：${item.dueOn}`}</span> : null}
                <span>{agent ? '智能体' : '我'}</span>
                {item.usedModel ? <span>{`用的模型：${item.usedModel}`}</span> : null}
                {item.accessMode ? <span>{`访问模式：${B.ACCESS_LABEL[item.accessMode]}`}</span> : null}
                {item.budget ? <span>{`花费上限：US$${item.budget}`}</span> : null}
              </div>
              {item.every ? <div className="bot-detail__facts">
                <span>{`重复：${item.every}`}</span>{item.paused ? <span>已暂停</span> : null}
                <R.Button size="S" variant="secondary" onPress={() => window.BOT_ACTIONS.edit(item.id, {paused: !item.paused})}>{item.paused ? '恢复这个定时' : '暂停这个定时'}</R.Button>
              </div> : null}
              {item.description ? <p className="bot-detail__text">{item.description}</p> : null}
              {!agent ? <p className="bot-detail__note">这件事由你来做，智能体只负责提醒。</p> : null}
              {item.steps.length ? <BotBlock label="步骤"><ol className="bot-detail__items">{item.steps.map((s, n) => <li key={n} className={cx(s.state === 'active' && 'is-active')}>{s.text}</li>)}</ol></BotBlock> : null}
              {item.finishedSteps.length ? <BotBlock label="已完成的步骤"><ul className="bot-detail__items">{item.finishedSteps.map((s, n) => <li key={n}>{s.result ? `${s.text} — ${s.result}` : s.text}</li>)}</ul></BotBlock> : null}
              {item.outputs.length ? <BotBlock label="产物"><ul className="bot-detail__items">{item.outputs.map((o, n) => <li key={n} className="bot-detail__output">
                <window.BotOutputLink output={o} onOpen={() => onOpenOutput(n)} />
              </li>)}</ul></BotBlock> : null}
              {item.updates.length ? <BotBlock label="进展"><ul className="bot-detail__items">{[...item.updates].reverse().map((u, n) => <li key={n} className="bot-detail__update">
                <span>{u.text}</span><span className="bot-detail__muted">{`${u.by === 'agent' ? '智能体' : '你'} · ${window.BC_AGENT.agoLabel((Date.now() - u.at) / 60000)}`}</span>
              </li>)}</ul></BotBlock> : null}
            </div>
          </div>
          {agent && item.marker ? <window.AgentMarker m={item.marker} /> : null}
          {agent ? thread.map((m, n) => <window.BotMessage key={n} m={m}>
            {m.outputs && m.outputs.length ? <div className="bot-msg__outputs">{m.outputs.filter(k => item.outputs[k]).map(k =>
              <window.BotOutputLink key={k} card output={item.outputs[k]} onOpen={() => onOpenOutput(k)} />)}</div> : null}
          </window.BotMessage>) : null}
        </div>
      </div>
      {agent ? <window.BotComposer channelId={item.channelId} placeholder={placeholder} onSend={t => window.BOT_ACTIONS.reply(item.id, t)}
        model={compact => <window.BotTaskPick item={item} compact={compact} />}
        above={<window.BotChips chips={thread.length && thread[thread.length - 1].role === 'assistant' ? thread[thread.length - 1].chips : null}
          onPick={t => window.BOT_ACTIONS.reply(item.id, t)} />} /> : null}
    </section>;
  }

  Object.assign(window, {BotTaskPanel, BotTaskRow, BotTaskTitle, BotTaskDetail, BotInterrupted});
})();
