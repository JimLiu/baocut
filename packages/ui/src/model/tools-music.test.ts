import { describe, expect, it } from 'vitest';
import { type ModelCapabilitiesView, type MusicModelInfo } from '@baocut/protocol';
import { fixtureView } from './models-test-fixtures.ts';
import { toolJob } from './tools-test-fixtures.ts';
import {
  BLANK_MUSIC,
  clampDuration,
  isAceMusic,
  soundtrackFor,
  setSoundtrack,
  limitOnly,
  modeFor,
  musicWritten,
  etaText,
  maxOf,
  musicAdapterWarning,
  musicAgainDraft,
  musicFileName,
  musicModelOptions,
  musicLicenseNote,
  musicModelLine,
  musicProblems,
  musicRecordMeta,
  musicRequest,
  musicRetryRequest,
  musicStatus,
  musicText,
  musicTruncated,
  planningFor,
  planningsOf,
  quickKey,
  quickRequest,
  quickSummary,
  setTarget,
  switchMusicModel,
  tokens,
  type MusicDraft,
  type MusicOption,
} from './tools-music.ts';

// i18n-ignore-start: 断言中文界面的文案
function yue(patch: Partial<MusicModelInfo> = {}): MusicModelInfo {
  return {
    modelId: 'yue2-3b@audio-cpp-q8',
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
    local: {
      family: 'yue2',
      engine: { id: 'audio-cpp', executable: '/usr/local/bin/audiocpp_cli' },
      sampleRate: 44100,
      lyricLanguages: 'unverified',
      planning: { options: ['off', 'melody', 'full'], default: 'melody' },
      steps: { min: 1, max: 50, step: 1, default: 8 },
      slow: true,
      license: { name: 'CC-BY-NC-4.0', url: 'https://example.test/license', commercialUse: false, summary: 'non-commercial' },
    },
    ...patch,
  };
}

function option(info: MusicModelInfo = yue(), patch: Partial<MusicOption> = {}): MusicOption {
  return {
    key: `local/${info.modelId}`,
    providerId: 'local',
    provider: 'This computer',
    modelId: info.modelId,
    label: info.label,
    connected: true,
    usable: true,
    why: null,
    info,
    local: true,
    ...patch,
  };
}

function ace(): MusicModelInfo {
  return yue({
    modelId: 'ace-music-v1-flash@audio-cpp-q8',
    label: 'ACE Music V1 Flash',
    maxStyleChars: 1024,
    maxLyricsChars: 3051,
    maxDurationSec: 600,
    defaultDurationSec: 30,
    local: {
      ...yue().local!,
      family: 'ace_music',
      sampleRate: 48000,
      planning: { options: ['off', 'full'], default: 'off' },
      steps: { min: 1, max: 50, step: 1, default: 15 },
      slow: false,
      license: { name: 'Community License', url: 'https://example.test/license', commercialUse: null, summary: 'conditional' },
    },
  });
}

const draft = (patch: Partial<MusicDraft> = {}): MusicDraft => ({ ...BLANK_MUSIC, model: 'local/yue2-3b@audio-cpp-q8', style: 'lo-fi', ...patch });

