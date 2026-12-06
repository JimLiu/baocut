/* Issue 151: proposal only; fixture inference, real in-memory SRT review/download. */
(function () {
  const {useState} = React;
  const R = window.RSP;
  const M = window.BC_SUBTITLE_WORKBENCH;
  const C = window.BC_SUBTITLE_WORKBENCH_COPY;
  const D = window.BC_DATA.subtitleWorkflowDemo;
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], {type: 'text/plain;charset=utf-8'}));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = name; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function Batch({close}) {
    const [rows, setRows] = useState([]);
    const [model, setModel] = useState('local');
    const [grant, setGrant] = useState(false);
    const [asking, setAsking] = useState(false);
    const active = rows.some(x => x.state === 'running');
    const queued = rows.some(x => x.state === 'queued');
    const add = inputs => {setRows(x => M.enqueue(x, inputs)); setGrant(false); setAsking(false);};
    const run = () => model === 'cloud' && !grant ? setAsking(true) : setRows(M.start);
    return <>
      <p className="swb__note">{C.demo}</p><p>{C.inputHint}</p>
      <div className="swb__actions">
        <R.Button variant="secondary" isDisabled={active} onPress={() => add(D.files.slice(0, 2))}>{C.addFiles}</R.Button>
        <R.Button variant="secondary" isDisabled={active} onPress={() => add(D.files)}>{C.addFolder}</R.Button>
      </div>
      <R.Picker label={C.model} selectedKey={model} isDisabled={active} onSelectionChange={key => {setModel(String(key));setGrant(false);setAsking(false);}}>
        <R.PickerItem id="local">{C.local}</R.PickerItem><R.PickerItem id="cloud">{C.cloud}</R.PickerItem>
      </R.Picker>
      {asking && <div className="swb__notice"><p>{C.grant}</p><div className="swb__actions">
        <R.Button variant="accent" onPress={() => {setGrant(true);setAsking(false);setRows(M.start);}}>{C.approve}</R.Button>
        <R.Button variant="secondary" onPress={() => setAsking(false)}>{C.cancel}</R.Button></div></div>}
      <div aria-live="polite" className="swb__status">{C.done}: {rows.filter(x => x.state === 'done').length} / {rows.length}</div>
      <ol className="swb__list">{rows.map(row => <li className="swb__file" key={row.path}>
        <div><b>{row.path}</b><div>{C[row.state]}</div>{row.state === 'failed' && <p className="swb__error">{C.error}</p>}</div>
        <div className="swb__outputs"><span>{row.output}.txt · {row.output}.srt</span>
          {row.state === 'done' && <div className="swb__actions">
            <R.Button variant="secondary" onPress={() => download(row.output + '.srt', D.subtitle)}>SRT</R.Button>
            <R.Button variant="secondary" onPress={() => download(row.output + '.txt', M.parse(D.subtitle).map(c => c.text).join('\n'))}>TXT</R.Button>
          </div>}
        </div>
      </li>)}</ol>
      <div className="swb__actions">
        <R.Button variant="accent" isDisabled={active || !queued} onPress={run}>{C.start}</R.Button>
        <R.Button variant="secondary" isDisabled={!active} onPress={() => setRows(M.advance)}>{C.advance}</R.Button>
        <R.Button variant="secondary" isDisabled={!active} onPress={() => setRows(M.stop)}>{C.stop}</R.Button>
        <R.Button variant="secondary" isDisabled={active || !rows.some(x => ['failed', 'stopped'].includes(x.state))} onPress={() => setRows(M.retry)}>{C.retry}</R.Button>
      </div>
      <div className="swb__actions"><R.Button variant="secondary" onPress={close}>{C.close}</R.Button></div>
    </>;
  }
  function Proofread({close}) {
    const [source, setSource] = useState('');
    const [cues, setCues] = useState([]);
    const [loadedSource, setLoadedSource] = useState('');
    const [suggestions, setSuggestions] = useState({});
    const [error, setError] = useState(false);
    const [asking, setAsking] = useState(false);
    const [example, setExample] = useState(false);
    const load = (text, isExample = false) => {
      try {setCues(M.parse(text));setSource(text);setLoadedSource(text);setSuggestions({});setAsking(false);setExample(isExample);setError(false);}
      catch {setError(true);}
    };
    let exportable = false;
    try {exportable = source === loadedSource && cues.length > 0 && !!M.serialize(cues);} catch { /* Keep invalid edits visible; never export broken cues. */ }
    const drop = id => setSuggestions(all => {const next = {...all};delete next[id];return next;});
    return <>
      <p className="swb__note">{C.demo}</p><p>{C.review}</p>
      <R.TextArea label={C.sourceText} value={source} onChange={text => {setSource(text);setError(false);}} />
      <div className="swb__actions">
        <R.Button variant="secondary" onPress={() => load(D.subtitle, true)}>{C.load}</R.Button>
        <R.Button variant="secondary" onPress={() => load(source)}>{C.apply}</R.Button>
        <R.Button variant="accent" isDisabled={source !== loadedSource || !cues.length || !example} onPress={() => setAsking(true)}>{C.suggest}</R.Button>
      </div>
      {asking && <div className="swb__notice"><p>{C.consent}</p><div className="swb__actions">
        <R.Button variant="accent" onPress={() => {setSuggestions({...D.suggestions});setAsking(false);}}>{C.approve}</R.Button>
        <R.Button variant="secondary" onPress={() => setAsking(false)}>{C.cancel}</R.Button></div></div>}
      {error && <p role="alert" className="swb__error">{C.invalid}</p>}
      <div className="swb__cues">{cues.map(cue => <section className="swb__cue" key={cue.id}>
        <b>{cue.id} · {cue.time}</b><div className="swb__compare">
          <div><b>{C.original}</b><pre>{cue.original}</pre></div>
          <R.TextArea label={C.revised} value={cue.text} onChange={text => setCues(all => M.review(all, cue.id, text))} />
        </div>
        {suggestions[cue.id] && <div className="swb__notice"><pre>{suggestions[cue.id]}</pre><div className="swb__actions">
          <R.Button variant="secondary" onPress={() => {setCues(all => M.review(all, cue.id, suggestions[cue.id]));drop(cue.id);}}>{C.accept}</R.Button>
          <R.Button variant="secondary" onPress={() => drop(cue.id)}>{C.reject}</R.Button></div></div>}
        <R.Button variant="secondary" isDisabled={cue.text === cue.original} onPress={() => setCues(all => M.review(all, cue.id, cue.original))}>{C.reset}</R.Button>
      </section>)}</div>
      <div className="swb__actions"><R.Button variant="secondary" onPress={close}>{C.close}</R.Button>
        <R.Button variant="accent" isDisabled={!exportable} onPress={() => download('subtitles-reviewed.srt', M.serialize(cues))}>{C.download}</R.Button></div>
    </>;
  }
  function SubtitleWorkflowLauncher() {
    const [kind, setKind] = useState(null);
    return <><div className="swb__actions">
      <R.Button variant="secondary" onPress={() => setKind('batch')}>{C.batch}</R.Button>
      <R.Button variant="secondary" onPress={() => setKind('proofread')}>{C.proofread}</R.Button>
    </div><R.DialogContainer onDismiss={() => setKind(null)}>{kind && <R.Dialog size="L">
      {({close}) => <><R.Heading slot="title">{C[kind]}</R.Heading><R.Content><div className="swb">
        {kind === 'batch' ? <Batch close={close} /> : <Proofread close={close} />}
      </div></R.Content></>}
    </R.Dialog>}</R.DialogContainer></>;
  }
  Object.assign(window, {SubtitleWorkflowLauncher});
})();
