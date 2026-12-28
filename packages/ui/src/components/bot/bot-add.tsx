import { useId, useRef, useState } from 'react';
import { MAIN_CHANNEL_ID, type BotAgents } from '@baocut/protocol';
import { PromptField, PromptFieldToolbar, PromptTokenField } from '@react-spectrum/ai';
import { ActionButton, Button, Link, Text, ToastQueue } from '@react-spectrum/s2';
import ArrowUpSend from '@react-spectrum/s2/icons/ArrowUpSend';
import Checkmark from '@react-spectrum/s2/icons/Checkmark';
import Edit from '@react-spectrum/s2/icons/Edit';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { botCatalog, channelRow, definitionRow, type BotCatalogEntry } from '../../model/bots.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useBotLayout } from '../../state/bot-layout-store.ts';
import { useChannelSummary, useChannels } from '../../state/channels-store.ts';
import { botRoute, hrefFor, useShell } from '../../state/shell-store.ts';
import { focusPromptEnd } from '../focus-prompt.ts';
import { useNarrow } from '../use-narrow.ts';
import { usePromptValue } from '../use-prompt-value.ts';
import { sayInBot, useBotCall } from './bot-actions.ts';
import { describeParts, issueText, resolveBotAgents, useBotAgentEnv } from './bot-agents.ts';
import { BotBar, useEnableBot } from './bot-bars.tsx';
import { rowRoute } from './bot-menu.tsx';
import { BotNewPick } from './bot-pick.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import { BotGlyph, HUE } from './channel-glyph.tsx';

const page = style({ flexGrow: 1, minWidth: 0, minHeight: 0, overflowY: 'auto' });
const inner = style({ display: 'flex', flexDirection: 'column', gap: 24, width: 'full', maxWidth: '[720px]', marginX: 'auto', paddingX: 24, paddingTop: 24, paddingBottom: 48, boxSizing: 'border-box' });
const group = style({ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 });
const groupTitle = style({ margin: 0, font: 'ui', fontWeight: 'bold', color: 'gray-800' });
const list = style({ display: 'flex', flexDirection: 'column', margin: 0, padding: 0, borderWidth: 1, borderStyle: 'solid', borderColor: 'gray-200', borderRadius: 'lg', listStyleType: 'none' });
const row = style({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  columnGap: 12,
  rowGap: 8,
  paddingX: 16,
  paddingY: 12,
  borderTopWidth: { default: 1, isFirst: 0 },
  borderBottomWidth: 0,
  borderXWidth: 0,
  borderStyle: 'solid',
  borderColor: 'gray-200',
});
const glyph = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  size: 36,
  borderRadius: 'lg',
  backgroundColor: { default: 'gray-100', isTinted: '--bc-hue-tint' },
});
const rowText = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, flexBasis: '[240px]', minWidth: 0, font: 'body-sm', color: 'gray-700' });
const rowActions = style({ display: 'flex', alignItems: 'center', gap: 8, marginStart: 'auto', flexShrink: 0 });
const state = style({ display: 'flex', alignItems: 'center', gap: 4, font: 'ui-sm', color: 'gray-600' });
const toolbar = style({ display: 'flex', alignItems: 'center', gap: 8, width: 'full', minWidth: 0 });
const pickLabel = style({ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, font: 'ui-sm', color: 'gray-700' });
const examples = style({ display: 'flex', flexWrap: 'wrap', gap: 8 });
const note = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4, margin: 0, font: 'ui-sm', color: 'gray-700' });

/** 新建的 bot 由默认 bot 起草，它的内置定义。 */
const DRAFTER = 'general';

