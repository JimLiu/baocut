/* Prototype proposal: docs/design/music-melody-preview/README.md. No model execution. */
(function () {
  const MAX_CHARS = 12000;
  const MAX_SECONDS = 120;
  const supported = (form, model) => (model?.family === 'yue2' || (!model?.family && form.model === 'yue2-3b'))
    && ['melody', 'full'].includes(form.planning);
  const fingerprint = (form) => JSON.stringify(['model', 'mode', 'style', 'lyrics', 'targetDurationSec', 'maxDurationSec', 'planning', 'seed'].map((k) => form[k] ?? null));
  const initial = () => ({phase: 'idle', token: 0, abc: '', revision: 0, validated: null, accepted: null, valid: false, key: ''});
  function reduce(state, action) {
    switch (action.type) {
      case 'start': return {...initial(), phase: 'planning', token: state.token + 1, key: action.key};
      case 'complete': return state.phase === 'planning' && action.token === state.token
        ? {...state, phase: 'ready', abc: action.abc, revision: 1} : state;
      case 'edit': return state.phase === 'ready' ? {...state, abc: action.abc, revision: state.revision + 1, validated: null, accepted: null, valid: false} : state;
      case 'validate': return state.phase === 'ready' && action.revision === state.revision
        ? {...state, validated: action.revision, valid: action.valid, accepted: null} : state;
      case 'accept': return {...state, accepted: action.value && state.valid && state.validated === state.revision ? state.revision : null};
      case 'cancel': return {...initial(), token: state.token + 1};
      default: return state;
    }
  }
  const canContinue = (state, key) => state.phase === 'ready' && state.key === key && state.valid
    && state.validated === state.revision && state.accepted === state.revision;
  /** ABCJS already resolves notation, repeats, ties, meter and tempo changes. Times here are whole-note units. */
  function timeline(audio, secondsPerWhole) {
    if (!(Number.isFinite(secondsPerWhole) && secondsPerWhole > 0)) return null;
    const duration = audio.totalDuration * secondsPerWhole;
    if (!(duration > 0 && duration <= MAX_SECONDS)) return null;
    const notes = [];
    for (const track of audio.tracks || []) for (const note of track) {
      if (note.cmd !== 'note' || note.volume === 0) continue;
      const start = note.start * secondsPerWhole;
      const seconds = note.duration * secondsPerWhole;
      if (!Number.isFinite(start) || !Number.isFinite(seconds) || start < 0 || seconds <= 0 || !Number.isFinite(note.pitch) || note.pitch < 0 || note.pitch > 127 || !Number.isFinite(note.volume)) return null;
      notes.push({start, seconds, pitch: note.pitch, volume: Math.max(0, Math.min(1, note.volume / 127))});
      if (notes.length > 2048) return null;
    }
    let active = 0, voices = 1;
    const events = notes.flatMap((n) => [[n.start, 1], [n.start + n.seconds, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, delta] of events) { active += delta; voices = Math.max(voices, active); }
    return notes.length ? {duration, notes, voices} : null;
  }
  Object.assign(window, {BC_MUSIC_MELODY: {MAX_CHARS, MAX_SECONDS, supported, fingerprint, initial, reduce, canContinue, timeline}});
})();
