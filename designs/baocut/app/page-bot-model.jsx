/* bot 输入框里选 Agent、模型和强度（docs/design/bots/bots-design.md §4.6、§11.3～§11.5）—— 只在 App 入口加载。
   在哪个会话里选，换的就是哪个会话的：bot 的对话换协调者（BotMainPick），任务的回复框只换这一件（BotTaskPick），
   「添加 bot」页定新 bot 的两份（BotNewPick）。菜单都是普通会话那枚两级菜单（agent-picker.jsx），规则在 model-bots.js。 */
(function () {
  const BOTS = window.BC_BOTS;

  /** 一份设置一枚 chip。`now` 是解析出来的那份；选了给 onPick(patch)，跟随给 onPick(null)。 */
  function ChoicePick({now, follow, onPick, ...rest}) {
    const at = now.harness && now.harness.id;
    return <window.ProviderModelPicker withEffort sel={{harness: at, model: now.model, effort: now.effort}} warning={BOTS.problemText(now.problem)}
      follow={{...follow, onPick: () => onPick(null)}}
      // 在别家的模型页里只点了强度，也算换成那一家
      onChange={(patch, seen) => onPick(patch.harness || !at || seen === at ? patch : {harness: seen, model: null, ...patch})} {...rest} />;
  }

  /** 「跟随默认」那一行，写出现在的默认是哪个。 */
  const followDefault = (now, env) => {
    const base = BOTS.resolveChoice(null, env);
    return {on: now.kind === 'default', tag: true, h: base.harness, label: '跟随默认', sub: `${BOTS.nowText(base)}，改了默认也跟着变`};
  };

  /** bot 对话的输入框：换协调者。新任务用什么另写一行，点它去 bot 设置里改。`channel` 可以是还没建出来的内置 bot。 */
  function BotMainPick({channel, def, started, compact}) {
    const app = useApp();
    const env = window.useBotEnv();
    const {coordinator, threads} = BOTS.resolveAgents(channel.agents, env);
    const pick = patch => {
      const agents = BOTS.pickAgents(channel.agents, ['coordinator'], patch, env);
      if (channel.id) window.BOT_ACTIONS.update(channel.id, {agents}); else window.BOT_ACTIONS.ensure(def, {agents});
      if (started) app.toast('已换，从下一句起用');
    };
    return <ChoicePick now={coordinator} follow={followDefault(coordinator, env)} onPick={pick} compact={compact}
      note="接你的话、分派任务都用它，选快一点的就够"
      more={{icon: threads.problem ? 'alert' : 'agent', label: '新任务用什么…', sub: BOTS.nowText(threads),
        onPick: () => window.openBotDialog({kind: 'settings', ...(channel.id ? {channelId: channel.id} : {definitionId: def.id}), section: 'agents'})}} />;
  }

  /** 任务的回复框：只换这一件，bot 的设置和别的任务不变。 */
  function BotTaskPick({item, compact}) {
    const app = useApp();
    const env = window.useBotEnv();
    const channel = window.useBot().channels.find(c => c.id === item.channelId);
    if (!channel) return null;
    const base = BOTS.resolveAgents(channel.agents, env).threads;
    const pick = patch => {
      window.BOT_ACTIONS.switchTask(item.id, patch, env);
      app.toast(item.status === 'active' && item.active && item.active.state === 'working' ? '已换，只管这个任务。手上这一轮做完后起用' : '已换，只管这个任务');
    };
    return <ChoicePick now={BOTS.resolveTask(item, channel.agents, env)} onPick={pick} compact={compact} note="只换这个任务的"
      follow={{on: BOTS.followsBot(item, channel.agents, env), h: base.harness, label: '跟随这个 bot', sub: `新任务的设置，${BOTS.nowText(base)}`}} />;
  }

  /** 「添加 bot」页：定新 bot 的两份，一次选好；想分开设去「自己填」或建好后的设置。`agents` 没碰过是 null。 */
  function BotNewPick({agents, onChange, compact}) {
    const env = window.useBotEnv();
    const now = BOTS.resolveAgents(agents, env).threads;
    return <ChoicePick now={now} follow={followDefault(now, env)} compact={compact} popDir="down" note="接你的话和动手做都用它，建好后可以分开换"
      onPick={patch => onChange(patch ? BOTS.pickAgents(agents, ['coordinator', 'threads'], patch, env) : null)} />;
  }

  Object.assign(window, {BotMainPick, BotTaskPick, BotNewPick});
})();
