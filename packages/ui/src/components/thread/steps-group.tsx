import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { newId, type Id, type TimelineItem } from '@baocut/protocol';
import { ActionButton, Button, ToastQueue } from '@react-spectrum/s2';
import { PixelLoader } from '@react-spectrum/ai/loader';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import Asset from '@react-spectrum/s2/icons/Asset';
import AudioWave from '@react-spectrum/s2/icons/AudioWave';
import Bookmark from '@react-spectrum/s2/icons/Bookmark';
import Checkmark from '@react-spectrum/s2/icons/Checkmark';
import Collection from '@react-spectrum/s2/icons/Collection';
import Cut from '@react-spectrum/s2/icons/Cut';
import Data from '@react-spectrum/s2/icons/Data';
import Delete from '@react-spectrum/s2/icons/Delete';
import Download from '@react-spectrum/s2/icons/Download';
import Export from '@react-spectrum/s2/icons/Export';
import FileText from '@react-spectrum/s2/icons/FileText';
import Image from '@react-spectrum/s2/icons/Image';
import Key from '@react-spectrum/s2/icons/Key';
import Layers from '@react-spectrum/s2/icons/Layers';
import ListBulleted from '@react-spectrum/s2/icons/ListBulleted';
import Rename from '@react-spectrum/s2/icons/Rename';
import SaveFloppy from '@react-spectrum/s2/icons/SaveFloppy';
import Shapes from '@react-spectrum/s2/icons/Shapes';
import Text from '@react-spectrum/s2/icons/Text';
import Transcript from '@react-spectrum/s2/icons/Transcript';
import Translate from '@react-spectrum/s2/icons/Translate';
import Undo from '@react-spectrum/s2/icons/Undo';
import Video from '@react-spectrum/s2/icons/Video';
import AIMark from '@react-spectrum/s2/icons/AIMark';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import ChevronRight from '@react-spectrum/s2/icons/ChevronRight';
import Clock from '@react-spectrum/s2/icons/Clock';
import Edit from '@react-spectrum/s2/icons/Edit';
import Folder from '@react-spectrum/s2/icons/Folder';
import GlobeGrid from '@react-spectrum/s2/icons/GlobeGrid';
import Lightbulb from '@react-spectrum/s2/icons/Lightbulb';
import More from '@react-spectrum/s2/icons/More';
import Search from '@react-spectrum/s2/icons/Search';
import Tools from '@react-spectrum/s2/icons/Tools';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { T } from './thread-copy.ts';
import type { BaoCutStepKind } from '../../model/agent-tool-steps.ts';
import { diffLines, elapsedLabel, looksLikeDiff, nextToolStatus, stepError, stepMeta } from '../../model/agent-turn.ts';
import { SUBAGENT_COPY } from '../../model/subagent-copy.ts';
import {
  isBackground,
  isSubagent,
  subagentMeta,
  subagentNow,
  subagentResult,
  subagentState,
  subagentSteps,
  subagentTitle,
  type Subagent,
  type SubagentChild,
} from '../../model/subagents.ts';
import { M as BROWSER } from '../../model/browser-copy.ts';
import { browserNotice, browserStep, browserStepTarget, resolveStepView } from '../../model/browser.ts';
import { changedFiles, stepsSummary, toolStep, type StepKind, type StepsBlock } from '../../model/thread.ts';
import { itemKey } from '../../model/workspace.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { agentTabViewer, useBrowser } from '../../state/browser-store.ts';
import { useConnection } from '../../state/connection-store.ts';
import { useShell } from '../../state/shell-store.ts';
import { useNow } from '../use-now.ts';
import { loaderSequence } from './agent-loader-icons.ts';
import { ChangeCard } from './change-card.tsx';
import { AgentMarkdown } from './agent-markdown.tsx';
import { CopyButton } from './copy-button.tsx';
import { SubagentClock, openSubagentPane } from './subagent-parts.tsx';
import './agent-thread.css';

type Step = StepsBlock['items'][number];
type ToolCall = Extract<TimelineItem, { kind: 'tool-call' }>;
type Reasoning = Extract<TimelineItem, { kind: 'reasoning' }>;

const group = style({ display: 'flex', flexDirection: 'column', gap: 4, marginStart: '[var(--bc-agent-indent, 36px)]' });
const files = style({ display: 'flex', flexWrap: 'wrap', gap: 4, paddingX: 8 });
const fileLink = style({
  padding: 0,
  borderStyle: 'none',
  backgroundColor: 'transparent',
  font: 'ui-xs',
  color: { default: 'accent', isHovered: 'accent-900' },
  textDecoration: { default: 'none', isHovered: 'underline' },
  cursor: 'pointer',
});

