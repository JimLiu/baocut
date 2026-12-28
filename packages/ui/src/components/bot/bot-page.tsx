import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { Id } from '@baocut/protocol';
import { Button, ProgressCircle } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { BOT_NARROW, fullColumns, fullSplit, sideTabFromRoute, sideWidth, type BotSideTab, type FullLeft } from '../../model/bot-side.ts';
import { narrowShowsConversation } from '../../model/workspace.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { definitionDraftKey, moveBotDraft } from '../../state/bot-draft.ts';
import { useBotLayout } from '../../state/bot-layout-store.ts';
import { useChannels } from '../../state/channels-store.ts';
import { BOT_HOME, botRoute, useShell, type BotView } from '../../state/shell-store.ts';
import { syncWorkItemSubscriptions } from '../../state/work-items-store.ts';
import { HomeSidebar } from '../home-sidebar.tsx';
import { botContentRegion, botMainRegion, botSideRegion } from '../pane-edges.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BotAddPage } from './bot-add.tsx';
import { BotHead } from './bot-head.tsx';
import { BotOutputView } from './bot-output-view.tsx';
import { useBotSide } from './bot-side-state.ts';
import { BotStart } from './bot-start.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import { BOT_HOME_TAB, BOT_MAIN_PANEL, BOT_SIDE_PANEL, BotSideSeam, botSideTabId } from './bot-side-tabs.tsx';
import { ChannelMemoryPage } from './channel-memory-page.tsx';
import { ChannelView } from './channel-view.tsx';
import { TaskDetail } from './task-detail.tsx';
import { TaskPanel } from './task-panel.tsx';

const layout = style({ display: 'flex', flexGrow: 1, minHeight: 0, minWidth: 0 });
const content = style({ position: 'relative', display: 'flex', flexGrow: 1, minWidth: 0, minHeight: 0 });
const main = style({ display: { default: 'flex', isHidden: 'none' }, flexDirection: 'column', flexGrow: 1, minWidth: 0, minHeight: 0 });
/** 右栏：宽时定宽（分隔条拖），占满或窄时铺满主区。分界由分隔条画，没有分隔条时（铺满）不要边。 */
const side = style({
  display: 'flex',
  flexDirection: 'column',
  flexGrow: { default: 0, isFull: 1 },
  flexShrink: 0,
  maxWidth: 'full',
  minWidth: 0,
  minHeight: 0,
  boxSizing: 'border-box',
  backgroundColor: 'layer-1',
});
const panel = style({ display: 'flex', flexDirection: { default: 'column', isSplit: 'row' }, flexGrow: 1, minWidth: 0, minHeight: 0 });
const column = style({ display: 'flex', flexDirection: 'column', flexGrow: { default: 0, isMain: 1 }, flexShrink: { default: 0, isMain: 1 }, minWidth: 0, minHeight: 0 });
const hint = style({ maxWidth: 360, margin: 'auto', padding: 24, textAlign: 'center', font: 'body-sm', color: 'gray-600' });
/** 窄时中间栏的标题回到中间栏顶上（同 Home 窄时的会话头）：至少 56 高，下边 2px 的分隔。 */
const narrowHead = style({
  display: 'flex',
  alignItems: 'center',
  flexShrink: 0,
  minHeight: 56,
  boxSizing: 'border-box',
  paddingX: 8,
  borderBottomWidth: 2,
  borderTopWidth: 0,
  borderStartWidth: 0,
  borderEndWidth: 0,
  borderStyle: 'solid',
  borderColor: 'gray-100',
});
const centered = style({ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, flexGrow: 1, font: 'ui', color: 'gray-700' });

/** 中间栏与右栏的左右缘交给标题栏（pane-edges）：React 19 的 ref 回调带清理，不会拿 null 再调一次。 */
const mainRegionRef = (element: HTMLDivElement | null) => (element ? botMainRegion(element) : undefined);
const sideRegionRef = (element: HTMLElement | null) => (element ? botSideRegion(element) : undefined);

/** 任务镜像只订打开的那个 bot（技术方案 §16.2）；离开 bot 页退订。 */
function useWorkItemSubscription(channelId: Id | null) {
  const runtime = useRuntime();
  useEffect(() => {
    syncWorkItemSubscriptions(runtime.client, channelId ? [channelId] : []);
  }, [runtime, channelId]);
  useEffect(() => () => syncWorkItemSubscriptions(runtime.client, []), [runtime]);
}

