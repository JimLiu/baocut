/* 提词窗的工具条与编辑稿子（docs/design/teleprompter §2、§3，issue 172）。只在 App 入口加载；状态与动作在 recording-prompter-store.jsx，
   窗在 recording-prompter.jsx。
     · 工具条浮在稿子上面、不占地方，悬停或获得焦点时出现：暂停 / 继续、滚动方式（带语言）、速度、外观（字号与不透明度）、镜像、编辑稿子、
       铺满这块屏幕、关闭。窗窄于 420 时速度收进「外观」。
     · 编辑：一整块可以打字的地方，下面是带入、清空、字数与「完成」。 */
(function () {
  const {useEffect, useRef} = React;
  const R = window.RSP;
  const P = window.BC_REC_PROMPTER;
  const T = window.BC_REC_PROMPT;
  const D = window.BC_DATA;
  const LANG = window.BC_ASR_LANG;

  const Tip = ({label, children}) => <R.TooltipTrigger placement="top">{children}<R.Tooltip>{label}</R.Tooltip></R.TooltipTrigger>;

  /** 滚动方式：三档，加上跟随语音用的语言（缺省自动判断）。 */
  function ModeMenu({onOpen}) {
    const {saved} = T.usePrompter();
    const cur = P.MODES.find((m) => m.k === saved.mode);
    const codes = ['auto'].concat(T.languages().filter((c) => c !== 'auto'));
    const name = (c) => (c === 'auto' ? '自动判断' : LANG.label(c));
    return <R.MenuTrigger placement="top" onOpenChange={onOpen}>
      <R.ActionButton isQuiet size="S" aria-label={`滚动方式：${cur.label}`} UNSAFE_className="rtp-mode">
        <R.Text><span className="rtp-mode__in">{cur.label}<R.Icons.ChevronDown /></span></R.Text>
      </R.ActionButton>
      <R.Menu aria-label="滚动方式" onAction={(k) => { if (P.MODES.some((m) => m.k === k)) T.set({mode: String(k)}); }}>
        <R.MenuSection aria-label="滚动方式" selectionMode="single" disallowEmptySelection selectedKeys={[saved.mode]}>
          {P.MODES.map((m) => <R.MenuItem key={m.k} id={m.k} textValue={m.label}>
            <R.Text slot="label">{m.label}</R.Text><R.Text slot="description">{m.desc}</R.Text>
          </R.MenuItem>)}
        </R.MenuSection>
        <R.MenuSection aria-label="语言">
          <R.SubmenuTrigger>
            <R.MenuItem id="lang" textValue="稿子的语言">
              <R.Text slot="label">稿子的语言</R.Text><R.Text slot="description">{name(saved.lang)}</R.Text>
            </R.MenuItem>
            <R.Menu aria-label="稿子的语言" selectionMode="single" disallowEmptySelection selectedKeys={[saved.lang]}
              onSelectionChange={(keys) => T.set({lang: String([...keys][0])})}>
              {codes.map((c) => <R.MenuItem key={c} id={c} textValue={name(c)}>{name(c)}</R.MenuItem>)}
            </R.Menu>
          </R.SubmenuTrigger>
        </R.MenuSection>
      </R.Menu>
    </R.MenuTrigger>;
  }

  /** 外观：字号、背景不透明度；窗太窄时速度也在这里。 */
  function LookPopover({onOpen, withSpeed}) {
    const {saved, doc} = T.usePrompter();
    return <R.DialogTrigger onOpenChange={onOpen}>
      <Tip label="外观"><R.ActionButton isQuiet size="S" aria-label="外观"><R.Icons.TextSize /></R.ActionButton></Tip>
      <R.Popover placement="top" hideArrow padding="none" aria-label="提词窗的外观" UNSAFE_className="rtp-look">
        <R.Slider size="S" label="字号" minValue={P.SIZE.min} maxValue={P.SIZE.max} step={P.SIZE.step} value={saved.size}
          onChange={(v) => T.set({size: v})} />
        <R.Slider size="S" label="背景不透明度" minValue={P.ALPHA.min} maxValue={P.ALPHA.max} step={P.ALPHA.step} value={saved.alpha}
          onChange={(v) => T.set({alpha: v})} />
        {withSpeed ? <R.Slider size="S" label={`速度（${P.unitName(doc)}/分）`} minValue={P.SPEED.min} maxValue={P.SPEED.max} step={P.SPEED.step}
          value={T.speed()} onChange={(v) => T.set({speed: v})} /> : null}
      </R.Popover>
    </R.DialogTrigger>;
  }

  function RecPrompterTools({width, full, onBusy}) {
    const {saved, doc, run} = T.usePrompter();
    const eff = T.effective();
    const timed = eff.mode !== 'follow';
    const inBar = P.speedInBar(width);
    return <div className="rtp-tools" role="toolbar" aria-label="提词器">
      <Tip label={run.playing ? '暂停滚动（空格）' : '继续滚动（空格）'}><R.ActionButton isQuiet size="S" aria-label={run.playing ? '暂停滚动' : '继续滚动'}
        onPress={() => T.act('toggle')}>{run.playing ? <R.Icons.Pause /> : <R.Icons.Play />}</R.ActionButton></Tip>
      <ModeMenu onOpen={onBusy} />
      {timed && inBar ? <span className="rtp-speed" role="group" aria-label="速度">
        <Tip label="慢一点（←）"><R.ActionButton isQuiet size="S" aria-label="慢一点" isDisabled={T.speed() <= P.SPEED.min}
          onPress={() => T.act('slower')}><Ic n="minus" className="ic--16" /></R.ActionButton></Tip>
        <span className="rtp-speed__v" role="status">{T.speed()} {P.unitName(doc)}/分</span>
        <Tip label="快一点（→）"><R.ActionButton isQuiet size="S" aria-label="快一点" isDisabled={T.speed() >= P.SPEED.max}
          onPress={() => T.act('faster')}><R.Icons.Add /></R.ActionButton></Tip>
      </span> : null}
      <span className="rtp-tools__gap" />
      <LookPopover onOpen={onBusy} withSpeed={timed && !inBar} />
      <Tip label="镜像：稿子左右翻转，给分光镜用"><R.ToggleButton isQuiet size="S" aria-label="镜像" isSelected={saved.mirror}
        onChange={(v) => T.set({mirror: v})}><Ic n="fliph" className="ic--16" /></R.ToggleButton></Tip>
      <Tip label="编辑稿子"><R.ActionButton isQuiet size="S" aria-label="编辑稿子" onPress={T.edit}><R.Icons.Edit /></R.ActionButton></Tip>
      <Tip label={full ? '恢复原来的大小' : '铺满这块屏幕'}><R.ActionButton isQuiet size="S" aria-label={full ? '恢复原来的大小' : '铺满这块屏幕'}
        onPress={() => T.setFull(!full)}>{full ? <R.Icons.FullScreenExit /> : <R.Icons.FullScreen />}</R.ActionButton></Tip>
      <Tip label="收起提词器"><R.ActionButton isQuiet size="S" aria-label="收起提词器" onPress={() => T.setOpen(false)}><R.Icons.Close /></R.ActionButton></Tip>
    </div>;
  }

  /** 编辑稿子。带入的是拷贝：在这里改字不动原来的文稿与文件。 */
  function RecPrompterEditor({into, focus, onBusy}) {
    const app = useApp();
    const {saved, doc, run} = T.usePrompter();
    const area = useRef(null);
    /* 光标放在正念到的那一句：长稿子念到一半改字时不用从头找 */
    useEffect(() => {
      const el = area.current;
      if (!focus || !el) return;
      const at = P.caretAt(saved.text, doc, run.pos);
      el.setSelectionRange(at, at);
      el.focus();
    }, []);
    const size = P.sizeLine(doc, T.speed());
    const bring = (k) => {
      if (k === 'video') T.replaceText(app, P.fromCues(D.cues), '已带入当前视频的文稿。这是一份拷贝，改它不会动原来的文稿。');
      else T.replaceText(app, P.stripMarkdown(P.DEMO_FILE.text), `已带入「${P.DEMO_FILE.name}」（原型当作你在系统对话框里选了它）。`);
    };
    return <div className="rtp-edit">
      <textarea ref={area} className="rtp-edit__text bc-scroll" dir="auto" aria-label="稿子" value={saved.text} spellCheck={false}
        placeholder="把要念的稿子粘贴到这里，空一行另起一段。" onChange={(e) => T.setText(e.target.value)} />
      <div className="rtp-edit__bar">
        <R.MenuTrigger placement="top" onOpenChange={onBusy}>
          <R.ActionButton size="S" aria-label="带入稿子"><R.Text><span className="rtp-mode__in">带入<R.Icons.ChevronDown /></span></R.Text></R.ActionButton>
          <R.Menu aria-label="带入稿子" onAction={(k) => bring(String(k))}>
            {into ? <R.MenuItem key="video" id="video" textValue="当前视频的文稿"><R.Icons.Transcript /><R.Text slot="label">当前视频的文稿</R.Text></R.MenuItem> : null}
            <R.MenuItem key="file" id="file" textValue="文本文件"><R.Icons.FileText /><R.Text slot="label">文本文件…</R.Text><R.Text slot="description">.md 或 .txt</R.Text></R.MenuItem>
          </R.Menu>
        </R.MenuTrigger>
        <Tip label="清空稿子"><R.ActionButton isQuiet size="S" aria-label="清空稿子" isDisabled={!saved.text}
          onPress={() => T.replaceText(app, '', '已清空稿子。')}><R.Icons.Delete /></R.ActionButton></Tip>
        <span className={cx('rtp-edit__size', size.over && 'is-over')} role="status">{size.text}</span>
        <R.Button size="S" variant="accent" isDisabled={!doc.total || size.over} onPress={T.doneEdit}>完成</R.Button>
        <Tip label="收起提词器"><R.ActionButton isQuiet size="S" aria-label="收起提词器" onPress={() => T.setOpen(false)}><R.Icons.Close /></R.ActionButton></Tip>
      </div>
    </div>;
  }

  Object.assign(window, {RecPrompterTools, RecPrompterEditor});
})();