const KIND_ICON: Record<StepKind, ReactNode> = {
  command: <Tools />,
  read: <Folder />,
  edit: <Edit />,
  search: <Search />,
  fetch: <GlobeGrid />,
  agent: <AIMark />,
  browser: <GlobeGrid />,
  other: <More />,
};

/** BaoCut 自己的工具按类别取图标（agent-tool-steps.ts）。 */
const TOOL_ICON: Record<BaoCutStepKind, ReactNode> = {
  'video-list': <ListBulleted />,
  'video-create': <Video />,
  'video-read': <Video />,
  'video-delete': <Delete />,
  'document-read': <FileText />,
  translate: <Translate />,
  cut: <Cut />,
  import: <Asset />,
  'edit-video': <Edit />,
  undo: <Undo />,
  captions: <Text />,
  transcribe: <Transcript />,
  speech: <AudioWave />,
  image: <Image />,
  models: <Data />,
  'model-install': <Download />,
  export: <Export />,
  download: <Download />,
  'downloads-save': <SaveFloppy />,
  job: <Layers />,
  artifact: <SaveFloppy />,
  // 作品工具：与作品卡片的默认类型图标同一个（artifact-icon.tsx）。
  'open-artifact': <Shapes />,
  space: <Collection />,
  'space-search': <Search />,
  skill: <Bookmark />,
  grant: <Key />,
  contract: <Checkmark />,
  conversation: <Rename />,
  project: <Folder />,
};

/**
 * 一组执行过程（产品设计 §3.2.2）：两段文字之间只有一行灰字摘要 + 箭头（「读取了 2 个文件、运行了命令」），不放图标；
 * 有失败也是灰字，只多写「N 项失败」。点开是一个带边框的框：一步一行、一张修改回执一行（§6.5 变更卡，撤销与恢复在行里），
 * 行间分隔线；框里每一行还能再点开看输入、输出与错误。
 * 会话在跑、这一组里有一步在跑时，摘要行换成那一步：类别的像素加载图形 + 扫光的类别名 + 已用时间，默认也折叠；
 * 几步一起跑时写「等 N 项」。点开后框里那一行用静止图标：一个会话里在动的只有摘要行与回合页脚。
 * 后台子智能体不随这一轮结束：这一轮停了，它在跑也算在跑，摘要行换成它（类别名后面跟交给它的事）。
 */
