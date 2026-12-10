/* Prototype proposal: docs/design/yue2-instrumental/README.md §2. */
(function () {
  const R = window.RSP;
  const C = window.BC_MUSIC_INSTRUMENTAL_COPY;
  function MusicInstrumentalSetup({form, setForm, state, dispatch}) {
    const [open, setOpen] = React.useState(false);
    if (form.model !== 'yue2-3b' || form.mode !== 'instrumental') return null;
    const data = window.BC_DATA.yue2Instrumental;
    const status = C[state.phase];
    return <section className="ttsw__sec music-inst__content" aria-label={C.title}>
      <h3 className="t-title-sm">{C.title}</h3>
      <p className="t-detail">{C.demo}</p>
      <p role="status">{status}</p>
      {state.phase === 'ready' && form.planning !== 'full' ? <><p>{C.planning}</p><R.Button onPress={() => setForm({planning: 'full'})}>{C.useFull}</R.Button></> : null}
      {state.phase === 'ready' && form.planning === 'full' ? <p>{C.readyNote}</p> : null}
      <R.Button onPress={() => setOpen(true)}>{C.configure}</R.Button>
      <R.DialogContainer onDismiss={() => setOpen(false)}>
        {open ? <R.Dialog size="L">{({close}) => <>
          <R.Heading slot="title">{C.title}</R.Heading>
          <R.Content><div className="music-inst__content">
            <p>{C.demo}</p>
            <p>{data.file} · {new Intl.NumberFormat(window.BC_MUSIC_INSTRUMENTAL_INTL(), {style: 'unit', unit: 'megabyte', maximumFractionDigits: 1}).format(data.bytes / 1000000)}</p>
            <R.Link href={data.url} target="_blank" rel="noreferrer">{data.repo}</R.Link>
            <R.Checkbox isSelected={state.consent} isDisabled={state.phase === 'queued' || state.phase === 'ready'} onChange={(value) => dispatch({type: 'consent', value})}>{C.consent}</R.Checkbox>
            <p role="status">{status}</p>
            <div className="music-inst__actions">
              {['missing', 'failed'].includes(state.phase) ? <R.Button variant="accent" isDisabled={!state.consent} onPress={() => dispatch({type: 'start'})}>{state.phase === 'failed' ? C.retry : C.install}</R.Button> : null}
              {state.phase === 'queued' ? <>
                <R.Button onPress={() => dispatch({type: 'complete'})}>{C.complete}</R.Button>
                <R.Button onPress={() => dispatch({type: 'fail'})}>{C.fail}</R.Button>
                <R.Button onPress={() => dispatch({type: 'cancel'})}>{C.cancel}</R.Button>
              </> : null}
              {state.phase === 'ready' ? <R.Button onPress={() => dispatch({type: 'reset'})}>{C.reset}</R.Button> : null}
              <R.Button onPress={close}>{C.close}</R.Button>
            </div>
          </div></R.Content>
        </>}</R.Dialog> : null}
      </R.DialogContainer>
    </section>;
  }
  Object.assign(window, {MusicInstrumentalSetup});
})();