/**
 * 量主区的宽，写进 store（标题栏也要知道窄不窄）。宽窄切换照 Home（`narrowShowsConversation`）：变窄时焦点在中间栏、
 * 或右栏本来收着就选中间栏的页签，否则右栏选着的页签留着；变宽时窄里开着的右栏跟过去。第一次量到时只记下来，
 * 窄的窗口打开时右栏默认收起。
 */
function useMainWidth(): (element: HTMLDivElement | null) => (() => void) | void {
  const wasNarrow = useRef<boolean | null>(null);
  return useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const offRegion = botContentRegion(element);
    const sync = () => {
      const width = Math.round(element.getBoundingClientRect().width);
      if (!width) return;
      const narrow = width < BOT_NARROW;
      const before = wasNarrow.current;
      wasNarrow.current = narrow;
      const store = useBotLayout.getState();
      if (before !== null && before !== narrow) {
        if (narrow) store.setNarrowShown(!narrowShowsConversation(!!document.activeElement?.closest('[data-bot-main]'), store.wideHidden === false));
        else if (store.narrowShown) store.setWideHidden(false);
      }
      store.setMainWidth(width);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    return () => {
      observer.disconnect();
      offRegion();
    };
  }, []);
}

/**
 * bot 页（docs/design/bots §11.3，原型 page-bot.jsx `BotPage`）：左边是 Home 的侧栏，中间是对话（或记忆页、「添加 bot」页），
 * 右栏照 Home 的功能区是一组页签：「任务」固定页签，后面是打开的任务与产物。页签条与中间栏的标题在标题栏里
 * （BotTitleBar），右栏的状态与动作在 useBotSide，两边读同一份 store。
 * 宽时中间与右栏之间有分隔条，宽按当前页签的形态（任务面板 340、任务更宽、产物把中间压到 440 左右），拖过的各记各的。
 * 占满：中间收起，右栏占满主区并分成两栏——左边是当前页签的上一层（产物的上一层是它的任务），右边是当前页签；两栏之间也能拖。
 * 窄（主区窄于 880）：只剩一栏，中间栏变成页签条最前面的固定页签，它的标题放回中间栏顶上；记忆页与添加页没有右栏，窄时照旧。
 * 旧链接的 view: 'task'（任务详情占满主区）进来时换成占满。
 */
