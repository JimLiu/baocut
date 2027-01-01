import { describe, expect, it } from 'vitest';
import {
  AUTO_DEFAULT,
  bundleCategory,
  bundleChips,
  bundleFacts,
  canReenable,
  gpuBlocked,
  gpuGate,
  gpuLine,
  gpuWhy,
  componentDesc,
  componentLabel,
  componentSource,
  downloadBytes,
  hasOwnFiles,
  isBundleInstalled,
  licenseLines,
  licenseLineText,
  localDefaultChoice,
  localDefaultPicker,
  localGroups,
  missingParts,
  noGpuNotice,
  separateSummary,
  needBytes,
  sharedAction,
  sharedComponents,
  sharedRepair,
  sharedUsage,
} from './models-local.ts';
import type { ModelComponentStatus, ModelLicense } from '@baocut/protocol';
import { bundleActions } from './models-install.ts';
import { bundle, fixtureView } from './models-test-fixtures.ts';

const QWEN = 'qwen3-asr-0.6b@mlx-4bit';

describe('localGroups', () => {
  it('转写与对齐都算语音识别；文件齐全的算已安装，not-installed 的在可下载里', () => {
    const bundles = [
      bundle(QWEN, { state: 'ready' }),
      bundle('aligner@mlx', { capability: 'align', state: 'not-installed', reason: 'missing-manifest' }),
      bundle('broken@mlx', { state: 'error', reason: 'resource' }),
    ];
    expect(bundleCategory(bundles[1]!)).toBe('asr');
    const groups = localGroups(bundles, 'asr');
    expect(groups.installed.map((b) => b.bundleId)).toEqual(['broken@mlx', QWEN]);
    expect(groups.available.map((b) => b.bundleId)).toEqual(['aligner@mlx']);
  });

  it('内置的分离模型各有一句说明，几句互不相同；添加的没有', () => {
    const ids = ['htdemucs-ft@mlx', 'htdemucs-ft@candle', 'stem-fission-v1-small@mlx', 'stem-fission-v1-large@mlx'];
    const lines = ids.map((bundleId) => separateSummary({ bundleId }));
    expect(lines.every(Boolean)).toBe(true);
    expect(lines[0]).toBe(lines[1]);
    expect(new Set(lines).size).toBe(3);
    expect(separateSummary({ bundleId: 'htdemucs-q8-0@audio-cpp' })).toBeNull();
  });

  it('分离的模型包归音源分离，不进语音识别', () => {
    const bundles = [bundle(QWEN, { state: 'ready' }), bundle('htdemucs-ft@mlx', { capability: 'separate', state: 'installed' })];
    expect(bundleCategory(bundles[1]!)).toBe('sep');
    expect(localGroups(bundles, 'sep').installed.map((b) => b.bundleId)).toEqual(['htdemucs-ft@mlx']);
    expect(localGroups(bundles, 'asr').installed.map((b) => b.bundleId)).toEqual([QWEN]);
    expect(bundleFacts(bundles[1]!)).toMatch(/^分离 · MLX/);
  });

  it('放大的模型包归图片放大', () => {
    const bundles = [bundle(QWEN, { state: 'ready' }), bundle('kandinsky-image-sr-2.0@mlx', { capability: 'upscale', state: 'not-installed' })];
    expect(bundleCategory(bundles[1]!)).toBe('upscale');
    expect(localGroups(bundles, 'upscale').available.map((b) => b.bundleId)).toEqual(['kandinsky-image-sr-2.0@mlx']);
    expect(localGroups(bundles, 'image').available).toEqual([]);
  });

  it('可选组件缺了不影响已安装；权重没下、只有可选组件的仍在可下载里', () => {
    const component = (name: string, state: 'installed' | 'missing', optional = false) => ({
      component: name,
      repo: `test/${name}`,
      revision: 'r1',
      state,
      bytes: state === 'installed' ? 1 : null,
      sharedWith: [],
      ...(optional ? { optional } : {}),
    });
    const withOptional = bundle('moss@mlx', { components: [component('asr', 'installed'), component('aligner', 'missing', true)] });
    const missingRequired = bundle('whisper@coreml', {
      backend: 'coreml',
      state: 'not-installed',
      components: [component('asr', 'missing'), component('aligner', 'installed', true)],
    });
    expect(isBundleInstalled(withOptional)).toBe(true);
    expect(isBundleInstalled(missingRequired)).toBe(false);
    expect(localGroups([withOptional, missingRequired], 'asr').available.map((b) => b.bundleId)).toEqual(['whisper@coreml']);
    expect(localGroups([missingRequired], 'asr').available.map((b) => b.bundleId)).toEqual(['whisper@coreml']);
    expect(bundleFacts(missingRequired)).toBe('转写 · Core ML · metal');
  });

  it('其它类还没有本地模型包', () => {
    expect(localGroups([bundle(QWEN)], 'tts')).toEqual({ installed: [], available: [] });
  });
});

