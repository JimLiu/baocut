import { useState, type ReactNode } from 'react';
import type { Id, TimelineItem } from '@baocut/protocol';
import { ActionButton, Button, Text, ToastQueue } from '@react-spectrum/s2';
import OpenIn from '@react-spectrum/s2/icons/OpenIn';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { channelLook } from '../../../model/bot.ts';
import { catalogEntry, definitionRow } from '../../../model/bots.ts';
import { useRuntime } from '../../../runtime/context.tsx';
import { useBotLayout } from '../../../state/bot-layout-store.ts';
import { useChannel, useChannels } from '../../../state/channels-store.ts';
import { botRoute, definitionRoute, useShell, type Route } from '../../../state/shell-store.ts';
import { sayInBot, useBotCall } from '../bot-actions.ts';
import { describeAgents, draftModelLine, useBotAgentEnv } from '../bot-agents.ts';
import { BOTS_COPY as B } from '../bots-copy.ts';
import { BotGlyph, HUE } from '../channel-glyph.tsx';
import { card } from './work-item-ref-card.tsx';

type Item = Extract<TimelineItem, { kind: 'proposal' }>;
export type ChannelProposal = Extract<Item['proposal'], { type: 'channel' }>;
export type DefinitionProposal = Extract<Item['proposal'], { type: 'definition' }>;
type Look = Parameters<typeof BotGlyph>[0];

const box = style({ display: 'flex', flexDirection: 'column', gap: 8, flexGrow: 1, minWidth: 0 });
const head = style({ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 });
const glyph = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  size: 36,
  borderRadius: 'lg',
  backgroundColor: { default: 'gray-100', isTinted: '--bc-hue-tint' },
});
const kickerText = style({ font: 'ui-xs', color: 'gray-600' });
const nameText = style({ margin: 0, font: 'ui', fontWeight: 'bold', color: 'gray-900', overflowWrap: 'anywhere' });
// 说明全文都给用户看（docs/design/bots §5.3）：长的在卡里滚动，不只显示首行。
const purposeText = style({
  margin: 0,
  padding: 12,
  borderRadius: 'default',
  backgroundColor: 'gray-50',
  font: 'body-sm',
  color: 'gray-800',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  maxHeight: 240,
  overflowY: 'auto',
});
const summaryText = style({ margin: 0, font: 'body-sm', color: 'gray-800' });
const noteText = style({ margin: 0, font: 'ui-sm', color: 'gray-600' });
const buttons = style({ display: 'flex', flexWrap: 'wrap', gap: 8 });
const settled = style({ display: 'flex', alignItems: 'center', gap: 8, font: 'ui-sm', color: 'gray-700' });

/** 点过的、作废的：一行字，还在的能打开。 */
function Done({ item, look, text, route }: { item: Item; look: Look; text: string; route: Route | null }) {
  const go = useShell((s) => s.go);
  return (
    <div className={settled} data-find-item={item.id}>
      <BotGlyph {...look} />
      <span>{text}</span>
      {route ? (
        <ActionButton isQuiet size="S" onPress={() => go(route)}>
          <OpenIn />
          <Text>{B.action.open}</Text>
        </ActionButton>
      ) : null}
    </div>
  );
}

function Frame({ item, kicker, look, name, actions, children }: { item: Item; kicker: string; look: Look; name: string; actions: ReactNode; children: ReactNode }) {
  return (
    <section className={card} data-find-item={item.id} aria-label={B.nav.row(kicker, name)}>
      <div className={box}>
        <div className={head}>
          <span className={`${glyph({ isTinted: !!look.color })}${look.color ? ` ${HUE[look.color]}` : ''}`} aria-hidden="true">
            <BotGlyph {...look} />
          </span>
          <div className={style({ minWidth: 0 })}>
            <span className={kickerText}>{kicker}</span>
            <h3 className={nameText}>{name}</h3>
          </div>
        </div>
        {children}
        {actions ? <div className={buttons}>{actions}</div> : null}
      </div>
    </section>
  );
}

/** 回这张卡：等结果时按钮停用，免得点两次。 */
function useRespond(item: Item, conversationId: Id) {
  const call = useBotCall();
  const [pending, setPending] = useState<boolean | null>(null);
  const respond = async (accept: boolean): Promise<Id | null> => {
    setPending(accept);
    const result = await call('bot.proposals.respond', { conversationId, itemId: item.id, accept });
    setPending(null);
    return result?.resultId ?? null;
  };
  return { pending, respond };
}

/**
 * 一份新 bot 的草稿（docs/design/bots §5.3、§11.4，原型 page-bot-proposal.jsx）：说明是全文；模型写明是跟随默认还是用户选的、在哪里改。
 * 点「建立」才建；「先改再建」开与新建同一个对话框。归档的 bot 只能看，按钮收起。
 */
