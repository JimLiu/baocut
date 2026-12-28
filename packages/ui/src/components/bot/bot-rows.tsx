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
import More from '@react-spectrum/s2/icons/More';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { archivedBots, botRows, rowActions, type BotMark, type BotRow } from '../../model/bots.ts';
import { useChannels } from '../../state/channels-store.ts';
import { BOT_ADD, botRoute, hrefFor, type Route } from '../../state/shell-store.ts';
import { BotMenu, rowRoute } from './bot-menu.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import { BotGlyph, ChannelGlyph } from './channel-glyph.tsx';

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

function BotNavItem({ id, row, go }: { id: string; row: BotRow; go: (route: Route) => void }) {
  const label = rowLabel(row);
  return (
    <SideNavItem id={id} textValue={row.name} href={hrefFor(rowRoute(row))} data-bc-row="">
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
    </SideNavItem>
  );
}

/** Home 侧栏「Bots」段的行（docs/design/bots §11.1）：每个 bot 一行，最后是「添加 bot」。 */
export function useBotNavItems(go: (route: Route) => void): ReactElement[] {
  const channels = useChannels((s) => s.channels);
  const definitions = useChannels((s) => s.definitions);
  return [
    ...botRows({ channels, definitions }).map((row) => <BotNavItem key={row.key} id={row.key} row={row} go={go} />),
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

/** 段头右边：有归档的 bot 时多一枚「⋯」，点里面的一个打开它（恢复在它的页面上）；「＋」开「添加 bot」页。 */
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
      <ActionButton isQuiet size="S" aria-label={B.nav.add} onPress={() => go(BOT_ADD)}>
        <Add />
      </ActionButton>
    </>
  );
}
