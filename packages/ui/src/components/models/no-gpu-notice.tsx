import { useState } from 'react';
import { MODEL_BACKEND_NO_METAL_DEVICE } from '@baocut/protocol';
import { ActionButton, Button, Content, Heading, InlineAlert, Text, ToastQueue } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { M } from '../../model/models-local-copy.ts';
import { noGpuNotice } from '../../model/models-local.ts';
import type { ModelCategory } from '../../model/settings-nav.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useModels } from '../../state/models-store.ts';
import { useShell } from '../../state/shell-store.ts';
import { CAP_PROVIDERS_COPY } from './providers-copy.ts';

const alert = style({ marginBottom: 16 });
const para = style({ display: 'block', margin: 0 });
const paraNext = style({ display: 'block', marginTop: 8, marginBottom: 0 });
const actions = style({ display: 'flex', justifyContent: 'end', flexWrap: 'wrap', gap: 8, marginTop: 12 });

/** 有 API 提供方能替上的类（设计稿 settings-local.jsx `NoGpuNotice`）：多一个去 API 提供方页的入口。 */
const CLOUD_CATEGORIES: readonly ModelCategory[] = ['asr', 'image'];

/**
 * 拿不到这台 Mac 的 GPU 时本机模型页顶部的说明（设计稿 settings-local.jsx `NoGpuNotice`，GitHub issue 148）：这一类有 Model Worker
 * 握手报 `no-metal-device` 的模型包才画。说为什么、怎么办；「重新检测」起一个只握手的 Model Worker（`models.probeWorker`），GPU 回来了
 * 模型包就恢复。浏览器里置灰（`models.probeWorker` 不在 Web 白名单里），去 API 提供方页照常。
 */
export function NoGpuNotice({ category }: { category: ModelCategory }) {
  const runtime = useRuntime();
  const web = runtime.host.platform === 'web';
  const bundles = useModels((s) => s.bundles);
  const go = useShell((s) => s.go);
  const [busy, setBusy] = useState(false);
  const notice = noGpuNotice(bundles, category);
  if (!notice) return null;

  const recheck = async () => {
    setBusy(true);
    try {
      const backends = await runtime.probeModelWorker();
      if (!backends) ToastQueue.negative(M.gpuRecheckFailed, { timeout: 5000 });
      else if (backends.some((b) => !b.available && b.reason === MODEL_BACKEND_NO_METAL_DEVICE)) ToastQueue.neutral(M.gpuStill, { timeout: 4000 });
      else ToastQueue.positive(M.gpuBack, { timeout: 3000 });
    } catch (err) {
      ToastQueue.negative((err as Error).message, { timeout: 5000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <InlineAlert variant="notice" styles={alert}>
      <Heading>{notice.title}</Heading>
      <Content>
        <span className={para}>{notice.body}</span>
        <span className={paraNext}>{notice.why}</span>
        <span className={actions}>
          {CLOUD_CATEGORIES.includes(category) ? (
            <ActionButton isQuiet size="S" onPress={() => go({ tab: 'settings', section: 'providers' })}>
              <Text>{CAP_PROVIDERS_COPY.manage}</Text>
            </ActionButton>
          ) : null}
          <Button variant="secondary" size="S" isDisabled={web} isPending={busy} onPress={() => void recheck()}>
            {M.gpuRecheck}
          </Button>
        </span>
      </Content>
    </InlineAlert>
  );
}
