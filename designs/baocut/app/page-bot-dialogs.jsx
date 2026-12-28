/* bot 的图标、「更多」菜单与对话框（docs/design/bots/bots-design.md §11.1、§11.3、§11.4）—— 只在 App 入口加载。
   行菜单的动作在 home-sidebar-bots.jsx（runBotRowAction），对话头「更多」用同一份。
   对话框由一个模块级的小 store 开（openBotDialog），外壳里的 BotHost 挂一个 BotDialogs 统一画：侧栏与对话头不各自管弹层。
   新建与设置在 page-bot-editor.jsx，周期任务在 page-bot-schedule.jsx。 */
(function () {
  const {useState, useSyncExternalStore} = React;
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;

  /* ---------- 对话框 store ---------- */

  let current = null;
  const listeners = new Set();
  const subscribe = l => { listeners.add(l); return () => listeners.delete(l); };
  /** 开一个对话框：{kind, channelId | definitionId, section?}；kind 见 BotDialogs，definitionId 是没用过或没启用的内置 bot。 */
  const openBotDialog = spec => { current = spec; listeners.forEach(l => l()); };
  const closeBotDialog = () => openBotDialog(null);

  /* ---------- 图标与「更多」 ---------- */

  /** bot 的图标：S2 workflow 图标，按颜色上色（默认 bot 不着色）。放在侧栏行的 icon 槽里时由 S2 定尺寸。 */
  function BotGlyph({icon, color}) {
    const Icon = window.RSP.Icons[icon] || window.RSP.Icons[B.DEFAULT_CHANNEL_ICON];
    return <Icon UNSAFE_className={color ? `bot-hue bot-hue--${color}` : undefined} />;
  }
  function BotChannelGlyph({channel}) {
    const look = B.channelLook(channel);
    return <BotGlyph icon={look.icon} color={look.color} />;
  }

  /** 对话头的「更多」。没用过的默认 bot 与没启用的内置 bot 没有可做的事，不画。 */
  function BotMoreMenu({channel, def}) {
    const app = useApp();
    const R = window.RSP;
    const bot = window.useBot();
    const row = BOTS.rowOf({channel, def, items: []});
    const groups = BOTS.headMenuFor(row).map(keys => keys.filter(k => k !== 'project' || app.dirById(row.channel.projectId)));
    if (!groups.length || (def && !BOTS.isEnabled(def, bot))) return null;
    return <R.ActionMenu aria-label="更多操作" isQuiet size="S" onAction={k => window.runBotRowAction(app, row, String(k))}>
      {groups.map((keys, i) => <R.MenuSection key={i}>
        {keys.map(k => {
          const [icon, label] = window.BOT_MENU_ITEM[k](row);
          const Icon = R.Icons[icon];
          return <R.MenuItem key={k} id={k} textValue={label}><Icon /><R.Text>{label}</R.Text></R.MenuItem>;
        })}
      </R.MenuSection>)}
    </R.ActionMenu>;
  }

  /* ---------- 对话框 ---------- */

  /** 重命名：名字必填、最多 40 字（BOT-CH-02）。 */
  function RenameDialog({channel}) {
    const R = window.RSP;
    const [name, setName] = useState(channel.name);
    const err = B.nameError(name);
    const save = () => { if (!err) { window.BOT_ACTIONS.update(channel.id, {name: name.trim()}); closeBotDialog(); } };
    return <R.DialogContainer onDismiss={closeBotDialog}>
      <R.Dialog size="S">
        {({close}) => <>
          <R.Heading slot="title">重命名 bot</R.Heading>
          <R.Content>
            <form onSubmit={e => { e.preventDefault(); save(); }}>
              <R.TextField label="名称" value={name} autoFocus maxLength={B.NAME_MAX} onChange={setName} isInvalid={!!err} errorMessage={err} />
            </form>
          </R.Content>
          <R.ButtonGroup>
            <R.Button variant="secondary" onPress={close}>取消</R.Button>
            <R.Button variant="accent" isDisabled={!!err} onPress={save}>保存</R.Button>
          </R.ButtonGroup>
        </>}
      </R.Dialog>
    </R.DialogContainer>;
  }

  /** 归档，提示条上能撤销。 */
  const archive = (app, channel) => {
    window.BOT_ACTIONS.setArchived(channel.id, true);
    closeBotDialog();
    app.toast(`已归档「${channel.name}」`, null, {label: '撤销', run: () => window.BOT_ACTIONS.setArchived(channel.id, false)});
  };

  /** 归档确认（Bot 需求 §2.3）：从侧栏收起，没做完的任务留着，正在做的停下，定时任务先不开始，周期任务暂停。 */
  function ArchiveDialog({channel, items}) {
    const app = useApp();
    const R = window.RSP;
    const {open, scheduled, recurring} = B.archiveImpact(items, channel.id);
    const body = ['它会从侧栏收起，随时可以恢复：在「Bots」右边的「⋯」里能找到。',
      open ? `${open} 个没做完的任务照样留着，正在做的会停下，恢复后可以继续。` : '',
      scheduled ? `${scheduled} 个定时任务在归档期间不会开始，恢复后照常开始。` : '',
      recurring ? `${recurring} 个周期任务会暂停，恢复后要你手动继续。` : ''].join('');
    return <R.DialogContainer onDismiss={closeBotDialog}>
      <R.Dialog size="S" role="alertdialog">
        {({close}) => <>
          <R.Heading slot="title">{`归档「${channel.name}」？`}</R.Heading>
          <R.Content><p className="bot-dialog__body">{body}</p></R.Content>
          <R.ButtonGroup>
            <R.Button variant="secondary" onPress={close}>取消</R.Button>
            <R.Button variant="accent" onPress={() => archive(app, channel)}>归档</R.Button>
          </R.ButtonGroup>
        </>}
      </R.Dialog>
    </R.DialogContainer>;
  }

  /** 删除确认（§9.4）：写明会停掉、删掉几个任务；作品项目、里面的视频和文档、已保存的文件都留着。内置的以后能重新启用，但从头开始。旁边给「改为归档」。 */
  function DeleteDialog({channel, items}) {
    const app = useApp();
    const R = window.RSP;
    const {working, tasks, scheduled} = B.deleteImpact(items, channel.id);
    const project = channel.projectId ? app.dirById(channel.projectId) : null;
    const parts = [working ? `停掉 ${working} 个正在做的任务` : null, tasks ? `删掉 ${tasks} 个任务${scheduled ? `（含 ${scheduled} 个定时任务）` : ''}` : null].filter(Boolean);
    const lead = parts.length ? `会${parts.join('，')}，连同它的对话和记忆。` : '它的对话和记忆都会删掉。';
    const remove = close => {
      const here = app.route.r === 'bot' && app.route.id === channel.id;
      window.BOT_ACTIONS.remove(channel.id);
      close();
      if (here) app.go({r: 'bot'});
      app.toast(`已删除「${channel.name}」${channel.definition ? '，在「添加 bot」里可以重新启用' : ''}`);
    };
    return <R.DialogContainer onDismiss={closeBotDialog}>
      <R.Dialog size="S" role="alertdialog">
        {({close}) => <>
          <R.Heading slot="title">{`删除「${channel.name}」？`}</R.Heading>
          <R.Content>
            <p className="bot-dialog__body">{`${lead}删除后无法恢复。${channel.definition ? '以后可以在「添加 bot」里重新启用，但会从头开始。' : ''}`}</p>
            <p className="bot-dialog__note">{project ? `不会删项目「${project.name}」和里面的视频、文档${project.createdByBot ? '，它会回到「项目」段' : ''}；已经保存的文件也留在原处。` : '已经保存的文件都留在原处。'}只是不想再看到它，可以改为归档。</p>
          </R.Content>
          <R.ButtonGroup>
            <R.Button variant="secondary" onPress={close}>取消</R.Button>
            {channel.archived ? null : <R.Button variant="secondary" onPress={() => archive(app, channel)}>改为归档</R.Button>}
            <R.Button variant="negative" onPress={() => remove(close)}>删除</R.Button>
          </R.ButtonGroup>
        </>}
      </R.Dialog>
    </R.DialogContainer>;
  }

  /** 选一个 bot，再对它做一件事（移动任务、把会话收进来）。`rows` 是能选的 bot。 */
  function PickBotDialog({title, text, confirm, rows, onPick}) {
    const R = window.RSP;
    const [to, setTo] = useState(null);
    const target = rows.find(c => c.id === to);
    return <R.DialogContainer onDismiss={closeBotDialog}>
      <R.Dialog size="M">
        {({close}) => <>
          <R.Heading slot="title">{title}</R.Heading>
          <R.Content>
            <div className="asch-form">
              <R.Picker label="bot" selectedKey={to} onSelectionChange={k => setTo(String(k))} autoFocus>
                {rows.map(c => <R.PickerItem key={c.id} id={c.id}>{c.name}</R.PickerItem>)}
              </R.Picker>
              <R.Text>{text}</R.Text>
            </div>
          </R.Content>
          <R.ButtonGroup>
            <R.Button variant="secondary" onPress={close}>取消</R.Button>
            <R.Button variant="accent" isDisabled={!target} onPress={() => { onPick(target); close(); }}>{confirm}</R.Button>
          </R.ButtonGroup>
        </>}
      </R.Dialog>
    </R.DialogContainer>;
  }

  /** 把任务移到另一个 bot（BOT-TK-09）：选一个没归档的 bot，移完打开那边的这个任务。 */
  function MoveTaskDialog({item, channels}) {
    const app = useApp();
    return <PickBotDialog title="把这个任务移到另一个 bot" confirm="移动" rows={channels.filter(c => !c.archived && c.id !== item.channelId)}
      text="对话和文件跟着一起过去。之后按那个 bot 的说明、记忆和访问上限来做。"
      onPick={target => {
        window.BOT_ACTIONS.move(item.id, target.id);
        app.go({r: 'bot', id: target.id, task: item.id});
        app.toast(`已移到「${target.name}」`);
      }} />;
  }

  /** 把一条普通会话收进 bot（BOT-TK-10）：选一个 bot，收完打开那边的任务；会话本身留在原处。 */
  function AddSessionDialog({session, channels}) {
    const app = useApp();
    const dir = app.dirById(session.dir);
    return <PickBotDialog title="把这个会话收进 bot" confirm="收进" rows={channels.filter(c => !c.archived)}
      text="它会成为那个 bot 的一个任务，带着这段对话接着做。会话本身留在原处。"
      onPick={target => {
        const {task, existing} = window.BOT_ACTIONS.importSession(target.id, session, window.forkMarker(session, dir));
        app.go({r: 'bot', id: target.id, task: task.id});
        app.toast(existing ? `已经在「${target.name}」里了` : `已收进「${target.name}」`);
      }} />;
  }

  /** 编辑任务（BOT-TK-06、BOT-EX-16）：智能体的任务还能只给这一件设访问模式与花费上限，留空就跟随 bot。 */
  function EditTaskDialog({item}) {
    const R = window.RSP;
    const B = window.BC_BOT;
    const [d, setD] = useState({title: item.title, priority: item.priority || 'medium', dueOn: item.dueOn || '', accessMode: item.accessMode || '', budget: item.budget || ''});
    const set = patch => setD(x => ({...x, ...patch}));
    const badBudget = !!d.budget && !(/^\d+(\.\d+)?$/.test(d.budget) && Number(d.budget) > 0);
    const badDate = !!d.dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(d.dueOn);
    const save = close => { window.BOT_ACTIONS.edit(item.id, {...d, title: d.title.trim()}); close(); };
    return <R.DialogContainer onDismiss={closeBotDialog}>
      <R.Dialog size="M">
        {({close}) => <>
          <R.Heading slot="title">编辑任务</R.Heading>
          <R.Content>
            <div className="asch-form">
              <R.TextField label="标题" value={d.title} onChange={title => set({title})} isRequired autoFocus />
              <R.Picker label="优先级" selectedKey={d.priority} onSelectionChange={k => set({priority: String(k)})}>
                {[['high', '高'], ['medium', '中'], ['low', '低']].map(([k, label]) => <R.PickerItem key={k} id={k}>{label}</R.PickerItem>)}
              </R.Picker>
              <R.TextField label="截止日期" value={d.dueOn} onChange={dueOn => set({dueOn})} description="年-月-日，可以不填" isInvalid={badDate} errorMessage="写成 2026-12-31 这样" />
              {item.owner === 'agent' ? <>
                <R.Picker label="访问模式" selectedKey={d.accessMode || 'bot'} onSelectionChange={k => set({accessMode: k === 'bot' ? '' : String(k)})}>
                  <R.PickerItem id="bot">和 bot 一样</R.PickerItem>
                  {['plan', 'ask', 'autoAcceptEdits', 'auto'].map(k => <R.PickerItem key={k} id={k}>{B.ACCESS_LABEL[k]}</R.PickerItem>)}
                </R.Picker>
                <R.TextField label="花费上限（US$）" value={d.budget} onChange={budget => set({budget})} description="到了就停下来问你；不填就跟随 bot" isInvalid={badBudget} errorMessage="写一个大于 0 的数" />
              </> : null}
            </div>
          </R.Content>
          <R.ButtonGroup>
            <R.Button variant="secondary" onPress={close}>取消</R.Button>
            <R.Button variant="accent" isDisabled={!d.title.trim() || badBudget || badDate} onPress={() => save(close)}>保存</R.Button>
          </R.ButtonGroup>
        </>}
      </R.Dialog>
    </R.DialogContainer>;
  }

  /** 对话框宿主：new 新建，带 proposal（{channelId, card}）时先填好对话里那张草稿，带 agents 时先填好选过的模型；enable 是先改再启用一个内置 bot（definitionId）；settings / rename / schedule / archive / delete 作用于 channelId，settings 也能给没用过的内置 bot。 */
  function BotDialogs() {
    const spec = useSyncExternalStore(subscribe, () => current);
    const bot = window.useBot();
    const app = useApp();
    if (!spec) return null;
    if (spec.kind === 'addSession') {
      const session = app.sessionById(spec.sessionId);
      return session ? <AddSessionDialog key={session.id} session={session} channels={bot.channels} /> : null;
    }
    if (spec.kind === 'new') return <window.BotEditorDialog proposal={spec.proposal} agents={spec.agents} onClose={closeBotDialog} />;
    const route = spec.channelId ? {id: spec.channelId} : {def: spec.definitionId};
    const {channel, def} = BOTS.resolveRoute(route, bot);
    if ((spec.kind === 'settings' && (channel || def)) || (spec.kind === 'enable' && def)) {
      return <window.BotEditorDialog channel={channel || {...BOTS.channelFromDefinition(def, {id: null, now: 0}), id: null}} def={def} section={spec.section}
        enabling={spec.kind === 'enable' && !channel} onClose={closeBotDialog} />;
    }
    if (!channel) return null;
    switch (spec.kind) {
      case 'schedule': return <window.BotScheduleDialog channel={channel} onClose={closeBotDialog} />;
      case 'editTask': {
        const item = bot.items.find(i => i.id === spec.workItemId);
        return item ? <EditTaskDialog key={item.id} item={item} /> : null;
      }
      case 'moveTask': {
        const item = bot.items.find(i => i.id === spec.workItemId);
        return item ? <MoveTaskDialog key={item.id} item={item} channels={bot.channels} /> : null;
      }
      case 'rename': return <RenameDialog channel={channel} />;
      case 'archive': return <ArchiveDialog channel={channel} items={bot.items} />;
      case 'delete': return <DeleteDialog channel={channel} items={bot.items} />;
      default: return null;
    }
  }

  Object.assign(window, {openBotDialog, BotGlyph, BotChannelGlyph, BotMoreMenu, BotDialogs});
})();
