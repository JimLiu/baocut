/* 「添加 bot」页（docs/design/bots/bots-design.md §11.4，地址 #/bots/new）—— 只在 App 入口加载，由侧栏「Bots」段的最后一行与段头的加号打开。
   最上面说一句想要什么样的，选好它用的 Agent 和模型（不选就跟随默认），默认 bot 在对话里起草，看过再点「建立」（page-bot-proposal.jsx）；想自己写的点「自己填」。
   下面是内置的场景 bot（默认 bot 总在，不列）：没启用的可以直接启用，或者先改再启用；用着的能打开，归档的能恢复。
   名字是链接，没启用的点进去先看它做什么、接受什么。清单与状态在 model-bots.js 的 catalog。 */
(function () {
  const {useRef, useState} = React;
  const IA = window.BC_APP_IA;
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;

  function BotCatalogRow({def, state, channel}) {
    const app = useApp();
    const R = window.RSP;
    const shown = channel || def;
    const {icon, color} = channel ? B.channelLook(channel) : def;
    const route = channel ? {r: 'bot', id: channel.id} : {r: 'bot', def: def.id};
    const restore = () => { window.BOT_ACTIONS.setArchived(channel.id, false); app.go(route); app.toast(`已恢复「${channel.name}」`); };
    return <li className="bot-catalog__row">
      <span className={cx('bot-catalog__glyph', color && `bot-hue bot-hue--${color}`)} aria-hidden="true"><window.BotGlyph icon={icon} color={color} /></span>
      <span className="bot-catalog__text">
        <a className="bot-catalog__name" href={IA.hrefFor(route)}>{shown.name}</a>
        <span>{def.summary}</span>
      </span>
      <span className="bot-catalog__actions">
        {state === 'off' ? <>
          <R.ActionButton isQuiet size="S" aria-label={`先改再启用「${def.name}」`} onPress={() => window.openBotDialog({kind: 'enable', definitionId: def.id})}>先改再启用</R.ActionButton>
          <R.Button size="S" variant="secondary" aria-label={`启用「${def.name}」`} onPress={() => window.enableBot(app, def)}>启用</R.Button>
        </> : state === 'archived' ? <>
          <span className="bot-catalog__state">已归档</span>
          <R.Button size="S" variant="secondary" aria-label={`恢复「${shown.name}」`} onPress={restore}>恢复</R.Button>
        </> : <>
          <span className="bot-catalog__state"><R.Icons.Checkmark />已启用</span>
          <R.ActionButton isQuiet size="S" aria-label={`打开「${shown.name}」`} onPress={() => app.go(route)}>打开</R.ActionButton>
        </>}
      </span>
    </li>;
  }

  const EXAMPLES = ['每周把我的播客切成 3 条竖屏短片，标题用疑问句', '把英文课程做成中文字幕，术语保留英文', '给产品视频写标题和简介，语气轻松一点'];

  /**
   * 说一句想要什么样的：发到默认 bot 的对话里，由它起草。例子点了填进输入框，不自动发。
   * 默认 bot 的 Agent 用不了时没人起草：输入框停用并说明，自己填和启用内置的照样可以。
   */
  function BotAskForm() {
    const app = useApp();
    const R = window.RSP;
    const bot = window.useBot();
    const env = window.useBotEnv();
    const input = useRef(null);
    const [text, setText] = useState('');
    // 新 bot 用的 Agent 和模型，不是起草的那个；没碰过是 null，跟随默认，不写死
    const [agents, setAgents] = useState(null);
    const box = useRef(null);
    const narrow = window.useComposerNarrow(box);
    const def = BOTS.definition('general');
    const {channel} = BOTS.resolveRoute({def: def.id}, bot);
    const problem = BOTS.problemText(BOTS.resolveAgents(channel ? channel.agents : BOTS.DEFAULT_AGENTS, env).coordinator.problem);
    const name = channel ? channel.name : def.name;
    const send = () => {
      const {id} = window.BOT_ACTIONS.ensure(def);
      window.BOT_ACTIONS.send(id, {text: window.BC_BOT_CREATE.ask(text), agents});
      app.go({r: 'bot', id});
    };
    const fill = example => { setText(example); setTimeout(() => input.current && input.current.focus(), 0); };
    const label = '说说你想要一个什么样的 bot';
    return <section className="bot-catalog__group" aria-labelledby="bot-catalog-ask">
      <h2 id="bot-catalog-ask">{label}</h2>
      {problem ? <div className="bot-notice bot-notice--problem" role="status"><R.Icons.AlertTriangle />
        <span className="bot-notice__text">{`替你起草的 Agent 现在用不了：${problem}。可以先自己填，或启用内置的`}</span>
        <span className="bot-notice__actions"><R.Button size="S" variant="secondary" onPress={() => window.openBotDialog({kind: 'settings', ...(channel ? {channelId: channel.id} : {definitionId: def.id}), section: 'agents'})}>打开 bot 设置</R.Button></span>
      </div> : null}
      <div ref={box} className="bc-ai-home">
        <PromptField inputRef={input} onSubmit={send} canSubmit={!!text.trim()}
          inputProps={{value: text, disabled: !!problem, placeholder: '它负责什么、有什么要求，说一句就行', 'aria-label': label, onChange: e => setText(e.target.value)}}
          toolbar={problem ? null : <><span className="spacer" /><div className="bot-catalog__pick" role="group" aria-label="新 bot 用的 Agent 和模型">
            <span>新 bot 用</span>
            <window.BotNewPick agents={agents} compact={narrow} onChange={setAgents} />
          </div></>} />
      </div>
      <div className="bot-catalog__examples" role="group" aria-label="例子">
        {EXAMPLES.map(x => <R.Button key={x} size="S" variant="secondary" fillStyle="outline" isDisabled={!!problem} onPress={() => fill(x)}>{x}</R.Button>)}
      </div>
      <p className="bot-catalog__note">{`「${name}」会起草名称和说明给你看，你点「建立」才会建。`}
        <R.ActionButton isQuiet size="S" onPress={() => window.openBotDialog({kind: 'new', agents})}><R.Icons.Edit /><R.Text>自己填</R.Text></R.ActionButton></p>
    </section>;
  }

  function BotAddPage() {
    const bot = window.useBot();
    const {threads} = BOTS.resolveAgents(BOTS.DEFAULT_AGENTS, window.useBotEnv());
    const model = threads.problem ? '' : `（${BOTS.describeChoice(threads)}）`;
    return <div className="bot-catalog bc-scroll"><div className="bot-catalog__inner">
      <header className="bot-catalog__head">
        <h1>添加 bot</h1>
        <p>{`每个 bot 有自己的说明、对话和任务。不另选就用你的默认模型${model}，之后在 bot 设置里随时能换。`}</p>
      </header>
      <BotAskForm />
      <section className="bot-catalog__group" aria-labelledby="bot-catalog-builtin">
        <h2 id="bot-catalog-builtin">或者用内置的</h2>
        <ul className="bot-catalog__list">{BOTS.catalog(bot).map(c => <BotCatalogRow key={c.def.id} {...c} />)}</ul>
      </section>
    </div></div>;
  }

  Object.assign(window, {BotAddPage});
})();
