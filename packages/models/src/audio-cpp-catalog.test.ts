import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PACKAGES,
  addableFamilies,
  catalogBundle,
  catalogFamily,
  customFamilies,
  genericSpeechProfile,
  idleReason,
  localFileBundle,
  localVariant,
  packageAddable,
  packageFamily,
  partsOf,
  repoFileBundle,
} from './audio-cpp-catalog.ts';
import { AUDIO_CPP_CATALOG_DATA } from './audio-cpp-catalog.data.ts';
import { BUNDLES, type AudioCppMusicBundleProfile, type BundleDefinition } from './bundle-registry.ts';
import { ESPEAK_COMPONENT, ESPEAK_NAME, ESPEAK_RELEASE } from './espeak-component.ts';
import { repoManifestFor } from './repo-manifests.ts';
import type { SpeechParameters } from './generation-options.ts';
import { isAudioCppMusic } from './local-music.ts';
import { audioCppSpeechRequestOf } from './local-speech.ts';

// 有 eSpeak NG 包的平台与没有的平台各看一遍；其余的断言不分平台，用前者。
const MAC = 'darwin-arm64';
const OTHER = 'win32-x64';
const ESPEAK_ONLY = ['inflect_v2', 'kale_tts', 'kitten_tts', 'piper_tts', 'sanotts', 'zipvoice'];

/** 目录加的音乐模型都由 audio.cpp 执行。 */
function audioCppMusic(definition: BundleDefinition): AudioCppMusicBundleProfile {
  const music = definition.music;
  if (!music || !isAudioCppMusic(music)) throw new Error(`${definition.bundleId} is not an audio.cpp music bundle`);
  return music;
}

const families = addableFamilies(new Set(), MAC);
const addable = families.flatMap((f) => f.packages.filter((p) => p.state === null).map((p) => ({ family: f, pkg: p })));

