import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ACCESS_MODES,
  AGENT_MODES,
  BOT_LIMITS,
  type AgentMode,
  type BotDefinitionSummary,
  type BotSetup,
  type Channel,
  type Id,
} from '@baocut/protocol';
import {
  Button,
  ButtonGroup,
  Content,
  Dialog,
  DialogContainer,
  Disclosure,
  DisclosurePanel,
  DisclosureTitle,
  Form,
  Heading,
  NumberField,
  Picker,
  PickerItem,
  Switch,
  TextArea,
  TextField,
  ToastQueue,
} from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { ACCESS_MODE_LABEL } from '../../copy.ts';
import { skillDisplayName } from '../../model/agent-skills.ts';
import { channelLook, nameProblem } from '../../model/bot.ts';
import { changedPatch, changedSetup, channelForm, createSetup, definitionForm, formChanged, newForm, startFrom, type BotForm } from '../../model/bot-editor.ts';
import { AGENT_ROLES, type BotIcon } from '../../model/bots.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useBotLayout, type BotDialog, type BotEditorSection } from '../../state/bot-layout-store.ts';
import { useChannels } from '../../state/channels-store.ts';
import { botRoute, useShell } from '../../state/shell-store.ts';
import { useSkills } from '../../state/skills-store.ts';
import { errorText, useBotCall } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BotAgentField, BotIconField, BotProjectField, BotRestore, editorNote } from './bot-editor-fields.tsx';
import { BotLanguageField } from './bot-language.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import { useBotReadiness } from './bot-readiness.ts';

const sections = style({ display: 'flex', flexDirection: 'column', gap: 4 });
const sectionBox = style({ scrollMarginTop: 8 });
const fields = style({ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 4, paddingBottom: 16 });
const full = style({ width: 'full' });
const nameRow = style({ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: 8, alignItems: 'start' });
/** 图标按钮和右边输入框的框对齐：框上面有一行标签。 */
const iconCell = style({ marginTop: 24 });
const twoUp = style({ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, alignItems: 'start' });
const budgets = style({ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) 96px', gap: 12, alignItems: 'start' });
const fieldBox = style({ display: 'flex', flexDirection: 'column', alignItems: 'start', gap: 4 });
const ownVideosRow = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 });
const body = style({ margin: 0, font: 'body-sm', color: 'gray-800' });

const SECTIONS: readonly BotEditorSection[] = ['basic', 'agents', 'output', 'access'];

type EditorDialog = Extract<BotDialog, { kind: 'new' | 'enable' | 'settings' }>;

/** 这个对话框改的是什么：新建、没用过的内置 bot（启用或改设置），或已有的 bot。 */
interface Subject {
  channel: Channel | null;
  definition: BotDefinitionSummary | null;
  base: BotForm;
}

function subjectOf(dialog: EditorDialog, channel: Channel | null, definitions: readonly BotDefinitionSummary[]): Subject | null {
  if (dialog.kind === 'new') return { channel: null, definition: null, base: newForm({ ...dialog.proposal?.seed, ...(dialog.agents ? { agents: dialog.agents } : {}) }) };
  const id = 'definitionId' in dialog ? dialog.definitionId : (channel?.definition?.id ?? null);
  const definition = definitions.find((d) => d.id === id) ?? null;
  if (channel) return { channel, definition, base: channelForm(channel) };
  if (!definition) return null;
  const agents = dialog.kind === 'enable' ? dialog.agents : undefined;
  return { channel: null, definition, base: { ...definitionForm(definition), ...(agents ? { agents } : {}) } };
}

/**
 * 新建、「先改再启用」与设置用同一张表单（docs/design/bots §11.4，原型 page-bot-editor.jsx）：四节，刚打开时展开「基本」「智能体」和点进来要看的那一节。
 * 有没保存的修改时关掉先问一句。内置 bot 没用过就改设置时，存下来才建出它。
 */