describe('bundleChips', () => {
  it('默认在前，再写 Worker 状态', () => {
    expect(bundleChips(bundle(QWEN, { state: 'ready' }), true)).toEqual([
      { label: '默认', tone: 'accent' },
      { label: '已加载', tone: 'positive' },
    ]);
    expect(bundleChips(bundle(QWEN), false)).toEqual([]);
  });

  it('不可用写原因；从没装过的不加标签，装过但文件不对的提示一下', () => {
    expect(bundleChips(bundle(QWEN, { state: 'error', reason: 'resource' }), false)).toEqual([{ label: '已停用', tone: 'negative' }]);
    expect(bundleChips(bundle(QWEN, { state: 'not-installed', reason: 'missing-manifest' }), false)).toEqual([]);
    expect(bundleChips(bundle(QWEN, { state: 'not-installed', reason: 'size-mismatch' }), false)).toEqual([
      { label: '文件大小不符', tone: 'notice' },
    ]);
  });

  it('装好了、缺可选组件：写缺哪几件；必需组件缺、跑不了的不写', () => {
    const part = (component: string, patch: Partial<ModelComponentStatus> = {}): ModelComponentStatus => ({
      component,
      repo: `r/${component}`,
      revision: 'r',
      state: 'installed',
      bytes: 1,
      sharedWith: [],
      ...patch,
    });
    const missing = { optional: true, state: 'missing' as const, bytes: null };
    const half = bundle(QWEN, { state: 'ready', components: [part('asr'), part('aligner', missing), part('speaker', missing)] });
    expect(missingParts(half).map((c) => c.component)).toEqual(['aligner', 'speaker']);
    expect(bundleChips(half, false)).toEqual([
      { label: '已加载', tone: 'positive' },
      { label: '缺 Forced aligner、声纹嵌入', tone: 'notice' },
    ]);
    const required = bundle(QWEN, { state: 'not-installed', components: [part('asr', { state: 'missing' }), part('aligner', missing)] });
    expect(missingParts(required)).toEqual([]);
    expect(missingParts({ ...half, state: 'error', reason: 'unsupported' })).toEqual([]);
  });
});

describe('bundleFacts / canReenable', () => {
  it('事实：用途 · 后端 · 设备 · 说明', () => {
    expect(bundleFacts(bundle(QWEN))).toBe('转写 · MLX · metal');
    expect(bundleFacts(bundle(QWEN, { capability: 'align', backend: 'candle', device: 'cpu', detail: '缺少 model.safetensors' }))).toBe(
      '对齐 · Candle · cpu · 缺少 model.safetensors',
    );
  });

  it('只有停用与加载失败的能重新启用', () => {
    expect(canReenable({ state: 'error', reason: 'resource' })).toBe(true);
    expect(canReenable({ state: 'error', reason: 'load-failed' })).toBe(true);
    expect(canReenable({ state: 'error', reason: 'unsupported' })).toBe(false);
    expect(canReenable({ state: 'installed' })).toBe(false);
  });
});

