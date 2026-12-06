import { useMemo, useState } from 'react';
import type { Id, SpaceEntry, SpaceEntryKind } from '@baocut/protocol';
import {
  AlertDialog,
  Button,
  ButtonGroup,
  Checkbox,
  Content,
  Dialog,
  DialogContainer,
  Header,
  Heading,
  InlineAlert,
  Picker,
  PickerItem,
  PickerSection,
  Text,
} from '@react-spectrum/s2';
import Filmstrip from '@react-spectrum/s2/icons/Filmstrip';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import {
  assignTargets,
  cleanupOptions,
  cleanupPlan,
  countsText,
  nodeName,
  selectionOf,
  trashBlockText,
  type CleanupPlan,
  type SpaceNode,
} from '../../model/space-groups.ts';
import { entryProjectId, formatBytes, KIND_LABEL } from '../../model/space.ts';
import { SPACE_COPY as COPY } from './space-copy.ts';
import { ORGANIZE as O } from './space-organize-copy.ts';

/*
 * Space 整理的三个对话框（产品设计 §4.9；原型 space-bulk.jsx）：清理一组、归入视频、永久删除（选中项或清空回收站）。
 * 选择放在对话框外层的组件里：S2 的 Dialog 会在几个 slot 里各渲染一遍 children。
 */

const body = style({ display: 'flex', flexDirection: 'column', gap: 12 });
const hint = style({ font: 'ui-sm', color: 'gray-600', margin: 0 });
const sum = style({ margin: 0, font: 'ui', fontWeight: 'bold', color: 'gray-900' });
const rows = style({ display: 'flex', flexDirection: 'column', borderWidth: 1, borderStyle: 'solid', borderColor: 'gray-200', borderRadius: 'lg' });
const row = style({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  minHeight: 40,
  paddingY: 4,
  paddingX: 16,
  borderTopWidth: { default: 1, isFirst: 0 },
  borderTopStyle: 'solid',
  borderColor: 'gray-200',
});
const rowDesc = style({ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: 'ui-sm', color: 'gray-600' });
const rowSize = style({ flexShrink: 0, marginStart: 'auto', font: 'ui', color: 'gray-700' });

const bytesText = (bytes: number) => (bytes > 0 ? formatBytes(bytes) : null);

/** 清理对话框里一行勾选：勾选框（标签）· 说明 ……… 大小。 */
function CleanRow({
  label,
  desc,
  bytes,
  isSelected,
  isFirst,
  onChange,
}: {
  label: string;
  desc?: string;
  bytes: number;
  isSelected: boolean;
  isFirst: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className={row({ isFirst })}>
      <Checkbox isSelected={isSelected} onChange={onChange}>
        {label}
      </Checkbox>
      {desc ? <span className={rowDesc}>{desc}</span> : null}
      <span className={rowSize}>{bytesText(bytes) ?? COPY.noValue}</span>
    </div>
  );
}

/**
 * 清理一组：组里的文件按类型勾选，视频本身与切出的短视频另算（缺省只勾文件：清掉做出来的东西、留下视频）。勾上视频本身时
 * 把文件一并勾上（只删视频、留下它的文件很少是本意，仍可以再取消）。移入回收站可以撤销，确认按钮不用警示色；挡住的单独说明。
 */
export function CleanupDialog({ node, onClose, onConfirm }: { node: SpaceNode | null; onClose: () => void; onConfirm: (plan: CleanupPlan, node: SpaceNode) => void }) {
  return <DialogContainer onDismiss={onClose}>{node ? <CleanupBody key={node.key} node={node} onConfirm={onConfirm} /> : null}</DialogContainer>;
}

