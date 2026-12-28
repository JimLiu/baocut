/* 能力页（product-design §7.6）：每种能力一页，本机模型与 API 提供方的模型在同一页，不分本地 / 云端两个 Tab。从上到下：
   ① 默认模型——一个选择器，放在页顶，本机、API 提供方与智能体的模型都在里面，按这种能力的自动顺序分组（图像生成：能画的
      Codex › 本机 › API 提供方；2026-10-12 用户裁决，之后新增的同时有本机与云端模型的能力照此办理；文本生成没有自动顺序，
      能用的在前：已连接的 API 提供方 › 能用的智能体（Codex、Claude Code 写文字）› 没连接的），不可用的项置灰并写明原因；
      工具页、编辑器、命令行与 Agent 不指定模型时都用它。第一项清掉默认：转录与图像生成是「自动」（写明此刻用谁），合成是「未设置」；
   ② 这种能力的参数（并发；文本生成另有推理强度）；
   ③ 本机模型（settings-local.jsx 的目录、安装、检查与试用，默认行交给 ①）；
   ④ API 提供方：目录里有这种能力的全部提供方（BC_VENDORS.capCatalog，含没添加的与自建端点），一家一组，带图标；
      图像生成与文本生成在末尾多一张 Codex 卡：开关是设置 › Agent 的「用 Codex 画图和写文字」，两页共用；
      文本生成再多一张 Claude Code 卡：开关是设置 › Agent 的「用 Claude Code 写文字」；
      顶部始终有搜索框；组可折叠，默认已连接的展开、其余收起，有查询词时命中的展开。已连接的组每行可以测试、显示默认标记；
      没连上的组表头给「配置」（与添加 sheet 的选卡同一路径：没添加先添加，再进详情并展开「添加账号」），展开后只读列模型。
      「管理 API 提供方」去 API 提供方页。默认模型选择器 ① 仍只列已添加的提供方。
      列表末尾一行「没有你用的提供方？添加 OpenAI 兼容端点」：去 API 提供方页、打开添加 sheet 并聚焦自建端点的名称（from=custom）。
   人声分离与视觉分析只有本机模型，只有 ③（默认行照旧由本机模型一节自己给）。目录里标 P1 的能力不出现在这一页。
   拿不到这台 Mac 的 GPU 时（GitHub issue 148 后续，2026-12-04 原型）：① 里 MLX / Core ML 的本机模型置灰写「这台 Mac 的 GPU 用不了」，
   「自动」不会选上它们；存着的默认照样勾着、名字后面写明用不了（BC_LOCALMODELS.withGpu / defaultView）。 */
