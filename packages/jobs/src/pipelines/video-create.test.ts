import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VideoPlace } from '../application-ledger.ts';
import { createHeldVideo, mediaFormat, sequenceCanvas, sequenceFrameRate } from './video-create.ts';
import type { PipelineTargets } from './video-target.ts';

/**
 * 从媒体新建的视频按媒体的帧率与画面大小定编辑帧率与画布（架构设计 §7.9「新建视频是流程的一步」）：怎么选、怎么读、怎么交给新建。
 * 读真实文件的部分要 ffmpeg 与 ffprobe，没有时跳过。
 */

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
if (!hasFfmpeg) console.warn('Skipping the media format tests that read files: ffmpeg or ffprobe is missing');

describe('新视频的编辑帧率', () => {
  it('恒定帧率照用，NTSC 帧率保持精确分数', () => {
    expect(sequenceFrameRate({ rate: '24000/1001', average: '24000/1001' })).toEqual({ num: 24000, den: 1001 });
    expect(sequenceFrameRate({ rate: '25/1', average: '25/1' })).toEqual({ num: 25, den: 1 });
    expect(sequenceFrameRate({ rate: '60000/1001', average: null })).toEqual({ num: 60000, den: 1001 });
  });

  it('可变帧率的手机素材按平均帧率，吸附到常见帧率', () => {
    expect(sequenceFrameRate({ rate: '600/1', average: '2997/100' })).toEqual({ num: 30000, den: 1001 });
    expect(sequenceFrameRate({ rate: '90000/1', average: '5994/100' })).toEqual({ num: 60000, den: 1001 });
  });

  it('不在常见帧率附近时取整', () => {
    expect(sequenceFrameRate({ rate: '15/1', average: '15/1' })).toEqual({ num: 15, den: 1 });
    expect(sequenceFrameRate({ rate: '2750/100', average: '2750/100' })).toEqual({ num: 28, den: 1 });
  });

  it('高于 60 时降到 60 以内', () => {
    expect(sequenceFrameRate({ rate: '120/1', average: '120/1' })).toEqual({ num: 60, den: 1 });
    expect(sequenceFrameRate({ rate: '100/1', average: '100/1' })).toEqual({ num: 50, den: 1 });
    expect(sequenceFrameRate({ rate: '240/1', average: '240/1' })).toEqual({ num: 60, den: 1 });
    expect(sequenceFrameRate({ rate: '120000/1001', average: '120000/1001' })).toEqual({ num: 60000, den: 1001 });
  });

  it('两个都认不出时没有（用缺省）', () => {
    expect(sequenceFrameRate({ rate: '0/0', average: '0/0' })).toBeNull();
    expect(sequenceFrameRate({ rate: '', average: null })).toBeNull();
  });
});

