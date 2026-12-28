import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_AGENT_MODE, type TimelineItem } from '@baocut/protocol';
import { Button, ToastQueue } from '@react-spectrum/s2';
import { lightDark, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { OUTPUT_COPY, THREAD_HISTORY_COPY } from '../../copy.ts';
import { conversationOutputs, outputsByMessage, type ConversationOutput } from '../../model/conversation-outputs.ts';
import { gapBetween, rowKind, showFooter, turns, type RowKind, type Turn } from '../../model/agent-turn.ts';
import { buildThread, isArtifactComment, type ThreadBlock } from '../../model/thread.ts';
import { freshVideoCards, openingVideo, threadCards, videoCardKeys, type ThreadCard } from '../../model/video-cards.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useConversationMeta } from '../../state/directory-store.ts';
import { useJobs } from '../../state/jobs-store.ts';
import { useSetting } from '../../state/settings-store.ts';
import { useShell } from '../../state/shell-store.ts';
import { useSpace } from '../../state/space-store.ts';
import { useTimelineHasEarlier } from '../../state/timeline-store.ts';
import { ApprovalCard } from './approval-card.tsx';
import { ArtifactComment } from './artifact-comment.tsx';
import { useBotItemRenderer, useBotThreadExtras, type BotItemRenderer } from './bot-items.ts';
import { PlanCard } from './plan-card.tsx';
import { QuestionCard } from './question-card.tsx';
import {
  beginScrollbarDrag,
  endScrollbarDrag,
  initialFollowState,
  isNearBottom,
  isUpwardKey,
  nextFollowState,
  recordUpwardIntent,
  REFOLLOW_PX,
  shouldPin,
  upwardIntentRemaining,
  type FollowState,
} from './follow-bottom.ts';
import { ConversationFindBar } from './conversation-find.tsx';
import { AgentMessage, NoticeLine, UserMessage } from './messages.tsx';
import { OutputCard } from './output-card.tsx';
import { StepsGroup } from './steps-group.tsx';
import { TaskFooter } from './task-footer.tsx';
import { ForkMarker } from './fork-marker.tsx';
import { ImportedMarker } from './imported-marker.tsx';
import { DownloadCard, useJobsForPlacement } from './video-card-rows.tsx';
import { RecordingCard } from '../recording/recording-card.tsx';

const scroller = style({ flexGrow: 1, minHeight: 0, overflowY: 'auto' });
export const column = style({
  display: 'flex',
  flexDirection: 'column',
  width: 'full',
  maxWidth: '[760px]',
  marginX: 'auto',
  paddingX: 24,
  paddingY: 24,
  boxSizing: 'border-box',
  outlineStyle: 'none',
});

/** 线程里回复正文、步骤行与页脚用的颜色（agent-thread.css 读这些变量）。 */
export const threadVars = style({
  '--bc-at-text': { type: 'color', value: 'gray-800' },
  '--bc-at-heading': { type: 'color', value: 'gray-900' },
  '--bc-at-muted': { type: 'color', value: 'gray-600' },
  '--bc-at-faint': { type: 'color', value: 'gray-500' },
  '--bc-at-link': { type: 'color', value: 'blue-900' },
  '--bc-at-link-hover': { type: 'color', value: 'blue-1000' },
  '--bc-at-hunk': { type: 'color', value: 'blue-900' },
  '--bc-at-shimmer': { type: 'color', value: 'gray-700' },
  '--bc-at-shimmer-hi': { type: 'color', value: 'gray-300' },
  '--bc-at-err-text': { type: 'color', value: 'red-900' },
  '--bc-at-err-strong': { type: 'color', value: 'red-1000' },
  '--bc-at-add-text': { type: 'color', value: 'green-1100' },
  '--bc-at-del-text': { type: 'color', value: 'red-1100' },
  '--bc-at-code-bg': { type: 'backgroundColor', value: 'gray-100' },
  '--bc-at-code-bg-hover': { type: 'backgroundColor', value: 'gray-200' },
  '--bc-at-time-bg': { type: 'backgroundColor', value: 'blue-100' },
  '--bc-at-time-bg-hover': { type: 'backgroundColor', value: 'blue-200' },
  '--bc-at-row-hover': { type: 'backgroundColor', value: 'gray-75' },
  '--bc-at-pre-bg': { type: 'backgroundColor', value: 'gray-50' },
  '--bc-at-err-bg': { type: 'backgroundColor', value: 'red-100' },
  '--bc-at-add-bg': { type: 'backgroundColor', value: 'green-100' },
  '--bc-at-del-bg': { type: 'backgroundColor', value: 'red-100' },
  // 查找命中：深色下用亮底配深色字（同浏览器的页内查找），浅底在深色里认不出来。
  '--bc-at-find-bg': { type: 'backgroundColor', value: lightDark('yellow-200', 'yellow-1000') },
  '--bc-at-find-current-bg': { type: 'backgroundColor', value: lightDark('orange-300', 'orange-900') },
  '--bc-at-find-text': { type: 'color', value: lightDark('gray-900', 'gray-25') },
  '--bc-at-line': { type: 'borderColor', value: 'gray-200' },
  '--bc-at-quote': { type: 'borderColor', value: 'gray-300' },
  '--bc-at-err-line': { type: 'borderColor', value: 'red-300' },
  // 网页要用户来的提示（docs/design/browser §7）：橙色底与描边、橙色图标。
  '--bc-at-note-bg': { type: 'backgroundColor', value: 'orange-100' },
  '--bc-at-note-line': { type: 'borderColor', value: 'orange-300' },
  '--bc-at-note-icon': { type: 'color', value: 'orange-900' },
  '--bc-at-focus': { type: 'outlineColor', value: 'focus-ring' },
});

/** 线程顶上「加载更早的消息」：居中，与第一行隔开。 */
const history = style({ display: 'flex', justifyContent: 'center', marginBottom: 24 });

/** 一行：回复下面挂着产物时，两者之间 8。 */
const row = style({ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 });

/** 回复下面的产物（原型 apprail.css `.chat-outputs` :126）：竖排，与回复正文对齐（头像 24 + 间距 12）。 */
const messageOutputs = style({ display: 'flex', flexDirection: 'column', gap: 8, marginStart: '[var(--bc-agent-indent, 36px)]' });

export function Thread({
  items,
  conversationId,
  running,
  empty,
  find,
  header,
}: {
  items: readonly TimelineItem[];
  conversationId: string;
  running: boolean;
  empty?: ReactNode;
  /**
   * 跟线程一起滚、排在最前面的内容（Bot 任务详情的任务信息，需求 §11.6 的修订稿）：直接放进滚动区，
   * 所以里面可以有贴在顶上（sticky）的一行。有它时打开停在顶上、先不跟底（原型 page-bot-tasks.jsx `BotTaskDetail`：
   * 先看到等你的问题与任务信息）；滚到底后照常跟上。
   */
  header?: ReactNode;
  /** 在会话中查找的查找条开着（产品设计 §3.2.2）：`focus` 每变一次光标回到搜索框。 */
  find?: { focus: number; onClose(): void } | null;
}) {
  const botRenderer = useBotItemRenderer();
  const unread = useBotThreadExtras()?.unread ?? null;
  // 没有 Bot 渲染器（普通会话）时 Bot 条目不占一行；作品页面上的评论例外，它是用户说的话，要看得到。
  const blocks = useMemo(() => {
    const all = buildThread(items);
    return botRenderer ? all : all.filter((block) => block.type !== 'bot' || isArtifactComment(block.item));
  }, [items, botRenderer]);
  const meta = useConversationMeta(conversationId);
  const defaultMode = useSetting('agent.defaultAccessMode') ?? DEFAULT_AGENT_MODE;
  const entries = useSpace((s) => s.entries);
  const projectId = meta?.projectId ?? null;
  const cwd = meta?.cwd;
  // 每条回复下面的文件：与会话头「产物」同源（conversation-outputs.ts），按任务归到它最后一条回复下面，不截断。
  // 视频不在这里：视频卡一条会话一部视频一张，挂在最后的引用或还在跑的活所在的最新一轮后面（video-cards.ts）。
  const outputs = useMemo(
    () =>
      outputsByMessage(
        items,
        conversationOutputs({ id: conversationId, projectId, cwd }, items, entries, Infinity).filter((output) => output.kind !== 'video'),
      ),
    [items, entries, conversationId, projectId, cwd],
  );
  const jobs = useJobsForPlacement();
  const cards = useMemo(
    () => threadCards({ blocks, items, jobs, conversationId, entries }),
    [blocks, items, jobs, conversationId, entries],
  );
  useOpenFreshVideos(cards, items, conversationId);
  const showColumn = blocks.length > 0 || running;
  const { scrollerRef, columnRef, keepPosition, reveal } = useFollowBottom(conversationId, blocks, showColumn, !header);
  const hasEarlier = useTimelineHasEarlier(conversationId);

  // 「当前」的内容块：步骤组在跑时摘要行换成正在跑的那一步。
  const lastContent = blocks.findLast((block) => block.type !== 'task');
  const turnList = useMemo(() => turns(blocks), [blocks]);
  // 失败的恢复区只挂在最后一个任务上，而且会话空闲时才出：之后又跑过别的，旧的失败就不再给出路。
  const lastTask = blocks.findLast((block) => block.type === 'task');
  const recoverable = !running && lastTask?.type === 'task' && lastTask.item.status === 'failed' ? lastTask.item : undefined;
  // 会话还在「先给方案」、最后一个任务做完了：页脚下面给「按方案实施」（没有方案审批的 Agent 也能接着实施，§3.12）。
  // 没切过访问模式的会话按设置里的默认算，和输入框的访问模式一致。
  const mode = meta?.accessMode ?? defaultMode;
  const implementable = !running && mode === 'plan' && lastTask?.type === 'task' && lastTask.item.status === 'completed' ? lastTask.item : undefined;

  // 行间距按相邻种类定（gapBetween）；页脚挂在每一轮最后一行下面，任务状态行本身不占一行。
  const footerAfter = new Map(turnList.map((turn, i) => [turn.end, { turn, last: i === turnList.length - 1 }]));
  const rows: ReactNode[] = [];
  let prev: RowKind | null = null;
  let prevHasCards = false;
  blocks.forEach((block, i) => {
    if (block.type !== 'task') {
      const kind = rowKind(block);
      // 频道上次看到之后的第一条（Bot 的「你不在时」）：前面一条「以下是新消息」细线；第一行前面不画。
      if (unread && block.id === unread.itemId && rows.length > 0) {
        rows.push(
          <div key="bot-unread" style={{ marginTop: gapBetween(prev, kind, prevHasCards) }}>
            {unread.node}
          </div>,
        );
      }
      rows.push(
        <div key={block.id} className={row} style={{ marginTop: gapBetween(prev, kind, prevHasCards) }}>
          <Block
            block={block}
            conversationId={conversationId}
            cwd={cwd}
            live={running && block === lastContent}
            outputs={block.type === 'agent' ? outputs.get(block.id) : undefined}
            bot={botRenderer}
          />
          {cards.has(block.id) ? <ThreadCards cards={cards.get(block.id)!} conversationId={conversationId} /> : null}
        </div>,
      );
      prev = kind;
      prevHasCards = !!cards.get(block.id)?.length || (block.type === 'agent' && !!outputs.get(block.id)?.length);
    }
    const foot = footerAfter.get(i);
    if (!foot) return;
    const live = turnLive(foot.turn, running && foot.last);
    if (!showFooter(foot.turn, live)) return;
    rows.push(
      <div key={`footer/${block.id}`} style={{ marginTop: gapBetween(prev, 'footer') }}>
        <TaskFooter
          turn={foot.turn}
          live={live}
          conversationId={conversationId}
          recover={!!recoverable && foot.turn.task?.id === recoverable.id}
          implementPlan={!!implementable && foot.turn.task?.id === implementable.id}
        />
      </div>,
    );
    prev = 'footer';
    prevHasCards = false;
  });

  // 查找条在滚动区外面（不随消息滚走），也不在朗读新消息的 log 区里。
  return (
    <>
      {find && showColumn ? (
        <ConversationFindBar
          conversationId={conversationId}
          items={items}
          columnRef={columnRef}
          reveal={reveal}
          keepPosition={keepPosition}
          focus={find.focus}
          onClose={find.onClose}
        />
      ) : null}
      <div ref={scrollerRef} className={`${scroller} bc-scroll`}>
        {header}
        {!showColumn ? (
          empty
        ) : (
          <div ref={columnRef} className={`${column} ${threadVars}`} role="log" aria-live="polite" aria-relevant="additions" tabIndex={-1}>
            {hasEarlier ? <LoadEarlier key={conversationId} conversationId={conversationId} keepPosition={keepPosition} /> : null}
            {rows}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * 会话只先载了最近若干轮（架构设计 §11.3）：线程顶上给「加载更早的消息」，每点一次往前接一页。
 * 写进镜像前记下滚动位置，前插后补回，读到的那一行留在原处。
 */
function LoadEarlier({ conversationId, keepPosition }: { conversationId: string; keepPosition: () => void }) {
  const runtime = useRuntime();
  const [pending, setPending] = useState(false);
  const load = async () => {
    setPending(true);
    try {
      await runtime.loadEarlier(conversationId, keepPosition);
    } catch (error) {
      ToastQueue.negative(THREAD_HISTORY_COPY.failed(error instanceof Error ? error.message : String(error)), { timeout: 5000 });
    } finally {
      setPending(false);
    }
  };
  return (
    <div className={history} data-thread-history>
      <Button variant="secondary" fillStyle="outline" size="S" isPending={pending} onPress={() => void load()}>
        {pending ? THREAD_HISTORY_COPY.loading : THREAD_HISTORY_COPY.loadEarlier}
      </Button>
    </div>
  );
}

/**
 * 视频卡第一次出现时在功能区打开那部视频（产品设计 §3.3，shell-store `openVideoBeside`）。线程在会话记录读完后才挂，
 * Job 镜像也到了时记下这一刻已有的卡，它们不算；之后新出现的、知道在哪打开的，等能看了（时间线上有了内容）各打开一次，
 * 用户关掉后不再打开。
 */
function useOpenFreshVideos(cards: Map<string, ThreadCard[]>, items: readonly TimelineItem[], conversationId: string) {
  const jobsReady = useJobs((s) => s.ready);
  const seen = useRef<{ conversationId: string; keys: Set<string> } | null>(null);
  useEffect(() => {
    if (!jobsReady) return;
    if (seen.current?.conversationId !== conversationId) {
      seen.current = { conversationId, keys: new Set(videoCardKeys(cards)) };
      return;
    }
    const { keys } = seen.current;
    for (const card of freshVideoCards(cards, keys, openingVideo(items)?.videoId ?? null)) {
      keys.add(card.key);
      if (card.video.video) useShell.getState().openVideoBeside(card.video.video, conversationId);
    }
  }, [cards, items, conversationId, jobsReady]);
}

/** 这一轮在不在跑：有任务看任务的状态；还没有任务时，会话在跑的最后一轮算在跑。 */
function turnLive(turn: Turn, runningLast: boolean): boolean {
  if (turn.task) return turn.task.status === 'running' || turn.task.status === 'stopping';
  return runningLast;
}

/**
 * 跟到底：跟底时内容或视口尺寸一变就钉到底（同一帧合并成一次）；只有带向上输入证据的 scrollTop 变小才脱钩，
 * 滚回距底 1px 内重新跟上。规则见 follow-bottom.ts。`followAtStart` 为 false 时打开先停在顶上，滚到底才跟上。
 */
function useFollowBottom(conversationId: string, blocks: unknown, showColumn: boolean, followAtStart: boolean) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const state = useRef<FollowState>(initialFollowState());
  const frame = useRef<number | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kept = useRef<{ node: Element; top: number; focused: boolean } | null>(null);

  const schedulePin = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const el = scrollerRef.current;
      const current = state.current;
      if (!el || !current.following) return;
      const now = performance.now();
      if (shouldPin(current, now)) pinToBottom(el, state);
      // 向上输入还在时间窗口内：先不钉，窗口过后补一次；拖滚动条期间不补，松手时再排。
      else if (retry.current === null && !current.scrollbarDrag)
        retry.current = setTimeout(
          () => {
            retry.current = null;
            schedulePin();
          },
          upwardIntentRemaining(current, now) + 1,
        );
    });
  }, []);

  // 会话切换时重置为跟底；声明在下面钉底的 effect 之前，同一次提交里先重置再钉。
  useLayoutEffect(() => {
    state.current = { ...initialFollowState(), following: followAtStart, lastScrollTop: scrollerRef.current?.scrollTop ?? null };
    kept.current = null;
  }, [conversationId]);

  // 往前接了一页：按记下的那一行补回 scrollTop，读到的地方不动；记成基准，这次滚动不算用户往上滚。
  // 同样声明在钉底之前。用户是在读旧消息，不在底部就不再跟底（键盘聚焦把按钮滚进视口不算向上输入）。
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    const anchor = kept.current;
    if (!el || !anchor) return;
    kept.current = null;
    if (anchor.node.isConnected) el.scrollTop += anchor.node.getBoundingClientRect().top - anchor.top;
    const following = state.current.following && isNearBottom(el.scrollHeight - el.scrollTop - el.clientHeight);
    state.current = { ...state.current, following, lastScrollTop: el.scrollTop };
    const column = columnRef.current;
    if (!column) return;
    // 接完最后一页按钮就没了：焦点原来在按钮上时交给消息列，不掉到 body。
    if (anchor.focused && !column.contains(column.ownerDocument.activeElement)) column.focus({ preventScroll: true });
    // 前插的旧消息不朗读：live region 先关，这次提交之后再开（不用 rAF：窗口在后台时它不触发）。
    setTimeout(() => column.setAttribute('aria-live', 'polite'), 0);
  }, [blocks]);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || !state.current.following) return;
    if (shouldPin(state.current, performance.now())) pinToBottom(el, state);
    else schedulePin();
  }, [blocks, schedulePin]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const doc = el.ownerDocument;
    const win = doc.defaultView ?? window;
    const intent = () => {
      state.current = recordUpwardIntent(state.current, performance.now());
    };
    const endDrag = () => {
      if (!state.current.scrollbarDrag) return;
      state.current = endScrollbarDrag(state.current);
      if (state.current.following) schedulePin();
    };

    // 流式文本在同一条上增长、图片加载、块展开，以及视口变矮，都不经过 blocks：靠尺寸变化钉底。
    // 同一个 observer 看容器和内容列，一帧的所有尺寸变化在一次回调里送到；回调在布局之后、绘制之前，
    // 直接钉底不会先画出一帧没到底的画面。暂时不能钉（有向上输入）时交给 schedulePin 补。
    const observer = new ResizeObserver(() => {
      const current = state.current;
      if (!current.following) return;
      if (shouldPin(current, performance.now())) pinToBottom(el, state);
      else schedulePin();
    });
    observer.observe(el);
    if (columnRef.current) observer.observe(columnRef.current);

    const onScroll = () => {
      state.current = nextFollowState(state.current, {
        scrollTop: el.scrollTop,
        distanceFromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
        now: performance.now(),
      });
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && !event.ctrlKey && !nestedCanScrollUp(event.target, el)) intent();
    };
    // 焦点在 body 时浏览器把键盘滚动交给最近操作过的滚动区，所以在文档上听，只认容器内或 body 上的按键。
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (!isUpwardKey(event) || isEditable(target)) return;
      if (target instanceof Node && (el.contains(target) || target === doc.body || target === doc.documentElement)) intent();
    };
    // 按在滚动条上（经典滚动条占宽；覆盖式滚动条 clientWidth 等于 offsetWidth，判不出来）。
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === el && event.offsetX >= el.clientWidth) state.current = beginScrollbarDrag(state.current);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.buttons === 0) endDrag();
    };
    let touchY: number | null = null;
    const onTouchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY ?? null;
    };
    // 手指往下移 = 内容往上滚。
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY;
      if (y === undefined) return;
      if (touchY !== null && y > touchY) intent();
      touchY = y;
    };

    const passive = { passive: true } as const;
    el.addEventListener('scroll', onScroll, passive);
    el.addEventListener('wheel', onWheel, passive);
    el.addEventListener('pointerdown', onPointerDown, passive);
    el.addEventListener('touchstart', onTouchStart, passive);
    el.addEventListener('touchmove', onTouchMove, passive);
    doc.addEventListener('keydown', onKeyDown, passive);
    win.addEventListener('pointerup', endDrag, passive);
    win.addEventListener('pointercancel', endDrag, passive);
    win.addEventListener('pointermove', onPointerMove, passive);
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      doc.removeEventListener('keydown', onKeyDown);
      win.removeEventListener('pointerup', endDrag);
      win.removeEventListener('pointercancel', endDrag);
      win.removeEventListener('pointermove', onPointerMove);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (retry.current !== null) clearTimeout(retry.current);
      frame.current = null;
      retry.current = null;
    };
  }, [conversationId, showColumn, schedulePin]);

  /** 往前接一页之前调用：记下第一行在视口里的位置。镜像更新同步排下的提交先于下一个宏任务；没接上（这一段起点变了）时那时作废。 */
  const keepPosition = useCallback(() => {
    const column = columnRef.current;
    const node = column ? [...column.children].find((child) => !child.hasAttribute('data-thread-history')) : undefined;
    if (!column || !node) return;
    const focused = column.querySelector('[data-thread-history]')?.contains(column.ownerDocument.activeElement) ?? false;
    kept.current = { node, top: node.getBoundingClientRect().top, focused };
    column.setAttribute('aria-live', 'off');
    setTimeout(() => {
      if (kept.current?.node !== node) return;
      kept.current = null;
      column.setAttribute('aria-live', 'polite');
    }, 0);
  }, []);

  /** 在会话中查找跳到一处：先脱开跟底（不然下一次尺寸变化又钉回底），再滚到视口中间；比视口高的让顶边靠上。 */
  const reveal = useCallback((target: Range | Element) => {
    const el = scrollerRef.current;
    if (!el) return;
    state.current = { ...state.current, following: false };
    const box = target.getBoundingClientRect();
    const inset = box.height < el.clientHeight ? (el.clientHeight - box.height) / 2 : 24;
    el.scrollTop += box.top - el.getBoundingClientRect().top - inset;
  }, []);

  return { scrollerRef, columnRef, keepPosition, reveal };
}

