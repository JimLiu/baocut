/*
 * 跟随语音：把识别出来的一小段文字放到稿子里找位置（录制提词器设计 §5.3、§5.4）。纯函数，不认识任何一种语言。
 *
 * 每 0.8 秒收到一段「最近 4 秒里说了什么」。`hear` 用它的末尾去稿子里找，找不到就停在原位；`locate` 按最近的语速把认到的位置
 * 往前推到此刻，因为认到的总是约半秒之前念的地方。数值是在 fixtures/prompter-follow.*.json 那两段录音上定的，改它们要看测试里的正确率。
 */
import fold from './han-fold.json';
import { clampN, isCharUnit, LOST_AFTER, units, type PrompterDoc } from './recording-prompter.ts';

/** 繁体字统一成简体再比：模型对普通话多半写简体，稿子却可能是繁体。两边用同一张表，只用来比，不显示。 */
const HAN = new Map<string, string>(Array.from(fold.from, (c, i) => [c, Array.from(fold.to)[i]!]));

/** 一个单元拿去比的样子：全半角、大小写、繁简统一，撇号去掉，带连字符与点的拆开（稿子写 frame-clock，识别多半是两个词）。 */
function keysOf(unit: string): string[] {
  const s = unit.normalize('NFKC').toLowerCase().replace(/['’]/g, '');
  if (isCharUnit(s)) return [HAN.get(s) ?? s];
  return s.split(/[.\-]+/).filter(Boolean);
}

export interface FollowScript {
  /** 拿去比的字词。 */
  keys: string[];
  /** 每一个对应稿子里第几个单元。 */
  at: number[];
  /** 稿子的单元 → keys 里的第几个。 */
  from: number[];
  chars: boolean;
}

export function followScript(doc: PrompterDoc): FollowScript {
  const keys: string[] = [];
  const at: number[] = [];
  const from: number[] = [];
  let i = 0;
  for (const s of doc.sents) {
    for (const u of units(s.text)) {
      from.push(keys.length);
      for (const k of keysOf(u)) {
        keys.push(k);
        at.push(i);
      }
      i += 1;
    }
  }
  return { keys, at, from, chars: !doc.words };
}

/** 按字与按词的稿子各一组数：一个词比一个字能说明的多。 */
const RULES = {
  /** need 就近要连续对上几个；tail 只看识别结果末尾几个；far 超过这么远要两次都指向同一处；wait 只落后这么多时等着，不往回退；rate 每秒念几个。 */
  chars: { need: 3, tail: 16, far: 45, wait: 10, rate: 4.5 },
  words: { need: 2, tail: 11, far: 28, wait: 7, rate: 2.8 },
} as const;
/** 两次都指向很远处时，第二次可以比第一次又念过去几个。 */
const FAR_AGAIN = 12;
/** 语速看最近几秒里对上的位置。 */
const RATE_SPAN = 6;
/** 识别 0.4 秒就回来时最多往前推几秒；回来得慢的跟着放宽。 */
const LEAD = 1.2;

interface Hit {
  /** 对上的那段声音到哪一刻为止（秒）。 */
  t: number;
  pos: number;
}

export interface FollowTrack {
  /** 最后一次对上的位置（keys 的序号）；还没对上过时 -1。 */
  cur: number;
  /** 上一次指向的很远处，等下一次来证实。 */
  pending: number | null;
  /** 最近对上的几次，最新的在最后。 */
  hits: Hit[];
  /** 最近一次识别有没有对上。 */
  matched: boolean;
}

export const initTrack = (): FollowTrack => ({ cur: -1, pending: null, hits: [], matched: false });

/** 手动挪过位置：从新位置附近重新找。 */
export function trackFrom(script: FollowScript, pos: number): FollowTrack {
  return { ...initTrack(), cur: pos > 0 ? (script.from[Math.floor(pos)] ?? script.keys.length) - 1 : -1 };
}

/** 识别末尾那几个字词在稿子里最像哪里：连续命中，中间至多容许少量错字、漏字；越远越要对上得多。 */
function find(tail: readonly string[], keys: readonly string[], cur: number, need: number): number | null {
  let best = -Infinity;
  let at: number | null = null;
  // 窗口常切在词中间，允许丢掉最后两个。
  for (let i = tail.length - 1; i > Math.max(-1, tail.length - 4); i--) {
    for (let j = 0; j < keys.length; j++) {
      if (tail[i] !== keys[j]) continue;
      let a = i;
      let b = j;
      let n = 0;
      let miss = 0;
      while (a >= 0 && b >= 0) {
        if (tail[a] === keys[b]) {
          n++;
          a--;
          b--;
        } else if (miss < Math.max(1, Math.floor(n / 4))) {
          miss++;
          if (a > 0 && tail[a - 1] === keys[b]) a--;
          else if (b > 0 && tail[a] === keys[b - 1]) b--;
          else {
            a--;
            b--;
          }
        } else break;
      }
      const away = j > cur + need * 3 || j < cur - 2;
      if (n < (away ? need * 2 : need)) continue;
      const score = n - miss - 0.5 * (tail.length - 1 - i) - 0.03 * Math.abs(j - cur);
      if (score > best) {
        best = score;
        at = j;
      }
    }
  }
  return at;
}

/** 收到一段识别结果，`t` 是这段声音到哪一刻为止（秒）。对不上时位置不变。 */
export function hear(track: FollowTrack, script: FollowScript, text: string, t: number): FollowTrack {
  const r = script.chars ? RULES.chars : RULES.words;
  const tail = units(text).flatMap(keysOf).slice(-r.tail);
  const j = tail.length ? find(tail, script.keys, track.cur, r.need) : null;
  if (j === null) return { ...track, matched: false };
  const near = j <= track.cur + r.far && j >= track.cur - r.far;
  const again = track.pending !== null && j >= track.pending && j - track.pending <= FAR_AGAIN;
  if (!near && !again) return { ...track, pending: j, matched: false };
  return { cur: j, pending: null, matched: true, hits: [...track.hits.filter((h) => h.t >= t - RATE_SPAN), { t, pos: j }] };
}

/**
 * 此刻念到哪（稿子的单元序号）；还没对上过（手动挪过之后也是）时 null。`shown` 是画面上现在的位置，`voiced(a, b)` 是 a 到 b 之间有几秒在出声，
 * `lag` 是识别结果通常晚多久回来（秒）。
 */
export function locate(track: FollowTrack, script: FollowScript, now: number, shown: number, voiced: (a: number, b: number) => number, lag = 0.4): number | null {
  const last = track.hits[track.hits.length - 1];
  if (!last) return null;
  const at = (i: number) => script.at[clampN(i, 0, script.keys.length - 1)]!;
  // 最近一次没有对上：不猜，回到最后认到的地方。
  if (!track.matched) return at(track.cur);
  const r = script.chars ? RULES.chars : RULES.words;
  const first = track.hits[0]!;
  let rate: number = r.rate;
  if (track.hits.length > 3 && last.t - first.t >= 2 && last.pos > first.pos) {
    rate = clampN((last.pos - first.pos) / Math.max(voiced(first.t, last.t), 0.1), r.rate * 0.5, r.rate * 1.6);
  }
  const pos = at(last.pos + Math.floor(rate * Math.min(LEAD + lag, voiced(last.t, now))));
  // 只落后一点点时等着，不往回退；差得更多才是真的重来。
  return pos < shown && shown - pos <= r.wait ? shown : pos;
}

/** 念到结尾了没有：最后一个字词对上，或推到了它。 */
export const followDone = (doc: PrompterDoc, pos: number): boolean => doc.total > 0 && pos >= doc.total - 1;

/** 出过几秒声：每一格电平记一笔，`voiced` 问某一段时间里有几秒在出声。只留最近 20 秒。 */
export class VoiceLog {
  #marks: Array<{ t: number; sum: number }> = [];

  push(t: number, dt: number, speaking: boolean): void {
    const sum = (this.#marks[this.#marks.length - 1]?.sum ?? 0) + (speaking ? dt : 0);
    this.#marks.push({ t, sum });
    while (this.#marks.length > 2 && this.#marks[0]!.t < t - 20) this.#marks.shift();
  }

  /** 到 t 为止一共出了几秒声。 */
  #until(t: number): number {
    let sum = this.#marks[0]?.sum ?? 0;
    for (const m of this.#marks) {
      if (m.t > t) break;
      sum = m.sum;
    }
    return sum;
  }

  readonly voiced = (a: number, b: number): number => Math.max(0, this.#until(b) - this.#until(a));
}

/** 识别结果通常晚多久回来（秒）：第一次按这个算，之后跟着实际的走。 */
const LAG = 0.4;

/**
 * 跟着念一遍：从打开麦克风到关掉。时刻都是声音的时钟（秒），`voice` 每一格电平记一笔，`heard` 收识别结果，`at` 问此刻念到哪。
 */
export class PrompterFollower {
  readonly #script: FollowScript;
  readonly #log = new VoiceLog();
  #track: FollowTrack;
  #lag = LAG;
  /** 这一刻之前说的不算（手动挪过位置）。 */
  #from = 0;
  /** 从哪一刻起的声音没有对上；对上了就是 null。 */
  #missing: number | null = null;

  constructor(doc: PrompterDoc, pos: number) {
    this.#script = followScript(doc);
    this.#track = trackFrom(this.#script, pos);
  }

  voice(t: number, dt: number, speaking: boolean): void {
    this.#log.push(t, dt, speaking);
  }

  /** 手动挪到了 `pos`：从那里重新找。 */
  move(t: number, pos: number): void {
    this.#track = trackFrom(this.#script, pos);
    this.#from = t;
    this.#missing = null;
  }

  /** `t` 是这段声音到哪一刻为止，`now` 是结果回来的时刻。 */
  heard(text: string, t: number, now: number): void {
    if (t <= this.#from) return;
    this.#lag += (clampN(now - t, 0, 2) - this.#lag) * 0.3;
    this.#track = hear(this.#track, this.#script, text, t);
    this.#missing = this.#track.matched ? null : (this.#missing ?? t);
  }

  /** 此刻念到哪；还说不上来时就是画面上现在的位置。 */
  at(now: number, shown: number): number {
    return locate(this.#track, this.#script, now, shown, this.#log.voiced, this.#lag) ?? shown;
  }

  /** 一直在出声，却好一会儿没有对上稿子。 */
  lost(now: number): boolean {
    return this.#missing !== null && this.#log.voiced(this.#missing, now) >= LOST_AFTER;
  }
}