describe('ACE Music V1 Flash', () => {
  it('uses one duration with no token budget, stale YuE2 limit, lyrics or default step override', () => {
    const current = option(ace());
    const d = draft({ targetDurationSec: 600, maxDurationSec: 120, lyrics: 'hidden' });
    expect(musicProblems(d, current)).toEqual([]);
    expect(musicStatus(d, current, false)).toEqual({ text: '600 秒', bad: false });
    expect(planningsOf(ace())).toEqual(['full', 'off']);
    expect(musicRequest(d, current)).toEqual({
      mode: 'instrumental', style: 'lo-fi', planning: 'off', provider: 'local', model: current.modelId, targetDurationSec: 600, maxDurationSec: 600,
    });
    expect(musicProblems({ ...d, targetDurationSec: 601 }, current)).toHaveLength(1);
    expect(musicProblems({ ...d, style: '🎵'.repeat(1025) }, current)).toHaveLength(1);
    expect(musicProblems({ ...d, mode: 'song', lyrics: 'a'.repeat(3052) }, current)).toHaveLength(1);
  });

  it('restores a video length when switching from a shorter model and keeps full planning and lyrics', () => {
    const d = draft({ targetDurationSec: 300, maxDurationSec: 300, mode: 'song', lyrics: 'Sing', planning: 'full' });
    const changes = switchMusicModel(d, option(ace()), 480);
    expect(changes).toMatchObject({ targetDurationSec: 480, maxDurationSec: null, planning: 'full' });
    expect(musicRequest({ ...d, ...changes }, option(ace()), 'vid_1')).toMatchObject({ maxDurationSec: 480, lyrics: 'Sing', planning: 'full', videoId: 'vid_1' });
    expect(switchMusicModel({ ...d, ...changes }, option(), 480)).toMatchObject({ targetDurationSec: 300, maxDurationSec: null });
  });

  it('keeps direct quick tests and credits catalog jobs after removal', () => {
    const model = ace();
    expect(quickRequest({ style: 'lofi', mode: 'instrumental' }, model.modelId, model)).toMatchObject({
      model: model.modelId, planning: 'off', steps: 8, targetDurationSec: 10, maxDurationSec: 10,
    });
    expect(isAceMusic(model)).toBe(true);
    expect(isAceMusic(null, 'ace-music-v1-flash-q4-0@audio-cpp')).toBe(true);
    expect(isAceMusic(yue())).toBe(false);
    const job = musicJob({ modelId: model.modelId, generation: { ...musicJob().generation!, planning: 'off', maxDurationSec: 30 } as never });
    expect(musicAgainDraft(job)).toMatchObject({ maxDurationSec: null, planning: 'off' });
  });
});

