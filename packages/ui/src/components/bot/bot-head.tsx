import type { ReactNode } from 'react';
import type { BotDefinitionSummary, Channel } from '@baocut/protocol';
import { ActionButton, Tooltip, TooltipTrigger } from '@react-spectrum/s2';
import ChevronLeft from '@react-spectrum/s2/icons/ChevronLeft';
import Settings from '@react-spectrum/s2/icons/Settings';
import ViewList from '@react-spectrum/s2/icons/ListBulleted';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { channelRow, definitionRow, headActions, type BotRow } from '../../model/bots.ts';
import { useBotLayout } from '../../state/bot-layout-store.ts';
import { useChannels, useChannelSummary } from '../../state/channels-store.ts';
import { botRoute, useShell } from '../../state/shell-store.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BotMenu } from './bot-menu.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import type { BotRouteView, BotSide } from './bot-side-state.ts';
import { BotGlyph } from './channel-glyph.tsx';
import { ChannelSpend } from './channel-view.tsx';

/**
 * 中间栏的标题（原型 page-bot.css「频道对话」那段、home 的会话头）：照 Home 的会话头一行，左右 12，占满标题栏那一段的高度。
 * 窄时它回到中间栏顶上（BotPage 包一层带分隔线的容器）。
 */
const row = style({
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  flexGrow: 1,
  minWidth: 0,
  height: 'full',
  boxSizing: 'border-box',
  paddingX: 12,
});
const title = style({
  flexShrink: 1,
  minWidth: 0,
  margin: 0,
  font: 'ui-sm',
  fontWeight: 'bold',
  color: 'gray-900',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});
const glyph = style({ display: 'flex', flexShrink: 0, marginEnd: 4 });
/** 说明的第一行跟在名称后面，占掉剩下的宽（基准 0：窄时它先让，名称后让，按钮不缩）；点开 bot 设置。 */
const purpose = style({
  flexGrow: 1,
  flexShrink: 1,
  flexBasis: 0,
  minWidth: 0,
  marginStart: 4,
  padding: 0,
  borderWidth: 0,
  borderRadius: 'sm',
  backgroundColor: 'transparent',
  textAlign: 'start',
  cursor: 'pointer',
  font: 'ui-xs',
  color: { default: 'gray-600', isEmpty: 'gray-500', ':hover': 'gray-900' },
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  outlineStyle: { default: 'none', ':focus-visible': 'solid' },
  outlineWidth: 2,
  outlineOffset: 2,
  outlineColor: 'focus-ring',
});
const grow = style({ flexGrow: 1 });
/** 开关显示右栏时的底色（app.css `.bc-panel-toggle[aria-expanded='true']` 读这个变量；S2 的安静按钮没有选中态）。 */
const toggleOnFill = style({ '--bc-panel-toggle-on': { type: 'backgroundColor', value: 'gray-100' } });
/** 开关右上角的点：有等你的事；数目在读屏名称里。 */
const toggleDot = style({ position: 'absolute', top: 2, insetEnd: 2, size: 8, borderRadius: 'full', backgroundColor: 'blue-900' });

/** 当前这一页的标题：bot 的头、记忆页或「添加 bot」页、总览页的标题；还没载入或不在了时没有。 */
export function BotHead({ route, side }: { route: BotRouteView; side: BotSide }) {
  if (route.view === 'add' || route.view === 'all')
    return (
      <div className={row}>
        <h1 className={title}>{route.view === 'add' ? B.add.title : B.overview.title}</h1>
      </div>
    );
  if (side.channel) return route.view === 'memory' ? <BotMemoryHead channel={side.channel} /> : <ChannelHead channel={side.channel} side={side} />;
  return side.definition ? <DefinitionHead definition={side.definition} /> : null;
}

function IconButton({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <TooltipTrigger>
      <ActionButton isQuiet size="S" aria-label={label} onPress={onPress}>
        {children}
      </ActionButton>
      <Tooltip>{label}</Tooltip>
    </TooltipTrigger>
  );
}

