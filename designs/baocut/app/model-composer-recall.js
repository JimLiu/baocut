/* BaoCut 原型 — 输入框里按 ↑ 找回发过的消息（产品设计 §3.2.3「找回发过的消息」）：window.BC_COMPOSER_RECALL。
   无 React、无 DOM，node --test 直接 require。只在 App 入口加载。

   只从空输入框开始。找回来的话没改过时 ↑ ↓ 接着换，改了一个字箭头键就还给光标；多行的先在行间移动，到头再按才换。

   移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra）packages/app/src/composer/recall.ts，
   modified：改成纯函数，相邻两句一样的合并成一句。 */
(function () {
  /** 用户发过的话，新的在前；只带附件的不算，相邻两句一样的只算一句。 */
  function sent(messages) {
    const out = [];
    for (let i = (messages || []).length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== 'user' || !(m.text || '').trim()) continue;
      if (out[out.length - 1] !== m.text) out.push(m.text);
    }
    return out;
  }

  /**
   * 按一下 ↑ / ↓。`at` 是上一次的返回值（没有时 null），`caret` 是光标前后的文字（选中了一段时 null）。
   * 返回 {text, at}：输入框换成 `text`；null 是不归这里管，方向键交给输入框。
   */
  function press(at, {key, modified, text, caret}, list) {
    if ((key !== 'ArrowUp' && key !== 'ArrowDown') || modified || !caret) return null;
    const show = (index) => (list[index] === undefined ? null : {text: list[index], at: {index, text: list[index]}});
    if (!at || at.text !== text) return key === 'ArrowUp' && text === '' ? show(0) : null;
    if (key === 'ArrowUp') return caret.before.includes('\n') ? null : show(at.index + 1);
    if (caret.after.includes('\n')) return null;
    return at.index === 0 ? {text: '', at: null} : show(at.index - 1);
  }

  window.BC_COMPOSER_RECALL = {sent, press};
})();