describe('localDefaultPicker', () => {
  const bundles = [bundle(QWEN), bundle('other@mlx', { state: 'not-installed' }), bundle('aligner@mlx', { capability: 'align' })];

  it('没设默认：勾「自动选择」，并说出它此刻落到哪只；菜单里只有装好的转写模型包', () => {
    const picker = localDefaultPicker(fixtureView(), bundles);
    expect(picker).toMatchObject({ selectedKey: AUTO_DEFAULT, other: null, autoUses: QWEN });
    expect(picker.items.map((i) => i.key)).toEqual([AUTO_DEFAULT, QWEN]);
  });

  it('默认是本机模型包：勾它；没装的照样列出来', () => {
    const view = fixtureView();
    view.transcribe.default = { providerId: 'local', modelId: QWEN };
    expect(localDefaultPicker(view, bundles).selectedKey).toBe(QWEN);
    view.transcribe.default = { providerId: 'local', modelId: 'other@mlx' };
    const picker = localDefaultPicker(view, bundles);
    expect(picker.selectedKey).toBe('other@mlx');
    expect(picker.items.at(-1)).toEqual({ key: 'other@mlx', label: 'other@mlx（未安装）' });
  });

  it('默认是云端模型：这里不勾任何一项，如实写出是哪只', () => {
    const view = fixtureView();
    view.transcribe.default = { providerId: 'openai', modelId: 'whisper-1' };
    view.transcribe.effective = { providerId: 'openai', modelId: 'whisper-1', source: 'user-default' };
    expect(localDefaultPicker(view, bundles)).toMatchObject({ selectedKey: null, other: 'OpenAI · whisper-1', autoUses: null });
  });

  it('选项 → setDefault 参数', () => {
    expect(localDefaultChoice(AUTO_DEFAULT)).toEqual({ providerId: null });
    expect(localDefaultChoice(QWEN)).toEqual({ providerId: 'local', modelId: QWEN });
  });

  it('视图还没到时也能画', () => {
    expect(localDefaultPicker(null, []).selectedKey).toBe(AUTO_DEFAULT);
  });

  it('音源分离也有「自动选择」：出厂默认落到装好的分离模型包；菜单只列分离的模型包，设了默认就勾它', () => {
    const SEP = 'htdemucs-ft@mlx';
    const all = [...bundles, bundle(SEP, { capability: 'separate', label: 'HTDemucs-FT' })];
    const view = fixtureView();
    view.separateAudio.effective = { providerId: 'local', modelId: SEP, source: 'factory-default' };
    const picker = localDefaultPicker(view, all, 'separate');
    expect(picker).toMatchObject({ selectedKey: AUTO_DEFAULT, hasAuto: true, autoUses: SEP, other: null });
    expect(picker.items).toEqual([
      { key: AUTO_DEFAULT, label: '自动选择' },
      { key: SEP, label: 'HTDemucs-FT' },
    ]);
    view.separateAudio.default = { providerId: 'local', modelId: SEP };
    expect(localDefaultPicker(view, all, 'separate').selectedKey).toBe(SEP);
    // 语音识别的菜单不受影响。
    expect(localDefaultPicker(view, all).items.map((i) => i.key)).toEqual([AUTO_DEFAULT, QWEN]);
  });
});

