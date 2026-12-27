/* 给 bot 新建周期任务（规则见 docs/design/bot-mode/bot-mode-requirements.md 的 BOT-MK-05）—— 只在 App 入口加载。
   从对话头「更多」打开，由 page-bot-dialogs.jsx 的 BotDialogs 挂出来。照会话的「定时运行」排（agent-schedule.jsx），
   目标固定是这个 bot：到点在这里建一条任务。 */
(function () {
  const {useState} = React;
  const SC = window.BC_AGENT_SCHEDULE;

  const CADENCES = [{k: 'hourly', label: '每小时'}, {k: 'daily', label: '每天'}, {k: 'weekly', label: '每周'}, {k: 'cron', label: '自定义'}];
  const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

  /**
   * 新建周期任务（BOT-MK-05 的自定义版）：名称、每次做什么、频率（每小时 / 每天 / 每周 / cron）与下一次、跑满次数就停。
   * 建好是任务面板「定时」里的一条。
   */
  function BotScheduleDialog({channel, onClose}) {
    const app = useApp();
    const R = window.RSP;
    const [d, setD] = useState({name: '', prompt: '', cadence: {type: 'weekly', days: [1], time: '09:00'}, limit: false, maxRuns: 5});
    const set = patch => setD(x => ({...x, ...patch}));
    const setC = patch => setD(x => ({...x, cadence: {...x.cadence, ...patch}}));
    const pick = type => set({cadence: type === 'hourly' ? {type, minute: 0} : type === 'weekly' ? {type, days: [1], time: d.cadence.time || '09:00'}
      : type === 'cron' ? {type, expr: SC.toCron(d.cadence)} : {type, time: d.cadence.time || '09:00'}});
    const data = {prompt: d.prompt, cadence: d.cadence, maxRuns: d.limit ? d.maxRuns : null};
    const error = SC.validate(data);
    const next = !SC.validate({...data, prompt: 'x'}) ? SC.nextRun(d.cadence, new Date()) : null;
    const save = close => {
      const name = d.name.trim() || d.prompt.trim().slice(0, 24);
      const every = SC.describe(d.cadence);
      const task = window.BOT_ACTIONS.schedule(channel.id, {title: name, every: d.limit ? `${every}，共 ${d.maxRuns} 次` : every, text: d.prompt.trim(),
        next: () => SC.nextRun(d.cadence, new Date()).getTime()});
      close();
      app.toast(`已建立「${name}」· ${every}`, 'positive', {label: '查看', run: () => app.go({r: 'bot', id: channel.id, task: task.id})});
    };
    return <R.DialogContainer onDismiss={onClose}>
      <R.Dialog size="M">
        {({close}) => <>
          <R.Heading slot="title">新建周期任务</R.Heading>
          <R.Content>
            <div className="asch-form">
              <R.TextField label="名称" description="不填就用这段话的开头" value={d.name} onChange={v => set({name: v})} />
              <R.TextArea label="每次做什么" value={d.prompt} onChange={v => set({prompt: v})} isRequired autoFocus
                description="到点时在这里建一条任务，交给智能体去做" />
              <div className="asch-field">
                <span className="asch-label">频率</span>
                <R.SegmentedControl aria-label="频率" selectedKey={d.cadence.type} onSelectionChange={k => pick(String(k))}>
                  {CADENCES.map(c => <R.SegmentedControlItem key={c.k} id={c.k}>{c.label}</R.SegmentedControlItem>)}
                </R.SegmentedControl>
                <div className="asch-cadence">
                  {d.cadence.type === 'hourly' ? <R.NumberField label="第几分" minValue={0} maxValue={59} value={d.cadence.minute} onChange={v => setC({minute: v || 0})} /> : null}
                  {d.cadence.type === 'weekly' ? <R.ToggleButtonGroup aria-label="星期几" selectionMode="multiple" size="S"
                    selectedKeys={(d.cadence.days || []).map(String)} onSelectionChange={keys => setC({days: [...keys].map(Number)})}>
                    {WEEK_ORDER.map(n => <R.ToggleButton key={n} id={String(n)}>{`周${SC.WEEKDAYS[n]}`}</R.ToggleButton>)}
                  </R.ToggleButtonGroup> : null}
                  {d.cadence.type === 'daily' || d.cadence.type === 'weekly'
                    ? <R.TextField label="时刻" value={d.cadence.time} onChange={v => setC({time: v})} UNSAFE_className="asch-time" /> : null}
                  {d.cadence.type === 'cron' ? <R.TextField label="cron 表达式" value={d.cadence.expr} onChange={v => setC({expr: v})}
                    description="五段：分 时 日 月 周，按本机时区" UNSAFE_className="asch-cron" /> : null}
                </div>
                <p className="t-detail">{next ? `${SC.describe(d.cadence)} · 下一次：${SC.whenLabel(next, new Date())}` : error && error !== '写一段每次要发的话' ? error : '没有下一次'}</p>
              </div>
              <div className="asch-field">
                <span className="asch-label">发给</span>
                <span className="bot-settings__target">{`每次在「${channel.name}」里建一条任务`}</span>
              </div>
              <div className="asch-limit">
                <R.Checkbox isSelected={d.limit} onChange={v => set({limit: v})}>跑满次数就停</R.Checkbox>
                {d.limit ? <R.NumberField aria-label="最多运行次数" minValue={1} value={d.maxRuns} onChange={v => set({maxRuns: v})} UNSAFE_className="asch-max" /> : null}
              </div>
              <p className="asch-note t-detail">BaoCut 开着才会跑；没开着时错过的不补跑。bot 归档后暂停，恢复后要你手动继续。</p>
            </div>
          </R.Content>
          <R.ButtonGroup>
            <R.Button variant="secondary" onPress={close}>取消</R.Button>
            <R.Button variant="accent" isDisabled={!!error} onPress={() => save(close)}>建立</R.Button>
          </R.ButtonGroup>
        </>}
      </R.Dialog>
    </R.DialogContainer>;
  }

  Object.assign(window, {BotScheduleDialog});
})();
