/* 总览页（docs/design/bots/bots-design.md §7.2，地址 #/bots/all）—— 只在 App 入口加载，从侧栏「Bots」段头的列表按钮进来。
   把所有没归档的 bot 的任务放在一处看：等你处理、已停下、进行中、最近完成（分组与顺序在 model-bots.js 的 overview）。
   这里只看和跳转：点一行打开那个 bot、右栏是这件任务，回答与授权都在那里一件件做，没有「全部同意」；只有上次退出时
   被打断的能一次接着做。做完与待审阅的带上产物，多了只列前几个。 */
(function () {
  const {useState} = React;
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;
  const OUTPUTS_SHOWN = 3;

  function OverviewRow({item, channel, group}) {
    const app = useApp();
    const {items} = window.useBot();
    const status = B.statusOf(item);
    const route = {r: 'bot', id: channel.id, task: item.id};
    const {icon, color} = B.channelLook(channel);
    const at = (item.resolution && item.resolution.at) || item.updatedAt;
    const time = at ? window.BC_AGENT.agoLabel((Date.now() - at) / 60000) : null;
    const next = group === 'done' ? null : B.nextLine(item, items);
    const outputs = group === 'waiting' || group === 'done' ? (item.outputs || []).map((output, n) => ({output, n})) : [];
    const more = outputs.length - OUTPUTS_SHOWN;
    return <li className="bot-overview__row">
      <button type="button" className="bot-overview__main" onClick={() => app.go(route)}
        aria-label={[item.title, status.label, channel.name, next].filter(Boolean).join('，')}>
        <window.BotStatusIcon statusKey={status.key} chip />
        <span className="bot-overview__text">
          <span className="bot-overview__title"><window.BotTaskTitle item={item} /></span>
          <span className="bot-overview__sub">
            <span className="bot-overview__bot"><window.BotGlyph icon={icon} color={color} />{channel.name}</span>
            {next ? <span className="bot-overview__next">{next}</span> : null}
          </span>
        </span>
        {time ? <span className="bot-overview__time">{time}</span> : null}
      </button>
      {outputs.length ? <div className="bot-overview__outputs">
        {outputs.slice(0, OUTPUTS_SHOWN).map(({output, n}) =>
          <window.BotOutputLink key={n} output={output} onOpen={() => app.go({...route, out: String(n)})} />)}
        {more > 0 ? <button type="button" className="bot-overview__more" onClick={() => app.go(route)}>{`还有 ${more} 个`}</button> : null}
      </div> : null}
    </li>;
  }

  function BotOverviewPage() {
    const app = useApp();
    const R = window.RSP;
    const bot = window.useBot();
    const [now] = useState(() => Date.now());
    const groups = BOTS.overview({...bot, now});
    const items = groups.flatMap(g => g.rows.map(r => r.item));
    return <div className="bot-overview bc-scroll"><div className="bot-overview__inner">
      <header className="bot-overview__head">
        <h1>全部 bot 的任务</h1>
        <p>所有 bot 正在做的和刚做完的。</p>
      </header>
      <window.BotInterrupted items={items} />
      {groups.length ? groups.map(g => <section key={g.key} className="bot-overview__group" aria-labelledby={`bot-overview-${g.key}`}>
        <h2 id={`bot-overview-${g.key}`}>{g.label}<span className="bot-section__count">{g.rows.length}</span></h2>
        <ul className="bot-overview__list">{g.rows.map(r => <OverviewRow key={r.item.id} group={g.key} {...r} />)}</ul>
      </section>) : <div className="bot-overview__empty">
        <p>还没有任务。跟哪个 bot 说要做什么，进展和结果都会列在这里。</p>
        <R.Button variant="secondary" onPress={() => app.go({r: 'bot'})}>去通用助手</R.Button>
      </div>}
    </div></div>;
  }

  Object.assign(window, {BotOverviewPage});
})();
