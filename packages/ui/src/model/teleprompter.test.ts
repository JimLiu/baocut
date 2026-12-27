import { describe, expect, it } from 'vitest';
import {
  clampTeleprompterFontSize,
  clampTeleprompterSpeed,
  DEFAULT_TELEPROMPTER,
  focusBand,
  getFrame,
  isAtBottom,
  isAtEnd,
  maxScrollTop,
  nextScrollTop,
  normalizeTeleprompter,
  resizeTeleprompter,
  resolvePosition,
  TELEPROMPTER,
} from './teleprompter.ts';

describe('teleprompter preferences', () => {
  it('normalizes stored values and clamps out-of-range fields', () => {
    expect(normalizeTeleprompter(null)).toEqual(DEFAULT_TELEPROMPTER);
    expect(normalizeTeleprompter({ text: 3, speed: 'fast', fontSize: NaN, mirrored: 'yes', w: 10, h: 9999, pos: { x: 'a', y: 2 } })).toEqual({
      ...DEFAULT_TELEPROMPTER,
      w: TELEPROMPTER.minW,
      h: TELEPROMPTER.maxH,
    });
    expect(normalizeTeleprompter({ text: '稿子', speed: 150, fontSize: 1, mirrored: true, w: 900, h: 10, pos: { x: 12.4, y: 30.6 } })).toEqual({
      text: '稿子',
      speed: TELEPROMPTER.maxSpeed,
      fontSize: TELEPROMPTER.minFont,
      mirrored: true,
      w: TELEPROMPTER.maxW,
      h: TELEPROMPTER.minH,
      pos: { x: 12, y: 31 },
    });
    expect(clampTeleprompterSpeed(19.4)).toBe(19);
    expect(clampTeleprompterFontSize(49)).toBe(TELEPROMPTER.maxFont);
  });
});

describe('teleprompter scrolling', () => {
  it('caps frame elapsed time at 100ms and ignores invalid timestamps', () => {
    expect(getFrame(null, 1000)).toEqual({ elapsedMs: 0, nextTimestamp: 1000 });
    expect(getFrame(1000, 1016)).toEqual({ elapsedMs: 16, nextTimestamp: 1016 });
    expect(getFrame(1016, 1010)).toEqual({ elapsedMs: 0, nextTimestamp: 1010 });
    expect(getFrame(1010, 1510)).toEqual({ elapsedMs: 100, nextTimestamp: 1510 });
    expect(getFrame(1010, NaN)).toEqual({ elapsedMs: 0, nextTimestamp: null });
  });

  it('advances by px/s without passing the bottom and keeps fractional progress', () => {
    expect(nextScrollTop(0, 20, 500, 1000)).toBe(10);
    expect(nextScrollTop(990, 20, 500, 1000)).toBe(1000);
    expect(nextScrollTop(0, 999, 1000, 5000)).toBe(100);
    let pos = 0;
    for (let i = 0; i < 60; i++) pos = nextScrollTop(pos, 10, 1000 / 60, 1000);
    expect(Math.abs(pos - 10)).toBeLessThan(1e-6);
  });

  it('hands control back to the DOM after a manual scroll beyond 1px', () => {
    expect(resolvePosition(10.4, 10)).toBe(10.4);
    expect(resolvePosition(10.4, 12)).toBe(12);
    expect(resolvePosition(10.4, 9.2)).toBe(9.2);
    expect(resolvePosition(10.4, NaN)).toBe(10.4);
    expect(resolvePosition(NaN, 7)).toBe(7);
    expect(resolvePosition(-5, 0.2)).toBe(0.2);
  });

  it('reports the end only when content scrolls, and treats the end-of-text padding as the bottom', () => {
    expect(maxScrollTop(900, 500)).toBe(400);
    expect(maxScrollTop(300, 500)).toBe(0);
    expect(isAtEnd(0, 0)).toBe(false);
    expect(isAtEnd(399.2, 400)).toBe(true);
    expect(isAtEnd(398, 400)).toBe(false);
    expect(isAtBottom(1939, 2500, 539, 20)).toBe(true);
    expect(isAtBottom(1961, 2500, 539, 20)).toBe(true);
    expect(isAtBottom(1930, 2500, 539, 20)).toBe(false);
    expect(isAtBottom(0, 500, 539, 20)).toBe(false);
    expect(isAtBottom(0, 2500, 539, 0)).toBe(false);
  });
});

describe('teleprompter active-line gradient band', () => {
  it('centres on the reading line half a line below the top and spans one line above and below', () => {
    expect(focusBand(16, 40)).toEqual({ center: 36, top: -4, height: 80 });
    const b = focusBand(16, 38.4);
    expect(Math.abs(b.center - 35.2)).toBeLessThan(1e-9);
    expect(Math.abs(b.top - -3.2)).toBeLessThan(1e-9);
    expect(Math.abs(b.height - 76.8)).toBeLessThan(1e-9);
    expect(focusBand(0, 40)).toEqual({ center: 20, top: -20, height: 80 });
    expect(focusBand(NaN, 40)).toEqual({ center: 20, top: -20, height: 80 });
    expect(focusBand(16, 0)).toEqual({ center: 16, top: 16, height: 0 });
    expect(focusBand(-10, NaN)).toEqual({ center: 0, top: 0, height: 0 });
  });
});

describe('teleprompter resizing', () => {
  it('clamps to 360×400–640×720 and keeps the opposite corner fixed', () => {
    const start = { x: 100, y: 100, w: 400, h: 540 };
    expect(resizeTeleprompter(start, 'se', 40, 20)).toEqual({ x: 100, y: 100, w: 440, h: 560 });
    expect(resizeTeleprompter(start, 'nw', -20, -20)).toEqual({ x: 80, y: 80, w: 420, h: 560 });
    expect(resizeTeleprompter(start, 'sw', -50, 30)).toEqual({ x: 50, y: 100, w: 450, h: 570 });
    expect(resizeTeleprompter(start, 'ne', 50, -50)).toEqual({ x: 100, y: 50, w: 450, h: 590 });
    expect(resizeTeleprompter(start, 'se', -9999, -9999)).toEqual({ x: 100, y: 100, w: 360, h: 400 });
    expect(resizeTeleprompter(start, 'se', 9999, 9999)).toEqual({ x: 100, y: 100, w: 640, h: 720 });
  });
});