(function () {
  const {useState} = React;
  const V = () => window.BC_VENDORS;
  const LM = () => window.BC_LOCALMODELS;
  const IM = () => window.BC_CLOUD_IMAGE;
  const D = window.BC_DATA;
  const NV = () => window.BC_SETTINGS_NAV;
  const PARAMS = {
    transcribe: {max: 8, desc: '同时发给 API 提供方的转录请求上限（1–8）。遇到限速就调低。'},
    tts: {max: 8, desc: '逐句配音、旁白时同时发出的合成请求上限（1–8）。遇到限速就调低。'},
    text: {max: 16, desc: '润色、翻译时同时发出的请求上限（1–16）。遇到限速就调低。'},
    image: {max: 4, desc: '批量生图时同一家同时发出的请求上限（1–4）。遇到限速就调低。'},
  };
  const AUTO_LABEL = {transcribe: '自动选择', text: '自动选择', image: '自动'};
  /* 这一页的智能体：图像生成只有 Codex（Claude Code 没有图像生成工具），文本生成是 Codex 与 Claude Code。Codex 的开关两页共用。 */
  const AGENT_ITEMS = {
    image: [{id: 'codex', label: 'Codex 画图', desc: '用你的 Codex 订阅 · 一次一张 · 慢 5–10 倍', card: '智能体 · 用你的 Codex 订阅，不用密钥 · 一次一张 · 忽略尺寸 · 慢 5–10 倍', shared: true}],
    text: [
      {id: 'codex', label: 'Codex 写文字', desc: '用你的 Codex 订阅 · 一次一个请求 · 比 API 慢', caution: '用 API key 登录 · 费用不在订阅里', card: '智能体 · 用你的 Codex 订阅，不用密钥 · 一次一个请求 · 用的时候选模型与推理强度 · 比 API 慢', shared: true},
      {id: 'claude', label: 'Claude Code 写文字', desc: '用你的 Claude 订阅 · 一次一个请求 · 比 API 慢', caution: '用 API key 登录 · 费用不在订阅里', card: '智能体 · 用你的 Claude 订阅，不用密钥 · 一次一个请求 · 用的时候选模型与推理强度 · 比 API 慢'},
    ],
  };
  /* 这一页每家智能体的状态（图像生成与文本生成才有）：`modelId` 是默认模型菜单里的 key，`on` / `setOn` 是设置 › Agent 的那个开关 */
  function agentsOf(app, cap) {
    return (AGENT_ITEMS[cap] || []).map((item) => {
      const h = (app.harnessList || []).find((x) => x.id === item.id) || null;
      const claude = item.id === 'claude';
      const ready = claude ? IM().claudeReady : IM().codexReady;
      const on = claude ? !!app.claudeTextGen : !!app.codexImageGen;
      return {...item, textCaution: item.caution || null, ...ready(h, on), h, on, canEnable: ready(h, true).ready, setOn: claude ? app.setClaudeTextGen : app.setCodexImageGen,
        switchLabel: claude ? '用 Claude Code 写文字' : '用 Codex 画图和写文字',
        modelId: cap === 'image' ? IM().CODEX_ID : window.BC_LLM_TOOLS.agentTextId('agent:' + item.id)};
    });
  }

  /* 当前默认：API 提供方的优先（四种能力各一个存法），否则本机 */
  function readDefault(app, cap, cat) {
    const cloud = cap === 'text' ? (app.cloudLlmDefault ? (app.cloudLlmDefault.indexOf('agent:') === 0 ? app.cloudLlmDefault : 'cloud:' + app.cloudLlmDefault) : '')
      : cap === 'transcribe' ? app.cloudAsrDefault : cap === 'tts' ? app.cloudTtsDefault : app.cloudImageDefault;
    if (cloud) return cloud;
    const local = cat ? (app.prefs.localModelDefaults || {})[cat] : null;
    return local ? 'local:' + local : '';
  }
  /* 写默认：一种能力只有一个默认，选了本机就清掉 API 提供方的，反过来也一样 */
  function writeDefault(app, cap, cat, v) {
    const cloud = v.indexOf('cloud:') === 0 || v.indexOf('agent:') === 0 ? v : '';
    const local = v.indexOf('local:') === 0 ? v.slice(6) : null;
    if (cap === 'text') app.setCloudLlmDefault(cloud.indexOf('cloud:') === 0 ? cloud.slice(6) : cloud);
    if (cap === 'transcribe') app.setCloudAsrDefault(cloud);
    if (cap === 'tts') app.setCloudTtsDefault(cloud);
    if (cap === 'image') app.setCloudImageDefault(cloud);
    if (cat) app.setPref('localModelDefaults', {...(app.prefs.localModelDefaults || {}), [cat]: local});
  }

  function DefaultPicker({cap, cat}) {
    const app = useApp();
    const [open, setOpen] = useState(false);
    const now = Date.now();
    const cur = readDefault(app, cap, cat);
    /* 本机：装好的可选；没装的置灰写「未安装」；这台 Mac 拿不到 GPU 时，要 GPU 的置灰写原因 */
    const noGpu = LM().noGpuOf(app.prefs);
    const models = LM().withGpu(D.setModels, noGpu), comps = D.setComponents;
    const on = (() => { let t = LM().initial(models, comps); models.forEach((m) => { if (app.modelInstalled(m.id) && !t[m.id]) t = LM().applyInstall(t, m); }); return t; })();
    const local = cat ? models.filter((m) => LM().catOf(m) === cat && !m.pack && (m.supported !== false || LM().gpuBlocked(m))) : [];
    const ready = (m) => !LM().gpuBlocked(m) && app.modelInstalled(m.id) && LM().ready(m, comps, on);
    const gpuNote = cat ? LM().noGpuNotice(models, cat) : null;
    // 有「自动选择」的类此刻一只能跑的本机模型都没有（图像生成的「自动」另算，见 autoUses）
    const autoNone = !!gpuNote && cap !== 'image' && !local.some(ready);
    const groups = V().choices(cap, app.providerSettings, app.providerAccounts, now);
    const agents = agentsOf(app, cap);
    /* 图像生成的「自动」此刻落到谁：与工具页开页同一个顺序（model-cloud-image.js `preferred`） */
    const engines = window.useImageEngines(app);
    const autoUses = (() => {
      if (cap !== 'image') return null;
      const e = IM().engineOf(engines, IM().preferred(engines, null));
      return e ? (e.family === 'cloud' ? `${e.name} · ${IM().modelIn(engines, IM().preferred(engines, null)).model}` : e.name) : null;
    })();
    const autoText = cap === 'image' ? (autoUses ? `自动 · 现在用 ${autoUses}` : '自动 · 现在还没有能用的') : null;
    const label = (() => {
      if (!cur) return autoText || (autoNone ? LM().NO_GPU.autoNone : null) || AUTO_LABEL[cap] || (cat && LM().hasAuto(cat) ? '自动选择' : '未设置');
      if (cur.indexOf('local:') === 0) {
        const m = local.find((x) => x.id === cur.slice(6));
        return m ? m.name + (LM().gpuBlocked(m) ? LM().NO_GPU.suffix : '') : cur.slice(6);
      }
      if (cur.indexOf('agent:') === 0) {
        const a = agents.find((x) => cur.indexOf(`agent:${x.id}/`) === 0);
        return `${a ? a.label : cur}${a && a.ready ? '' : '（不可用）'}`;
      }
      const [pid, ...rest] = cur.slice(6).split('/');
      const g = groups.find((x) => x.vendor.id === pid);
      return `${g ? g.vendor.name : pid} · ${rest.join('/')}${g && g.ready ? '' : '（不可用）'}`;
    })();
    const pick = (v) => { writeDefault(app, cap, cat, v); setOpen(false); };
    /* 智能体一组：图像生成能画时排在最前（自动顺序的第一位）；文本生成能写时排在已连接的提供方之后、没连接的之前
       （能用的在前，2026-10-28）；不能用时都排最后、置灰写原因。API key 登录时能选，写提醒 */
    const agentGroup = (list) => (list.length ? <><MenuRule /><MenuHead>智能体</MenuHead>
      {list.map((a) => <MenuItem key={a.id} label={a.label} sub={a.ready ? (a.caution ? a.textCaution || a.caution : a.desc) : a.why}
        disabled={!a.ready && cur !== a.modelId} check={cur === a.modelId} onClick={() => pick(a.modelId)} />)}</> : null);
    const readyAgents = agentGroup(agents.filter((a) => a.ready));
    const otherAgents = agentGroup(agents.filter((a) => !a.ready));
    /* 一家 API 提供方一组（`groups` 已按已连接在前排好，model-vendors.js `list`） */
    const vendorGroup = (g) => <React.Fragment key={g.vendor.id}>
      <MenuRule /><MenuHead>{g.vendor.name}</MenuHead>
      {g.ready ? g.models.map((m) => { const v = `cloud:${g.vendor.id}/${m.id}`;
        return <MenuItem key={m.id} label={m.id} sub={[m.desc, g.state.k === 'warn' ? `首选账号 ${g.state.label}` : ''].filter(Boolean).join(' · ') || undefined} check={cur === v} onClick={() => pick(v)} />; })
        : <MenuItem label={g.why} sub="在 API 提供方页添加账号或启用后可选" disabled />}
    </React.Fragment>;
    const autoOk = AUTO_LABEL[cap] || (cat && LM().hasAuto(cat));
    const curBlocked = cur.indexOf('local:') === 0 && local.some((x) => x.id === cur.slice(6) && LM().gpuBlocked(x));
    const desc = cap === 'text' ? '润色、翻译、生成章节时用它。'
      : curBlocked ? '这台 Mac 现在跑不了它；GPU 能用了就照旧用它，要现在用就换一个能用的模型。' : cat ? LM().DEFAULT_DESC[cat] : '';
    return <window.ShellRow label="默认模型" desc={`${desc} 不可用的项置灰并写明原因。`}>
      <Picker size="s" value={label} open={open} popAlign="right" popWidth={320} onClick={() => setOpen(!open)} onClose={() => setOpen(false)}>
        <Menu>
          {autoOk ? <MenuItem label={autoText || AUTO_LABEL[cap] || '自动选择'} sub={cap === 'image' ? '按顺序取第一个能用的：Codex › 本机 › OpenAI › Gemini › 其他' : cap === 'text' ? '按任务挑一个能用的模型' : gpuNote ? LM().NO_GPU.autoSub : '按这台电脑与任务挑'} check={!cur} onClick={() => pick('')} /> : null}
          {cap === 'image' ? readyAgents : null}
          {local.length ? <><MenuRule /><MenuHead>本机</MenuHead></> : null}
          {local.map((m) => <MenuItem key={m.id} label={m.name} disabled={!ready(m)}
            sub={LM().gpuBlocked(m) ? LM().NO_GPU.pick : ready(m) ? '在这台电脑上运行 · 不联网' : '未安装 · 在下面的本机模型里下载'}
            check={cur === 'local:' + m.id} onClick={() => pick('local:' + m.id)} />)}
          {groups.filter((g) => g.ready).map(vendorGroup)}
          {cap !== 'image' ? readyAgents : null}
          {groups.filter((g) => !g.ready).map(vendorGroup)}
          {otherAgents}
          {!groups.length && !local.length && !agents.length ? <><MenuRule /><MenuItem label="还没有能用的模型" sub="先在 API 提供方页添加一家" disabled /></> : null}
        </Menu>
      </Picker>
    </window.ShellRow>;
  }

  function Params({cap}) {
    const p = PARAMS[cap];
    const [n, setN] = useState(2);
    const [effort, setEffort] = useState('自动');
    return <>
      <window.ShellRow label="并发请求数" desc={p.desc}>
        <Stepper value={n} decTip="减少" incTip="增加" disabledDec={n === 1} disabledInc={n === p.max} onDec={() => setN(n - 1)} onInc={() => setN(n + 1)} />
      </window.ShellRow>
      {cap === 'text' ? <window.ShellRow label="推理强度" desc="只对支持推理的模型生效。">
        <Segmented size="s" value={effort} onChange={setEffort} items={['自动', '低', '中', '高'].map((x) => ({k: x, label: x}))} />
      </window.ShellRow> : null}
    </>;
  }

  /* ④ API 提供方：全目录、一家一组，可折叠、可搜索 */
  function ProviderModels({cap}) {
    const app = useApp();
    const [probe, setProbe] = useState(null);
    const [results, setResults] = useState({});
    const [q, setQ] = useState('');
    const [toggled, setToggled] = useState({});   // 用户手动翻过的组；换查询词时清空，回到默认的开合
    const rows = V().capCatalog(cap, app.providerSettings, app.providerAccounts, Date.now(), q);
    const cur = readDefault(app, cap, null);
    const agents = agentsOf(app, cap);
    const goProviders =(add) => app.go(Object.assign({r: 'settings', sec: 'providers'}, add ? {from: 'add'} : {}));
    /* 与添加 sheet 的 pick 同一路径：没添加的先添加，再进详情并直接展开「添加账号」 */
    const configure = (id) => {
      if (!app.providerSettings[id]) app.patchProvider(id, {enabled: true});
      app.go(window.providerDetailRoute(id, true));
    };
    const isOpen = (r) => (r.id in toggled ? toggled[r.id] : q.trim() ? true : r.ready);
    const meta = (r) => {
      const n = `${r.models.length} 个模型`;
      if (r.ready) return [r.state.k === 'warn' ? `首选账号 ${r.state.label}` : V().accountSummary(app.providerAccounts[r.id]), n].join(' · ');
      return [r.state.label, n].join(' · ');
    };
    const model = (r, m) => {
      const k = `${r.id}/${m.id}`;
      if (!r.ready) return <div className="capm__model" key={m.id}><b>{m.id}</b>{m.desc ? <span className="capm__desc">{m.desc}</span> : null}</div>;
      const res = results[k];
      return <div className="capm__model" key={m.id}>
        <b>{m.id}</b>{m.desc ? <span className="capm__desc">{m.desc}</span> : <span className="capm__desc" />}
        {res ? <span className={cx('capm__verdict', res.state === 'error' && 't-negative')}>{window.probeVerdict(res)}</span> : null}
        {m.prev ? <Chip tone="neutral">上一代</Chip> : null}
        {cur === 'cloud:' + k ? <Chip tone="accent">默认</Chip> : null}
        <Btn size="s" variant="quiet" onClick={() => setProbe({providerId: r.id, providerName: r.vendor.name, modelId: m.id, cap})}>测试…</Btn>
      </div>;
    };
    return <section className="setpage__group capm" aria-label="API 提供方">
      <div className="capm__head">
        <span className="capm__title"><h2>API 提供方</h2><span className="t-detail-xs">有这种能力的提供方；添加密钥后它的模型可选。</span></span>
        <window.BCAction className="capm__link" onClick={() => goProviders(false)}>管理 API 提供方<Ic n="chevright" className="ic--14" /></window.BCAction>
      </div>
      <Field icon="search" className="capm__search" aria-label="搜索提供方或模型" placeholder="搜索提供方或模型" value={q}
        onChange={(e) => { setQ(e.target.value); setToggled({}); }} />
      {rows.length ? <div className="setpage__card capm__card">
        {rows.map((r) => { const open = isOpen(r); const body = `capm-${cap}-${r.id.replace(/[^a-z0-9-]/gi, '-')}`;
          return <div className={cx('capm__grp', open && 'is-open')} key={r.id}>
            <div className="capm__row">
              <window.BCAction className="capm__toggle" aria-expanded={open} aria-controls={open ? body : undefined}
                onClick={() => setToggled((t) => ({...t, [r.id]: !open}))}>
                <window.VendorIcon id={r.id} name={r.vendor.name} />
                <span className="capm__nm">{r.vendor.name}</span>
                {r.kind === 'relay' ? <span className="capm__tag">中转</span> : r.kind === 'custom' ? <span className="capm__tag">自建</span> : null}
                <span className={cx('capm__meta', r.ready && r.state.k === 'warn' && 'is-warn')}>{meta(r)}</span>
                <Ic n="chevright" className="ic--14 capm__chev" />
              </window.BCAction>
              {r.ready ? null : <Btn size="s" variant="quiet" onClick={() => configure(r.id)} aria-label={`配置 ${r.vendor.name}`}>配置</Btn>}
            </div>
            {open ? <div className="capm__models" id={body}>
              {r.models.length ? r.models.map((m) => model(r, m)) : <p className="t-detail-xs capm__none">还没有模型。在详情里添加模型 id。</p>}
              {/* 语音合成：能克隆或收 Voice ID 的提供方一行——这家建过、填过的 voice id + 「克隆新音色」「填 Voice ID」（settings-voice-capture.jsx） */}
              {cap === 'tts' && window.ModelVoicesLine && ((c) => c.clone || c.link)(window.BC_CLOUD_TTS.capabilities(window.BC_CLOUD_TTS.providerById(r.id, app.cloudCustom) || r.id))
                ? <window.ModelVoicesLine target={{kind: 'cloud', id: r.id}} from={`「${r.vendor.name}」`} /> : null}
            </div> : null}
          </div>; })}
        <div className="capm__grp">
          <window.BCAction className="capm__custom" onClick={() => app.go({r: 'settings', sec: 'providers', from: 'custom'})}>
            <Ic n="plus" className="ic--16" /><span>没有你用的提供方？<b>添加 OpenAI 兼容端点</b></span>
          </window.BCAction>
        </div>
      </div> : <div className="setpage__card capm__empty">
        <p className="t-detail">没有找到「{q.trim()}」。可以在 API 提供方页把它添加为自建端点。</p>
        <Btn size="s" variant="secondary" icon="plus" onClick={() => goProviders(true)}>添加 API 提供方</Btn>
      </div>}
      {agents.map((a) => <div className="setpage__card capm__agent" key={a.id}>
        <window.ShellRow label={a.label} desc={a.ready ? `${a.card}${a.shared ? ' · 这个开关同时管画图和写文字' : ''}` : `智能体 · ${a.why}`}>
          {a.canEnable ? <Switch on={a.on} ariaLabel={a.switchLabel} onChange={(v) => a.setOn(v)} />
            : <Btn size="s" variant="quiet" onClick={() => app.go({r: 'settings', sec: 'agent'})}>去设置 › Agent</Btn>}
        </window.ShellRow>
      </div>)}
      <window.ModelProbeDialog probe={probe} onClose={() => setProbe(null)} onDone={(r) => setResults((x) => ({...x, [probe.providerId + '/' + probe.modelId]: r}))} />
    </section>;
  }

  /** sec = 左栏的能力项（asr / tts / llm / image / sep / vision） */
  function CapabilitySection({sec}) {
    const n = NV().byKey(sec);
    const cap = n.cap || null, cat = n.local || null;
    return <div className="capage" data-screen-label={`${n.label}设置`}>
      {cap === 'transcribe' && window.LegacySettingsNotice ? <window.LegacySettingsNotice /> : null}
      {cap ? <section className="setpage__group" aria-label="默认与参数">
        <div className="setpage__card"><DefaultPicker cap={cap} cat={cat} /><Params cap={cap} /></div>
      </section> : null}
      {cat ? <section className="setpage__group" aria-label="本机模型">
        {cap ? <h2>本机模型</h2> : null}
        <window.LocalModelsSection tab={cat} hideDefault={!!cap} />
      </section> : null}
      {cap ? <ProviderModels cap={cap} /> : null}
    </div>;
  }

  Object.assign(window, {CapabilitySection});
})();