/** 一个内置 bot：没启用的可以直接启用或先改再启用，用着的打开，归档的恢复。名字点进去先看它做什么。 */
function CatalogRow({ entry, isFirst }: { entry: BotCatalogEntry; isFirst: boolean }) {
  const { definition, channel, state: at } = entry;
  const go = useShell((s) => s.go);
  const call = useBotCall();
  const enable = useEnableBot();
  const summaries = useChannels((s) => s.channels);
  const definitions = useChannels((s) => s.definitions);
  const summary = channel ? summaries.find((s) => s.channel.id === channel.id) : undefined;
  const bot = summary ? channelRow(summary, definitions) : definitionRow(definition);
  const route = rowRoute(bot);
  const restore = async () => {
    if (!channel || !(await call('channels.unarchive', { id: channel.id }))) return;
    ToastQueue.positive(B.toast.restored(channel.name), { timeout: 5000 });
    go(route);
  };

  return (
    <li className={row({ isFirst })}>
      <span className={`${glyph({ isTinted: !!bot.color })}${bot.color ? ` ${HUE[bot.color]}` : ''}`} aria-hidden="true">
        <BotGlyph icon={bot.icon} color={bot.color} />
      </span>
      <span className={rowText}>
        <span className={style({ font: 'ui', fontWeight: 'bold', color: 'gray-900' })}>
          <Link href={hrefFor(route)} isStandalone isQuiet variant="secondary">
            {bot.name}
          </Link>
        </span>
        <span>{definition.summary}</span>
      </span>
      <span className={rowActions}>
        {at === 'off' ? (
          <>
            <ActionButton
              isQuiet
              size="S"
              aria-label={B.nav.actionFor(B.action.editEnable, bot.name)}
              onPress={() => useBotLayout.getState().setDialog({ kind: 'enable', definitionId: definition.id })}
            >
              {B.action.editEnable}
            </ActionButton>
            <Button size="S" variant="secondary" aria-label={B.nav.actionFor(B.action.enable, bot.name)} onPress={() => void enable(definition)}>
              {B.action.enable}
            </Button>
          </>
        ) : at === 'archived' ? (
          <>
            <span className={state}>{B.add.archived}</span>
            <Button size="S" variant="secondary" aria-label={B.nav.actionFor(B.action.restore, bot.name)} onPress={() => void restore()}>
              {B.action.restore}
            </Button>
          </>
        ) : (
          <>
            <span className={state}>
              <Checkmark />
              {B.add.enabled}
            </span>
            <ActionButton isQuiet size="S" aria-label={B.nav.actionFor(B.action.open, bot.name)} onPress={() => go(route)}>
              {B.action.open}
            </ActionButton>
          </>
        )}
      </span>
    </li>
  );
}

/**
 * 说一句想要什么样的：发到默认 bot 的对话里，由它起草。例子点了填进输入框，不自动发。
 * 默认 bot 的 Agent 用不了时没人起草：不给发并说明原因，自己填和启用内置的照样可以。
 */
