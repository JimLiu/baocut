import { useMemo } from 'react';
import { Button, ProgressCircle } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import type { Channel, WorkItem } from '@baocut/protocol';
import { channelLook, opensAsTab, outputKey, resolvedAt } from '../../model/bot.ts';
import { overview, type OverviewKey } from '../../model/bots.ts';
import { agoLabel } from '../../model/format.ts';
import { useChannels } from '../../state/channels-store.ts';
import { BOT_HOME, useShell, type Route } from '../../state/shell-store.ts';
import { useWorkItemChannels, useWorkItems } from '../../state/work-items-store.ts';
import { useNow } from '../use-now.ts';
import { useNextLine } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BotOutputLink } from './bot-output-link.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import { BotGlyph } from './channel-glyph.tsx';
import { StatusIcon } from './status-badge.tsx';
import { InterruptedBar } from './task-panel.tsx';
import { TaskTitle } from './task-title.tsx';
import { statusLabel, workItemStatus } from './work-item-status.ts';

const page = style({ flexGrow: 1, minWidth: 0, minHeight: 0, overflowY: 'auto' });
const inner = style({ display: 'flex', flexDirection: 'column', gap: 24, width: 'full', maxWidth: '[720px]', marginX: 'auto', paddingX: 24, paddingTop: 24, paddingBottom: 48, boxSizing: 'border-box' });
const group = style({ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 });
const groupTitle = style({ display: 'flex', alignItems: 'center', gap: 8, margin: 0, font: 'ui', fontWeight: 'bold', color: 'gray-800' });
const count = style({ font: 'ui-sm', color: 'gray-600' });
const list = style({ display: 'flex', flexDirection: 'column', margin: 0, padding: 0, borderWidth: 1, borderStyle: 'solid', borderColor: 'gray-200', borderRadius: 'lg', listStyleType: 'none', overflow: 'hidden' });
const row = style({ borderTopWidth: { default: 1, isFirst: 0 }, borderBottomWidth: 0, borderStartWidth: 0, borderEndWidth: 0, borderStyle: 'solid', borderColor: 'gray-200' });
const main = style({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  width: 'full',
  minWidth: 0,
  boxSizing: 'border-box',
  paddingX: 16,
  paddingY: 8,
  borderWidth: 0,
  borderRadius: 'lg',
  backgroundColor: { default: 'transparent', ':hover': 'gray-75' },
  font: 'ui',
  color: 'gray-900',
  textAlign: 'start',
  cursor: 'default',
  outlineStyle: { default: 'none', ':focus-visible': 'solid' },
  outlineColor: 'focus-ring',
  outlineWidth: 2,
  outlineOffset: -2,
});
const texts = style({ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, flexBasis: 0, minWidth: 0 });
const title = style({ font: 'ui', color: 'gray-900', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const sub = style({ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, font: 'ui-sm', color: 'gray-700' });
const bot = style({ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, maxWidth: '50%', minWidth: 0 });
const cut = style({ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const time = style({ flexShrink: 0, font: 'ui-sm', color: 'gray-600' });
/** 产物对齐到标题下面。 */
const outputs = style({ display: 'flex', flexDirection: 'column', alignItems: 'start', paddingStart: 44, paddingEnd: 8, paddingBottom: 8 });
const waiting = style({ display: 'flex', justifyContent: 'center', padding: 24 });
const empty = style({ display: 'flex', flexDirection: 'column', alignItems: 'start', gap: 12, font: 'body-sm', color: 'gray-700' });
const emptyText = style({ margin: 0 });

const OUTPUTS_SHOWN = 3;
const GROUP_LABEL: Record<OverviewKey, () => string> = {
  waiting: () => B.nav.mark.waiting,
  stopped: () => statusLabel('blocked'),
  working: () => B.nav.mark.working,
  done: () => B.overview.done,
};

function OverviewRow({ item, channel, kind, isFirst, now }: { item: WorkItem; channel: Channel; kind: OverviewKey; isFirst: boolean; now: number }) {
  const go = useShell((s) => s.go);
  const status = workItemStatus(item);
  const line = useNextLine(item);
  const next = kind === 'done' ? null : line;
  const route: Route = { tab: 'bot', channelId: channel.id, workItemId: item.id, view: 'channel' };
  // 待审阅的和做完的带上产物，直接打开；还在做的没有做完，不列。
  const made = kind === 'waiting' || kind === 'done' ? item.outputs : [];
  return (
    <li className={row({ isFirst })}>
      <button type="button" className={main} onClick={() => go(route)} aria-label={C.card.label(item.title, status.label, [channel.name, next].filter(Boolean).join(' · '))}>
        <StatusIcon statusKey={status.key} chip />
        <span className={texts}>
          <span className={title}>
            <TaskTitle item={item} />
          </span>
          <span className={sub}>
            <span className={bot}>
              <BotGlyph {...channelLook(channel)} />
              <span className={cut}>{channel.name}</span>
            </span>
            {next ? <span className={cut}>{next}</span> : null}
          </span>
        </span>
        <span className={time}>{agoLabel(kind === 'done' ? resolvedAt(item) : item.updatedAt, now)}</span>
      </button>
      {made.length ? (
        <div className={outputs}>
          {made.slice(0, OUTPUTS_SHOWN).map((ref, index) => (
            <BotOutputLink key={`${outputKey(ref)}:${index}`} output={ref} onOpen={opensAsTab(ref) ? () => go({ ...route, output: outputKey(ref) }) : undefined} />
          ))}
          {made.length > OUTPUTS_SHOWN ? (
            <Button size="S" variant="secondary" fillStyle="outline" onPress={() => go(route)}>
              {B.overview.moreOutputs(made.length - OUTPUTS_SHOWN)}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * 总览页（docs/design/bots §7.2，地址 `#/bots/all`）：所有没归档的 bot 的任务放在一处，分组与顺序见 `model/bots.ts` 的 `overview`。
 * 只看和跳转：点一行打开那个 bot、右栏是这件任务，回答与授权在那里一件件做，没有「全部同意」；只有上次退出时被打断的能一次接着做。
 */
export function BotOverviewPage() {
  const channels = useChannels((s) => s.channels);
  const ready = useChannels((s) => s.ready);
  const byChannel = useWorkItems((s) => s.byChannel);
  const go = useShell((s) => s.go);
  const now = useNow(60_000);
  const ids = useMemo(() => channels.filter((r) => !r.channel.archived).map((r) => r.channel.id), [channels]);
  useWorkItemChannels(ids);
  const groups = useMemo(() => overview(channels, (id) => byChannel[id]?.items ?? [], now), [channels, byChannel, now]);
  const items = useMemo(() => groups.flatMap((g) => g.rows.map((r) => r.item)), [groups]);
  const loaded = ready && ids.every((id) => id in byChannel);

  return (
    <div className={`${page} bc-scroll`}>
      <div className={inner}>
        <header>
          <h1 className={style({ margin: 0, font: 'heading', color: 'gray-900' })}>{B.overview.title}</h1>
          <p className={style({ margin: 0, marginTop: 4, font: 'body-sm', color: 'gray-700' })}>{B.overview.lead}</p>
        </header>
        <InterruptedBar items={items} flush />
        {groups.map((g) => (
          <section key={g.key} className={group} aria-label={C.panel.sectionCount(GROUP_LABEL[g.key](), g.rows.length)}>
            <h2 className={groupTitle}>
              {GROUP_LABEL[g.key]()}
              <span className={count}>{g.rows.length}</span>
            </h2>
            <ul className={list}>
              {g.rows.map((r, index) => (
                <OverviewRow key={r.item.id} item={r.item} channel={r.channel} kind={g.key} isFirst={index === 0} now={now} />
              ))}
            </ul>
          </section>
        ))}
        {!loaded ? (
          <div className={waiting}>
            <ProgressCircle size="S" isIndeterminate aria-label={B.page.loading} />
          </div>
        ) : groups.length ? null : (
          <div className={empty}>
            <p className={emptyText}>{B.overview.empty}</p>
            <Button variant="secondary" onPress={() => go(BOT_HOME)}>
              {B.page.goDefault}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
