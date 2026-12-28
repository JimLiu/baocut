import { useState } from 'react';
import type { Channel } from '@baocut/protocol';
import { Button, ButtonGroup, Content, Dialog, DialogContainer, Heading, Picker, PickerItem, Text } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import type { BotRow } from '../../model/bots.ts';
import { useBotCall } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';

const body = style({ display: 'flex', flexDirection: 'column', gap: 16 });

/**
 * 选一个 bot，再对它做一件事（移动任务、把会话收进来）。还没用过的内置 bot 先建出来；`onPick` 返回 false 时对话框留着
 * （没做成，提示已经给过了）。
 */
export function BotPickDialog({
  title,
  text,
  confirm,
  rows,
  onPick,
  onClose,
}: {
  title: string;
  text: string;
  confirm: string;
  rows: BotRow[];
  onPick: (channel: Channel, name: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const call = useBotCall();
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = rows.find((row) => row.key === key) ?? null;
  const pick = async () => {
    if (!target || busy) return;
    setBusy(true);
    const channel = target.channel ?? (await call('channels.startDefinition', { definitionId: target.definition!.id }))?.channel ?? null;
    const done = channel ? await onPick(channel, target.name) : false;
    setBusy(false);
    if (done) onClose();
  };
  return (
    <DialogContainer onDismiss={onClose}>
      <Dialog size="M">
        {({ close }) => (
          <>
            <Heading slot="title">{title}</Heading>
            <Content>
              <div className={body}>
                <Picker label={C.detail.moveTo} selectedKey={key} onSelectionChange={(next) => setKey(next === null ? null : String(next))} autoFocus>
                  {rows.map((row) => (
                    <PickerItem key={row.key} id={row.key} textValue={row.name}>
                      <Text slot="label">{row.name}</Text>
                    </PickerItem>
                  ))}
                </Picker>
                <Text>{text}</Text>
              </div>
            </Content>
            <ButtonGroup>
              <Button variant="secondary" onPress={close}>
                {C.common.cancel}
              </Button>
              <Button variant="accent" isDisabled={!target} isPending={busy} onPress={() => void pick()}>
                {confirm}
              </Button>
            </ButtonGroup>
          </>
        )}
      </Dialog>
    </DialogContainer>
  );
}
