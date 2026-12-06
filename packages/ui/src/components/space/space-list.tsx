import { useCallback, useLayoutEffect, useRef, type ComponentType, type ReactNode } from 'react';
import type { Id, SpaceEntry, SpaceEntryKind } from '@baocut/protocol';
import {
  ActionButton,
  Card,
  CardPreview,
  CardView,
  Cell,
  Checkbox,
  Column,
  Content,
  Footer,
  ProgressCircle,
  Row,
  StatusLight,
  TableBody,
  TableHeader,
  TableView,
  Text,
} from '@react-spectrum/s2';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import Archive from '@react-spectrum/s2/icons/Archive';
import CheckmarkCircle from '@react-spectrum/s2/icons/CheckmarkCircle';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import ChevronRight from '@react-spectrum/s2/icons/ChevronRight';
import ClockPending from '@react-spectrum/s2/icons/ClockPending';
import CloseCaptions from '@react-spectrum/s2/icons/CloseCaptions';
import DevicePhone from '@react-spectrum/s2/icons/DevicePhone';
import ExportTo from '@react-spectrum/s2/icons/ExportTo';
import FileText from '@react-spectrum/s2/icons/FileText';
import Filmstrip from '@react-spectrum/s2/icons/Filmstrip';
import Folder from '@react-spectrum/s2/icons/Folder';
import FolderOpen from '@react-spectrum/s2/icons/FolderOpen';
import Image from '@react-spectrum/s2/icons/Image';
import InfoCircle from '@react-spectrum/s2/icons/InfoCircle';
import Layers from '@react-spectrum/s2/icons/Layers';
import LinkIcon from '@react-spectrum/s2/icons/Link';
import MusicNote from '@react-spectrum/s2/icons/MusicNote';
import Refresh from '@react-spectrum/s2/icons/Refresh';
import StarFilled from '@react-spectrum/s2/icons/StarFilled';
import StopProcessing from '@react-spectrum/s2/icons/StopProcessing';
import Template from '@react-spectrum/s2/icons/Template';
import Video from '@react-spectrum/s2/icons/Video';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { agoLabel } from '../../model/format.ts';
import { M as SEMANTIC } from '../../model/semantic-copy.ts';
import { entryMenuKey, inIndexFolder } from '../../model/space-actions.ts';
import {
  countText,
  hasShorts,
  isGroupNode,
  memberCount,
  nodeName,
  nodeStats,
  selectState,
  summaryText,
  type SpaceBucketKind,
  type SpaceNode,
  type SpaceTreeRow,
} from '../../model/space-groups.ts';
import {
  filesAttention,
  filesSummary,
  formatBytes,
  hitsText,
  KIND_LABEL,
  measureText,
  SPACE_STATUS,
  statusText,
  type SpaceRow,
} from '../../model/space.ts';
import { entryIndexTitle, type EntryIndexKey, type EntryIndexState } from '../../model/space-index.ts';
import type { SpaceTranscribeAction } from '../../model/tool-targets.ts';
import { useEntryThumbnail } from '../use-entry-thumbnail.ts';
import { SPACE_COPY as COPY } from './space-copy.ts';
import { NodeMenu, useNodeContextMenu, type MenuContext, type NodeAction, type NodeMenuContext } from './space-node-menu.tsx';
import { ORGANIZE } from './space-organize-copy.ts';

export type { EntryAction, NodeAction } from './space-node-menu.tsx';

/**
 * Space 的列表区（产品设计 §4.3–§4.4；原型 space-list.jsx）：网格是 CardView，列表是 TableView（名称、类型、来源、时长或尺寸、
 * 大小、状态、最近活动）。两者都虚拟化，高度由外框给。这里只画；动作交给页面。
 * 画的是节点（model/space-groups.ts）：视频组、一堆散文件、单个条目。列表里组可以就地展开（缩进一层，短视频再往里一层）；
 * 网格里点「N 个文件」进这一组的页面。名称前（卡片在预览左上角）一格勾选：勾一组就是勾它里面的全部，部分勾选是半选。
 * 卡片与名称列都先放缩略图（§4.3），列表的行高因此用 spacious 密度。
 */

export const KIND_ICON: Record<SpaceEntryKind, ComponentType> = {
  video: Filmstrip,
  export: ExportTo,
  'video-file': Video,
  image: Image,
  audio: MusicNote,
  subtitle: CloseCaptions,
  document: FileText,
  package: Archive,
  template: Template,
};