describe('只收上限的模型（GroovaMusic）', () => {
  const groova = () =>
    yue({
      modelId: 'groova-music@mlx',
      label: 'GroovaMusic',
      modes: ['song'],
      maxStyleChars: 1000,
      maxLyricsChars: 3000,
      maxDurationSec: 400,
      defaultDurationSec: 400,
      acceptsTargetDuration: false,
      notes: '要等几分钟',
      local: {
        ...yue().local!,
        family: 'groova-music',
        engine: null,
        sampleRate: 48000,
        planning: { options: ['off', 'full'], default: 'off' },
        steps: { min: 1, max: 100, step: 1, default: 40 },
        license: { name: 'GroovaMusic Academic Research License', url: 'https://example.com/LICENSE', commercialUse: false, academicOnly: true, summary: '仅限非商业学术研究' },
      },
    });
  const current = option(groova());

  it('用途写成只限学术研究，不写成泛泛的非商用', () => {
    expect(musicLicenseNote(groova())).toBe('仅限非商业学术研究');
    expect(musicModelLine(groova())).toContain('仅限非商业学术研究');
    expect(musicLicenseNote(yue())).toBe('仅限非商用');
  });

  it('没改过形式也按带唱的歌提交；不带目标时长，上限用模型的默认值，不估耗时', () => {
    expect(limitOnly(groova())).toBe(true);
    expect(limitOnly(yue())).toBe(false);
    const d = draft({ lyrics: '[verse]\n一行' });
    expect(modeFor(d, groova())).toBe('song');
    expect(musicProblems(d, current)).toEqual([]);
    expect(musicStatus(d, current, false)).toEqual({ text: '最长 400 秒', bad: false });
    expect(musicRequest(d, current)).toEqual({
      mode: 'song', style: 'lo-fi', lyrics: '[verse]\n一行', maxDurationSec: 400, planning: 'off', provider: 'local', model: 'groova-music@mlx',
    });
    expect(musicRequest({ ...d, maxDurationSec: 120 }, current)).toMatchObject({ maxDurationSec: 120 });
    expect(musicProblems(draft(), current)[0]).toBe('带唱的歌要有歌词');
    expect(musicProblems({ ...d, maxDurationSec: 405 }, current)[0]).toMatch(/10–400/);
  });

  it('换进换出都把上限放回缺省；配乐按视频时长填上限', () => {
    const d = draft({ targetDurationSec: 30, maxDurationSec: 45 });
    expect(switchMusicModel(d, current, undefined, yue())).toMatchObject({ maxDurationSec: null, planning: 'off' });
    expect(switchMusicModel({ ...d, maxDurationSec: 200 }, option(), undefined, groova())).toMatchObject({ targetDurationSec: 30, maxDurationSec: null });
    expect(switchMusicModel(d, current, 206, yue())).toMatchObject({ maxDurationSec: 210 });
    expect(setSoundtrack(d, 206, groova())).toMatchObject({ maxDurationSec: 210 });
    expect(setSoundtrack(d, 742, groova())).toMatchObject({ maxDurationSec: 400 });
    expect(setSoundtrack(d, 206, yue())).toEqual({ targetDurationSec: 210, maxDurationSec: null });
  });

  it('记录写「最长」；在写时报已经写出的秒数；带回表单只动上限', () => {
    const generation = { ...musicJob().generation!, planning: 'off', targetDurationSec: null, maxDurationSec: 400 } as never;
    const job = musicJob({ modelId: 'groova-music@mlx', generation });
    expect(musicRecordMeta(job, 'GroovaMusic')).toContain('最长 400 秒');
    expect(musicWritten({ progress: { phase: 'generating', done: 42, total: null, unit: 'seconds' } } as never)).toContain('42');
    expect(musicWritten({ progress: { phase: 'generating', done: 4, total: 8, unit: 'steps' } } as never)).toBeNull();
    const again = musicAgainDraft(job, groova())!;
    expect(again).toMatchObject({ maxDurationSec: 400 });
    expect(again).not.toHaveProperty('targetDurationSec');
  });

  it('试听：没有纯音乐可选，写一小段歌，十秒就停', () => {
    const request = quickRequest({ style: 'lofi', mode: 'instrumental' }, 'groova-music@mlx', groova());
    expect(request).toMatchObject({ mode: 'song', maxDurationSec: 10, steps: 8, planning: 'off' });
    expect(request.lyrics).toBeTruthy();
    expect(request).not.toHaveProperty('targetDurationSec');
  });
});

it('shows the missing adapter warning only while it is relevant', () => {
  const component = { component: 'instrumental', repo: 'audio-cpp/music', revision: 'r', state: 'missing' as const, bytes: null, sharedWith: [], optional: true };
  expect(musicAdapterWarning('instrumental', { components: [component] })).toContain('可能仍带人声');
  expect(musicAdapterWarning('song', { components: [component] })).toBeNull();
  expect(musicAdapterWarning('instrumental', { components: [{ ...component, state: 'installed' }] })).toBeNull();
  expect(musicAdapterWarning('instrumental', { components: [] })).toBeNull();
});

describe('请求与 GenerateMusicRequest 同名', () => {
  it('纯音乐不带歌词、种子留空不带、上限比目标多两成', () => {
    expect(musicRequest(draft({ style: ' calm piano ' }), option())).toEqual({
      mode: 'instrumental',
      style: 'calm piano',
      targetDurationSec: 30,
      maxDurationSec: 36,
      planning: 'melody',
      provider: 'local',
      model: 'yue2-3b@audio-cpp-q8',
    });
  });

  it('带唱的带歌词，种子与手改的上限照填，带视频时给 videoId', () => {
    const r = musicRequest(draft({ mode: 'song', lyrics: ' 一行歌词 ', seed: '7', maxDurationSec: 40 }), option(), 'vid_1');
    expect(r.lyrics).toBe('一行歌词');
    expect(r.seed).toBe(7);
    expect(r.maxDurationSec).toBe(40);
    expect(r.videoId).toBe('vid_1');
  });

  it('规划落到模型认的一种', () => {
    const only = yue({ local: { ...yue().local!, planning: { options: ['off', 'full'], default: 'full' } } });
    expect(planningsOf(only)).toEqual(['full', 'off']);
    expect(planningFor({ planning: 'melody' }, only)).toBe('full');
    expect(musicRequest(draft(), option(only)).planning).toBe('full');
  });
});

