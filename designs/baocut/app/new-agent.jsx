/* Home 创建区（product-design §3.2.1）：Agent 输入框、项目，输入框下面的「快捷开始」一行，以及 AI 闸门的引导卡。
   模板网格在 home-templates.jsx。 */
(function () {
  const {useState, useRef, useEffect} = React;
  const T = window.BC_HOME_TEMPLATES;
  const N = window.BC_NEW;
  const M = window.BC_MEDIA;
  const P = window.BC_PROMPT_SLOTS;
  const R = window.RSP;
  const A = R.AI;

  /* 快捷开始（product-design §3.2.1：主入口是输入框，这些只是可选的起点）：处理已有视频或音频的几件常见事。
     点一下只把一句提示词放进输入框，不展开表单、不发送；素材照常从输入框的「+」或拖放加。条目与提示词在 BC_NEW.homeStarters。
     它们比模板常用，所以排在模板前面、做成和模板卡同宽的带色卡片：上面一幅按色系画的小插画，下面是名字。
     一行四张与模板对齐，五张时第五张换到下一行（2026-11-07：剪成短视频排第一，不缩窄卡片）。
     标题行尾的「新建空白视频」不是提示词：不经过 Agent，直接建一部空白视频进编辑器。 */
  /* 插画里的小色块（<i>）各几块：画法在 new-project.css 的 .home-quick__screen--<k>。 */
  const STARTER_ART = {shorts: 3, sub: 2, trans: 4, clean: 9, a2v: 7};
  function HomeStarters({items, onPick, onBlank}) {
    return <section className="home-quick" aria-label="快捷开始">
      <div className="home-shelf__hd">
        <h2 className="home-shelf__title">快捷开始</h2>
        <span className="spacer" />
        {/* 「录制」排在「新建空白视频」前面：两者都不经过 Agent（product-design §3.2.1，new-recording.jsx） */}
        {window.HomeRecord ? <window.HomeRecord /> : null}
        <R.TooltipTrigger placement="bottom">
          <R.ActionButton isQuiet size="S" onPress={onBlank}><Ic n="blank" className="ic--16" /><R.Text>新建空白视频</R.Text></R.ActionButton>
          <R.Tooltip>不转录、不排队，直接进编辑器</R.Tooltip>
        </R.TooltipTrigger>
      </div>
      <div className="home-quick__grid">
        {items.map(x => <button key={x.k} type="button" className={`home-quick__card home-quick__card--${x.hue}`} title={x.tip} aria-label={x.title} onClick={() => onPick(x)}>
          <span className="home-quick__art" aria-hidden="true">
            <span className={`home-quick__screen home-quick__screen--${x.k}`}>{Array.from({length: STARTER_ART[x.k] || 0}, (_, i) => <i key={i} />)}</span>
          </span>
          <span className="home-quick__name">{x.title}</span>
        </button>)}
      </div>
    </section>;
  }
  /* 待填提示（template-spec §5.5；product-design §2.6）：输入框里还有占位符时，框下面一行说还有几处、是哪些，
     不填也能发送；「填下一处」把焦点放回输入框并选中下一个占位符（同 Tab）。没有待填项时只留一个空的 status 区。 */
  function SlotHint({labels, onNext}) {
    return <div className="pslot-hint" role="status">
      {labels.length > 0 && <>
        <span className="pslot-hint__t">还有 {labels.length} 处待填：{labels.join('、')} · 不填也能发送，Agent 会先问你</span>
        <R.ActionButton isQuiet size="S" onPress={onNext}>填下一处</R.ActionButton>
      </>}
    </div>;
  }
  /* AI 闸门：输入框里这句话要交给 Agent，却没有可用的 Agent 时，在输入框下面给一句原因和去处（BC_NEW.gateGuide）。 */
  function GateCard({guide, avail}) {
    const app = useApp();
    if (!guide) return null;
    const h = guide.enable && avail && avail.installed && avail.installed[0];
    const fix = () => (h ? app.enableAgent(h.id) : app.go(guide.route));
    return <div className="ngate" role="status">
      <span className="ngate__ic"><Ic n="alert" className="ic--16" /></span>
      <div className="ngate__t grow"><b>{guide.title}</b><p>{guide.body}</p></div>
      <div className="ngate__acts"><Btn variant="accent" size="s" onClick={fix}>{h ? `启用 ${h.name}` : guide.fix}</Btn></div>
    </div>;
  }
  /* 创建项目（product-design §3.2.1）：Home 托盘与侧栏的「新建项目…」共用。「项目文件夹」可以选这台电脑上一个已有的文件夹（只选一个）：
     选了就把它原样作为项目，文件不移动、不复制；名称是显示名，缺省是文件夹名；它本来就是项目时只选中它。
     不选就在 ~/BaoCut/ 下新建一个同名文件夹。原型没有系统的目录选择器，「添加文件夹」固定选演示目录（BC_AGENT_PROJECTS.DEMO_OPEN_DIR）。 */
  function CreateProjectDialog({onClose, onCreated}) {
    const app = useApp();
    const P = window.BC_AGENT_PROJECTS;
    const [name, setName] = useState('');
    const [folder, setFolder] = useState(null);
    const [touched, setTouched] = useState(false);
    const nameField = useRef(null);
    const error = P.dirCreationError(name, folder);
    const preview = !folder && !error ? P.newDir(app.dirs, 'preview', name) : null;
    const note = folder ? '这个文件夹原样作为项目，里面的文件留在原处，不移动、不复制' : preview ? `项目将保存在 ${preview.path}` : '';
    const pick = () => {
      // 按钮换成文件夹行时焦点会掉到右上角的关闭按钮上，回车就关了对话框；先挪回名称框，回车即创建。
      if (nameField.current) nameField.current.focus();
      setFolder(P.DEMO_OPEN_DIR);
      // 名称还空着就先填上文件夹名，可以改成别的显示名。
      if (!name.trim()) setName(P.DEMO_OPEN_DIR.name);
    };
    const unpick = () => {
      if (folder && name === folder.name) setName('');
      if (nameField.current) nameField.current.focus();
      setFolder(null);
    };
    const create = () => {
      if (error) { setTouched(true); return; }
      if (folder) {
        const r = app.openDir({path: folder.path, name: name.trim() || folder.name});
        onCreated(r.dir);
        onClose();
        app.toast(r.added ? `已添加项目「${r.dir.name}」` : `这个文件夹已经是项目「${r.dir.name}」`, 'positive');
        return;
      }
      const project = app.createDir(name.trim());
      onCreated(project);
      onClose();
      app.toast(`已创建项目「${project.name}」`, 'positive');
    };
    return <BCModal title="创建项目" size="S" onClose={onClose} className="home-project-dialog">
      <div className="home-project-dialog__close"><IconBtn icon="close" tip="关闭创建项目" onClick={onClose} /></div>
      <div className="home-project-dialog__heading"><span className="home-project-dialog__mark"><R.Icons.Folder /></span><h2>创建项目</h2></div>
      <form className="home-project-dialog__form" onSubmit={e => { e.preventDefault(); create(); }}>
        {/* 输入过才显示错误，不在失焦时显示：按「添加文件夹」「取消」会先让名称框失焦，错误一出来按钮就往下挪，这一下点空。 */}
        <R.TextField ref={nameField} label="项目名称" placeholder={folder ? folder.name : '给项目起个名字'} value={name} autoFocus
          onChange={v => { setName(v); setTouched(true); }} isInvalid={touched && !!error}
          errorMessage={error} UNSAFE_className="home-project-dialog__field" />
        <section className="home-project-dialog__location" aria-label="项目文件夹">
          <div className="home-project-dialog__label"><span>项目文件夹</span><span className="home-project-dialog__device"><R.Icons.DeviceLaptop />这台电脑</span></div>
          {folder
            ? <div className="home-project-dialog__folder" title={folder.path}>
                <R.Icons.Folder />
                <span className="home-project-dialog__folder-text"><span>{folder.name}</span><span className="home-project-dialog__folder-path">{folder.path}</span></span>
                <R.ActionButton isQuiet size="S" aria-label="移除文件夹" onPress={unpick}><R.Icons.Close /></R.ActionButton>
              </div>
            : <div className="home-project-dialog__empty">
                <span>用这台电脑上已有的文件夹</span>
                <R.ActionButton size="S" onPress={pick}><R.Icons.FolderAdd /><R.Text>添加文件夹</R.Text></R.ActionButton>
              </div>}
          {note && <p className="home-project-dialog__path">{note}</p>}
        </section>
        <div className="home-project-dialog__actions"><R.Button variant="secondary" onPress={onClose}>取消</R.Button><R.Button variant="accent" type="submit" isDisabled={!!error}>创建</R.Button></div>
      </form>
    </BCModal>;
  }
  /* 输入框下沿的项目托盘（product-design §2.3、§3.2.1）。弹层顶上是搜索框，下面是项目（按最近活动排，同侧栏，当前那一项打勾；
     多了只滚这一段），最底下是「新建项目…」与「不用项目」——会话可以不属于任何项目。选中哪个由页面记住，下次进来还是它（page-new.jsx）。
     不用项目时说明视频会落到哪儿：会话自己的文件夹，不另建项目；用户明确要项目时 Agent 才把会话收进一个以视频命名的新项目。 */
  const NO_PROJECT_HINT = '不用项目时，视频和文件放在这个会话自己的文件夹里';
  function HomeProjectPicker({dir, onDir}) {
    const app = useApp();
    const AP = window.BC_AGENT_PROJECTS;
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [creating, setCreating] = useState(false);
    const selected = app.dirs.find(d => d.id === dir) || null;
    const dirs = AP.tree({dirs: app.dirs, movies: app.activeProjects, sessions: app.sessions}).projects
      .map(p => p.dir).filter(d => !d.archived);
    const shown = AP.matchDirs(dirs, query);
    const picked = [selected ? selected.id : 'none'];
    const openChange = (v) => { setOpen(v); if (!v) setQuery(''); };
    const choose = (key) => {
      openChange(false);
      if (key === 'new') setCreating(true);
      else onDir(key === 'none' ? null : key);
    };
    return <div className="home-create__project">
      <span className="home-project-dialog__device"><R.Icons.DeviceLaptop />这台电脑</span>
      <R.DialogTrigger isOpen={open} onOpenChange={openChange}>
        <R.ActionButton size="S" isQuiet aria-label={'选择项目：' + (selected ? selected.name : '不用项目')}><R.Icons.Folder /><R.Text>{selected ? selected.name : '不用项目'}</R.Text></R.ActionButton>
        <R.Popover placement="bottom start" hideArrow padding="none" aria-label="选择项目">
          <div className="home-project-menu">
            {dirs.length > 0 && <R.Autocomplete inputValue={query} onInputChange={setQuery}>
              <R.SearchField aria-label="搜索项目" placeholder="搜索项目" autoFocus />
              {shown.length > 0
                ? <div className="home-project-menu__list">
                    <R.Menu aria-label="项目" selectionMode="single" selectedKeys={picked} disabledKeys={shown.filter(d => d.missing).map(d => d.id)} onAction={key => choose(String(key))}>
                      {/* 目录不在了的项目建不了会话：列着、不能选 */}
                      {shown.map(d => <R.MenuItem key={d.id} id={d.id} textValue={d.name}><R.Icons.Folder /><R.Text slot="label">{d.name}</R.Text>
                        {d.missing && <R.Text slot="description">目录不在了</R.Text>}</R.MenuItem>)}
                    </R.Menu>
                  </div>
                : <p className="home-project-menu__empty">没有匹配的项目</p>}
            </R.Autocomplete>}
            <R.Menu aria-label="选择项目" selectionMode="single" selectedKeys={picked} onAction={key => choose(String(key))}>
              <R.MenuSection>
                <R.MenuItem id="new" textValue="新建项目…"><R.Icons.Add /><R.Text>新建项目…</R.Text></R.MenuItem>
                <R.MenuItem id="none" textValue="不用项目"><R.Icons.Close /><R.Text>不用项目</R.Text></R.MenuItem>
              </R.MenuSection>
            </R.Menu>
          </div>
        </R.Popover>
      </R.DialogTrigger>
      <span className="home-create__project-path" title={selected ? selected.path : NO_PROJECT_HINT}>{selected ? selected.path : NO_PROJECT_HINT}</span>
      {creating && <CreateProjectDialog onClose={() => setCreating(false)} onCreated={d => onDir(d.id, d)} />}
    </div>;
  }
  function AgentHero({text, onText, files, onFiles, media, mediaAttachment, onMedia, recent, onRecent, skill, onSkill, scene, onScene, downloading, focusTick, dir, onDir, sel, onSel, ready, can, busy, onSubmit}) {
    const app = useApp();
    const [over, setOver] = useState(false);
    const ta = useRef(null);
    /* 输入框按自己的宽度收窄（product-design §3.2.3）：访问模式与 Agent 只剩图标、模型只留级别名 */
    const boxRef = useRef(null);
    const narrow = window.useComposerNarrow(boxRef);
    /* 「填下一处」与填入带占位符的提示词后：PromptField 聚焦并选中光标后的下一个占位符（template-spec §5.5）。 */
    const [slotTick, setSlotTick] = useState(0);
    const slots = P.labels(text);
    /* 填入提示词后（快捷开始、作品示例、模板库）焦点回到输入框：等弹窗把焦点还给触发按钮之后再拿回来，
       有占位符时选中第一处，否则光标放到末尾。 */
    useEffect(() => {
      if (!focusTick) return undefined;
      const id = setTimeout(() => {
        if (!ta.current) return;
        if (slots.length) { setSlotTick((n) => n + 1); return; }
        ta.current.focus();
        /* ref 是 PromptField 的句柄，不是 DOM 节点：聚焦后对拿到焦点的可编辑区把光标放到末尾。 */
        const el = document.activeElement, sel = window.getSelection();
        if (el && el.isContentEditable && sel) { sel.selectAllChildren(el); sel.collapseToEnd(); el.scrollTop = el.scrollHeight; }
      }, 60);
      return () => clearTimeout(id);
    }, [focusTick]);
    /* 主素材（`media`）一个项目一条：空着时第一条视频 / 音频补上去；已经有了就**不替换**，再来的视频音频
       和文档、图片一样进 `files`，交给 Agent 当参考（做 MV 时的风格参考片）。一次放多少份都收，一份不丢；
       要换主素材先点它的 ×。App 同一条规则在 `home::split_home_paths`。
       `recent`：从「+ › 最近的视频」选的已有视频，和主素材占同一个位置（两者互斥，规则在 page-new.jsx 的 pickRecent）；
       它在的时候再来的视频音频同样只进 `files`。 */
    const merge = (list, f) => list.filter((x) => x.name !== f.name).concat([f]).slice(0, 8);
    const addReal = async (list) => {
      try {
        const loaded = await window.readComposerFiles(list);
        const lead = media || recent ? null : loaded.find(file => file.kind === 'media');
        if (lead) onMedia(lead.name, lead);
        onFiles(loaded.filter(file => file !== lead).reduce(merge, files).slice(0, 8));
      } catch (error) {app.toast(error.message, 'negative');}
    };
    const hasMedia = !!(media || recent);
    const template = T.get(scene);
    return <div className="nhero">
      <div ref={boxRef} className={cx('bc-ai-home', over && 'is-over')}
        onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); addReal(Array.from(e.dataTransfer.files)); }}>
        <PromptField inputRef={ta} selectSlot={slotTick} onSubmit={onSubmit} busy={busy} canSubmit={can.ok} hasAttachments={files.length > 0 || hasMedia}
          attachments={<>
            <window.ComposerSkillToken skill={skill} onRemove={() => onSkill(null)} />
            {template && <div className="home-template-token"><window.HomeTemplateThumb t={template} size="xs" /><span>模板：{template.title}</span>
              {downloading && <span className="home-template-token__dl" aria-live="polite">正在下载素材 {downloading.pct}%</span>}
              <IconBtn icon="close" size="xs" tip="移除模板" onClick={() => onScene(null)} /></div>}
            <ComposerAttachments items={[...(hasMedia ? [mediaAttachment || {name: recent ? recent.title : media, kind: 'media'}] : []), ...files]}
              onRemove={i => { if (hasMedia && i === 0) { if (recent) onRecent(null); else onMedia(null); } else onFiles(files.filter((_, n) => n !== i - (hasMedia ? 1 : 0))); }} />
          </>}
          inputProps={{value: text, disabled: !ready, placeholder: template ? '想讲什么内容？补充主题、受众或你的要求…' : '描述你想做的视频，或把素材拖到这里…',
            onChange: e => onText(e.target.value), onPaste: e => { const fs = Array.from(e.clipboardData.files); if (fs.length) { if (!window.BC_ATTACHMENTS.pastesText(e.clipboardData)) e.preventDefault(); addReal(fs); } }}}
          toolbar={<><window.ComposerInsertMenu onSkill={onSkill} onMovie={onRecent} onFiles={addReal} /><span className="spacer" />
            {ready && <><window.AccessPicker value={sel.mode} narrow={narrow} onChange={mode => onSel({mode})} /><window.ProviderModelPicker sel={sel} compact={narrow} onChange={onSel} /></>}
          </>} />
      </div>
      {recent ? <div className="home-create__project"><span className="home-create__project-path">在「{recent.title}」里继续，不新建视频</span></div>
        : <HomeProjectPicker dir={dir} onDir={onDir} />}
      <SlotHint labels={ready ? slots : []} onNext={() => setSlotTick((n) => n + 1)} />
    </div>;
  }
  Object.assign(window, {NewAgentHero: AgentHero, HomeStarters, NewGateCard: GateCard, CreateProjectDialog});
})();