export function BotPage({
  channelId: routeChannelId,
  definitionId,
  workItemId,
  view,
  output,
}: {
  channelId: Id | null;
  definitionId: string | null;
  workItemId: Id | null;
  view: BotView;
  output: string | null;
}) {
  const go = useShell((s) => s.go);
  const ready = useChannels((s) => s.ready);
  const route = { channelId: routeChannelId, ...(definitionId ? { definitionId } : {}), workItemId, view, ...(output ? { output } : {}) };
  const s = useBotSide(route);
  const { channel, definition, active, shown, full, single } = s;
  const contentRef = useMainWidth();
  const mainWidth = useBotLayout((st) => st.mainWidth);
  const widths = useBotLayout((st) => st.widths);

  // 内置 bot 建出来了（发了第一句、改了设置，或别的窗口建的）：没发出去的话跟过来，地址原地换成它的对话。
  const openId = channel?.id ?? null;
  const conversationId = channel?.conversationId ?? null;
  const startedFrom = definition?.id ?? null;
  useEffect(() => {
    if (!openId || !conversationId || !startedFrom) return;
    moveBotDraft(startedFrom, conversationId);
    if (definitionId && view === 'channel') useShell.getState().replace(botRoute(openId));
  }, [openId, conversationId, startedFrom, definitionId, view]);

  // 路由里的任务没开就开一个页签（页签簿按频道各记一份，见 model/bot-side.ts）。
  useEffect(() => {
    if (s.tabs !== s.stored) useBotLayout.getState().setBook(s.bookKey, s.tabs);
  }, [s.tabs, s.stored, s.bookKey]);
  // 旧的展开链接：换成占满，路由回到频道。
  useEffect(() => {
    if (view !== 'task') return;
    useBotLayout.getState().setFull(s.bookKey, true);
    useShell.getState().replace({ tab: 'bot', channelId: openId ?? routeChannelId, workItemId, view: 'channel' });
  }, [view]);

  const cols = shown && full ? fullColumns(active, s.sideKind ?? 'tasks') : null;
  useWorkItemSubscription(openId);

  const setWidth = (key: string, width: number | null) => useBotLayout.getState().setWidth(key, width);
  const detailChannel = channel?.id ?? null;
  const openTask = (id: Id) => s.selectTab(sideTabFromRoute(id)!);
  const openOutput = (id: Id) => (key: string) => s.selectTab(sideTabFromRoute(id, key)!);
  const taskDetail = (key: string, tab: BotSideTab) => (
    <TaskDetail key={key} workItemId={tab.workItemId} channelId={detailChannel} onClose={() => s.closeTab(tab)} onOpenOutput={openOutput(tab.workItemId)} />
  );
  const tabContent = (tab: BotSideTab) =>
    tab.kind === 'output' ? <BotOutputView key={tab.key} tab={tab} onOpenTask={() => openTask(tab.workItemId)} /> : taskDetail(tab.key, tab);
  const fixedContent = () =>
    channel ? <TaskPanel key={channel.id} channelId={channel.id} selectedId={active?.kind === 'task' ? active.workItemId : null} /> : null;
  // 占满时产物的左栏是它的任务：关掉它的「⋯ › 删除记录」时关的是产物页签。
  const leftContent = (left: FullLeft) =>
    left === 'task' ? (active ? taskDetail(`left:${active.workItemId}`, active) : null) : fixedContent();

  let center: ReactNode;
  // 同一个 bot 建出来前后用同一个键：输入框不重挂，焦点还在。别的 bot 换实例，回复目标、「显示更早的」不串过去。
  const key = definition ? definitionDraftKey(definition.id) : openId;
  if (view === 'add') center = <BotAddPage />;
  else if (channel) center = view === 'memory' ? <ChannelMemoryPage channel={channel} /> : <ChannelView key={key} channel={channel} definition={definition} />;
  else if (definition) center = <BotStart key={key} definition={definition} />;
  else
    center = ready ? (
      <div className={centered}>
        <span>{B.page.missing}</span>
        <Button variant="secondary" onPress={() => go(BOT_HOME)}>
          {B.page.goDefault}
        </Button>
      </div>
    ) : (
      <div className={centered}>
        <ProgressCircle isIndeterminate aria-label={B.page.loading} />
        <span>{B.page.loading}</span>
      </div>
    );

  const sized = shown && !s.narrow && !full && mainWidth > 0 ? sideWidth(s.mode, widths[s.mode], mainWidth) : null;
  let body: ReactNode = null;
  if (cols) {
    const key = `full:${cols.left}`;
    const split = fullSplit(cols.left, widths[key], mainWidth);
    body = (
      <div className={panel({ isSplit: true })}>
        <div className={column({ isMain: false })} style={{ width: split.width }}>
          {leftContent(cols.left)}
        </div>
        <BotSideSeam
          {...split}
          grows
          label={C.side.resizeSplit}
          onResize={(w) => setWidth(key, fullSplit(cols.left, w, mainWidth).width)}
          onReset={() => setWidth(key, null)}
        />
        <div className={column({ isMain: true })}>
          {cols.right ? tabContent(cols.right) : <p className={hint}>{B.page.emptySide}</p>}
        </div>
      </div>
    );
  } else if (shown) {
    body = active ? tabContent(active) : s.sideKind ? fixedContent() : null;
  }
  const selectedTab = s.tabs.active ?? `fixed:${s.sideKind}`;

  return (
    <div className={layout}>
      <HomeSidebar />
      <div ref={contentRef} className={content}>
        <div
          ref={mainRegionRef}
          className={main({ isHidden: shown && (full || single) })}
          data-bot-main=""
          {...(single ? { id: BOT_MAIN_PANEL, role: 'tabpanel', 'aria-labelledby': botSideTabId(BOT_HOME_TAB) } : {})}>
          {single ? (
            <div className={narrowHead}>
              <BotHead route={route} side={s} />
            </div>
          ) : null}
          {center}
        </div>
        {sized ? (
          <BotSideSeam {...sized} label={C.side.resize} onResize={(w) => setWidth(s.mode, sideWidth(s.mode, w, mainWidth).width)} onReset={() => setWidth(s.mode, null)} />
        ) : null}
        {shown ? (
          <aside ref={sideRegionRef} className={side({ isFull: !sized })} style={sized ? { width: sized.width } : undefined} aria-label={C.side.label}>
            <div id={BOT_SIDE_PANEL} role="tabpanel" className={panel({ isSplit: false })} aria-labelledby={botSideTabId(selectedTab)}>
              {body}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