describe('新视频的画布', () => {
  const canvas = (width: number, height: number, rotation = 0, sampleAspectRatio: string | null = null) =>
    sequenceCanvas({ width, height, rotation, sampleAspectRatio });

  it('横屏与竖屏照原样', () => {
    expect(canvas(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(canvas(1080, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(canvas(3840, 2160)).toEqual({ width: 3840, height: 2160 });
  });

  it('手机竖拍（编码是横的、转 ±90°）宽高对调', () => {
    expect(canvas(1920, 1080, -90)).toEqual({ width: 1080, height: 1920 });
    expect(canvas(1920, 1080, 90)).toEqual({ width: 1080, height: 1920 });
    expect(canvas(1920, 1080, 180)).toEqual({ width: 1920, height: 1080 });
  });

  it('像素不是方的时按显示宽', () => {
    expect(canvas(720, 480, 0, '32:27')).toEqual({ width: 854, height: 480 });
    expect(canvas(1440, 1080, 0, '4:3')).toEqual({ width: 1920, height: 1080 });
    expect(canvas(1920, 1080, 0, '1:1')).toEqual({ width: 1920, height: 1080 });
  });

  it('奇数边取偶数，太小的不小于 16，太大的按比例缩进 8192', () => {
    expect(canvas(853, 481)).toEqual({ width: 854, height: 482 });
    expect(canvas(8, 8)).toEqual({ width: 16, height: 16 });
    expect(canvas(10240, 4320)).toEqual({ width: 8192, height: 3456 });
  });

  it('读不出宽高时没有（用缺省）', () => {
    expect(canvas(0, 0)).toBeNull();
    expect(canvas(Number.NaN, 1080)).toBeNull();
  });
});

describe.runIf(hasFfmpeg)('读媒体文件的格式', () => {
  let dir: string;
  const ffprobe = async () => ({ command: 'ffprobe', env: process.env });
  const signal = new AbortController().signal;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-media-rate-'));
    const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'ignore' });
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=64x36:rate=24000/1001:duration=1', '-pix_fmt', 'yuv420p', path.join(dir, 'film.mp4'));
    // 手机竖拍的样子：编码是横的，带 -90° 的显示矩阵。
    ffmpeg('-display_rotation', '90', '-i', path.join(dir, 'film.mp4'), '-c', 'copy', path.join(dir, 'portrait.mp4'));
    ffmpeg('-f', 'lavfi', '-i', 'sine=duration=1', path.join(dir, 'voice.m4a'));
    // 带封面的音频：封面是一条 attached_pic 的画面流，不能把它的时基当帧率。
    ffmpeg('-f', 'lavfi', '-i', 'color=c=red:size=64x64:duration=1', '-frames:v', '1', path.join(dir, 'cover.png'));
    ffmpeg(
      '-i',
      path.join(dir, 'voice.m4a'),
      '-i',
      path.join(dir, 'cover.png'),
      '-map',
      '0',
      '-map',
      '1',
      '-c',
      'copy',
      '-disposition:v:0',
      'attached_pic',
      path.join(dir, 'song.m4a'),
    );
    await fs.writeFile(path.join(dir, 'broken.mp4'), 'not media');
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('视频取它的帧率与显示大小', async () => {
    expect(await mediaFormat(ffprobe, path.join(dir, 'film.mp4'), signal)).toEqual({ fps: { num: 24000, den: 1001 }, width: 64, height: 36 });
    expect(await mediaFormat(ffprobe, path.join(dir, 'portrait.mp4'), signal)).toEqual({ fps: { num: 24000, den: 1001 }, width: 36, height: 64 });
  });

  it('音频、带封面的音频、读不出的文件、没有 ffprobe 时是空的', async () => {
    expect(await mediaFormat(ffprobe, path.join(dir, 'voice.m4a'), signal)).toEqual({});
    expect(await mediaFormat(ffprobe, path.join(dir, 'song.m4a'), signal)).toEqual({});
    expect(await mediaFormat(ffprobe, path.join(dir, 'broken.mp4'), signal)).toEqual({});
    expect(await mediaFormat(undefined, path.join(dir, 'film.mp4'), signal)).toEqual({});
  });

  it('中止照样抛出', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(mediaFormat(ffprobe, path.join(dir, 'film.mp4'), controller.signal)).rejects.toThrow();
  });
});

describe('新建时交给目标', () => {
  const setup = async () => {
    const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-create-held-'));
    const reserved: unknown[] = [];
    const created: unknown[] = [];
    const place: VideoPlace = { root: staging, file: 'new', scope: { projectId: 'prj_1' } };
    const targets: Pick<PipelineTargets, 'reserve' | 'create'> = {
      reserve: async (request) => {
        reserved.push(request);
        return place;
      },
      create: async (request) => {
        created.push(request);
        return { videoId: 'vid_new', place, release: () => {} };
      },
    };
    const context = { staging, parentJobId: 'job_1', hold: () => {} };
    return { staging, reserved, created, targets, context, place };
  };

  it('给了格式时随新建交出，占位不带它', async () => {
    const { staging, reserved, created, targets, context, place } = await setup();
    const format = { fps: { num: 24000, den: 1001 }, width: 1080, height: 1920 };
    await createHeldVideo(targets, context, { projectId: 'prj_1', name: 'Clip', format });
    expect(reserved).toEqual([{ projectId: 'prj_1', name: 'Clip' }]);
    expect(created).toEqual([{ projectId: 'prj_1', name: 'Clip', ...format, commandId: 'job_1:create', place }]);
    await fs.rm(staging, { recursive: true, force: true });
  });

  it('格式是空的时不写这些键（用缺省）', async () => {
    const { staging, created, targets, context, place } = await setup();
    await createHeldVideo(targets, context, { projectId: 'prj_1', name: 'Clip', format: {} });
    expect(created).toEqual([{ projectId: 'prj_1', name: 'Clip', commandId: 'job_1:create', place }]);
    await fs.rm(staging, { recursive: true, force: true });
  });
});