/** 钉到底，并把钉到的位置记成下次比较的基准：钉底的 scroll 事件可能在监听挂上之前就派发了。 */
function pinToBottom(el: HTMLElement, state: { current: FollowState }) {
  const max = el.scrollHeight - el.clientHeight;
  // 弹性超滚（scrollTop 超过最大值）时不动，等它自己回弹。
  if (el.scrollTop > max + REFOLLOW_PX) return;
  if (el.scrollTop < max) el.scrollTop = max;
  state.current = { ...state.current, lastScrollTop: el.scrollTop };
}

/** 滚轮落在一个还能往上滚的嵌套滚动区里：滚动由它消化，不传到线程。 */
function nestedCanScrollUp(target: EventTarget | null, container: HTMLElement): boolean {
  for (let node = target instanceof Element ? target : null; node && node !== container; node = node.parentElement) {
    if (node.scrollTop <= 0 || node.scrollHeight <= node.clientHeight) continue;
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') return true;
  }
  return false;
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

/** 挂在一块后面的视频卡与下载卡（产品设计 §3.2.2）：与回复正文对齐，竖排。 */
function ThreadCards({ cards, conversationId }: { cards: readonly ThreadCard[]; conversationId: string }) {
  return (
    <div className={messageOutputs} role="group" aria-label={OUTPUT_COPY.messageOutputs}>
      {cards.map((card) =>
        card.kind === 'video' ? (
          <OutputCard key={card.key} output={card.video} conversationId={conversationId} jobIds={card.jobIds} />
        ) : card.kind === 'recording' ? (
          <RecordingCard key={card.key} recordingId={card.recordingId} conversationId={conversationId} />
        ) : (
          <DownloadCard key={card.key} jobId={card.jobId} conversationId={conversationId} />
        ),
      )}
    </div>
  );
}

function Block({
  block,
  conversationId,
  cwd,
  live,
  outputs,
  bot,
}: {
  block: Exclude<ThreadBlock, { type: 'task' }>;
  conversationId: string;
  cwd?: string | null;
  live: boolean;
  outputs?: ConversationOutput[];
  bot: BotItemRenderer | null;
}) {
  switch (block.type) {
    case 'user':
      return <UserMessage item={block.item} conversationId={conversationId} />;
    case 'agent':
      return (
        <>
          <AgentMessage item={block.item} conversationId={conversationId} cwd={cwd} />
          {outputs?.length ? (
            <div className={messageOutputs} role="group" aria-label={OUTPUT_COPY.messageOutputs}>
              {outputs.map((output) => (
                <OutputCard key={output.id} output={output} conversationId={conversationId} />
              ))}
            </div>
          ) : null}
        </>
      );
    case 'steps':
      return (
        <StepsGroup
          items={block.items}
          undone={block.undone}
          substeps={block.children}
          live={live}
          conversationId={conversationId}
          cwd={cwd}
        />
      );
    case 'approval':
      if (block.item.request.kind === 'question') return <QuestionCard item={block.item} conversationId={conversationId} />;
      if (block.item.request.kind === 'plan') return <PlanCard item={block.item} conversationId={conversationId} />;
      return <ApprovalCard item={block.item} conversationId={conversationId} />;
    case 'notice':
      if (block.item.fork) return <ForkMarker note={block.item.fork} />;
      return block.item.imported ? <ImportedMarker note={block.item.imported} /> : <NoticeLine item={block.item} />;
    case 'bot':
      if (bot) return bot(block.item, conversationId);
      return isArtifactComment(block.item) ? <ArtifactComment item={block.item} conversationId={conversationId} /> : null;
  }
}