describe('时长', () => {
  it('视频时长按 5 秒向上取整（音乐不比视频短），夹进范围', () => {
    expect(clampDuration(206)).toBe(210);
    expect(clampDuration(205)).toBe(205);
    expect(clampDuration(3)).toBe(10);
    expect(clampDuration(4000)).toBe(300);
    expect(clampDuration(4000, 120)).toBe(120);
    expect(clampDuration(null)).toBe(30);
  });

  it('生成配乐：不超过单次上限按视频预填；超过时预填上限、要循环（设计稿 soundtrackFor）', () => {
    expect(soundtrackFor(206)).toEqual({ targetDurationSec: 210, loop: false });
    expect(soundtrackFor(298).targetDurationSec).toBe(300);
    expect(soundtrackFor(300)).toEqual({ targetDurationSec: 300, loop: false });
    expect(soundtrackFor(742)).toEqual({ targetDurationSec: 300, loop: true });
    expect(soundtrackFor(742, 120)).toEqual({ targetDurationSec: 120, loop: true });
    expect(soundtrackFor(null).targetDurationSec).toBe(30);
  });

  it('25 token / 秒；上限跟着目标、不超过模型上限', () => {
    expect(tokens(30)).toBe(750);
    expect(maxOf({ targetDurationSec: 30, maxDurationSec: null })).toBe(36);
    expect(maxOf({ targetDurationSec: 300, maxDurationSec: null })).toBe(300);
    expect(maxOf({ targetDurationSec: 30, maxDurationSec: 45 })).toBe(45);
    expect(setTarget({ maxDurationSec: 40 }, 60)).toEqual({ targetDurationSec: 60, maxDurationSec: null });
    expect(setTarget({ maxDurationSec: 80 }, 60)).toEqual({ targetDurationSec: 60, maxDurationSec: 80 });
  });

  it('换模型时时长夹进新模型的上限', () => {
    const short = yue({ maxDurationSec: 60 });
    expect(switchMusicModel(draft({ targetDurationSec: 120, maxDurationSec: 150 }), option(short))).toMatchObject({ targetDurationSec: 60, maxDurationSec: 60 });
  });
});

describe('校验', () => {
  it('先模型、再风格；带唱要歌词；时长、上限、种子各一句', () => {
    expect(musicProblems(draft(), null)).toEqual(['先选一只音乐模型']);
    expect(musicProblems(draft({ style: ' ' }), option())).toEqual(['先写一句风格']);
    expect(musicProblems(draft(), option())).toEqual([]);
    expect(musicProblems(draft({ mode: 'song' }), option())[0]).toMatch(/歌词/);
    expect(musicProblems(draft({ targetDurationSec: 5 }), option())[0]).toMatch(/10–300/);
    expect(musicProblems(draft({ maxDurationSec: 20 }), option())[0]).toMatch(/上限/);
    expect(musicProblems(draft({ seed: 'abc' }), option())[0]).toMatch(/数字/);
  });

  it('主按钮旁：没下载时说先下载；没提交过不催风格；正常时写预算与耗时', () => {
    expect(musicStatus(draft(), option(yue(), { usable: false, why: '还没下载' }), false).bad).toBe(true);
    expect(musicStatus(draft({ style: '' }), option(), false)).toEqual({ text: '900 个语义 token · 本机大约 3 分钟', bad: false });
    expect(musicStatus(draft({ style: '' }), option(), true)).toEqual({ text: '先写一句风格', bad: true });
  });

  it('预计耗时', () => {
    expect(etaText(30)).toBe('本机大约 3 分钟');
    expect(etaText(10)).toBe('本机大约 60 秒');
    expect(etaText(30, { cpu: true })).toBe('CPU 生成，本机大约 10 分钟');
  });
});

