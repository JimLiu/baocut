import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  GenerateMusicRequest,
  ModelBundleStatus,
  MusicModelInfo,
} from '@baocut/protocol';
import { RpcError } from '@baocut/protocol';
import { BUNDLES } from './bundle-registry.ts';
import { musicParameters } from './generation-options.ts';
import { LocalProviderSource } from './local-source.ts';
import { AUDIO_CPP_CLI_ENV } from './audio-cpp-engine.ts';
import {
  isAudioCppMusic,
  localMusicModelInfo,
  INSTRUMENTAL_LYRICS,
  localMusicSeed,
  musicEngineRunOf,
  musicRunOf,
  semanticMaxTokens,
} from './local-music.ts';
import { MANIFEST_FILE, ModelCatalog } from './model-catalog.ts';
import type { ModelChoice } from './model-selection.ts';
import {
  ACE_MUSIC_V1_FLASH_Q8 as ACE,
  AUDIO_CPP_ENGINE,
  GROOVA_MUSIC_MLX as GROOVA,
  MUSIC_BUNDLES,
  YUE2_3B_Q8 as YUE,
  YUE2_INSTRUMENTAL_ADAPTER,
  YUE2_INSTRUMENTAL_ADAPTER_FILE,
  YUE2_SEMANTIC_MIN_TOKENS,
  YUE2_SEMANTIC_TOKENS_PER_SEC,
} from './music-bundles.ts';
import {
  MUSIC_SELF_TEST,
  musicSelfTestParameters,
  musicSelfTestVerdict,
} from './music-self-test.ts';
import { repoManifestFor } from './repo-manifests.ts';
import { MUSIC_OUTPUT_FILE } from './worker-contract.ts';

/** 本地音乐生成的模型包登记、模型描述、冻结参数到引擎命令行的换算与自检判定（架构设计 §6.1、§6.3；Model Worker 协议规范 §4.4）。 */

const GiB = 1024 * 1024 * 1024;
const status = { detail: undefined } as unknown as ModelBundleStatus;

