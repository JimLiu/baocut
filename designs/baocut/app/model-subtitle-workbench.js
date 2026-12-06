/* Issue 151 proposal: fixture queue and lossless cue review, no inference or filesystem writes. */
(function () {
  const media = /\.(mp3|wav|m4a|flac|ogg|mp4|mov|mkv|webm)$/i;
  const filename = path => String(path).split(/[\\/]/).pop();
  function enqueue(previous, inputs) {
    const seen = new Set(previous.map(x => x.path));
    const used = new Set(previous.map(x => x.output.toLowerCase()));
    const rows = previous.slice();
    for (const input of inputs) {
      if (!media.test(input.path) || seen.has(input.path)) continue;
      seen.add(input.path);
      let base = filename(input.path).replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'transcript';
      if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = '_' + base;
      let output = base, index = 2;
      while (used.has(output.toLowerCase())) output = `${base}-${index++}`;
      used.add(output.toLowerCase());
      rows.push({path: input.path, output, failDemo: !!input.failDemo, state: 'queued', attempts: 0});
    }
    return rows;
  }
  function start(rows) {
    if (rows.some(x => x.state === 'running')) return rows;
    const next = rows.findIndex(x => x.state === 'queued');
    return rows.map((x, i) => i === next ? {...x, state: 'running', attempts: x.attempts + 1} : x);
  }
  function advance(rows) {
    const settled = rows.map(x => x.state === 'running' ? {...x, state: x.failDemo && x.attempts === 1 ? 'failed' : 'done'} : x);
    return start(settled);
  }
  const stop = rows => rows.map(x => ['queued', 'running'].includes(x.state) ? {...x, state: 'stopped'} : x);
  const retry = rows => rows.map(x => ['failed', 'stopped'].includes(x.state) ? {...x, state: 'queued'} : x);
  const timestamp = '(\\d{2,}):([0-5]\\d):([0-5]\\d),(\\d{3})';
  const timing = new RegExp(`^(${timestamp}) --> (${timestamp})$`);
  const milliseconds = (h, m, s, ms) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms);
  function parse(text) {
    if (String(text).length > 1024 * 1024) throw new Error('invalid-srt');
    const blocks = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n/);
    if (blocks.length > 2000) throw new Error('invalid-srt');
    const ids = new Set();
    return blocks.map(block => {
      const [id, time, ...lines] = block.split('\n');
      const match = timing.exec(time || '');
      if (!/^\d+$/.test(id) || ids.has(id) || !match || !lines.length || !lines.join('\n').trim()) throw new Error('invalid-srt');
      if (milliseconds(...match.slice(2, 6)) >= milliseconds(...match.slice(7, 11))) throw new Error('invalid-srt');
      ids.add(id);
      return {id, time, original: lines.join('\n'), text: lines.join('\n'), suggestion: null};
    });
  }
  function review(cues, id, text) {
    return cues.map(c => c.id === id ? {...c, text} : c);
  }
  function serialize(cues) {
    if (cues.some(c => !c.text.trim() || /\n[ \t]*\n/.test(c.text))) throw new Error('invalid-text');
    return cues.map(c => `${c.id}\n${c.time}\n${c.text}`).join('\n\n') + '\n';
  }
  Object.assign(window, {BC_SUBTITLE_WORKBENCH: {enqueue, start, advance, stop, retry, parse, review, serialize}});
})();
