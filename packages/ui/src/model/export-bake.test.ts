import { describe, expect, it } from 'vitest';
import type { JobRecord, VideoSnapshot } from '@baocut/protocol';
import { bakeProgress, liveBake, remainingBake } from './export-bake.ts';

const fps = { num: 30, den: 1 };

/** 一部视频：c1 没有替身，c2 的替身可用（不是烘焙记录、帧率一致），t1 是文字。 */
function video(): VideoSnapshot {
  return {
    assets: {
      bundle: { revisions: { r1: { bundle: { bundleId: 'b', revision: 'm1' } } } },
      standIn: { revisions: { r1: { provenance: { origin: 'import' }, video: { frameRate: { kind: 'cfr', rate: fps } } } } },
    },
    sequences: {
      s1: {
        fps,
        items: [
          { id: 'c1', type: 'composition', source: { assetRef: { id: 'bundle', revision: 'r1' } } },
          { id: 'c2', type: 'composition', source: { assetRef: { id: 'bundle', revision: 'r1' } }, prerender: { id: 'standIn', revision: 'r1' } },
          { id: 't1', type: 'text' },
        ],
      },
    },
  } as unknown as VideoSnapshot;
}

function job(over: Partial<JobRecord>): JobRecord {
  return { jobId: 'j', kind: 'bake', videoId: 'v', state: 'running', createdAt: '2026-12-02T00:00:00Z', ...over } as JobRecord;
}

describe('export-bake', () => {
  it('remainingBake：只留还在视频里、没有可用替身的代码画面；视频没读到时照原样', () => {
    expect(remainingBake(video(), ['c1', 'c2', 't1', 'gone'])).toEqual(['c1']);
    expect(remainingBake(null, ['c1', 'c2'])).toEqual(['c1', 'c2']);
  });

  it('liveBake：这部视频最新的排队或在跑的烘焙任务', () => {
    const jobs = [
      job({ jobId: 'old', createdAt: '2026-12-02T00:00:00Z' }),
      job({ jobId: 'new', state: 'queued', createdAt: '2026-12-02T00:01:00Z' }),
      job({ jobId: 'done', state: 'completed', createdAt: '2026-12-02T00:02:00Z' }),
      job({ jobId: 'other', videoId: 'v2', createdAt: '2026-12-02T00:03:00Z' }),
      job({ jobId: 'export', kind: 'export', createdAt: '2026-12-02T00:04:00Z' }),
    ];
    expect(liveBake(jobs, 'v')?.jobId).toBe('new');
    expect(liveBake(jobs, 'v3')).toBeNull();
  });

  it('bakeProgress：按每段的帧数累计出烘到第几段', () => {
    const bakes = [
      { itemId: 'a', name: 'Intro', frames: 100 },
      { itemId: 'b', name: null, frames: 50 },
      { itemId: 'c', name: 'Outro', frames: 50 },
    ] as JobRecord['bakes'];
    expect(bakeProgress({ state: 'running', bakes, progress: { done: 120, total: 200, unit: 'frames' } } as JobRecord)).toEqual({
      done: 1,
      count: 3,
      current: null,
      pct: 60,
    });
    expect(bakeProgress({ state: 'running', bakes, progress: { done: 150, total: 200, unit: 'frames' } } as JobRecord)).toMatchObject({
      done: 2,
      current: 'Outro',
    });
    expect(bakeProgress({ state: 'running', bakes } as JobRecord)).toEqual({ done: 0, count: 3, current: 'Intro', pct: null });
    // 导入时起的后台烘焙只有一段。
    expect(bakeProgress({ state: 'completed' } as JobRecord)).toMatchObject({ done: 1, count: 1 });
  });
});