describe('拿不到这台 Mac 的 GPU（GitHub issue 148）', () => {
  const SEP = 'htdemucs-ft@mlx';
  const noGpu = { state: 'error' as const, reason: 'unsupported' as const, backendReason: 'no-metal-device', detail: 'BaoCut 用不了这台 Mac 的 GPU（Metal），MLX 后端要靠它运行' };
  const part = (state: ModelComponentStatus['state']): ModelComponentStatus => ({ component: 'asr', repo: 'r/asr', revision: 'r', state, bytes: 1, sharedWith: [] });

  it('行：标签写「这台 Mac 用不了」、事实下面写要哪种 GPU 后端，不重复 Runtime 的说明；不给下载、补齐与检查，装好的照样能删', () => {
    const installed = bundle(QWEN, { ...noGpu, components: [part('installed')] });
    expect(gpuBlocked(installed)).toBe(true);
    expect(bundleChips(installed, false)).toEqual([{ label: '这台 Mac 用不了', tone: 'negative' }]);
    expect(bundleFacts(installed)).toBe('转写 · MLX · metal');
    expect(gpuLine(installed)).toBe('要用 GPU（MLX）跑，这台 Mac 现在拿不到');
    expect(gpuLine(bundle(QWEN, { backend: 'coreml', ...noGpu }))).toBe('要用 GPU（Core ML）跑，这台 Mac 现在拿不到');
    expect(bundleActions(installed, true)).toMatchObject({ install: false, complete: false, resume: false });
    expect(missingParts(installed)).toEqual([]);
    const notInstalled = bundle(QWEN, { ...noGpu, components: [part('missing')] });
    expect(bundleActions(notInstalled, false)).toMatchObject({ install: false, complete: false, resume: false });
    // 别的原因跑不了的不算。
    const other = bundle(QWEN, { state: 'error', reason: 'unsupported' });
    expect(gpuBlocked(other)).toBe(false);
    expect(gpuLine(other)).toBeNull();
    expect(gpuLine(bundle(QWEN))).toBeNull();
  });

  it('分类顶部的说明：这一类有被挡的才有，后端去重', () => {
    const bundles = [bundle(QWEN, noGpu), bundle('whisper@coreml', { backend: 'coreml', ...noGpu }), bundle('other@mlx', noGpu), bundle(SEP, { capability: 'separate' })];
    const notice = noGpuNotice(bundles, 'asr');
    expect(notice?.title).toBe('BaoCut 用不了这台 Mac 的 GPU');
    expect(notice?.body).toContain('MLX、Core ML');
    expect(notice?.why).toContain('虚拟机');
    expect(noGpuNotice(bundles, 'sep')).toBeNull();
  });

  it('常见原因：有 API 提供方的类才说改用 API 提供方的模型，只有本机模型的类不提', () => {
    expect(gpuWhy('asr')).toBe(
      '常见原因：BaoCut 跑在没有显卡加速的虚拟机里，或者是由带沙盒限制的程序启动的。直接从「应用程序」文件夹打开 BaoCut 再试；在虚拟机里时，改用 API 提供方的模型。',
    );
    expect(gpuWhy('image')).toContain('API 提供方');
    for (const category of ['upscale', 'sep'] as const) {
      expect(gpuWhy(category)).toBe('常见原因：BaoCut 跑在没有显卡加速的虚拟机里，或者是由带沙盒限制的程序启动的。直接从「应用程序」文件夹打开 BaoCut 再试。');
    }
    expect(noGpuNotice([bundle(SEP, { capability: 'separate', ...noGpu })], 'sep')?.why).not.toContain('API 提供方');
  });

  it('工具页的门卡：被挡的才有', () => {
    expect(gpuGate(bundle(QWEN, noGpu), 'Qwen3-ASR')).toEqual({
      title: 'Qwen3-ASR 在这台 Mac 上跑不起来',
      body: '它要用 GPU（MLX）跑，BaoCut 现在拿不到这台 Mac 的 GPU。',
    });
    expect(gpuGate(bundle(QWEN), 'Qwen3-ASR')).toBeNull();
    expect(gpuGate(null, 'Qwen3-ASR')).toBeNull();
  });

  it('默认菜单：装好的被挡模型置灰写原因、排在能选的后面；「自动选择」说明不会选上它们；存着的默认照样勾着、名字后面写明', () => {
    const blocked = bundle(SEP, { capability: 'separate', label: 'HTDemucs-FT', ...noGpu, components: [part('installed')] });
    const missing = bundle('mdx@mlx', { capability: 'separate', label: 'MDX', ...noGpu, components: [part('missing')] });
    const usable = bundle('demucs@candle', { capability: 'separate', label: 'Demucs', backend: 'candle', device: 'cpu' });
    const view = fixtureView();
    view.separateAudio.effective = null;
    const picker = localDefaultPicker(view, [blocked, missing, usable], 'separate');
    expect(picker).toMatchObject({ selectedKey: AUTO_DEFAULT, noGpu: true, staleGpu: false });
    expect(picker.items).toEqual([
      { key: AUTO_DEFAULT, label: '自动选择', description: '按这台电脑与任务挑；这台 Mac 的 GPU 用不了，不会选上要 GPU 的本机模型' },
      { key: 'demucs@candle', label: 'Demucs' },
      { key: SEP, label: 'HTDemucs-FT', disabled: true, description: '这台 Mac 的 GPU 用不了' },
    ]);
    view.separateAudio.default = { providerId: 'local', modelId: SEP };
    const stale = localDefaultPicker(view, [blocked, missing, usable], 'separate');
    expect(stale).toMatchObject({ selectedKey: SEP, staleGpu: true });
    expect(stale.items.at(-1)).toMatchObject({ key: SEP, label: 'HTDemucs-FT（这台 Mac 用不了）', disabled: true });
    // 没有被挡的：照旧。
    expect(localDefaultPicker(view, [usable], 'separate')).toMatchObject({ noGpu: false, staleGpu: false });
  });
});

