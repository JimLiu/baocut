import type { DriverId, DriverInfo } from '@baocut/protocol';
import { ActionButton, Header, Heading, Menu, MenuItem, MenuSection, MenuTrigger, SubmenuTrigger, Text } from '@react-spectrum/s2';
import AIMark from '@react-spectrum/s2/icons/AIMark';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import Checkmark from '@react-spectrum/s2/icons/Checkmark';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import Download from '@react-spectrum/s2/icons/Download';
import Settings from '@react-spectrum/s2/icons/Settings';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { S } from './shell-copy.ts';
import { AGENT_PICKER } from '../copy.ts';
import { AgentProviderIcon } from './agent-provider-icon.tsx';
import {
  compactHarnessLabel,
  currentEffort,
  draftSelection,
  effectiveModel,
  effortLabel,
  effortRows,
  harnessLabel,
  modelChange,
  modelRows,
  providerRows,
  type AgentChange,
} from '../model/agent-choice.ts';
import { useShell } from '../state/shell-store.ts';

/** 弹层宽 320（原型 agent-picker.jsx `ProviderModelPicker`）。 */
const menu = style({ width: 320, maxWidth: '[calc(100vw - 32px)]' });
const label = style({ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 });
const labelText = style({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  maxWidth: { default: '[220px]', isCompact: '[120px]' },
});
/** 第一级当前那一行的勾：图标槽给了 Agent 图标，勾放在名字右边、子菜单箭头前面（原型 ui-spectrum.jsx 同样的放法）。 */
const rowCheck = style({ display: 'flex', alignItems: 'center', color: 'accent' });

export interface AgentPickerProps {
  drivers: readonly DriverInfo[] | null;
  /** 当前用的 Agent（会话上的，或新会话草稿上的选择，再不然默认的那个）。 */
  driverId: DriverId | null;
  /** null = Agent 默认模型。 */
  model: string | null;
  /** null = 模型自己的默认强度。 */
  effort: string | null;
  /** 会话有过任务后 Agent 固定成这一个；其他 Agent 标出原因、不能选。 */
  lockedTo: DriverId | null;
  /** 导入的会话：原因写「导入的会话固定用 <Agent>」。 */
  lockImported?: boolean;
  /** 窄的时候 Agent 只剩图标，模型只留级别名（`compactHarnessLabel`）。 */
  compact?: boolean;
  /** 只有 bot 的会话给（docs/design/bots §4.6），普通会话不传。 */
  bot?: AgentPickerBot;
  onChange(change: AgentChange): void;
}

/** bot 的选择器多出来的几样：顶上一句话说明换的是谁，一行「跟随…」，底部通往另一份设置的一行；按钮上带着推理强度。 */
export interface AgentPickerBot {
  note: string;
  /** 现在这份用不了的原因：按钮换成告警图标；菜单顶上的 `note` 由调用方一并写明。 */
  warning: string | null;
  /** `on` 时各家与模型都不打勾；`tag` 给了就用它包住按钮上的字（「默认（…）」）。 */
  follow: { on: boolean; driver: DriverInfo | null; label: string; sub: string; tag?: (text: string) => string; onPick(): void };
  more?: { label: string; sub: string; warning: boolean; onPick(): void };
  /** 输入框在页面上方时向下弹。 */
  direction?: 'top' | 'bottom';
}

/**
 * 编码 Agent · 模型 · 推理强度（原型 agent-picker.jsx、model-agent.js `providerRows` / `modelRows`）。
 * 第一级每个 Agent 一行：能用的展开第二级选模型与推理强度；用不了的写原因，点了去设置 › Agent。
 */