export const StepsGroup = memo(function StepsGroup({
  items,
  undone,
  substeps,
  live,
  conversationId,
  cwd,
}: {
  items: StepsBlock['items'];
  undone: StepsBlock['undone'];
  substeps: StepsBlock['children'];
  live: boolean;
  conversationId: string;
  cwd?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const failed = items.filter((i) => i.kind === 'tool-call' && i.status === 'failed').length;
  const running = items.filter((i): i is ToolCall | Reasoning => {
    if (isSubagent(i)) return subagentState(i) === 'running' && (live || isBackground(i));
    return live && ((i.kind === 'tool-call' && i.status === 'running') || (i.kind === 'reasoning' && i.streaming));
  });
  const current = running.at(-1);
  return (
    <section className={`${group} bc-steps-group`}>
      <button type="button" className={`bc-work__head${current ? ' is-live' : ''}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {current && isSubagent(current) ? (
          <SubagentHead item={current} count={running.length} cwd={cwd} />
        ) : current ? (
          <LiveHead item={current} count={running.length} cwd={cwd} />
        ) : (
          <span className="bc-work__sum">{[stepsSummary(items, cwd), failed ? T.steps.failed(failed) : null].filter(Boolean).join(' · ')}</span>
        )}
        <span className="bc-work__chev">{open ? <ChevronDown /> : <ChevronRight />}</span>
      </button>
      {open ? (
        <ol className="bc-steps bc-steps--box">
          {items.map((item) => (
            <StepRow
              key={item.id}
              item={item}
              still={!!current}
              undone={undone}
              substeps={substeps}
              conversationId={conversationId}
              cwd={cwd}
            />
          ))}
        </ol>
      ) : null}
      <BrowserNotice items={items} />
    </section>
  );
});

/**
 * 网页要用户来（docs/design/browser §7 的 `login`、`human-verification`）：步骤组下面一条提示，带「显示这个标签」。
 * 事实来自这一组最后一步浏览器调用的 `info.barrier`（驱动从结果里补上，model/browser.ts `browserNotice`）；Web 没有内嵌网页，不放按钮。
 */
function BrowserNotice({ items }: { items: StepsBlock['items'] }) {
  const tabs = useBrowser((s) => s.tabs);
  const notice = browserNotice(items, tabs);
  if (!notice) return null;
  return (
    <div className="bc-browser-note" role="note">
      <span className="bc-browser-note__ic">
        <GlobeGrid />
      </span>
      <div className="bc-browser-note__body">
        <b>{notice.title}</b>
        <span>{notice.site ? `${notice.site} · ${notice.body}` : notice.body}</span>
      </div>
      <BrowserViewButton target={{ ...(notice.tab ? { tab: notice.tab } : {}), ...(notice.url ? { url: notice.url } : {}) }} variant="notice" />
    </div>
  );
}

/**
 * 内置浏览器一步的「查看」（§9）：智能体开的标签在标签条上选中它（state/browser-store.ts `agentTabViewer`），用户的标签在这个窗口的
 * 功能区里就切过去，标签没了或只有网址就开一个新的网页标签；Web 没有内嵌网页时灰掉，悬停说明为什么。
 * `variant="notice"` 是提示里的「显示这个标签」：Web 上不出现。
 */
export function BrowserViewButton({
  target,
  summary = '',
  variant = 'row',
}: {
  target: { tab?: string; url?: string } | null;
  summary?: string;
  variant?: 'row' | 'notice';
}) {
  const embedded = !!useRuntime().host.web;
  const views = useBrowser((s) => s.views);
  const tabs = useBrowser((s) => s.tabs);
  const action = resolveStepView(target, { embedded, views, tabs, agentTab: agentTabViewer });
  if (!action) return null;
  if (variant === 'notice' && !embedded) return null;
  const press = () => {
    const shell = useShell.getState();
    if (action.kind === 'agent') {
      const viewer = agentTabViewer(action.tab);
      if (viewer.available) viewer.show();
    } else if (action.kind === 'select') shell.selectPane(itemKey({ kind: 'web', id: action.itemId, url: '' }));
    else if (action.kind === 'open') shell.openPane({ kind: 'web', id: newId('web'), url: action.url });
  };
  const disabled = action.kind === 'unavailable';
  const note = disabled ? action.note : undefined;
  const button =
    variant === 'notice' ? (
      <Button variant="secondary" size="S" isDisabled={disabled} onPress={press}>
        {BROWSER.showTab}
      </Button>
    ) : (
      <ActionButton size="XS" isQuiet isDisabled={disabled} aria-label={BROWSER.viewLabel(summary)} onPress={press}>
        {BROWSER.view}
      </ActionButton>
    );
  // 灰掉的按钮收不到悬停：说明挂在外面一层上，读屏念的是同一句。
  return disabled ? (
    <span className="bc-step__view" title={note} aria-label={note} role="group">
      {button}
    </span>
  ) : (
    <span className="bc-step__view">{button}</span>
  );
}

/** 在跑的摘要行：那一步的类别名与已用时间（自己每秒跳，组不跟着重渲）。几步一起跑时不写时间，写「等 N 项」。 */
function LiveHead({ item, count, cwd }: { item: ToolCall | Reasoning; count: number; cwd?: string | null }) {
  const now = useNow(1000);
  const label = item.kind === 'tool-call' ? toolStep(item, cwd).label : T.steps.thinking;
  const started = Date.parse(item.createdAt);
  return (
    <>
      <span className="bc-work__loader">
        <PixelLoader icon={loaderSequence(item.kind === 'tool-call' ? stepLoaderKey(item, cwd) : 'reasoning')} size={14} />
      </span>
      <span className="bc-work__sum bc-shimmer">{label}</span>
      {count > 1 ? (
        <span className="bc-work__meta">{T.steps.more(count)}</span>
      ) : Number.isFinite(started) ? (
        <span className="bc-work__meta">{elapsedLabel(now - started)}</span>
      ) : null}
    </>
  );
}

/** 在跑的子智能体在摘要行上：类别名后面跟交给它的事（太长时省略），只有它一个在跑时再写已用时间。 */
function SubagentHead({ item, count, cwd }: { item: Subagent; count: number; cwd?: string | null }) {
  const one = count === 1;
  return (
    <>
      <span className="bc-work__loader">
        <PixelLoader icon={loaderSequence('agent')} size={14} />
      </span>
      <span className="bc-work__sum bc-shimmer">{toolStep(item, cwd).label}</span>
      <span className="bc-work__meta bc-work__meta--grow">{one ? subagentTitle(item) : T.steps.more(count)}</span>
      {one ? <SubagentClock item={item} className="bc-work__meta" /> : null}
    </>
  );
}

/** 步骤的加载图形键：BaoCut 自己的工具按它的类别（与图标同一个优先级），其余按通用类别。 */
function stepLoaderKey(item: ToolCall, cwd?: string | null): string {
  const step = toolStep(item, cwd);
  return step.tool ?? step.kind;
}

/** 14px 的像素图放进与类别图标同尺寸的画布，换图标时这一行不动。 */
function RowLoader({ kind }: { kind: string }) {
  return (
    <span className="bc-step__ic bc-step__loader">
      <PixelLoader icon={loaderSequence(kind)} size={14} />
    </span>
  );
}

/** `still`：加载图形已在摘要行上，这一行在跑时用静止图标、只留扫光。 */
const StepRow = memo(function StepRow({
  item,
  still,
  undone,
  substeps,
  conversationId,
  cwd,
}: {
  item: Step;
  still: boolean;
  undone: ReadonlySet<Id>;
  substeps: StepsBlock['children'];
  conversationId: string;
  cwd?: string | null;
}) {
  if (item.kind === 'reasoning') return <ReasoningRow item={item} still={still} />;
  if (item.kind === 'video-change') return <ChangeCard item={item} undone={undone.has(item.transactionId)} conversationId={conversationId} />;
  if (isSubagent(item)) return <SubagentRow item={item} still={still} record={substeps.get(item.id)} conversationId={conversationId} cwd={cwd} />;
  return <ToolRow item={item} still={still} substeps={subagentSteps(substeps.get(item.id))} conversationId={conversationId} cwd={cwd} />;
});

/** 思考只露第一行（去掉 Markdown 加粗），全文在展开里。 */
function firstLine(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.replace(/\*\*/g, '').trim();
}

function ReasoningRow({ item, still }: { item: Reasoning; still: boolean }) {
  const [open, setOpen] = useState(false);
  const head = firstLine(item.text);
  const more = item.text.trim() !== head;
  return (
    <li className="bc-step">
      <button type="button" className="bc-step__row" aria-expanded={more ? open : undefined} onClick={() => more && setOpen((v) => !v)}>
        {item.streaming && !still ? (
          <RowLoader kind="reasoning" />
        ) : (
          <span className="bc-step__ic">
            <Lightbulb />
          </span>
        )}
        <span className={`bc-step__label${item.streaming ? ' bc-shimmer' : ''}`}>{T.steps.thinking}</span>
        <span className="bc-step__sum">{head}</span>
        {more ? <span className="bc-step__chev">{open ? <ChevronDown /> : <ChevronRight />}</span> : null}
      </button>
      {open ? (
        <div className="bc-step__detail">
          <p className="bc-step__reasoning">{item.text.trim()}</p>
        </div>
      ) : null}
    </li>
  );
}

/** 状态一旦失败，不再被这一行之后收到的更新改回。 */
function useLatchedStatus(status: ToolCall['status']): ToolCall['status'] {
  const latched = useRef<ToolCall['status'] | null>(null);
  latched.current = nextToolStatus(latched.current, status);
  return latched.current;
}

/**
 * 快照里没带输出的步骤（`outputOmitted`，架构设计 §11.3）展开时取来；取到后条目里就有了，收起再展开不再取。
 * 断着连接时不取，连上后接着取；没取到时弹提示，收起再展开重试。返回是否还在等。
 */
function useOmittedOutput(item: ToolCall, conversationId: string, open: boolean): boolean {
  const runtime = useRuntime();
  const connected = useConnection((s) => s.state.status === 'connected');
  const omitted = item.outputOmitted !== undefined;
  useEffect(() => {
    if (!open || !omitted || !connected) return;
    runtime.loadItem(conversationId, item.id).catch((error: Error) => {
      if (useConnection.getState().state.status === 'connected') ToastQueue.negative(error.message, { timeout: 5000 });
    });
  }, [runtime, conversationId, item.id, open, omitted, connected]);
  return omitted;
}

/** `substeps`：交给子智能体的这一步下面，子智能体自己走的步骤；展开后在详情的最前面，一步一行，也能再展开。 */
function ToolRow({
  item,
  still,
  substeps,
  conversationId,
  cwd,
}: {
  item: ToolCall;
  still: boolean;
  substeps?: readonly ToolCall[];
  conversationId: string;
  cwd?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const openPane = useShell((s) => s.openPane);
  const status = useLatchedStatus(item.status);
  const info = item.info;
  const tabUrl = useBrowser((s) => (info?.type === 'browser' && info.tab && !info.url ? s.tabs.find((t) => t.tab === info.tab)?.url : undefined));
  const base = toolStep(item, cwd);
  // 只带标签的那几步（看控件、截图）用标签此刻的网址补上摘要。
  const step = info?.type === 'browser' && tabUrl ? { ...base, ...browserStep(info, status, tabUrl) } : base;
  const browse = step.kind === 'browser' ? browserStepTarget(item) : null;
  const failed = status === 'failed';
  const running = status === 'running';
  const changed = status === 'completed' ? changedFiles(item) : [];
  const fetching = useOmittedOutput(item, conversationId, open);
  const icon = failed ? <AlertTriangle /> : status === 'interrupted' ? <Clock /> : step.tool ? TOOL_ICON[step.tool] : KIND_ICON[step.kind];
  const loaderKey = step.tool ?? step.kind;
  const row = (
    <button type="button" className="bc-step__row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
      {running && !still ? <RowLoader kind={loaderKey} /> : <span className="bc-step__ic">{icon}</span>}
      <span className={`bc-step__label${running ? ' bc-shimmer' : ''}`}>{step.label}</span>
      <span className="bc-step__sum">{step.summary}</span>
      {stepMeta(item, status, substeps?.length).map((meta) => (
        <span key={meta.text} className={`bc-step__meta${meta.code ? ' bc-step__meta--code' : ''}`}>
          {meta.text}
        </span>
      ))}
      <span className="bc-step__chev">{open ? <ChevronDown /> : <ChevronRight />}</span>
    </button>
  );
  return (
    <li className={`bc-step${failed ? ' is-failed' : ''}`}>
      {browse ? (
        <div className="bc-step__line">
          {row}
          <BrowserViewButton target={browse} summary={step.summary} />
        </div>
      ) : (
        row
      )}
      {open ? (
        <div className="bc-step__detail">
          {substeps?.length ? (
            <ol className="bc-steps bc-steps--nested" aria-label={step.label}>
              {substeps.map((sub) => (
                <ToolRow key={sub.id} item={sub} still={still} conversationId={conversationId} cwd={cwd} />
              ))}
            </ol>
          ) : null}
          {changed.length ? (
            <div className={files}>
              {changed.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  className={fileLink({})}
                  onClick={() => openPane({ kind: 'file', target: { conversationId, path: file.path } })}>
                  {T.steps.viewFile(file.path.slice(file.path.lastIndexOf('/') + 1))}
                </button>
              ))}
            </div>
          ) : null}
          {item.detail ? <Section title={T.steps.input} text={item.detail} /> : null}
          {failed || status === 'declined' ? (
            <section className="bc-step__sec bc-step__sec--err">
              <header>{T.steps.error}</header>
              <pre tabIndex={0}>{stepError(item, status)}</pre>
            </section>
          ) : null}
          {item.output ? (
            <Section title={T.steps.output} text={item.output} diff={looksLikeDiff(item.output)} />
          ) : fetching || (running && !substeps?.length) ? (
            <div className="bc-step__skel" role="status" aria-label={T.steps.waiting}>
              <span />
              <span />
              <span />
            </div>
          ) : status === 'completed' ? (
            <p className="bc-step__none">{T.steps.noOutput}</p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * 交给子智能体的一步（产品设计 §3.2.2「子智能体」）：状态跟子智能体本身走——在后台跑的，交出它的调用当场返回，这一轮结束了它也还转着、
 * 计着时。标签写类型 · 后台 · 步数 · 用时（类型与后台在窄处先让位），行尾「查看」在功能区开它的标签（完整记录）。
 * 展开是交给它的话（任务）、它走的工具步骤、在跑时它此刻在做的、失败的原因、交回来的结论；它说的话只在功能区的标签里看。
 */
function SubagentRow({
  item,
  still,
  record,
  conversationId,
  cwd,
}: {
  item: Subagent;
  still: boolean;
  record?: readonly SubagentChild[];
  conversationId: string;
  cwd?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const state = subagentState(item);
  const running = state === 'running';
  const step = toolStep(item, cwd);
  const title = subagentTitle(item);
  const icon = state === 'failed' ? <AlertTriangle /> : state === 'stopped' ? <Clock /> : KIND_ICON.agent;
  return (
    <li className={`bc-step${state === 'failed' ? ' is-failed' : ''}`}>
      <div className="bc-step__line">
        <button type="button" className="bc-step__row" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {running && !still ? <RowLoader kind="agent" /> : <span className="bc-step__ic">{icon}</span>}
          <span className={`bc-step__label${running ? ' bc-shimmer' : ''}`}>{step.label}</span>
          <span className="bc-step__sum bc-step__sum--plain">{step.summary}</span>
          {subagentMeta(item, record).map((meta) => (
            <span key={meta.text} className={`bc-step__meta${meta.optional ? ' bc-step__meta--opt' : ''}`}>
              {meta.text}
            </span>
          ))}
          {running ? <SubagentClock item={item} className="bc-step__meta" /> : null}
          <span className="bc-step__chev">{open ? <ChevronDown /> : <ChevronRight />}</span>
        </button>
        <span className="bc-step__view">
          <ActionButton
            size="XS"
            isQuiet
            aria-label={SUBAGENT_COPY.viewLabel(title)}
            onPress={() => openSubagentPane(item, conversationId)}>
            {SUBAGENT_COPY.view}
          </ActionButton>
        </span>
      </div>
      {open ? (
        <div className="bc-step__detail">
          <SubagentDetail item={item} still={still} record={record} conversationId={conversationId} cwd={cwd} />
        </div>
      ) : null}
    </li>
  );
}

/** 子智能体那一步展开后：任务、步骤、此刻在做的、错误、结论。旧记录没有结论时，前台的照旧写「输出」。 */
function SubagentDetail({
  item,
  still,
  record,
  conversationId,
  cwd,
}: {
  item: Subagent;
  still: boolean;
  record?: readonly SubagentChild[];
  conversationId: string;
  cwd?: string | null;
}) {
  const C = SUBAGENT_COPY;
  const state = subagentState(item);
  const prompt = item.info.prompt?.trim();
  const steps = subagentSteps(record);
  const now = subagentNow(item, record, cwd);
  const result = state === 'running' ? null : subagentResult(item);
  const reported = !!item.info.result?.trim();
  return (
    <>
      {prompt ? <Section title={C.task} text={prompt} prose /> : null}
      {steps.length ? (
        <ol className="bc-steps bc-steps--nested" aria-label={C.steps}>
          {steps.map((sub) => (
            <ToolRow key={sub.id} item={sub} still={still} conversationId={conversationId} cwd={cwd} />
          ))}
        </ol>
      ) : null}
      {now ? (
        <p className="bc-step__now">
          <span className="bc-step__now-k">{C.now}</span>
          <span className="bc-step__now-v">{now}</span>
        </p>
      ) : null}
      {state === 'failed' ? (
        <section className="bc-step__sec bc-step__sec--err">
          <header>{T.steps.error}</header>
          <pre tabIndex={0}>{item.info.error || C.didNotFinish}</pre>
        </section>
      ) : null}
      {result && reported ? (
        // 交回来的结论是它最后一段回复（Markdown），照回复正文渲染。
        <section className="bc-step__sec">
          <header>
            <span>{C.result}</span>
            <CopyButton text={result} />
          </header>
          <div className="bc-step__md" tabIndex={0}>
            <AgentMarkdown text={result} streaming={false} conversationId={conversationId} cwd={cwd} />
          </div>
        </section>
      ) : result ? (
        <Section title={T.steps.output} text={result} />
      ) : state === 'completed' && !steps.length ? (
        <p className="bc-step__none">{T.steps.noOutput}</p>
      ) : null}
    </>
  );
}

/** `prose`：交给子智能体的话是文字，不是命令，用正文字体。 */
function Section({ title, text, diff = false, prose = false }: { title: string; text: string; diff?: boolean; prose?: boolean }) {
  return (
    <section className="bc-step__sec">
      <header>
        <span>{title}</span>
        <CopyButton text={text} />
      </header>
      {prose ? (
        <pre tabIndex={0} className="bc-step__prose">
          {text}
        </pre>
      ) : diff ? (
        <pre tabIndex={0}>
          {diffLines(text).map((line, i) => (
            <span key={i} className={`bc-step__dl bc-step__dl--${line.type}`}>
              {line.text || ' '}
              {'\n'}
            </span>
          ))}
        </pre>
      ) : (
        <pre tabIndex={0}>{text}</pre>
      )}
    </section>
  );
}