describe('图像生成的本地模型', () => {
  const IMAGE = 'qwen-image-2.1@mlx-4bit';
  const image = (patch: Parameters<typeof bundle>[1] = {}) => bundle(IMAGE, { capability: 'image', label: 'Qwen-Image-2.1', ...patch });

  it('文生图的模型包在图像生成一类；事实写「生图」', () => {
    expect(bundleCategory(image())).toBe('image');
    expect(localGroups([bundle(QWEN), image()], 'image').installed.map((b) => b.bundleId)).toEqual([IMAGE]);
    expect(bundleFacts(image())).toBe('生图 · MLX · metal');
  });

  it('默认菜单没有「自动选择」：没设时什么都不勾，只列装好的；设了本地的就勾它；设的那只不可选时按未设置算', () => {
    const bundles = [image(), bundle('half@mlx', { capability: 'image', state: 'not-installed' }), bundle(QWEN)];
    const view = fixtureView();
    const unset = localDefaultPicker(view, bundles, 'image');
    expect(unset).toMatchObject({ selectedKey: null, hasAuto: false, other: null });
    expect(unset.items).toEqual([{ key: IMAGE, label: 'Qwen-Image-2.1' }]);
    view.generateImage.default = { providerId: 'local', modelId: IMAGE };
    expect(localDefaultPicker(view, bundles, 'image').selectedKey).toBe(IMAGE);
    view.generateImage.default = { providerId: 'local', modelId: 'half@mlx' };
    expect(localDefaultPicker(view, bundles, 'image').selectedKey).toBeNull();
  });
});

describe('许可行', () => {
  const lic = (name: string, summary = name): ModelLicense => ({ name, url: `https://x.test/${name}`, commercialUse: true, summary });
  const comp = (component: string, license?: ModelLicense): ModelComponentStatus => ({
    component,
    repo: `o/${component}`,
    revision: 'r',
    state: 'installed',
    bytes: 1,
    sharedWith: [],
    ...(license ? { license } : {}),
  });
  const parts = (lines: ReturnType<typeof licenseLines>) => lines.map((l) => `${l.part}:${l.license.name}`);

  it('权重的许可，再加上与它不同或要署名的组件', () => {
    const apache = lic('Apache-2.0');
    const moss = bundle('moss', { components: [comp('asr'), comp('aligner', lic('Apache-2.0')), comp('speaker', lic('CC-BY-4.0'))] });
    expect(parts(licenseLines(moss, apache))).toEqual(['模型权重:Apache-2.0', '声纹嵌入:CC-BY-4.0']);
    const whisper = bundle('whisper', { components: [comp('asr'), comp('aligner', lic('Apache-2.0'))] });
    expect(parts(licenseLines(whisper, lic('MIT')))).toEqual(['模型权重:MIT', 'Forced aligner:Apache-2.0']);
    const pack = bundle('speaker-diarization@mlx', {
      capability: 'diarize',
      components: [comp('segmentation'), comp('speaker', lic('CC-BY-4.0'))],
    });
    expect(parts(licenseLines(pack, lic('MIT')))).toEqual(['模型权重:MIT', '声纹嵌入:CC-BY-4.0']);
    // 没有权重许可时组件的都列；都没有时空表。
    expect(parts(licenseLines(pack, null))).toEqual(['声纹嵌入:CC-BY-4.0']);
    expect(licenseLines(bundle('x', { components: [comp('asr')] }), null)).toEqual([]);
    expect(parts(licenseLines(bundle('y', { components: [comp('other', lic('BSD'))] }), null))).toEqual(['other:BSD']);
  });

  it('只有一条权重许可时不写「模型权重 · 」，多条或组件的写名字', () => {
    const one = licenseLines(bundle('a'), lic('MIT', '可商用'));
    expect(one.map((l) => licenseLineText(l, one.length))).toEqual(['MIT · 可商用']);
    const two = licenseLines(bundle('b', { components: [comp('speaker', lic('CC-BY-4.0', '须署名'))] }), lic('MIT', '可商用'));
    expect(two.map((l) => licenseLineText(l, two.length))).toEqual(['模型权重 · MIT · 可商用', '声纹嵌入 · CC-BY-4.0 · 须署名']);
    const onlyComp = licenseLines(bundle('c', { components: [comp('speaker', lic('CC-BY-4.0', '须署名'))] }), null);
    expect(onlyComp.map((l) => licenseLineText(l, onlyComp.length))).toEqual(['声纹嵌入 · CC-BY-4.0 · 须署名']);
  });
});