function AskForm() {
  const runtime = useRuntime();
  const call = useBotCall();
  const go = useShell((s) => s.go);
  const env = useBotAgentEnv();
  const main = useChannelSummary(MAIN_CHANNEL_ID)?.channel ?? null;
  const definition = useChannels((s) => s.definitions.find((d) => d.id === DRAFTER)) ?? null;
  const [text, setText] = useState('');
  // 新 bot 用的 Agent 和模型，不是起草的那个；没碰过是 null，跟随默认，不写死
  const [agents, setAgents] = useState<BotAgents | null>(null);
  const [sending, setSending] = useState(false);
  const [value, setValue] = usePromptValue(text, setText);
  const box = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(box, 520, 'border-box');
  const titleId = useId();
  const issue = env ? resolveBotAgents(main?.agents ?? null, env).coordinator.issue : null;
  const name = main?.name ?? definition?.name ?? '';
  const off = !env || !!issue || sending;

  const send = async () => {
    const said = text.trim();
    if (!said || off) return;
    setSending(true);
    try {
      const channel = main ?? (await call('channels.startDefinition', { definitionId: DRAFTER }))?.channel;
      if (!channel || !(await sayInBot(runtime, channel.conversationId, B.add.prefix(said), agents ? { newBotAgents: agents } : {}))) return;
      setText('');
      go(botRoute(channel.id));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className={group} aria-labelledby={titleId}>
      <h2 id={titleId} className={groupTitle}>
        {B.add.describe}
      </h2>
      {env && issue ? (
        <BotBar problem text={B.add.blocked(issueText(env, issue))}>
          <Button
            size="S"
            variant="secondary"
            onPress={() => useBotLayout.getState().setDialog({ kind: 'settings', ...(main ? { channelId: main.id } : { definitionId: DRAFTER }), section: 'agents' })}
          >
            {B.action.openSettings}
          </Button>
        </BotBar>
      ) : null}
      <div ref={box} role="group" aria-label={B.add.describe}>
        <PromptField size="S" variant="subtle" value={value} onChange={setValue} onSubmit={() => void send()} aiDisclaimer={<></>}>
          <PromptTokenField placeholder={B.add.placeholder} />
          <PromptFieldToolbar>
            <div className={toolbar}>
              <span className={style({ flexGrow: 1 })} />
              {env && !issue ? (
                <div className={pickLabel} role="group" aria-label={B.add.newUses}>
                  <span>{B.add.newUses}</span>
                  <BotNewPick env={env} agents={agents} compact={narrow} onChange={setAgents} />
                </div>
              ) : null}
              <Button slot={null} variant="primary" size="S" isDisabled={off || !text.trim()} aria-label={B.add.send} onPress={() => void send()}>
                <ArrowUpSend />
              </Button>
            </div>
          </PromptFieldToolbar>
        </PromptField>
      </div>
      <div className={examples} role="group" aria-label={B.add.examplesLabel}>
        {B.add.examples.map((example) => (
          <Button
            key={example}
            size="S"
            variant="secondary"
            fillStyle="outline"
            isDisabled={!!issue}
            onPress={() => {
              setText(example);
              requestAnimationFrame(() => focusPromptEnd(box.current));
            }}
          >
            {example}
          </Button>
        ))}
      </div>
      <p className={note}>
        <span>{B.add.note(name)}</span>
        <ActionButton isQuiet size="S" onPress={() => useBotLayout.getState().setDialog({ kind: 'new', ...(agents ? { agents } : {}) })}>
          <Edit />
          <Text>{B.add.self}</Text>
        </ActionButton>
      </p>
    </section>
  );
}

/**
 * 「添加 bot」页（docs/design/bots §11.4，地址 `#/bots/new`，原型 page-bot-add.jsx）：由侧栏「Bots」段的最后一行与段头的加号打开。
 * 最上面说一句想要什么样的，默认 bot 在对话里起草，看过再点「建立」；想自己写的点「自己填」；下面是内置的，没启用的可以直接启用，或先改再启用。
 */
export function BotAddPage() {
  const env = useBotAgentEnv();
  const channels = useChannels((s) => s.channels);
  const definitions = useChannels((s) => s.definitions);
  const titleId = useId();
  const threads = env ? resolveBotAgents(null, env).threads : null;

  return (
    <div className={`${page} bc-scroll`}>
      <div className={inner}>
        <header>
          <h1 className={style({ margin: 0, font: 'heading', color: 'gray-900' })}>{B.add.title}</h1>
          <p className={style({ margin: 0, marginTop: 4, font: 'body-sm', color: 'gray-700' })}>
            {B.add.lead(env && threads?.parts && !threads.issue ? describeParts(env, threads.parts) : null)}
          </p>
        </header>
        <AskForm />
        <section className={group} aria-labelledby={titleId}>
          <h2 id={titleId} className={groupTitle}>
            {B.add.builtIn}
          </h2>
          <ul className={list}>
            {botCatalog({ channels, definitions }).map((entry, index) => (
              <CatalogRow key={entry.definition.id} entry={entry} isFirst={!index} />
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
