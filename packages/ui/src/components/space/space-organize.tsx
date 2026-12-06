import { useMemo, type ReactNode } from 'react';
import type { Id, SpaceEntry, SpaceScanIssue } from '@baocut/protocol';
import { ActionBar, ActionButton, Button, Checkbox, Link, Text } from '@react-spectrum/s2';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import Archive from '@react-spectrum/s2/icons/Archive';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import ChevronUp from '@react-spectrum/s2/icons/ChevronUp';
import Delete from '@react-spectrum/s2/icons/Delete';
import FolderMoveTo from '@react-spectrum/s2/icons/FolderMoveTo';
import OpenIn from '@react-spectrum/s2/icons/OpenIn';
import Revert from '@react-spectrum/s2/icons/Revert';
import Sort from '@react-spectrum/s2/icons/Sort';
import Star from '@react-spectrum/s2/icons/Star';
import StarFilled from '@react-spectrum/s2/icons/StarFilled';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { agoLabel } from '../../model/format.ts';
import {
  canAssign,
  countText,
  countsText,
  nodeName,
  nodeStats,
  selectionOf,
  selectStateAll,
  spaceStorage,
  trashBlock,
  type GroupContext,
  type SpaceNode,
} from '../../model/space-groups.ts';
import { formatBytes } from '../../model/space.ts';
import { SPACE_COPY as COPY } from './space-copy.ts';
import { EntryThumb } from './space-list.tsx';
import { ORGANIZE as O } from './space-organize-copy.ts';

/*
 * Space 按视频整理的几块界面（产品设计 §4.3、§4.9；原型 space-bulk.jsx）：列表上方的选择条、选中后浮在列表底部的操作条、
 * 一组的页头、侧栏底部的占用空间、扫描只列出一部分时的一行提示。算的部分都在 model/space-groups.ts；动作回调给页面。
 */

const selectBar = style({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  flexShrink: 0,
  minHeight: 32,
  paddingStart: { default: 56, isTight: 40 },
  paddingEnd: { default: 40, isTight: 24 },
  paddingBottom: 4,
});
const selectMeta = style({ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: 'ui-sm', color: 'gray-600' });
const selectEnd = style({ marginStart: 'auto' });

/** 列表上方的一条：全选（三态）· 已选的汇总（没选时写列表的计数）……… 全部展开 / 收起（分组的列表才有）。 */
export function SpaceSelectBar({
  nodes,
  selected,
  entries,
  onToggleAll,
  meta,
  expand,
  isTight,
}: {
  nodes: readonly SpaceNode[];
  selected: ReadonlySet<Id>;
  entries: readonly SpaceEntry[];
  onToggleAll: () => void;
  meta: string;
  expand: { open: boolean; onPress: () => void } | null;
  isTight: boolean;
}) {
  const state = selectStateAll(nodes, selected);
  const picked = selected.size ? selectionOf(selected, entries) : null;
  const some = picked && picked.entries.length ? picked : null;
  return (
    <div className={selectBar({ isTight })}>
      <Checkbox size="S" isSelected={state === 'all'} isIndeterminate={state === 'some'} isDisabled={!nodes.length} onChange={onToggleAll}>
        {some ? O.selected(countsText(some)) : O.selectAll}
      </Checkbox>
      <span className={selectMeta}>{some ? (some.bytes ? O.total(formatBytes(some.bytes)) : '') : meta}</span>
      {expand ? (
        <ActionButton size="S" isQuiet styles={selectEnd} onPress={expand.onPress}>
          {expand.open ? <ChevronUp /> : <ChevronDown />}
          <Text>{expand.open ? O.collapseAll : O.expandAll}</Text>
        </ActionButton>
      ) : null}
    </div>
  );
}

/** 操作条的外框：压在列表区底部居中，只有操作条自己接点击。 */
const actionBarFrame = style({
  position: 'absolute',
  insetStart: { default: 40, isTight: 24 },
  insetEnd: { default: 40, isTight: 24 },
  bottom: 16,
  display: 'flex',
  justifyContent: 'center',
  pointerEvents: 'none',
  zIndex: 2,
});
const actionBarInner = style({ pointerEvents: 'auto', width: 'full' });

export type BulkAction = 'favorite' | 'assign' | 'trash' | 'restore' | 'purge';

