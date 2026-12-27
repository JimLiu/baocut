/* BaoCut 原型 — 智能体放在后台的命令（产品设计 §3.2.3「后台命令」，参考 paseo）里「算出来的东西」：window.BC_AGENT_BACKGROUND。
   无 React、无 DOM，node --test 直接 require。只在 App 入口加载。

   会话的 `backgroundWork`：此刻还在跑的命令与监视（例如一个本地服务），回合结束后照样留着，全部结束就没有这个字段。
   每项 {id, kind: 'shell' | 'monitor' | 'other', description, command, canStop, ago}，`ago` 是演示用的已跑秒数。 */
(function () {
  const KIND = {shell: '命令', monitor: '监视', other: '后台工作'};

  /** 还在跑的后台命令；没有时是空数组。 */
  function items(sess) {
    return (sess && Array.isArray(sess.backgroundWork) && sess.backgroundWork) || [];
  }

  /** 一项的名字：智能体写的说明，没有就是命令第一行，都没有时按种类叫。 */
  function title(item) {
    return (item.description || '').trim() || (item.command || '').trim().split('\n', 1)[0] || KIND[item.kind] || KIND.other;
  }

  /** 最近开始的一项：收起时那一行写它。同时开始的取后一个。 */
  function latest(list) {
    return list.reduce((a, b) => (a && (a.ago || 0) < (b.ago || 0) ? a : b), null);
  }

  /** 收起时的一行：不止一项时先写几项。 */
  function line(list) {
    if (!list.length) return '';
    const name = title(latest(list));
    return list.length > 1 ? `${list.length} · ${name}` : name;
  }

  /** 名字底下的命令原文；与名字相同时不重复。 */
  function commandLine(item) {
    const command = (item.command || '').trim();
    return command && command !== title(item) ? command : '';
  }

  /** 停掉一项之后的清单；空了是 null（会话去掉这个字段）。 */
  function without(list, id) {
    const rest = list.filter((x) => x.id !== id);
    return rest.length ? rest : null;
  }

  window.BC_AGENT_BACKGROUND = {KIND, items, title, latest, line, commandLine, without};
})();
