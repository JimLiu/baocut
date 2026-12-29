import { describe, expect, it } from 'vitest';
import { captionBody, deriveCues, readSpeechWords, type SpeechWord } from '@baocut/caption-cues';
import { itemRangeSeconds, mediaTimeToSeconds, type AudioItem, type Sequence, type Track, type VideoItem } from '@baocut/protocol';
import { projectSpeech, speechCaptionOperations, TakenIntervals, type PlacedWord } from './speech-cues.ts';

const fps = { num: 30, den: 1 };
const base = { enabled: true, locked: false, paintOrder: 0, followPolicy: { kind: 'sequence-fixed' as const } };

function video(id: string, fromFrame: number, durationFrames: number, sourceIn: number, rate = 1, asset = 'asset_a'): VideoItem {
  return {
    ...base,
    id,
    trackId: 'v1',
    type: 'video',
    span: { fromFrame, durationFrames },
    place: {},
    mode: 'fullscreen',
    assetRef: { id: asset, revision: '1' },
    timeMap: { kind: 'linear', sourceIn: { ticks: String(Math.round(sourceIn * 1000)), timescale: 1000 }, rate: { num: rate, den: 1 } },
    fit: 'contain',
    embeddedAudio: { enabled: true, volume: 1 },
  };
}

function audio(id: string, fromFrame: number, seconds: number, asset = 'asset_a'): AudioItem {
  return {
    ...base,
    id,
    trackId: 'a1',
    type: 'audio',
    assetRef: { id: asset, revision: '1' },
    fromFrame,
    subframeOffset: { ticks: '0', timescale: 48000 },
    playDuration: { ticks: String(seconds * 48000), timescale: 48000 },
    timeMap: { kind: 'linear', sourceIn: { ticks: '0', timescale: 48000 }, rate: { num: 1, den: 1 } },
    mix: { volume: 1 },
  };
}

const track = (id: string, order: number, kind: Track['kind'], extra: Partial<Track> = {}): Track => ({
  id,
  order,
  kind,
  locked: false,
  visible: true,
  muted: false,
  solo: { enabled: false, group: 'visual' },
  ...extra,
});

function sequence(items: Sequence['items'], tracks: Track[] = []): Sequence {
  return {
    id: 'seq',
    revision: '1',
    name: '主序列',
    fps,
    canvas: { width: 1920, height: 1080, workingSpace: 'srgb', background: '#000000' },
    durationPolicy: { kind: 'derived' },
    tracks,
    items,
    animationBindings: [],
    transitions: [],
    markers: [],
    ducking: [],
  };
}

type W = [id: string, start: number, end: number, text: string, speaker?: string];

/** 转写正文：秒写成毫秒刻度。 */
function speechBody(list: Array<W | [string, number, number, string, string | undefined, { hidden?: boolean; timingQuality?: string }]>, more: Record<string, unknown> = {}) {
  return {
    schema: 'baocut.speech/1',
    clock: 'source-asset',
    timescale: 1000,
    speakers: [
      { id: 'S1', name: '主持人' },
      { id: 'S2', name: '嘉宾' },
    ],
    words: list.map(([id, start, end, text, speaker, flags]) => ({
      id,
      start: Math.round(start * 1000),
      end: Math.round(end * 1000),
      text,
      ...(speaker ? { speaker } : {}),
      ...(flags ?? {}),
    })),
    sentences: null,
    ...more,
  };
}

