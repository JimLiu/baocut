/* 新建 bot 与 bot 设置（docs/design/bots/bots-design.md §4.6、§6.3、§9.2、§11.4）—— 只在 App 入口加载。
   两件事用同一张表单，四节：基本、智能体、输出、权限与用量；刚打开时只展开前两节，从别处点进来的那一节也展开。
   内置 bot 改过的字段旁边写「已修改」并能恢复内置的写法。有没保存的修改时关掉要先问一句。 */
(function () {
  const {useEffect, useRef, useState} = React;
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;
  const D = window.BC_DATA;

  /* ---------- 小件 ---------- */

  /** 图标与颜色：按钮上就是现在的样子，按下弹出选择器（24 个图标、10 种颜色）。 */
  function BotIconField({icon, color, onChange}) {
    const R = window.RSP;
    const pick = key => keys => { const k = [...keys][0]; if (k) onChange({[key]: String(k)}); };
    return <R.DialogTrigger>
      <R.ActionButton size="L" aria-label={`图标：${B.CHANNEL_ICON_LABEL[icon] || icon}，更换`}><window.BotGlyph icon={icon} color={color} /></R.ActionButton>
      <R.Popover aria-label="图标与颜色">
        <div className="bot-icon-pick">
          <h3 className="bot-icon-pick__head">图标</h3>
          <R.ToggleButtonGroup aria-label="图标" isQuiet selectionMode="single" disallowEmptySelection selectedKeys={[icon]} onSelectionChange={pick('icon')} UNSAFE_className="bot-icon-pick__grid">
            {B.CHANNEL_ICONS.map(name => <R.ToggleButton key={name} id={name} aria-label={B.CHANNEL_ICON_LABEL[name]}><window.BotGlyph icon={name} color={color} /></R.ToggleButton>)}
          </R.ToggleButtonGroup>
          <h3 className="bot-icon-pick__head">颜色</h3>
          <R.ToggleButtonGroup aria-label="颜色" isQuiet selectionMode="single" disallowEmptySelection selectedKeys={color ? [color] : []} onSelectionChange={pick('color')}
            UNSAFE_className="bot-icon-pick__grid bot-icon-pick__grid--colors">
            {B.CHANNEL_COLORS.map(name => <R.ToggleButton key={name} id={name} aria-label={B.CHANNEL_COLOR_LABEL[name]}><span className={`bot-icon-pick__swatch bot-hue bot-hue--${name}`} /></R.ToggleButton>)}
          </R.ToggleButtonGroup>
        </div>
      </R.Popover>
    </R.DialogTrigger>;
  }

  /** 「已修改 · 恢复内置」：先给看会换成什么，再按一下才换。 */
  function BotRestore({def, fields, values, onRestore}) {
    const R = window.RSP;
    const changed = def ? BOTS.customizedFields(def, values).filter(f => fields.includes(f)) : [];
    if (!changed.length) return null;
    const label = changed.map(f => BOTS.FIELD_LABEL[f]).join('、');
    const text = changed.includes('purpose') ? def.instructions : changed.includes('name') ? def.name : null;
    return <span className="bot-editor__restore">
      <span>{`${label}已修改`}</span>
      <R.DialogTrigger>
        <R.ActionButton isQuiet size="XS">恢复内置</R.ActionButton>
        <R.Popover aria-label={`恢复内置的${label}`}>
          {({close}) => <div className="bot-editor__preview">
            <strong>{`会换成内置的${label}`}</strong>
            {text ? <p className="bc-scroll">{text}</p> : <span><window.BotGlyph icon={def.icon} color={def.color} /></span>}
            <R.Button size="S" variant="accent" onPress={() => { onRestore(changed.reduce((v, f) => BOTS.restoreField(def, f, v), values)); if (close) close(); }}>恢复</R.Button>
          </div>}
        </R.Popover>
      </R.DialogTrigger>
    </span>;
  }

  const ROLE = {
    coordinator: {label: '协调者', note: '接你的话、分派任务，用快一点的模型就够'},
    threads: {label: '任务', note: '真正动手做，决定成品质量'},
  };

  /** 一份智能体设置：默认，或指定 Agent、模型与强度。没装好的 Agent 也能选，旁边写清楚现在用不了。 */
  function BotAgentField({role, value, onChange}) {
    const R = window.RSP;
    const S = window.BC_AGENT_SETUP;
    const env = window.useBotEnv();
    const custom = value.kind === 'custom';
    const now = BOTS.resolveChoice(value, env);
    const fallback = BOTS.resolveChoice({kind: 'default'}, env);
    const byDefault = fallback.harness ? `默认（${fallback.harness.name} · ${fallback.modelName}）` : '默认（还没有可用的 Agent）';
    const pickAgent = key => {
      if (key === 'default') { onChange({kind: 'default'}); return; }
      const h = env.harnesses.find(x => x.id === key);
      onChange({kind: 'custom', driverId: h.id, model: S.defaultModel(h, env.agentModels), effort: now.effort});
    };
    const problem = BOTS.problemText(now.problem);
    return <section className="bot-editor__role" aria-label={ROLE[role].label}>
      <h3 className="bot-editor__role-name">{ROLE[role].label}<span>{ROLE[role].note}</span></h3>
      <div className={cx('bot-settings__row', custom && 'bot-settings__row--agent')}>
        <R.Picker label="Agent" selectedKey={custom ? value.driverId : 'default'} onSelectionChange={k => pickAgent(String(k))}>
          {[<R.PickerItem key="default" id="default" textValue={byDefault}>{byDefault}</R.PickerItem>,
            ...env.harnesses.map(h => { const state = S.health(h) === 'ready' ? null : BOTS.problemText({kind: S.health(h), harness: h});
              return <R.PickerItem key={h.id} id={h.id} textValue={h.name}><R.Text slot="label">{h.name}</R.Text>{state ? <R.Text slot="description">{state}</R.Text> : null}</R.PickerItem>; })]}
        </R.Picker>
        {custom ? <R.Picker label="模型" selectedKey={value.model || 'auto'} onSelectionChange={k => onChange({...value, model: k === 'auto' ? null : String(k)})}>
          {[<R.PickerItem key="auto" id="auto">交给 Agent 决定</R.PickerItem>, ...((now.harness && now.harness.models) || []).map(m => <R.PickerItem key={m.id} id={m.id}>{m.name}</R.PickerItem>)]}
        </R.Picker> : null}
        {custom ? <R.Picker label="推理强度" selectedKey={value.effort} onSelectionChange={k => onChange({...value, effort: String(k)})}>
          {env.efforts.map(e => <R.PickerItem key={e.k} id={e.k}>{e.label}</R.PickerItem>)}
        </R.Picker> : null}
      </div>
      {custom ? null : <p className="bot-editor__note">跟随设置里的默认模型，以后也能改</p>}
      {problem ? <p className="bot-editor__note is-warning">{`${problem}，现在用不了；不会自动换成别的`}</p> : null}
      {role === 'threads' && BOTS.cannotWorkAlone(now.harness) ? <p className="bot-editor__note is-warning">它不能在你不在时自己开工，每件任务要你先点开始</p> : null}
    </section>;
  }

  /* ---------- 表单 ---------- */

  const AUTO = 'auto';
  const PICK = 'pick';

  /** 作品项目的位置（§9.2）：自动新建、现有项目，或选一个文件夹（保存时才登记）。只影响之后做的。 */
  function BotProjectField({d, set, saved}) {
    const app = useApp();
    const R = window.RSP;
    const name = d.name.trim() || '这个 bot';
    const before = saved ? app.dirById(saved) : null;
    const now = d.projectId ? app.dirById(d.projectId) : null;
    const selected = d.folder ? 'folder' : now ? now.id : AUTO;
    const pick = key => {
      if (key === PICK) set({folder: window.BC_AGENT_PROJECTS.DEMO_OPEN_DIR, projectId: null});
      else if (key !== 'folder') set({folder: null, projectId: key === AUTO ? null : key});
    };
    const place = d.folder ? `新的视频和文档会放在文件夹「${d.folder.name}」里` : now ? `新的视频和文档会放在项目「${now.name}」里：${now.path}` : `第一次做出视频或文档时会建项目「${name}」`;
    const moved = before && (d.folder || d.projectId !== before.id) ? `。只影响之后做的：项目「${before.name}」里已有的留在原处${before.createdByBot ? '，它会回到「项目」段' : ''}` : '';
    const row = (id, label, detail) => <R.PickerItem key={id} id={id} textValue={label}><R.Text slot="label">{label}</R.Text>{detail ? <R.Text slot="description">{detail}</R.Text> : null}</R.PickerItem>;
    return <div className="bot-editor__field">
      <R.Picker label="作品项目的位置" selectedKey={selected} onSelectionChange={k => pick(String(k))}>
        {[row(AUTO, `自动新建项目「${name}」`), ...(d.folder ? [row('folder', d.folder.name, d.folder.path)] : []),
          ...app.dirs.map(x => row(x.id, x.name, x.path)), row(PICK, '选择别的文件夹…')]}
      </R.Picker>
      <p className="bot-editor__note">{`${place}${moved}`}</p>
    </div>;
  }

  const SECTIONS = [{k: 'basic', label: '基本'}, {k: 'agents', label: '智能体'}, {k: 'output', label: '输出'}, {k: 'limits', label: '权限与用量'}];
  const formOf = (channel, draft, agents) => {
    const look = draft || (channel ? B.channelLook(channel) : {icon: B.DEFAULT_CHANNEL_ICON, color: 'blue'});
    const {name = '', purpose = ''} = draft || channel || {};
    return {from: null, name, purpose: purpose || '', icon: look.icon, color: look.color,
      agents: agents || (channel && channel.agents) || BOTS.DEFAULT_AGENTS, projectId: (channel && channel.projectId) || null, folder: null, settings: B.channelSettings(channel)};
  };

  /**
   * `channel` 不给就是新建，`proposal` 是从对话里的草稿卡点「先改再建」来的，先填好草稿，存下来那张卡就算建立了；`agents` 是新建前在「添加 bot」页选过的模型；`channel.id` 是空的说明这个内置 bot 还没用过，保存时才建出来。
   * `enabling` 是「先改再启用」：不改也能启用，存下来就建出记录（§6.3）。`section` 是点进来时要看的那一节：展开并滚到那里。
   */
  function BotEditorDialog({channel, def, section, enabling, proposal, agents, onClose}) {
    const app = useApp();
    const R = window.RSP;
    const creating = !channel;
    const [initial] = useState(() => formOf(channel, proposal && proposal.card.proposal, agents));
    const [d, setD] = useState(initial);
    const [open, setOpen] = useState(() => new Set(['basic', 'agents', section].filter(Boolean)));
    const [asking, setAsking] = useState(false);
    const [touched, setTouched] = useState(false);
    const target = useRef(null);
    const set = patch => setD(x => ({...x, ...patch}));
    const setting = (key, value) => setD(x => ({...x, settings: {...x.settings, [key]: value}}));
    const dirty = JSON.stringify(d) !== JSON.stringify(initial);
    const nameErr = B.nameError(d.name);
    const tooLong = d.purpose.length > BOTS.INSTRUCTIONS_MAX;
    const from = d.from ? BOTS.definition(d.from) : null;
    const skills = ((creating ? from : def) || {skills: []}).skills;
    const uiName = window.BC_LANGUAGES.native(window.botUiLang(app));
    useEffect(() => {
      if (!section || section === 'basic') return undefined;
      const t = setTimeout(() => target.current && target.current.scrollIntoView({block: 'start'}), 120);
      return () => clearTimeout(t);
    }, []);

    const start = key => {
      const picked = key === 'blank' ? null : BOTS.definition(key);
      set(picked ? {from: picked.id, name: picked.name, purpose: picked.instructions, icon: picked.icon, color: picked.color}
        : {from: null, name: '', purpose: '', icon: initial.icon, color: initial.color});
    };
    const tryClose = () => (dirty ? setAsking(true) : onClose());
    const save = () => {
      setTouched(true);
      if (nameErr || tooLong) return;
      const A = window.BOT_ACTIONS;
      const projectId = d.folder ? app.openDir(d.folder).dir.id : d.projectId;
      const values = {name: d.name.trim(), purpose: d.purpose.trim(), icon: d.icon, color: d.color, agents: d.agents, projectId, settings: d.settings};
      onClose();
      if (creating) { app.go({r: 'bot', id: (proposal ? A.acceptProposal(proposal.channelId, proposal.card.id, {values}) : A.create(values, d.from)).id}); return; }
      // 默认 bot 的图标不着色，没动过就别写死一个
      if (d.icon === initial.icon && d.color === initial.color) { delete values.icon; delete values.color; }
      if (channel.id) A.update(channel.id, values);
      else if (enabling) { app.go({r: 'bot', id: A.ensure(def, values).id}); app.toast(`已启用「${values.name}」`, 'positive'); return; } else A.ensure(def, values);
      app.toast('已保存');
    };

    const BODY = {
      basic: () => <>
        {creating && !proposal ? <R.Picker label="从哪个内置 bot 开始" description="复制它的说明再改；之后各改各的" selectedKey={d.from || 'blank'} onSelectionChange={k => start(String(k))}>
          {[<R.PickerItem key="blank" id="blank">空白</R.PickerItem>, ...BOTS.DEFINITIONS.filter(x => !x.isDefault).map(x => <R.PickerItem key={x.id} id={x.id}>{x.name}</R.PickerItem>)]}
        </R.Picker> : null}
        <div className="bot-editor__name">
          <BotIconField icon={d.icon} color={d.color} onChange={set} />
          <R.TextField label="名称" isRequired autoFocus={creating} value={d.name} maxLength={B.NAME_MAX} onChange={name => set({name})}
            isInvalid={!!nameErr && (touched || !creating)} errorMessage={nameErr} />
        </div>
        {creating ? null : <BotRestore def={def} fields={['name', 'icon', 'color']} values={d} onRestore={setD} />}
        <R.TextArea label="说明" placeholder="它负责什么、该怎么做、有什么要求？" value={d.purpose} onChange={purpose => set({purpose})}
          isInvalid={tooLong} errorMessage={`最多 ${BOTS.INSTRUCTIONS_MAX} 字，现在有 ${d.purpose.length} 字`}
          description={`它的对话和任务都照着做，留空表示什么都能做。${d.purpose.length} / ${BOTS.INSTRUCTIONS_MAX}`} UNSAFE_className="bot-dialog__instructions" />
        {creating ? null : <BotRestore def={def} fields={['purpose']} values={d} onRestore={setD} />}
        {skills.length ? <p className="bot-editor__note">{`会用到的技能：${skills.map(s => BOTS.SKILL_LABEL[s] || s).join('、')}`}</p> : null}
      </>,
      agents: () => ['coordinator', 'threads'].map(role => <BotAgentField key={role} role={role} value={d.agents[role]}
        onChange={value => setD(x => ({...x, agents: {...x.agents, [role]: value}}))} />),
      output: () => <>
        <div className="bot-editor__field">
          <span className="bot-editor__label">输出语言</span>
          <LanguageCombobox label="输出语言" any={`跟随界面语言（${uiName}）`} value={d.settings.outputLanguage || null} onChange={code => setting('outputLanguage', code || '')} />
          <p className="bot-editor__note">字幕、标题这些交给你的东西用什么语言；在对话里点名要别的语言时照你说的</p>
        </div>
        <BotProjectField d={d} set={set} saved={creating ? null : channel.projectId} />
      </>,
      limits: () => <>
        <div className="bot-settings__row">
          <R.Picker label="访问模式" selectedKey={d.settings.defaultAccessMode || 'default'} onSelectionChange={k => setting('defaultAccessMode', k === 'default' ? null : String(k))}>
            {[<R.PickerItem key="default" id="default">跟随设置</R.PickerItem>, ...D.agent.modes.map(m => <R.PickerItem key={m.k} id={m.k}>{m.label}</R.PickerItem>)]}
          </R.Picker>
          <R.Picker label="任务最高可用到" selectedKey={d.settings.maxAccessMode || 'none'} onSelectionChange={k => setting('maxAccessMode', k === 'none' ? null : String(k))}>
            {[<R.PickerItem key="none" id="none">不限</R.PickerItem>, ...D.agent.modes.map(m => <R.PickerItem key={m.k} id={m.k}>{m.label}</R.PickerItem>)]}
          </R.Picker>
        </div>
        <div className="bot-settings__row">
          <R.NumberField label="同时进行的任务数" minValue={1} maxValue={B.MAX_CONCURRENT} step={1} value={d.settings.concurrentThreads} onChange={v => Number.isFinite(v) && setting('concurrentThreads', v)} />
        </div>
        <div className="bot-settings__row bot-settings__row--budget">
          <R.TextField label="每日预算" description="留空表示不设" inputMode="decimal" value={d.settings.dailyBudget} onChange={v => setting('dailyBudget', v)} />
          <R.TextField label="每月预算" inputMode="decimal" value={d.settings.monthlyBudget} onChange={v => setting('monthlyBudget', v)} />
          <R.TextField label="币种" maxLength={3} value={d.settings.currency} onChange={v => setting('currency', v)} />
        </div>
      </>,
    };
    const flip = k => on => setOpen(s => { const next = new Set(s); if (on) next.add(k); else next.delete(k); return next; });
    return <>
      <R.DialogContainer onDismiss={tryClose}>
        <R.Dialog size="L">
          {({close}) => <>
            <R.Heading slot="title">{creating ? '新建 bot' : enabling ? `启用「${channel.name}」` : `「${channel.name}」的设置`}</R.Heading>
            <R.Content>
              <form className="bot-editor" onSubmit={e => { e.preventDefault(); save(); }}>
                {SECTIONS.map(s => <div key={s.k} ref={s.k === section ? target : null} className="bot-editor__section">
                  <BCDisclosure title={s.label} open={open.has(s.k)} onOpenChange={flip(s.k)}><div className="bot-settings">{BODY[s.k]()}</div></BCDisclosure>
                </div>)}
              </form>
            </R.Content>
            <R.ButtonGroup>
              <R.Button variant="secondary" onPress={close}>取消</R.Button>
              <R.Button variant="accent" isDisabled={!creating && !enabling && !dirty} onPress={save}>{proposal ? '建立' : creating ? '新建' : enabling ? '启用' : '保存'}</R.Button>
            </R.ButtonGroup>
          </>}
        </R.Dialog>
      </R.DialogContainer>
      <R.DialogContainer onDismiss={() => setAsking(false)}>
        {asking ? <R.Dialog size="S" role="alertdialog">
          {({close}) => <>
            <R.Heading slot="title">放弃没保存的修改？</R.Heading>
            <R.Content><p className="bot-dialog__body">{creating ? '这个 bot 还没有建出来。' : enabling ? '这个 bot 还没有启用。' : '你改的设置还没有保存。'}</p></R.Content>
            <R.ButtonGroup>
              <R.Button variant="secondary" onPress={close}>继续编辑</R.Button>
              <R.Button variant="negative" onPress={() => { setAsking(false); onClose(); }}>放弃</R.Button>
            </R.ButtonGroup>
          </>}
        </R.Dialog> : null}
      </R.DialogContainer>
    </>;
  }

  Object.assign(window, {BotEditorDialog});
})();
