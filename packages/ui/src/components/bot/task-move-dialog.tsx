import { useMemo } from 'react';
import type { WorkItem } from '@baocut/protocol';
import { ToastQueue } from '@react-spectrum/s2';
import { botRows, type BotDirectory, type BotRow } from '../../model/bots.ts';
import { useChannels } from '../../state/channels-store.ts';
import { useShell } from '../../state/shell-store.ts';
import { useBotCall } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BotPickDialog } from './bot-pick-dialog.tsx';

/** 这个任务能移去的 bot：侧栏里列着的，除了它现在所在的那个。 */
export function moveTargets(item: Pick<WorkItem, 'channelId'>, directory: BotDirectory): BotRow[] {
  return botRows(directory).filter((row) => row.channel?.id !== item.channelId);
}

/** 线程在跑或在等回答时 Runtime 不让搬（`moveItem` 报 busy），建议还没接受的也不搬：菜单里就不给。 */
export function canMove(item: WorkItem): boolean {
  return item.status !== 'suggested' && item.active?.state !== 'working' && item.active?.state !== 'needsInput';
}

/** 把任务移到另一个 bot（BOT-TK-09）：选一个 bot，移完打开那边的这个任务。 */
export function TaskMoveDialog({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const call = useBotCall();
  const go = useShell((s) => s.go);
  const channels = useChannels((s) => s.channels);
  const definitions = useChannels((s) => s.definitions);
  const rows = useMemo(() => moveTargets(item, { channels, definitions }), [item, channels, definitions]);
  return (
    <BotPickDialog
      title={C.detail.moveTitle}
      text={C.detail.moveBody}
      confirm={C.detail.move}
      rows={rows}
      onClose={onClose}
      onPick={async (channel, name) => {
        if (!(await call('workItems.move', { id: item.id, toChannelId: channel.id }))) return false;
        go({ tab: 'bot', channelId: channel.id, workItemId: item.id, view: 'channel' });
        ToastQueue.positive(C.detail.movedTo(name), { timeout: 5000 });
        return true;
      }}
    />
  );
}