export function BotDraftCard({ item, proposal, conversationId, locked }: { item: Item; proposal: ChannelProposal; conversationId: Id; locked: boolean }) {
  const go = useShell((s) => s.go);
  const env = useBotAgentEnv();
  const made = useChannel(item.resultId ?? null);
  const { pending, respond } = useRespond(item, conversationId);
  const look: Look = { icon: proposal.icon ?? 'Chat', color: proposal.color };
  if (item.status !== 'pending') {
    const text = made
      ? B.proposal.created(made.name)
      : item.status === 'accepted'
        ? B.proposal.createdGone(proposal.name)
        : item.status === 'declined'
          ? B.proposal.declined(proposal.name)
          : B.proposal.superseded(proposal.name);
    return <Done item={item} look={made ? channelLook(made) : look} text={text} route={made ? botRoute(made.id) : null} />;
  }
  const create = async () => {
    const id = await respond(true);
    if (!id) return;
    ToastQueue.positive(B.toast.created(proposal.name), { timeout: 5000 });
    go(botRoute(id));
  };
  const editFirst = () =>
    useBotLayout.getState().setDialog({
      kind: 'new',
      ...(item.agents ? { agents: item.agents } : {}),
      proposal: {
        conversationId,
        itemId: item.id,
        seed: { name: proposal.name, purpose: proposal.purpose, ...(proposal.icon ? { icon: proposal.icon } : {}), ...(proposal.color ? { color: proposal.color } : {}) },
      },
    });
  return (
    <Frame
      item={item}
      kicker={B.proposal.draft}
      look={look}
      name={proposal.name}
      actions={
        locked ? null : (
          <>
            <Button variant="accent" size="S" isPending={pending === true} isDisabled={pending !== null} onPress={() => void create()}>
              {B.proposal.create}
            </Button>
            <Button variant="secondary" size="S" isDisabled={pending !== null} onPress={editFirst}>
              {B.proposal.editFirst}
            </Button>
            <Button variant="secondary" fillStyle="outline" size="S" isPending={pending === false} isDisabled={pending !== null} onPress={() => void respond(false)}>
              {B.proposal.decline}
            </Button>
          </>
        )
      }
    >
      {proposal.purpose ? (
        <div className={`${purposeText} bc-scroll`} role="region" aria-label={B.proposal.purpose} tabIndex={0}>
          {proposal.purpose}
        </div>
      ) : null}
      {env ? <p className={noteText}>{draftModelLine(env, item.agents ?? null)}</p> : null}
    </Frame>
  );
}

const KICKER = { off: 'builtIn', on: 'have', archived: 'haveArchived' } as const;
const ACTION = { off: 'enable', on: 'open', archived: 'restore' } as const;

/**
 * 内置的就能做（§5.3）：没启用的启用，在用的打开，归档的恢复；旁边留「还是新建一个」——替用户说一句，由它起草新的。
 * 选过的模型只给还没启用的用，已经有的不替用户改，卡上写明。
 */
export function BotDefinitionCard({ item, proposal, conversationId, locked }: { item: Item; proposal: DefinitionProposal; conversationId: Id; locked: boolean }) {
  const runtime = useRuntime();
  const go = useShell((s) => s.go);
  const env = useBotAgentEnv();
  const channels = useChannels((s) => s.channels);
  const definition = useChannels((s) => s.definitions.find((d) => d.id === proposal.definitionId));
  const { pending, respond } = useRespond(item, conversationId);
  if (!definition) return null;
  const { channel, state } = catalogEntry(definition, channels);
  const look: Look = channel ? channelLook(channel) : definitionRow(definition);
  const name = channel?.name ?? definition.name;
  if (item.status !== 'pending') {
    const text = item.status === 'accepted' ? B.proposal.used[state](name) : item.status === 'declined' ? B.proposal.notUsed(name) : B.proposal.notUsedLater(name);
    return <Done item={item} look={look} text={text} route={item.status === 'accepted' ? (channel ? botRoute(channel.id) : definitionRoute(definition.id)) : null} />;
  }
  const use = async () => {
    const id = await respond(true);
    if (!id) return;
    if (state !== 'on') ToastQueue.positive(state === 'off' ? B.toast.enabled(name) : B.toast.restored(name), { timeout: 5000 });
    go(botRoute(id));
  };
  const another = async () => {
    await respond(false);
    await sayInBot(runtime, conversationId, B.proposal.newInsteadSay, item.agents ? { newBotAgents: item.agents } : {});
  };
  const note = !env ? null : state === 'off' ? draftModelLine(env, item.agents ?? null) : item.agents ? B.proposal.unchanged(describeAgents(env, channel?.agents ?? null)) : null;
  return (
    <Frame
      item={item}
      kicker={B.proposal[KICKER[state]]}
      look={look}
      name={name}
      actions={
        locked ? null : (
          <>
            <Button variant="accent" size="S" isPending={pending === true} isDisabled={pending !== null} onPress={() => void use()}>
              {B.action[ACTION[state]]}
            </Button>
            <Button variant="secondary" size="S" isDisabled={pending !== null} onPress={() => void another()}>
              {B.proposal.newInstead}
            </Button>
          </>
        )
      }
    >
      <p className={summaryText}>{definition.summary}</p>
      {note ? <p className={noteText}>{note}</p> : null}
    </Frame>
  );
}
