import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_CPP_RELEASE as release } from '../packages/models/src/audio-cpp-engine.ts';
import { audioCppBuildPlan, checkAudioCppLoaders, fetchAudioCpp, stageAudioCpp } from './fetch-audiocpp.ts';

describe('pinned audio.cpp build', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses one source revision and the requested portable backend for every package', () => {
    expect(release.revision).toMatch(/^[a-f0-9]{40}$/);
    expect(release.source.url).toMatch(new RegExp(`/${release.revision}$`));
    expect(release.version).toContain(release.revision.slice(0, 9));
    expect(release.source.sha256).toMatch(/^[a-f0-9]{64}$/);
    for (const platform of ['win32', 'linux']) {
      for (const variant of ['cpu', 'cuda', 'vulkan']) {
        const { flags, cli } = audioCppBuildPlan({ platform, arch: 'x64', variant });
        expect(cli.endsWith('.exe')).toBe(platform === 'win32');
        expect(flags).toContain('-DENGINE_ENABLE_CPU_ALL_VARIANTS=ON');
        expect(flags).toContain('-DENGINE_ENABLE_NATIVE_CPU=OFF');
        expect(flags).toContain(`-DENGINE_ENABLE_VULKAN=${variant === 'cpu' ? 'OFF' : 'ON'}`);
      }
    }
    expect(audioCppBuildPlan({ platform: 'darwin', arch: 'arm64' }).flags).toContain('-DENGINE_ENABLE_METAL=ON');
    expect(audioCppBuildPlan({ platform: 'darwin', arch: 'x64' }).flags).toContain('-DENGINE_ENABLE_METAL=OFF');
    expect(() => audioCppBuildPlan({ platform: 'win32', arch: 'arm64' })).toThrow('has no build');
  });

  const loader = (task: string) => ({ tasks: { [task]: ['offline'] } });
  const loaders = {
    yue2: loader('gen'), qwen3_tts: loader('tts'), cohere_asr2: loader('asr'),
    htdemucs: loader('sep'), mel_band_roformer: loader('sep'),
  };

  it('rejects the previous loader set even when YuE2 is present', () => {
    expect(() => checkAudioCppLoaders(JSON.stringify({ loaders }))).toThrow('ace_music');
    expect(() => checkAudioCppLoaders(JSON.stringify({ loaders: { ...loaders, ace_music: loader('gen') } }))).not.toThrow();
  });

  it.skipIf(process.platform === 'win32').each(['bin', 'bin/Release'])('checks both binaries from %s and restores damaged files from cache', async (output) => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-audiocpp-'));
    try {
      const options = {
        platform: process.platform, arch: process.arch, variant: 'cpu', log: () => {},
        cacheDir: path.join(cwd, 'cache'), dest: path.join(cwd, 'packaged', 'audio cpp'),
      };
      const plan = audioCppBuildPlan(options);
      const stage = path.join(options.cacheDir, plan.key);
      const bin = path.join(cwd, 'build', output);
      await fs.mkdir(stage, { recursive: true });
      await fs.mkdir(bin, { recursive: true });
      await fs.mkdir(path.join(cwd, 'src'));
      await fs.writeFile(path.join(cwd, 'src', 'LICENSE'), 'license');
      await fs.writeFile(path.join(bin, 'unrelated.txt'), 'unused');
      const script = `#!/usr/bin/env node
console.log(process.argv.includes('--version')
  ? 'audio.cpp ${release.version}\\nbackends: ${plan.backend}'
  : JSON.stringify(${JSON.stringify({ loaders: { ...loaders, ace_music: loader('gen') }, devices: [{ backend: 'cpu' }] })}));
`;
      for (const file of [plan.cli, plan.server]) await fs.writeFile(path.join(bin, file), script, { mode: 0o755 });
      await stageAudioCpp(cwd, plan, stage);
      const cli = await fetchAudioCpp(options);
      expect(await fs.readFile(cli, 'utf8')).toBe(script);
      expect(await fs.readdir(options.dest)).not.toContain('unrelated.txt');
      const server = path.join(options.dest, plan.server);
      await fs.writeFile(server, 'bad build');
      await fetchAudioCpp(options);
      expect(await fs.readFile(server, 'utf8')).toBe(script);
      await fs.chmod(cli, 0o644);
      await fetchAudioCpp(options);
      await fs.access(cli, fs.constants.X_OK);
    } finally {
      await fs.rm(cwd, { recursive: true, force: true });
    }
  });

  it('checks cached and mirrored source before extraction and fails without replacing a working installation', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-audiocpp-'));
    try {
      const cacheDir = path.join(root, 'cache');
      const dest = path.join(root, 'engine');
      await fs.mkdir(cacheDir);
      await fs.mkdir(dest);
      await fs.writeFile(path.join(cacheDir, release.source.fileName), 'incomplete');
      const old = path.join(dest, '.release.json');
      await fs.writeFile(old, '{"version":"0.9.8"}');
      const download = vi.fn(async () => new Response('bad archive'));
      vi.stubGlobal('fetch', download);
      await expect(fetchAudioCpp({
        cacheDir, dest, platform: process.platform, arch: process.arch, mirror: 'https://mirror.example/', log: () => {},
      })).rejects.toThrow('SHA-256 mismatch');
      expect(download).toHaveBeenCalledWith(`https://mirror.example/audiocpp/${release.version}/${release.source.fileName}`, { redirect: 'follow' });
      expect(await fs.readFile(old, 'utf8')).toBe('{"version":"0.9.8"}');
      expect(await fs.readdir(cacheDir)).toEqual([release.source.fileName]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
