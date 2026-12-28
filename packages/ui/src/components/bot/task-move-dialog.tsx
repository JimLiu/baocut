import { useMemo, useState } from 'react';
import type { WorkItem } from '@baocut/protocol';
import { Button, ButtonGroup, Content, Dialog, DialogContainer, Heading, Picker, PickerItem, Text, ToastQueue } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { botRows, type BotDirectory, type BotRow } from '../../model/bots.ts';
import { useChannels } from '../../state/channels-store.ts';
import { useShell } from '../../state/shell-store.ts';
import { useBotCall } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';

const body = style({ display: 'flex', flexDirection: 'column', gap: 16 });

/** 这个任务能移去的 bot：侧栏里列着的，除了它现在所在的那个。 */
export function moveTargets(item: Pick<WorkItem, 'channelId'>, directory: BotDirectory): BotRow[] {
  return botRows(directory).filter((row) => row.channel?.id !== item.channelId);
}

/** 线程在跑或在等回答时 Runtime 不让搬（`moveItem` 报 busy），建议还没接受的也不搬：菜单里就不给。 */
export function canMove(item: WorkItem): boolean {
  return item.status !== 'suggested' && item.active?.state !== 'working' && item.active?.state !== 'needsInput';
}

/** 把任务移到另一个 bot（BOT-TK-09）：选一个 bot，移完打开那边的这个任务。还没用过的内置 bot 先建出来。 */
export function TaskMoveDialog({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const call = useBotCall();
  const go = useShell((s) => s.go);
  const channels = useChannels((s) => s.channels);
  const definitions = useChannels((s) => s.definitions);
  const rows = useMemo(() => moveTargets(item, { channels, definitions }), [item, channels, definitions]);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = rows.find((row) => row.key === key) ?? null;
  const move = async () => {
    if (!target || busy) return;
    setBusy(true);
    const channel = target.channel ?? (await call('channels.startDefinition', { definitionId: target.definition!.id }))?.channel ?? null;
    const moved = channel ? await call('workItems.move', { id: item.id, toChannelId: channel.id }) : null;
    setBusy(false);
    if (!channel || !moved) return;
    onClose();
    go({ tab: 'bot', channelId: channel.id, workItemId: item.id, view: 'task' });
    ToastQueue.positive(C.detail.movedTo(target.name), { timeout: 5000 });
  };
  return (
    <DialogContainer onDismiss={onClose}>
      <Dialog size="M">
        {({ close }) => (
          <>
            <Heading slot="title">{C.detail.moveTitle}</Heading>
            <Content>
              <div className={body}>
                <Picker label={C.detail.moveTo} selectedKey={key} onSelectionChange={(next) => setKey(next === null ? null : String(next))} autoFocus>
                  {rows.map((row) => (
                    <PickerItem key={row.key} id={row.key} textValue={row.name}>
                      <Text slot="label">{row.name}</Text>
                    </PickerItem>
                  ))}
                </Picker>
                <Text>{C.detail.moveBody}</Text>
              </div>
            </Content>
            <ButtonGroup>
              <Button variant="secondary" onPress={close}>
                {C.common.cancel}
              </Button>
              <Button variant="accent" isDisabled={!target} isPending={busy} onPress={() => void move()}>
                {C.detail.move}
              </Button>
            </ButtonGroup>
          </>
        )}
      </Dialog>
    </DialogContainer>
  );
}
