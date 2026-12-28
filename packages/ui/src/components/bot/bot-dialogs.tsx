import { useEffect, useState } from 'react';
import { BOT_LIMITS, RpcError, type Channel, type ChannelSummary, type Id } from '@baocut/protocol';
import { Button, ButtonGroup, Content, Dialog, DialogContainer, Form, Heading, ProgressCircle, Radio, RadioGroup, Text, TextField, ToastQueue } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { activeChannelSchedules } from '../../model/agent-schedule.ts';
import { nameProblem } from '../../model/bot.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useBotLayout, type BotDialog } from '../../state/bot-layout-store.ts';
import { useChannelSummary } from '../../state/channels-store.ts';
import { useDirectory } from '../../state/directory-store.ts';
import { BOT_HOME, useShell } from '../../state/shell-store.ts';
import { useTasks } from '../../state/tasks-store.ts';
import { ScheduleDialog } from '../agent-schedule/schedule-dialog.tsx';
import { errorText, useBotCall } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BotEditorDialog } from './bot-editor.tsx';
import { useBotReadiness } from './bot-readiness.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

const body = style({ margin: 0, font: 'body-sm', color: 'gray-800' });
const more = style({ margin: 0, marginTop: 12, font: 'ui', color: 'gray-700' });
const videoChoice = style({ marginTop: 16 });
const busyRow = style({ display: 'flex', alignItems: 'center', gap: 8, font: 'ui-sm', color: 'gray-700' });

const close = () => useBotLayout.getState().setDialog(null);

/**
 * bot 的对话框宿主（原型 page-bot-dialogs.jsx `BotDialogs`）：对话头与侧栏菜单、「添加 bot」页、提议卡开的对话框都画在这里，挂在 App 外壳上，
 * 侧栏浮出时开的也不会跟着侧栏收起而卸下。作用于某个 bot 的对话框在它不在了时不画（store 里的记录由下一次打开覆盖）。
 */
export function BotDialogs() {
  const dialog = useBotLayout((s) => s.dialog);
  return dialog ? <BotDialogBody key={dialogKey(dialog)} dialog={dialog} /> : null;
}

const dialogKey = (dialog: BotDialog): string => `${dialog.kind}:${'channelId' in dialog ? dialog.channelId : 'definitionId' in dialog ? dialog.definitionId : ''}`;

function BotDialogBody({ dialog }: { dialog: BotDialog }) {
  const summary = useChannelSummary('channelId' in dialog ? dialog.channelId : null);
  if ('channelId' in dialog && !summary) return null;
  switch (dialog.kind) {
    case 'new':
    case 'enable':
    case 'settings':
      return <BotEditorDialog dialog={dialog} onClose={close} />;
    case 'schedule':
      return (
        <DialogContainer onDismiss={close}>
          <ScheduleDialog channelId={dialog.channelId} onClose={close} />
        </DialogContainer>
      );
    case 'rename':
      return <RenameDialog channel={summary!.channel} />;
    case 'archive':
      return <ArchiveDialog summary={summary!} />;
    case 'delete':
      return <DeleteDialog summary={summary!} />;
  }
}

/** 名字必填、最多 40 字（BOT-CH-02）。存不下（RPC 失败，错误已经弹过提示）时对话框留着。 */
function RenameDialog({ channel }: { channel: Channel }) {
  const call = useBotCall();
  const [name, setName] = useState(channel.name);
  const [busy, setBusy] = useState(false);
  const problem = nameProblem(name, BOT_LIMITS.channelName);
  const error = problem === 'required' ? B.dialog.nameRequired : problem === 'tooLong' ? B.editor.tooLong(BOT_LIMITS.channelName, name.trim().length) : null;
  const save = async () => {
    if (error || busy) return;
    const next = name.trim();
    if (next === channel.name) return close();
    setBusy(true);
    const result = await call('channels.update', { id: channel.id, patch: { name: next } });
    setBusy(false);
    if (result) close();
  };
  return (
    <DialogContainer onDismiss={close}>
      <Dialog size="S">
        {({ close: dismiss }) => (
          <>
            <Heading slot="title">{B.dialog.renameTitle}</Heading>
            <Content>
              <Form
                onSubmit={(event) => {
                  event.preventDefault();
                  void save();
                }}>
                <TextField label={B.dialog.name} value={name} autoFocus maxLength={BOT_LIMITS.channelName} onChange={setName} isInvalid={!!error} errorMessage={error ?? undefined} />
              </Form>
            </Content>
            <ButtonGroup>
              <Button variant="secondary" onPress={dismiss}>
                {B.action.cancel}
              </Button>
              <Button variant="accent" isDisabled={!!error} isPending={busy} onPress={() => void save()}>
                {B.action.save}
              </Button>
            </ButtonGroup>
          </>
        )}
      </Dialog>
    </DialogContainer>
  );
}

