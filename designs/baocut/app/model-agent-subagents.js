/* BaoCut 原型 — 子智能体（交给子智能体去做的一件事）里「算出来的东西」：window.BC_AGENT_SUBAGENTS。
   无 React、无 DOM，node --test 直接 require。只在 App 入口加载。

   一个子智能体就是那一步「子智能体」工具调用（`info.type === 'subAgent'`），它自己的状态与记录挂在这一步上：
   - `agent`：它自己的事实——`background`（在后台跑：交出它的那次调用当场返回，主智能体接着做别的）、
     `state`（run / done / failed / stopped，跟子智能体本身走，不跟交出它的那次调用走）、
     `startedAt`（开始的时刻，在跑时视图按它每秒算已用时间）、`took`（结束后的总用时）、`tokens`、`prompt`（交给它的话）、`result`（它交回来的结论）、`error`。
     没有 `agent` 的旧数据按那一步的状态算，和以前一样。
   - `substeps`：它自己的记录，按先后排：工具步骤（`role: 'tool'`，可省）与它说的话（`role: 'assistant'`）。
     步数只数工具步骤。

   界面三处读它（参考 paseo 的 subagents track 与 provider subagent pane）：
   - 步骤行（agent-steps.jsx）：状态、标签、行尾「查看」；
   - 输入框上方的「子智能体」一行（agent-subagents.jsx `AgentSubagentDock`）：有在跑的、或最近这一轮派过的才出现；
   - 功能区的子智能体标签（agent-subagents.jsx `WorkspaceSubagent`）：交给它的话 + 它的完整记录，只读，在跑时跟着长。 */
