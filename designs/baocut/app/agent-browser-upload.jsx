/* 智能体在网页上上传文件的批准卡（docs/design/browser §7「上传」、§8）：`browser_act` 的 `upload` 一律 `high`，每次都问；
   卡上写站点、输入框和文件名（文件只能来自会话工作目录），一次同意只管这一次上传，所以没有「总是允许」。
   线程消息：{role: 'permission', browser: true, state, args: {kind: 'upload', tab, tabUrl, target, paths}, why, after}。
   允许后 `after` 里的步骤接着进线程（store.jsx 的 answerPermission）。只在 App 入口加载。 */
(function () {
  const N = window.BC_WEB_NOTES;
  function AgentBrowserPermission({m, sid}) {
    const app = useApp();
    const R = window.RSP;
    const up = N.uploadSummary({url: m.args.tabUrl, target: m.args.target, paths: m.args.paths});
    const label = {allowed: '已允许', denied: '已拒绝', stopped: '已停止'}[m.state];
    const view = () => app.showBrowserTab({tab: m.args.tab, url: m.args.tabUrl});
    if (m.state !== 'pending') return <BCDisclosure className="awork" title={<> <Ic n="lock" className="ic--14" /> {label} · 上传文件 </>}>
      <p>{up.text}</p></BCDisclosure>;
    return <div className="aperm wperm">
      <div className="aperm__hd"><Ic n="lock" className="ic--16" /><b>Agent 想在网页上上传文件</b></div>
      <dl className="wperm__facts">
        <dt>网站</dt><dd>{up.site}</dd>
        <dt>输入框</dt><dd>「{up.input}」</dd>
        <dt>文件</dt><dd><ul>{m.args.paths.map(p => <li key={p}><span>{p.split('/').pop()}</span><small className="t-mono">{p}</small></li>)}</ul></dd>
      </dl>
      {m.why ? <div className="aperm__why">{m.why}</div> : null}
      <div className="aperm__acts">
        <Btn variant="accent" size="s" onClick={() => app.answerPermission(sid, m.id, 'allow')}>允许</Btn>
        <Btn variant="quiet" size="s" onClick={() => app.answerPermission(sid, m.id, 'deny')}>拒绝</Btn>
        <span className="spacer" />
        <R.ActionButton size="S" isQuiet onPress={view}>显示这个标签</R.ActionButton>
      </div>
    </div>;
  }
  Object.assign(window, {AgentBrowserPermission});
})();