describe('本地音乐模型包的登记', () => {
  it('YuE2 3B 的 q8 GGUF 在总登记里，是 music / audio-cpp；仓库整个是 music 组件（引擎随应用内置），另有可选的纯音乐适配器；有非商用许可与名字', () => {
    expect(MUSIC_BUNDLES.map((b) => b.bundleId)).toEqual([
      'yue2-3b@audio-cpp-q8',
      'ace-music-v1-flash@audio-cpp-q8',
      'groova-music@mlx',
    ]);
    expect(BUNDLES).toContain(YUE);
    expect(YUE).toMatchObject({
      capability: 'music',
      backend: 'audio-cpp',
      device: 'auto',
      label: 'YuE2 3B',
    });
    expect(Object.keys(YUE.components)).toEqual(['music', 'instrumental']);
    expect(YUE.components.music!.family).toBe('yue2');
    expect(YUE.components.instrumental).toBe(YUE2_INSTRUMENTAL_ADAPTER);
    expect(YUE.components.instrumental).toMatchObject({
      family: 'yue2-instrumental-lora',
      repo: 'Mothersuperior/YuE2-instrumental-cot-full-loras',
      optional: true,
      license: { name: 'CC-BY-NC-4.0', commercialUse: false },
    });
    expect(YUE.components.instrumental!.license!.summary).toBeTruthy();
    expect(YUE.music!.instrumentalAdapter).toBe(YUE2_INSTRUMENTAL_ADAPTER_FILE);
    expect(YUE.music).toMatchObject({
      family: 'yue2',
      engine: AUDIO_CPP_ENGINE,
      modes: ['song', 'instrumental'],
      slow: true,
      peakEstimated: true,
    });
    expect(YUE.music!.peakBytes).toBe(10 * GiB);
    expect(YUE.music!.planning).toEqual({
      options: ['off', 'melody', 'full'],
      default: 'melody',
    });
    expect(YUE.license).toMatchObject({ commercialUse: false });
  });

  it('内置清单：6 个文件都有 sha256 与大小，估计字节等于大小之和；登记的权重与 VAE 文件都在', () => {
    const source = YUE.components.music!;
    const manifest = repoManifestFor(source.repo, source.revision)!;
    expect(manifest).not.toBeNull();
    expect(manifest.files).toHaveLength(6);
    let total = 0;
    for (const file of manifest.files) {
      expect(file.sha256, file.path).toMatch(/^[0-9a-f]{64}$/);
      expect(file.size, file.path).toBeGreaterThan(0);
      total += file.size!;
    }
    expect(manifest.estimatedBytes).toBe(total);
    const paths = manifest.files.map((f) => f.path);
    expect(paths).toContain(YUE.music!.files.model);
    expect(paths).toContain(YUE.music!.files.vae);
  });

  it('纯音乐适配器的清单：只下载 bf16 的 AR LoRA 一个文件，有 sha256 与大小', () => {
    const source = YUE.components.instrumental!;
    const manifest = repoManifestFor(source.repo, source.revision)!;
    expect(manifest).not.toBeNull();
    expect(manifest.files).toEqual([
      {
        path: YUE2_INSTRUMENTAL_ADAPTER_FILE,
        size: 139_502_088,
        sha256: 'e408fd3148b75b1165f7ddbf63db575d83bb6402a0b5f876fcb767dbcb2c5414',
      },
    ]);
    expect(manifest.estimatedBytes).toBe(139_502_088);
  });

  describe('目录里的状态', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-music-bundles-'));
    });
    afterEach(async () => {
      await fs.rm(dir, { recursive: true, force: true });
    });

    it('audio.cpp 的哪个平台都列，MLX 的只在 Apple Silicon 上列；没装时 not-installed；权重齐了就 installed（引擎随应用内置）；找不到内置引擎时 unsupported', async () => {
      for (const [platform, arch] of [
        ['darwin', 'arm64'],
        ['darwin', 'x64'],
        ['win32', 'x64'],
        ['linux', 'x64'],
      ] as const) {
        const catalog = new ModelCatalog({
          root: dir,
          platform,
          arch,
          workerAvailable: () => false,
        });
        expect(
          catalog
            .definitions()
            .filter((d) => d.capability === 'music')
            .map((d) => d.bundleId),
          `${platform}/${arch}`,
        ).toEqual(platform === 'darwin' && arch === 'arm64' ? [YUE.bundleId, ACE.bundleId, GROOVA.bundleId] : [YUE.bundleId, ACE.bundleId]);
        expect(
          await catalog.status(YUE.bundleId),
          `${platform}/${arch}`,
        ).toMatchObject({
          capability: 'music',
          state: 'not-installed',
          backend: 'audio-cpp',
        });
      }
      await writeRepo(
        dir,
        YUE.components.music!.repo,
        YUE.components.music!.revision,
        {
          [YUE.music!.files.model]: 'gguf',
          [YUE.music!.files.vae]: 'vae',
        },
      );
      // Model Worker 在不在与它无关。
      const catalog = new ModelCatalog({
        root: dir,
        platform: 'linux',
        arch: 'arm64',
        workerAvailable: () => false,
      });
      const installed = await catalog.status(YUE.bundleId);
      // 纯音乐适配器是可选组件：缺它照样 installed，也不交出去。
      expect(installed).toMatchObject({ state: 'installed' });
      expect(installed!.components!.map((c) => [c.component, c.state])).toEqual([
        ['music', 'installed'],
        ['instrumental', 'missing'],
      ]);
      expect(Object.keys((await catalog.bundleFor(YUE.bundleId)).components)).toEqual(['music']);
      // 装上之后交给引擎的组件里有它（目录是适配器仓库自己的）。
      const adapter = YUE.components.instrumental!;
      await writeRepo(dir, adapter.repo, adapter.revision, { [YUE2_INSTRUMENTAL_ADAPTER_FILE]: 'lora' });
      catalog.changed(YUE.bundleId);
      expect((await catalog.status(YUE.bundleId))!.components!.map((c) => c.state)).toEqual(['installed', 'installed']);
      const bundle = await catalog.bundleFor(YUE.bundleId);
      expect(Object.keys(bundle.components)).toEqual(['music', 'instrumental']);
      expect(bundle.components.instrumental!.dir).toBe(path.join(dir, ...adapter.repo.split('/')));
      expect(bundle.components.instrumental!.files.map((f) => f.path)).toEqual([YUE2_INSTRUMENTAL_ADAPTER_FILE]);
      const noEngine = new ModelCatalog({ root: dir, platform: 'darwin', arch: 'arm64', engineAvailable: () => false });
      const unsupported = await noEngine.status(YUE.bundleId);
      expect(unsupported).toMatchObject({ state: 'error', reason: 'unsupported' });
      expect(unsupported!.detail).toContain('audio.cpp');
    });

    it('峰值按登记的估计值取池：Apple Silicon 计 GPU 内存，别的平台计内存；不是音乐包时 null', () => {
      const mac = new ModelCatalog({
        root: dir,
        platform: 'darwin',
        arch: 'arm64',
      });
      expect(mac.musicPeak(YUE.bundleId)).toEqual({
        bytes: 10 * GiB,
        pool: 'gpuMemory',
      });
      expect(mac.musicPeak('qwen3-asr-0.6b@mlx-4bit')).toBeNull();
      const win = new ModelCatalog({
        root: dir,
        platform: 'win32',
        arch: 'x64',
      });
      expect(win.musicPeak(YUE.bundleId)).toEqual({
        bytes: 10 * GiB,
        pool: 'memory',
      });
    });

    it('本机 Provider：没装时 not-installed；装好且有内置引擎时可用；找不到内置引擎时 unsupported', async () => {
      let engine: string | null = '/opt/baocut/bin/audiocpp/audiocpp_cli';
      const catalog = () =>
        new ModelCatalog({ root: dir, platform: 'darwin', arch: 'arm64', workerAvailable: () => false, engineAvailable: () => engine !== null });
      const music = {} as never;
      const describe = (c: ModelCatalog) =>
        new LocalProviderSource({ catalog: c, transcriber: null, music, engine: () => engine }).describe('local', 'view');
      const neither = await describe(catalog());
      expect(neither!.capabilities.generateMusic).toMatchObject({
        available: false,
        unavailableReason: 'not-installed',
      });
      expect(neither!.capabilities.generateMusic!.models[0]).toMatchObject({
        modelId: YUE.bundleId,
        available: false,
        unavailableReason: 'not-installed',
      });

      await writeRepo(
        dir,
        YUE.components.music!.repo,
        YUE.components.music!.revision,
        {
          [YUE.music!.files.model]: 'gguf',
          [YUE.music!.files.vae]: 'vae',
        },
      );
      const present = await describe(catalog());
      expect(present!.capabilities.generateMusic).toMatchObject({ available: true });
      expect(present!.capabilities.generateMusic!.models[0]!.local!.engine).toEqual({ id: AUDIO_CPP_ENGINE, executable: engine });

      engine = null;
      const missing = await describe(catalog());
      expect(missing!.capabilities.generateMusic).toMatchObject({
        available: false,
        unavailableReason: 'unsupported',
      });
      expect(missing!.capabilities.generateMusic!.models[0]!.detail).toBeTruthy();
      expect(missing!.capabilities.generateMusic!.models[0]!.local!.engine).toEqual({ id: AUDIO_CPP_ENGINE, executable: null });
    });
  });
});

