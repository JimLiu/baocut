/* Space 的整理（2026-12-06 待确认，product-design §4.3 / §4.9 的改版提案）—— 只在 App 入口加载，控件用 react-spectrum S2。
   列表上方的选择条（全选、已选汇总、全部展开 / 收起），选中后浮在列表底部的操作条（S2 ActionBar），
   「清理…」「归入视频…」「永久删除…」三个对话框，侧栏底部的占用空间，以及索引文件夹只列出一部分时的一行提示。
   算的部分都在 BC_SPACE_GROUPS；动作回调给 page-space.jsx。 */
(function () {
  const {useState, useEffect, useMemo} = React;
  const SP = window.BC_SPACE;
  const G = window.BC_SPACE_GROUPS;
  const fmt = (b) => (b > 0 ? SP.formatBytes(b) : '');

  /** 列表上方的一条：全选（三态）· 已选的汇总 ……… 全部展开 / 收起（分组列表才有）。 */
  function SpaceSelectBar({nodes, sel, list, onToggleAll, meta, expand}) {
    const R = window.RSP;
    const st = G.stateOfAll(nodes, sel);
    const s = sel.size ? G.selection(sel, list) : null;
    return (
      <div className="space__selbar">
        <R.Checkbox size="S" isSelected={st === 'all'} isIndeterminate={st === 'some'} onChange={onToggleAll} isDisabled={!nodes.length}>
          {s ? `已选 ${s.text}` : '全选'}
        </R.Checkbox>
        <span className="space__selbar-meta">{s ? (s.bytes ? `共 ${fmt(s.bytes)}` : '') : meta}</span>
        {expand ? (
          <R.ActionButton size="S" isQuiet onPress={expand.onPress} UNSAFE_className="space__selbar-end">
            {expand.open ? <R.Icons.ChevronUp /> : <R.Icons.ChevronDown />}<R.Text>{expand.open ? '全部收起' : '全部展开'}</R.Text>
          </R.ActionButton>
        ) : null}
      </div>
    );
  }

  /** 选中后浮在列表底部的操作条。回收站里是恢复与永久删除；别处是收藏、归入视频（只选了散文件时）、移入回收站。 */
  function SpaceActionBar({sel, list, trash, onClear, onBulk}) {
    const R = window.RSP;
    const s = G.selection(sel, list);
    if (!s.items.length) return null;
    const assignable = !trash && s.videos === 0 && s.items.every(G.canAssign);
    const trashable = s.items.some((it) => !G.trashBlock(it));
    const buttons = trash ? [
      <R.ActionButton key="restore" onPress={() => onBulk('restore')}><R.Icons.Revert /><R.Text>恢复</R.Text></R.ActionButton>,
      s.readOnly < s.items.length ? <R.ActionButton key="purge" onPress={() => onBulk('purge')}><R.Icons.Delete /><R.Text>永久删除…</R.Text></R.ActionButton> : null,
    ] : [
      <R.ActionButton key="fav" onPress={() => onBulk('fav')}>{s.allFav ? <R.Icons.StarFilled /> : <R.Icons.Star />}<R.Text>{s.allFav ? '取消收藏' : '收藏'}</R.Text></R.ActionButton>,
      assignable ? <R.ActionButton key="assign" onPress={() => onBulk('assign')}><R.Icons.FolderMoveTo /><R.Text>归入视频…</R.Text></R.ActionButton> : null,
      trashable ? <R.ActionButton key="trash" onPress={() => onBulk('trash')}><R.Icons.Delete /><R.Text>移入回收站</R.Text></R.ActionButton> : null,
    ];
    return (
      <div className="space__abar">
        <R.ActionBar isEmphasized selectedItemCount={s.items.length} onClearSelection={onClear}>{buttons.filter(Boolean)}</R.ActionBar>
      </div>
    );
  }

  /** 对话框里一行勾选：勾选框（标签）· 说明 ……… 大小 */
  function CleanRow({label, desc, size, isSelected, onChange, isDisabled}) {
    const R = window.RSP;
    return (
      <div className="sp-clean__row">
        <R.Checkbox isSelected={isSelected} onChange={onChange} isDisabled={isDisabled}>{label}</R.Checkbox>
        {desc ? <span className="sp-clean__d">{desc}</span> : null}
        <span className="sp-clean__size">{size || '—'}</span>
      </div>
    );
  }

  /**
   * 清理一组：名下的文件按类型勾选，视频本身与切出的短视频另算（缺省只勾文件：清掉做出来的东西、留下视频）。
   * 移入回收站可以撤销，所以确认按钮不用警示色；挡住的（还在跑、只读）单独说明，不进计划。
   */
  function SpaceCleanup({node, onClose, onConfirm}) {
    const R = window.RSP;
    const opts = useMemo(() => (node ? G.cleanupOptions(node) : null), [node]);
    const [self, setSelf] = useState(false);
    const [kinds, setKinds] = useState(() => new Set());
    const [shorts, setShorts] = useState(false);
    useEffect(() => {
      if (!opts) return;
      setSelf(false); setShorts(false);
      setKinds(new Set(opts.kinds.map((k) => k.kind)));
    }, [opts]);
    const plan = node ? G.cleanupPlan(node, {self, kinds, shorts}) : null;
    const flip = (k) => setKinds((cur) => { const n = new Set(cur); if (n.has(k)) n.delete(k); else n.add(k); return n; });
    /* 勾上视频本身时把文件一并勾上：只删视频、留下它的文件很少是本意（仍可以再取消） */
    const onSelf = (v) => { setSelf(v); if (v) setKinds(new Set(opts.kinds.map((k) => k.kind))); };
    const name = node ? (node.item ? node.item.name : node.bucket.name) : '';
    const total = plan ? [plan.videos ? `${plan.videos} 部视频` : '', plan.files ? `${plan.files} 个文件` : ''].filter(Boolean).join('、') : '';
    return (
      <R.DialogContainer onDismiss={onClose}>
        {node && opts ? (
          <R.Dialog size="M">
            {({close}) => (
              <>
                <R.Heading slot="title">清理「{name}」</R.Heading>
                <R.Content>
                  <div className="spv">
                    <p className="spv__hint">勾选要移入回收站的内容。在回收站里 30 天内可以恢复，到期后才删除文件、释放空间。</p>
                    <div className="sp-clean">
                      {opts.self ? <CleanRow label="视频本身" desc="时间线、文稿与版本记录" size={fmt(opts.self.bytes)} isSelected={self} onChange={onSelf} /> : null}
                      {opts.kinds.map((k) => (
                        <CleanRow key={k.kind} label={`${k.label} ${k.n}`} size={fmt(k.bytes)} isSelected={kinds.has(k.kind)} onChange={() => flip(k.kind)} />
                      ))}
                      {opts.shorts ? (
                        <CleanRow label={`切出的短视频 ${opts.shorts.n}`} desc={opts.shorts.files ? `连同它们的 ${opts.shorts.files} 个文件` : '各是一部独立的视频'}
                          size={fmt(opts.shorts.bytes)} isSelected={shorts} onChange={setShorts} />
                      ) : null}
                    </div>
                    {opts.self ? <p className="spv__hint">链接的原始素材文件留在原处，不会删除。</p> : null}
                    {plan.blocked.length ? (
                      <R.InlineAlert variant="notice">
                        <R.Heading>{plan.blocked.length} 项不能移入回收站</R.Heading>
                        <R.Content>{plan.blocked.map((b) => `${b.it.name}（${b.reason}）`).join('；')}</R.Content>
                      </R.InlineAlert>
                    ) : null}
                    <p className="sp-clean__sum">{plan.ids.length ? `将移入回收站：${total}${plan.bytes ? ` · ${fmt(plan.bytes)}` : ''}` : '没有勾选要清理的内容'}</p>
                  </div>
                </R.Content>
                <R.ButtonGroup>
                  <R.Button variant="secondary" onPress={close}>取消</R.Button>
                  <R.Button variant="accent" isDisabled={!plan.ids.length} onPress={() => { onConfirm(plan); close(); }}>移入回收站</R.Button>
                </R.ButtonGroup>
              </>
            )}
          </R.Dialog>
        ) : null}
      </R.DialogContainer>
    );
  }

  /**
   * 归入视频：把选中的散文件移进一部视频目录的「素材/」，从此收进那一组。候选里同一个项目的视频在前（BC_SPACE_GROUPS.assignTargets）。
   */
  function SpaceAssign({ids, list, dirs, onClose, onConfirm}) {
    const R = window.RSP;
    const targets = useMemo(() => (ids ? G.assignTargets(list, ids, dirs) : []), [ids, list, dirs]);
    const [to, setTo] = useState(null);
    useEffect(() => { const t = targets.find((x) => !x.current) || targets[0]; setTo(t ? t.id : null); }, [targets]);
    const target = list.find((it) => it.id === to) || null;
    const d = target ? (dirs || []).find((x) => x.id === target.dir) : null;
    const same = targets.filter((x) => x.same);
    const other = targets.filter((x) => !x.same);
    const item = (x) => (
      <R.PickerItem key={x.id} id={x.id} textValue={x.title}><R.Icons.Filmstrip /><R.Text slot="label">{x.title}</R.Text>
        <R.Text slot="description">{x.current ? '现在就在这一组' : x.dirName}</R.Text></R.PickerItem>
    );
    const n = (ids || []).length;
    return (
      <R.DialogContainer onDismiss={onClose}>
        {ids ? (
          <R.Dialog size="S">
            {({close}) => (
              <>
                <R.Heading slot="title">归入视频</R.Heading>
                <R.Content>
                  <div className="spv">
                    {targets.length ? (
                      <R.Picker label={`把 ${n} 个文件归入`} selectedKey={to} onSelectionChange={(k) => setTo(String(k))} menuWidth={320}>
                        {same.length ? <R.PickerSection><R.Header>同一个项目</R.Header>{same.map(item)}</R.PickerSection> : null}
                        {other.length ? <R.PickerSection><R.Header>{same.length ? '其他项目' : '视频'}</R.Header>{other.map(item)}</R.PickerSection> : null}
                      </R.Picker>
                    ) : <p className="spv__hint">还没有可以归入的视频。先新建一部视频，再把文件放进去。</p>}
                    {target ? (
                      <p className="spv__hint">文件会移进 <span className="spv__path">{d ? d.path : '~/BaoCut/'}{target.folder || target.name}/素材/</span>{'，以后在 Space 里和这部视频收在一组；会话与工具按新的位置找它。'}</p>
                    ) : null}
                  </div>
                </R.Content>
                <R.ButtonGroup>
                  <R.Button variant="secondary" onPress={close}>取消</R.Button>
                  <R.Button variant="accent" isDisabled={!target} onPress={() => { onConfirm(ids, target); close(); }}>归入</R.Button>
                </R.ButtonGroup>
              </>
            )}
          </R.Dialog>
        ) : null}
      </R.DialogContainer>
    );
  }

  /** 永久删除（回收站里的选中项，或清空回收站）：不能撤销，用警示色按钮；说明能释放多少。 */
  function SpacePurge({ask, list, onClose, onConfirm}) {
    const R = window.RSP;
    const s = ask ? G.selection(new Set(ask.ids), list) : null;
    return (
      <R.DialogContainer onDismiss={onClose}>
        {ask ? (
          <R.Dialog size="S">
            {({close}) => (
              <>
                <R.Heading slot="title">{ask.all ? '清空回收站' : '永久删除'}</R.Heading>
                <R.Content>
                  <div className="spv">
                    <p className="spv__body">{`永久删除 ${s.text}${s.bytes ? `，释放 ${fmt(s.bytes)}` : ''}。删除后不能恢复。`}</p>
                    <p className="spv__hint">仍被别的视频、模板或在跑的任务用到的文件会留在回收站，并写明原因。链接的原始素材文件留在原处。</p>
                  </div>
                </R.Content>
                <R.ButtonGroup>
                  <R.Button variant="secondary" onPress={close}>取消</R.Button>
                  <R.Button variant="negative" onPress={() => { onConfirm(ask.ids); close(); }}>永久删除</R.Button>
                </R.ButtonGroup>
              </>
            )}
          </R.Dialog>
        ) : null}
      </R.DialogContainer>
    );
  }

  /** 侧栏底部：占用空间、最大的一组（点进那一组）、回收站占的，一个「按大小排列」。 */
  function SpaceStorage({items, ctx, onGroup, onSortSize, onTrash}) {
    const R = window.RSP;
    const st = useMemo(() => G.storage(items, ctx), [items, ctx]);
    if (!st.bytes && !st.trashBytes) return null;
    return (
      <div className="sp-store">
        <div className="sp-store__row"><span className="sp-store__h">占用空间</span><span className="sp-store__v">{fmt(st.bytes) || '—'}</span></div>
        {st.biggest ? (
          <R.Link isQuiet variant="secondary" onPress={() => onGroup(st.biggest.key)} UNSAFE_className="sp-store__link">
            最大的一组：{st.biggest.name} · {fmt(st.biggest.bytes)}
          </R.Link>
        ) : null}
        {st.trashBytes ? (
          <R.Link isQuiet variant="secondary" onPress={onTrash} UNSAFE_className="sp-store__link">回收站占 {fmt(st.trashBytes)}，清空后释放</R.Link>
        ) : null}
        <R.ActionButton size="S" isQuiet onPress={onSortSize} UNSAFE_className="sp-store__btn"><R.Icons.Sort /><R.Text>按大小排列</R.Text></R.ActionButton>
      </div>
    );
  }

  /** 索引文件夹扫描停在上限时的一行提示（原来是占半屏的大横幅）：哪个文件夹、上限多少、去哪儿调整。 */
  function SpaceFolderNotice({folders, onOpen}) {
    const R = window.RSP;
    const cut = (folders || []).filter((f) => f.issue && f.issue.kind === 'truncated');
    if (!cut.length) return null;
    const names = cut.map((f) => `「${f.name}」`).join('、');
    return (
      <div className="space__notice" role="status">
        <R.Icons.AlertTriangle />
        <span className="space__notice-t">{`${names}里超过 ${cut[0].issue.max} 个文件，只列出了一部分。`}</span>
        <R.ActionButton size="S" isQuiet onPress={onOpen}>在设置中查看</R.ActionButton>
      </div>
    );
  }

  Object.assign(window, {SpaceSelectBar, SpaceActionBar, SpaceCleanup, SpaceAssign, SpacePurge, SpaceStorage, SpaceFolderNotice});
})();