describe('投到序列上（text_plan.rs 的 asset-items）', () => {
  const words = readSpeechWords(
    speechBody([
      ['w0', 4.5, 4.9, 'before'],
      ['w1', 5.2, 5.6, 'inside'],
      ['w2', 6.8, 7.2, 'edge'],
      ['w3', 7.5, 8, 'after'],
    ]),
  )!.words;

  it('按入点与裁切换算：范围外的丢掉，跨出点的裁在区间里', () => {
    // 实例放在 1–3 秒，取源 5–7 秒。
    const out = projectSpeech(sequence([video('v', 30, 60, 5)]), 'asset_a', words);
    expect(out.map((word) => word.id)).toEqual(['w1', 'w2']);
    expect(out[0]!.start).toBeCloseTo(1.2);
    expect(out[0]!.end).toBeCloseTo(1.6);
    expect(out[1]!.start).toBeCloseTo(2.8);
    expect(out[1]!.end).toBeCloseTo(3);
  });

  it('变速：源时间除以速度', () => {
    const out = projectSpeech(sequence([video('v', 0, 60, 4, 2)]), 'asset_a', words);
    // 源 4–8 秒压进 0–2 秒。
    expect(out.map((word) => [word.id, +word.start.toFixed(3), +word.end.toFixed(3)])).toEqual([
      ['w0', 0.25, 0.45],
      ['w1', 0.6, 0.8],
      ['w2', 1.4, 1.6],
      ['w3', 1.75, 2],
    ]);
  });

  it('定格、别的素材与图片不投影', () => {
    const hold: VideoItem = { ...video('h', 0, 300, 0), timeMap: { kind: 'hold', sourceAt: { ticks: '0', timescale: 1 } } };
    expect(projectSpeech(sequence([hold, video('o', 0, 300, 0, 1, 'asset_b')]), 'asset_a', words)).toEqual([]);
  });

  it('同一素材放了两次：两处都投到，key 不同，次序稳定；字幕在素材时钟上只切一条', () => {
    const one = readSpeechWords(speechBody([['w-000001', 0.2, 0.5, 'Hi.']]))!.words;
    const seq = sequence([video('v2', 60, 30, 0), video('v1', 0, 30, 0)]);
    const out = projectSpeech(seq, 'asset_a', one);
    expect(out.map((word) => [word.key, +word.start.toFixed(3)])).toEqual([
      ['v1:w-000001', 0.2],
      ['v2:w-000001', 2.2],
    ]);
    expect(projectSpeech(seq, 'asset_a', one)).toEqual(out);
    expect(deriveCues(one).map((cue) => [cue.id, cue.start])).toEqual([['q-w-000001', 0.2]]);
  });

  it('链接在一起的音视频重叠：后来的只占没被占的区间，不出重复', () => {
    const out = projectSpeech(sequence([audio('b-audio', 0, 10), video('a-video', 0, 300, 0)]), 'asset_a', words);
    expect(out.map((word) => word.key)).toEqual(['a-video:w0', 'a-video:w1', 'a-video:w2', 'a-video:w3']);
  });
});

describe('写进视频的事务', () => {
  const cues = [
    { id: 'q-w0', start: 0.2, end: 1.5, text: '你好', speaker: 'S1', wordIds: ['w0', 'w0b'] },
    { id: 'q-w1', start: 1.4, end: 2.0004, text: '再见', speaker: 'S2', wordIds: ['w1'] },
  ];
  const speakers = new Map([
    ['S1', '主持人'],
    ['S2', '嘉宾'],
  ]);

  it('事务：记下来源转写与版本；没有作用实例时实例盖住第一条到最后一条；有空字幕轨就放进去', () => {
    const body = captionBody(cues, speakers);
    const source = { name: '访谈 字幕', language: 'zh', speechDocumentId: 'doc_s', speechRevision: '3', assetId: 'asset_a', trackName: '字幕' };
    const ops = speechCaptionOperations(sequence([], [track('s1', 1, 'subtitle')]), body, source);
    expect(ops.map((op) => op.type)).toEqual(['putDocument', 'insertItems']);
    expect(ops[0]).toMatchObject({
      kind: 'caption',
      name: '访谈 字幕',
      language: 'zh',
      sourceDocument: { documentId: 'doc_s' },
      summary: { cueCount: 2 },
      extensions: { 'baocut.speechCues': { speechDocumentId: 'doc_s', speechRevision: '3', assetId: 'asset_a' } },
    });
    // 0.2 秒 → 第 6 帧；2.0 秒 → 第 60 帧。
    expect(ops[1]).toMatchObject({ items: [{ type: 'caption', trackId: 's1', span: { fromFrame: 6, durationFrames: 54 } }] });
    const fresh = speechCaptionOperations(sequence([], [track('s0', 1, 'subtitle', { locked: true })]), body, source);
    expect(fresh[0]).toMatchObject({ type: 'addTrack', kind: 'subtitle', name: '字幕' });
    expect(fresh[2]).toMatchObject({ items: [{ trackRef: 'new-subtitle-track' }] });
    // 与译文共用样式：样式落在新实例上（叠成双语）。
    const paired = speechCaptionOperations(sequence([], [track('s1', 1, 'subtitle')]), body, { ...source, style: { styleDocumentId: 'style_en' } });
    expect(paired[1]).toMatchObject({ items: [{ styleDocumentId: 'style_en' }] });
  });

  it('事务：作用实例是取用这个素材的实例（按起点排），实例盖住它们；文档记下素材', () => {
    const body = captionBody(cues, speakers);
    const source = { name: '访谈 字幕', speechDocumentId: 'doc_s', speechRevision: '3', assetId: 'asset_a', trackName: '字幕' };
    // 两段：3–5 秒与 1–2 秒；别的素材不算。
    const seq = sequence(
      [video('late', 90, 60, 10), video('early', 30, 30, 0), video('other', 0, 300, 0, 1, 'asset_b')],
      [track('s1', 1, 'subtitle')],
    );
    const ops = speechCaptionOperations(seq, body, source);
    expect(ops[0]).toMatchObject({ type: 'putDocument', sourceAsset: { assetId: 'asset_a' } });
    expect(ops[1]).toMatchObject({
      items: [{ type: 'caption', trackId: 's1', scopeItemIds: ['early', 'late'], span: { fromFrame: 30, durationFrames: 120 } }],
    });
  });
});