describe('模型描述与冻结参数', () => {
  it('歌曲与纯音乐、只出 WAV、接受 seed、免费；上限与编排选项来自模型包，提示耗时', () => {
    const info = localMusicModelInfo(YUE, status, true, '/opt/audiocpp_cli');
    expect(info).toMatchObject({
      modelId: YUE.bundleId,
      label: 'YuE2 3B',
      modes: ['song', 'instrumental'],
      maxStyleChars: 2000,
      maxLyricsChars: 4000,
      maxDurationSec: 300,
      defaultDurationSec: 120,
      formats: ['wav'],
      defaultFormat: 'wav',
      acceptsSeed: true,
      cost: 'free-local',
      available: true,
    });
    expect(info.notes).toBeTruthy();
    expect(info.local).toMatchObject({
      family: 'yue2',
      sampleRate: 48_000,
      lyricLanguages: 'unverified',
      slow: true,
    });
    expect(info.local!.steps).toEqual(YUE.music!.steps);
  });

  it('纯音乐适配器没装时，描述的 notes 另说一句纯音乐可能仍带人声（工具页与智能体都读它）；装好了或没有组件信息时不说', () => {
    const withAdapter = (state: 'installed' | 'missing') =>
      ({
        components: [
          { component: 'music', state: 'installed' },
          { component: 'instrumental', state, optional: true },
        ],
      }) as unknown as ModelBundleStatus;
    const slow = localMusicModelInfo(YUE, status, true, '/opt/audiocpp_cli').notes!;
    expect(localMusicModelInfo(YUE, withAdapter('installed'), true, '/opt/audiocpp_cli').notes).toBe(slow);
    const missing = localMusicModelInfo(YUE, withAdapter('missing'), true, '/opt/audiocpp_cli').notes!;
    expect(missing.startsWith(`${slow} · `)).toBe(true);
    expect(missing.length).toBeGreaterThan(slow.length + 3);
  });

  it('引擎找不到时不可用，说明取模型包状态的；模型包有问题时带目录给的说明', () => {
    const missing = localMusicModelInfo(YUE, { detail: 'audio.cpp engine 0.9.1 is not installed' } as unknown as ModelBundleStatus, true, null);
    expect(missing.available).toBe(false);
    expect(missing.detail).toContain('audio.cpp');
    expect(localMusicModelInfo(YUE, status, true, null).detail).toBeUndefined();
    const broken = {
      detail: 'checksum mismatch',
    } as unknown as ModelBundleStatus;
    expect(
      localMusicModelInfo(YUE, broken, false, '/opt/audiocpp_cli'),
    ).toMatchObject({ available: false, detail: 'checksum mismatch' });
  });

  it('seed：给了就用，没给时抽一个 0..2^32-1 的整数', () => {
    expect(localMusicSeed(0)).toBe(0);
    expect(localMusicSeed(4_294_967_295)).toBe(4_294_967_295);
    for (let i = 0; i < 20; i++) {
      const seed = localMusicSeed(null);
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(2 ** 32);
    }
  });

  it('时长 → 语义 token 上限按模型族的帧率，至少 1', () => {
    expect(YUE2_SEMANTIC_TOKENS_PER_SEC).toBe(25);
    expect(semanticMaxTokens(120, YUE.music!)).toBe(3000);
    expect(semanticMaxTokens(0.01, YUE.music!)).toBe(1);
  });

  it('冻结的参数 → 引擎命令行：歌曲带歌词、纯音乐是段落标签；风格、编排、seed、token 上限是 request-option；权重路径是 session-option；输出写进 staging', () => {
    const run = musicEngineRunOf(
      {
        capability: 'generateMusic',
        mode: 'song',
        style: 'upbeat pop',
        lyrics: 'la la',
        targetDurationSec: 60,
        maxDurationSec: 90,
        planning: 'full',
        format: 'wav',
        seed: 42,
      },
      YUE.music!,
      { modelDir: '/models/yue2', staging: '/staging', threads: 4 },
    );
    expect(run.output).toBe(path.join('/staging', MUSIC_OUTPUT_FILE));
    expect(run.semanticMaxTokens).toBe(2250);
    const args = run.args;
    const option = (flag: string, prefix: string) =>
      args
        .filter((_, i) => args[i - 1] === flag)
        .find((v) => v.startsWith(prefix));
    expect(args.slice(0, 4)).toEqual(['--task', 'gen', '--family', 'yue2']);
    expect(args[args.indexOf('--model') + 1]).toBe('/models/yue2');
    expect(args[args.indexOf('--threads') + 1]).toBe('4');
    expect(args[args.indexOf('--lyrics') + 1]).toBe('la la');
    expect(option('--request-option', 'style=')).toBe('style=upbeat pop');
    expect(option('--request-option', 'cot=')).toBe('cot=full');
    expect(option('--request-option', 'seed=')).toBe('seed=42');
    expect(option('--request-option', 'semantic_max_tokens=')).toBe(
      'semantic_max_tokens=2250',
    );
    // 上限不低于权重自带的下限：下限交给引擎的缺省
    expect(option('--request-option', 'semantic_min_tokens=')).toBeUndefined();
    expect(option('--request-option', 'num_inference_steps=')).toBeUndefined();
    // 相对于模型根，不是绝对路径：引擎拒绝绝对路径
    expect(option('--session-option', 'yue2.model_gguf=')).toBe(`yue2.model_gguf=${YUE.music!.files.model}`);
    expect(option('--session-option', 'yue2.vae_gguf=')).toBe(`yue2.vae_gguf=${YUE.music!.files.vae}`);
    expect(args[args.indexOf('--out-dir') + 1]).toBe('/staging');
    expect(args[args.indexOf('--out') + 1]).toBe(MUSIC_OUTPUT_FILE);
    expect(args).toContain('--log');
    expect(args.slice(-2)).toEqual(['--backend', 'best']);
    // 歌曲不用纯音乐适配器，给了也不交出去
    expect(args.some((a) => a.startsWith('yue2.ar_lora='))).toBe(false);
    expect(run.instrumentalAdapterMissing).toBe(false);
    expect(
      musicEngineRunOf({ ...musicSelfTestParameters(YUE.music!), mode: 'song', lyrics: 'la' }, YUE.music!, {
        modelDir: '/m',
        staging: '/s',
        threads: 1,
        instrumentalAdapter: '/lora/a.safetensors',
      }).args.some((a) => a.startsWith('yue2.ar_lora=')),
    ).toBe(false);

    const instrumental = musicEngineRunOf(
      { ...musicSelfTestParameters(YUE.music!), lyrics: 'ignored' as never },
      YUE.music!,
      {
        modelDir: '/m',
        staging: '/s',
        threads: 1,
        backend: 'metal',
        steps: MUSIC_SELF_TEST.steps,
      },
    );
    // YuE2 是按歌词唱的模型：空歌词照样补唱，纯音乐交给引擎的是段落标签
    expect(INSTRUMENTAL_LYRICS).toBe('[instrumental]');
    expect(instrumental.args[instrumental.args.indexOf('--lyrics') + 1]).toBe(
      INSTRUMENTAL_LYRICS,
    );
    // 适配器没装：照样生成，标出来给任务记警告
    expect(instrumental.instrumentalAdapterMissing).toBe(true);
    expect(instrumental.args.some((a) => a.startsWith('yue2.ar_lora='))).toBe(false);
    expect(instrumental.args).toContain(
      `num_inference_steps=${MUSIC_SELF_TEST.steps}`,
    );
    expect(instrumental.args.slice(-2)).toEqual(['--backend', 'metal']);
    expect(instrumental.semanticMaxTokens).toBe(
      MUSIC_SELF_TEST.maxDurationSec * 25,
    );
    // 自检的 8 秒正好是下限
    expect(instrumental.semanticMaxTokens).toBe(YUE2_SEMANTIC_MIN_TOKENS);
    expect(instrumental.args.some((a) => a.startsWith('semantic_min_tokens='))).toBe(false);
  });

  it('纯音乐装了适配器：作为会话选项 ar_lora 交给引擎（绝对路径），编排 melody 换成适配器学过的 full，off 与 full 不变', () => {
    const adapter = path.join('/models', 'Mothersuperior', 'YuE2-instrumental-cot-full-loras', YUE2_INSTRUMENTAL_ADAPTER_FILE);
    const runOf = (planning: 'off' | 'melody' | 'full') =>
      musicEngineRunOf({ ...musicSelfTestParameters(YUE.music!), planning }, YUE.music!, {
        modelDir: '/m',
        staging: '/s',
        threads: 1,
        instrumentalAdapter: adapter,
      });
    const cot = (args: string[]) => args.find((a) => a.startsWith('cot='));
    for (const [planning, expected] of [
      ['off', 'cot=off'],
      ['melody', 'cot=full'],
      ['full', 'cot=full'],
    ] as const) {
      const run = runOf(planning);
      expect(cot(run.args), planning).toBe(expected);
      expect(run.instrumentalAdapterMissing).toBe(false);
      expect(run.args[run.args.indexOf('--lyrics') + 1]).toBe(INSTRUMENTAL_LYRICS);
      const lora = run.args.indexOf(`yue2.ar_lora=${adapter}`);
      expect(lora).toBeGreaterThan(0);
      expect(run.args[lora - 1]).toBe('--session-option');
    }
    // 没有适配器时编排照冻结的
    expect(
      cot(musicEngineRunOf({ ...musicSelfTestParameters(YUE.music!), planning: 'melody' }, YUE.music!, { modelDir: '/m', staging: '/s', threads: 1 }).args),
    ).toBe('cot=melody');
    // 模型族没登记适配器：不交、也不算缺
    const { instrumentalAdapter: _none, ...noAdapter } = YUE.music!;
    const plain = musicEngineRunOf({ ...musicSelfTestParameters(YUE.music!), planning: 'melody' }, noAdapter, {
      modelDir: '/m',
      staging: '/s',
      threads: 1,
      instrumentalAdapter: adapter,
    });
    expect(plain.args.some((a) => a.startsWith('yue2.ar_lora='))).toBe(false);
    expect(cot(plain.args)).toBe('cot=melody');
    expect(plain.instrumentalAdapterMissing).toBe(false);
  });

  it('时长上限短于权重的语义 token 下限（8 秒）时同时降低下限，引擎才接受（下限不能大于上限）', () => {
    expect(YUE.music!.semanticMinTokens).toBe(YUE2_SEMANTIC_MIN_TOKENS);
    const tokenOptions = (maxDurationSec: number) =>
      musicEngineRunOf(
        { ...musicSelfTestParameters(YUE.music!), maxDurationSec },
        YUE.music!,
        { modelDir: '/m', staging: '/s', threads: 1 },
      ).args.filter((a) => a.startsWith('semantic_'));
    expect(tokenOptions(5)).toEqual(['semantic_max_tokens=125', 'semantic_min_tokens=125']);
    expect(tokenOptions(7.9)).toEqual(['semantic_max_tokens=198', 'semantic_min_tokens=198']);
    expect(tokenOptions(0.01)).toEqual(['semantic_max_tokens=1', 'semantic_min_tokens=1']);
    expect(tokenOptions(8)).toEqual(['semantic_max_tokens=200']);
    expect(tokenOptions(10)).toEqual(['semantic_max_tokens=250']);
  });

  it('环境变量名固定', () => {
    expect(AUDIO_CPP_CLI_ENV).toBe('BAOCUT_AUDIOCPP_CLI');
  });
});