/** 选中后浮在列表底部的操作条（S2 ActionBar）。回收站里是恢复与永久删除；别处是收藏、归入视频（只选了能归入的文件时）、移入回收站。 */
export function SpaceActionBar({
  selected,
  entries,
  trash,
  isTight,
  onClear,
  onAction,
}: {
  selected: ReadonlySet<Id>;
  entries: readonly SpaceEntry[];
  trash: boolean;
  isTight: boolean;
  onClear: () => void;
  onAction: (action: BulkAction) => void;
}) {
  const picked = selectionOf(selected, entries);
  if (!picked.entries.length) return null;
  const assignable = !trash && picked.entries.every(canAssign);
  const trashable = picked.entries.some((e) => !trashBlock(e));
  const buttons: ReactNode[] = trash
    ? [
        <ActionButton key="restore" onPress={() => onAction('restore')}>
          <Revert />
          <Text>{O.restore}</Text>
        </ActionButton>,
        picked.readOnly < picked.entries.length ? (
          <ActionButton key="purge" onPress={() => onAction('purge')}>
            <Delete />
            <Text>{O.purgeMore}</Text>
          </ActionButton>
        ) : null,
      ]
    : [
        <ActionButton key="favorite" onPress={() => onAction('favorite')}>
          {picked.allFavorite ? <StarFilled /> : <Star />}
          <Text>{picked.allFavorite ? O.unfavorite : O.favorite}</Text>
        </ActionButton>,
        assignable ? (
          <ActionButton key="assign" onPress={() => onAction('assign')}>
            <FolderMoveTo />
            <Text>{O.assign}</Text>
          </ActionButton>
        ) : null,
        trashable ? (
          <ActionButton key="trash" onPress={() => onAction('trash')}>
            <Delete />
            <Text>{O.trash}</Text>
          </ActionButton>
        ) : null,
      ];
  return (
    <div className={actionBarFrame({ isTight })}>
      <div className={actionBarInner}>
        <ActionBar isEmphasized selectedItemCount={picked.entries.length} onClearSelection={onClear}>
          {buttons.filter(Boolean)}
        </ActionBar>
      </div>
    </div>
  );
}

const groupHead = style({
  display: 'flex',
  flexDirection: { default: 'row', isStacked: 'column' },
  alignItems: { default: 'center', isStacked: 'stretch' },
  gap: 24,
  flexShrink: 0,
  paddingX: { default: 40, isTight: 24 },
  paddingBottom: 24,
});
const groupCover = style({ flexShrink: 0, width: { default: 192, isStacked: 'full' }, maxWidth: 320, borderRadius: 'lg', overflow: 'hidden' });
const groupBody = style({ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 });
const groupTitle = style({
  margin: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: '[22px]',
  fontWeight: 'bold',
  color: 'gray-900',
});
const groupFacts = style({ margin: 0, font: 'body-sm', color: 'gray-700' });
const groupActions = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 8 });
const bucketCover = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 'full',
  aspectRatio: 'video',
  backgroundColor: 'gray-100',
  color: 'gray-700',
});

/**
 * 一组的页头（原型 page-space.jsx `space__grp`）：封面、名字、事实（来源 · 几样 · 共多大 · 最近活动）与动作——视频组「打开视频」，
 * 不在回收站里时「清理…」，再加这一组的 ⋯ 菜单。
 */
export function SpaceGroupHeader({
  node,
  source,
  now,
  trash,
  isStacked,
  isTight,
  bucketIcon,
  onOpen,
  onCleanup,
  menu,
}: {
  node: SpaceNode;
  /** 视频组写视频的来源（项目 · 子目录），一堆文件写它的说明。 */
  source: string;
  now: number;
  trash: boolean;
  isStacked: boolean;
  isTight: boolean;
  bucketIcon: ReactNode;
  onOpen: () => void;
  onCleanup: () => void;
  menu: ReactNode;
}) {
  const stats = nodeStats(node);
  const facts = [source, countText(node), stats.bytes > 0 ? O.groupSize(formatBytes(stats.bytes)) : '', stats.activity ? agoLabel(stats.activity, now) : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <section className={groupHead({ isStacked, isTight })} aria-label={nodeName(node)}>
      <div className={groupCover({ isStacked })}>
        {node.entry ? (
          <EntryThumb entry={node.entry} />
        ) : (
          <div className={bucketCover} data-bc-icons="own" aria-hidden>
            {bucketIcon}
          </div>
        )}
      </div>
      <div className={groupBody}>
        <h1 className={groupTitle}>{nodeName(node)}</h1>
        <p className={groupFacts}>{facts}</p>
        <div className={groupActions}>
          {node.type === 'video' && node.entry && !trash ? (
            <Button variant="accent" onPress={onOpen}>
              <OpenIn />
              <Text>{O.openVideo}</Text>
            </Button>
          ) : null}
          {!trash && node.children.length ? (
            <Button variant="secondary" onPress={onCleanup}>
              <Archive />
              <Text>{O.cleanup}</Text>
            </Button>
          ) : null}
          {menu}
        </div>
      </div>
    </section>
  );
}