/**
 * bot 的头（docs/design/bots §11.3，原型 page-bot-channel.jsx `BotChannelHead`）：图标、名称、说明的第一行（点了改）、本月花费、
 * 设置、更多，最后是右栏「任务」的开关——有等你的事时右上角带点。用的是哪个模型写在输入框里，这里不重复。
 */
function BotHeadRow({
  row: bot,
  purpose: text,
  onSettings,
  onPurpose,
  spend,
  toggle,
}: {
  row: BotRow;
  purpose: string;
  onSettings: (() => void) | null;
  onPurpose: () => void;
  spend?: ReactNode;
  toggle?: ReactNode;
}) {
  const go = useShell((s) => s.go);
  return (
    <div className={row}>
      <span className={glyph} aria-hidden="true">
        <BotGlyph icon={bot.icon} color={bot.color} />
      </span>
      <h1 className={title}>{bot.name}</h1>
      <button type="button" className={purpose({ isEmpty: !text })} title={text || undefined} aria-label={text ? B.page.purpose(text) : B.page.writePurpose} onClick={onPurpose}>
        {text ? text.trim().split('\n')[0] : B.page.noPurpose}
      </button>
      {spend}
      {onSettings ? (
        <IconButton label={B.page.settings} onPress={onSettings}>
          <Settings />
        </IconButton>
      ) : null}
      <BotMenu row={bot} sections={headActions(bot)} go={go} />
      {toggle}
    </div>
  );
}

function ChannelHead({ channel, side }: { channel: Channel; side: BotSide }) {
  const summary = useChannelSummary(channel.id);
  const definitions = useChannels((s) => s.definitions);
  const open = (section?: 'basic') => useBotLayout.getState().setDialog({ kind: 'settings', channelId: channel.id, ...(section ? { section } : {}) });
  const on = side.shown && !side.active && side.sideKind === 'tasks';
  if (!summary) return null;
  return (
    <BotHeadRow
      row={channelRow(summary, definitions)}
      purpose={channel.purpose}
      onSettings={() => open()}
      onPurpose={() => open('basic')}
      spend={<ChannelSpend channelId={channel.id} />}
      toggle={
        <TooltipTrigger>
          <ActionButton
            isQuiet
            size="S"
            aria-label={C.channel.tasks(side.waiting)}
            aria-expanded={on}
            onPress={() => (on ? side.hide() : side.selectFixed('tasks'))}
            UNSAFE_className={`bc-panel-toggle ${toggleOnFill}`}
          >
            <ViewList />
            {side.waiting > 0 ? <span className={toggleDot} aria-hidden="true" /> : null}
          </ActionButton>
          <Tooltip>{C.panel.title}</Tooltip>
        </TooltipTrigger>
      }
    />
  );
}

/** 还没用过的内置 bot：改设置就建出来；没启用的先启用。 */
function DefinitionHead({ definition }: { definition: BotDefinitionSummary }) {
  const enabled = definition.isDefault || definition.enabled;
  const { setDialog } = useBotLayout.getState();
  return (
    <BotHeadRow
      row={definitionRow(definition)}
      purpose={definition.purpose}
      onSettings={enabled ? () => setDialog({ kind: 'settings', definitionId: definition.id }) : null}
      onPurpose={() => setDialog(enabled ? { kind: 'settings', definitionId: definition.id, section: 'basic' } : { kind: 'enable', definitionId: definition.id })}
    />
  );
}

/** 记忆页的标题（原型 page-bot-memory.jsx `BotMemoryHead`）：「‹ 记忆 · bot 名」。 */
function BotMemoryHead({ channel }: { channel: Channel }) {
  const go = useShell((s) => s.go);
  return (
    <div className={row}>
      <IconButton label={C.detail.back} onPress={() => go(botRoute(channel.id))}>
        <ChevronLeft />
      </IconButton>
      <h1 className={title}>{`${C.memory.title} · ${channel.name}`}</h1>
      <span className={grow} />
    </div>
  );
}
