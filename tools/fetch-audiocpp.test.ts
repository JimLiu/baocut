import { describe, expect, it } from 'vitest';
import { checkAudioCppLoaders } from './fetch-audiocpp.ts';

const offline = (task: string) => ({ tasks: { [task]: ['offline'] } });
const loaders = {
  ace_music: offline('gen'),
  yue2: offline('gen'),
  qwen3_tts: offline('tts'),
  cohere_asr2: offline('asr'),
  tinyasr: offline('asr'),
  sense_asr: offline('asr'),
  silero_vad: offline('vad'),
  htdemucs: offline('sep'),
  mel_band_roformer: offline('sep'),
};

describe('checkAudioCppLoaders', () => {
  it('accepts an engine with every family the app uses', () => {
    expect(() => checkAudioCppLoaders(JSON.stringify({ loaders }))).not.toThrow();
  });

  it('rejects an engine without ACE Music', () => {
    const { ace_music: _, ...rest } = loaders;
    expect(() => checkAudioCppLoaders(JSON.stringify({ loaders: rest }))).toThrow('ace_music / gen');
  });

  it('rejects a family that only streams', () => {
    const json = JSON.stringify({ loaders: { ...loaders, htdemucs: { tasks: { sep: ['streaming'] } } } });
    expect(() => checkAudioCppLoaders(json)).toThrow('htdemucs / sep');
  });
});
