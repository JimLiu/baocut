/* 我的声音 · 用已有的 Voice ID 添加（2026-12-28，issue 169）
   已经在服务商那边（阿里云百炼、ElevenLabs、豆包语音……）有了自己的声音的人，把 ID 贴进来就能用，不用再录一遍、也不上传录音。
   · VoiceLink：表单一页到底——哪家、ID、名字与语言（新加的才问）、本人声明。`base` 给了就是往已有音色上填；那家已经填过就是改 ID。
   · voiceLinkItems：音色 ⋯ 菜单里的几项——填 / 改 / 移除。移除与删音色都只清本机，不动对方账户里的音色。
   判断与文案在 model-voice-link.js；这里不发试探请求：ID 对不对，第一次合成时对方会说。 */
(function () {
  const {useState} = React;
  const L = window.BC_VOICE_LINK;
  const V = window.BC_VOICES;
  const C = window.BC_CLOUD_TTS;

  /** 设置页的模式串：`link:<音色 id，新加的留空>:<服务商 id，不预选留空>` */
  const linkMode = (voiceId, pid) => `link:${voiceId || ''}:${pid || ''}`;

  function VoiceLink({base, entry, onDone, onCancel}) {
    const app = useApp();
    const editing = L.linkOf(base, entry);
    const all = L.linkTargets(C.providers(app.cloudCustom), app.cloudSaved, base);
    const targets = editing ? all.filter((t) => t.id === entry) : all;
    const [pid, setPid] = useState(() => (editing ? entry : L.initialTarget(targets, entry)));
    const [id, setId] = useState(editing ? editing.voiceId : '');
    const [name, setName] = useState(() => (base ? base.name : V.defaultVoiceName(app.voices)));
    const [picked, setLang] = useState(base ? base.lang : 'zh');
    const [consent, setConsent] = useState(!!base && base.consent !== 'unspecified');
    const [open, setOpen] = useState(null);   // provider | lang
    const target = targets.find((t) => t.id === pid) || null;
    const langs = target ? C.langOptions(target.id, null, true).filter((l) => l.code !== 'auto') : [];
    /* 换了服务商、它不会念选着的语言：落到它会的第一种 */
    const lang = !langs.length || langs.some((l) => l.code === picked) ? picked : langs[0].code;
    const langName = (langs.find((l) => l.code === lang) || {name: lang}).name;
    const problem = target ? L.linkProblem(id, target.id, app.voices.filter((v) => !base || v.id !== base.id)) : {k: 'empty', line: ''};
    const declared = !!base && base.consent !== 'unspecified';
    const save = () => {
      const links = L.linkAfter(base, target.id, 'set', {voiceId: id, at: '刚刚'});
      onDone(base ? Object.assign({}, base, {links, consent: declared ? base.consent : 'self'})
        : V.makeVoice({name: name.trim(), lang, source: {kind: 'linked'}, consent: 'self', links}), target);
    };
    return (
      <div className="vlib-cap" data-screen-label="我的声音 · 填 Voice ID">
        <div className="vlib-cap__hd">
          <Btn variant="quiet" size="s" icon="back" onClick={onCancel}>我的声音</Btn>
        </div>
        <h2 className="t-title-sm">{base ? `${editing ? '改' : '填'} Voice ID · ${base.name}` : '填已有的 Voice ID'}</h2>
        <p className="vlib-cap__lede">已经在服务商那边复刻或设计好了自己的声音，把它的 Voice ID 填进来就能用来合成，不用再录，也不会上传录音。</p>
        <div className="vlib-save">
          <div className="vlib-cap__row">
            <span className="vlib-cap__lab">服务商</span>
            <Picker size="s" value={target ? target.name : '选一家'} open={open === 'provider'} popWidth={320} disabled={!!editing}
              onClick={() => setOpen((x) => (x === 'provider' ? null : 'provider'))} onClose={() => setOpen(null)}>
              <Menu>
                {targets.map((t) => (
                  <MenuItem key={t.id} icon="remote" label={t.name} sub={t.why || (t.connected ? t.where : `没连密钥 · ${t.where}`)} wrap disabled={t.disabled} on={t.id === pid}
                    onClick={() => { setOpen(null); setPid(t.id); }} />
                ))}
              </Menu>
            </Picker>
            {target && !target.connected ? <span className="t-detail-xs">还没连密钥 · ID 可以先存，合成前再连</span> : null}
          </div>
          <div className="vlib-cap__row">
            <span className="vlib-cap__lab">Voice ID</span>
            <Field size="s" className="vlink__id" value={id} autoFocus aria-label="Voice ID" placeholder={(target && target.sample) || '从服务商那边复制过来'} onChange={(e) => setId(e.target.value)} />
          </div>
          <p className="t-detail-xs vlink__note">
            {target ? `${target.where}${target.models ? `，只有 ${target.models} 能用` : ''}。` : ''}{L.SCOPE_NOTE}
          </p>
          {problem && problem.line ? <Todo inline>{problem.line}</Todo> : null}
          {base ? null : (
            <>
              <div className="vlib-cap__row">
                <span className="vlib-cap__lab">叫什么</span>
                <Field size="s" value={name} aria-label="音色名字" onChange={(e) => setName(e.target.value)} placeholder="我的声音" />
              </div>
              {langs.length ? <div className="vlib-cap__row">
                <span className="vlib-cap__lab">语言</span>
                <Picker size="s" value={langName} open={open === 'lang'} popWidth={200}
                  onClick={() => setOpen((x) => (x === 'lang' ? null : 'lang'))} onClose={() => setOpen(null)}>
                  <Menu>{langs.map((l) => <MenuItem key={l.code} label={l.name} on={l.code === lang} onClick={() => { setOpen(null); setLang(l.code); }} />)}</Menu>
                </Picker>
                <span className="t-detail-xs">这个声音平时说的语言 · 试听用它念</span>
              </div> : null}
            </>
          )}
          {declared ? null : <Checkbox on={consent} onChange={setConsent} label="这是我自己的声音，或已获本人许可" />}
        </div>
        <div className="vlib-save__acts">
          <Btn variant="accent" size="s" disabled={!!problem || !name.trim() || !consent} onClick={save}>{base ? '存好' : '存成音色'}</Btn>
          <Btn variant="secondary" size="s" onClick={onCancel}>取消</Btn>
          <span className="t-detail-xs grow">这里不会改动你在{target ? ` ${target.name} ` : '对方'}账户里的音色；以后移除或删除，也只清掉这台电脑上记的 ID。</span>
        </div>
      </div>
    );
  }

  /** 音色 ⋯ 菜单里的几项。是函数不是组件：菜单按 MenuItem / MenuRule 分组，看不进自定义组件里面。
   *  只有 ID 的音色不能把最后一个 ID 移除——那等于删掉它 */
  function voiceLinkItems(app, {v, onOpen, onPatch, close}) {
    const ids = L.linkedIds(v);
    const nameOf = (k) => (C.providerById(k, app.cloudCustom) || {name: k}).name;
    const last = !L.hasRecording(v) && ids.length === 1;
    const remove = (k) => {
      const before = v.links;
      onPatch({links: L.linkAfter(v, k, 'remove')});
      app.toast(`已移除 ${nameOf(k)} 的 Voice ID · 对方账户里的音色还在`, undefined, {label: '撤销', run: () => onPatch({links: before})});
    };
    const more = L.linkTargets(C.providers(app.cloudCustom), app.cloudSaved, v).some((t) => !t.disabled);
    return (
      <>
        {ids.map((k) => (
          <React.Fragment key={k}>
            <MenuItem icon="link" label="改 Voice ID…" sub={`${nameOf(k)} · ${v.links[k].voiceId}`} wrap onClick={() => { close(); onOpen(k); }} />
            <MenuItem icon="close" label="移除 Voice ID" sub={last ? '这只音色只有这一个 ID · 不要了就删除它' : `${nameOf(k)} · 只清掉这台电脑上记的 ID`} wrap disabled={last}
              onClick={() => { close(); remove(k); }} />
          </React.Fragment>
        ))}
        {more ? <MenuItem icon="link" label={ids.length ? '再填一家的 Voice ID…' : '填已有的 Voice ID…'} sub="这个声音在服务商那边已经有了" wrap onClick={() => { close(); onOpen(null); }} /> : null}
      </>
    );
  }

  Object.assign(window, {VoiceLink, voiceLinkItems, voiceLinkMode: linkMode});
})();
