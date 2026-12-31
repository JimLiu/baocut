import { useState } from 'react';
import { CHANNEL_COLORS, CHANNEL_ICONS, resolveBotAgent, type BotAgentChoice, type BotDefinitionField, type BotDefinitionSummary, type DriverId, type DriverInfo } from '@baocut/protocol';
import { ActionButton, Button, DialogTrigger, Picker, PickerItem, Popover, Text, ToggleButton, ToggleButtonGroup } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { effectiveDefaultModel, effectiveModel, effortRows, modelLabel, modelRows } from '../../model/agent-choice.ts';
import { AGENT_PICKER } from '../../copy.ts';
import type { BotForm } from '../../model/bot-editor.ts';
import { customizedFields, definitionValues, type AgentRole, type BotIcon } from '../../model/bots.ts';
import { shortenPath } from '../../model/format.ts';
import { folderLabel } from '../../model/project-folder.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useDirectory } from '../../state/directory-store.ts';
import { useLocale } from '../../state/locale.ts';
import { describeParts, issueText, useBotAgentEnv } from './bot-agents.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BOTS_COPY as B } from './bots-copy.ts';
import { BotGlyph, HUE } from './channel-glyph.tsx';

export const editorNote = style({ margin: 0, font: 'ui-sm', color: { default: 'gray-600', isWarning: 'orange-900' } });
const field = style({ display: 'flex', flexDirection: 'column', gap: 4, width: 'full' });
const full = style({ width: 'full' });
const pick = style({ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: 4 });
const pickHead = style({ margin: 0, marginTop: 8, font: 'ui', fontWeight: 'bold', color: 'gray-800' });
const grid = style({ display: 'grid', gridTemplateColumns: 'repeat(8, auto)', gap: 8, justifyContent: 'center' });
const colorGrid = style({ display: 'grid', gridTemplateColumns: 'repeat(5, auto)', gap: 12, justifyContent: 'center' });
/** 选中的一格保留色相，浅底加一圈描边（app.css `.bc-hue-pick`）。 */
const pickSelected = style({
  '--bc-hue-pick-fill': { type: 'backgroundColor', value: 'gray-100' },
  '--bc-hue-pick-ring': { type: 'borderColor', value: 'gray-800' },
});
const swatch = style({ display: 'block', size: 24, borderRadius: 'full', backgroundColor: '--bc-hue-ink' });
const restore = style({ display: 'flex', alignItems: 'center', gap: 4, font: 'ui-sm', color: 'gray-700' });
const preview = style({ display: 'flex', flexDirection: 'column', alignItems: 'start', gap: 12, maxWidth: 420, padding: 4, font: 'ui', color: 'gray-900' });
const previewText = style({ margin: 0, maxHeight: 240, overflowY: 'auto', whiteSpace: 'pre-wrap', font: 'ui-sm', color: 'gray-800' });
const role = style({ display: 'flex', flexDirection: 'column', gap: 8 });
const roleHead = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8, rowGap: 4 });
const roleName = style({ margin: 0, font: 'ui', fontWeight: 'bold', color: 'gray-900' });
const agentRow = style({ display: 'grid', gridTemplateColumns: { default: '1fr', isCustom: 'repeat(3, minmax(0, 1fr))' }, gap: 12, alignItems: 'start' });

