import type { BotReadiness, BotReadinessKind } from '@baocut/protocol';
import { Button } from '@react-spectrum/s2';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import InfoCircle from '@react-spectrum/s2/icons/InfoCircle';
import { iconStyle, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { useRuntime } from '../../runtime/context.tsx';
import type { ModelCategory } from '../../model/settings-nav.ts';
import { useShell } from '../../state/shell-store.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

type BotReadinessItem = BotReadiness['items'][number];

/** 缺的模型在哪一类里下载或换。 */
const MODELS: Partial<Record<BotReadinessKind, ModelCategory>> = { transcription: 'asr', speech: 'tts', 'image-generation': 'image' };

/** 每一项去哪里弄好（docs/design/bots §10.3）：都走已有的设置，不在这里另做一套。 */
export function useFixNeed(): (item: Pick<BotReadinessItem, 'kind' | 'action'>) => void {
  const go = useShell((s) => s.go);
  const { host } = useRuntime();
  return ({ kind, action }) => {
    switch (action) {
      case 'open-agent-settings':
        return go({ tab: 'settings', section: 'agent' });
      case 'install-component':
        return go({ tab: 'settings', section: 'downloader' });
      case 'download-model':
        return go({ tab: 'models', category: MODELS[kind] ?? 'asr' });
      case 'open-save-directory':
        return go({ tab: 'settings', section: 'general' });
      case 'open-screen-permission':
        return void host.recording?.openSystemSettings('screen').catch(() => {});
      case null:
        return;
    }
  };
}

const list = style({ display: 'flex', flexDirection: 'column', gap: 8, margin: 0, padding: 0, listStyleType: 'none' });
const row = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
  paddingX: 12,
  paddingY: 8,
  borderRadius: 'lg',
  backgroundColor: 'gray-50',
  font: 'ui-sm',
  color: 'gray-900',
});
const words = style({ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, flexShrink: 1, flexBasis: 200, minWidth: 0 });
const name = style({ fontWeight: 'bold' });
const detail = style({ font: 'ui-xs', color: 'gray-700' });
const missingIcon = iconStyle({ size: 'S', color: 'notice' });
const paidIcon = iconStyle({ size: 'S', color: 'gray' });

/** 没准备好的几项：标题、说明与一个能点的按钮；要付费的只说明，不用先处理。 */
export function BotNeeds({ items }: { items: readonly BotReadinessItem[] }) {
  const fix = useFixNeed();
  const { host } = useRuntime();
  return (
    <ul className={list}>
      {items.map((item) => (
        <li key={item.kind} className={row}>
          {item.state === 'paid' ? <InfoCircle styles={paidIcon} /> : <AlertTriangle styles={missingIcon} />}
          <span className={words}>
            <span className={name}>{B.need.title[item.kind]}</span>
            <span className={detail}>{item.detail}</span>
          </span>
          {item.action && item.state === 'missing' && (item.action !== 'open-screen-permission' || host.recording) ? (
            <Button size="S" variant="secondary" onPress={() => fix(item)}>
              {B.need.fix[item.action]}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
