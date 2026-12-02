/* 导出前烘焙代码画面（代码包规范 §7.5「补烘」、§7.6；原型 2026-12-02，已确认并实现：Runtime 的 `compositions.bake`，
   界面 packages/ui/src/components/export/export-bake.tsx）。
   ============================================================================
   做片阶段代码画面用 live 导入：预览由实时层现画，没有替身。导出只用烘焙好的替身，预检以
   bundle-without-prerender 拒绝。原来这条拒绝只能说「让智能体烘焙」，审片页上没有智能体，用户卡在这里。

   裁决：
   1. **拒绝卡片里给「烘焙这些画面」**，与「跳过它们再导出」并排，烘焙是主操作。
   2. **烘焙是一条 `bake` 任务**（Runtime 的 composition-bake 队列，从视频里的代码包素材烘，不要原始源码），
      按顺序烘完这次被拒的那几段；进度就在这张卡片里，关掉弹层照跑，App 的任务胶囊与任务页读同一条记录。
   3. **烘完不自动导出**：卡片换成一句「已烘焙，可以导出了」，用户再点导出（重新预检）。
      停止时已烘好的留着，导出时照用；剩下的回到拒绝卡片。

   实现与演示的差别：Runtime 不给烘焙的剩余时间，实现的进度只写「第几段 · 哪一段」。

   演示：URL 上 `?unbaked=<段数>`（写在 # 前面）让这部视频带着几段未烘焙的代码画面；推进在 `useBakeRunner`，挂在 App 根上。 */
(function () {
  const {useState, useEffect} = React;
  const X = window.BC_EXPORT;
  const BAKE_FPS = 240;         // 演示的烘焙速度（帧/秒）：比真实快，免得演示等太久
  const TICK = 200;

  /* ---------- 推进器：与 useExportRunner 一样挂在 App 根上 ---------- */
  function useBakeRunner(app) {
    const jobs = app.tasks.filter((t) => t.kind === 'bake' && t.status === 'running');
    const key = jobs.map((j) => j.id).join(',');
    useEffect(() => {
      if (!jobs.length) return;
      const id = setInterval(() => jobs.forEach((job) => {
        const t = app.tasks.find((x) => x.id === job.id);
        if (!t || t.status !== 'running') return;
        const next = (t.doneFrames || 0) + BAKE_FPS * TICK / 1000;
        const p = X.bakeProgress({...t, doneFrames: next});
        const left = Math.max(0, (p.total - p.doneFrames) / BAKE_FPS * 1000);
        if (p.done >= p.count) {
          app.patchTask(t.id, {doneFrames: p.total, pct: 100, status: 'done', outcome: 'done', phase: null, leftMs: 0});
          app.toast('代码画面已烘焙 · ' + p.count + ' 段 · 可以导出了', 'positive');
          return;
        }
        app.patchTask(t.id, {doneFrames: next, pct: p.pct, leftMs: left, phase: '烘焙 ' + p.label + ' · 剩余 ' + X.fmtLeft(left)});
      }), TICK);
      return () => clearInterval(id);
    }, [key, app.tasks]);
  }

  /** 这部视频的未烘焙代码画面与正在跑的烘焙任务。 */
  function useUnbaked(proj) {
    const app = useApp();
    const demo = X.unbakedItems(X.unbakedDemo(window.location.search));
    const items = X.remainingUnbaked(demo, app.tasks, proj.id);
    const running = app.tasks.find((t) => t.kind === 'bake' && t.project === proj.id && (t.status === 'running' || t.status === 'queued')) || null;
    const finished = !running && demo.length > 0 && items.length === 0;
    /* 这个弹层看到过烘焙在跑：烘完时卡片换成「已烘焙」那一句（中途重开弹层也一样） */
    const [seen, setSeen] = useState(!!running);
    useEffect(() => { if (running) setSeen(true); }, [!!running]);
    const bake = () => {
      if (!items.length || running) return;
      const p = X.bakeProgress({items});
      app.addTask({
        kind: 'bake', project: proj.id, title: '烘焙代码画面 · ' + proj.title,
        sub: items.length + ' 段 · 在这台电脑上烘焙', phase: '烘焙 ' + p.label, cancellable: true, source: 'app',
        items, doneFrames: 0, pct: 0,
      });
    };
    return {items, running, finished, show: !!running || (seen && finished), bake, stop: () => running && app.cancelTask(running)};
  }

  /** 导出被拒的那张卡片（有未烘焙的代码画面时）；正在烘焙时是进度；烘完是一句话。 */
  function ExportBakeAlert({state, onSkip}) {
    const R = window.RSP;
    const {items, running, finished, bake, stop} = state;
    if (running) {
      const p = X.bakeProgress(running);
      return (
        <div className="xbake">
          <R.InlineAlert variant="informative">
            <R.Heading>正在烘焙代码画面</R.Heading>
            <R.Content>
              <div className="xbar xbake__bar"><i style={{width: p.pct + '%'}} /></div>
              <span className="xbake__p t-mono">{p.label}{running.leftMs ? ' · 剩余 ' + X.fmtLeft(running.leftMs) : ''}</span>
              <span className="xbake__p">在这台电脑上烘焙，关掉这个窗口也会继续。烘完再点导出。</span>
              <span className="xbake__acts"><Btn size="s" variant="secondary" onClick={stop}>停止烘焙</Btn></span>
            </R.Content>
          </R.InlineAlert>
        </div>
      );
    }
    if (finished) {
      return <div className="xnote xbake__ok"><Ic n="check" className="ic--14" />代码画面已烘焙 · 可以导出了</div>;
    }
    if (!items.length) return null;
    return (
      <div className="xbake">
        <R.InlineAlert variant="negative">
          <R.Heading>有内容导不出来</R.Heading>
          <R.Content>
            <ul className="xbake__list"><li>{X.unbakedLine(items.length)}</li></ul>
            <span className="xbake__p">代码画面在预览里是实时画的，导出要用烘焙好的视频。烘焙在这台电脑上进行，烘完再导出；跳过的话导出的视频里没有这些画面。</span>
            <span className="xbake__acts">
              <Btn size="s" variant="accent" onClick={bake}>烘焙这些画面</Btn>
              <Btn size="s" variant="secondary" onClick={onSkip}>跳过它们再导出</Btn>
            </span>
          </R.Content>
        </R.InlineAlert>
      </div>
    );
  }

  Object.assign(window, {useBakeRunner, useUnbaked, ExportBakeAlert});
})();