const storageBlock = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'start',
  gap: 4,
  flexShrink: 0,
  marginX: 8,
  marginTop: 12,
  padding: 12,
  borderRadius: 'lg',
  backgroundColor: 'gray-75',
});
const storageRow = style({ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, width: 'full' });
const storageLabel = style({ font: 'ui-sm', color: 'gray-700' });
const storageValue = style({ font: 'title', color: 'gray-900' });
const storageLink = style({ font: 'ui-sm', textAlign: 'start' });

/** 侧栏底部（原型 SpaceStorage）：占用空间、最大的一组（点进那一组）、回收站占的（点进回收站）、「按大小排列」。 */
export function SpaceStorageBlock({
  entries,
  ctx,
  onGroup,
  onTrash,
  onSortSize,
}: {
  entries: readonly SpaceEntry[];
  ctx: GroupContext;
  onGroup: (key: string) => void;
  onTrash: () => void;
  onSortSize: () => void;
}) {
  const usage = useMemo(() => spaceStorage(entries, ctx), [entries, ctx]);
  if (!usage.bytes && !usage.trashBytes) return null;
  return (
    <div className={storageBlock}>
      <div className={storageRow}>
        <span className={storageLabel}>{O.storage}</span>
        <span className={storageValue}>{usage.bytes ? formatBytes(usage.bytes) : COPY.noValue}</span>
      </div>
      {usage.biggest ? (
        <span className={storageLink}>
          <Link isQuiet variant="secondary" onPress={() => onGroup(usage.biggest!.key)}>
            {O.storageBiggest(usage.biggest.name, formatBytes(usage.biggest.bytes))}
          </Link>
        </span>
      ) : null}
      {usage.trashBytes ? (
        <span className={storageLink}>
          <Link isQuiet variant="secondary" onPress={onTrash}>
            {O.storageTrash(formatBytes(usage.trashBytes))}
          </Link>
        </span>
      ) : null}
      <ActionButton size="S" isQuiet onPress={onSortSize}>
        <Sort />
        <Text>{O.sortBySize}</Text>
      </ActionButton>
    </div>
  );
}

const notice = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexShrink: 0,
  marginX: { default: 40, isTight: 24 },
  marginBottom: 16,
  paddingY: 4,
  paddingStart: 12,
  paddingEnd: 8,
  borderRadius: 'default',
  backgroundColor: 'notice-subtle',
  font: 'ui',
  color: 'gray-800',
});
const noticeIcon = style({ display: 'flex', flexShrink: 0, color: 'orange-900' });
const noticeText = style({ flexGrow: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });

/** 扫描只列出一部分或有读不了的目录时的一行提示（原来是占半屏的横幅）：第一条写全，其余写「另外 N 个」，悬停看全部。 */
export function SpaceScanNotice({ issues, isTight }: { issues: readonly SpaceScanIssue[]; isTight: boolean }) {
  if (!issues.length) return null;
  const lines = issues.map((issue) => (issue.kind === 'truncated' ? COPY.issueTruncated(issue.detail) : COPY.issueUnreadable(issue.detail)));
  const text = lines.length > 1 ? O.issuesMore(lines[0]!, lines.length - 1) : lines[0]!;
  return (
    <div className={notice({ isTight })} role="status" title={lines.join('\n')}>
      <span className={noticeIcon}>
        <AlertTriangle />
      </span>
      <span className={noticeText}>{text}</span>
    </div>
  );
}