function musicJob(patch: Partial<Parameters<typeof toolJob>[0]> = {}) {
  return toolJob({
    kind: 'generateMusic',
    providerId: 'local',
    modelId: 'yue2-3b@audio-cpp-q8',
    generation: {
      capability: 'generateMusic',
      mode: 'song',
      style: 'calm piano',
      lyrics: '\n第一行\n第二行',
      targetDurationSec: 30,
      maxDurationSec: 36,
      planning: 'melody',
      format: 'wav',
      seed: 7,
    },
    ...patch,
  });
}

describe('记录', () => {
  it('一行写形式、时长、规划、模型、种子；正文带歌词第一行', () => {
    expect(musicRecordMeta(musicJob(), 'YuE2 3B')).toBe('带唱的歌 · 30 秒 · 先定旋律 · YuE2 3B · 种子 7');
    expect(musicText(musicJob())).toBe('calm piano — 第一行…');
  });

  it('被截断看 output-truncated 警告', () => {
    expect(musicTruncated(musicJob())).toBe(false);
    expect(musicTruncated(musicJob({ warnings: [{ code: 'output-truncated' }] }))).toBe(true);
  });

  it('带回表单：种子留空，跟着目标的上限回到 null', () => {
    expect(musicAgainDraft(musicJob())).toEqual({
      mode: 'song',
      style: 'calm piano',
      lyrics: '\n第一行\n第二行',
      targetDurationSec: 30,
      maxDurationSec: null,
      planning: 'melody',
      seed: '',
      model: 'local/yue2-3b@audio-cpp-q8',
    });
  });

  it('再试一次照冻结的参数；纯音乐不带歌词', () => {
    const r = musicRetryRequest(musicJob({ generation: { ...musicJob().generation!, mode: 'instrumental', lyrics: null } as never }));
    expect(r).toMatchObject({ mode: 'instrumental', seed: 7, maxDurationSec: 36, provider: 'local', model: 'yue2-3b@audio-cpp-q8' });
    expect(r && 'lyrics' in r).toBe(false);
  });

  it('文件名取风格开头', () => {
    expect(musicFileName('calm solo piano, slow tempo')).toBe('calm solo piano slow tempo.wav');
    expect(musicFileName('')).toBe('music.wav');
  });
});

describe('试听', () => {
  it('固定 10 秒、直接生成、8 步，换风格换 key', () => {
    const r = quickRequest({ style: 'lofi', mode: 'instrumental' }, 'yue2-3b@audio-cpp-q8', yue());
    expect(r).toMatchObject({ mode: 'instrumental', targetDurationSec: 10, maxDurationSec: 10, planning: 'off', steps: 8, provider: 'local' });
    expect('lyrics' in r).toBe(false);
    expect(quickRequest({ style: 'lofi', mode: 'song' }, 'b', yue()).lyrics).toBeTruthy();
    expect(quickKey({ style: 'lofi', mode: 'instrumental' }, 'b')).not.toBe(quickKey({ style: 'epic', mode: 'instrumental' }, 'b'));
    expect(quickSummary({ style: 'lofi', mode: 'instrumental' }, 8, 42)).toBe('Lo-fi 节拍 · 10 秒 · 8 步 · 用了 42 秒');
  });
});

describe('模型菜单', () => {
  it('只列本机的音乐模型', () => {
    const base = fixtureView();
    const view: ModelCapabilitiesView = {
      ...base,
      generateMusic: {
        default: null,
        effective: null,
        providers: [{ providerId: 'local', kind: 'local', label: 'This computer', connected: true, available: true, models: [yue(), ace()] } as never],
      },
    };
    expect(musicModelOptions(view).map((o) => o.key)).toEqual(['local/yue2-3b@audio-cpp-q8', 'local/ace-music-v1-flash@audio-cpp-q8']);
  });
});
// i18n-ignore-end
