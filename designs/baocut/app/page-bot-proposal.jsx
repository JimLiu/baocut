/* 新 bot 的草稿卡（docs/design/bots/bots-design.md §5.3、§11.4）—— 只在 App 入口加载，由 bot 的对话画（page-bot-channel.jsx 的 BotTimeline）。
   在对话里说要一个 bot，它起草，用户看过说明全文、点「建立」才建；内置的就能做时，卡上是那个内置 bot。
   已经点过或作废的缩成一行。起草与改草稿的规则在 model-bot-create.js，建立在 page-bot-store.jsx 的 acceptProposal。 */
(function () {
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;

  /** 点过的、作废的：一行字，建好的还能打开。 */
  function BotProposalDone({look, text, route}) {
    const app = useApp();
    const R = window.RSP;
    return <div className="bot-proposal-done">
      <window.BotGlyph icon={look.icon} color={look.color} /><span className="bot-proposal-done__text">{text}</span>
      {route ? <R.ActionButton isQuiet size="S" onPress={() => app.go(route)}><R.Icons.OpenIn /><R.Text>打开</R.Text></R.ActionButton> : null}
    </div>;
  }

  function BotProposalFrame({kicker, look, name, children, actions}) {
    return <section className="bot-proposal" aria-label={`${kicker}：${name}`}>
      <div className="bot-proposal__head">
        <span className={cx('bot-proposal__glyph', look.color && `bot-hue bot-hue--${look.color}`)} aria-hidden="true"><window.BotGlyph icon={look.icon} color={look.color} /></span>
        <div className="bot-proposal__title"><span className="bot-proposal__kicker">{kicker}</span><h3>{name}</h3></div>
      </div>
      {children}
      {actions ? <div className="bot-proposal__actions">{actions}</div> : null}
    </section>;
  }

  /** 一份草稿：说明是全文，长了在框里滚；模型写明是跟随默认还是用户选的，在哪里改。 */
  function BotDraftCard({card, channelId, locked}) {
    const app = useApp();
    const R = window.RSP;
    const bot = window.useBot();
    const env = window.useBotEnv();
    const p = card.proposal;
    if (card.status !== 'pending') {
      const made = card.resultId ? bot.channels.find(c => c.id === card.resultId) : null;
      const text = made ? `已建立「${made.name}」` : card.status === 'accepted' ? `建过「${p.name}」，后来删除了`
        : card.status === 'declined' ? `没有建「${p.name}」` : `「${p.name}」的这份草稿作废了，看后面的`;
      return <BotProposalDone look={made ? B.channelLook(made) : p} text={text} route={made ? {r: 'bot', id: made.id} : null} />;
    }
    const create = () => {
      const made = window.BOT_ACTIONS.acceptProposal(channelId, card.id);
      app.go({r: 'bot', id: made.id});
      app.toast(`已建立「${made.name}」`, 'positive');
    };
    return <BotProposalFrame kicker="新 bot 的草稿" look={p} name={p.name} actions={locked ? null : <>
      <R.Button size="S" variant="accent" onPress={create}>建立</R.Button>
      <R.Button size="S" variant="secondary" onPress={() => window.openBotDialog({kind: 'new', proposal: {channelId, card}, agents: card.agents})}>先改再建</R.Button>
      <R.Button size="S" variant="secondary" fillStyle="outline" onPress={() => window.BOT_ACTIONS.declineProposal(channelId, card.id)}>不用了</R.Button>
    </>}>
      <div className="bot-proposal__purpose bc-scroll" role="region" aria-label="说明全文" tabIndex={0}>{p.purpose}</div>
      <p className="bot-proposal__note">{BOTS.draftModelLine(card.agents, env, '建好后')}</p>
    </BotProposalFrame>;
  }

  const DEFINITION = {
    off: {kicker: '内置 bot', action: '启用'},
    on: {kicker: '你已经有的 bot', action: '打开'},
    archived: {kicker: '你归档过的 bot', action: '恢复'},
  };
  /** 内置的就能做：没启用的启用，在用的打开，归档的恢复；旁边留「还是新建一个」。选过的模型只给还没启用的用，已经有的不替用户改，卡上写明。 */
  function BotDefinitionCard({card, channelId, locked}) {
    const app = useApp();
    const R = window.RSP;
    const bot = window.useBot();
    const env = window.useBotEnv();
    const {def, channel, state} = BOTS.catalog(bot).find(c => c.def.id === card.proposal.definitionId);
    const look = channel ? B.channelLook(channel) : def;
    const name = channel ? channel.name : def.name;
    const route = channel ? {r: 'bot', id: channel.id} : {r: 'bot', def: def.id};
    if (card.status !== 'pending') {
      const text = card.status === 'accepted' ? `「${name}」${{on: '已启用', off: '现在没有启用', archived: '已归档'}[state]}` : card.status === 'declined' ? `没有用「${name}」` : `没有用「${name}」，看后面的草稿`;
      return <BotProposalDone look={look} text={text} route={card.status === 'accepted' ? route : null} />;
    }
    const use = () => {
      window.BOT_ACTIONS.acceptProposal(channelId, card.id, {resultId: def.id});
      if (state === 'off') { window.enableBot(app, def, card.agents); return; }
      if (state === 'archived') { window.BOT_ACTIONS.setArchived(channel.id, false); app.toast(`已恢复「${name}」`); }
      app.go(route);
    };
    const {kicker, action} = DEFINITION[state];
    const note = state === 'off' ? BOTS.draftModelLine(card.agents, env, '启用后')
      : card.agents ? `你选的模型不会改动它，它现在${BOTS.describeAgents(BOTS.resolveAgents(channel && channel.agents, env))}。` : null;
    return <BotProposalFrame kicker={kicker} look={look} name={name} actions={locked ? null : <>
      <R.Button size="S" variant="accent" onPress={use}>{action}</R.Button>
      <R.Button size="S" variant="secondary" onPress={() => window.BOT_ACTIONS.draftAnother(channelId, card)}>还是新建一个</R.Button>
    </>}>
      <p className="bot-proposal__summary">{def.summary}</p>
      {note ? <p className="bot-proposal__note">{note}</p> : null}
    </BotProposalFrame>;
  }

  /** 归档的 bot 只能看：卡还在，按钮收起。 */
  function BotProposalCard({card, channelId}) {
    const {channels} = window.useBot();
    const locked = !!(channels.find(c => c.id === channelId) || {}).archived;
    const Card = card.proposal.type === 'definition' ? BotDefinitionCard : BotDraftCard;
    return <Card card={card} channelId={channelId} locked={locked} />;
  }

  Object.assign(window, {BotProposalCard});
})();
