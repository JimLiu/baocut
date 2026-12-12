import { describe, expect, it } from 'vitest';
import { AUDIO_CPP_RELEASE, audioCppAssetKey, audioCppServerBackend, parseAudioCppVersion } from './audio-cpp-engine.ts';

/** 内置的 audio.cpp 引擎（架构设计 §6.3）：构建的选择与 `--version` 的解析。 */
describe('audio.cpp 引擎', () => {
  it('CPU、CUDA 与 Vulkan 安装包选择正确的引擎后端，未登记的平台不构建', () => {
    expect(audioCppAssetKey('win32', 'x64', 'cpu')).toBe('win32-x64-cpu');
    expect(audioCppAssetKey('win32', 'x64', 'cuda')).toBe('win32-x64');
    expect(audioCppAssetKey('win32', 'x64', 'vulkan')).toBe('win32-x64');
    expect(audioCppAssetKey('darwin', 'arm64', 'cpu')).toBe('darwin-arm64');
    const targets = AUDIO_CPP_RELEASE.targets;
    expect(targets[audioCppAssetKey('linux', 'arm64', null)]).toBeUndefined();
    expect(targets[audioCppAssetKey('win32', 'x64', 'cuda')]).toBe('vulkan');
    expect(targets[audioCppAssetKey('win32', 'x64', 'cpu')]).toBe('cpu');
    expect(targets[audioCppAssetKey('darwin', 'arm64')]).toBe('metal');
    expect(targets[audioCppAssetKey('darwin', 'x64')]).toBe('cpu');
  });

  it('版本取第一行；自己构建没给版本时是 dev', () => {
    expect(parseAudioCppVersion('audio.cpp 0.9.2\ngit: 0097d365 2026-10-15\nbackends: cpu,metal\n')).toBe('0.9.2');
    expect(parseAudioCppVersion(`audio.cpp ${AUDIO_CPP_RELEASE.version}\ngit: 5074956\nbackends: cpu,metal\n`)).toBe(AUDIO_CPP_RELEASE.version);
    expect(parseAudioCppVersion(`audio.cpp v${AUDIO_CPP_RELEASE.version}\n`)).toBe(AUDIO_CPP_RELEASE.version);
    expect(parseAudioCppVersion('audio.cpp dev\n')).toBe('dev');
    expect(parseAudioCppVersion('usage: …')).toBeNull();
  });

  it('合成服务的后端按构建编进去的后端选 GPU 的那个，没有时 cpu（服务自己的默认是 cuda，不带 CUDA 的构建起不来）', () => {
    expect(audioCppServerBackend('audio.cpp 0.9.2\nbuild: Release, apple-clang\nbackends: cpu,metal\n')).toBe('metal');
    expect(audioCppServerBackend('audio.cpp 0.9.2\r\nbackends: cpu,vulkan\r\n')).toBe('vulkan');
    expect(audioCppServerBackend('audio.cpp 0.9.2\nbackends: cpu,cuda\n')).toBe('cuda');
    expect(audioCppServerBackend('audio.cpp 0.9.2\nbackends: cpu\n')).toBe('cpu');
    expect(audioCppServerBackend('audio.cpp 0.9.2\n')).toBe('cpu');
  });
});
