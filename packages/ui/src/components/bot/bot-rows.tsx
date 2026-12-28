import type { ReactElement } from 'react';
import {
  ActionButton,
  Header,
  Heading,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  ProgressCircle,
  SideNavItem,
  SideNavItemContent,
  SideNavItemLink,
  Text,
} from '@react-spectrum/s2';
import Add from '@react-spectrum/s2/icons/Add';
import ListBulleted from '@react-spectrum/s2/icons/ListBulleted';
import More from '@react-spectrum/s2/icons/More';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import type { Id, WorkItem } from '@baocut/protocol';
import { needsUser } from '@baocut/protocol';
import { archivedBots, botRows, rowActions, rowTasks, type BotMark, type BotRow } from '../../model/bots.ts';
import { useChannels } from '../../state/channels-store.ts';
import { BOT_ADD, BOT_ALL, botRoute, hrefFor, type Route } from '../../state/shell-store.ts';
import { useWorkItemChannels, useWorkItems } from '../../state/work-items-store.ts';
import { BotMenu, rowRoute } from './bot-menu.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import { BotGlyph, ChannelGlyph } from './channel-glyph.tsx';
import { TaskTitle } from './task-title.tsx';

/** SideNav 把文字放在 auto 宽的网格列里：允许它收窄，名字才会省略而不是溢出到行尾按钮下面。 */
const fit = style({ minWidth: 0 });
const line = style({ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, width: 'full' });
const lineName = style({ flexGrow: 1, flexBasis: 0, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const tail = style({ display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, size: 16 });
const dot = style({ size: 8, borderRadius: 'full', backgroundColor: { mark: { waiting: 'blue-900', fresh: 'green-900' } } });

function Mark({ mark }: { mark: BotMark }) {
  return (
    <span className={tail}>
      {mark === 'working' ? <ProgressCircle size="S" isIndeterminate aria-label={B.nav.mark.working} /> : <span className={dot({ mark })} />}
    </span>
  );
}

/** 读屏与悬停的名字：行尾只有一个标记，等着处理的写出有几件。 */
const rowLabel = (row: BotRow) => (row.mark ? B.nav.row(row.name, row.mark === 'waiting' ? B.nav.waiting(row.needsYou) : B.nav.mark[row.mark]) : row.name);

/** 展开后的一件任务：点了打开那个 bot，右栏是这件任务。 */
function TaskNavItem({ id, item }: { id: string; item: WorkItem }) {
  const mark: BotMark = needsUser(item) ? 'waiting' : 'working';
  const label = B.nav.row(item.title, B.nav.mark[mark]);
  return (
    <SideNavItem id={id} textValue={item.title} href={hrefFor({ tab: 'bot', channelId: item.channelId, workItemId: item.id, view: 'channel' })} data-bc-row="">
      <SideNavItemContent>
        <SideNavItemLink aria-label={label}>
          <Text styles={fit}>
            <span className={line} title={label}>
              <span className={lineName}>
                <TaskTitle item={item} />
              </span>
              <Mark mark={mark} />
            </span>
          </Text>
        </SideNavItemLink>
      </SideNavItemContent>
    </SideNavItem>
  );
}

function BotNavItem({ id, row, tasks, go }: { id: string; row: BotRow; tasks: readonly WorkItem[]; go: (route: Route) => void }) {
  const label = rowLabel(row);
  const expandable = row.openTasks > 0;
  return (
    <SideNavItem
      id={id}
      textValue={row.name}
      href={hrefFor(rowRoute(row))}
      hasChildItems={expandable}
      data-bc-row=""
      data-bc-tasks={expandable ? '' : undefined}>
      <SideNavItemContent>
        <SideNavItemLink aria-label={label}>
          <BotGlyph icon={row.icon} color={row.color} />
          <Text styles={fit}>
            <span className={line} title={label}>
              <span className={lineName}>{row.name}</span>
              {row.mark ? <Mark mark={row.mark} /> : null}
            </span>
          </Text>
        </SideNavItemLink>
        <BotMenu row={row} sections={rowActions(row)} go={go} />
      </SideNavItemContent>
      {tasks.map((item) => (
        <TaskNavItem key={item.id} id={`${id}/${item.id}`} item={item} />
      ))}
    </SideNavItem>
  );
}

const NO_TASKS: readonly WorkItem[] = [];

/**
 * Home 侧栏「Bots」段的行（docs/design/bots §11.1）：每个 bot 一行，最后是「添加 bot」。
 * 有等用户处理或正在做的任务的能展开，列出这些任务；`expanded` 是展开着的行，段收起时传 null，不显示的不订阅。
 */
export function useBotNavItems(go: (route: Route) => void, expanded: ReadonlySet<string> | null): ReactElement[] {
  const channels = useChannels((s) => s.channels);
  const definitions = useChannels((s) => s.definitions);
  const byChannel = useWorkItems((s) => s.byChannel);
  const rows = botRows({ channels, definitions });
  const openId = (row: BotRow): Id | null => (row.openTasks > 0 && expanded?.has(row.key) ? (row.channel?.id ?? null) : null);
  useWorkItemChannels(rows.flatMap((row) => openId(row) ?? []));
  const tasksOf = (row: BotRow) => {
    const id = openId(row);
    return id ? rowTasks(byChannel[id]?.items ?? NO_TASKS) : NO_TASKS;
  };
  return [
    ...rows.map((row) => <BotNavItem key={row.key} id={row.key} row={row} tasks={tasksOf(row)} go={go} />),
    <SideNavItem key="bots/add" id="bots/add" textValue={B.nav.add} href={hrefFor(BOT_ADD)}>
      <SideNavItemContent>
        <SideNavItemLink>
          <Add />
          <Text>{B.nav.add}</Text>
        </SideNavItemLink>
      </SideNavItemContent>
    </SideNavItem>,
  ];
}

/** 段头右边：有归档的 bot 时多一枚「⋯」，点里面的一个打开它（恢复在它的页面上）；列表按钮开总览页，「＋」开「添加 bot」页。 */
export function BotSectionActions({ go }: { go: (route: Route) => void }) {
  const archived = archivedBots(useChannels((s) => s.channels));
  return (
    <>
      {archived.length ? (
        <MenuTrigger>
          <ActionButton isQuiet size="S" aria-label={B.nav.archivedMenu}>
            <More />
          </ActionButton>
          <Menu aria-label={B.nav.archivedMenu} onAction={(id) => go(botRoute(String(id)))}>
            <MenuSection>
              <Header>
                <Heading>{B.nav.archived}</Heading>
              </Header>
              {archived.map((channel) => (
                <MenuItem key={channel.id} id={channel.id} textValue={channel.name}>
                  <ChannelGlyph channel={channel} />
                  <Text>{channel.name}</Text>
                </MenuItem>
              ))}
            </MenuSection>
          </Menu>
        </MenuTrigger>
      ) : null}
      <ActionButton isQuiet size="S" aria-label={B.overview.title} onPress={() => go(BOT_ALL)}>
        <ListBulleted />
      </ActionButton>
      <ActionButton isQuiet size="S" aria-label={B.nav.add} onPress={() => go(BOT_ADD)}>
        <Add />
      </ActionButton>
    </>
  );
}