(function () {
  const STATES = ['run', 'done', 'failed', 'stopped'];
  const STATE_LABELS = {run: '运行中', done: '已完成', failed: '失败', stopped: '已停止'};

  function isSubagent(m) {
    return !!(m && m.role === 'tool' && m.info && m.info.type === 'subAgent');
  }

  /** 子智能体自己的状态。没有 `agent` 时按那一步的状态（旧数据、前台子智能体）。 */
  function state(m) {
    const own = m && m.agent && m.agent.state;
    if (STATES.includes(own)) return own;
    const s = m && m.status;
    if (s === 'run') return 'run';
    if (s === 'fail' || s === 'failed') return 'failed';
    if (s === 'stopped' || s === 'interrupted') return 'stopped';
    return 'done';
  }

  /** 它自己走的工具步骤（不含它说的话）。 */
  function steps(m) {
    return (m && Array.isArray(m.substeps) ? m.substeps : []).filter((s) => !s.role || s.role === 'tool');
  }

  /** 它的完整记录（话与步骤，按先后）。 */
  function transcript(m) {
    return m && Array.isArray(m.substeps) ? m.substeps.map((s) => (s.role ? s : {...s, role: 'tool'})) : [];
  }

  const background = (m) => !!(m && m.agent && m.agent.background);

  /** 在跑的已用毫秒：按 `agent.startedAt` 算；没有开始时刻时为 null（不写用时）。 */
  function elapsedMs(m, now) {
    const at = m && m.agent && m.agent.startedAt;
    return state(m) === 'run' && Number.isFinite(at) ? Math.max(0, now - at) : null;
  }

  /** 用时：在跑的用视图每秒给的已用毫秒（`elapsedMs`），结束的用 `agent.took`，再没有就用那一步的 `took`。 */
  function elapsedLabel(m, ms, format) {
    if (state(m) === 'run') return ms != null ? format(ms) : null;
    const took = (m.agent && m.agent.took) || (background(m) ? null : m.took);
    return took != null && took !== '' ? (typeof took === 'number' ? `${took}s` : String(took)) : null;
  }

  /** 1.2 万 tokens、8,400 tokens：中文界面按万计。 */
  function tokensLabel(n) {
    if (!(n > 0)) return null;
    if (n >= 10000) return `${(n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '')} 万 tokens`;
    return `${n.toLocaleString('en-US')} tokens`;
  }

  /**
   * 步骤行与列表行右侧的标签：类型、后台、步数、用时（在跑时跳）。`ms`：在跑时已用的毫秒，由视图每秒给。
   * 后台的那一步不写交出它的那次调用的用时（0.4s 是「已在后台启动」的用时，不是它干了多久）。
   */
  function meta(m, ms, format) {
    const out = [];
    if (m && m.info && m.info.agentType) out.push(m.info.agentType);
    if (background(m)) out.push('后台');
    const n = steps(m).length;
    if (n > 0) out.push(`${n} 步`);
    const time = elapsedLabel(m, ms, format);
    if (time) out.push(time);
    return out;
  }

  /** 子智能体此刻在做的事：最后一步是工具时写「类别 · 摘要」，是它说的话时取第一行。只在跑时有。 */
  function current(m, toolStep) {
    if (state(m) !== 'run') return '';
    const items = transcript(m);
    const last = items[items.length - 1];
    if (!last) return '刚开始';
    if (last.role === 'assistant') return firstLine(last.text);
    const step = toolStep(last);
    return [step.label, step.summary].filter(Boolean).join(' · ');
  }

  function firstLine(text) {
    return String(text || '').trim().split('\n')[0].replace(/\*\*/g, '').trim();
  }

  /** 输入框上方那一行展开后，每行描述下面的一句：在跑写它此刻在做的，失败写原因，结束写结论的第一行。 */
  function dockLine(m, toolStep) {
    const s = state(m);
    if (s === 'run') return current(m, toolStep);
    if (s === 'failed') return (m.agent && m.agent.error) || '失败';
    if (s === 'stopped') return '已停止';
    return firstLine(m.agent && m.agent.result) || '已完成';
  }

  /** 一条会话里的全部子智能体，按先后；`turn` 是它属于第几轮（从 0 数，一句用户消息到下一句之前）。 */
  function list(sess) {
    const out = [];
    let turn = -1;
    for (const m of (sess && sess.messages) || []) {
      if (m.role === 'user') turn++;
      if (isSubagent(m)) out.push({m, turn: Math.max(turn, 0)});
    }
    return out;
  }

  /** 输入框上方那一行列哪几个：还在跑的，加上最近这一轮派出的（结束了也留到下一句用户消息）。 */
  function dockRows(sess) {
    const latest = Math.max(((sess && sess.messages) || []).filter((m) => m.role === 'user').length - 1, 0);
    return list(sess).filter((x) => state(x.m) === 'run' || x.turn === latest).map((x) => x.m);
  }

  /** 各状态的个数。 */
  function counts(items) {
    const c = {run: 0, done: 0, failed: 0, stopped: 0};
    for (const m of items || []) c[state(m)]++;
    return c;
  }

  /**
   * 收起时的一行：「1 个在运行 · 构建 G1 打样镜头」「2 个在运行、1 个失败」「3 个都已完成」「2 个已完成、1 个失败」。
   * 只有一个在跑时带上它的事；停止的算进「已结束」。
   */
  function line(items) {
    const c = counts(items);
    const total = (items || []).length;
    if (!total) return '';
    if (c.run) {
      const parts = [`${c.run} 个在运行`];
      if (c.failed) parts.push(`${c.failed} 个失败`);
      const head = parts.join('、');
      const running = items.filter((m) => state(m) === 'run');
      return c.run === 1 ? `${head} · ${running[0].info.description || ''}`.replace(/ · $/, '') : head;
    }
    if (c.failed) {
      const rest = total - c.failed;
      return rest ? `${rest} 个已结束、${c.failed} 个失败` : `${c.failed} 个失败`;
    }
    if (c.stopped && !c.done) return total === 1 ? '已停止' : `${total} 个已停止`;
    return total === 1 ? '已完成' : `${total} 个都已结束`;
  }

  /** 在会话里找这一步。 */
  function find(sess, id) {
    return ((sess && sess.messages) || []).find((m) => m.id === id && isSubagent(m)) || null;
  }

  /** 功能区标签的名字：交给它的事；找不到时「子智能体」。 */
  function tabTitle(sess, id) {
    const m = find(sess, id);
    return (m && m.info.description) || '子智能体';
  }

  /**
   * 功能区里显示的消息：交给它的话放在最前（像一句用户消息），然后是它的记录；结束后把交回来的结论当作最后一句话。
   * 结论已经是记录里最后一句话时不重复。
   */
  function paneMessages(m) {
    const items = transcript(m).map((s) => ({...s, id: `${m.id}/${s.id}`}));
    const prompt = m.agent && m.agent.prompt;
    const head = prompt ? [{id: `${m.id}/prompt`, role: 'user', text: prompt}] : [];
    const result = m.agent && m.agent.result;
    const last = items[items.length - 1];
    const tail = result && state(m) === 'done' && !(last && last.role === 'assistant' && last.text === result)
      ? [{id: `${m.id}/result`, role: 'assistant', text: result}] : [];
    return [...head, ...items, ...tail];
  }

  /** 功能区头部状态词旁的说明：在跑「在后台运行」/「运行中」，失败带原因。 */
  function statusLine(m) {
    const s = state(m);
    if (s === 'run') return background(m) ? '在后台运行' : '运行中';
    if (s === 'failed') return (m.agent && m.agent.error) ? `失败 · ${m.agent.error}` : '失败';
    return STATE_LABELS[s];
  }

  window.BC_AGENT_SUBAGENTS = {
    STATE_LABELS, isSubagent, state, steps, transcript, background, elapsedMs, timeLabel: elapsedLabel, meta, tokensLabel, current, dockLine, list, dockRows, counts, line, find, tabTitle,
    paneMessages, statusLine,
  };
})();
