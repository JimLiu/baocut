import { describe, expect, it } from 'vitest';
import type { Sequence, Track } from '@baocut/protocol';
import { applyTrackDraft } from './item-draft.ts';
import { clampPercent, trackDb, trackPercent, trackVolumeAdjusted, trackVolumeIcon, trackVolumeReadout } from './track-volume.ts';

const track = (patch: Partial<Track> = {}): Track => ({
  id: 'trk_a1',
  order: 0,
  kind: 'audio',
  locked: false,
  visible: true,
  muted: false,
  solo: { enabled: false, group: 'audio' },
  ...patch,
});

describe('track volume', () => {
  it('reads a missing volume as 100% and clamps typed values to 0–400', () => {
    expect(trackPercent(track())).toBe(100);
    expect(trackPercent(track({ volume: 0.704 }))).toBe(70);
    expect(trackPercent(track({ volume: 9 }))).toBe(400);
    expect(clampPercent(-5)).toBe(0);
    expect(clampPercent(Number.NaN)).toBe(100);
    expect(trackVolumeAdjusted(track())).toBe(false);
    expect(trackVolumeAdjusted(track({ volume: 1 }))).toBe(false);
    expect(trackVolumeAdjusted(track({ volume: 0.5 }))).toBe(true);
  });

  it('draws the speaker by level, muted or zero as off', () => {
    expect(trackVolumeIcon(track({ muted: true, volume: 2 }))).toBe('off');
    expect(trackVolumeIcon(track({ volume: 0 }))).toBe('off');
    expect(trackVolumeIcon(track({ volume: 0.4 }))).toBe('low');
    expect(trackVolumeIcon(track())).toBe('full');
    expect(trackVolumeIcon(track({ volume: 1.5 }))).toBe('full');
  });

  it('writes the percent with its dB', () => {
    expect(trackDb(0)).toBe('−∞ dB');
    expect(trackDb(100)).toBe('0.0 dB');
    expect(trackDb(50)).toBe('−6.0 dB');
    expect(trackDb(200)).toBe('+6.0 dB');
    expect(trackVolumeReadout(70)).toContain('−3.1 dB');
    expect(trackVolumeReadout(70)).toContain('70');
  });

  it('overlays a dragged volume only on the revision it was made for', () => {
    const sequence = { revision: 'r2', tracks: [track(), track({ id: 'trk_a2', order: 1 })] } as unknown as Sequence;
    const shown = applyTrackDraft(sequence, { trackId: 'trk_a2', revision: 'r2', volume: 0.3 });
    expect(shown.tracks[1]!.volume).toBe(0.3);
    expect(shown.tracks[0]).toBe(sequence.tracks[0]);
    expect(applyTrackDraft(sequence, { trackId: 'trk_a2', revision: 'r1', volume: 0.3 })).toBe(sequence);
    expect(applyTrackDraft(sequence, { trackId: 'trk_x', revision: 'r2', volume: 0.3 })).toBe(sequence);
    expect(applyTrackDraft(sequence, null)).toBe(sequence);
  });
});
