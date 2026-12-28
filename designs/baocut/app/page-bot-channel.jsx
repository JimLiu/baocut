/* bot 页中间那栏的对话（docs/design/bots/bots-design.md §4.5、§11.3）—— 只在 App 入口加载。
   头部是图标、名称、说明首行、设置与更多；对话里是普通消息，加上任务卡（开工显示步骤，做完显示产物）、新 bot 的草稿卡（page-bot-proposal.jsx）与运行记录行；
   输入框同普通会话，也在里面选 Agent 和模型（page-bot-model.jsx，换的是协调者；回复某件任务时换那一件的），少了项目选择器。对话还是空的时候画开场页（page-bot-intro.jsx）。任务详情（page-bot-tasks.jsx）用同一套消息与输入框。 */
(function () {
  const {useEffect, useRef, useState} = React;
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;
  const SIM = window.BC_BOT_SIM;

  /* ---------- 消息 ---------- */

  /** 一条消息：你说的是右侧气泡，带的文件列在下面；bot 的回复是左侧灰气泡，下面可以挂东西（任务里是产物卡）。没发出去的可以重发。 */
  function BotMessage({m, children, onResend}) {
    const R = window.RSP;
    if (m.role === 'user') return <div className="amsg amsg--user bot-msg">
      {m.text ? <R.AI.UserMessage><div className="bc-ai-message-text">{m.text}</div></R.AI.UserMessage> : null}
      {m.files ? <ul className="bot-msg__files" aria-label="附件">{m.files.map(name => <li key={name} title={name}><R.Icons.Attach /><span>{name}</span></li>)}</ul> : null}
      {m.unsent ? <div className="bot-msg__unsent"><span>没有发出去</span>
        {onResend ? <R.ActionButton isQuiet size="XS" onPress={onResend}><R.Icons.Refresh /><R.Text>重新发送</R.Text></R.ActionButton> : null}</div> : null}
    </div>;
    return <div className="bot-msg bot-msg--ai"><p className="bot-msg__bubble">{m.text}</p>{children}</div>;
  }

  /* ---------- 任务卡 ---------- */

  const NEED_ACTION = {'link-download': 'install-component', transcription: 'download-model', speech: 'download-model', 'image-generation': 'open-agent-settings', 'screen-recording': 'open-screen-permission'};

  /** 停下的任务能点的事：缺准备项就弄好它，Agent 用不了就去改 bot 设置或重试，你叫停的可以接着做。任务卡与任务详情共用。 */
  function BotFixActions({item}) {
    const app = useApp();
    const R = window.RSP;
    if (item.status !== 'active' || !item.active || item.active.state !== 'blocked') return null;
    const retry = label => <R.Button size="S" variant="secondary" onPress={() => window.BOT_ACTIONS.retry(item.id)}>{label}</R.Button>;
    if (!item.fix) return item.sim ? retry('接着做') : null;
    if (item.fix.id === 'agent-ready') return <R.Button size="S" variant="accent" onPress={() => window.BOT_ACTIONS.retry(item.id)}>{item.fix.label}</R.Button>;
    if (item.fix.id === 'setup') return <R.Button size="S" variant="accent" onPress={() => window.fixBotNeed(app, item.fix.need, NEED_ACTION[item.fix.need])}>{item.fix.label}</R.Button>;
    return <>
      <R.Button size="S" variant="accent" onPress={() => window.openBotDialog({kind: 'settings', channelId: item.channelId, section: 'agents'})}>{item.fix.label}</R.Button>
      {retry('重试')}
    </>;
  }

  /** 步骤：做完的打勾并写结果，正在做的转圈，没做的空心点。 */
  function BotSteps({item}) {
    const R = window.RSP;
    const working = B.statusOf(item).key === 'working';
    const mark = state => (state === 'done' ? <R.Icons.Checkmark /> : state === 'active' && working ? <R.ProgressCircle size="S" isIndeterminate aria-label="正在做" /> : <i />);
    const rows = [...item.finishedSteps.map(s => ({...s, state: 'done'})), ...item.steps];
    return <ol className="bot-steps" aria-label="步骤">{rows.map((s, n) => <li key={n} className={`bot-steps__row is-${s.state}`}>
      <span className="bot-steps__mark" aria-hidden="true">{mark(s.state)}</span>
      <span>{s.text}{s.state === 'done' && s.result ? <span className="bot-steps__result">{s.result}</span> : null}</span>
    </li>)}</ol>;
  }

  /**
   * 任务卡：对话里一件任务的占位，标题、状态与下面的内容实时读任务。没做完显示步骤，停下时写原因并给能点的按钮，等你录屏时画录制卡（同普通会话里的那张）；做完显示产物，按下就打开。
   * 「打开」在右栏打开任务详情；「回复」把下一句话带给这件任务。
   */
  function BotRefCard({workItemId, onReply}) {
    const {items} = window.useBot();
    const item = items.find(i => i.id === workItemId);
    if (!item) return <div className="bot-card" role="group" aria-label="这个任务已经不在了"><span className="bot-card__next">这个任务已经不在了</span></div>;
    const batch = B.batchOf(item, items);
    if (batch.length > 1) return batch[0].id === item.id ? <BotBatchCard items={batch} onReply={onReply} /> : null;
    return <div className="bot-card" role="group" aria-label={cardLabel(item, items)}><BotCardRow item={item} name={item.title} onReply={() => onReply(item.id)} /></div>;
  }
  const cardLabel = (item, items) => [item.title, B.statusOf(item).label, B.nextLine(item, items)].filter(Boolean).join('，');

  /** 一个视频要几种语言：几件任务合成一张进度卡，卡头写做好了几种，每种语言一行，各有自己的状态、动作与成果（全部列出，不折叠）。 */
  function BotBatchCard({items, onReply}) {
    const all = window.useBot().items;
    const {title} = items[0].batch;
    const ready = `${items.length} 种语言，做好了 ${B.batchReady(items)} 种`;
    return <div className="bot-card bot-card--batch" role="group" aria-label={`${title}，${ready}`}>
      <div className="bot-card__batch-head"><span className="bot-card__title" title={title}>{title}</span><span className="bot-card__count">{ready}</span></div>
      {items.map(item => <div key={item.id} className="bot-card__batch-row" role="group" aria-label={cardLabel(item, all)}>
        <BotCardRow item={item} name={item.batch.language} onReply={() => onReply(item.id)} />
      </div>)}
    </div>;
  }

  /** 卡片里的一件任务：状态、名字、动作与下一步，下面是步骤、录制、产物与能点的按钮。 */
  function BotCardRow({item, name, onReply}) {
    const app = useApp();
    const R = window.RSP;
    const {items} = window.useBot();
    const status = B.statusOf(item);
    const line = B.nextLine(item, items);
    const open = out => app.go({r: 'bot', id: item.channelId, task: item.id, ...(out == null ? {} : {out: String(out)})});
    const steps = item.status === 'active' && item.owner === 'agent' && item.finishedSteps.length + item.steps.length > 1;
    const stopped = item.status === 'active' && item.active && item.active.state === 'blocked';
    const note = !steps || stopped || item.question ? line : null;
    // 卡片窄时只留图标（见 page-bot.css 的 .bot-card__btn），名字在悬停提示与 aria-label 里
    const act = (icon, label, run) => {
      const Icon = R.Icons[icon];
      return <span className="bot-card__btn" title={label}><R.ActionButton isQuiet size="S" aria-label={label} onPress={run}><Icon /><R.Text><span className="bot-card__act">{label}</span></R.Text></R.ActionButton></span>;
    };
    return <>
      <window.BotStatusIcon statusKey={status.key} />
      <div className="bot-card__body">
        <div className="bot-card__head">
          <div className="bot-card__title-row">
            <span className={cx('bot-card__title', status.strike && 'is-struck')} title={item.title}>{name}</span>
            <window.BotStatusLabel statusKey={status.key} />
          </div>
          <div className="bot-card__actions">
            {status.key === 'working' ? act('StopProcessing', '停止', () => window.BOT_ACTIONS.act(item.id, 'stop')) : null}
            {item.owner === 'agent' ? act('Comment', '回复', onReply) : null}
            {act('OpenIn', '打开', () => open())}
          </div>
        </div>
        {note ? <span className={cx('bot-card__next', stopped && 'is-stopped')}>{note}</span> : null}
        {steps ? <BotSteps item={item} /> : null}
        {item.recording ? <div className="bot-card__outputs"><window.RecordingCard key={item.recording.id} request={item.recording} /></div> : null}
        {item.outputs.length ? <div className="bot-card__outputs">{item.outputs.map((o, n) =>
          <window.BotOutputLink key={n} card output={o} onOpen={() => open(n)} />)}</div> : null}
        {item.usedModel ? <span className="bot-card__next">{`默认的用不了，这件用的是 ${item.usedModel}`}</span> : null}
        {stopped ? <div className="bot-card__fix"><BotFixActions item={item} /></div> : null}
      </div>
    </>;
  }

  /** 运行记录行：Runtime 写进对话的报告、简报、定时与提醒。挂在任务上时上面一行是任务名，点它打开任务；下面默认收成一行灰字，点开看全文。 */
  function BotRelayRow({item, channelId}) {
    const app = useApp();
    const R = window.RSP;
    const [open, setOpen] = useState(false);
    const bot = window.useBot();
    const task = item.workItemId ? bot.items.find(i => i.id === item.workItemId) : null;
    const taskStatus = task ? B.statusOf(task) : null;
    const openTask = () => app.go({r: 'bot', id: channelId, task: item.workItemId});
    const label = B.RELAY[item.direction];
    const line = (item.text.split('\n').find(l => l.trim()) || '').trim();
    return <div className="bot-relay">
      {task ? <div className="bot-relay__task">
        <span className="bot-relay__curve" aria-hidden="true" />
        <window.BotStatusIcon statusKey={taskStatus.key} chip />
        <button type="button" className={cx('bot-relay__task-title', taskStatus.strike && 'is-struck')} onClick={openTask}
          aria-label={`打开任务：${task.title}，${taskStatus.label}`}>{task.title}</button>
      </div> : null}
      <div className="bot-relay__head">
        <R.ActionButton isQuiet size="S" aria-expanded={open} aria-label={open ? '收起详情' : '展开详情'} onPress={() => setOpen(!open)}>
          {open ? <R.Icons.ChevronDown /> : <R.Icons.ChevronRight />}
        </R.ActionButton>
        <span className="bot-relay__summary">{line ? `${label} · ${line}` : label}</span>
      </div>
      {(item.rules || []).map(rule => <R.ActionButton key={rule} isQuiet size="XS" UNSAFE_className="bot-relay__rule"
        onPress={() => app.go({r: 'bot', id: channelId, view: 'memory'})}>{`按你说的：${rule}`}</R.ActionButton>)}
      {open ? <div className="bot-relay__details">
        {item.text ? <p className="bot-relay__text">{item.text}</p> : null}
        {item.cited && item.cited.length ? <div className="bot-relay__cited" role="group" aria-label="引用的消息">
          <span className="bot-relay__cited-head">引用的消息</span>
          {item.cited.map((c, i) => <span key={i}><b>{c.author === 'user' ? '你' : 'Bot'}</b>{`：${c.text}`}</span>)}
        </div> : null}
      </div> : null}
    </div>;
  }

  /** 一次汇报交出的产物（§7.2），每一份都画，不折叠也不限数：视频是普通会话里那张带画面的卡，能原地播放；「打开编辑器」与别的产物一样在右栏开产物页。 */
  function BotReportOutputs({workItemId}) {
    const app = useApp();
    const item = window.useBot().items.find(i => i.id === workItemId);
    if (!item || !item.outputs.length) return null;
    const open = n => app.go({r: 'bot', id: item.channelId, task: item.id, out: String(n)});
    const card = ({o, n}) => {
      const movie = o.kind === 'video' && app.projById(o.project);
      return movie ? <window.SessionArtifactCard key={n} item={{kind: 'movie', id: movie.id, name: o.label}} sess={null} openInstead={() => open(n)} />
        : <window.BotOutputLink key={n} card output={o} onOpen={() => open(n)} />;
    };
    const all = item.outputs.map((o, n) => ({o, n}));
    if (all.length === 1) return <div className="bot-msg__outputs">{card(all[0])}</div>;
    const groups = [all.filter(e => e.o.kind === 'video'), all.filter(e => e.o.kind !== 'video')].filter(g => g.length);
    return <div className="bot-msg__outputs is-many">{groups.map(g => <div key={g[0].n} className="bot-msg__output-grid">{g.map(card)}</div>)}</div>;
  }

  /* ---------- 输入框 ---------- */

  /** 建议的回复：S2 小按钮，推荐的那个用强调色；按下就当作你说了这句。 */
  function BotChips({chips, onPick, disabled}) {
    if (!chips || !chips.length) return null;
    return <div className="bot-chips" role="group" aria-label="建议的回复">
      {chips.map(c => <window.RSP.Button key={c.label} size="S" variant={c.recommended ? 'accent' : 'secondary'} fillStyle="outline"
        isDisabled={disabled} onPress={() => onPick(c.label)}>{c.label}</window.RSP.Button>)}
    </div>;
  }

  /** 每个 bot 没发出去的草稿，切到别处再回来还在。 */
  const drafts = {};
  function useBotDraft(key) {
    const [draft, setDraft] = useState(() => drafts[key] || {text: '', files: []});
    const set = patch => setDraft(d => { const next = {...d, ...(typeof patch === 'function' ? patch(d) : patch)}; if (key) drafts[key] = next; return next; });
    return {...draft, set};
  }

  /** 输入框：同普通会话的 PromptField，能拖放、粘贴与选文件；`above` 放提示条、回复目标与建议的回复，`model`（窄不窄 → 节点）放右边的模型选择。`draft` 不给就自己记着。 */
  function BotComposer({channelId, placeholder, onSend, above, model, draft, inputRef}) {
    const app = useApp();
    const bot = window.useBot();
    const own = useBotDraft(null);
    const box = useRef(null);
    const narrow = window.useComposerNarrow(box);
    const [over, setOver] = useState(false);
    const {text, files, set} = draft || own;
    const can = !!text.trim() || files.length > 0;
    const send = () => { if (!can) return; onSend(text.trim(), files); set({text: '', files: []}); };
    const add = async list => {
      try {
        const loaded = await window.readComposerFiles(list);
        set(d => ({files: loaded.reduce((all, f) => all.filter(x => x.name !== f.name).concat([f]), d.files).slice(0, 8)}));
      } catch (error) { app.toast(error.message, 'negative'); }
    };
    const paste = e => {
      const list = Array.from(e.clipboardData.files);
      if (!list.length) return;
      if (!window.BC_ATTACHMENTS.pastesText(e.clipboardData)) e.preventDefault();
      add(list);
    };
    // @ 列这个 bot 做过的视频与文件，# 列它的任务（BOT-SG-06）。
    const completions = filter => {
      const A = window.RSP.AI;
      const tasks = bot.items.filter(i => i.channelId === channelId);
      const refs = window.BC_BOT.composerRefs(filter, tasks);
      return refs.map(r => <A.InsertTextMenuItem key={r.id} id={r.id} text={r.insert} textValue={r.label}>
        <window.RSP.Text slot="label">{r.label}</window.RSP.Text>
        <window.RSP.Text slot="description">{r.sub}</window.RSP.Text>
      </A.InsertTextMenuItem>);
    };
    return <div className="bot-composer">
      {above}
      <div ref={box} className={cx('bc-ai-home', over && 'is-over')} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); add(Array.from(e.dataTransfer.files)); }}>
        <PromptField renderCompletions={channelId ? completions : undefined} completionTrigger={/(?<=^|\s)[@#]/} inputRef={inputRef} onSubmit={send} canSubmit={can} hasAttachments={files.length > 0}
          attachments={files.length ? <ComposerAttachments items={files} onRemove={i => set({files: files.filter((_, n) => n !== i)})} /> : null}
          inputProps={{value: text, placeholder, 'aria-label': placeholder, onChange: e => set({text: e.target.value}), onPaste: paste}}
          toolbar={<><window.ComposerInsertMenu onFiles={add} onSkill={id => set(d => ({text: `${d.text}${d.text ? ' ' : ''}用「${(app.agentSkills.find(s => s.id === id) || {name: id}).name}」：`}))} />{model ? <><span className="spacer" />{model(narrow)}</> : null}</>} />
      </div>
    </div>;
  }

  /* ---------- 对话 ---------- */

  /** 消息、任务卡、草稿卡、运行记录行按顺序排下来；有新的一条就滚到底。 */
  function BotTimeline({entries, channelId, onReply, onResend}) {
    const box = useRef(null);
    const reports = BOTS.reportCards(entries);
    const outputs = i => (reports.has(i) ? <BotReportOutputs workItemId={reports.get(i)} /> : null);
    useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [entries.length]);
    return <div className="bot-timeline bc-scroll" ref={box}><div className="bot-timeline__list">
      {entries.map((t, i) => t.kind === 'message' ? <BotMessage key={i} m={t} onResend={() => onResend(t)}>{outputs(i)}</BotMessage>
        : t.kind === 'work-item-ref' ? <BotRefCard key={i} workItemId={t.workItemId} onReply={onReply} />
        : t.kind === 'proposal' ? <window.BotProposalCard key={t.id} card={t} channelId={channelId} />
        : t.kind === 'relay' ? <React.Fragment key={i}><BotRelayRow item={t} channelId={channelId} />{outputs(i)}</React.Fragment> : null)}
    </div></div>;
  }

  /**
   * 对话头：放在标题栏里、中间栏的上方（BotPage 放进去），窄时放在中间栏顶上。
   * 还没启用的内置 bot 这几处打开的都是「启用」对话框。名称后面是说明的第一行（按下改说明）；然后是设置、更多，最后是右栏的开关（有等你处理的带个点）。
   */
  function BotChannelHead({channel, def, tasksToggle}) {
    const R = window.RSP;
    const target = channel.id ? {channelId: channel.id} : {definitionId: def.id};
    const bot = window.useBot();
    const enabled = !def || BOTS.isEnabled(def, bot);
    const settings = section => window.openBotDialog({kind: enabled ? 'settings' : 'enable', ...target, section});
    const first = BOTS.firstLine(channel.purpose);
    return <div className="hhd bot-head">
      <h1 className="hhd__title"><window.BotChannelGlyph channel={channel} /><span className="bot-head__name" title={channel.name}>{channel.name}</span></h1>
      <button type="button" className={cx('bot-head__purpose', !first && 'is-empty')} title={first || undefined}
        aria-label={first ? `说明：${first}` : '写说明'} onClick={() => settings('basic')}>{first || '没有写说明，什么都能做'}</button>
      <R.TooltipTrigger>
        <R.ActionButton isQuiet size="S" aria-label="bot 设置" onPress={() => settings()}><R.Icons.Settings /></R.ActionButton>
        <R.Tooltip>bot 设置</R.Tooltip>
      </R.TooltipTrigger>
      <window.BotMoreMenu channel={channel} def={def} />
      <R.TooltipTrigger>
        <R.ActionButton isQuiet size="S" aria-expanded={tasksToggle.shown} UNSAFE_className={cx('bot-toggle', tasksToggle.shown && 'is-on')}
          aria-label={tasksToggle.waiting ? '任务，有等你处理的' : '任务'} onPress={tasksToggle.onToggle}>
          <R.Icons.ViewList />{tasksToggle.waiting ? <span className="bot-toggle__dot" aria-hidden="true" /> : null}
        </R.ActionButton>
        <R.Tooltip>任务</R.Tooltip>
      </R.TooltipTrigger>
    </div>;
  }

  /** 输入框上方或代替输入框的一条说明：协调者用不了（problem），或这个 bot 已归档、还没启用。 */
  function BotNotice({children, actions, problem}) {
    const {Icons} = window.RSP;
    return <div className={cx('bot-notice', problem && 'bot-notice--problem')} role="status">{problem ? <Icons.AlertTriangle /> : <Icons.InfoCircle />}<span className="bot-notice__text">{children}</span><span className="bot-notice__actions">{actions}</span></div>;
  }

  /**
   * 中间栏。`def` 有值而 `channel.id` 是空的，说明这个内置 bot 还没用过：第一次发消息时才建出来（§6.3）。
   * 协调者用不了时消息留在对话里标成没发出去，修好后重发（§4.5）；归档的 bot 只能看，恢复后才能接着说；没启用的内置 bot 先启用。
   */
  function BotChannelView({channel, def}) {
    const app = useApp();
    const R = window.RSP;
    const bot = window.useBot();
    const env = window.useBotEnv();
    const input = useRef(null);
    const draft = useBotDraft(def ? `def:${def.id}` : channel.id);
    const [replyTo, setReplyTo] = useState(null);
    const entries = (channel.id && bot.timelines[channel.id]) || [];
    const agents = BOTS.resolveAgents(channel.agents, env);
    const problem = BOTS.problemText(agents.coordinator.problem);
    const replyItem = replyTo ? bot.items.find(i => i.id === replyTo) : null;
    // 最后一句是替某件任务问的，而且还没回答：芯片与没带新素材的话都算回答它
    const last = entries.filter(t => t.kind === 'message').pop();
    const asking = last && last.role === 'assistant' && last.workItemId ? bot.items.find(i => i.id === last.workItemId && i.question) : null;
    const chips = last && last.workItemId && !asking ? null : B.openChips(entries);
    const context = () => ({lang: window.botOutputLanguage(app, channel).label, saveDir: window.BC_SAVE_DIR.label(window.BC_SAVE_DIR.setting(app.prefs)), problem});
    const send = (text, files = []) => {
      const A = window.BOT_ACTIONS;
      if (replyTo) { A.reply(replyTo, text); setReplyTo(null); app.toast('已转给这个任务'); return; }
      if (asking && text && !files.length && !SIM.linksOf(text).length && !window.BC_BOT_CREATE.wants(text)) { A.reply(asking.id, text, true); return; }
      const id = channel.id || A.ensure(def).id;
      A.send(id, {text, files, ...context()});
    };
    const retry = () => {
      if (problem) { app.toast(`还是用不了：${problem}`, 'negative'); return; }
    };
    const fill = text => { draft.set({text}); setTimeout(() => input.current && input.current.focus(), 0); };
    const target = channel.id ? {channelId: channel.id} : {definitionId: def ? def.id : null};
    const enabled = !def || BOTS.isEnabled(def, bot);
    return <section className="bot-channel" aria-label={channel.name}>
      {entries.length ? <BotTimeline entries={entries} channelId={channel.id} onReply={setReplyTo}
        onResend={entry => (problem ? retry() : window.BOT_ACTIONS.resend(channel.id, entry, context()))} />
        : <window.BotIntro channel={channel} def={def} agents={agents} onFill={fill} />}
      {channel.archived ? <div className="bot-composer"><BotNotice actions={<R.Button size="S" variant="accent" onPress={() => {
        window.BOT_ACTIONS.setArchived(channel.id, false); app.toast(`已恢复「${channel.name}」`);
      }}>恢复</R.Button>}>这个 bot 已归档，恢复后可以接着用</BotNotice></div>
        : !enabled ? <div className="bot-composer"><BotNotice actions={<>
          <R.Button size="S" variant="secondary" onPress={() => window.openBotDialog({kind: 'enable', definitionId: def.id})}>先改再启用</R.Button>
          <R.Button size="S" variant="accent" onPress={() => window.enableBot(app, def)}>启用</R.Button>
        </>}>这个内置 bot 还没启用</BotNotice></div>
        : <BotComposer channelId={channel.id} inputRef={input} draft={draft} placeholder="说说你要做什么" onSend={send}
          model={compact => (replyItem ? <window.BotTaskPick item={replyItem} compact={compact} />
            : <window.BotMainPick channel={channel} def={def} started={entries.length > 0} compact={compact} />)} above={<>
          {problem ? <BotNotice problem actions={<>
            <R.Button size="S" variant="secondary" onPress={() => window.openBotDialog({kind: 'settings', ...target, section: 'agents'})}>打开 bot 设置</R.Button>
            <R.Button size="S" variant="secondary" fillStyle="outline" onPress={retry}>重试</R.Button>
          </>}>{`接你话的 Agent 现在用不了：${problem}。发的消息会先留在这里`}</BotNotice> : null}
          {replyTo ? <div className="bot-reply" role="status">
            <span className="bot-reply__text">{replyItem ? `回复「${replyItem.title}」` : '回复一个任务'}</span>
            <R.ActionButton isQuiet size="XS" aria-label="不回复这个任务" onPress={() => setReplyTo(null)}><R.Icons.Close /></R.ActionButton>
          </div> : null}
          <BotChips chips={chips} onPick={text => send(text)} />
        </>} />}
    </section>;
  }

  Object.assign(window, {BotNotice, BotChannelHead, BotChannelView, BotMessage, BotChips, BotComposer, BotFixActions, BotSteps});
})();