describe('公共组件', () => {
  const part = (component: string, state: 'installed' | 'missing', patch: Partial<ModelComponentStatus> = {}): ModelComponentStatus => ({
    component,
    repo: `test/${component}`,
    revision: 'r1',
    state,
    bytes: state === 'installed' ? 10 : null,
    estimatedBytes: 10,
    sharedWith: [],
    ...patch,
  });
  // MOSS 装好了、缺可选的对齐器与声纹；Whisper 权重在、缺必需的分词器（incomplete）；Qwen 只有别人装上的 VAD；
  // 说话人区分包一件自己的都没有。
  const moss = (patch: Partial<Parameters<typeof bundle>[1]> = {}) =>
    bundle('moss@mlx', {
      components: [
        part('asr', 'installed', { repo: 'test/moss' }),
        part('vad', 'installed', { bytes: 2 }),
        part('aligner', 'missing', { optional: true, estimatedBytes: 300 }),
        part('speaker', 'missing', { optional: true, estimatedBytes: 50 }),
      ],
      ...patch,
    });
  const whisper = (tokenizer: number | null = 5) =>
    bundle('whisper@coreml', {
      backend: 'coreml',
      state: 'not-installed',
      reason: 'incomplete',
      components: [
        part('asr', 'installed', { repo: 'test/whisper' }),
        part('vad', 'installed', { bytes: 2 }),
        part('aligner', 'missing', { optional: true, estimatedBytes: 300 }),
        part('tokenizer', 'missing', { estimatedBytes: tokenizer }),
      ],
    });
  const qwen = (patch: Partial<Parameters<typeof bundle>[1]> = {}) =>
    bundle('qwen@mlx', {
      state: 'not-installed',
      components: [
        part('asr', 'missing', { repo: 'test/qwen', estimatedBytes: 1000 }),
        part('vad', 'installed', { bytes: 2 }),
        part('aligner', 'missing', { optional: true, estimatedBytes: 300 }),
      ],
      ...patch,
    });
  const pack = bundle('speaker-diarization@mlx', {
    capability: 'diarize',
    state: 'not-installed',
    components: [part('segmentation', 'missing'), part('speaker', 'missing', { estimatedBytes: 50 })],
  });
  const byComponent = (shared: ReturnType<typeof sharedComponents>, name: string) => shared.find((c) => c.component === name)!;

  it('同一类里两只及以上声明的组件才算公共，按 VAD、对齐器、声纹的顺序；只有一只用的不算', () => {
    const shared = sharedComponents([whisper(), pack, qwen(), moss()], 'asr');
    expect(shared.map((c) => c.component)).toEqual(['vad', 'aligner', 'speaker']);
    expect(byComponent(shared, 'aligner').users.map((b) => b.bundleId)).toEqual(['moss@mlx', 'qwen@mlx', 'whisper@coreml']);
    // 装好的写占了多少，缺的写要下多少。
    expect(byComponent(shared, 'vad')).toMatchObject({ installed: true, bytes: 2 });
    expect(byComponent(shared, 'aligner')).toMatchObject({ installed: false, bytes: 300 });
    // 别的类、没有组件信息的旧快照没有公共组件。
    expect(sharedComponents([moss(), qwen()], 'tts')).toEqual([]);
    expect(sharedComponents([bundle('a'), bundle('b')], 'asr')).toEqual([]);
  });

  it('同一个仓库换了角色或版本不算同一个组件（IndexTTS2 的权重与 IndexTTS 2.5 借来的辅助件）', () => {
    const v2 = bundle('index-tts2', { capability: 'synthesize', components: [part('tts', 'installed', { repo: 'IndexTeam/IndexTTS-2' })] });
    const v25 = bundle('index-tts2.5', {
      capability: 'synthesize',
      components: [part('tts', 'installed', { repo: 'IndexTeam/IndexTTS-2.5' }), part('aux', 'installed', { repo: 'IndexTeam/IndexTTS-2' })],
    });
    expect(sharedComponents([v2, v25], 'tts')).toEqual([]);
    const old = bundle('old', { components: [part('vad', 'installed', { revision: 'r0' })] });
    expect(sharedComponents([old, moss()], 'asr')).toEqual([]);
  });

  it('自己的文件在盘上：装好了，或者公共组件以外有装好的组件；只有别人装上的公共组件不算', () => {
    const shared = sharedComponents([moss(), whisper(), qwen()], 'asr');
    expect(hasOwnFiles(moss(), shared)).toBe(true);
    expect(hasOwnFiles(whisper(), shared)).toBe(true);
    expect(hasOwnFiles(qwen(), shared)).toBe(false);
  });

  it('分组看自己的文件：权重在、缺必需分词器的 Whisper 在已安装，只有别人装上 VAD 的 Qwen 与说话人区分包在可下载', () => {
    const groups = localGroups([moss(), whisper(), qwen(), pack], 'asr');
    expect(groups.installed.map((b) => b.bundleId)).toEqual(['moss@mlx', 'whisper@coreml']);
    expect(groups.available.map((b) => b.bundleId)).toEqual(['qwen@mlx', 'speaker-diarization@mlx']);
  });

  it('权重在、缺组件的行：补齐的是缺的全部，只挂一个「缺 …」标签；在下载的不挂，自己一件没有的不挂', () => {
    expect(missingParts(whisper(), true).map((c) => c.component)).toEqual(['aligner', 'tokenizer']);
    expect(missingParts(whisper())).toEqual([]);
    expect(bundleChips(whisper(), false, true)).toEqual([{ label: '缺 Forced aligner、分词器', tone: 'notice' }]);
    const running = { jobId: 'job_1', state: 'downloading' as const, receivedBytes: 1, totalBytes: 10 };
    expect(bundleChips({ ...whisper(), install: running }, false, true)).toEqual([]);
    expect(bundleChips(qwen({ reason: 'incomplete' }), false, false)).toEqual([]);
  });

  it('装齐还要下多少：缺的组件之和，可选的也算；有不知道大小的或没有组件信息时为 null', () => {
    expect(needBytes(moss())).toBe(350);
    expect(needBytes(whisper())).toBe(305);
    expect(needBytes(whisper(null))).toBeNull();
    expect(needBytes(bundle('a'))).toBeNull();
    expect(needBytes(bundle('b', { components: [part('asr', 'installed')] }))).toBe(0);
  });

  it('缺的组件借一只文件在盘上、用到它的模型补齐，挑要下得最少的；一样多按 ID，大小不知道的排后面', () => {
    const pick = (bundles: Parameters<typeof sharedComponents>[0], name: string) => {
      const shared = sharedComponents(bundles, 'asr');
      const action = sharedAction(byComponent(shared, name), shared);
      return action.kind === 'get' ? `get:${action.target.bundleId}` : action.kind === 'running' ? `running:${action.bundle.bundleId}` : action.kind;
    };
    expect(pick([moss(), whisper(), qwen()], 'vad')).toBe('installed');
    // 权重在、缺必需分词器的 Whisper 也能借；它要下的更少。没有自己文件的 Qwen 不借。
    expect(pick([moss(), whisper(), qwen()], 'aligner')).toBe('get:whisper@coreml');
    expect(pick([moss(), whisper(50), qwen()], 'aligner')).toBe('get:moss@mlx');
    expect(pick([moss(), whisper(null), qwen()], 'aligner')).toBe('get:moss@mlx');
    expect(pick([moss(), pack], 'speaker')).toBe('get:moss@mlx');
    // 跑不了的不借；没有能借的就等装模型时一起下载。
    expect(pick([moss({ reason: 'unsupported' }), pack], 'speaker')).toBe('later');
    const bare = bundle('x@mlx', { state: 'not-installed', components: [part('vad', 'installed', { bytes: 2 }), part('aligner', 'missing')] });
    expect(pick([qwen(), bare], 'aligner')).toBe('later');
    // 用到它的模型正在下载：显示它的进度；停在一半的不算。
    const downloading = { jobId: 'job_1', state: 'downloading' as const, receivedBytes: 1, totalBytes: 10 };
    expect(pick([moss(), whisper(), qwen({ install: downloading })], 'aligner')).toBe('running:qwen@mlx');
    expect(pick([moss(), whisper(), qwen({ install: { ...downloading, jobId: null, state: 'paused' } })], 'aligner')).toBe('get:whisper@coreml');
  });

  it('副题数文件在盘上的模型；缺着又有这种模型要用的算待补全', () => {
    const shared = sharedComponents([moss(), whisper(), qwen(), pack], 'asr');
    expect(sharedUsage(byComponent(shared, 'aligner'), shared)).toEqual({ live: 2, all: 3 });
    expect(sharedUsage(byComponent(shared, 'speaker'), shared)).toEqual({ live: 1, all: 2 });
    expect(sharedRepair(shared).map((c) => c.component)).toEqual(['aligner', 'speaker']);
    const fresh = sharedComponents([qwen(), pack, bundle('y@mlx', { state: 'not-installed', components: [part('speaker', 'missing')] })], 'asr');
    expect(sharedUsage(byComponent(fresh, 'speaker'), fresh)).toEqual({ live: 0, all: 2 });
    expect(sharedRepair(fresh)).toEqual([]);
  });

  it('组件名与说明：列了的给译名与一句说明，没列的用组件名、不写说明', () => {
    expect(componentLabel('tokenizer')).toBe('分词器');
    expect(componentDesc('vad')).toBe('切出有人说话的段落');
    expect(componentLabel('mystery')).toBe('mystery');
    expect(componentDesc('mystery')).toBeNull();
  });
});

