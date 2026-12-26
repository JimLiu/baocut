import { describe, expect, it } from 'vitest';
import {
  advance,
  areaToolsTop,
  caretAt,
  carryPosition,
  DEFAULT_PROMPTER,
  type FollowModel,
  gateLevel,
  initGate,
  initRun,
  isSpeaking,
  keyAction,
  lineMap,
  mergePrompterPrefs,
  moveRun,
  nudgeSpeed,
  onPhase,
  parseScript,
  pieces,
  posAt,
  type PrompterEnv,
  prompterPhase,
  type PrompterRun,
  readingTime,
  resizeBox,
  resolveMode,
  snapLine,
  speedOf,
  stepLine,
  stepSentence,
  stripMarkdown,
  toggleRun,
  units,
  yAt,
} from './recording-prompter.ts';

describe('切稿子', () => {
  it('汉字假名谚文按字，泰文按字素，其余按词', () => {
    expect(units('打开 BaoCut，看 3 遍。')).toEqual(['打', '开', 'BaoCut', '看', '3', '遍']);
    expect(units("It's a frame-clock, isn't it?")).toEqual(["It's", 'a', 'frame-clock', "isn't", 'it']);
    expect(units('ひらがな')).toHaveLength(4);
    expect(units('안녕하세요')).toHaveLength(5);
    expect(units('ที่นี่')).toEqual(['ที่', 'นี่']);
    expect(units('مرحبا بكم')).toHaveLength(2);
    expect(units('——……')).toEqual([]);
  });

  it('空行分段，段里换行也断句，序号连续', () => {
    const d = parseScript('第一句。第二句！\n第三句\n\nHello there. Second one.');
    expect(d.sents.map((s) => s.text.trim())).toEqual(['第一句。', '第二句！', '第三句', 'Hello there.', 'Second one.']);
    expect(d.sents.map((s) => s.start)).toEqual([0, 3, 6, 9, 11]);
    expect(d.paras.map((p) => p.length)).toEqual([3, 2]);
    expect(d.sents.map((s) => s.br)).toEqual([false, true, false, false, false]);
    expect([d.total, d.words]).toEqual([13, false]);
    expect(parseScript('Hello there. Second one.').words).toBe(true);
    const none = parseScript(' \n\n……');
    expect([none.total, none.sents.length, none.paras.length]).toEqual([0, 0, 0]);
  });

  it('Markdown 去掉标记，只留要念的字', () => {
    const t = stripMarkdown(
      '---\ntitle: x\n---\n# 标题\n\n看**重点**和 [链接](https://example.com)。\n\n- 第一\n2. 第二\n\n```js\nno()\n```\n> 引用 `code`\n\n| a | b |\n|---|---|\n![图](a.png)',
    );
    expect(t).not.toMatch(/[#*`>]|https|no\(\)|title|---|a\.png/);
    expect(t).toMatch(/^标题\n\n看重点和 链接。\n\n第一\n第二/);
    expect(t).toMatch(/引用 code/);
    expect(stripMarkdown('snake_case_name 与 2 * 3 * 4')).toBe('snake_case_name 与 2 * 3 * 4');
    expect(stripMarkdown('这是 *斜体* 与 _另一种_。')).toBe('这是 斜体 与 另一种。');
  });

  it('改稿之后留在原来那一句，找不到就停在差不多的地方', () => {
    const a = parseScript('一二三。四五六。七八九。');
    expect(carryPosition(a, 4, parseScript('新加的开头。一二三。四五六。七八九。'))).toBe(9);
    expect(carryPosition(a, 4, parseScript('全都换了。'))).toBe(4);
    expect(carryPosition(a, 4, parseScript(''))).toBe(0);
    expect(carryPosition(parseScript(''), 0, a)).toBe(0);
  });

  it('打开编辑时光标在正念到的那一句，重复的句子不认错', () => {
    const text = '好。先说一。\n\n好。再说二。\n好。';
    const d = parseScript(text);
    expect([0, 1, 4, 5, 8, 99].map((pos) => caretAt(text, d, pos))).toEqual([0, 2, 8, 10, 15, 15]);
    expect(caretAt('', parseScript(''), 0)).toBe(0);
  });

  it('上一句先回到本句开头，再往前；下一句到结尾为止', () => {
    const d = parseScript('一二三四。五六七八。');
    expect(stepSentence(d, 6, -1)).toBe(4);
    expect(stepSentence(d, 4, -1)).toBe(0);
    expect(stepSentence(d, 0, -1)).toBe(0);
    expect(stepSentence(d, 1, 1)).toBe(4);
    expect(stepSentence(d, 5, 1)).toBe(8);
  });

  it('当前句切成一个个字词：标点跟着前一个，拼回来一字不差', () => {
    const doc = parseScript('先看，“这个”例子。We call this the frame clock.');
    const cut = doc.sents.map(pieces);
    expect(cut[0]!.map((x) => x.text)).toEqual(['先', '看，“', '这', '个”', '例', '子。']);
    expect(cut[1]!.map((x) => x.text)).toEqual(['We ', 'call ', 'this ', 'the ', 'frame ', 'clock.']);
    expect(cut[1]![0]!.pos).toBe(6);
    doc.sents.forEach((s, i) => {
      expect(cut[i]!.map((x) => x.text).join('')).toBe(s.text);
      expect(cut[i]).toHaveLength(s.len);
    });
  });
});

describe('速度与时长', () => {
  it('没调过时按稿子是字还是词；加减按 10 取整，有上下限', () => {
    expect(speedOf({ words: false }, null)).toBe(220);
    expect(speedOf({ words: true }, null)).toBe(140);
    expect(speedOf({ words: true }, 300)).toBe(300);
    expect(nudgeSpeed(220, 1)).toBe(230);
    expect(nudgeSpeed(60, -1)).toBe(60);
    expect(nudgeSpeed(400, 1)).toBe(400);
  });

  it('念完要多久', () => {
    expect(readingTime(440, 220)).toEqual({ unit: 'minutes', value: 2 });
    expect(readingTime(3, 140)).toEqual({ unit: 'seconds', value: 1 });
    expect(readingTime(19800, 220)).toEqual({ unit: 'hours', value: 1.5 });
  });
});

describe('滚动', () => {
  const env = (patch: Partial<PrompterEnv> = {}): PrompterEnv => ({ microphone: true, permission: true, model: 'ready', language: true, ...patch });

  it('没有麦克风退到匀速，识别用不了退到有声才滚，都写明原因', () => {
    expect(resolveMode('steady', env({ microphone: false, permission: false }))).toEqual({ mode: 'steady', note: null, action: null });
    expect(resolveMode('gated', env()).mode).toBe('gated');
    expect(resolveMode('gated', env({ microphone: false })).mode).toBe('steady');
    expect(resolveMode('follow', env({ microphone: false })).note).toBe('no-microphone');
    expect(resolveMode('follow', env({ permission: false }))).toEqual({ mode: 'steady', note: 'no-permission', action: 'permission' });
    expect(resolveMode('follow', env()).mode).toBe('follow');
    for (const model of ['missing', 'downloading', 'busy', 'slow', 'failed', 'offline', 'unsupported'] satisfies FollowModel[]) {
      expect(resolveMode('follow', env({ model }))).toMatchObject({ mode: 'gated', note: model, action: model === 'missing' ? 'download' : null });
    }
    expect(resolveMode('follow', env({ language: false }))).toMatchObject({ mode: 'gated', note: 'language' });
    // 模型的情形还没问到：先有声才滚，不说原因。
    expect(resolveMode('follow', env({ model: null }))).toEqual({ mode: 'gated', note: null, action: null });
    expect(resolveMode('gated', env({ model: 'missing', language: false })).note).toBeNull();
  });

  it('匀速一直走，有声才滚停顿时停住，跟随不归它管', () => {
    const run = { ...initRun(), playing: true };
    const o = { speed: 240, total: 1000, now: 0, speaking: false };
    expect(advance(run, 0.5, { ...o, mode: 'steady' }).pos).toBe(2);
    expect(advance(run, 0.5, { ...o, mode: 'gated' }).pos).toBe(0);
    expect(advance(run, 0.5, { ...o, mode: 'gated', speaking: true }).pos).toBe(2);
    expect(advance(run, 0.5, { ...o, mode: 'follow', speaking: true })).toBe(run);
    expect(advance(run, 0.5, { ...o, mode: 'steady', total: 1 }).pos).toBe(1);
    expect(advance({ ...run, holdUntil: 10 }, 0.5, { ...o, mode: 'steady' }).pos).toBe(0);
  });

  it('有没有在说话：以环境底噪为准，句子里的小停顿不算停', () => {
    const feed = (levels: number[]) => {
      let g = initGate();
      let now = 0;
      for (const v of levels) g = gateLevel(g, v, 0.1, (now += 100));
      return { g, now };
    };
    const quiet = feed(Array<number>(30).fill(0.12));
    expect(isSpeaking(quiet.g, quiet.now)).toBe(false);
    const talk = feed([...Array<number>(30).fill(0.12), 0.7, 0.75, 0.6]);
    expect(isSpeaking(talk.g, talk.now)).toBe(true);
    expect(isSpeaking(talk.g, talk.now + 500)).toBe(true);
    expect(isSpeaking(talk.g, talk.now + 700)).toBe(false);
    // 一直开着的风扇：过一阵就当成底噪，说话声仍然认得出来。
    const fan = feed(Array<number>(400).fill(0.45));
    expect(isSpeaking(fan.g, fan.now)).toBe(false);
    expect(isSpeaking(gateLevel(fan.g, 0.8, 0.1, fan.now + 100), fan.now + 100)).toBe(true);
    // 连着说半分钟也不会把说话声当成底噪。
    const long = feed(Array.from({ length: 300 }, (_, i) => (i % 8 < 6 ? 0.7 : 0.15)));
    expect(isSpeaking(long.g, long.now)).toBe(true);
  });
});

describe('跟着录制走', () => {
  it('倒计时回到试讲前的起点，录制中自动滚，暂停停下', () => {
    let r = moveRun(initRun(), 30, 500, 'launcher', 0);
    expect(r.start).toBe(30);
    r = { ...toggleRun(r, 500), pos: 80 };
    r = onPhase(r, 'launcher', 'picker');
    expect([r.pos, r.playing]).toEqual([80, true]);
    r = onPhase(r, 'picker', 'countdown');
    expect([r.pos, r.playing]).toEqual([30, false]);
    r = onPhase(onPhase(r, 'countdown', 'starting'), 'starting', 'recording');
    expect(r.playing).toBe(true);
    r = onPhase({ ...r, pos: 90 }, 'recording', 'paused');
    expect([r.pos, r.playing]).toEqual([90, false]);
    r = onPhase(r, 'paused', 'recording');
    expect(r.playing).toBe(true);
    expect(onPhase(r, 'recording', 'finishing').playing).toBe(false);
    r = onPhase(r, 'recording', 'countdown');
    expect([r.pos, r.playing]).toEqual([30, false]);
    expect(onPhase(r, 'countdown', 'launcher').pos).toBe(30);
    expect(onPhase(r, 'finishing', 'closed')).toEqual(initRun());
  });

  it('用户自己按了暂停：录制的继续不替他恢复；重新开始之后照常自动滚', () => {
    let r: PrompterRun = toggleRun(onPhase(initRun(), 'starting', 'recording'), 500);
    expect(r.held).toBe(true);
    r = onPhase(onPhase(r, 'recording', 'paused'), 'paused', 'recording');
    expect(r.playing).toBe(false);
    r = onPhase(onPhase(r, 'recording', 'starting'), 'starting', 'recording');
    expect(r.playing).toBe(true);
    expect(toggleRun({ ...initRun(), pos: 500 }, 500).pos).toBe(0);
  });

  it('手动滚动优先：滚着时停 1.5 秒再接着走，录制中挪位置不改起点', () => {
    const run = { ...initRun(), playing: true, start: 5 };
    const r = moveRun(run, 60, 500, 'recording', 1000);
    expect([r.pos, r.start, r.holdUntil]).toEqual([60, 5, 2500]);
    expect(moveRun(run, 900, 500, 'recording', 0).pos).toBe(500);
    expect(moveRun(initRun(), -5, 500, 'paused', 0).pos).toBe(0);
    expect(moveRun(initRun(), 9, 500, 'paused', 0).start).toBe(0);
  });
});

describe('位置与像素', () => {
  it('按行换算：一行有几句、一句占几行都匀着走', () => {
    const d = parseScript('一二。三四。五六七八九十。');
    const lines = lineMap(d, [[{ y: 0, w: 40 }], [{ y: 0, w: 40 }], [{ y: 50, w: 80 }, { y: 100, w: 40 }]]);
    expect(lines).toEqual([
      { y: 0, pos: 0 },
      { y: 50, pos: 4 },
      { y: 100, pos: 8 },
    ]);
    expect([0, 1, 2, 3, 4, 6, 8, 10].map((p) => yAt(lines, p))).toEqual([0, 12.5, 25, 37.5, 50, 75, 100, 100]);
    for (const p of [0, 1.5, 4, 7, 8]) expect(posAt(lines, yAt(lines, p))).toBeCloseTo(p, 9);
    expect(posAt(lines, -20)).toBe(0);
    expect([3.9, 4, 7.9, 10].map((p) => snapLine(lines, p))).toEqual([0, 50, 50, 100]);
    expect([lineMap(parseScript(''), []), yAt([], 3), posAt([], 10), snapLine([], 1)]).toEqual([[], 0, 0, 0]);
  });

  it('一行一行地走：到头停住', () => {
    const lines = [
      { y: 0, pos: 0 },
      { y: 48, pos: 9 },
      { y: 120, pos: 20 },
    ];
    expect(stepLine(lines, 0, 1)).toBe(9);
    expect(stepLine(lines, 12, -1)).toBe(9);
    expect(stepLine(lines, 9, -1)).toBe(0);
    expect(stepLine(lines, 24, 1)).toBe(24);
    expect(stepLine([], 0, -1)).toBe(0);
  });

  it('缩放时对边不动，不小于 320 × 120', () => {
    const b = { x: 400, y: 100, width: 640, height: 240 };
    expect(resizeBox(b, 'se', 60, 20)).toEqual({ x: 400, y: 100, width: 700, height: 260 });
    expect(resizeBox(b, 'nw', 900, 900)).toEqual({ x: 720, y: 220, width: 320, height: 120 });
    expect(resizeBox(b, 'e', -900, 50)).toEqual({ x: 400, y: 100, width: 320, height: 240 });
  });
});

it('键盘：编辑时只接 Esc，焦点在按钮上时空格让给按钮', () => {
  expect(keyAction(' ')).toBe('toggle');
  expect(keyAction(' ', { onControl: true })).toBeNull();
  expect(keyAction('PageDown')).toBe('next');
  expect(keyAction('ArrowUp')).toBe('line-prev');
  expect(keyAction('ArrowRight')).toBe('faster');
  expect(keyAction('ArrowDown', { editing: true })).toBeNull();
  expect(keyAction('Escape', { editing: true })).toBe('blur');
  expect(keyAction('a')).toBeNull();
});

it('读回记住的设置：不认识的值退回缺省，数值收进范围', () => {
  expect(mergePrompterPrefs(null)).toEqual(DEFAULT_PROMPTER);
  const v = mergePrompterPrefs({ open: true, text: '稿子', mode: 'magic', speed: 9999, size: 10, alpha: 'x', box: { x: 1, y: 2, width: 'a', height: 3 } });
  expect([v.open, v.text, v.mode, v.speed, v.size, v.alpha, v.box]).toEqual([true, '稿子', 'steady', 400, 20, 80, null]);
  expect(mergePrompterPrefs({ box: { x: 1, y: 2, width: 3, height: 4 } }).box).toEqual({ x: 1, y: 2, width: 3, height: 4 });
});

describe('录制走到哪一步', () => {
  it('正在录的那次优先，没有时看启动器与选取；两样都没有时不知道', () => {
    expect(prompterPhase(null, 'launcher')).toBe('launcher');
    expect(prompterPhase(null, 'picker')).toBe('picker');
    expect(prompterPhase('preparing', 'picker')).toBe('starting');
    expect(prompterPhase('countdown', null)).toBe('countdown');
    expect(prompterPhase('recording', null)).toBe('recording');
    expect(prompterPhase('paused', null)).toBe('paused');
    for (const state of ['stopping', 'finalizing', 'importing'] as const) expect(prompterPhase(state, null)).toBe('finishing');
    // 录完、丢弃与出错之后不算在录。
    expect(prompterPhase('in-timeline', 'launcher')).toBe('launcher');
    expect(prompterPhase('discarded', null)).toBeNull();
    expect(prompterPhase(null, null)).toBeNull();
  });
});

describe('区域工具条让开提词窗', () => {
  const screen = { x: 1440, y: 0, width: 1440, height: 900 };
  it('压住时让到下面 12，不相交或下面放不下时不动', () => {
    expect(areaToolsTop(null, screen)).toBe(48);
    expect(areaToolsTop({ x: 1840, y: 25, width: 640, height: 240 }, screen)).toBe(277);
    // 在另一块屏幕上，或在角落里。
    expect(areaToolsTop({ x: 400, y: 25, width: 640, height: 240 }, screen)).toBe(48);
    expect(areaToolsTop({ x: 1440, y: 25, width: 320, height: 120 }, screen)).toBe(48);
    expect(areaToolsTop({ x: 1440, y: 25, width: 1440, height: 860 }, screen)).toBe(48);
  });
});
