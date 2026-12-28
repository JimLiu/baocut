/* 智能体放在后台的命令（产品设计 §3.2.3「后台命令」，参考 paseo；只在 App 入口加载）。

   有还在跑的后台命令时，输入框上方一行「后台命令 · 2 · 预览服务」，在子智能体下面、待办上面。点开一行一个：名字、命令原文、
   跑了多久，能单独停的有「停止」（只停这一项，不影响正在跑的回合）。回合结束后照样留着，全部结束就不出；默认收起，换会话时
   收起（输入框给它 key）。不放动画，只有时间每秒跳。名字与那一行的算法在 model-agent-background.js。 */
(function () {
  const {useEffect, useState} = React;
  const B = window.BC_AGENT_BACKGROUND;
  const TURN = window.BC_AGENT_TURN;

  /** 跑了多久：只有它自己每秒重渲。`ago` 是演示数据里打开原型时已跑的秒数。 */
  function Clock({ago}) {
    const [start] = useState(() => Date.now() - (ago || 0) * 1000);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
    return <span className="abg__time">{TURN.formatElapsed(now - start)}</span>;
  }

  function AgentBackgroundDock({sess, onChange}) {
    const app = useApp();
    const list = B.items(sess);
    if (!list.length) return null;
    const stop = (item) => {
      onChange({backgroundWork: B.without(list, item.id)});
      app.toast(`已停止「${B.title(item)}」`);
    };
    return (
      <div className="abg" role="region" aria-label="后台命令">
        <BCDisclosure className="abg__dis" title={<span className="abg__head">
          <span className="abg__k">后台命令</span><span className="abg__sum">{B.line(list)}</span>
        </span>}>
          <ul className="abg__list">
            {list.map((item) => {
              const title = B.title(item);
              const command = B.commandLine(item);
              return <li key={item.id} className="abg__it">
                <span className="abg__main">
                  <span className="abg__tx" title={title}>{title}</span>
                  {command ? <code className="abg__cmd" title={command}>{command}</code> : null}
                </span>
                <Clock ago={item.ago} />
                {item.canStop ? <Btn variant="quiet" size="s" aria-label={`停止：${title}`} onClick={() => stop(item)}>停止</Btn> : null}
              </li>;
            })}
          </ul>
        </BCDisclosure>
      </div>
    );
  }

  Object.assign(window, {AgentBackgroundDock});
})();