/** 归档：从侧栏收起，没解决的任务留着，正在做的停下，定时任务先不开始，周期任务暂停。提示里能马上撤销。 */
function useArchive() {
  const call = useBotCall();
  return async (channel: Channel): Promise<boolean> => {
    if (!(await call('channels.archive', { id: channel.id }))) return false;
    ToastQueue.neutral(B.toast.archived(channel.name), {
      timeout: 5000,
      actionLabel: B.action.undo,
      onAction: () => void call('channels.unarchive', { id: channel.id }),
      shouldCloseOnAction: true,
    });
    return true;
  };
}

function ArchiveDialog({ summary }: { summary: ChannelSummary }) {
  const { channel, counts } = summary;
  const archive = useArchive();
  const recurring = useTasks((s) => activeChannelSchedules(s.schedules, channel.id));
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    const ok = await archive(channel);
    setBusy(false);
    if (ok) close();
  };
  return (
    <DialogContainer onDismiss={close}>
      <Dialog size="S" role="alertdialog">
        {({ close: dismiss }) => (
          <>
            <Heading slot="title">{B.dialog.archiveTitle(channel.name)}</Heading>
            <Content>
              <p className={body}>{B.dialog.archiveBody(counts.open, counts.scheduled, recurring)}</p>
            </Content>
            <ButtonGroup>
              <Button variant="secondary" onPress={dismiss}>
                {B.action.cancel}
              </Button>
              <Button variant="accent" isPending={busy} onPress={() => void confirm()}>
                {B.dialog.archive}
              </Button>
            </ButtonGroup>
          </>
        )}
      </Dialog>
    </DialogContainer>
  );
}

interface DeleteCounts {
  threads: number;
  schedules: number;
}

/** 删除被拒时带回来的实时计数，或者它自己文件夹里还有几个视频。 */
export function deleteRefusal(error: unknown): { counts?: DeleteCounts; videos?: number } | null {
  if (!(error instanceof RpcError) || error.code !== 'conflict') return null;
  const details = error.details as { code?: string; videos?: number; threads?: number; schedules?: number } | null | undefined;
  if (details?.code === 'BOT_FILES_HAVE_VIDEOS' && typeof details.videos === 'number') return { videos: details.videos };
  if (typeof details?.threads === 'number' && typeof details.schedules === 'number') return { counts: { threads: details.threads, schedules: details.schedules } };
  return null;
}

/** 必然对不上的确认数：只为让 Runtime 带着实时计数拒绝一次，什么都不会删。 */
const ASK_COUNTS: DeleteCounts = { threads: Number.MAX_SAFE_INTEGER, schedules: Number.MAX_SAFE_INTEGER };

/** 删掉的是正在看的 bot 时回到默认 bot。 */
function afterDelete(channelId: Id) {
  close();
  const { route, go } = useShell.getState();
  if (route.tab === 'bot' && route.channelId === channelId) go(BOT_HOME);
}

/**
 * 删除（BOT-CH-07、docs/design/bots §9.4，原型 page-bot-dialogs.jsx `DeleteDialog`）：先问 Runtime 此刻会删掉几件任务、几个周期任务
 * （用一个必然不符的确认数去问，`conflict` 带回实时计数）写进确认框；确认时带上这两个数，期间数变了 Runtime 再拒一次，框里换成新数让用户重新确认。
 * 它自己的文件夹里还有视频时选怎么办。删除无法撤销，没归档的旁边给「改为归档」。
 */