describe('提交时的检查', () => {
  const model = (extra: Partial<MusicModelInfo> = {}): MusicModelInfo => ({
    ...localMusicModelInfo(YUE, status, true, '/opt/audiocpp_cli'),
    ...extra,
  });
  const choice = (
    info: MusicModelInfo = model(),
  ): ModelChoice<'generateMusic'> => ({
    capability: 'generateMusic',
    providerId: 'local',
    modelId: info.modelId,
    kind: 'local',
    label: info.label,
    source: 'user-default',
    model: info,
  });
  const base: GenerateMusicRequest = {
    mode: 'instrumental',
    style: 'calm piano',
  };
  const reject = (request: GenerateMusicRequest, info?: MusicModelInfo) => {
    try {
      musicParameters(choice(info), request, 1);
    } catch (error) {
      expect(error).toBeInstanceOf(RpcError);
      return (error as RpcError).code;
    }
    throw new Error('expected a rejection');
  };

  it('uses ACE Music duration and planning limits for native instrumental and lyric generation', () => {
    const info = localMusicModelInfo(ACE, status, true, '/opt/audiocpp_cli');
    expect(info).toMatchObject({
      minDurationSec: 0.08, maxDurationSec: 600, defaultDurationSec: 30,
      local: { family: 'ace_music', sampleRate: 48_000, planning: { options: ['off', 'full'], default: 'off' }, steps: { default: 15 } },
    });
    const plan = (request: GenerateMusicRequest) => musicEngineRunOf(musicParameters(choice(info), request, 4294967295), ACE.music, {
      modelDir: '/models/ACE Music', staging: '/staging', threads: 4, instrumentalAdapter: '/unexpected/adapter',
    });
    const instrumental = plan(base);
    expect(instrumental).toMatchObject({ semanticMaxTokens: null, instrumentalAdapterMissing: false });
    expect(instrumental.args).toEqual([
      '--task', 'gen', '--family', 'ace_music', '--model', path.join('/models/ACE Music', ACE.music.files.model),
      '--threads', '4', '--text', base.style, '--seed', '4294967295',
      '--request-option', 'duration_sec=30', '--request-option', 'generate_score=false',
      '--session-option', 'decoder_tile_frames=64',
      '--out-dir', '/staging', '--out', 'music.wav', '--log', '--backend', 'best',
    ]);
    const lyrics = '[Verse]\nÁgua e sol\n光と風';
    const song = plan({ ...base, mode: 'song', lyrics, planning: 'full', targetDurationSec: 28.5, maxDurationSec: 40, steps: 24 });
    expect(song.args).toEqual(expect.arrayContaining(['duration_sec=28.5', 'generate_score=true', `lyrics=${lyrics}`, 'num_inference_steps=24']));
    expect(plan({ ...base, maxDurationSec: 600 }).args).toContain('duration_sec=600');
    const minimum = plan({ ...base, targetDurationSec: 0.08 }).args.find((a) => a.startsWith('duration_sec='));
    const seconds = Math.fround(Number(minimum?.split('=')[1]));
    expect(seconds).toBeGreaterThanOrEqual(0.08);
    expect(Math.floor(seconds * 25)).toBe(2);
    for (const extra of [{ planning: 'melody' as const }, { maxDurationSec: 601 }, { targetDurationSec: 0.07 }, { maxDurationSec: 0.05 }]) {
      expect(reject({ ...base, ...extra }, info)).toBe('invalid-request');
    }
  });

  it('纯音乐不带歌词：时长缺省取模型的默认值，编排取模型默认，格式 wav，seed 是调用方冻结的', () => {
    expect(musicParameters(choice(), base, 99)).toEqual({
      capability: 'generateMusic',
      mode: 'instrumental',
      style: 'calm piano',
      lyrics: null,
      targetDurationSec: null,
      maxDurationSec: 120,
      planning: 'melody',
      format: 'wav',
      seed: 99,
    });
  });

  it('歌曲要歌词；给了目标时长没给上限时上限等于目标；步数在范围内才进冻结参数', () => {
    const song = musicParameters(
      choice(),
      {
        mode: 'song',
        style: 's',
        lyrics: 'verse',
        targetDurationSec: 45,
        planning: 'off',
        steps: 8,
      },
      3,
    );
    expect(song).toMatchObject({
      mode: 'song',
      lyrics: 'verse',
      targetDurationSec: 45,
      maxDurationSec: 45,
      planning: 'off',
      steps: 8,
    });
    expect(reject({ mode: 'song', style: 's' })).toBe('invalid-request');
    expect(reject({ mode: 'song', style: 's', lyrics: '   ' })).toBe(
      'invalid-request',
    );
    expect(reject({ ...base, lyrics: 'x' })).toBe('invalid-request');
    expect(reject({ ...base, steps: 0 })).toBe('invalid-request');
    expect(reject({ ...base, steps: 7.5 })).toBe('invalid-request');
  });

  it('风格空或超长、歌词超长、时长出范围或目标超过上限、不支持的模式或编排、格式不对：拒绝', () => {
    expect(reject({ ...base, style: '  ' })).toBe('invalid-request');
    expect(reject({ ...base, style: 'x'.repeat(2001) })).toBe(
      'invalid-request',
    );
    expect(reject({ mode: 'song', style: 's', lyrics: 'x'.repeat(4001) })).toBe(
      'invalid-request',
    );
    expect(reject({ ...base, maxDurationSec: 301 })).toBe('invalid-request');
    expect(reject({ ...base, maxDurationSec: 0 })).toBe('invalid-request');
    expect(
      reject({ ...base, targetDurationSec: 100, maxDurationSec: 50 }),
    ).toBe('invalid-request');
    expect(
      reject(
        { ...base, planning: 'full' },
        model({
          local: {
            ...model().local!,
            planning: { options: ['off'], default: 'off' },
          },
        }),
      ),
    ).toBe('invalid-request');
    expect(
      reject(
        { mode: 'song', style: 's', lyrics: 'l' },
        model({ modes: ['instrumental'] }),
      ),
    ).toBe('invalid-request');
    expect(reject({ ...base, format: 'mp3' })).toBe('invalid-request');
  });
});

