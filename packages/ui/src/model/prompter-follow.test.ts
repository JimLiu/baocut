import { describe, expect, it } from 'vitest';
import enCase from './fixtures/prompter-follow.en.json';
import zhCase from './fixtures/prompter-follow.zh.json';
import { followScript, hear, initTrack, locate, PrompterFollower, trackFrom, VoiceLog, type FollowScript, type FollowTrack } from './prompter-follow.ts';
import { parseScript, sentenceAt, units } from './recording-prompter.ts';

/*
 * 夹具是两段系统语音合成的录音：`script` 是稿子（一行一句），`spoken` 是实际念的每个词与时刻（毫秒；故意插话、重来、跳段），
 * `heard` 是真的 Qwen3-ASR 0.6B 每 0.8 秒识别最近 4 秒得到的文字与那一刻（秒）。
 */
interface Case {
  script: string[];
  spoken: Array<[number, number, string]>;
  heard: Array<[number, string]>;
}
const CASES: Record<'zh' | 'en', Case> = { zh: zhCase as unknown as Case, en: enCase as unknown as Case };

const plain = (s: string) => units(s.toLowerCase()).flatMap((u) => u.split(/['’.\-]/));

/** 念出来的每个字词对应稿子里第几个；插话是 null。以连着 4 个一样的为种子，就近对上。 */
function truth(c: Case): Array<{ from: number; to: number; pos: number | null }> {
  const said = c.spoken.flatMap(([a, b, text]) => {
    const u = plain(text);
    return u.map((key, i) => ({ key, from: (a + ((b - a) * i) / u.length) / 1000, to: (a + ((b - a) * (i + 1)) / u.length) / 1000 }));
  });
  const script = plain(c.script.join('\n'));
  const out: Array<{ from: number; to: number; pos: number | null }> = said.map((x) => ({ from: x.from, to: x.to, pos: null }));
  let last = -1;
  for (let i = 0; i + 4 <= said.length; ) {
    let at = -1;
    for (let j = 0; j + 4 <= script.length; j++) {
      if ([0, 1, 2, 3].every((k) => said[i + k]!.key === script[j + k]) && (at < 0 || Math.abs(j - last - 1) < Math.abs(at - last - 1))) at = j;
    }
    if (at < 0) {
      i++;
      continue;
    }
    let n = 0;
    while (i + n < said.length && at + n < script.length && said[i + n]!.key === script[at + n]) out[i + n++]!.pos = at + n - 1;
    last = at + n - 1;
    i += n;
  }
  return out;
}

/** 照着时间走一遍，出声念稿的时刻里当前句对了几成。 */
function score(c: Case, lag: number, script = c.script.join('\n')) {
  const doc = parseScript(script);
  const follow = followScript(doc);
  const said = truth(c);
  const speaking = (t: number) => said.find((x) => t >= x.from && t < x.to);
  const log = new VoiceLog();
  let track: FollowTrack = initTrack();
  let shown = 0;
  let k = 0;
  let ok = 0;
  let all = 0;
  const end = said[said.length - 1]!.to;
  for (let i = 0; i < end * 10; i++) {
    const t = i / 10;
    log.push(t, 0.1, !!speaking(t));
    while (k < c.heard.length && c.heard[k]![0] + lag <= t + 1e-9) {
      track = hear(track, follow, c.heard[k]![1], c.heard[k]![0]);
      k++;
    }
    shown = locate(track, follow, t, shown, log.voiced, lag) ?? shown;
    const now = speaking(t);
    if (t < 2 || !now || now.pos === null) continue;
    all++;
    if (sentenceAt(doc, shown) === sentenceAt(doc, follow.at[now.pos]!)) ok++;
  }
  return ok / all;
}

describe('跟着真的识别结果走', () => {
  it('出声念稿的时刻里，当前句至少 85% 是对的', () => {
    expect(score(CASES.zh, 0.4)).toBeGreaterThan(0.88);
    expect(score(CASES.en, 0.4)).toBeGreaterThan(0.85);
  });

  it('识别要一秒才回来时也只差一点', () => {
    expect(score(CASES.zh, 1)).toBeGreaterThan(0.82);
    expect(score(CASES.en, 1)).toBeGreaterThan(0.8);
  });

  it('稿子每 9 个字错一个，照样跟得上', () => {
    const wrong = CASES.zh.script.join('\n').replace(/\p{L}/gu, (c, i: number) => (i % 9 === 4 ? '他' : c));
    expect(score(CASES.zh, 0.4, wrong)).toBeGreaterThan(0.85);
  });
});

describe('在稿子里找位置', () => {
  const scriptOf = (text: string) => followScript(parseScript(text));
  const run = (script: FollowScript, heard: string[], from = initTrack()) => heard.reduce((t, x, i) => hear(t, script, x, i * 0.8), from);
  const long = '第一步先写稿子。第二步打开录制面板选好屏幕。第三步按下开始按钮等倒计时结束。第四步对着镜头把稿子念完就行。第五步停止录制检查一下声音和画面。最后导出视频发给大家看看。';

  it('对上就走过去，窗口末尾切碎的一两个字不碍事', () => {
    const s = scriptOf(long);
    expect(run(s, ['第一步先写稿']).cur).toBe(5);
    expect(run(s, ['第一步先写稿子哈呃']).cur).toBe(6);
  });

  it('稿子里没有的话停在原位', () => {
    const s = scriptOf(long);
    const at = run(s, ['第一步先写稿子']);
    const off = hear(at, s, '对了我昨天去吃了一顿火锅', 3);
    expect([off.cur, off.matched]).toEqual([6, false]);
  });

  it('只零散对上两个字不算；往回要多对上几个', () => {
    const s = scriptOf(long);
    const at = run(s, ['第二步打开录制面板选好屏幕']);
    expect(at.cur).toBe(19);
    expect(hear(at, s, '那个稿子', 3).cur).toBe(19);
    expect(hear(at, s, '第一步先写稿子', 3).cur).toBe(6);
  });

  it('很远的地方要连着两次都指过去才跳', () => {
    const s = scriptOf(long);
    const at = run(s, ['第一步先写稿子']);
    const once = hear(at, s, '最后导出视频发给大家', 2);
    expect([once.cur, once.matched]).toEqual([6, false]);
    const twice = hear(once, s, '最后导出视频发给大家看看', 2.8);
    expect([twice.cur, twice.matched]).toEqual([s.keys.length - 1, true]);
  });

  it('同一句话出现两次，取离得近的', () => {
    const s = scriptOf('大家好欢迎收看。今天讲字幕怎么做。大家好欢迎收看。');
    expect(run(s, ['大家好欢迎收看']).cur).toBe(6);
  });

  it('全半角、大小写、撇号、连字符与繁简写法不同都对得上', () => {
    expect(run(scriptOf("It's a Frame-Clock, OK?"), ['its a frame clock ok']).cur).toBe(4);
    expect(run(scriptOf('打開錄製面板，選好螢幕。'), ['打开录制面板选好']).cur).toBe(7);
    expect(run(scriptOf('ＡＩ 工具很好用'), ['ai工具很好用']).cur).toBe(5);
  });

  it('不用空格分词的文字与从右往左的文字', () => {
    expect(run(scriptOf('สวัสดีครับ วันนี้เราจะพูดถึงวิดีโอ'), ['สวัสดีครับ วันนี้เรา']).matched).toBe(true);
    expect(run(scriptOf('مرحبا بكم في هذا الدرس الجديد'), ['مرحبا بكم في هذا']).cur).toBe(3);
  });

  it('连字符的词在稿子里只算一个：位置对应得回去', () => {
    const s = scriptOf('We use the frame-clock here today.');
    expect(s.at).toEqual([0, 1, 2, 3, 3, 4, 5]);
    expect(trackFrom(s, 4).cur).toBe(4);
    expect(trackFrom(s, 0).cur).toBe(-1);
    expect(trackFrom(s, 99).cur).toBe(6);
  });
});

describe('往前推', () => {
  const doc = parseScript('一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十');
  const s = followScript(doc);
  const track = hear(initTrack(), s, '一二三四五', 4);

  it('只推出声的那段时间，最多一秒多；没对上时退回认到的地方', () => {
    expect(locate(track, s, 4, 0, () => 0)).toBe(4);
    expect(locate(track, s, 5, 0, () => 1)).toBe(8);
    expect(locate(track, s, 20, 0, () => 16)).toBe(11);
    expect(locate({ ...track, matched: false }, s, 5, 8, () => 1)).toBe(4);
    expect(locate(initTrack(), s, 5, 3, () => 1)).toBeNull();
  });

  it('只比画面落后一点时等着，落后很多才往回', () => {
    expect(locate(track, s, 4, 9, () => 0)).toBe(9);
    expect(locate(track, s, 4, 25, () => 0)).toBe(4);
  });

  it('记下出过几秒声', () => {
    const log = new VoiceLog();
    for (let i = 0; i < 20; i++) log.push(i / 10, 0.1, i >= 10);
    expect(log.voiced(0, 0.9)).toBeCloseTo(0);
    expect(log.voiced(0.5, 1.9)).toBeCloseTo(1);
  });
});

describe('跟着念一遍', () => {
  const doc = parseScript('第一步先写稿子。第二步打开录制面板选好屏幕。第三步按下开始按钮等倒计时结束。');
  /** 一直出声，从 `from` 秒走到 `to` 秒。 */
  const talk = (who: PrompterFollower, from: number, to: number) => {
    for (let t = from; t < to; t += 0.1) who.voice(t, 0.1, true);
  };

  it('没听到之前停在画面上的位置；听到了就走，停顿时不往前推', () => {
    const who = new PrompterFollower(doc, 0);
    expect(who.at(1, 0)).toBe(0);
    talk(who, 0, 1.5);
    who.heard('第一步先写稿子', 1.5, 1.9);
    const at = who.at(1.9, 0);
    expect(at).toBeGreaterThanOrEqual(6);
    expect(who.at(8, at)).toBeLessThanOrEqual(at + 3);
    expect(who.lost(8)).toBe(false);
  });

  it('从中间接着念：就近找，不用从头对', () => {
    const who = new PrompterFollower(doc, 7);
    who.heard('第二步打开录制', 1, 1.4);
    expect(who.at(1, 7)).toBeGreaterThanOrEqual(13);
  });

  it('手动挪过：之前说的话不再算数，从新位置接着找', () => {
    const who = new PrompterFollower(doc, 0);
    who.heard('第一步先写稿子', 1.5, 1.9);
    who.move(3, 20);
    expect(who.at(3, 20)).toBe(20);
    who.heard('第一步先写稿子', 2.8, 3.2);
    expect(who.at(3.2, 20)).toBe(20);
    who.heard('第三步按下开始', 5, 5.4);
    expect(who.at(5, 20)).toBeGreaterThanOrEqual(26);
  });

  it('一直在说却对不上：出声满 5 秒才算，对上或挪过就好', () => {
    const who = new PrompterFollower(doc, 0);
    who.heard('今天天气真不错啊', 1, 1.4);
    expect(who.lost(20)).toBe(false);
    talk(who, 1, 5.5);
    expect(who.lost(5.5)).toBe(false);
    talk(who, 5.5, 6.5);
    who.heard('我们晚上去吃火锅吧', 6, 6.4);
    expect(who.lost(6.5)).toBe(true);
    who.heard('第一步先写稿子', 7, 7.4);
    expect(who.lost(7.4)).toBe(false);
    who.heard('我们晚上去吃火锅吧', 8, 8.4);
    talk(who, 8, 14);
    expect(who.lost(14)).toBe(true);
    who.move(15, 3);
    expect(who.lost(15)).toBe(false);
  });
});