function CleanupBody({ node, onConfirm }: { node: SpaceNode; onConfirm: (plan: CleanupPlan, node: SpaceNode) => void }) {
  const options = useMemo(() => cleanupOptions(node), [node]);
  const allKinds = () => new Set(options.kinds.map((k) => k.kind));
  const [self, setSelf] = useState(false);
  const [kinds, setKinds] = useState<Set<SpaceEntryKind>>(allKinds);
  const [shorts, setShorts] = useState(false);
  const plan = cleanupPlan(node, { self, kinds, shorts });
  const flip = (kind: SpaceEntryKind, on: boolean) =>
    setKinds((cur) => {
      const next = new Set(cur);
      if (on) next.add(kind);
      else next.delete(kind);
      return next;
    });
  const onSelf = (on: boolean) => {
    setSelf(on);
    if (on) setKinds(allKinds());
  };
  let first = true;
  const isFirst = () => {
    const was = first;
    first = false;
    return was;
  };
  const total = countsText(plan);
  return (
    <Dialog size="M">
      {({ close }) => (
        <>
          <Heading slot="title">{O.cleanupTitle(nodeName(node))}</Heading>
          <Content>
            <div className={body}>
              <p className={hint}>{O.cleanupBody}</p>
              <div className={rows}>
                {options.self ? (
                  <CleanRow label={O.cleanupSelf} desc={O.cleanupSelfDesc} bytes={options.self.size} isSelected={self} isFirst={isFirst()} onChange={onSelf} />
                ) : null}
                {options.kinds.map((k) => (
                  <CleanRow
                    key={k.kind}
                    label={O.cleanupKind(KIND_LABEL[k.kind], k.n)}
                    bytes={k.bytes}
                    isSelected={kinds.has(k.kind)}
                    isFirst={isFirst()}
                    onChange={(on) => flip(k.kind, on)}
                  />
                ))}
                {options.shorts ? (
                  <CleanRow
                    label={O.cleanupShorts(options.shorts.n)}
                    desc={options.shorts.files ? O.cleanupShortsFiles(countsText({ videos: 0, files: options.shorts.files })) : O.cleanupShortsAlone}
                    bytes={options.shorts.bytes}
                    isSelected={shorts}
                    isFirst={isFirst()}
                    onChange={setShorts}
                  />
                ) : null}
              </div>
              {options.self ? <p className={hint}>{O.cleanupLinked}</p> : null}
              {plan.blocked.length ? (
                <InlineAlert variant="notice">
                  <Heading>{O.cleanupBlocked(plan.blocked.length)}</Heading>
                  <Content>{plan.blocked.map((b) => O.blockedItem(b.entry.name, trashBlockText(b.block))).join(' · ')}</Content>
                </InlineAlert>
              ) : null}
              <p className={sum}>{plan.ids.length ? O.cleanupSum(total, bytesText(plan.bytes)) : O.cleanupNone}</p>
            </div>
          </Content>
          <ButtonGroup>
            <Button variant="secondary" onPress={close}>
              {COPY.cancel}
            </Button>
            <Button
              variant="accent"
              isDisabled={!plan.ids.length}
              onPress={() => {
                onConfirm(plan, node);
                close();
              }}>
              {O.trash}
            </Button>
          </ButtonGroup>
        </>
      )}
    </Dialog>
  );
}

/**
 * 归入视频（§4.9）：把选中的文件在 Space 里收进一部视频——只写整理标记，文件不动。候选里同一个项目的视频在前
 * （`assignTargets`），缺省选第一部不是现在所在的视频。
 */
export function AssignDialog({
  ids,
  entries,
  projects,
  onClose,
  onConfirm,
}: {
  ids: readonly Id[] | null;
  entries: readonly SpaceEntry[];
  projects: readonly { id: Id; name: string }[];
  onClose: () => void;
  onConfirm: (entries: SpaceEntry[], target: { videoId: Id; name: string }) => void;
}) {
  return (
    <DialogContainer onDismiss={onClose}>
      {ids ? <AssignBody key={ids.join('\n')} ids={ids} entries={entries} projects={projects} onConfirm={onConfirm} /> : null}
    </DialogContainer>
  );
}