export function BotEditorDialog({ dialog, onClose }: { dialog: EditorDialog; onClose: () => void }) {
  const definitions = useChannels((s) => s.definitions);
  const channel = useChannels((s) => ('channelId' in dialog ? s.channels.find((x) => x.channel.id === dialog.channelId)?.channel : null)) ?? null;
  const [subject] = useState(() => subjectOf(dialog, channel, definitions));
  if (!subject) return null;
  return <Editor dialog={dialog} subject={{ ...subject, channel: subject.channel && (channel ?? subject.channel) }} definitions={definitions} onClose={onClose} />;
}

function Editor({ dialog, subject, definitions, onClose }: { dialog: EditorDialog; subject: Subject; definitions: readonly BotDefinitionSummary[]; onClose: () => void }) {
  const { channel, definition, base } = subject;
  const creating = dialog.kind === 'new';
  const enabling = dialog.kind === 'enable';
  const proposal = dialog.kind === 'settings' ? undefined : dialog.proposal;
  const section = dialog.kind === 'settings' ? dialog.section : undefined;
  const [form, setForm] = useState(base);
  const [open, setOpen] = useState<ReadonlySet<BotEditorSection>>(() => new Set<BotEditorSection>(['basic', 'agents', ...(section ? [section] : [])]));
  const [asking, setAsking] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const target = useRef<HTMLDivElement>(null);
  const runtime = useRuntime();
  const call = useBotCall();
  const skills = useSkills((s) => s.skills);
  const set = (patch: Partial<BotForm>) => setForm((old) => ({ ...old, ...patch }));

  useEffect(() => {
    if (!section || section === 'basic') return;
    // 展开的动画走完，那一节的位置才定下来
    const timer = setTimeout(() => target.current?.scrollIntoView({ block: 'start' }), 160);
    return () => clearTimeout(timer);
  }, [section]);

  const dirty = formChanged(form, base);
  const nameIssue = nameProblem(form.name, BOT_LIMITS.channelName);
  const nameError = nameIssue === 'required' ? B.dialog.nameRequired : nameIssue === 'tooLong' ? B.editor.tooLong(BOT_LIMITS.channelName, form.name.trim().length) : null;
  const purposeLength = form.purpose.length;
  const tooLong = purposeLength > BOT_LIMITS.channelPurpose;
  // 默认 bot 的图标是固定的一个、不着色，没动过就保持没写
  const look = channel ? channelLook({ ...channel, icon: form.icon, color: form.color }) : { icon: form.icon ?? (definition?.isDefault ? 'Layers' : 'Chat'), color: form.color };
  const source = creating ? (definitions.find((d) => d.id === form.from) ?? null) : definition;
  const skillNames = (source?.skills ?? []).map((name) => {
    const found = skills.find((s) => s.name === name);
    return found ? skillDisplayName(found) : name;
  });

  const dismiss = () => (dirty ? setAsking(true) : onClose());

  /** 选了文件夹时先登记成项目；登记不了（文件夹不在了、没有权限）就停在对话框里。 */
  const withProject = async (): Promise<BotForm | null> => {
    if (!form.folder) return form;
    try {
      return { ...form, projectId: (await runtime.openProject(form.folder)).id, folder: null };
    } catch (error) {
      ToastQueue.negative(C.common.failed(errorText(error)), { timeout: 5000 });
      return null;
    }
  };
  const store = async (next: BotForm): Promise<Id | null> => {
    if (proposal) {
      // 卡上没给、对话框里看得到的都写明，免得和卡上的草稿混在一起
      const edits: BotSetup = creating ? { ...createSetup(next), purpose: next.purpose.trim(), agents: next.agents } : { ...changedSetup(next, base), agents: next.agents };
      return (await call('bot.proposals.respond', { conversationId: proposal.conversationId, itemId: proposal.itemId, accept: true, edits }))?.resultId ?? null;
    }
    if (creating) return (await call('channels.create', { ...createSetup(next), ...(next.from ? { fromDefinition: next.from } : {}) }))?.channel.id ?? null;
    if (!channel) return (await call('channels.startDefinition', { definitionId: definition!.id, overrides: changedSetup(next, base) }))?.channel.id ?? null;
    const patch = changedPatch(next, base);
    return !Object.keys(patch).length || (await call('channels.update', { id: channel.id, patch })) ? channel.id : null;
  };
  const save = async () => {
    setTouched(true);
    if (nameError || tooLong || busy) return;
    setBusy(true);
    const next = await withProject();
    const id = next && (await store(next));
    setBusy(false);
    if (!id) return;
    onClose();
    if (creating || enabling) useShell.getState().go(botRoute(id));
    const name = form.name.trim();
    ToastQueue.positive(creating ? B.toast.created(name) : enabling ? B.toast.enabled(name) : B.toast.saved, { timeout: 3000 });
  };

  const BODY: Record<BotEditorSection, () => ReactNode> = {
    basic: () => (
      <>
        {creating && !proposal ? (
          <Picker
            label={B.editor.start}
            description={B.editor.startHint}
            styles={full}
            selectedKey={form.from ?? 'blank'}
            onSelectionChange={(key) => setForm((old) => startFrom(old, definitions.find((d) => d.id === key) ?? null))}>
            {[
              <PickerItem key="blank" id="blank">
                {B.editor.startBlank}
              </PickerItem>,
              ...definitions
                .filter((d) => !d.isDefault)
                .map((d) => (
                  <PickerItem key={d.id} id={d.id}>
                    {d.name}
                  </PickerItem>
                )),
            ]}
          </Picker>
        ) : null}
        <div className={nameRow}>
          <div className={iconCell}>
            <BotIconField icon={look.icon as BotIcon} color={look.color} onChange={set} />
          </div>
          <TextField
            label={B.dialog.name}
            styles={full}
            isRequired
            autoFocus={creating}
            value={form.name}
            maxLength={BOT_LIMITS.channelName}
            onChange={(name) => set({ name })}
            isInvalid={!!nameError && (touched || !creating)}
            errorMessage={nameError ?? undefined}
          />
        </div>
        {creating ? null : <BotRestore def={definition} fields={['name', 'icon', 'color']} form={form} onRestore={set} />}
        <TextArea
          label={B.editor.purpose}
          placeholder={B.editor.purposePlaceholder}
          styles={full}
          value={form.purpose}
          onChange={(purpose) => set({ purpose })}
          isInvalid={tooLong}
          errorMessage={B.editor.tooLong(BOT_LIMITS.channelPurpose, purposeLength)}
          description={B.editor.purposeHint(purposeLength, BOT_LIMITS.channelPurpose)}
        />
        {creating ? null : <BotRestore def={definition} fields={['purpose']} form={form} onRestore={set} />}
        {skillNames.length ? <p className={editorNote({})}>{B.editor.skills(skillNames.join(B.editor.skillSeparator))}</p> : null}
      </>
    ),
    agents: () =>
      AGENT_ROLES.map((role) => (
        <BotAgentField
          key={role}
          which={role}
          value={form.agents[role]}
          current={role === 'coordinator' ? (channel?.driverId ?? null) : null}
          onChange={(choice) => setForm((old) => ({ ...old, agents: { ...old.agents, [role]: choice } }))}
        />
      )),
    output: () => (
      <>
        <div className={fieldBox}>
          <BotLanguageField label={B.editor.language} value={form.outputLanguage} onChange={(outputLanguage) => set({ outputLanguage })} />
          <p className={editorNote({})}>{B.editor.languageHint}</p>
        </div>
        <BotProjectField form={form} saved={channel?.projectId ?? null} owned={channel?.projectOwned ?? false} onChange={set} />
        {channel ? <OwnVideos channelId={channel.id} /> : null}
      </>
    ),
    access: () => <AccessSection form={form} set={set} channel={channel} />,
  };

  return (
    <>
      <DialogContainer onDismiss={dismiss}>
        <Dialog size="L">
          {({ close }) => (
            <>
              <Heading slot="title">{creating ? B.editor.newTitle : enabling ? B.editor.enableTitle(base.name) : B.editor.settingsTitle(base.name)}</Heading>
              <Content>
                <div className={sections}>
                  {SECTIONS.map((key) => (
                    <div key={key} ref={key === section ? target : undefined} className={sectionBox}>
                      <Disclosure
                        isQuiet
                        isExpanded={open.has(key)}
                        onExpandedChange={(on) =>
                          setOpen((old) => {
                            const next = new Set(old);
                            if (on) next.add(key);
                            else next.delete(key);
                            return next;
                          })
                        }>
                        <DisclosureTitle>{B.editor.section[key]}</DisclosureTitle>
                        <DisclosurePanel>
                          <Form
                            onSubmit={(event) => {
                              event.preventDefault();
                              void save();
                            }}>
                            <div className={fields}>{BODY[key]()}</div>
                          </Form>
                        </DisclosurePanel>
                      </Disclosure>
                    </div>
                  ))}
                </div>
              </Content>
              <ButtonGroup>
                <Button variant="secondary" onPress={close}>
                  {B.action.cancel}
                </Button>
                <Button variant="accent" isDisabled={!creating && !enabling && !dirty} isPending={busy} onPress={() => void save()}>
                  {creating ? B.editor.create : enabling ? B.action.enable : B.action.save}
                </Button>
              </ButtonGroup>
            </>
          )}
        </Dialog>
      </DialogContainer>
      <DialogContainer onDismiss={() => setAsking(false)}>
        {asking ? (
          <Dialog size="S" role="alertdialog">
            {({ close }) => (
              <>
                <Heading slot="title">{B.editor.leaveTitle}</Heading>
                <Content>
                  <p className={body}>{creating ? B.editor.leaveNew : enabling ? B.editor.leaveEnable : B.editor.leaveSettings}</p>
                </Content>
                <ButtonGroup>
                  <Button variant="secondary" onPress={close}>
                    {B.editor.keepEditing}
                  </Button>
                  <Button variant="negative" onPress={onClose}>
                    {B.editor.discard}
                  </Button>
                </ButtonGroup>
              </>
            )}
          </Dialog>
        ) : null}
      </DialogContainer>
    </>
  );
}