describe('投影转写的候选筛选', () => {
  /** 改之前的写法：每个实例与每个词逐对投影。 */
  function projectAll(seq: Sequence, assetId: string, words: readonly SpeechWord[]): PlacedWord[] {
    const items = seq.items
      .filter((item) => (item.type === 'video' || item.type === 'audio') && item.assetRef.id === assetId)
      .map((item) => ({ item, bounds: itemRangeSeconds(item, seq.fps) }))
      .sort((a, b) => a.bounds.start - b.bounds.start || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
    const taken: Array<[number, number]> = [];
    const placed: PlacedWord[] = [];
    for (const { item, bounds } of items) {
      if ((item.type !== 'video' && item.type !== 'audio') || item.timeMap.kind !== 'linear') continue;
      const rate = item.timeMap.rate.num / item.timeMap.rate.den;
      const sourceIn = mediaTimeToSeconds(item.timeMap.sourceIn);
      if (bounds.end <= bounds.start) continue;
      let windows: Array<[number, number]> = [[bounds.start, bounds.end]];
      for (const [a, b] of taken) {
        windows = windows.flatMap(([x, y]): Array<[number, number]> => {
          if (b <= x || a >= y) return [[x, y]];
          const parts: Array<[number, number]> = [];
          if (a > x) parts.push([x, a]);
          if (b < y) parts.push([b, y]);
          return parts;
        });
      }
      taken.push([bounds.start, bounds.end]);
      for (const word of words) {
        const a = bounds.start + (word.start - sourceIn) / rate;
        const b = bounds.start + (word.end - sourceIn) / rate;
        let piece = 0;
        for (const [from, to] of windows) {
          const start = Math.max(a, from);
          const end = Math.min(b, to);
          if (end <= start) continue;
          piece++;
          const key = `${item.id}:${word.id}`;
          placed.push({ ...word, key: piece === 1 ? key : `${key}#${piece}`, scopeItemId: item.id, start, end });
        }
      }
    }
    return placed.sort((x, y) => x.start - y.start || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  }

  it('与逐对投影的结果完全相同：交错、变速、重复取用同一段源、跨剪点的长词、重复的 ID', () => {
    let seed = 11;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const items: Sequence['items'] = [];
    for (let k = 0; k < 120; k++) {
      const rate = [1, 2, 0.5, 1.5][next(4)]!;
      items.push(video(`c${k}`, next(9000), 1 + next(300), next(600000) / 1000, rate));
    }
    items.push(audio('dub', 300, 40), video('other', 0, 900, 0, 1, 'asset_b'));
    const words: SpeechWord[] = [];
    for (let k = 0; k < 3000; k++) {
      const start = k * 0.2 + next(100) / 1000;
      const length = k % 211 === 0 ? 30 : 0.05 + next(300) / 1000;
      words.push({ id: k % 97 === 0 ? 'dup' : `w${k}`, start, end: start + length, text: `t${k}`, paragraphStart: false });
    }
    const seq = sequence(items);
    const fast = projectSpeech(seq, 'asset_a', words);
    expect(fast.length).toBeGreaterThan(1000);
    expect(fast).toEqual(projectAll(seq, 'asset_a', words));
  });

  it('已占区间并起来扣，与逐对扣相同：首尾相接、嵌套、同区间不同 ID、被前面几段盖满、±0', () => {
    let seed = 23;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const words: SpeechWord[] = [];
    for (let k = 0; k < 3000; k++) {
      const start = k * 0.2 + next(100) / 1000;
      const length = k % 211 === 0 ? 30 : 0.05 + next(300) / 1000;
      words.push({ id: `w${k}`, start, end: start + length, text: `t${k}`, paragraphStart: false });
    }
    const spans: Array<[from: number, len: number]> = [];
    const items: Sequence['items'] = [];
    const add = (from: number, len: number, sourceIn = next(600000) / 1000, rate = [1, 2, 0.5, 1.5][next(4)]!) => {
      const k = items.length;
      spans.push([from, len]);
      items.push(video(`c${String(k).padStart(3, '0')}`, from, len, sourceIn, rate));
    };
    // 零点两侧：起点是 -0 与 0 的两段，前面一段止于 +0；有词跨过 0，放下的词起点是 -0。
    const across = (Math.round(words[50]!.start * 1000) + 10) / 1000;
    add(-0, 40, across, 1);
    add(0, 25, across, 1);
    add(-30, 30);
    // 之后的实例都不早于 0，免得盖住那个跨过 0 的词。
    const grow = (from: number, len: number) => {
      if (from >= 0) add(from, len);
    };
    while (items.length < 480) {
      const pick = spans[next(spans.length)]!;
      const [from, len] = pick;
      switch (next(9)) {
        case 0: // 接在前一段后面，或接在任一段后面
          grow(next(2) ? spans.at(-1)![0] + spans.at(-1)![1] : from + len, 1 + next(200));
          break;
        case 1: // 嵌在前面某段里
          if (len > 2) {
            const inner = 1 + next(len - 1);
            grow(from + next(len - inner + 1), inner);
          }
          break;
        case 2: // 与前面某段同一区间
          grow(from, len);
          break;
        case 3: {
          // 两段首尾相接，再来一段跨过接缝、被它们盖满
          const second = 2 + next(100);
          grow(from + len, second);
          grow(from + 1, len + second - 2);
          break;
        }
        case 4: // 与前面某段的头或尾交叠
          grow(from + len - 1 - next(len), 1 + next(150));
          break;
        default:
          grow(next(40000), 1 + next(300));
      }
    }
    const seq = sequence(items);
    const fast = projectSpeech(seq, 'asset_a', words);
    expect(fast.length).toBeGreaterThan(3000);
    expect(fast.some((word) => Object.is(word.start, -0))).toBe(true);
    expect(fast).toEqual(projectAll(seq, 'asset_a', words));
  });

  it('已占区间不按起点放进来时，扣出的段也与逐对扣相同（交叠、相接、嵌套、乱序、±0、NaN）', () => {
    const pairwise = (interval: [number, number], taken: ReadonlyArray<[number, number]>) => {
      let parts = [interval];
      for (const [a, b] of taken) {
        parts = parts.flatMap(([x, y]): Array<[number, number]> => {
          if (b <= x || a >= y) return [[x, y]];
          const kept: Array<[number, number]> = [];
          if (a > x) kept.push([x, a]);
          if (b < y) kept.push([b, y]);
          return kept;
        });
      }
      return parts;
    };
    // ±0：逐对扣时相等的端点留先放进来的那个。区间与探针都按 [起, 止, 起, 止, …] 写。
    const pairs = (flat: number[]) => Array.from({ length: flat.length / 2 }, (_, k): [number, number] => [flat[2 * k]!, flat[2 * k + 1]!]);
    const probes = pairs([-10, 10, -0, 10, 0, 10, -10, -0, -10, 0]);
    for (const flat of [
      [-0, 5, 0, 8, -4, -0, -2, 0],
      [0, 8, -0, 5, -2, 0, -4, -0],
      [-4, -0, 3, 6, -0, 1, 0, 2],
      [-2, -0, -4, 0, -0, 3],
    ]) {
      const list = pairs(flat);
      const taken = new TakenIntervals();
      for (const [index, [start, end]] of list.entries()) {
        taken.add(start, end);
        for (const probe of probes) expect(taken.subtract(...probe)).toEqual(pairwise(probe, list.slice(0, index + 1)));
      }
    }
    let seed = 5;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 60; round++) {
      const taken = new TakenIntervals();
      const raw: Array<[number, number]> = [];
      for (let step = 0; step < 80; step++) {
        let start: number;
        let end: number;
        const pick = raw.length ? raw[next(raw.length)]! : undefined;
        switch (pick ? next(6) : 5) {
          case 0: // 接在某段后面或前面
            start = next(2) ? pick![1] : pick![0] - 1 - next(20);
            end = next(2) ? start + 1 + next(20) : pick![0];
            if (end <= start) end = start + 1;
            break;
          case 1: // 嵌在某段里，或与某段同一区间
            start = pick![0] + (next(3) ? next(Math.max(1, pick![1] - pick![0])) : 0);
            end = Math.min(pick![1], start + 1 + next(10));
            if (end <= start) end = start + 1;
            break;
          case 2: // 盖住某段
            start = pick![0] - next(15);
            end = pick![1] + next(15);
            break;
          case 3: // 起点是 -0 或 0
            start = next(2) ? -0 : 0;
            end = start + 1 + next(30);
            break;
          case 4: // 终点是 0
            start = -1 - next(30);
            end = 0;
            break;
          default:
            start = next(400) - 100;
            end = start + 1 + next(40);
        }
        if (round % 10 === 9 && step === 60) end = NaN;
        const probe: [number, number] = next(3) ? [start, end] : [next(400) - 120, 0];
        if (!(probe[1] > probe[0])) probe[1] = probe[0] + 1 + next(50);
        expect(taken.subtract(...probe)).toEqual(pairwise(probe, raw));
        expect(taken.subtract(start, end)).toEqual(pairwise([start, end], raw));
        taken.add(start, end);
        raw.push([start, end]);
      }
    }
  });

  it('区间端点是 NaN 时改回逐对扣', () => {
    const items: Sequence['items'] = [video('c0', 0, 300, 0), video('c1', 200, 300, 5)];
    // playDuration 不是数：区间的终点是 NaN。
    const broken = audio('c2', 400, 1);
    broken.playDuration = { ticks: 'x', timescale: 48000 };
    items.push(broken, video('c3', 600, 300, 10), video('c4', 300, 200, 20), video('c5', 1200, 60, 30));
    const words: SpeechWord[] = [];
    for (let k = 0; k < 400; k++) words.push({ id: `w${k}`, start: k * 0.1, end: k * 0.1 + 0.08, text: `t${k}`, paragraphStart: false });
    const seq = sequence(items);
    // 端点是 NaN 的那个实例本身：逐对投影把每个词都放成 NaN，筛词后一个也不放，这里不比它。
    const usable = (list: PlacedWord[]) => list.filter((word) => word.scopeItemId !== 'c2');
    const fast = projectSpeech(seq, 'asset_a', words);
    // 终点是 NaN 的区间之后的实例逐对扣时一个窗口也不剩（并集会给它们留窗口）。
    expect(fast.some((word) => word.scopeItemId === 'c0')).toBe(true);
    expect(fast.some((word) => word.scopeItemId === 'c3')).toBe(false);
    expect(usable(fast)).toEqual(usable(projectAll(seq, 'asset_a', words)));
  });
});