describe('GroovaMusic（Model Worker 执行）', () => {
  const profile = GROOVA.music;

  it('只登记给 Apple Silicon：一个 music 组件、没有引擎；只写歌、长度是上限；许可只限学术研究', () => {
    expect(BUNDLES).toContain(GROOVA);
    expect(GROOVA).toMatchObject({ capability: 'music', backend: 'mlx', device: 'metal', label: 'GroovaMusic' });
    expect(Object.keys(GROOVA.components)).toEqual(['music']);
    expect(isAudioCppMusic(profile)).toBe(false);
    expect(isAudioCppMusic(YUE.music!)).toBe(true);
    expect(profile).toMatchObject({ modes: ['song'], limitOnly: true, maxDurationSec: 400, planning: { options: ['off', 'full'], default: 'off' } });
    expect(GROOVA.license).toMatchObject({ commercialUse: false, academicOnly: true });
    expect(GROOVA.license.summary).toBeTruthy();
    // 16 GB 的 Mac 给 GPU 的估计是内存的三分之二，要放得下。
    expect(profile.peakBytes).toBeLessThan((16 * GiB * 2) / 3);
  });

  it('内置清单：权重、分词器、配置与许可证，都有 sha256 与大小，估计字节等于大小之和', () => {
    const source = GROOVA.components.music;
    const manifest = repoManifestFor(source.repo, source.revision)!;
    for (const file of manifest.files) {
      expect(file.sha256, file.path).toMatch(/^[0-9a-f]{64}$/);
      expect(file.size, file.path).toBeGreaterThan(0);
    }
    expect(manifest.estimatedBytes).toBe(manifest.files.reduce((sum, file) => sum + file.size!, 0));
    expect(manifest.files.map((f) => f.path)).toEqual(expect.arrayContaining(['groova/model.safetensors', 'msvae/model.safetensors', 'LICENSE.txt']));
  });

  it('模型描述：没有引擎，装好就可用；不收目标时长，提示要等多久', () => {
    const info = localMusicModelInfo(GROOVA, status, true, null);
    expect(info).toMatchObject({ available: true, modes: ['song'], maxDurationSec: 400, acceptsTargetDuration: false, local: { engine: null, sampleRate: 48_000 } });
    expect(info.notes).toBeTruthy();
    expect(info.notes).not.toBe(localMusicModelInfo(YUE, { ...status, components: [] }, true, '/e').notes);
  });

  it('提交时检查：目标时长与纯音乐都拒绝；冻结后换成 Worker 的参数', () => {
    const info = localMusicModelInfo(GROOVA, status, true, null);
    const pick: ModelChoice<'generateMusic'> = {
      capability: 'generateMusic',
      providerId: 'local',
      modelId: info.modelId,
      kind: 'local',
      label: info.label,
      source: 'user-default',
      model: info,
    };
    const base: GenerateMusicRequest = { mode: 'song', style: 'folk', lyrics: '[verse]\nhi' };
    const freeze = (request: GenerateMusicRequest) => musicParameters(pick, request, 5);
    expect(() => freeze({ ...base, targetDurationSec: 60 })).toThrow(RpcError);
    expect(() => freeze({ ...base, mode: 'instrumental', lyrics: undefined })).toThrow(RpcError);
    expect(freeze(base)).toMatchObject({ targetDurationSec: null, maxDurationSec: 400, planning: 'off' });
    const frozen = freeze({ ...base, maxDurationSec: 90, planning: 'full' });
    expect(musicRunOf(frozen, 4)).toEqual({ style: 'folk', lyrics: '[verse]\nhi', maxDurationSec: 90, planning: 'full', steps: 4, seed: 5 });
    expect(musicRunOf({ ...frozen, steps: 20 }, 4).steps).toBe(20);
  });
});

