/* Issue 149 prototype proposal; no driver or task-control API is called. */
(function () {
  const {useState} = React;
  const R = window.RSP, S = window.BC_SUBAGENTS;
  function SubagentInspector({entry}) {
    const [open, setOpen] = useState(false);
    const [selected, select] = useState(null);
    const [expanded, expand] = useState(null);
    const {M, configure} = window.BC_SUBAGENT_COPY;
    configure(new URLSearchParams(window.location.search).get('subagentLocale') || document.documentElement.lang);
    const tasks = S.project(entry.delegations, entry.delegationScope);
    const task = tasks.find(item => item.id === selected) || tasks[0];
    if (!task) return null;
    return <>
      <R.ActionButton size="S" isQuiet onPress={() => setOpen(true)}>{M.open}</R.ActionButton>
      {open && <R.DialogContainer onDismiss={() => setOpen(false)}><R.Dialog size="L">
        {({close}) => <>
          <R.Heading slot="title">{M.title}</R.Heading>
          <R.Content>
            <p className="asub__scope">{M.scopeHint}</p>
            <div className="asub__layout">
              <R.RadioGroup aria-label={M.title} value={task.id} UNSAFE_className="asub__list"
                onChange={id => { select(id); expand(null); }}>
                {tasks.map(item => <R.Radio key={item.id} value={item.id} description={M[item.state]}>{item.title}</R.Radio>)}
              </R.RadioGroup>
              <article className="asub__detail" aria-label={task.title}>
                <h2>{task.title}</h2>
                <dl className="asub__facts"><dt>{M.taskStatus}</dt><dd>{M[task.state]}</dd>
                  <dt>{M.toolStatus}</dt><dd>{entry.status === 'done' ? M.launchReturned : M.unknown}</dd></dl>
                {task.state === 'waiting' && <p role="status">{M.waitingHint}</p>}
                <section><h3>{M.assignment}</h3><p>{task.description}</p></section>
                <section><h3>{M.activity}</h3>
                  {task.steps.length ? <ol className="asub__activity">{task.steps.map(step => <li key={step.id}>
                    <R.ActionButton isQuiet onPress={() => expand(expanded === step.id ? null : step.id)} aria-expanded={expanded === step.id}>
                      {step.title}
                    </R.ActionButton>
                    {expanded === step.id && <dl className="asub__step"><dt>{M.input}</dt><dd><pre tabIndex={0}>{step.input}</pre></dd>
                      <dt>{M.output}</dt><dd><pre tabIndex={0}>{step.output || M.emptyResult}</pre></dd></dl>}
                  </li>)}</ol> : <p>{M.emptyActivity}</p>}
                </section>
                <section><h3>{M.result}</h3><p>{task.result || task.error || M.emptyResult}</p></section>
              </article>
            </div>
          </R.Content>
          <R.ButtonGroup><R.Button variant="secondary" onPress={close}>{M.close}</R.Button></R.ButtonGroup>
        </>}
      </R.Dialog></R.DialogContainer>}
    </>;
  }
  Object.assign(window, {SubagentInspector});
})();
