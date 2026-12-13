/* Prototype only: docs/design/music-melody-preview/README.md. ABCJS does notation and timing; no model calls. */
(function () {
  const {useState, useReducer, useEffect, useRef} = React;
  const P = window.BC_MUSIC_MELODY;
  const C = window.BC_MUSIC_MELODY_COPY;
  const SAMPLE = window.BC_DATA.musicMelodySample;
  const R = window.RSP;

  function useMelodySound() {
    const [playing, setPlaying] = useState(false);
    const current = useRef(null), version = useRef(0), mounted = useRef(true);
    const stop = (notify = true) => {
      version.current++;
      const active = current.current; current.current = null;
      if (active) {
        clearTimeout(active.timer);
        for (const node of active.nodes) { try { node.stop(); } catch {} node.disconnect(); }
        void active.context.close().catch(() => {});
      }
      if (notify && mounted.current) setPlaying(false);
    };
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; stop(false); }; }, []);
    const play = async (data) => {
      stop();
      window.TtsForm.stopSound();
      const token = version.current;
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) throw new Error('Web Audio is unavailable');
      const context = new Context();
      const active = {context, nodes: [], timer: null}; current.current = active;
      try { await context.resume(); } catch (error) { if (!mounted.current || token !== version.current) return; throw error; }
      if (!mounted.current || token !== version.current || context.state === 'closed') return;
      const start = context.currentTime + 0.03;
      for (const note of data.notes) {
        const oscillator = context.createOscillator(), gain = context.createGain();
        oscillator.type = 'triangle';
        oscillator.frequency.value = 440 * Math.pow(2, (note.pitch - 69) / 12);
        const at = start + note.start, end = at + note.seconds;
        const attack = Math.min(0.01, note.seconds / 4), release = Math.min(0.06, note.seconds / 4);
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(0.14 * note.volume / data.voices, at + attack);
        gain.gain.setValueAtTime(0.14 * note.volume / data.voices, end - release);
        gain.gain.linearRampToValueAtTime(0, end);
        oscillator.connect(gain); gain.connect(context.destination);
        oscillator.start(at); oscillator.stop(end);
        active.nodes.push(oscillator);
      }
      setPlaying(true);
      active.timer = setTimeout(() => stop(), (data.duration + 0.1) * 1000);
    };
    return {playing, play, stop};
  }

  function MusicMelodySection({form, model, enabled, setEnabled}) {
    return <section className="ttsw__sec music-melody__content" aria-label={C.heading}>
      <h3 className="t-title-sm">{C.heading}</h3>
      <R.Checkbox isSelected={enabled} onChange={setEnabled}>{C.enable}</R.Checkbox>
      <p className="t-detail-xs">{P.supported(form, model) ? C.hint : C.unsupported}</p>
    </section>;
  }

  function MusicMelodyDialog({snapshot, currentKey, onClose, onContinue}) {
    const [state, dispatch] = useReducer(P.reduce, undefined, P.initial);
    const [data, setData] = useState(null), [audioError, setAudioError] = useState(false);
    const score = useRef(null), timer = useRef(null);
    const sound = useMelodySound();
    const sameForm = snapshot.key === currentKey;
    const edit = (abc) => { sound.stop(); setAudioError(false); dispatch({type: 'edit', abc}); };
    useEffect(() => () => clearTimeout(timer.current), []);
    useEffect(() => {
      if (state.phase !== 'ready') return;
      const revision = state.revision;
      setData(null);
      if (score.current) score.current.replaceChildren();
      let timeline = null;
      try {
        if (!state.abc.trim() || state.abc.length > P.MAX_CHARS) throw new Error('Invalid score length');
        const tunes = window.BC_MUSIC_ABC.renderAbc(score.current, state.abc, {responsive: 'resize', foregroundColor: 'currentColor',
          staffwidth: Math.max(220, score.current.clientWidth - 16), wrap: {minSpacing: 1.5, maxSpacing: 2.7, preferredMeasuresPerLine: 2}});
        if (tunes.length !== 1 || tunes[0].warnings?.length) throw new Error('Invalid or multiple tunes');
        const tune = tunes[0], audio = tune.setUpAudio({chordsOff: true, drumsOff: true});
        const meter = tune.getMeterFraction();
        timeline = P.timeline(audio, tune.millisecondsPerMeasure(audio.tempo) / 1000 / (meter.num / meter.den));
      } catch { /* A partial score may remain visible, but cannot be played or accepted. */ }
      setData(timeline);
      dispatch({type: 'validate', revision, valid: timeline !== null});
    }, [state.phase, state.abc, state.revision]);
    const start = () => {
      const token = state.token + 1;
      dispatch({type: 'start', key: snapshot.key});
      timer.current = setTimeout(() => dispatch({type: 'complete', token, abc: SAMPLE}), 700);
    };
    const close = () => { clearTimeout(timer.current); sound.stop(); dispatch({type: 'cancel'}); onClose(); };
    const proceed = () => {
      if (!P.canContinue(state, currentKey)) return;
      sound.stop(); onContinue({abc: state.abc, revision: state.revision, seed: snapshot.seed});
    };
    return <R.DialogContainer onDismiss={close}>
      <R.Dialog size="L">{() => <>
        <R.Heading slot="title">{C.title}</R.Heading>
        <R.Content><div className="music-melody__content">
          <p className="t-detail">{C.demo}</p>
          <p className="t-detail-xs music-melody__summary">{snapshot.form.style} · seed={snapshot.seed}</p>
          {!sameForm ? <p role="alert">{C.stale}</p> : null}
          {state.phase !== 'ready' ? <>
            <R.Button variant="accent" isDisabled={state.phase === 'planning' || !sameForm} onPress={start}>{C.plan}</R.Button>
            {state.phase === 'planning' ? <div className="music-melody__actions" role="status"><R.ProgressCircle size="S" isIndeterminate aria-label={C.planning} /><span>{C.planning}</span></div> : null}
          </> : <>
            <div className="music-melody__columns">
              <R.TextArea label={C.abc} value={state.abc} onChange={edit} UNSAFE_className="music-melody__editor" />
              <div className="music-melody__score" ref={score} aria-label={C.abc} />
            </div>
            <p className="t-detail-xs">{C.limit}</p>
            {state.validated === state.revision && !state.valid ? <p className="music-melody__error" role="alert">{C.invalid}</p> : null}
            <div className="music-melody__actions">
              <R.Button isDisabled={!data || !state.valid || !sameForm} onPress={() => {
                if (sound.playing) sound.stop();
                else { setAudioError(false); void sound.play(data).catch(() => { sound.stop(); setAudioError(true); }); }
              }}>{sound.playing ? C.stop : C.play}</R.Button>
              <R.Button onPress={() => edit(SAMPLE)}>{C.reset}</R.Button>
              {data ? <span className="t-detail-xs" role="status">{new Intl.NumberFormat(window.BC_MUSIC_MELODY_INTL(), {maximumFractionDigits: 1}).format(data.duration)} s · ABC r{state.revision}</span> : null}
            </div>
            <p className="t-detail-xs">{C.audio}</p>
            {audioError ? <p role="alert">{C.playbackFailed}</p> : null}
            {state.revision > 1 && state.accepted !== state.revision ? <p className="t-detail-xs">{C.changed}</p> : null}
            <R.Checkbox isSelected={state.accepted === state.revision} isDisabled={!state.valid || !sameForm} onChange={(value) => dispatch({type: 'accept', value})}>{C.accept}</R.Checkbox>
          </>}
        </div></R.Content>
        <R.ButtonGroup><R.Button onPress={close}>{C.cancel}</R.Button><R.Button variant="accent" isDisabled={!P.canContinue(state, currentKey)} onPress={proceed}>{C.continue}</R.Button></R.ButtonGroup>
      </>}</R.Dialog>
    </R.DialogContainer>;
  }
  Object.assign(window, {MusicMelodySection, MusicMelodyDialog});
})();
