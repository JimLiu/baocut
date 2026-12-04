/* 子智能体（issue 149，参考 paseo 的 subagents track 与 subagent pane；只在 App 入口加载）。
   数与说法在 model-agent-subagents.js；会话线程里那一步的样子在 agent-steps.jsx。

   - 输入框上方一行（AgentSubagentDock，在待办上面）：有在跑的、或最近这一轮派过的才出现。收起时「子智能体 · 1 个在运行、1 个失败 ·
     构建 G1 打样镜头」，点开一行一个：状态标记、交给它的事、下面一句它此刻在做的（失败写原因、结束写结论第一行）、右边用时。
     点一行在功能区开它的标签。不放动画（会话输入框不放动画，product-design §3.2.2），在跑的只让用时每秒跳。
   - 功能区的子智能体标签（WorkspaceSubagent）：头部是交给它的事、状态与类型 · 模型 · 步数 · 用时 · tokens；
     下面是它的记录，只读，用会话线程同一套消息：交给它的话放在最前（像一句用户消息），然后它说的话与走的步骤，结束后是它交回的结论。
     在跑时末尾一个「正在工作 · 3:12」，记录跟着长、停在底部时跟到底。没有输入框：要改方向，在会话里对主智能体说。 */
(function () {
  const {useEffect, useRef} = React;
  const S = window.BC_AGENT_SUBAGENTS;
  const AG = window.BC_AGENT;
  const TURN = window.BC_AGENT_TURN;
  const MARK_ICON = {done: 'check', failed: 'alert', stopped: 'stop'};

  function Mark({state}) {
    return <span className={cx('asub__mk', `is-${state}`)} role="img" aria-label={S.STATE_LABELS[state]}>
      {MARK_ICON[state] ? <Ic n={MARK_ICON[state]} className="ic--14" /> : null}
    </span>;
  }

  function DockRow({m, onOpen}) {
    const state = S.state(m);
    const line = S.dockLine(m, TURN.toolStep);
    const time = state === 'run' ? null : S.timeLabel(m, null, TURN.formatElapsed);
    const what = m.info.description || '子智能体';
    const body = <>
      <Mark state={state} />
      <span className="asub__main">
        <span className="asub__tx">{what}</span>
        {line ? <span className="asub__now">{line}</span> : null}
      </span>
      {state === 'run' ? <window.AgentSubClock m={m} className="asub__time" /> : time ? <span className="asub__time">{time}</span> : null}
      {onOpen ? <Ic n="chevright" className="ic--14 asub__chev" /> : null}
    </>;
    return <li>
      {onOpen ? <BCAction className={cx('asub__it', `is-${state}`)} aria-label={`在功能区查看：${what}，${S.STATE_LABELS[state]}`} onClick={onOpen}>{body}</BCAction>
        : <div className={cx('asub__it', `is-${state}`)}>{body}</div>}
    </li>;
  }

  function AgentSubagentDock({sess}) {
    const app = useApp();
    const rows = S.dockRows(sess);
    if (!rows.length) return null;
    const open = app.openWorkspaceSubagent && sess.id ? (id) => app.openWorkspaceSubagent(id, sess.id) : null;
    return (
      <div className="asub" role="region" aria-label="子智能体">
        <BCDisclosure className="asub__dis" title={<span className="asub__head">
          <span className="asub__k">子智能体</span><span className="asub__sum">{S.line(rows)}</span>
        </span>}>
          <ul className="asub__list">
            {rows.map((m) => <DockRow key={m.id} m={m} onOpen={open ? () => open(m.id) : null} />)}
          </ul>
        </BCDisclosure>
      </div>
    );
  }

  /* ---------- 功能区的子智能体标签 ---------- */
  function WorkspaceSubagent({item, sess}) {
    const m = S.find(sess, item.id);
    const scroller = useRef(null);
    const following = useRef(true);
    const size = m ? S.transcript(m).length : 0;
    useEffect(() => {
      const el = scroller.current;
      if (el && following.current) el.scrollTop = el.scrollHeight;
    }, [item.id, size]);
    if (!m) return <div className="asubp asubp--gone"><p>这个子智能体已不在这条会话里。</p></div>;
    const state = S.state(m);
    const a = m.agent || {};
    const rows = AG.conversationRows(S.paneMessages(m));
    // 线程里的消息按会话在不在跑决定「在跑」的样子：这里跟子智能体自己走
    const scope = {...sess, status: state === 'run' ? 'running' : 'done'};
    // 在跑时状态词已经写了「在后台运行」，标签里不再重复「后台」
    const facts = [...S.meta(m, null, TURN.formatElapsed).filter((x) => !(state === 'run' && x === '后台')), a.model, S.tokensLabel(a.tokens)].filter(Boolean);
    return (
      <div className="asubp">
        <header className="asubp__hd">
          <Mark state={state} />
          <div className="asubp__ti">
            <h2 className="asubp__name">{m.info.description || '子智能体'}</h2>
            <div className="asubp__facts">
              <span className={cx('asubp__state', `is-${state}`)}>{S.statusLine(m)}</span>
              {facts.map((x) => <span key={x} className="asubp__fact">{x}</span>)}
              {state === 'run' ? <window.AgentSubClock m={m} className="asubp__fact" /> : null}
            </div>
          </div>
        </header>
        <div className="ath ath--compact asubp__th">
          <div className="ath__scroll bc-scroll" ref={scroller} onScroll={(e) => {
            const el = e.currentTarget; following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}>
            <div className="ath__list"><window.AgentSessionScope value={sess ? sess.id : null}>
              {rows.map((r, i) => <div key={r.id} className={cx('ath__row',
                `agap-${TURN.gapBetween(i ? TURN.rowKind(rows[i - 1]) : null, TURN.rowKind(r))}`)}>
                <window.AgentMessage m={r} sess={scope} />
              </div>)}
              {state === 'run' && Number.isFinite(a.startedAt) ? <window.AgentTurnFooter turn={{user: {startedAt: a.startedAt}}} live
                className={`agap-${TURN.gapBetween(rows.length ? TURN.rowKind(rows[rows.length - 1]) : null, 'footer')}`} /> : null}
            </window.AgentSessionScope></div>
          </div>
        </div>
        <p className="asubp__note">只读：这是子智能体自己的记录。要改方向，在会话里告诉主智能体。</p>
      </div>
    );
  }

  Object.assign(window, {AgentSubagentDock, WorkspaceSubagent});
})();