function DeleteDialog({ summary }: { summary: ChannelSummary }) {
  const { channel } = summary;
  const { readiness } = useBotReadiness({ channelId: channel.id });
  const project = useDirectory((s) => s.projects.find((p) => p.id === channel.projectId)) ?? null;
  const [counts, setCounts] = useState<DeleteCounts | null>(null);
  const [found, setFound] = useState<number | null>(null);
  const [videos, setVideos] = useState<'move' | 'discard'>('move');
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState<'delete' | 'archive' | null>(null);
  const { client } = useRuntime();
  const archive = useArchive();
  const ownVideos = found ?? readiness?.ownVideos ?? 0;

  useEffect(() => {
    let live = true;
    client.request('channels.delete', { id: channel.id, confirm: ASK_COUNTS }).catch((error: unknown) => {
      if (!live) return;
      const refused = deleteRefusal(error)?.counts;
      if (refused) setCounts(refused);
      else setFailure(errorText(error));
    });
    return () => {
      live = false;
    };
  }, [client, channel.id]);

  const confirm = async () => {
    if (!counts) return;
    setBusy('delete');
    try {
      await client.request('channels.delete', { id: channel.id, confirm: counts, ...(ownVideos ? { videos } : {}) });
      ToastQueue.positive(B.toast.deleted(channel.name), { timeout: 5000 });
      afterDelete(channel.id);
    } catch (error) {
      const refused = deleteRefusal(error);
      if (refused?.counts) setCounts(refused.counts);
      else if (refused?.videos) setFound(refused.videos);
      else setFailure(errorText(error));
    } finally {
      setBusy(null);
    }
  };
  const archiveInstead = async () => {
    setBusy('archive');
    const ok = await archive(channel);
    setBusy(null);
    if (ok) close();
  };

  return (
    <DialogContainer onDismiss={close}>
      <Dialog size="S" role="alertdialog">
        {({ close: dismiss }) => (
          <>
            <Heading slot="title">{B.dialog.deleteTitle(channel.name)}</Heading>
            <Content>
              {failure ? (
                <p className={body}>{C.common.failed(failure)}</p>
              ) : counts ? (
                <>
                  <p className={body}>{B.dialog.deleteBody(summary.counts.working, counts.threads, counts.schedules)}</p>
                  {ownVideos ? (
                    <RadioGroup label={B.dialog.videos(ownVideos)} value={videos} onChange={(value) => setVideos(value as 'move' | 'discard')} styles={videoChoice}>
                      <Radio value="move">
                        <Text>{B.dialog.videosMove}</Text>
                        <Text slot="description">{B.dialog.videosMoveHint}</Text>
                      </Radio>
                      <Radio value="discard">
                        <Text>{B.dialog.videosDiscard}</Text>
                        <Text slot="description">{B.dialog.videosDiscardHint}</Text>
                      </Radio>
                    </RadioGroup>
                  ) : null}
                  <p className={more}>{project ? B.dialog.deleteProject(project.name, channel.projectOwned) : B.dialog.deleteKeeps}</p>
                  {channel.definition ? <p className={more}>{B.dialog.deleteBuiltIn}</p> : null}
                </>
              ) : (
                <div className={busyRow}>
                  <ProgressCircle size="S" isIndeterminate aria-label={B.dialog.deleteCounting} />
                  <span>{B.dialog.deleteCounting}</span>
                </div>
              )}
            </Content>
            <ButtonGroup>
              <Button variant="secondary" onPress={dismiss}>
                {B.action.cancel}
              </Button>
              {channel.archived ? null : (
                <Button variant="secondary" isDisabled={!!busy} isPending={busy === 'archive'} onPress={() => void archiveInstead()}>
                  {B.dialog.archiveInstead}
                </Button>
              )}
              <Button variant="negative" isDisabled={!counts || !!failure || !!busy} isPending={busy === 'delete'} onPress={() => void confirm()}>
                {B.dialog.delete}
              </Button>
            </ButtonGroup>
          </>
        )}
      </Dialog>
    </DialogContainer>
  );
}
