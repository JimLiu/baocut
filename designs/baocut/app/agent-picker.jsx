/* Provider · 模型两级菜单 —— 公共组件（第 185 轮立、第 186 轮抽出）。
   三处共用同一份行与同一套翻页：首页复合框与会话 composer 的那枚 chip（`ProviderModelPicker`），
   以及 AI 工具页「用」下拉的 Agent 组（tool-setup.jsx `RunnerPick`）。谁都不再各画一份。

   第一级只列每家编码 Agent（Claude Code / Codex CLI），一屏不再把两家的模型全摊开；
   能用的那家点了就地翻到第二级——「Agent 默认模型」打头 + 它的模型表；
   没装 / 停用的那家在第一级就说清，点了去 Settings › Agent，不进第二级。
   行文案全部由 model-agent.js 的 providerRows / modelRows 算出（App 端对应
   `app/agent/model_menu.rs`），这里只负责画与翻页。 */
(function () {
  const {useState, useEffect} = React;
  const D = window.BC_DATA;
  const AG = window.BC_AGENT;

  /** 两级弹层的开合与层级：level = null 第一级；harness id = 第二级。开合一次都回到第一级。 */
  function usePickerLevels() {
    const [pop, setPop] = useState(false);
    const [level, setLevel] = useState(null);
    return {
      pop, level, setLevel,
      toggle: () => { setLevel(null); setPop((v) => !v); },
      close: () => { setPop(false); setLevel(null); },
    };
  }

  /* 输入区按自己的宽度收窄（product-design §3.2.3）：内容宽度不到 520px 时访问模式只剩图标、Agent 只剩图标、
     模型只留级别名。量的是输入区的内容盒（不含左右留白），留白不随这个状态变，临界宽度不会来回切。
     与 packages/ui composer.tsx 的 `compact`（`useNarrow`，同一个 520）一致。 */
  const COMPOSER_NARROW = 520;
  function useComposerNarrow(ref, width = COMPOSER_NARROW) {
    const [narrow, setNarrow] = useState(false);
    useEffect(() => {
      const el = ref.current;
      if (!el || typeof ResizeObserver === 'undefined') return undefined;
      const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < width));
      ro.observe(el);
      return () => ro.disconnect();
    }, [width]);
    return narrow;
  }

  /** 第一级：组头 + 每家一行。`list` 是要列的 harness（含停用 / 没装的，那两种行点了 onSettings）。
      `noHead`：宿主自己画了段头（工具页「用」下拉的两段开关）时不再重复一行组头。 */
  function ProviderLevel({list, sel, head, noHead, onEnter, onSettings, children}) {
    const rows = AG.providerRows(list, sel);
    return (
      <>
        <Menu>
          {noHead ? null : <MenuHead>{head || '编码 Agent'}</MenuHead>}
          {rows.map((r) => (
            <MenuItem key={r.id} icon={<window.AgentIcon h={list.find((x) => x.id === r.id) || r} />} label={r.name} sub={r.sub} on={r.on}
              suffix={r.state === 'ready' ? <NavChevron /> : <Ic n={r.state === 'missing' ? 'download' : r.state === 'attention' ? 'alert' : 'settings'} className="ic--14" />}
              onClick={() => (r.state === 'ready' ? onEnter(r.id) : onSettings())} />
          ))}
          {children}
        </Menu>
      </>
    );
  }

  /** 第二级：返回行 + 「模型」组。`onPick(modelId|null)`；children 接在模型表后面（composer 接推理强度）。
      CLI 配置里的默认模型这一版不认得时（2026-09-29，`defaultModelGate`），「Agent 默认模型」行的副文案直说要升级 CLI。 */
  function ModelLevel({h, sel, onBack, onPick, children}) {
    return (
      <>
        <Menu>
          {/* 导入的会话固定是来源那一家（产品设计 §3.1「导入外部会话」）：没有返回行，只换模型，组名写明 */}
          {onBack ? <MenuItem icon="chevleft" label={h.name} sub={String(h.account || '本机').split(' · ')[0]} onClick={onBack} /> : null}
          {onBack ? <MenuRule /> : null}
          <MenuHead>{onBack ? '模型' : `模型 · 导入的会话固定用 ${h.name}`}</MenuHead>
          {AG.modelRows(h, sel, window.BC_AGENT_SETUP.defaultModelGate(h)).map((m) => (
            <MenuItem key={m.id || '__dflt'} label={m.name} sub={m.sub} on={m.on} onClick={() => onPick(m.id)} />
          ))}
          {children}
        </Menu>
      </>
    );
  }

  /* composer 与首页复合框的那枚 chip（`sel` = {harness, model, effort}）：两级之上再挂推理强度——
     推理强度是「这个模型怎么想」，跟模型住同一级，底栏因此少一枚下拉。
     chip 前面是 Agent 的图标；`compact`（输入区窄，`useComposerNarrow`）时 Agent 名字不写、模型只留级别名（`harnessShort`），
     完整的「Agent · 模型」留在无障碍标签里。
     其余几项给 bot 的输入框用（page-bot-model.jsx），普通会话不传：`follow`（{on, onPick, h, label, sub, tag}）在第一级最上面多一行「跟随…」，
     `on` 时各家与模型都不打勾，`tag` 时 chip 上写「默认（…）」，`sel` 给解析出来的那个；`note` 是最上面的一句说明，`warning` 是用不了的原因（chip 换成告警图标，窄时写 Agent 名）；
     `more`（{icon, label, sub, onPick}）是「设置 › Agent」前面的一行；`withEffort` 时 chip 上带强度；`popDir`：输入框在页面上方时向下弹。
     `onChange` 的第二个参数是正在看哪一家的模型。 */
  function ProviderModelPicker({sel, onChange, compact, follow, note, warning, more, withEffort, popDir = 'up'}) {
    const app = useApp();
    const lv = usePickerLevels();
    const h = app.harnessList.find((x) => x.id === sel.harness) || app.harness;
    const locked = !!(sel.importedFrom && h && h.id === sel.harness);
    const cur = locked ? h : lv.level ? app.harnessList.find((x) => x.id === lv.level) : null;
    const goSettings = () => { lv.close(); app.go({r: 'settings', sec: 'agent'}); };
    const eff = D.agent.efforts;
    const curEff = eff.find((e) => e.k === (sel.effort || 'mid')) || eff[1];
    const following = !!(follow && follow.on);
    const marked = following ? {} : sel;
    const label = AG.harnessLabel(h, sel.model, sel.activeModel);
    const shown = !compact ? label : warning && h ? h.name : AG.harnessShort(h, sel.model, sel.activeModel);
    const said = (x) => {
      const full = withEffort && h ? `${x} · ${curEff.label}` : x;
      return following && follow.tag ? `默认（${full}）` : full;
    };
    const icon = warning ? <window.RSP.Icons.AlertTriangle /> : h ? <window.AgentIcon h={h} UNSAFE_className="ic--16" /> : null;
    return (
      <Picker size="s" icon={icon} label={warning ? `${said(label)}，${warning}` : said(label)} value={said(shown)}
        open={lv.pop} popWidth={320} popDir={popDir} popAlign="right"
        onClick={lv.toggle} onClose={lv.close}>
        {!cur ? (
          <>
            {note || warning ? <div className="bc-pick-note">
              {note ? <p>{note}</p> : null}
              {warning ? <p className="is-warning">{`${warning}，现在用不了；不会自动换成别的`}</p> : null}
            </div> : null}
            {follow ? <Menu>
              <MenuItem icon={follow.h ? <window.AgentIcon h={follow.h} /> : 'settings'} label={follow.label} sub={follow.sub} on={following} onClick={() => { follow.onPick(); lv.close(); }} />
              <MenuRule />
            </Menu> : null}
            <ProviderLevel list={app.harnessList} sel={marked} onEnter={lv.setLevel} onSettings={goSettings}>
              <MenuRule />
              {more ? <MenuItem icon={more.icon} label={more.label} sub={more.sub} onClick={() => { lv.close(); more.onPick(); }} /> : null}
              <MenuItem icon="settings" label="设置 › Agent…" sub="编码 Agent · 订阅 · 允许策略" onClick={goSettings} />
            </ProviderLevel>
          </>
        ) : (
          <ModelLevel h={cur} sel={marked} onBack={locked ? null : () => lv.setLevel(null)}
            onPick={(id) => { onChange({harness: cur.id, model: id}); lv.close(); }}>
            <MenuRule />
            <Menu>
              <MenuHead>推理强度 · {curEff.label}</MenuHead>
              {eff.map((e) => (
                <MenuItem key={e.k} label={e.label} sub={e.sub} on={!following && e.k === curEff.k}
                  onClick={() => { onChange({effort: e.k}, cur.id); lv.close(); }} />
              ))}
            </Menu>
          </ModelLevel>
        )}
      </Picker>
    );
  }

  Object.assign(window, {ProviderModelPicker, useComposerNarrow, AgentProviderLevel: ProviderLevel, AgentModelLevel: ModelLevel, useAgentPickerLevels: usePickerLevels});
})();
