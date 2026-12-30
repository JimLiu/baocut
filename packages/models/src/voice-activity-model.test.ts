import crypto from 'node:crypto';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VOICE_ACTIVITY_MODEL, voiceActivityModelFile } from './voice-activity-model.ts';

describe('随应用分发的语音活动检测模型', () => {
  it('在模型数据目录里，内容与登记的 SHA-256 一致，旁边有来源与许可', () => {
    const file = voiceActivityModelFile({});
    expect(file).not.toBeNull();
    const digest = crypto.createHash('sha256').update(fs.readFileSync(file!)).digest('hex');
    expect(digest).toBe(VOICE_ACTIVITY_MODEL.sha256);
    const copying = fs.readFileSync(file!.replace(/silero-vad-16k\.safetensors$/, 'COPYING.txt'), 'utf8');
    expect(copying).toContain(VOICE_ACTIVITY_MODEL.sha256);
    expect(copying).toContain('MIT License');
  });
});
