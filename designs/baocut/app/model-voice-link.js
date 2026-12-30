/* 用已有的 Voice ID 添加音色（2026-12-28，issue 169）。
   有人已经在服务商那边（阿里云百炼、ElevenLabs、豆包语音……）复刻或设计好了自己的声音，手里只有对方给的一个 ID。
   以前「我的声音」只认 BaoCut 自己录、自己传上去的，这样的声音加不进来。现在把 ID 贴进来就是一只音色，也能贴到已有的音色上。
   填的 ID 与 BaoCut 建的克隆分开记（`links` 与 `cloud`）——两者的主人不同：
     `cloud.<provider>`：BaoCut 拿录音建的。换参考段要重传，删音色时连对方那边一起删；
     `links.<provider>`：用户自己在对方那边建的。BaoCut 只拿来合成，移除或删音色都只清本机这条，从不去动对方账户。
   同一家只认一个：已经建了克隆的不能再填 ID，填了 ID 的也不再上传。
   只有 ID 的音色（`source.kind: 'linked'`）没有录音：本机引擎用不了、不能拿去别家克隆、也没有音色包可导。
   这里只有判断与文案，不认识服务商目录；目录与克隆状态在 model-cloud-tts.js，音色档在 model-voices.js。 */
(function () {
  /** 各家的 ID 从哪儿来：`where` 写在输入框下面，`sample` 是占位（只在格式确定时给），`models` 是只有这几只模型收自己的音色。
   *  表里没有的内置提供方不收任意 ID；自建服务一律收。 */
  const LINKS = {
    openai: {where: '你的 OpenAI 账户里建好的自定义音色（账户要开通过）', models: ['gpt-4o-mini-tts']},
    elevenlabs: {where: '在 ElevenLabs 的音色页复制 Voice ID'},
    minimax: {where: '在 MiniMax 复刻或设计音色时得到的 voice_id'},
    google: {where: '用 Gemini API 或在 AI Studio 建的音色', sample: 'voice_…'},
    'volcengine-speech': {where: '在豆包语音控制台复刻或设计的音色'},
    volcengine: {where: '传到方舟的音色文件', sample: 'file-v-…'},
    qwen: {where: '在阿里云百炼复刻或设计的音色'},
    moss: {where: 'MOSS 音色库里的音色，或你在 MOSS 复刻、设计的音色'},
  };
  const CUSTOM = {where: '你自建的服务认得的音色 ID'};
  /** 有的家复刻时要选模型，换一只就认不出这个 ID——不替人猜，只在填的地方说一句 */
  const SCOPE_NOTE = '有的 ID 只对复刻时选的那只模型有效；合成报「音色不存在」时，先核对模型和 ID。';

  const infoOf = (p) => (p ? (p.custom ? CUSTOM : LINKS[p.id] || null) : null);
  /** 这家（给了模型就是这只模型）收不收用户自己的 Voice ID */
  function canLink(p, model) {
    const info = infoOf(p);
    return !!info && (!model || !info.models || info.models.indexOf(model) >= 0);
  }
  /** 收 ID 的模型只有几只时点名：`gpt-4o-mini-tts`；整家都收回空串 */
  const linkModels = (p) => ((infoOf(p) || {}).models || []).join(' / ');

  /** 这只音色在某家填的 ID；没有回 null */
  const linkOf = (v, pid) => (v && v.links && v.links[pid] && v.links[pid].voiceId ? v.links[pid] : null);
  /** 填过 ID 的那几家：[provider id] */
  const linkedIds = (v) => Object.keys((v && v.links) || {}).filter((k) => linkOf(v, k));
  /** 有没有录音。只有 ID 的音色没有——本机引擎、克隆、换参考段、导出都要先看它 */
  const hasRecording = (v) => !!v && !(v.source && v.source.kind === 'linked');

  /** 添加页的服务商列表：收 ID 的都列，已连接的在前（ID 可以先记下，合成前再连密钥）。
   *  `v` 是要往上填的已有音色：已经建过克隆或填过的那家置灰并写原因。 */
  function linkTargets(providers, saved, v) {
    const on = (p) => !saved || saved.indexOf(p.id) >= 0;
    const list = (providers || []).filter((p) => canLink(p)).map((p) => {
      const clone = v && v.cloud && v.cloud[p.id] && v.cloud[p.id].voiceId;
      const why = clone ? '已经在这家建了克隆 · 先删掉克隆才能换成填的 ID' : linkOf(v, p.id) ? '已经填过这家的 Voice ID' : null;
      return {id: p.id, name: p.name, connected: on(p), where: infoOf(p).where, sample: infoOf(p).sample || '', models: linkModels(p), disabled: !!why, why};
    });
    return list.filter((t) => t.connected).concat(list.filter((t) => !t.connected));
  }
  /** 一开始选哪家：入口带来的那家；不知道是哪家就空着让人选——ID 长得都差不多，替人猜错了要到合成时才发现 */
  function initialTarget(targets, entry) {
    const free = (targets || []).filter((t) => !t.disabled);
    return (free.find((t) => t.id === entry) || (free.length === 1 ? free[0] : null) || {id: null}).id;
  }
  /** 原样保存，只去掉首尾空白：有的家的 ID 里带空格、括号（`Chinese (Mandarin)_Warm_Girl`），不替用户改写 */
  const cleanId = (id) => String(id || '').trim();
  /** 能不能存：null = 能；`line` 为空表示还没填，不用报错。`voices` 用来认出重复添加 */
  function linkProblem(id, pid, voices) {
    const s = cleanId(id);
    if (!s) return {k: 'empty', line: ''};
    const dup = (voices || []).find((v) => (linkOf(v, pid) || {}).voiceId === s);
    if (dup) return {k: 'duplicate', line: `「${dup.name}」已经用了这个 ID · 直接选它就行`};
    return null;
  }
  /** 状态变换，回新的 `links`：set 填上 / remove 移除（只清本机） */
  function linkAfter(v, pid, action, o) {
    const links = Object.assign({}, (v && v.links) || {});
    if (action === 'set') links[pid] = {voiceId: cleanId(o && o.voiceId), at: (o && o.at) || '刚刚'};
    else delete links[pid];
    return links;
  }

  /* ---------- 状态与文案：model-cloud-tts.js 的 cloneStatus 先问这里 ---------- */
  /** 填了 ID 的音色在这家、这只模型上：能用，或这只模型不收自己的音色 */
  function linkStatus(v, p, model) {
    const l = linkOf(v, p && p.id);
    if (!l) return null;
    const base = {chip: `${p.name} · Voice ID`, fix: null, act: null};
    if (!canLink(p, model)) return Object.assign(base, {k: 'link-model', ok: false, line: `${model} 只收内置音色 · 换成 ${linkModels(p)} 才能用这个 Voice ID`});
    return Object.assign(base, {k: 'linked', ok: true, line: `用你在 ${p.name} 的 Voice ID · ${l.voiceId}`});
  }
  /** 还没填、但填上就能用：这家不能克隆，或这只音色没有录音可以拿去克隆。不适用回 null */
  function linkOffer(v, p, model) {
    if (!canLink(p, model) || (p.clone && hasRecording(v))) return null;
    return {k: 'link', ok: false, fix: 'link', act: '选它去填', chip: `${p.name} · 没填 Voice ID`,
      line: hasRecording(v) ? `${p.name} 不能克隆 · 填上这个声音在它那边的 Voice ID 就能用` : `还没填 ${p.name} 的 Voice ID`};
  }
  /** 没有录音的音色为什么这里用不了：`没有录音，只有 Voice ID · 用 阿里云百炼（Qwen） 合成时选它` */
  function noRecordingLine(v, providers) {
    const names = linkedIds(v).map((k) => ((providers || []).find((p) => p.id === k) || {name: k}).name);
    return `没有录音，只有 Voice ID${names.length ? ` · 用 ${names.join(' / ')} 合成时能选它` : ''}`;
  }
  /** 删音色时说清两种 ID 各怎么处理；`cloned` / `linked` / `manual` 是服务商名字，`manual` 是没有删除接口的那几家（MOSS） */
  function deleteNote(cloned, linked, manual) {
    return (cloned.length ? `会一并删除 ${cloned.join(' / ')} 上的克隆。` : '')
      + (manual && manual.length ? `${manual.join(' / ')} 上的克隆 BaoCut 删不了，会留在你的账户里，请到平台上删除。` : '')
      + (linked.length ? `你在 ${linked.join(' / ')} 建的音色不受影响，只清掉这里记的 Voice ID。` : '');
  }

  const BC_VOICE_LINK = {
    LINKS, SCOPE_NOTE, canLink, linkModels, linkOf, linkedIds, hasRecording, linkTargets, initialTarget, cleanId, linkProblem, linkAfter,
    linkStatus, linkOffer, noRecordingLine, deleteNote,
  };
  if (typeof window !== 'undefined') Object.assign(window, {BC_VOICE_LINK});
  if (typeof module !== 'undefined' && module.exports) module.exports = BC_VOICE_LINK;
})();
