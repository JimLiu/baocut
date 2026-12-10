/* Prototype proposal: docs/design/yue2-instrumental/README.md §2. No I/O. */
(function () {
  const initial = () => ({phase: 'missing', consent: false});
  function transition(state, event) {
    switch (event.type) {
      case 'consent': return {...state, consent: event.value === true};
      case 'start': return state.consent && ['missing', 'failed'].includes(state.phase) ? {...state, phase: 'queued'} : state;
      case 'complete': return state.phase === 'queued' ? {...state, phase: 'ready'} : state;
      case 'fail': return state.phase === 'queued' ? {...state, phase: 'failed'} : state;
      case 'cancel': return state.phase === 'queued' ? {...state, phase: 'missing'} : state;
      case 'reset': return initial();
      default: return state;
    }
  }
  function gate(form, state) {
    if (form.model !== 'yue2-3b' || form.mode !== 'instrumental') return null;
    if (state.phase !== 'ready') return 'adapter';
    return form.planning === 'full' ? null : 'planning';
  }
  Object.assign(window, {BC_MUSIC_INSTRUMENTAL: {initial, transition, gate}});
})();