/** 作品项目出现之前建的视频还在 bot 自己的文件夹里：给一个搬过去的按钮（§9.4）。 */
function OwnVideos({ channelId }: { channelId: Id }) {
  const { readiness, refresh } = useBotReadiness({ channelId });
  const call = useBotCall();
  const [busy, setBusy] = useState(false);
  const videos = readiness?.ownVideos ?? 0;
  if (!videos) return null;
  const move = async () => {
    setBusy(true);
    const result = await call('channels.moveVideos', { id: channelId });
    setBusy(false);
    if (result) ToastQueue.positive(B.toast.moved(result.moved), { timeout: 5000 });
    refresh();
  };
  return (
    <div className={ownVideosRow}>
      <span className={body}>{B.editor.ownVideos(videos)}</span>
      <Button variant="secondary" size="S" isPending={busy} onPress={() => void move()}>
        {B.editor.moveVideos}
      </Button>
    </div>
  );
}

function AccessSection({ form, set, channel }: { form: BotForm; set: (patch: Partial<BotForm>) => void; channel: Channel | null }) {
  const runtime = useRuntime();
  const call = useBotCall();
  const [exporting, setExporting] = useState(false);
  // 导出（BOT-CH-13）：选一个文件夹，Runtime 在里面建一个子文件夹写对话、任务（含状态转换记录）与记忆。
  const exportBot = async () => {
    const dir = await runtime.host.pickDirectory({ title: B.editor.exportPick });
    if (!dir || !channel) return;
    setExporting(true);
    const result = await call('channels.export', { id: channel.id, dir });
    setExporting(false);
    if (result)
      ToastQueue.positive(B.editor.exported(result.path), {
        timeout: 8000,
        actionLabel: B.editor.exportReveal,
        shouldCloseOnAction: true,
        onAction: () => void runtime.host.revealPath(result.path).catch(() => {}),
      });
  };
  return (
    <>
      <div className={twoUp}>
        <Picker
          label={B.editor.defaultAccess}
          styles={full}
          selectedKey={form.defaultAccessMode ?? 'default'}
          onSelectionChange={(key) => set({ defaultAccessMode: key === 'default' ? null : (key as AgentMode) })}>
          {[
            <PickerItem key="default" id="default">
              {B.editor.followSettings}
            </PickerItem>,
            ...AGENT_MODES.map((mode) => (
              <PickerItem key={mode} id={mode}>
                {ACCESS_MODE_LABEL[mode]}
              </PickerItem>
            )),
          ]}
        </Picker>
        <Picker
          label={B.editor.maxAccess}
          styles={full}
          selectedKey={form.maxAccessMode ?? 'none'}
          onSelectionChange={(key) => set({ maxAccessMode: key === 'none' ? null : (key as AgentMode) })}>
          {[
            <PickerItem key="none" id="none">
              {B.editor.noLimit}
            </PickerItem>,
            ...ACCESS_MODES.map((mode) => (
              <PickerItem key={mode} id={mode}>
                {ACCESS_MODE_LABEL[mode]}
              </PickerItem>
            )),
          ]}
        </Picker>
      </div>
      <div className={twoUp}>
        <NumberField
          label={B.editor.concurrent}
          styles={full}
          minValue={1}
          maxValue={BOT_LIMITS.maxConcurrentThreads}
          step={1}
          value={form.concurrentThreads}
          onChange={(value) => Number.isFinite(value) && set({ concurrentThreads: value })}
        />
        {channel ? (
          <NumberField
            label={B.editor.stall}
            styles={full}
            description={B.editor.stallHint}
            minValue={1}
            maxValue={24 * 60}
            step={1}
            value={form.stallMinutes ?? Number.NaN}
            onChange={(value) => set({ stallMinutes: Number.isFinite(value) ? value : null })}
          />
        ) : null}
      </div>
      <div className={budgets}>
        <TextField
          label={B.editor.dailyBudget}
          styles={full}
          description={B.editor.budgetHint}
          inputMode="decimal"
          value={form.dailyBudget}
          onChange={(dailyBudget) => set({ dailyBudget })}
        />
        <TextField label={B.editor.monthlyBudget} styles={full} inputMode="decimal" value={form.monthlyBudget} onChange={(monthlyBudget) => set({ monthlyBudget })} />
        <TextField label={B.editor.currency} styles={full} value={form.currency} maxLength={3} onChange={(currency) => set({ currency })} />
      </div>
      {channel ? (
        <>
          <div className={fieldBox}>
            <Switch isSelected={form.muted} onChange={(muted) => set({ muted })}>
              {B.editor.muted}
            </Switch>
            <p className={editorNote({})}>{B.editor.mutedHint}</p>
          </div>
          <div className={fieldBox}>
            <Switch isSelected={form.private} onChange={(on) => set({ private: on })}>
              {B.editor.private}
            </Switch>
            <p className={editorNote({})}>{B.editor.privateHint}</p>
          </div>
          {/* 导出往本机任选的文件夹写：浏览器选不了文件夹，Web 服务也不开放。 */}
          {runtime.host.platform === 'web' ? null : (
            <Button variant="secondary" fillStyle="outline" size="S" isPending={exporting} onPress={() => void exportBot()} UNSAFE_style={{ alignSelf: 'start' }}>
              {B.editor.export}
            </Button>
          )}
        </>
      ) : null}
    </>
  );
}

/** 打开设置并停在某一节：协调者用不了、任务停在用不了的智能体上时。 */
export function openBotSettings(channelId: Id, section?: BotEditorSection): void {
  useBotLayout.getState().setDialog({ kind: 'settings', channelId, ...(section ? { section } : {}) });
}
