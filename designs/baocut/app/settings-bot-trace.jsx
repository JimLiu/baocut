/* 设置 › 诊断里的 Bot 一节（docs/design/bot-mode/bot-mode-requirements.md 的 BOT-NF-09）—— 只在 App 入口加载。
   选一个 bot、一个任务，看每一次状态变化与原因、报告有没有送到、自动建议跑了什么、哪次换了上下文；只读。 */
(function () {
  const {useState} = React;
  const B = window.BC_BOT;
  const ago = at => window.BC_AGENT.agoLabel((Date.now() - at) / 60000);

  function Block({title, rows}) {
    return <div className="bot-trace__block">
      <h3 className="bot-detail__block-title">{title}</h3>
      {rows.length ? <ul className="bot-trace__list">{rows.map((r, i) => <li key={i}>
        <span className="bot-detail__muted">{ago(r.at)}</span><span>{r.text}</span>{r.note ? <span className="bot-detail__muted">{r.note}</span> : null}
      </li>)}</ul> : <p className="bot-detail__muted">没有</p>}
    </div>;
  }

  function BotTraceSection() {
    const R = window.RSP;
    const {channels, items} = window.useBot();
    const [botId, setBot] = useState(channels[0] ? channels[0].id : null);
    const [itemId, setItem] = useState(null);
    const mine = items.filter(i => i.channelId === botId);
    const item = mine.find(i => i.id === itemId) || null;
    const changes = item ? [{at: item.updatedAt, text: `进行中 → ${B.statusOf(item).label}`, note: item.status === 'resolved' ? '你标记完成' : '智能体'}] : [];
    const reports = item ? item.outputs.map(o => ({at: o.at || item.updatedAt, text: `交出「${o.label}」`, note: '已送到'})) : [];
    const runs = botId ? [{at: Date.now() - 50 * 60000, text: '任务完成', note: '写出 3 条，留下 2 条'}, {at: Date.now() - 26 * 3600000, text: '手动', note: '没有运行：今天的额度用完了'}] : [];
    return <section className="bot-trace" aria-label="Bot">
      <div className="t-title">Bot</div>
      <p className="t-detail-xs">按任务查每一次状态变化、报告和自动运行。</p>
      {channels.length ? <>
        <div className="bot-trace__pickers">
          <R.Picker label="Bot" size="S" selectedKey={botId} onSelectionChange={k => { setBot(String(k)); setItem(null); }}>
            {channels.map(c => <R.PickerItem key={c.id} id={c.id}>{c.name}</R.PickerItem>)}
          </R.Picker>
          <R.Picker label="任务" size="S" placeholder="选一个任务" isDisabled={!mine.length} selectedKey={itemId} onSelectionChange={k => setItem(String(k))}>
            {mine.map(i => <R.PickerItem key={i.id} id={i.id}>{i.title}</R.PickerItem>)}
          </R.Picker>
        </div>
        {item ? <><Block title="状态变化" rows={changes} /><Block title="报告" rows={reports} /></> : null}
        <Block title="自动建议" rows={runs} />
        <Block title="换上下文" rows={[]} />
      </> : <p className="bot-detail__muted">还没有 bot</p>}
    </section>;
  }

  Object.assign(window, {BotTraceSection});
})();
