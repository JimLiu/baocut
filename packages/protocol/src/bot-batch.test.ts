import { describe, expect, it } from 'vitest';
import { batchLanguage, batchReady, batchSource, batchTitle, batchWaitsFor, splitBatchTitle } from './bot-batch.ts';
import { BOT_LIMITS, type WorkItem } from './bot.ts';

type Item = Pick<WorkItem, 'id' | 'batch' | 'status' | 'active' | 'outputs' | 'resolution'>;
const task = (index: number, state: 'queued' | 'working' | 'blocked' | 'needsReview' | 'done' | 'dismissed', video = false, batch = 'b1'): Item =>
  ({
    id: `wi_${index}`,
    batch: { id: batch, index, language: ['en', 'ja', 'es'][index]!, title: 'Talk' },
    status: state === 'queued' ? 'upNext' : state === 'done' || state === 'dismissed' ? 'resolved' : 'active',
    active: state === 'working' || state === 'blocked' || state === 'needsReview' ? { state } : null,
    resolution: state === 'done' || state === 'dismissed' ? { kind: state } : null,
    outputs: video ? [{ kind: 'video', projectId: 'p', videoId: `v_${index}`, label: 'v', version: null }] : [],
  }) as unknown as Item;
const waits = (...items: Item[]) => batchWaitsFor(items[2]!, items)?.id ?? null;
const source = (...items: Item[]) => batchSource(items[2]!, items)?.item.id ?? null;

describe('one video in several languages (BOT-VE-09)', () => {
  it('waits while another task of the batch is under way and no video is ready', () => {
    expect(waits(task(0, 'working'), task(1, 'queued'), task(2, 'queued'))).toBe('wi_0');
    expect(waits(task(0, 'blocked'), task(1, 'queued'), task(2, 'queued'))).toBe('wi_0');
    // 正在改的视频不复制，等它停下。
    expect(waits(task(0, 'working', true), task(1, 'queued'), task(2, 'queued'))).toBe('wi_0');
    expect(waits(task(0, 'needsReview'), task(1, 'queued'), task(2, 'queued'))).toBe('wi_0');
  });

  it('does not wait once a video is ready, or when nobody else is under way', () => {
    expect(waits(task(0, 'needsReview', true), task(1, 'working'), task(2, 'queued'))).toBeNull();
    expect(waits(task(0, 'done', true), task(1, 'queued'), task(2, 'queued'))).toBeNull();
    expect(waits(task(0, 'dismissed'), task(1, 'queued'), task(2, 'queued'))).toBeNull();
    expect(batchWaitsFor({ ...task(2, 'queued'), batch: undefined }, [task(0, 'working')])).toBeNull();
    expect(batchWaitsFor(task(2, 'queued'), [task(0, 'working', false, 'b2')])).toBeNull();
  });

  it('copies from the first ready task in batch order', () => {
    expect(source(task(0, 'working', true), task(1, 'needsReview', true), task(2, 'queued'))).toBe('wi_1');
    expect(source(task(0, 'done', true), task(1, 'needsReview', true), task(2, 'queued'))).toBe('wi_0');
    expect(source(task(0, 'queued'), task(1, 'queued'), task(2, 'done', true))).toBeNull();
  });

  it('counts tasks waiting for review and finished ones as ready, not dismissed ones', () => {
    expect(batchReady([task(0, 'needsReview'), task(1, 'done'), task(2, 'working')])).toBe(2);
    expect(batchReady([task(0, 'dismissed'), task(1, 'queued')])).toBe(0);
  });

  it('keeps the language in a title that is too long', () => {
    const title = batchTitle('x'.repeat(300), 'ja');
    expect([...title]).toHaveLength(BOT_LIMITS.title);
    expect(title.endsWith(` · ${batchLanguage('ja')}`)).toBe(true);
    expect(batchLanguage('not a tag')).toBe('not a tag');
  });

  it('splits the language off a batch title, and leaves other titles whole', () => {
    const { batch } = task(0, 'working');
    const title = batchTitle('Launch · talk', 'ja');
    expect(splitBatchTitle({ title, batch })).toEqual({ head: 'Launch · talk', tail: ` · ${batchLanguage('ja')}` });
    expect(splitBatchTitle({ title: 'Renamed', batch })).toEqual({ head: 'Renamed', tail: '' });
    expect(splitBatchTitle({ title: 'Cut · part 2' })).toEqual({ head: 'Cut · part 2', tail: '' });
  });
});