describe('audio.cpp 模型目录', () => {
  it('分组：合成、YuE2 与两种人声 / 背景分离能加，别的音乐模型、识别、分离与其余任务暂时用不上，各有原因', () => {
    expect(families.filter((f) => f.group === 'music').map((f) => f.family)).toEqual(['ace_music', 'yue2']);
    expect(families.filter((f) => f.group === 'sep').map((f) => f.family).sort()).toEqual(['htdemucs', 'mel_band_roformer']);
    const reasons = new Set(families.filter((f) => f.group === 'idle').map((f) => f.idle));
    expect([...reasons].sort()).toEqual([
      'engine-cpu',
      'engine-route',
      'music-request',
      'other',
      'recognize',
      'recognize-builtin',
      'separate-slow',
      'separate-speakers',
      'separate-stems',
    ]);
    // 有内置识别模型包的族（Cohere Transcribe 2）另有一句：在本地语音识别里下载，别的精度不单独添加。
    expect(idleReason(catalogFamily('cohere_asr2')!)).toBe('recognize-builtin');
    expect(idleReason(catalogFamily('cohere_asr')!)).toBe('recognize');
    expect(idleReason(catalogFamily('bs_roformer')!)).toBe('separate-slow');
    expect(idleReason(catalogFamily('htdemucs_6stems')!)).toBe('separate-stems');
    expect(idleReason(catalogFamily('mossformer2')!)).toBe('separate-speakers');
    expect(idleReason(catalogFamily('tf_gridnet')!)).toBe('separate-speakers');
    expect(idleReason(catalogFamily('dialogue_sidon2')!)).toBe('separate-speakers');
    // 三轨（人声、音乐、音效）与 12 种乐器各一轨：不是人声与背景，也不是「6 轨」那句。
    expect(idleReason(catalogFamily('dbs')!)).toBe('other');
    expect(idleReason(catalogFamily('deformer')!)).toBe('other');
    expect(idleReason(catalogFamily('moss_voicegen')!)).toBe('engine-route');
    // 引擎只肯用 CPU 跑它，合成服务按 GPU 后端起。
    expect(idleReason(catalogFamily('chotu_tts')!)).toBe('engine-cpu');
    expect(catalogBundle('chotu_tts_v0_3_f32')).toBeNull();
    expect(families.filter((f) => f.group === 'idle').every((f) => f.packages.length === 0)).toBe(true);
    expect(families.filter((f) => f.group === 'tts').length).toBeGreaterThan(40);
  });

  it('不列的族：目录数据里有，但列表、自己指定的文件与登记都当没有它们', () => {
    const file = { path: '/a/v.gguf', size: 9 };
    for (const name of ['mesm_tts', 'neutts_mini', 'voxtream3']) {
      const raw = AUDIO_CPP_CATALOG_DATA.families.find((f) => f.family === name)!;
      expect(raw.group, name).toBe('tts');
      for (const platformKey of [MAC, OTHER]) {
        expect(addableFamilies(new Set(), platformKey).map((f) => f.family)).not.toContain(name);
        expect(customFamilies(platformKey).map((f) => f.family)).not.toContain(name);
        expect(catalogFamily(name, platformKey)).toBeNull();
        expect(localFileBundle({ family: name, ...file, label: 'v' }, 'custom-1@audio-cpp', platformKey)).toBeNull();
        expect(
          repoFileBundle({ family: name, repo: 'a/b', revision: 'c'.repeat(40), path: 'v.gguf', size: 9, sha256: 'd'.repeat(64), label: 'v' }, 'custom-2@audio-cpp', platformKey),
        ).toBeNull();
        for (const pkg of raw.packages) expect(catalogBundle(pkg.id, platformKey), pkg.id).toBeNull();
      }
      for (const pkg of raw.packages) expect(packageFamily(pkg.id), pkg.id).toBeNull();
    }
    // 同一个发布者的 NeuTTS-2E 照旧能加；它的许可以发布者现在写的为准，不是上游那张表里的旧许可。
    expect(idleReason(catalogFamily('neutts')!)).toBeNull();
    expect(catalogFamily('neutts')!.license).toMatchObject({ name: 'Apache-2.0', commercial: 'yes' });
  });

  it('内置的包指向登记的模型包，不能再加', () => {
    const ids = new Set(BUNDLES.map((b) => b.bundleId));
    for (const [pkg, bundleId] of Object.entries(BUILTIN_PACKAGES)) {
      expect(ids.has(bundleId), bundleId).toBe(true);
      expect(catalogBundle(pkg)).toBeNull();
    }
    const yue = families.find((f) => f.family === 'yue2')!;
    expect(yue.packages.find((p) => p.id === 'yue2_main_q8_0')).toMatchObject({ state: 'builtin', bundleId: 'yue2-3b@audio-cpp-q8' });
    expect(addableFamilies(new Set(['yue2-main-bf16@audio-cpp'])).find((f) => f.family === 'yue2')!.packages.find((p) => p.id === 'yue2_main_bf16')!.state).toBe('added');
  });

  // ModelScope 只给 master，按内置清单的 sha256 核对；内置清单落后于目录（重新生成时取的上游提交）就装不上（#144）。
  // 目录按上游仓库此刻的提交取记录；内置的包可以钉在更早的提交上，只要文件逐个相同（换提交会让已装的模型包对不上版本、要重新核对）。
  it('内置的包与目录同一个上游仓库：目录列的文件（连同配件）在内置清单里路径、大小与 sha256 都一样', () => {
    for (const [pkgId, bundleId] of Object.entries(BUILTIN_PACKAGES)) {
      const family = packageFamily(pkgId)!;
      const pkg = family.packages.find((p) => p.id === pkgId)!;
      const [source] = Object.values(BUNDLES.find((b) => b.bundleId === bundleId)!.components);
      const manifest = repoManifestFor(source!.repo, source!.revision);
      expect(manifest, `${bundleId}（${source!.repo}@${source!.revision}）`).not.toBeNull();
      expect(manifest!.sourceRepo ?? manifest!.repo, pkgId).toBe(pkg.repo);
      const builtin = new Map(manifest!.files.map((f) => [f.path, f]));
      for (const file of [pkg, ...partsOf(family, pkg)].flatMap((p) => p.files)) {
        expect(builtin.get(file.path), `${pkgId}: ${file.path}`).toEqual(file);
      }
    }
  });

  it('每个能加的包都变成一个模型包：ID 不与内置的重名，清单的大小与目录给的一致，带完整的 sha256', () => {
    const builtin = new Set(BUNDLES.map((b) => b.bundleId));
    const seen = new Set<string>();
    for (const { pkg } of addable) {
      const bundle = catalogBundle(pkg.id, MAC)!;
      expect(bundle, pkg.id).not.toBeNull();
      const id = bundle.definition.bundleId;
      expect(id).toBe(pkg.bundleId);
      expect(builtin.has(id) || seen.has(id), id).toBe(false);
      seen.add(id);
      const espeak = pkg.parts.includes(ESPEAK_NAME) ? ESPEAK_RELEASE.assets[MAC]!.size : 0;
      expect(bundle.manifest!.estimatedBytes + espeak).toBe(pkg.bytes);
      expect(bundle.manifest!.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256 ?? '') && (f.size ?? 0) > 0)).toBe(true);
      expect(bundle.info).toMatchObject({ kind: 'catalog', source: pkg.id });
      expect(bundle.definition.backend).toBe('audio-cpp');
    }
  });

  it('maps ACE Music precision variants to self-contained GGUFs with the same license and no YuE2 adapter', () => {
    const ace = families.find((f) => f.family === 'ace_music')!;
    expect(ace.packages.find((p) => p.id === 'ace_music_v1_flash_q8_0')).toMatchObject({
      state: 'builtin', bundleId: 'ace-music-v1-flash@audio-cpp-q8',
    });
    for (const precision of ['q4_0', 'f16']) {
      const { definition, manifest } = catalogBundle(`ace_music_v1_flash_${precision}`)!;
      expect(definition.music).toMatchObject({ family: 'ace_music', files: { model: `ace-music-v1-flash-${precision}.gguf` } });
      expect(Object.keys(definition.components)).toEqual(['music']);
      expect(definition.license).toEqual(ace.license);
      expect(manifest!.files.map((f) => f.path)).toEqual([audioCppMusic(definition).files.model, 'LICENSE', 'LICENSE-py3langid', 'NOTICE']);
    }
  });

  it('YuE2 别的精度带上 VAE，权重文件换成这个包的', () => {
    const bundle = catalogBundle('yue2_main_bf16')!;
    expect(bundle.definition.capability).toBe('music');
    expect(bundle.definition.license).toMatchObject({ name: 'CC-BY-NC-4.0', commercialUse: false });
    expect(bundle.manifest!.files.map((f) => f.path).some((p) => /vae/i.test(p))).toBe(true);
    expect(audioCppMusic(bundle.definition).files.model).toMatch(/bf16/i);
    const profile = bundle.definition.music!;
    expect(profile.family === 'yue2' && bundle.manifest!.files.some((f) => f.path === profile.files.vae)).toBe(true);
  });

  it('分离的包：交给引擎那个 GGUF，人声与背景按族对上引擎写出的各轨，不经 Model Worker', () => {
    const sep = addable.filter(({ family }) => family.group === 'sep');
    expect(sep.length).toBeGreaterThanOrEqual(2);
    for (const { family, pkg } of sep) {
      const { definition, manifest } = catalogBundle(pkg.id)!;
      expect(definition).toMatchObject({ capability: 'separate', backend: 'audio-cpp' });
      expect(Object.keys(definition.components)).toEqual(['separator']);
      expect(manifest!.files.map((f) => f.path)).toContain(definition.separation!.file);
      expect(definition.separation!.file).toMatch(/\.gguf$/);
      expect(definition.separation!.family).toBe(family.family);
      expect(definition.separation!.vocals).toEqual(['vocals']);
      expect(definition.separation!.background).toEqual(family.family === 'htdemucs' ? ['drums', 'bass', 'other'] : ['instrumental']);
      expect(definition.separation!.peakBytes).toBeGreaterThan(0);
    }
  });

  it('一个文件的包交给引擎那个文件，多个文件的交给包的根目录', () => {
    const one = addable.find(({ family, pkg }) => family.group === 'tts' && catalogBundle(pkg.id)!.manifest!.files.length === 1)!;
    const single = catalogBundle(one.pkg.id)!;
    expect(single.definition.speech!.engine.file).toBe(single.manifest!.files[0]!.path);
    const multi = catalogBundle('pocket_tts_german_q8_0') ?? null;
    if (multi && multi.manifest!.files.length > 1) expect(multi.definition.speech!.engine.file).not.toMatch(/\.gguf$/);
  });

  it('许可：可商用 true，不可商用 false，有条件或不明 null', () => {
    const values = new Set(families.map((f) => f.license.commercialUse));
    expect(values).toEqual(new Set([true, false, null]));
    expect(families.find((f) => f.family === 'yue2')!.license.commercialUse).toBe(false);
    for (const f of families) expect(f.license.summary.length).toBeGreaterThan(0);
  });

  it('合成特性按规格：说话人、克隆、描述与只发规格里的请求参数', () => {
    for (const { family } of addable) {
      const fam = catalogFamily(family.family)!;
      if (fam.group !== 'tts') continue;
      const profile = genericSpeechProfile(fam, 'x.gguf', 1);
      expect(profile.engine.options).toEqual(fam.request.options);
      expect(profile.voiceModes[0]).toBe('preset');
      if (profile.presets === 'model') expect(profile.speakers!.length).toBeGreaterThan(0);
      expect(profile.voiceModes.includes('clone')).toBe(fam.traits.clone === true);
      if (profile.voiceModes.includes('describe')) expect(fam.request.options).toContain('instruct');
    }
  });

  it('没有 eSpeak NG 包的平台：Kokoro 只列中文与中文说话人，不带组件', () => {
    const shown = addableFamilies(new Set(), OTHER).find((f) => f.family === 'kokoro_tts')!;
    expect(shown).toMatchObject({ group: 'tts', languages: ['zh'], traits: { voices: 8 } });
    const { definition } = catalogBundle('kokoro_82m_q8_0', OTHER)!;
    expect(definition.speech).toMatchObject({ languages: ['zh'], presets: 'model' });
    expect(definition.speech!.engine.espeak).toBeUndefined();
    expect(Object.keys(definition.components)).toEqual(['tts']);
    expect(definition.speech!.speakers).toEqual(['zf_xiaobei', 'zf_xiaoni', 'zf_xiaoxiao', 'zf_xiaoyi', 'zm_yunjian', 'zm_yunxi', 'zm_yunxia', 'zm_yunyang']);
    const own = localFileBundle({ family: 'kokoro_tts', path: '/a/k.gguf', size: 9, label: 'k' }, 'custom-7@audio-cpp', OTHER)!;
    expect(own.definition.speech!.speakers).toHaveLength(8);
  });

  it('有 eSpeak NG 包的平台：Kokoro 多出实测过的语言，说话人各念一种，中文排第一；组件可选、经环境变量给', () => {
    const shown = families.find((f) => f.family === 'kokoro_tts')!;
    expect(shown).toMatchObject({ group: 'tts', languages: ['zh', 'en', 'es', 'fr', 'it', 'pt'], traits: { voices: 45 } });
    const { definition } = catalogBundle('kokoro_82m_q8_0', MAC)!;
    const speech = definition.speech!;
    expect(speech).toMatchObject({ languages: ['zh', 'en', 'es', 'fr', 'it', 'pt'], languagesWithoutEspeak: ['zh'], engine: { espeak: 'env' } });
    // 按说话人定语言，不发 `language`：不一致时引擎会拒绝。
    expect(speech.engine.languages).toBeUndefined();
    expect(speech.speakers![0]).toBe('zf_xiaobei');
    expect(speech.speakerLanguages).toMatchObject({ zf_xiaobei: 'zh', af_heart: 'en', bm_george: 'en', ef_dora: 'es', ff_siwis: 'fr', if_sara: 'it', pf_dora: 'pt' });
    expect(Object.keys(speech.speakerLanguages!)).toEqual(speech.speakers);
    // 日语要 GGUF 没带的 UniDic；印地语没有核对过。
    expect(speech.speakers!.filter((v) => /^[jh]/.test(v))).toEqual([]);
    expect(definition.components['espeak-ng']).toMatchObject({ family: 'espeak-ng', optional: true });
    // 可选的组件不算进大小：没有它也能用。
    expect(shown.packages.find((p) => p.id === 'kokoro_82m_q8_0')!.parts).toEqual([]);
  });

  it('要 eSpeak NG 的族：有它的包时能加实测过的包，组件是必需的；没有时整族用不上', () => {
    const packages = (platformKey: string) =>
      Object.fromEntries(
        addableFamilies(new Set(), platformKey)
          .filter((f) => ESPEAK_ONLY.includes(f.family))
          .map((f) => [f.family, f.idle ?? f.packages.map((p) => `${p.id}${p.default ? ' *' : ''} ${f.languages.join('+')}`).join()]),
      );
    expect(packages(MAC)).toEqual({
      inflect_v2: 'inflect_micro_v2_orig * en',
      kale_tts: 'kale_tts_1_nano_f32 * en',
      kitten_tts: 'kitten_tts_mini_0_8_orig * en',
      piper_tts: 'piper_lessac_medium_orig * en',
      sanotts: 'sanotts_heart_nano_orig * en',
      zipvoice: 'zipvoice_distill_q8_0 * zh+en',
    });
    expect(packages(OTHER)).toEqual(Object.fromEntries(ESPEAK_ONLY.map((f) => [f, 'engine-espeak'])));

    const kitten = catalogBundle('kitten_tts_mini_0_8_orig', MAC)!.definition;
    expect(kitten.components['espeak-ng']).toEqual(ESPEAK_COMPONENT);
    expect(kitten.speech).toMatchObject({ speakers: ['Bella', 'Jasper', 'Luna', 'Bruno', 'Rosie', 'Hugo', 'Kiki', 'Leo'], engine: { espeak: 'session' } });
    expect(kitten.speech!.engine.languages).toBeUndefined();
    const zip = catalogBundle('zipvoice_distill_q8_0', MAC)!.definition.speech!;
    // 没有原文引擎就报错；`language` 会被它当成念英文用的 eSpeak 声音，不发。
    expect(zip.reference).toMatchObject({ acceptsTranscript: true, requiresTranscript: true });
    expect(zip.engine.languages).toBeUndefined();
    // 不靠它的模型不带。
    expect(catalogBundle('yue2_main_bf16', MAC)!.definition.components['espeak-ng']).toBeUndefined();
    expect(idleReason(catalogFamily('kitten_tts2')!, OTHER)).toBeNull();
  });

  it('要 eSpeak NG 的族：没实测的包与自己指定的文件不能新加，以前加过的条目照样能登记', () => {
    for (const family of ESPEAK_ONLY) {
      expect(customFamilies(MAC).map((f) => f.family)).not.toContain(family);
      expect(customFamilies(OTHER).map((f) => f.family)).not.toContain(family);
      for (const platformKey of [MAC, OTHER]) {
        for (const pkg of catalogFamily(family, platformKey)!.packages) {
          expect(catalogBundle(pkg.id, platformKey)?.info, `${pkg.id} ${platformKey}`).toMatchObject({ kind: 'catalog', family });
        }
        const own = localFileBundle({ family, path: '/a/v.gguf', size: 9, label: 'v' }, 'custom-8@audio-cpp', platformKey)!;
        expect(own.info).toMatchObject({ family });
        expect(own.definition.components['espeak-ng'] !== undefined, `${family} ${platformKey}`).toBe(platformKey === MAC);
      }
    }
    const sano = packageFamily('sanotts_de_orig')!;
    expect(sano.packages.filter((p) => packageAddable(sano, p)).map((p) => p.id)).toEqual(['sanotts_heart_nano_orig']);
    // 规格按族列语言：每个语言包只会自己那种，名字不是语言的都是英语。
    expect(catalogBundle('sanotts_de_orig', MAC)!.definition.speech!.languages).toEqual(['de']);
    expect(catalogBundle('sanotts_amy_orig', MAC)!.definition.speech!.languages).toEqual(['en']);
    // 从来没能加过的族照旧登记不了。
    expect(localFileBundle({ family: 'chotu_tts', path: '/a/v.gguf', size: 9, label: 'v' }, 'custom-9@audio-cpp')).toBeNull();
  });

  it('自己指定的文件只能按能加的合成与分离模型族加，许可待核实', () => {
    expect(customFamilies().every((f) => (f.group === 'tts' || f.group === 'sep') && idleReason(f) === null)).toBe(true);
    expect(customFamilies().filter((f) => f.group === 'sep').map((f) => f.family).sort()).toEqual(['htdemucs', 'mel_band_roformer']);
    const sep = localFileBundle({ family: 'mel_band_roformer', path: '/a/b/m.gguf', size: 9, label: 'm' }, 'custom-4@audio-cpp')!;
    expect(sep.definition).toMatchObject({ capability: 'separate', separation: { family: 'mel_band_roformer', file: 'm.gguf', background: ['instrumental'] } });
    expect(sep.definition.components.separator).toMatchObject({ revision: 'local', local: { path: '/a/b/m.gguf', size: 9 } });
    expect(localFileBundle({ family: 'bs_roformer', path: '/a.gguf', size: 1, label: 'a' }, 'custom-5@audio-cpp')).toBeNull();
    const repo = repoFileBundle({ family: 'qwen3_tts', repo: 'me/voice', revision: 'a'.repeat(40), path: 'v.gguf', size: 9, sha256: 'b'.repeat(64), label: 'v' }, 'custom-1@audio-cpp')!;
    expect(repo.definition.license!.commercialUse).toBeNull();
    expect(repo.manifest).toMatchObject({ sourceRepo: 'me/voice', files: [{ path: 'v.gguf', size: 9 }] });
    expect(repo.info).toEqual({ kind: 'repo-file', family: 'qwen3_tts', familyName: catalogFamily('qwen3_tts')!.name, source: 'me/voice/v.gguf' });
    const local = localFileBundle({ family: 'qwen3_tts', path: '/a/b/v.gguf', size: 9, label: 'v' }, 'custom-2@audio-cpp')!;
    expect(local.manifest).toBeNull();
    expect(local.definition.components.tts).toMatchObject({ revision: 'local', local: { path: '/a/b/v.gguf', size: 9 } });
    expect(local.definition.speech!.engine.file).toBe('v.gguf');
    expect(localFileBundle({ family: 'yue2', path: '/a.gguf', size: 1, label: 'a' }, 'custom-3@audio-cpp')).toBeNull();
  });

  it('内置模型的别的精度用内置那只的特性，只换权重文件：Qwen3-TTS Base 不带 CustomVoice 的说话人', () => {
    const speech = (id: string) => catalogBundle(id)!.definition.speech!;
    const base = speech('qwen3_tts_1_7b_base_bf16');
    expect(base.presets).toBe('builtin-reference');
    expect(base.speakers).toBeUndefined();
    expect(base.voiceModes).toEqual(['preset', 'clone']);
    expect(base.engine.file).toBe('Qwen3-TTS-12Hz-1.7B-Base-GGUF/qwen3-tts-12hz-1.7b-base-bf16.gguf');
    expect(base.engine.options).toBeUndefined();
    expect(base.slow).toBe(true);
    const custom = speech('qwen3_tts_1_7b_customvoice_bf16');
    expect(custom.presets).toBe('model');
    expect(custom.speakers).toHaveLength(9);
    expect(speech('qwen3_tts_1_7b_voicedesign_bf16').voiceModes).toContain('describe');
    expect(speech('qwen3_tts_0_6b_base_bf16').presets).toBe('builtin-reference');
    for (const id of ['voxcpm2_bf16', 'voxcpm2_orig']) {
      expect(speech(id), id).toMatchObject({ voiceModes: ['preset', 'clone', 'describe'], voiceDescription: { kind: 'free' } });
    }
    // 没有内置同门的包照旧按族配。
    const other = addable.find(({ family, pkg }) => family.group === 'tts' && !family.packages.some((p) => p.state === 'builtin') && pkg)!;
    expect(catalogBundle(other.pkg.id)!.definition.speech!.engine.options).toBeDefined();
  });

  it('自己指定的文件认出是哪一只内置模型：文件头的名字、Qwen3-TTS 的 tts_model_type、仓库里的目录名', () => {
    expect(localVariant('qwen3_tts', { name: 'Qwen3-TTS-12Hz-0.6B-Base', config: null })).toBe('qwen3_tts_0_6b_base_q8_0');
    expect(localVariant('qwen3_tts', { name: 'root', config: '{"tts_model_type":"custom_voice"}' })).toBe('qwen3_tts_1_7b_customvoice_q8_0');
    expect(localVariant('qwen3_tts', { name: 'root', config: '{broken' })).toBeNull();
    expect(localVariant('index_tts2', { name: 'IndexTTS2.5', config: null })).toBe('index_tts2_5_q8_0');
    expect(localVariant('qwen3_tts', { name: 'IndexTTS2.5', config: null })).toBeNull();
    const local = localFileBundle({ family: 'qwen3_tts', path: '/a/v.gguf', size: 9, label: 'v', variant: 'qwen3_tts_1_7b_base_q8_0' }, 'custom-4@audio-cpp')!;
    expect(local.definition.speech).toMatchObject({ presets: 'builtin-reference', engine: { file: 'v.gguf' } });
    const repo = (p: string, r = 'me/voice') =>
      repoFileBundle({ family: 'qwen3_tts', repo: r, revision: 'a'.repeat(40), path: p, size: 9, sha256: 'b'.repeat(64), label: 'v' }, 'custom-5@audio-cpp')!.definition.speech!;
    expect(repo('Qwen3-TTS-12Hz-1.7B-CustomVoice-GGUF/x.gguf').presets).toBe('model');
    expect(repo('x.gguf', 'me/Qwen3-TTS-12Hz-1.7B-Base-GGUF').presets).toBe('builtin-reference');
    expect(repo('x.gguf').engine.options).toBeDefined();
  });

  it('Irodori-TTS v5 能按描述造声，它的 MeanFlow 版不收 `instruct`：不标描述，也不发风格说明', () => {
    const speech = (id: string) => catalogBundle(id)!.definition.speech!;
    expect(speech('irodori_tts_v5_small_q8_0').voiceModes).toEqual(['preset', 'clone', 'describe']);
    for (const id of ['irodori_tts_v5_small_mf_q8_0', 'irodori_tts_v5_small_mf_f16']) {
      const mf = speech(id);
      expect(mf.voiceModes).toEqual(['preset', 'clone']);
      expect(mf.instructions).toBeNull();
      expect(mf.engine.options).not.toContain('instruct');
    }
    const local = localFileBundle({ family: 'irodori_tts_v5', path: '/a/irodori-tts-v5-small-mf-q8_0.gguf', size: 9, label: 'v' }, 'custom-6@audio-cpp')!;
    expect(local.definition.speech!.voiceModes).not.toContain('describe');
  });

  it('添加的模型只发规格列出的请求参数：规格没有的语速、风格说明不发', () => {
    const fam = addable.map(({ family }) => catalogFamily(family.family)!).find((f) => !f.request.options.includes('speed') && !f.request.options.includes('instruct'))!;
    const profile = genericSpeechProfile(fam, 'x.gguf', 1);
    const parameters = { capability: 'synthesizeSpeech', text: 'hi', voice: profile.speakers?.[0] ?? 'default', language: null, instructions: 'calm', speed: 1.2, seed: 3, reference: null } as unknown as SpeechParameters;
    const { body } = audioCppSpeechRequestOf(parameters, profile, null);
    expect(body.options).not.toHaveProperty('speed');
    expect(body.options).not.toHaveProperty('instruct');
    expect(body.seed).toBe(3);
    for (const key of Object.keys(body.options)) expect(fam.request.options).toContain(key);
  });
});
