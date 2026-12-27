/* bot 的开场页（docs/design/bots/bots-design.md §4.6、§10.3、§11.3）—— 只在 App 入口加载。对话还是空的时候占着中间栏：
   名称与一句话介绍、能给它什么、起手提示、译成什么语言、用的是哪个模型，以及还没准备好的东西。没准备好也能直接发消息。 */
(function () {
  const BOTS = window.BC_BOTS;
  /** 自己建的 bot 不挑输入。 */
  const ANY_INPUT = ['text', 'url', 'media'];

  /** 没准备好的一项：标题、说明与一个能点的按钮；要付费的只说明，不用先处理。 */
  function BotNeedRow({item}) {
    const app = useApp();
    const R = window.RSP;
    const paid = item.state === 'paid';
    return <li className="bot-need">
      <span className={cx('bot-need__icon', !paid && 'is-missing')} aria-hidden="true">{paid ? <R.Icons.InfoCircle /> : <R.Icons.AlertTriangle />}</span>
      <span className="bot-need__text"><b>{item.title}</b><span>{item.detail}</span></span>
      {item.action ? <R.Button size="S" variant="secondary" onPress={() => window.fixBotNeed(app, item.kind, item.action.id)}>{item.action.label}</R.Button> : null}
    </li>;
  }

  /** 译成什么：没选过就是界面语言。改了算改设置，没用过的内置 bot 会先建出来（§6.3）。 */
  function BotLanguageRow({channel, def}) {
    const app = useApp();
    const language = window.botOutputLanguage(app, channel);
    const set = code => {
      const settings = {...channel.settings, outputLanguage: code || ''};
      if (channel.id) window.BOT_ACTIONS.update(channel.id, {settings}); else window.BOT_ACTIONS.ensure(def, {settings});
    };
    return <div className="bot-intro__lang">
      <span>{def && def.id === 'subtitle-translate' ? '译成' : '输出语言'}</span>
      <div className="bot-intro__lang-box"><LanguageCombobox label="输出语言" value={language.code} onChange={set} /></div>
      {language.follows ? <span className="bot-intro__quiet">跟随界面语言</span> : null}
    </div>;
  }

  function BotIntro({channel, def, agents, onFill}) {
    const R = window.RSP;
    const bot = window.useBot();
    // 归档的只读、没启用的先启用：只剩名字、它做什么和接受什么，起手提示、模型与准备情况等能用了再说
    const live = !channel.archived && (!def || BOTS.isEnabled(def, bot));
    const line = live ? BOTS.modelLine(agents) : null;
    const needs = live ? BOTS.unready(BOTS.readiness(def, {agents, setup: bot.setup})) : [];
    const target = channel.id ? {channelId: channel.id} : {definitionId: def.id};
    const summary = def ? def.summary : BOTS.firstLine(channel.purpose) || '没有写说明，什么都能做。';
    const {color} = window.BC_BOT.channelLook(channel);
    return <div className="bot-intro bc-scroll"><div className="bot-intro__inner">
      <span className={cx('bot-intro__glyph', color && `bot-hue bot-hue--${color}`)} aria-hidden="true"><window.BotChannelGlyph channel={channel} /></span>
      <h2 className="bot-intro__name">{channel.name}</h2>
      <p className="bot-intro__summary">{summary}</p>
      {channel.archived ? null : <p className="bot-intro__hint">{`${BOTS.acceptsHint(def ? def.accepts : ANY_INPUT)}。费时的活在后台做，做好在这里告诉你。`}</p>}
      {live && def && def.starters.length ? <div className="bot-intro__starters" role="group" aria-label="起手提示">
        {def.starters.map(text => <R.Button key={text} size="S" variant="secondary" fillStyle="outline" onPress={() => onFill(text)}>{text}</R.Button>)}
      </div> : null}
      {live && def && def.asksOutputLanguage ? <BotLanguageRow channel={channel} def={def} /> : null}
      {line ? <div className="bot-intro__model">
        <span>{line}</span>
        <R.ActionButton size="S" onPress={() => window.openBotDialog({kind: 'settings', ...target, section: 'agents'})}>更改模型</R.ActionButton>
      </div> : null}
      {needs.length ? <section className="bot-intro__needs" aria-label="还差这些">
        <h3>{needs.some(n => n.state === 'missing') ? '还差这些，用到时再弄也行' : '用之前知道一下'}</h3>
        <ul>{needs.map(n => <BotNeedRow key={n.kind} item={n} />)}</ul>
      </section> : null}
    </div></div>;
  }

  Object.assign(window, {BotIntro});
})();