/** 图标与颜色：按钮上就是现在的样子，按下弹出选择器。默认 bot 没改过时图标是固定的那个，选了才写。 */
export function BotIconField({ icon, color, onChange }: { icon: BotIcon; color: BotForm['color']; onChange: (patch: Partial<Pick<BotForm, 'icon' | 'color'>>) => void }) {
  return (
    <DialogTrigger>
      <ActionButton size="L" aria-label={B.editor.icon}>
        <BotGlyph icon={icon} color={color} />
      </ActionButton>
      <Popover aria-label={B.editor.icon}>
        <div className={pick}>
          <h3 className={pickHead}>{B.editor.iconHead}</h3>
          <ToggleButtonGroup
            aria-label={B.editor.iconHead}
            isQuiet
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[icon]}
            onSelectionChange={(keys) => {
              const next = CHANNEL_ICONS.find((name) => keys.has(name));
              if (next) onChange({ icon: next });
            }}
            UNSAFE_className={`${grid} ${pickSelected} bc-hue-pick`}>
            {CHANNEL_ICONS.map((name) => (
              <ToggleButton key={name} id={name} aria-label={C.dialog.iconNames[name]}>
                <BotGlyph icon={name} color={color} />
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <h3 className={pickHead}>{B.editor.colorHead}</h3>
          <ToggleButtonGroup
            aria-label={B.editor.colorHead}
            isQuiet
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={color ? [color] : []}
            onSelectionChange={(keys) => {
              const next = CHANNEL_COLORS.find((name) => keys.has(name));
              if (next) onChange({ color: next });
            }}
            UNSAFE_className={`${colorGrid} ${pickSelected} bc-hue-pick`}>
            {CHANNEL_COLORS.map((name) => (
              <ToggleButton key={name} id={name} aria-label={C.dialog.colorNames[name]}>
                <span className={`${swatch} ${HUE[name]}`} />
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </div>
      </Popover>
    </DialogTrigger>
  );
}

/** 内置 bot 改过的字段旁边写「已修改」，点「恢复内置」先给看会换成什么，再按一下才换（§6.3）。 */
export function BotRestore({
  def,
  fields,
  form,
  onRestore,
}: {
  def: BotDefinitionSummary | null;
  fields: readonly BotDefinitionField[];
  form: BotForm;
  onRestore: (patch: Partial<BotForm>) => void;
}) {
  const [open, setOpen] = useState(false);
  const locale = useLocale();
  const changed = def ? customizedFields(def, form).filter((name) => fields.includes(name)) : [];
  if (!def || !changed.length) return null;
  const label = new Intl.ListFormat(locale, { type: 'conjunction' }).format(changed.map((name) => B.editor.field[name]));
  const original = definitionValues(def);
  const text = changed.includes('purpose') ? def.purpose : changed.includes('name') ? def.name : null;
  return (
    <span className={restore}>
      <span>{B.editor.changed(label)}</span>
      <DialogTrigger isOpen={open} onOpenChange={setOpen}>
        <ActionButton isQuiet size="XS">
          {B.editor.restore}
        </ActionButton>
        <Popover aria-label={B.editor.restore}>
          <div className={preview}>
            <strong>{B.editor.restoreHead(label)}</strong>
            {text ? <p className={previewText}>{text}</p> : <BotGlyph icon={def.icon ?? 'Layers'} color={def.color} />}
            <Button
              size="S"
              variant="accent"
              onPress={() => {
                setOpen(false);
                onRestore(Object.fromEntries(changed.map((name) => [name, original[name]])));
              }}>
              {B.editor.restoreDo}
            </Button>
          </div>
        </Popover>
      </DialogTrigger>
    </span>
  );
}

const DEFAULT = 'default';
const AUTO = 'auto';

/** 不指定模型那一项：读得到 CLI 配置里的模型就写出是哪个。 */
export function defaultModelText(driver: DriverInfo | null): string {
  return driver?.configModel ? B.editor.agentDefault(modelLabel(driver, driver.configModel)) : AGENT_PICKER.defaultMark;
}

/** 能点名的模型。没拿到模型表时留着设置里的默认模型：换到「默认」之后还选得回来。 */
export function namedModels(driver: DriverInfo | null, selected: string | null): { id: string; label: string }[] {
  if (!driver) return selected === null ? [] : [{ id: selected, label: selected }];
  const rows = modelRows(driver, selected).flatMap(({ model: id, label }) => (id === null ? [] : [{ id, label }]));
  const saved = driver.defaultModel;
  if (!driver.models.length && saved !== null && !rows.some((row) => row.id === saved)) rows.push({ id: saved, label: saved });
  return rows;
}

/** 一份智能体设置：默认，或指定 Agent、模型与强度。现在用不了的也能选，旁边写清楚原因（§4.3）。 */
export function BotAgentField({
  which,
  value,
  current = null,
  onChange,
}: {
  which: AgentRole;
  value: BotAgentChoice;
  /** 协调者现在的 Agent：没指定过默认时「默认」会留在它这里（§4.2）。 */
  current?: DriverId | null;
  onChange: (choice: BotAgentChoice) => void;
}) {
  const env = useBotAgentEnv();
  const [title, hint] = which === 'coordinator' ? [B.editor.coordinator, B.editor.coordinatorHint] : [B.editor.tasks, B.editor.tasksHint];
  if (!env) return null;
  const now = resolveBotAgent(value, env, current);
  const fallback = resolveBotAgent({ kind: 'default' }, env, current);
  const byDefault = B.editor.agentDefault(describeParts(env, fallback.parts));
  const custom = value.kind === 'custom' ? value : null;
  const driver = env.drivers.find((d) => d.id === now.parts?.driverId) ?? null;
  const model = driver && now.parts ? effectiveModel(driver, now.parts.model) : undefined;
  const efforts = effortRows(model);
  const pickAgent = (key: string) => {
    if (key === DEFAULT) return onChange({ kind: 'default' });
    const next = env.drivers.find((d) => d.id === key);
    if (next) onChange({ kind: 'custom', driverId: next.id as DriverId, model: effectiveDefaultModel(next), effort: null });
  };
  return (
    <section className={role} aria-label={title}>
      <div className={roleHead}>
        <h3 className={roleName}>{title}</h3>
        <span className={editorNote({})}>{hint}</span>
      </div>
      <div className={agentRow({ isCustom: !!custom })}>
        <Picker label={B.editor.agent} styles={full} selectedKey={custom?.driverId ?? DEFAULT} onSelectionChange={(key) => pickAgent(String(key))}>
          {[
            <PickerItem key={DEFAULT} id={DEFAULT} textValue={byDefault}>
              {byDefault}
            </PickerItem>,
            ...env.drivers.map((d) => {
              const issue = d.state === 'ready' ? null : issueText(env, { kind: 'agent', driverId: d.id, state: d.state });
              return (
                <PickerItem key={d.id} id={d.id} textValue={d.name}>
                  <Text slot="label">{d.name}</Text>
                  {issue ? <Text slot="description">{issue}</Text> : null}
                </PickerItem>
              );
            }),
          ]}
        </Picker>
        {custom ? (
          <Picker
            label={B.editor.model}
            styles={full}
            selectedKey={custom.model ?? AUTO}
            onSelectionChange={(key) => onChange({ ...custom, model: key === AUTO ? null : String(key) })}>
            {[
              <PickerItem key={AUTO} id={AUTO} textValue={defaultModelText(driver)}>
                {defaultModelText(driver)}
              </PickerItem>,
              ...namedModels(driver, custom.model).map((row) => (
                <PickerItem key={row.id} id={row.id} textValue={row.label}>
                  {row.label}
                </PickerItem>
              )),
            ]}
          </Picker>
        ) : null}
        {custom && (efforts.length || custom.effort) ? (
          <Picker
            label={B.editor.effort}
            styles={full}
            selectedKey={custom.effort ?? AUTO}
            onSelectionChange={(key) => onChange({ ...custom, effort: key === AUTO ? null : String(key) })}>
            {[
              <PickerItem key={AUTO} id={AUTO} textValue={B.editor.effortDefault}>
                {B.editor.effortDefault}
              </PickerItem>,
              ...efforts.map((row) => (
                <PickerItem key={row.id} id={row.id} textValue={row.label}>
                  {row.label}
                </PickerItem>
              )),
            ]}
          </Picker>
        ) : null}
      </div>
      {custom ? null : <p className={editorNote({})}>{B.editor.agentFollows}</p>}
      {now.issue ? <p className={editorNote({ isWarning: true })}>{B.editor.agentIssue(issueText(env, now.issue))}</p> : null}
      {which === 'threads' && driver && !driver.capabilities.approvals ? <p className={editorNote({ isWarning: true })}>{B.agent.unattended}</p> : null}
    </section>
  );
}

const FOLDER = 'folder';
const PICK = 'pick';

/** 作品项目的位置（§9.2）：自动新建、现有项目，或选一个文件夹（保存时才登记）。只影响之后做的。 */
export function BotProjectField({ form, saved, owned, onChange }: { form: BotForm; saved: string | null; owned: boolean; onChange: (patch: Partial<BotForm>) => void }) {
  const runtime = useRuntime();
  const projects = useDirectory((s) => s.projects);
  const name = form.name.trim() || B.editor.newTitle;
  const now = projects.find((p) => p.id === form.projectId) ?? null;
  const before = projects.find((p) => p.id === saved) ?? null;
  const pickPlace = async (key: string) => {
    if (key === PICK) {
      const folder = await runtime.host.pickDirectory({ title: B.editor.projectPickTitle });
      if (folder) onChange({ folder, projectId: null });
    } else if (key !== FOLDER) onChange({ folder: null, projectId: key === AUTO ? null : key });
  };
  const place = form.folder
    ? B.editor.projectFolder(shortenPath(form.folder))
    : now
      ? B.editor.projectAt(now.name, shortenPath(now.path))
      : form.projectId
        ? B.editor.projectMissing
        : B.editor.projectFirst(name);
  const moved = before && (form.folder || form.projectId !== before.id) ? B.editor.projectKept(before.name, owned) : null;
  const rows = [
    { id: AUTO, name: B.editor.projectAuto(name), detail: null },
    ...(form.folder ? [{ id: FOLDER, name: folderLabel(form.folder), detail: shortenPath(form.folder) }] : []),
    ...projects.filter((p) => !p.archived || p.id === form.projectId).map((p) => ({ id: p.id, name: p.name, detail: shortenPath(p.path) })),
    // 浏览器选不了这台电脑上的文件夹：只能用已有的项目。
    ...(runtime.host.platform === 'web' ? [] : [{ id: PICK, name: B.editor.projectPick, detail: null }]),
  ];
  return (
    <div className={field}>
      <Picker
        label={B.editor.project}
        styles={full}
        items={rows}
        selectedKey={form.folder ? FOLDER : now ? now.id : form.projectId ? null : AUTO}
        onSelectionChange={(key) => void pickPlace(String(key))}>
        {(row) => (
          <PickerItem id={row.id} textValue={row.name}>
            <Text slot="label">{row.name}</Text>
            {row.detail ? <Text slot="description">{row.detail}</Text> : null}
          </PickerItem>
        )}
      </Picker>
      <p className={editorNote({ isWarning: !!form.projectId && !now })}>{place}</p>
      {moved ? <p className={editorNote({})}>{moved}</p> : null}
    </div>
  );
}