describe('自检', () => {
  it('固定输入：几秒纯音乐、不编排、少步数、固定 seed；冻结参数与正式提交同形', () => {
    expect(MUSIC_SELF_TEST).toMatchObject({
      mode: 'instrumental',
      maxDurationSec: 8,
      seed: 7,
      steps: 4,
    });
    expect(musicSelfTestParameters(YUE.music!)).toEqual({
      capability: 'generateMusic',
      mode: 'instrumental',
      style: MUSIC_SELF_TEST.style,
      lyrics: null,
      targetDurationSec: null,
      maxDurationSec: 8,
      planning: 'off',
      format: 'wav',
      seed: 7,
    });
    // 只写歌的模型换成一句歌词，别的不变。
    expect(musicSelfTestParameters(GROOVA.music)).toMatchObject({ mode: 'song', lyrics: MUSIC_SELF_TEST.lyrics, maxDurationSec: 8, seed: 7 });
  });

  it('判定与语音合成同一套：有声的 WAV 通过并给出时长与采样率；不是 WAV、静音不通过', () => {
    const ok = musicSelfTestVerdict(wav({ seconds: 2, rate: 44_100 }));
    expect(ok).toMatchObject({ passed: true, wav: { sampleRate: 44_100 } });
    expect(
      (ok as { wav: { durationSec: number } }).wav.durationSec,
    ).toBeCloseTo(2, 2);
    expect(musicSelfTestVerdict(Buffer.from('not a wav'))).toMatchObject({
      passed: false,
    });
    expect(
      musicSelfTestVerdict(wav({ seconds: 2, sample: () => 0 })),
    ).toMatchObject({ passed: false });
  });
});

/** 在模型目录里写一个合成的仓库：几个小文件和与之相符的清单。 */
async function writeRepo(
  root: string,
  repo: string,
  revision: string,
  files: Record<string, string>,
): Promise<void> {
  const dir = path.join(root, ...repo.split('/'));
  await fs.mkdir(dir, { recursive: true });
  const entries = [];
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, name), content);
    entries.push({
      path: name,
      size: Buffer.byteLength(content),
      sha256: crypto.createHash('sha256').update(content).digest('hex'),
      source_verified: true,
    });
  }
  await fs.writeFile(
    path.join(dir, MANIFEST_FILE),
    JSON.stringify({
      format_version: 1,
      repo,
      revision,
      source: 'https://huggingface.co',
      files: entries,
    }),
  );
}

/** 合成一段 16 位单声道 WAV：`sample(i)` 是 -1..1 的样本。 */
function wav(options: {
  seconds: number;
  rate?: number;
  sample?: (i: number) => number;
}): Buffer {
  const {
    seconds,
    rate = 24_000,
    sample = (i) => Math.sin(i / 10) * 0.25,
  } = options;
  const frames = Math.round(seconds * rate);
  const data = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++)
    data.writeInt16LE(Math.round(sample(i) * 32_767), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