describe('发布页组件（embedding 模型包的 LiteRT-LM 运行时）', () => {
  const EMBED = 'embeddinggemma-2-text-270m@litert-lm';
  const APACHE: ModelLicense = { name: 'Apache-2.0', url: 'https://github.com/google-ai-edge/LiteRT-LM/blob/main/LICENSE', commercialUse: true, summary: '可商用' };
  const NC: ModelLicense = { name: 'CC-BY-NC-4.0', url: 'https://example.test/nc', commercialUse: false, summary: '只许非商业用途' };
  const weights = (state: 'installed' | 'missing'): ModelComponentStatus => ({
    component: 'embedding',
    repo: 'litert-community/embeddinggemma-2-text-270m-litert-lm',
    revision: '9be6e8b90982095dc05c2bd162e4b954ee4dbac7',
    state,
    bytes: state === 'installed' ? 300_000_000 : null,
    estimatedBytes: 300_000_000,
    sharedWith: [],
  });
  const runtime = (state: 'installed' | 'missing'): ModelComponentStatus => ({
    component: 'litertlm-runtime',
    repo: 'google-ai-edge/LiteRT-LM',
    revision: 'v0.18.0',
    origin: 'github-release',
    state,
    bytes: state === 'installed' ? 12_000_000 : null,
    estimatedBytes: 12_000_000,
    license: APACHE,
    sharedWith: [],
  });
  const embed = (w: 'installed' | 'missing', r: 'installed' | 'missing') =>
    bundle(EMBED, {
      capability: 'embed',
      backend: 'litert-lm',
      device: 'cpu',
      state: w === 'installed' && r === 'installed' ? 'installed' : 'not-installed',
      ...(w === 'installed' && r === 'installed' ? {} : { reason: 'incomplete' as const }),
      license: NC,
      components: [weights(w), runtime(r)],
    });

  it('来源：发布页的写「GitHub 发布 仓库 标签」，标签不截断；模型仓库的写 仓库@提交前 7 位', () => {
    expect(componentSource(runtime('missing'))).toBe('GitHub 发布 google-ai-edge/LiteRT-LM v0.18.0');
    expect(componentSource(weights('installed'))).toBe('litert-community/embeddinggemma-2-text-270m-litert-lm@9be6e8b');
    expect(componentLabel('litertlm-runtime')).toBe('LiteRT-LM 运行时');
    expect(componentDesc('litertlm-runtime')).toMatch(/按你的平台下载/);
  });

  it('权重在、缺运行时：自己的文件在盘上，挂「缺 LiteRT-LM 运行时」，补齐只下运行时；下载按钮的体积就是它的', () => {
    const half = embed('installed', 'missing');
    expect(hasOwnFiles(half, [])).toBe(true);
    expect(missingParts(half, hasOwnFiles(half, [])).map((c) => c.component)).toEqual(['litertlm-runtime']);
    expect(bundleChips(half, false, true).map((c) => c.label)).toEqual(['缺 LiteRT-LM 运行时']);
    expect(needBytes(half)).toBe(12_000_000);
    expect(downloadBytes(half)).toBe(12_000_000);
    expect(bundleActions(half, true)).toMatchObject({ install: false, complete: true, repair: true, remove: true });
  });

  it('都没装：下载的体积含运行时；只有运行时不算自己的文件在盘上', () => {
    const fresh = embed('missing', 'missing');
    expect(needBytes(fresh)).toBe(312_000_000);
    expect(bundleActions(fresh, hasOwnFiles(fresh, []))).toMatchObject({ install: true, complete: false });
    const runtimeOnly = embed('missing', 'installed');
    expect(hasOwnFiles(runtimeOnly, [])).toBe(false);
    expect(needBytes(runtimeOnly)).toBe(300_000_000);
  });

  it('许可：权重的，再加上运行时的 Apache-2.0', () => {
    const lines = licenseLines(embed('installed', 'installed'), NC);
    expect(lines.map((l) => [l.part, l.license.name])).toEqual([
      ['模型权重', 'CC-BY-NC-4.0'],
      ['LiteRT-LM 运行时', 'Apache-2.0'],
    ]);
  });
});
