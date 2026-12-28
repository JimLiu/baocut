import { useState } from 'react';
import { AGENT_MODES, BOT_LIMITS, type AgentMode, type Money, type WorkItem, type WorkItemOverrides, type WorkItemPatch, type WorkItemPriority } from '@baocut/protocol';
import { Button, ButtonGroup, Content, Dialog, DialogContainer, Form, Heading, Picker, PickerItem, TextField } from '@react-spectrum/s2';
import { ACCESS_MODE_LABEL } from '../../copy.ts';
import { useChannel } from '../../state/channels-store.ts';
import { useBotCall } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

const PRIORITIES: readonly WorkItemPriority[] = ['high', 'medium', 'low'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD 且是真实存在的日子；空串表示没有。 */
export function validDay(text: string): boolean {
  const value = text.trim();
  if (!value) return true;
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

interface TaskDraft {
  title: string;
  priority: WorkItemPriority;
  dueOn: string;
  eventOn: string;
  /** 只给这一件的访问模式；null 跟随 bot。 */
  accessMode: AgentMode | null;
  /** 只给这一件的花费上限；空串不设。 */
  budget: string;
}

const NO_OVERRIDES: WorkItemOverrides = { accessMode: null, driverId: null, model: null, effort: null, budget: null, outputLanguage: null };

/** 空串，或大于 0 的十进制数。 */
export function validAmount(text: string): boolean {
  const value = text.trim();
  return !value || (/^\d+(\.\d+)?$/.test(value) && Number(value) > 0);
}

/** 只带改过的字段；日期清空交 null。`currency` 是新填的花费上限用的币种。 */
export function taskPatch(item: WorkItem, draft: TaskDraft, currency: string): WorkItemPatch {
  const patch: WorkItemPatch = {};
  const title = draft.title.trim();
  if (title && title !== item.title) patch.title = title;
  if (draft.priority !== item.priority) patch.priority = draft.priority;
  const dueOn = draft.dueOn.trim() || null;
  if (dueOn !== item.dueOn) patch.dueOn = dueOn;
  const eventOn = draft.eventOn.trim() || null;
  if (eventOn !== item.eventOn) patch.eventOn = eventOn;
  const was = item.overrides ?? NO_OVERRIDES;
  const amount = draft.budget.trim();
  const budget: Money | null = !amount ? null : was.budget?.amount === amount ? was.budget : { amount, currency };
  if (draft.accessMode !== was.accessMode || budget !== was.budget) patch.overrides = { ...was, accessMode: draft.accessMode, budget };
  return patch;
}

/**
 * 改任务（BOT-TK-06、需求 §11.6 头部「标题（用户可改）」「优先级、截止日」）：标题、优先级、截止日、活动日，走 `workItems.update`。
 * 这里改过的日期，Runtime 记成「你定的」。
 */
export function TaskEditDialog({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const call = useBotCall();
  const channel = useChannel(item.channelId);
  const [draft, setDraft] = useState<TaskDraft>({
    title: item.title,
    priority: item.priority,
    dueOn: item.dueOn ?? '',
    eventOn: item.eventOn ?? '',
    accessMode: item.overrides?.accessMode ?? null,
    budget: item.overrides?.budget?.amount ?? '',
  });
  const currency = item.overrides?.budget?.currency ?? channel?.limits.dailyBudget?.currency ?? channel?.limits.monthlyBudget?.currency ?? 'USD';
  // 高过 bot「最高访问模式」的不列；已经选着的那个照样留着。
  const top = channel?.maxAccessMode ?? null;
  const modes = AGENT_MODES.filter((mode) => mode === draft.accessMode || !top || AGENT_MODES.indexOf(mode) <= AGENT_MODES.indexOf(top));
  const [busy, setBusy] = useState(false);
  const titleOk = draft.title.trim() !== '' && draft.title.trim().length <= BOT_LIMITS.title;
  const valid = titleOk && validDay(draft.dueOn) && validDay(draft.eventOn) && validAmount(draft.budget);
  const save = async () => {
    if (!valid || busy) return;
    const patch = taskPatch(item, draft, currency);
    if (!Object.keys(patch).length) return onClose();
    setBusy(true);
    const result = await call('workItems.update', { id: item.id, patch });
    setBusy(false);
    if (result) onClose();
  };
  const dayField = (key: 'dueOn' | 'eventOn', label: string) => (
    <TextField
      label={label}
      value={draft[key]}
      onChange={(value) => setDraft((d) => ({ ...d, [key]: value }))}
      placeholder="YYYY-MM-DD"
      description={C.detail.dayHint}
      isInvalid={!validDay(draft[key])}
      errorMessage={C.detail.dayInvalid}
    />
  );
  return (
    <DialogContainer onDismiss={onClose}>
      <Dialog size="S">
        {({ close }) => (
          <>
            <Heading slot="title">{C.detail.editTask}</Heading>
            <Content>
              <Form
                onSubmit={(event) => {
                  event.preventDefault();
                  void save();
                }}>
                <TextField
                  label={C.panel.taskTitle}
                  value={draft.title}
                  onChange={(title) => setDraft((d) => ({ ...d, title }))}
                  autoFocus
                  isRequired
                  maxLength={BOT_LIMITS.title}
                />
                <Picker label={C.detail.priority} selectedKey={draft.priority} onSelectionChange={(key) => setDraft((d) => ({ ...d, priority: key as WorkItemPriority }))}>
                  {PRIORITIES.map((p) => (
                    <PickerItem key={p} id={p}>
                      {C.detail.priorities[p]}
                    </PickerItem>
                  ))}
                </Picker>
                {dayField('dueOn', C.detail.dueLabel)}
                {dayField('eventOn', C.detail.eventLabel)}
                {item.owner === 'agent' ? (
                  <Picker
                    label={B.editor.defaultAccess}
                    selectedKey={draft.accessMode ?? 'bot'}
                    onSelectionChange={(key) => setDraft((d) => ({ ...d, accessMode: key === 'bot' ? null : (key as AgentMode) }))}>
                    {[
                      <PickerItem key="bot" id="bot">
                        {B.task.sameAsBot}
                      </PickerItem>,
                      ...modes.map((mode) => (
                        <PickerItem key={mode} id={mode}>
                          {ACCESS_MODE_LABEL[mode]}
                        </PickerItem>
                      )),
                    ]}
                  </Picker>
                ) : null}
                {item.owner === 'agent' ? (
                  <TextField
                    label={`${B.task.budget} (${currency})`}
                    value={draft.budget}
                    onChange={(budget) => setDraft((d) => ({ ...d, budget }))}
                    inputMode="decimal"
                    description={B.task.budgetHint}
                    isInvalid={!validAmount(draft.budget)}
                    errorMessage={B.task.budgetInvalid}
                  />
                ) : null}
              </Form>
            </Content>
            <ButtonGroup>
              <Button variant="secondary" onPress={close}>
                {C.common.cancel}
              </Button>
              <Button variant="accent" isDisabled={!valid} isPending={busy} onPress={() => void save()}>
                {C.dialog.save}
              </Button>
            </ButtonGroup>
          </>
        )}
      </Dialog>
    </DialogContainer>
  );
}
