/* Issue 149 proposal: task facts are separate from the dispatch tool result. */
(function () {
  const OUTCOMES = new Set(['completed', 'failed', 'stopped']);
  function status(task) {
    if (OUTCOMES.has(task.outcome)) return task.outcome;
    if (task.progressReported === true && task.progressState === 'running') return 'running';
    return task.dispatched === true ? 'waiting' : 'unknown';
  }
  function project(tasks, conversationId) {
    if (!conversationId || !Array.isArray(tasks)) return [];
    const records = new Map();
    for (const task of tasks) {
      if (!task || task.conversationId !== conversationId || typeof task.id !== 'string' || !task.id) continue;
      const steps = Array.isArray(task.steps) ? task.steps.filter(step => step?.kind === 'tool' && !step.private) : [];
      records.set(task.id, {...task, state: status(task), steps});
    }
    return [...records.values()];
  }
  window.BC_SUBAGENTS = {status, project};
})();