/** 一堆散文件的图标：视频进了回收站的那堆是胶片，索引文件夹是打开的文件夹，其余是文件夹。 */
export const BUCKET_ICON: Record<SpaceBucketKind, ComponentType> = {
  video: Filmstrip,
  folder: FolderOpen,
  project: Folder,
  conversation: Folder,
  none: Folder,
};

const thumb = style({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 'full',
  aspectRatio: 'video',
  backgroundColor: 'gray-100',
  color: 'gray-600',
  overflow: 'hidden',
});
/** 列表行里的缩略图（原型 sp-prev--small）：spacious 行高 48，缩略图取控件高度 32、16:9，上下各留 8。 */
const thumbSmall = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  height: 32,
  aspectRatio: 'video',
  borderRadius: 'sm',
  backgroundColor: 'gray-100',
  color: { default: 'gray-600', isMissing: 'gray-400' },
  overflow: 'hidden',
});
const thumbImage = style({ width: 'full', height: 'full', objectFit: 'cover', display: 'block' });
/** 文档与字幕：正文摘要印在一张纸上（原型 sp-prev--document）；列表行里只留纸面和类型图标。 */
const docBack = style({
  position: 'relative',
  width: 'full',
  aspectRatio: 'video',
  boxSizing: 'border-box',
  paddingTop: 16,
  paddingX: 20,
  backgroundColor: 'gray-75',
  overflow: 'hidden',
});
const docBackSmall = style({
  flexShrink: 0,
  height: 32,
  aspectRatio: 'video',
  boxSizing: 'border-box',
  paddingTop: 4,
  paddingX: '[6px]',
  borderRadius: 'sm',
  backgroundColor: 'gray-75',
  overflow: 'hidden',
});
const docPaper = style({
  height: 'full',
  boxSizing: 'border-box',
  padding: 16,
  borderTopRadius: 'default',
  backgroundColor: 'gray-25',
  boxShadow: 'elevated',
  overflow: 'hidden',
});
const docPaperSmall = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: 'full',
  backgroundColor: 'gray-25',
  color: 'gray-600',
});
const docText = style({
  font: 'ui-sm',
  lineHeight: 'body',
  color: 'gray-700',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  margin: 0,
});
const docType = style({
  position: 'absolute',
  insetEnd: 8,
  bottom: 8,
  paddingX: 8,
  paddingY: 4,
  borderRadius: 'sm',
  backgroundColor: 'gray-25',
  font: 'ui-sm',
  color: 'gray-700',
});
const missingFlag = style({
  position: 'absolute',
  insetStart: 8,
  bottom: 8,
  paddingX: '[6px]',
  paddingY: 2,
  borderRadius: 'sm',
  backgroundColor: 'red-900',
  font: 'ui-xs',
  color: 'gray-25',
});
const muted = style({ font: 'ui-sm', color: 'gray-600' });
const nameCell = style({ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 });
const nameText = style({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const nameBody = style({ display: 'flex', flexDirection: 'column', minWidth: 0 });
const nameSub = style({ font: 'ui-xs', color: 'gray-600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
/** 卡片底栏：状态在左，「N 个文件」推到右边（原型 sp-files）。 */
const filesButton = style({ marginStart: 'auto' });
const visuallyHidden = style({
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: '[inset(50%)]',
  whiteSpace: 'nowrap',
});
const favMark = style({ display: 'flex', color: 'yellow-800', flexShrink: 0 });

/** 语义索引的标志（原型 space-list.jsx `IndexMark`、space.css `.sp-idx`）：图标按状态着色，在建时转圈。 */
const indexMark = style({
  display: 'inline-flex',
  flexShrink: 0,
  alignItems: 'center',
  gap: 4,
  color: { default: 'gray-600', tone: { notice: 'orange-900', negative: 'red-900', informative: 'blue-900' } },
});
const indexMarkText = style({ font: 'ui-sm', color: 'gray-800' });

const INDEX_ICON: Record<Exclude<EntryIndexKey, 'indexing'>, ComponentType> = {
  failed: AlertTriangle,
  stale: Refresh,
  queued: ClockPending,
  indexed: CheckmarkCircle,
  empty: InfoCircle,
  notNeeded: LinkIcon,
  excluded: StopProcessing,
};


/** 名称格里勾选框之后的那一段：分组的列表里按层级缩进（内联的 paddingInlineStart，每层 24）。 */
const nameTree = style({ display: 'flex', alignItems: 'center', gap: 8, flexGrow: 1, minWidth: 0 });
/** 没有子节点的行：留出与展开箭头同宽的空位，名字对齐。 */
const twistPad = style({ flexShrink: 0, width: 24 });
const rowCheck = style({ display: 'inline-flex', alignItems: 'center', flexShrink: 0 });
/** 卡片上的勾选框：压在预览左上角的白底小块上（出现时机见 app.css）。 */
const cardCheck = style({
  position: 'absolute',
  insetStart: 8,
  top: 8,
  display: 'inline-flex',
  padding: 4,
  borderRadius: 'sm',
  backgroundColor: 'gray-25',
  boxShadow: 'elevated',
});
const previewWrap = style({ position: 'relative', width: 'full' });
/** 列表「大小」一列在组上：整组的合计加粗。 */
const groupSize = style({ fontWeight: 'bold', color: 'gray-900' });

/**
 * 查看框里的语义索引状态：图标 + 悬停说明；`withText` 时后面跟状态文字。
 */
export function IndexMark({ state, withText }: { state: EntryIndexState | null; withText?: boolean }) {
  if (!state || (!withText && state.key === 'empty')) return null;
  const title = entryIndexTitle(state);
  const Icon = state.key === 'indexing' ? null : INDEX_ICON[state.key];
  const label = state.pct !== null ? SEMANTIC.spaceIndex.withPct(state.label, state.pct) : state.label;
  return (
    <span className={indexMark({ tone: state.tone })} title={title} role="img" aria-label={title}>
      {Icon ? <Icon /> : <ProgressCircle size="S" isIndeterminate aria-label={state.label} />}
      {withText ? (
        <span className={indexMarkText} aria-hidden>
          {label}
        </span>
      ) : null}
    </span>
  );
}

/**
 * 预览块（原型 ItemPreview）：画面铺满；文档与字幕是纸上的正文摘要；没有的画类型图标，缺失的加「找不到文件」。
 * `small` 是列表名称列里的那一档：名字就在旁边，整块对读屏隐藏；文档只留纸面和类型图标；缺失只靠灰底，文字由 aria-label 说。
 */
export function EntryThumb({ entry, small }: { entry: SpaceEntry; small?: boolean }) {
  const thumbnail = useEntryThumbnail(entry);
  const missing = entry.status === 'missing';
  const Icon = KIND_ICON[entry.kind];
  // 列表那一档的类型图标是 workflow 图标，走全局的 16px；网格卡片的是类型预览，保留 S2 原生画布（产品设计 §2.1）。
  const icons = small ? undefined : 'own';
  if (thumbnail?.kind === 'image') {
    return (
      <div className={small ? thumbSmall({}) : thumb} aria-hidden={small || undefined}>
        <img className={thumbImage} src={thumbnail.url} alt="" decoding="async" />
      </div>
    );
  }
  if (thumbnail?.kind === 'text') {
    return small ? (
      <div className={docBackSmall} data-bc-icons={icons} aria-hidden>
        <div className={docPaperSmall}>
          <Icon />
        </div>
      </div>
    ) : (
      <div className={docBack}>
        <div className={docPaper} aria-hidden>
          <p className={docText}>{thumbnail.excerpt}</p>
        </div>
        <span className={docType}>{KIND_LABEL[entry.kind]}</span>
      </div>
    );
  }
  if (small) {
    const a11y = missing ? { role: 'img', 'aria-label': COPY.missingFile } : { 'aria-hidden': true };
    return (
      <div className={thumbSmall({ isMissing: missing })} data-bc-icons={icons} {...a11y}>
        <Icon />
      </div>
    );
  }
  return (
    <div className={thumb} data-bc-icons={icons}>
      <Icon />
      {missing ? <span className={missingFlag}>{COPY.missingFile}</span> : null}
    </div>
  );
}
/** 节点的预览：条目照旧；一堆文件是灰底上的文件夹图标。 */
function NodeThumb({ node, small }: { node: SpaceNode; small?: boolean }) {
  if (node.entry) return <EntryThumb entry={node.entry} small={small} />;
  const Icon = BUCKET_ICON[node.bucket?.kind ?? 'none'];
  return (
    <div className={small ? thumbSmall({}) : thumb} data-bc-icons={small ? undefined : 'own'} aria-hidden>
      <Icon />
    </div>
  );
}

/** 最近活动：收了文件的视频取它和文件里最近的一次。 */
const activityOf = (row: SpaceRow) => row.activityAt ?? row.lastActivityAt;

/**
 * 状态：灯 + 字（原型 ItemStatus / NodeStatus）。条目自己没有状态时看收进来的文件（`filesAttention`；组看组里除自己以外的全部）；
 * 都没有时列表里写一道横线，卡片上写最近活动（`quiet`）。
 */
function NodeStatus({ node, now, quiet }: { node: SpaceNode; now: number; quiet?: boolean }) {
  const entry = node.entry as SpaceRow | null;
  const group = isGroupNode(node);
  const stats = nodeStats(node);
  const files = group ? stats.entries.filter((e) => e !== entry) : entry?.files;
  const attention = entry?.status ? null : filesAttention({ status: null, files });
  if (attention) {
    return (
      <StatusLight size="S" variant={SPACE_STATUS[attention.status].tone}>
        {attention.text}
      </StatusLight>
    );
  }
  const text = entry ? statusText(entry) : null;
  if (!entry?.status || !text) {
    const activity = group || !entry ? (stats.activity ?? '') : activityOf(entry);
    return <span className={muted}>{quiet && activity ? agoLabel(activity, now) : COPY.noValue}</span>;
  }
  return (
    <StatusLight size="S" variant={SPACE_STATUS[entry.status].tone}>
      {text}
    </StatusLight>
  );
}

/** 卡片上的「N 个文件」（不分组时收了文件的视频）：点开是这部视频的查看框，文件逐个列在里面。 */
function FilesButton({ row, onAction }: { row: SpaceRow; onAction: () => void }) {
  const n = row.files?.length ?? 0;
  if (!n) return null;
  return (
    <ActionButton size="S" isQuiet styles={filesButton} aria-label={COPY.filesButtonLabel(n, filesSummary(row))} onPress={onAction}>
      <Layers />
      <Text>{COPY.filesButton(n)}</Text>
    </ActionButton>
  );
}

/** 组的卡片上的「N 个文件」（有短视频时「N 项」）：进这一组的页面。 */
function GroupButton({ node, onAction }: { node: SpaceNode; onAction: () => void }) {
  if (!isGroupNode(node)) return null;
  const n = memberCount(node);
  return (
    <ActionButton size="S" isQuiet styles={filesButton} aria-label={ORGANIZE.groupButtonLabel(countText(node), summaryText(node))} onPress={onAction}>
      <Layers />
      <Text>{hasShorts(node) ? ORGANIZE.itemsButton(n) : COPY.filesButton(n)}</Text>
    </ActionButton>
  );
}

/** 父视频卡片上的「N 支短视频」（产品设计 §5.10）：点一下按来源筛出它们。短视频已经挂在这一组里时不给。 */
function ShortsButton({ count, onAction }: { count: number; onAction: () => void }) {
  if (!count) return null;
  return (
    <ActionButton size="S" isQuiet aria-label={COPY.shortsView} onPress={onAction}>
      <DevicePhone />
      <Text>{COPY.shortsCount(count)}</Text>
    </ActionButton>
  );
}

/** 卡片说明与「时长或尺寸」一列：有媒体信息时写时长与尺寸，没有时写文件大小。 */
function measureOf(entry: SpaceEntry): string {
  return measureText(entry) ?? (entry.size > 0 ? formatBytes(entry.size) : '');
}

/** 卡片说明：条目「类型 · 规格」；视频组「视频 · 规格 · 共 大小」；一堆文件「类型 · 共 大小」。 */
function cardDescription(node: SpaceNode): string {
  const entry = node.entry as SpaceRow | null;
  if (entry && !isGroupNode(node)) return hitsText(entry) ?? [KIND_LABEL[entry.kind], measureOf(entry)].filter(Boolean).join(' · ');
  const bytes = nodeStats(node).bytes;
  const total = bytes > 0 ? ORGANIZE.groupSize(formatBytes(bytes)) : '';
  if (entry) return [KIND_LABEL[entry.kind], measureText(entry), total].filter(Boolean).join(' · ');
  return [node.bucket?.type, total].filter(Boolean).join(' · ');
}

/** 行与卡片的默认动作：视频打开编辑器，其余打开查看框（原型 onAction）。 */
export const primaryAction = (entry: SpaceEntry): 'open' | 'view' =>
  entry.kind === 'video' && !entry.user.trashedAt && !inIndexFolder(entry) ? 'open' : 'view';

/** 勾选框：组是三态（全选中 / 部分 / 没有）。卡片上的压在预览左上角，悬停、聚焦或在选时出现（app.css）。 */
function SelectCheck({ node, selected, onToggle, onCard }: { node: SpaceNode; selected: ReadonlySet<Id>; onToggle: (node: SpaceNode) => void; onCard?: boolean }) {
  const state = selectState(node, selected);
  return (
    <span className={onCard ? cardCheck : rowCheck} data-bc-card-check={onCard ? '' : undefined} data-on={state !== 'none' || undefined}>
      <Checkbox
        aria-label={ORGANIZE.selectItem(nodeName(node))}
        isSelected={state === 'all'}
        isIndeterminate={state === 'some'}
        onChange={() => onToggle(node)}
      />
    </span>
  );
}

interface ListProps {
  /** 要画的行：网格只画顶层（`depth` 都是 0），列表按展开状态摊平（`flattenTree`）。 */
  rows: SpaceTreeRow[];
  /** 分组的列表：名称前留出展开箭头的位置。 */
  nested: boolean;
  now: number;
  sourceOf: (entry: SpaceEntry) => string;
  /** 条目在磁盘上有没有能在文件夹中显示的路径。 */
  canReveal: (entry: SpaceEntry) => boolean;
  onAction: (action: NodeAction, node: SpaceNode) => void;
  /** 视频条目菜单里给哪个转录动作；不给时 null（转录中、源文件缺失、还不知道有没有文稿）。 */
  transcribeAction: (entry: SpaceEntry) => SpaceTranscribeAction | null;
  empty: () => ReactNode;
  /** 父视频派生出的子视频数（`derivedCount`，按 videoId）；不给时不显示。 */
  shorts?: ReadonlyMap<string, number>;
  /** 条目的语义索引标志（`useEntryIndex`）；不给时不标。 */
  indexOf?: (entry: SpaceEntry) => EntryIndexState | null;
  /** 索引状态变了就变（缓存的依赖键）。 */
  indexKey?: string;
  /** 菜单里给不给改索引的几项（Electron；Web 只看标志）。 */
  indexActions?: boolean;
  /** 选中的条目 id；组的勾选状态由它里面的条目算。 */
  selected: ReadonlySet<Id>;
  onToggle: (node: SpaceNode) => void;
  onExpand: (key: string) => void;
  /** 在回收站里看：组的菜单给恢复整组与永久删除。 */
  trash: boolean;
  /** 一组的页面里：这一组的 key（它的菜单不再给「查看这一组」）。 */
  here: string | null;
}

const listStyles = style({ flexGrow: 1, minHeight: 0 });

/**
 * 集合的 `dependencies` 与稳定的菜单回调：CardView / TableBody 按条目对象缓存每项的渲染。后到的候选、`jobs`、保存位置、
 * 来源列、`now` 与选择不经 `rows` 传进来，得靠依赖键让缓存失效（`entryMenuKey`，内容变了才变）。缓存住的菜单回调也会过时，
 * 所以菜单拿一个身份不变、调用时转给最新 `onAction` 的函数。
 */
function useListDeps(props: ListProps, sourceOf?: ListProps['sourceOf']) {
  const { rows, now, canReveal, onAction, onToggle, transcribeAction, shorts, indexOf, indexKey, indexActions, selected, trash, here } = props;
  const latest = useRef({ onAction, onToggle });
  useLayoutEffect(() => {
    latest.current = { onAction, onToggle };
  });
  const act = useCallback((action: NodeAction, node: SpaceNode) => latest.current.onAction(action, node), []);
  const toggle = useCallback((node: SpaceNode) => latest.current.onToggle(node), []);
  const menuOf = (entry: SpaceEntry): MenuContext => ({
    canReveal: canReveal(entry),
    transcribe: transcribeAction(entry),
    index: indexOf?.(entry) ?? null,
    indexActions: !!indexActions,
  });
  const ctxOf = (node: SpaceNode): NodeMenuContext => ({
    entry: node.entry ? menuOf(node.entry) : null,
    select: selectState(node, selected),
    trash,
    here: node.key === here,
  });
  const entries = rows.flatMap((r) => (r.node.entry ? [r.node.entry] : []));
  const lookup = (key: string) => rows.find((r) => r.node.key === key)?.node ?? null;
  const dependencies = [entryMenuKey(entries, canReveal, transcribeAction, sourceOf), now, shorts, indexKey, indexActions, selected, trash, here];
  return { act, toggle, ctxOf, lookup, dependencies };
}

/** 视频条目派生出的子视频数；短视频已经挂在这一组里时不算（不再给按来源筛的按钮）。 */
function shortsOf(shorts: ListProps['shorts'], node: SpaceNode): number {
  const entry = node.entry;
  if (!shorts || !entry?.ref || !('videoId' in entry.ref) || node.children.some((c) => c.type === 'video')) return 0;
  return shorts.get(entry.ref.videoId) ?? 0;
}

export function SpaceGrid(props: ListProps) {
  const { rows, now, empty, shorts, selected } = props;
  const { act, toggle, ctxOf, lookup, dependencies } = useListDeps(props);
  const { scopeProps, menu } = useNodeContextMenu(lookup, ctxOf, act);
  const nodes = rows.map((r) => r.node);
  return (
    <div {...scopeProps} data-bc-selecting={selected.size ? '' : undefined}>
      <CardView
        aria-label={COPY.entriesLabel}
        layout="grid"
        size="M"
        variant="tertiary"
        items={nodes}
        dependencies={dependencies}
        styles={listStyles}
        renderEmptyState={empty}
        onAction={(key) => {
          const node = lookup(String(key));
          if (node) act('primary', node);
        }}>
        {(node) => {
          const entry = node.entry as SpaceRow | null;
          return (
            <Card id={node.key} textValue={nodeName(node)}>
              <CardPreview>
                <div className={previewWrap}>
                  <NodeThumb node={node} />
                  <SelectCheck node={node} selected={selected} onToggle={toggle} onCard />
                </div>
              </CardPreview>
              <Content>
                <Text slot="title">{nodeName(node)}</Text>
                <NodeMenu node={node} ctx={ctxOf(node)} onAction={act} />
                <Text slot="description">{cardDescription(node)}</Text>
              </Content>
              <Footer>
                <NodeStatus node={node} now={now} quiet />
                {entry?.user.favorite ? (
                  <span className={favMark} aria-label={COPY.favorited}>
                    <StarFilled />
                  </span>
                ) : null}
                <ShortsButton count={shortsOf(shorts, node)} onAction={() => act('shorts', node)} />
                {isGroupNode(node) ? (
                  <GroupButton node={node} onAction={() => act('group', node)} />
                ) : entry ? (
                  <FilesButton row={entry} onAction={() => act('view', node)} />
                ) : null}
              </Footer>
            </Card>
          );
        }}
      </CardView>
      {menu}
    </div>
  );
}

/**
 * 表格的列；列名在渲染时按当前语言取（`columnName`）。宽度合计（菜单列 S2 实际画 75）在 1440 宽窗口、缺省侧栏宽的列表区（约 1058）
 * 里放得下：名称格最前放勾选框与展开箭头，最小 280；「大小」96 放得下「1023 MB」；来源按省略号截断。
 */
const COLUMNS = [
  { id: 'name', isRowHeader: true, minWidth: 280 },
  { id: 'kind', width: 96 },
  { id: 'source', minWidth: 132 },
  { id: 'measure', width: 120 },
  { id: 'size', width: 96, align: 'end' },
  { id: 'status', width: 140 },
  { id: 'activity', width: 104 },
  { id: 'menu', width: 64, hideHeader: true },
] as const;
type ColumnId = (typeof COLUMNS)[number]['id'];

function columnName(id: ColumnId): string {
  if (id === 'name') return COPY.columnName;
  if (id === 'kind') return COPY.columnKind;
  if (id === 'source') return COPY.columnSource;
  if (id === 'measure') return COPY.columnMeasure;
  if (id === 'size') return ORGANIZE.columnSize;
  if (id === 'status') return COPY.columnStatus;
  if (id === 'activity') return COPY.columnActivity;
  return COPY.columnMenu;
}

export function SpaceTable(props: ListProps) {
  const { rows, nested, now, sourceOf, empty, shorts, selected, onExpand } = props;
  const { act, toggle, ctxOf, lookup, dependencies } = useListDeps(props, sourceOf);
  const { scopeProps, menu } = useNodeContextMenu(lookup, ctxOf, act);
  const cell = (row: SpaceTreeRow, column: ColumnId): ReactNode => {
    const { node } = row;
    const entry = node.entry as SpaceRow | null;
    const group = isGroupNode(node);
    if (column === 'name') {
      // 组：名字下面写明细（「短视频 1 · 成片 2」）；不分组时收了文件的视频写「N 个文件 · …」，只靠文件对上搜索时写找到的是哪个
      const n = entry?.files?.length ?? 0;
      const kids = shortsOf(shorts, node);
      const sub = group
        ? summaryText(node) || null
        : entry
          ? (hitsText(entry) ?? ([n ? COPY.filesLine(n, filesSummary(entry)) : null, kids ? COPY.shortsCount(kids) : null].filter(Boolean).join(' · ') || null))
          : null;
      const name = nodeName(node);
      return (
        <span className={nameCell}>
          <SelectCheck node={node} selected={selected} onToggle={toggle} />
          <span className={nameTree} style={nested ? { paddingInlineStart: row.depth * 24 } : undefined}>
            {nested ? (
              row.has ? (
                <ActionButton
                  isQuiet
                  size="XS"
                  aria-label={row.open ? ORGANIZE.collapse(name) : ORGANIZE.expand(name)}
                  aria-expanded={row.open}
                  onPress={() => onExpand(node.key)}>
                  {row.open ? <ChevronDown /> : <ChevronRight />}
                </ActionButton>
              ) : (
                <span className={twistPad} aria-hidden />
              )
            ) : null}
            <NodeThumb node={node} small />
            <span className={nameBody}>
              <span className={nameText}>{name}</span>
              {sub ? <span className={nameSub}>{sub}</span> : null}
            </span>
            {entry?.user.favorite ? (
              <span className={favMark} aria-label={COPY.favorited}>
                <StarFilled />
              </span>
            ) : null}
          </span>
        </span>
      );
    }
    if (column === 'kind') return entry ? KIND_LABEL[entry.kind] : node.bucket?.type;
    if (column === 'source') return entry ? sourceOf(entry) : <span className={muted}>{node.bucket?.desc}</span>;
    if (column === 'measure') return (entry && measureText(entry)) || <span className={muted}>{COPY.noValue}</span>;
    if (column === 'size') {
      const bytes = group ? nodeStats(node).bytes : (entry?.size ?? 0);
      if (bytes <= 0) return <span className={muted}>{COPY.noValue}</span>;
      const text = formatBytes(bytes);
      return group ? (
        <span className={groupSize} title={ORGANIZE.groupSizeTitle(text)}>
          {text}
        </span>
      ) : (
        text
      );
    }
    if (column === 'status') return <NodeStatus node={node} now={now} />;
    if (column === 'activity') {
      const activity = group || !entry ? nodeStats(node).activity : activityOf(entry);
      return activity ? agoLabel(activity, now) : <span className={muted}>{COPY.noValue}</span>;
    }
    return <NodeMenu node={node} ctx={ctxOf(node)} onAction={act} />;
  };
  return (
    <div {...scopeProps}>
      <TableView
        aria-label={COPY.entriesLabel}
        overflowMode="truncate"
        density="spacious"
        styles={listStyles}
        onAction={(key) => {
          const node = lookup(String(key));
          if (node) act('primary', node);
        }}>
        <TableHeader columns={COLUMNS}>
          {(column) => (
            <Column
              id={column.id}
              isRowHeader={'isRowHeader' in column}
              width={'width' in column ? column.width : undefined}
              minWidth={'minWidth' in column ? column.minWidth : undefined}
              align={'align' in column ? column.align : undefined}>
              {'hideHeader' in column ? <span className={visuallyHidden}>{columnName(column.id)}</span> : columnName(column.id)}
            </Column>
          )}
        </TableHeader>
        <TableBody items={rows} dependencies={dependencies} renderEmptyState={empty}>
          {(row) => (
            <Row id={row.node.key} columns={COLUMNS}>
              {(column) => <Cell align={'align' in column ? column.align : undefined}>{cell(row, column.id)}</Cell>}
            </Row>
          )}
        </TableBody>
      </TableView>
      {menu}
    </div>
  );
}
