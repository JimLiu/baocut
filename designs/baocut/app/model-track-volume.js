/* 轨道音量（issue 156）—— window.BC_TVOL。纯函数，无 React、无 DOM。

   行头的喇叭不再只能静音：点开是一张音量弹层（静音钮 + 滑杆 + 数字框 + dB 读数），
   与舞台工具条的监听音量同一种做法（stage.jsx `StageBar`）。轨道音量作用于这条轨上的**所有声音**，
   与片段自己的音量（检查器「声音」、工具条「音量」）相乘，不改写片段；静音照旧压过一切。

   数值按百分比给人看：滑杆 0–200%，数字框可到 400%（视频格式规范 §3.9 的线性倍数 [0, 4]），
   行尾写 dB（`dB = 20·log10(倍数)`，0 是 −∞）。100% 是缺省，回到 100% 等于没调过。 */
(function () {
  const DEFAULT = 100;
  const SLIDER_MAX = 200;
  const MAX = 400;
  const STEP = 5;

  /** 输入 → 整数百分比，夹在 [0, MAX]；读不出的数回缺省。 */
  function clamp(pct) {
    const v = Number(pct);
    if (!Number.isFinite(v)) return DEFAULT;
    return Math.max(0, Math.min(MAX, Math.round(v)));
  }

  /** 没调过（缺省或 100%）就是 100。 */
  function of(pct) {
    return pct == null ? DEFAULT : clamp(pct);
  }

  /** 是否调过：只有不等于 100% 的才在行头标出来。 */
  function adjusted(pct) {
    return of(pct) !== DEFAULT;
  }

  /** dB 读数：0 → −∞ dB，100% → 0 dB，其余保留一位小数，负号用真正的减号。 */
  function db(pct) {
    const v = of(pct);
    if (v === 0) return '−∞ dB';
    const d = 20 * Math.log10(v / 100);
    const r = Math.round(d * 10) / 10;
    if (r === 0) return '0 dB';
    return (r > 0 ? '+' : '−') + Math.abs(r).toFixed(1) + ' dB';
  }

  /** 行头喇叭的样子：静音或 0 是划掉的喇叭，低于 100% 一道弧，100% 两道，高于 100% 三道。 */
  function icon(pct, muted) {
    const v = of(pct);
    if (muted || v === 0) return 'vol0';
    if (v < DEFAULT) return 'vol1';
    if (v === DEFAULT) return 'vol2';
    return 'vol3';
  }

  /** 行头喇叭的悬停说明。 */
  function tip(name, pct, muted) {
    const v = of(pct);
    if (muted) return '「' + name + '」已静音 · 点开调音量或取消静音';
    return '「' + name + '」音量 ' + v + '% · ' + db(v) + ' · 点开调整';
  }

  /** 调完之后的提示：只报这一次从多少调到多少。 */
  function toast(name, from, to) {
    return '「' + name + '」音量 ' + of(from) + '% → ' + of(to) + '%';
  }

  /** 实际听到的倍数：片段音量 × 轨道音量（都是百分比），给弹层里那一行说明用。 */
  function effective(clipPct, trackPct) {
    return Math.round(of(clipPct) * of(trackPct) / 100);
  }

  window.BC_TVOL = {DEFAULT, SLIDER_MAX, MAX, STEP, clamp, of, adjusted, db, icon, tip, toast, effective};
})();
