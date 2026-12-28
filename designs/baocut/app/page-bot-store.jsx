/* Bots 的演示 store 与宿主（docs/design/bots/bots-design.md §6.3、§7、§9.2）—— 只在 App 入口加载。
   侧栏、bot 页与对话框共读同一份：bot（代码里是频道 channel）、任务、对话、记忆、启用了哪些内置 bot、准备项。不进 store.jsx。
   规则在 model-bots.js / model-bot.js，演示数据在 model-bot-demo.js，任务怎样一步步往下走在 model-bot-sim.js。

   BotHost 挂在外壳上（shell.jsx）：对话框画在这里；每两秒把工作中的任务推进一步，做完、停下、要问都在对话里说一声；
   第一次交出视频或文档时替这个 bot 建作品项目；录屏任务的录制走完了，从录制宿主（BC_REC_HOST）那里把结果报回任务。页面不在 bot 上时照样往下走——这就是「不用守着」。 */
(function () {
  const {useEffect, useMemo, useRef, useSyncExternalStore} = React;
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;
  const SIM = window.BC_BOT_SIM;
  const CREATE = window.BC_BOT_CREATE;
  const DEMO = window.BC_BOT_DEMO;
  const TICK = 2000;
  const RECORDING_ENDED = ['done', 'cancelled', 'discarded', 'failed'];

  let state = null;
  const listeners = new Set();
  const read = () => state || (state = {...(DEMO.isFresh(location.search) ? DEMO.fresh() : DEMO.demo(Date.now())), seq: 0, keeps: {}});
  const write = fn => { state = fn(read()); listeners.forEach(l => l()); };
  const subscribe = l => { listeners.add(l); return () => listeners.delete(l); };
  const nextId = prefix => { const n = read().seq + 1; write(s => ({...s, seq: n})); return `${prefix}_${n}`; };
  const message = (role, text, extra) => ({kind: 'message', role, text, at: Date.now(), ...extra});
  const pushTimeline = (s, channelId, entries) => ({...s, timelines: {...s.timelines, [channelId]: [...(s.timelines[channelId] || []), ...entries]}});
  const patchItem = (s, id, fn) => ({...s, items: s.items.map(i => (i.id === id ? fn(i) : i))});
  const patchChannel = (s, id, patch) => ({...s, channels: s.channels.map(c => (c.id === id ? {...c, ...patch} : c))});
  /** 改对话里的一张草稿卡（条目带 id）。 */
  const patchEntry = (s, channelId, id, patch) => ({...s, timelines: {...s.timelines, [channelId]: (s.timelines[channelId] || []).map(t => (t.id === id ? {...t, ...patch} : t))}});
  const channelOf = id => read().channels.find(c => c.id === id) || null;
  /** 演示按哪个场景走：内置 bot 按它的定义；从内置 bot 复制出来的记着原来那个（只给演示用）。 */
  const sceneOf = channel => (channel.definition && channel.definition.id) || channel.demoScene || null;

  const BOT_ACTIONS = {
    /** 任务行与详情里的快捷操作。 */
    /** 改这一件：标题、优先级、日期，以及只给它的访问模式与花费上限。 */
    edit: (id, patch) => write(s => patchItem(s, id, i => ({...i, ...patch, updatedAt: Date.now()}))),
    move: (id, channelId) => write(s => patchItem(s, id, i => ({...i, channelId, updatedAt: Date.now()}))),
    /** 把一条普通会话收进 bot（BOT-TK-10）：主会话里多一张任务卡；已经收过、还没做完的就是原来那件。 */
    importSession: (channelId, session, marker) => {
      const existing = B.importedTask(read().items, channelId, session.id);
      if (existing) return {task: existing, existing: true};
      const task = B.taskFromSession({id: nextId('wi'), channelId, session, marker}, Date.now());
      write(s => pushTimeline({...s, items: [...s.items, task]}, channelId, [{kind: 'work-item-ref', workItemId: task.id}]));
      return {task, existing: false};
    },
    act: (id, action) => write(s => patchItem(s, id, i => B.applyAction(i, action, Date.now()))),
    /** 手动新建任务；返回新任务。交给 bot 做的带上演示步骤。 */
    addTask: ({channelId, title, owner, start}) => {
      const task = B.newTask({id: nextId('wi'), channelId, title, owner, start}, Date.now());
      write(s => ({...s, items: [...s.items, task]}));
      return task;
    },
    /**
     * 对 bot 说一句话（§7.1）：是在说上一件做完的活就回给那件任务，否则落成一件或几件新任务，或者只回一句。
     * 在说建 bot 的（§5.3）最先判断：回一张草稿卡，或者改刚才那张，不开任务。
     * 协调者用不了时（problem）消息留在对话里，标成没发出去，修好后重发（§4.5）。
     * `agents` 是在「添加 bot」页给新 bot 选的模型（§11.4），只跟着草稿卡走，不影响这个 bot 自己。
     */
    send: (channelId, {text, files, lang, saveDir, problem, agents}) => {
      const channel = channelOf(channelId);
      const names = (files || []).map(f => f.name);
      const extra = names.length ? {files: names} : null;
      if (problem) { write(s => pushTimeline(s, channelId, [message('user', text, {...extra, unsent: true})])); return; }
      const made = CREATE.turn({text, files: names, entries: read().timelines[channelId] || [], state: read(), agents});
      if (made) { BOT_ACTIONS.sayProposal(channelId, message('user', text, {...extra, ...(made.aside ? {aside: true} : {})}), made); return; }
      const s0 = read();
      const mine = s0.items.filter(i => i.channelId === channelId);
      const ask = {definitionId: sceneOf(channel), text, files: names, keep: s0.keeps[channelId]};
      const old = SIM.followUp({...ask, items: mine});
      const said = message('user', text, extra);
      if (old) {
        write(s => pushTimeline(patchItem(s, old.id, i => SIM.answer(i, text, Date.now())), channelId, [said, message('assistant', old.recording ? '好，按你说的重新填好录制启动器。' : `好，在「${old.title}」上改，改好告诉你。`)]));
        return;
      }
      const hasVideo = mine.some(i => i.outputs.some(o => o.kind === 'video'));
      const {works, say, chips, keep} = SIM.intake({...ask, hasVideo});
      const tasks = works.map(w => SIM.startWork(w, {id: nextId('wi'), channelId, lang, saveDir, now: Date.now(), text}));
      write(s => pushTimeline({...s, items: [...s.items, ...tasks], keeps: {...s.keeps, [channelId]: keep || null}}, channelId,
        [said, message('assistant', say, chips ? {chips} : null), ...tasks.map(t => ({kind: 'work-item-ref', workItemId: t.id}))]));
      write(s => patchChannel(s, channelId, {lastActivityAt: Date.now()}));
    },
    /** 「建 bot」的一回合：上一张卡收场，说一句，有草稿就在下面放一张新卡；出了新卡，前面没处理的都作废，只有最新的能点。 */
    sayProposal: (channelId, said, {say, proposal, agents, asksBot, settle}) => {
      const card = proposal ? [{kind: 'proposal', id: nextId('prop'), status: 'pending', resultId: null, proposal, agents: agents || null}] : [];
      const old = read().timelines[channelId].filter(t => t.kind === 'proposal' && t.status === 'pending');
      const closed = proposal ? old.map(t => ({id: t.id, status: 'stale'})) : settle ? [settle] : [];
      write(s => patchChannel(pushTimeline(closed.reduce((x, c) => patchEntry(x, channelId, c.id, {status: c.status}), s), channelId,
        [said, message('assistant', say, asksBot ? {asksBot, agents} : null), ...card]), channelId, {lastActivityAt: Date.now()}));
    },
    /** 点了草稿卡上的「建立」（values 是「先改再建」里改过的），或启用、打开、恢复了它提议的内置 bot（resultId）：只有这里会把卡变成已建立。返回建好的 bot。 */
    acceptProposal: (channelId, id, {values, resultId} = {}) => {
      const card = read().timelines[channelId].find(t => t.id === id);
      const {name, purpose, icon, color, scene} = card.proposal;
      const made = resultId ? null : BOT_ACTIONS.create({name, purpose, icon, color, agents: card.agents || BOTS.DEFAULT_AGENTS, settings: B.channelSettings(null), ...values}, scene);
      write(s => patchEntry(s, channelId, id, {status: 'accepted', resultId: resultId || made.id}));
      return made;
    },
    declineProposal: (channelId, id) => write(s => patchEntry(s, channelId, id, {status: 'declined'})),
    /** 内置的就能做，但还是要新建一个。 */
    draftAnother: (channelId, card) => BOT_ACTIONS.sayProposal(channelId, message('user', '还是新建一个'), CREATE.another(card, read())),
    /** 没发出去的那句再发一次：先从对话里拿掉，再当新的一句说。 */
    resend: (channelId, entry, opts) => {
      write(s => ({...s, timelines: {...s.timelines, [channelId]: s.timelines[channelId].filter(t => t !== entry)}}));
      BOT_ACTIONS.send(channelId, {text: entry.text, files: (entry.files || []).map(name => ({name})), ...opts});
    },
    /** 任务里说一句话或回答问题：问题清掉，任务接着做。`echo` 是在对话里点的芯片，那句话也留在对话里。 */
    reply: (id, text, echo) => write(s => {
      const item = s.items.find(i => i.id === id);
      const next = patchItem(s, id, i => SIM.answer(i, text, Date.now()));
      return echo && item ? pushTimeline(next, item.channelId, [message('user', text)]) : next;
    }),
    /** 停在「Agent 用不了」上的任务再试一次，没单独换过的按 bot 现在的设置来；还是用不了，下一步会再停下。 */
    retry: id => write(s => patchItem(s, id, i => ({...i, active: {state: 'working'}, started: i.overrides ? i.started : null, fix: null, updatedAt: Date.now()}))),
    /** 只给这一件任务换 Agent、模型或强度（§4.4）；patch 是 null 就回到 bot 现在的任务设置。 */
    switchTask: (id, patch, env) => write(s => patchItem(s, id, i => BOTS.switchTask(i, patch, channelOf(i.channelId).agents, env))),
    /** 新建周期任务；返回新任务。 */
    schedule: (channelId, template) => {
      const task = B.taskFromTemplate({id: nextId('wi'), channelId, template}, Date.now());
      write(s => ({...s, items: [...s.items, task]}));
      return task;
    },
    markRead: channelId => write(s => patchChannel(s, channelId, {unread: false})),

    /**
     * 没用过的内置 bot 在第一次发消息、改设置、固定，或在「添加 bot」里先改再启用时才建出来（§6.3），建出来就算启用了；已经有了就直接返回它。
     * 默认 bot 的本体是主频道：空着的那条换成从定义建的。
     */
    ensure: (def, patch) => {
      const existing = BOTS.resolveRoute({def: def.id}, read()).channel;
      if (existing) { if (patch) write(s => patchChannel(s, existing.id, patch)); return existing; }
      const channel = {...BOTS.channelFromDefinition(def, {id: nextId('chan'), now: Date.now()}), ...patch};
      channel.definition = {...channel.definition, customized: BOTS.customizedFields(def, channel)};
      write(s => ({...s, channels: [...s.channels.filter(c => c.id !== channel.id), channel], timelines: {...s.timelines, [channel.id]: []},
        enabled: def.isDefault ? s.enabled : [...new Set([...s.enabled, def.id])]}));
      return channel;
    },
    /** 自己新建一个；`from` 是「从哪个内置 bot 开始」，建出来是普通 bot，不跟随内置更新（§11.4）。 */
    create: (values, from) => {
      const id = nextId('chan');
      const channel = {id, kind: 'custom', definition: null, demoScene: from || null, projectId: null, createdAt: Date.now(), lastActivityAt: Date.now(), unread: false, ...values};
      write(s => ({...s, channels: [...s.channels, channel], timelines: {...s.timelines, [id]: []}}));
      return channel;
    },
    /** 改设置：内置 bot 顺手记下哪几个字段和内置的不一样。 */
    update: (id, patch) => write(s => {
      const channel = s.channels.find(c => c.id === id);
      const next = {...channel, ...patch};
      const def = channel.definition && BOTS.definition(channel.definition.id);
      return patchChannel(s, id, def ? {...patch, definition: {...channel.definition, customized: BOTS.customizedFields(def, next)}} : patch);
    }),
    setArchived: (id, archived) => write(s => patchChannel(s, id, {archived})),
    /** 删除：连同它的任务、对话与记忆；内置的同时变回没启用，在「添加 bot」里能重新启用，从头开始（§6.3）。作品项目与里面的东西不动。 */
    remove: id => write(s => {
      const {[id]: _t, ...timelines} = s.timelines;
      const {[id]: _m, ...memories} = s.memories;
      const def = (s.channels.find(c => c.id === id) || {}).definition;
      return {...s, channels: s.channels.filter(c => c.id !== id), items: s.items.filter(i => i.channelId !== id), timelines, memories,
        enabled: def ? s.enabled.filter(x => x !== def.id) : s.enabled};
    }),
    /** 启用一个内置 bot：只进列表，不建记录。disable 用在还没用过的那种，用过的走 remove。 */
    enable: defId => write(s => ({...s, enabled: [...new Set([...s.enabled, defId])]})),
    disable: defId => write(s => ({...s, enabled: s.enabled.filter(id => id !== defId)})),
    /** 记忆：key 是 bot 的 id，或 'user'（所有 bot 共用的偏好）；清空就是存空字符串。 */
    setMemory: (key, text) => write(s => ({...s, memories: {...s.memories, [key]: text}})),
    /** 准备项弄好了：停在它上面的任务接着做。 */
    setSetup: (need, value) => write(s => ({...s, setup: {...s.setup, [need]: value}, items: s.items.map(i => (value === 'missing' ? i : SIM.resume(i, need)))})),
  };

  /** 侧栏、bot 页与对话框共读的演示态。 */
  const useBot = () => useSyncExternalStore(subscribe, read);

  /** 启用一个内置 bot 并打开它；「添加 bot」页、它自己的开场页与对话里的卡共用。给了 `agents`（用户选过模型）就当场建出记录存下来。 */
  function enableBot(app, def, agents) {
    if (agents) BOT_ACTIONS.ensure(def, {agents}); else BOT_ACTIONS.enable(def.id);
    app.go({r: 'bot', def: def.id});
    app.toast(`已启用「${def.name}」`, 'positive');
  }

  /* ---------- 智能体设置与语言 ---------- */

  /** 解两份智能体设置要的东西：装了哪些 Agent、默认用哪家、各家的默认模型。 */
  function useBotEnv() {
    const app = useApp();
    return useMemo(() => ({harnesses: app.harnessList, harnessPref: app.harnessPref, agentModels: app.prefs.agentModels, efforts: window.BC_DATA.agent.efforts, defaultEffort: 'mid'}),
      [app.harnessList, app.harnessPref, app.prefs.agentModels]);
  }
  /** 界面语言的代码；bot 的输出语言没选过就跟着它。 */
  const uiLangCode = app => window.BC_LANGUAGES.canon(window.BC_UPDATE.langCode(app.uiLang));
  const outputLanguage = (app, channel) => BOTS.outputLanguage(channel, uiLangCode(app), window.BC_LANGUAGES.native);
  /** 按默认规则换过 Agent 或模型时，任务上写实际用的那个（§4.5）。 */
  function substitute(r, env) {
    if (r.kind !== 'default' || !r.harness) return null;
    return r.substituted || (env.harnessPref && r.harness.id !== env.harnessPref) ? `${r.harness.name} · ${r.modelName}` : null;
  }
  /** 准备项上的按钮：装组件、下载模型与接图片服务在原型里立刻好；录屏权限去系统设置；Agent 去设置 › Agent；目录去设置 › 通用。 */
  function fixNeed(app, need, actionId) {
    if (need === 'screen-recording') { window.BC_REC_HOST.openPermission(app, 'screen'); BOT_ACTIONS.setSetup(need, 'ready'); return; }
    if (need === 'image-generation') { BOT_ACTIONS.setSetup(need, 'paid'); app.toast('接上了一家生成图片的服务（演示）', 'positive'); return; }
    if (actionId === 'open-agent-settings') { app.go({r: 'settings', sec: 'agent'}); return; }
    if (actionId === 'open-save-directory') { app.go({r: 'settings'}); return; }
    BOT_ACTIONS.setSetup(need, 'ready');
    app.toast(actionId === 'install-component' ? '组件装好了（演示）' : '模型下载好了（演示）', 'positive');
  }

  /* ---------- 宿主 ---------- */

  function BotHost() {
    const app = useApp();
    const bot = useBot();
    const env = useBotEnv();
    const latest = useRef(null);
    latest.current = {app, env};
    // 正看着的 bot 做完了不用再标新结果
    const viewing = app.route.r === 'bot' && !app.route.view ? (BOTS.resolveRoute(app.route, bot).channel || {}).id || null : null;
    const seen = useRef(viewing);
    seen.current = viewing;

    useEffect(() => {
      const timer = setInterval(() => {
        const {app: a, env: e} = latest.current;
        const s = read();
        const now = Date.now();
        s.items.forEach(before => {
          const channel = s.channels.find(c => c.id === before.channelId);
          if (!before.sim || !channel || channel.archived) return;
          const own = BOTS.resolveTask(before, channel.agents, e);
          const after = SIM.advance(before, {setup: s.setup, projectId: channel.projectId, problem: BOTS.problemText(own.problem), usedModel: substitute(own, e)}, now);
          if (after === before) return;
          const said = SIM.announce(before, after);
          write(x => {
            const next = patchItem(x, before.id, () => after);
            if (!said) return next;
            const {text, ...extra} = said;
            const unread = after.status === 'resolved' && seen.current !== channel.id;
            return patchChannel(pushTimeline(next, channel.id, [message('assistant', text, extra)]), channel.id, {lastActivityAt: now, ...(unread ? {unread: true} : {})});
          });
          if (after.status === 'resolved' && SIM.fillsProject(after) && !channelOf(channel.id).projectId) {
            const dir = a.createDir(channel.name, undefined, {createdByBot: true});
            write(x => patchChannel(x, channel.id, {projectId: dir.id}));
          }
        });
      }, TICK);
      return () => clearInterval(timer);
    }, []);

    // 开工时用的是谁就记在任务上：之后 bot 或默认再改，已经开了的不变（§4.2）
    useEffect(() => {
      const agentsOf = i => (bot.channels.find(c => c.id === i.channelId) || {}).agents;
      if (!bot.items.some(i => BOTS.needsStart(i, agentsOf(i), env))) return;
      write(s => ({...s, items: s.items.map(i => {
        if (!BOTS.needsStart(i, agentsOf(i), env)) return i;
        const own = BOTS.resolveAgents(agentsOf(i), env).threads;
        const used = i.overrides ? null : substitute(own, env);
        return {...i, started: BOTS.partsOf(own), ...(used ? {usedModel: used} : {})};
      })}));
    }, [bot.items, bot.channels, env]);

    // 录屏任务等着的那次录制走完了：录好就接着剪，取消、丢弃或失败就停下，并在对话里说一声
    useEffect(() => window.BC_RECORDER.subscribe(() => {
      const {requests} = window.BC_REC_HOST.store;
      read().items.filter(i => i.recording).forEach(before => {
        const r = requests[before.recording.id];
        if (!r || !RECORDING_ENDED.includes(r.state)) return;
        const after = SIM.recordingDone(before, {state: r.state, length: r.elapsed ? window.BC_REC.clock(r.elapsed) : null, error: r.error}, Date.now());
        const said = SIM.announce(before, after);
        write(s => {
          const next = patchItem(s, before.id, () => after);
          return said ? pushTimeline(next, before.channelId, [message('assistant', said.text)]) : next;
        });
      });
    }), []);

    return <window.BotDialogs />;
  }

  /** 原型开关里的一段（shell.jsx 的 TweaksPanel）：有示例对话，还是第一次用。 */
  function BotTweaks() {
    const now = DEMO.isFresh(location.search) ? 'new' : 'demo';
    const load = k => { location.href = DEMO.scenarioUrl(location.href, k); };
    return <div className="tweaks__sec">
      <div className="tweaks__lb">Bots<em>每个 bot 里带不带示例对话；换了会重新载入，回到通用助手</em></div>
      <div className="tweaks__rad">
        {DEMO.SCENARIOS.map(({k, label}) => <BCAction key={k} className={cx('tweaks__opt', now === k && 'is-on')} onClick={() => load(k)}>{label}</BCAction>)}
      </div>
    </div>;
  }

  Object.assign(window, {BotTweaks, BotHost, useBot, useBotEnv, BOT_ACTIONS, enableBot, botOutputLanguage: outputLanguage, botUiLang: uiLangCode, fixBotNeed: fixNeed});
})();