function AssignBody({
  ids,
  entries,
  projects,
  onConfirm,
}: {
  ids: readonly Id[];
  entries: readonly SpaceEntry[];
  projects: readonly { id: Id; name: string }[];
  onConfirm: (entries: SpaceEntry[], target: { videoId: Id; name: string }) => void;
}) {
  const targets = useMemo(() => assignTargets(entries, ids), [entries, ids]);
  const [to, setTo] = useState<Id | null>(() => (targets.find((t) => !t.current) ?? targets[0])?.videoId ?? null);
  const target = targets.find((t) => t.videoId === to) ?? null;
  const picked = selectionOf(new Set(ids), entries);
  const same = targets.filter((t) => t.same);
  const other = targets.filter((t) => !t.same);
  const projectName = (entry: SpaceEntry) => {
    const id = entryProjectId(entry);
    return (id && projects.find((p) => p.id === id)?.name) || O.assignNoProject;
  };
  const item = (t: (typeof targets)[number]) => (
    <PickerItem key={t.videoId} id={t.videoId} textValue={t.entry.name}>
      <Filmstrip />
      <Text slot="label">{t.entry.name}</Text>
      <Text slot="description">{t.current ? O.assignCurrent : projectName(t.entry)}</Text>
    </PickerItem>
  );
  return (
    <Dialog size="S">
      {({ close }) => (
        <>
          <Heading slot="title">{O.assignTitle}</Heading>
          <Content>
            <div className={body}>
              {targets.length ? (
                <Picker label={O.assignLabel(countsText(picked))} value={to} menuWidth={320} onChange={(key) => key !== null && setTo(String(key))}>
                  {same.length ? (
                    <PickerSection id="same">
                      <Header>
                        <Heading>{O.assignSame}</Heading>
                      </Header>
                      {same.map(item)}
                    </PickerSection>
                  ) : null}
                  {other.length ? (
                    <PickerSection id="other">
                      <Header>
                        <Heading>{same.length ? O.assignOther : O.assignVideos}</Heading>
                      </Header>
                      {other.map(item)}
                    </PickerSection>
                  ) : null}
                </Picker>
              ) : (
                <p className={hint}>{O.assignNone}</p>
              )}
              {targets.length ? <p className={hint}>{O.assignNote}</p> : null}
            </div>
          </Content>
          <ButtonGroup>
            <Button variant="secondary" onPress={close}>
              {COPY.cancel}
            </Button>
            <Button
              variant="accent"
              isDisabled={!target || target.current}
              onPress={() => {
                if (!target) return;
                onConfirm(picked.entries, { videoId: target.videoId, name: target.entry.name });
                close();
              }}>
              {O.assignConfirm}
            </Button>
          </ButtonGroup>
        </>
      )}
    </Dialog>
  );
}

/** 永久删除（回收站里的选中项、一整组，或清空回收站）：不能撤销，用警示色；说明能释放多少，仍被引用的会留下。 */
export function PurgeManyDialog({
  ask,
  entries,
  onClose,
  onConfirm,
}: {
  ask: { ids: readonly Id[]; all?: boolean } | null;
  entries: readonly SpaceEntry[];
  onClose: () => void;
  onConfirm: (entries: SpaceEntry[]) => void;
}) {
  const picked = ask ? selectionOf(new Set(ask.ids), entries) : null;
  return (
    <DialogContainer onDismiss={onClose}>
      {ask && picked ? (
        <AlertDialog
          variant="destructive"
          title={ask.all ? O.emptyTrashTitle : O.purgeTitle}
          primaryActionLabel={O.purgeConfirm}
          cancelLabel={COPY.cancel}
          isPrimaryActionDisabled={!picked.entries.length}
          onPrimaryAction={() => onConfirm(picked.entries)}>
          <div className={body}>
            <p className={style({ margin: 0 })}>{O.purgeBody(countsText(picked), bytesText(picked.bytes))}</p>
            <p className={hint}>{O.purgeNote}</p>
          </div>
        </AlertDialog>
      ) : null}
    </DialogContainer>
  );
}