export function AgentPicker({ drivers, driverId, model, effort, lockedTo, lockImported, compact, bot, onChange }: AgentPickerProps) {
  const go = useShell((s) => s.go);
  const list = drivers ?? [];
  const current = list.find((d) => d.id === driverId) ?? null;
  const rows = providerRows(list, driverId, model, lockedTo, lockImported);
  const goSettings = () => go({ tab: 'settings', section: 'agent' });
  const following = !!bot?.follow.on;
  const say = (base: string) => {
    if (!bot || !current) return base;
    const active = effectiveModel(current, model);
    const id = currentEffort(active, effort);
    const full = id ? `${base} · ${effortLabel(id, active?.efforts.find((e) => e.id === id)?.label)}` : base;
    return following && bot.follow.tag ? bot.follow.tag(full) : full;
  };
  const whole = say(harnessLabel(current, model));
  // 用不了的，窄时写 Agent 的名字：这时要紧的是哪家出了问题
  const text = compact ? (bot?.warning && current ? current.name : say(compactHarnessLabel(current, model))) : whole;

  return (
    <MenuTrigger align="end" direction={bot?.direction ?? 'top'}>
      <ActionButton isQuiet size="S" aria-label={[S.agentPicker.current(whole), bot?.warning].filter(Boolean).join(' · ')}>
        {bot?.warning ? <AlertTriangle /> : current ? <AgentProviderIcon driver={current} /> : null}
        <Text>
          <span className={label}>
            <span className={labelText({ isCompact: !!compact })}>{text}</span>
            <ChevronDown />
          </span>
        </Text>
      </ActionButton>
      <Menu
        aria-label={S.agentPicker.label}
        size="M"
        styles={menu}
        disabledKeys={rows.filter((r) => r.locked).map((r) => `driver:${r.id}`)}
        onAction={(key) => {
          if (key === 'settings' || String(key).startsWith('setup:')) goSettings();
          else if (key === 'follow') bot?.follow.onPick();
          else if (key === 'more') bot?.more?.onPick();
        }}>
        {bot ? (
          <MenuSection aria-label={bot.note}>
            <Header>
              <Text slot="description">{bot.note}</Text>
            </Header>
            <MenuItem id="follow" textValue={bot.follow.label}>
              {bot.follow.driver ? <AgentProviderIcon driver={bot.follow.driver} /> : <Settings />}
              <Text slot="label">{bot.follow.label}</Text>
              {following ? (
                <Text slot="value">
                  <span className={rowCheck}>
                    <Checkmark />
                  </span>
                </Text>
              ) : null}
              <Text slot="description">{bot.follow.sub}</Text>
            </MenuItem>
          </MenuSection>
        ) : null}
        <MenuSection>
          <Header>
            <Heading>{AGENT_PICKER.group}</Heading>
          </Header>
          {rows.map((row) => {
            const driver = list.find((d) => d.id === row.id)!;
            // 原型：每行前面是 Agent 的图标，当前的那个名字右边打勾；用不了的行尾按原因画「下载 / 警示 / 设置」（能用的行尾是 S2 自带的子菜单箭头）。
            const item = (id: string) => (
              <MenuItem key={id} id={id} textValue={row.name}>
                <AgentProviderIcon driver={driver} />
                <Text slot="label">{row.name}</Text>
                {row.selected && row.ready && !row.locked && !following ? (
                  <Text slot="value">
                    <span className={rowCheck}>
                      <Checkmark />
                    </span>
                  </Text>
                ) : null}
                <Text slot="description">{row.sub}</Text>
                {row.ready ? null : row.state === 'missing' ? (
                  <Download slot="descriptor" />
                ) : row.state === 'attention' ? (
                  <AlertTriangle slot="descriptor" />
                ) : (
                  <Settings slot="descriptor" />
                )}
              </MenuItem>
            );
            if (row.locked) return item(`driver:${row.id}`);
            if (!row.ready) return item(`setup:${row.id}`);
            // 当前这个 Agent 用会话上的选择；别的 Agent 显示换过去会用的（它在偏好里的默认）。
            const own = row.selected ? { model, effort } : draftSelection(driver, undefined);
            return (
              <SubmenuTrigger key={row.id}>
                {item(`driver:${row.id}`)}
                <ModelMenu driver={driver} selected={row.selected && !following} model={own.model} effort={own.effort} onChange={onChange} />
              </SubmenuTrigger>
            );
          })}
        </MenuSection>
        <MenuSection>
          {bot?.more ? (
            <MenuItem key="more" id="more" textValue={bot.more.label}>
              {bot.more.warning ? <AlertTriangle /> : <AIMark />}
              <Text slot="label">{bot.more.label}</Text>
              <Text slot="description">{bot.more.sub}</Text>
            </MenuItem>
          ) : null}
          <MenuItem id="settings" textValue={AGENT_PICKER.settings}>
            <Settings />
            <Text slot="label">{AGENT_PICKER.settings}</Text>
            <Text slot="description">{AGENT_PICKER.settingsSub}</Text>
          </MenuItem>
        </MenuSection>
      </Menu>
    </MenuTrigger>
  );
}

/** 第二级：「模型」打头是「Agent 默认模型」，再是它的模型表；下面是这个模型的推理强度（没有就不出）。 */
function ModelMenu({
  driver,
  selected,
  model,
  effort,
  onChange,
}: {
  driver: DriverInfo;
  selected: boolean;
  model: string | null;
  effort: string | null;
  onChange(change: AgentChange): void;
}) {
  const active = effectiveModel(driver, model);
  const efforts = effortRows(active);
  const currentId = currentEffort(active, effort);
  const currentLabel = currentId ? effortLabel(currentId, active?.efforts.find((e) => e.id === currentId)?.label) : null;
  return (
    <Menu
      aria-label={S.agentPicker.models(driver.name)}
      size="M"
      styles={menu}
      onAction={(key) => {
        const id = String(key);
        if (id.startsWith('model:')) onChange(modelChange(driver, id.slice('model:'.length) || null, effort));
        else if (id.startsWith('effort:')) onChange({ driverId: driver.id, model, effort: id.slice('effort:'.length) });
      }}>
      <MenuSection
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={selected ? [`model:${model ?? ''}`] : []}>
        <Header>
          <Heading>{AGENT_PICKER.models}</Heading>
        </Header>
        {modelRows(driver, model).map((row) => (
          <MenuItem key={row.model ?? ''} id={`model:${row.model ?? ''}`} textValue={row.label}>
            <Text slot="label">{row.label}</Text>
            {row.sub ? <Text slot="description">{row.sub}</Text> : null}
          </MenuItem>
        ))}
      </MenuSection>
      {efforts.length ? (
        <MenuSection
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={selected && currentId ? [`effort:${currentId}`] : []}>
          <Header>
            <Heading>{AGENT_PICKER.effort(currentLabel ?? AGENT_PICKER.defaultMark)}</Heading>
          </Header>
          {efforts.map((row) => (
            <MenuItem key={row.id} id={`effort:${row.id}`} textValue={row.label}>
              <Text slot="label">{row.label}</Text>
              {row.sub ? <Text slot="description">{row.sub}</Text> : null}
            </MenuItem>
          ))}
        </MenuSection>
      ) : null}
    </Menu>
  );
}
