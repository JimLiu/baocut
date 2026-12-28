import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RpcError, type LibraryEvent } from '@baocut/protocol';
import { readLibraryImport, writeLibraryExport } from './library-exchange.ts';
import { LibraryStore } from './library-store.ts';
import { resolveVoiceClone } from './voice-access.ts';

/** 用户填的音色 ID（架构设计 §5.9）：只写本机，与克隆互斥，不进版本与内容摘要。 */

const wav = (fill: number) => Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'), Buffer.alloc(64, fill)]);
const consent = { declared: true, statement: '这是我自己的声音' };

async function rejection(run: () => unknown): Promise<{ rpc: string; code?: string; reason?: string }> {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof RpcError)) throw error;
    const details = (error.details ?? {}) as { code?: string; reason?: string };
    return { rpc: error.code, ...(details.code ? { code: details.code } : {}), ...(details.reason ? { reason: details.reason } : {}) };
  }
  throw new Error('应该被拒绝');
}

describe('填已有的音色 ID', () => {
  let dir: string;
  let events: LibraryEvent[];
  let store: LibraryStore;

  const open = () =>
    LibraryStore.open({
      dir: path.join(dir, 'library'),
      onEvent: (event) => events.push(event),
      validateAudio: async () => ({ durationSec: 4 }),
    });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-voice-link-'));
    events = [];
    store = await open();
  });

  afterEach(async () => {
    await store.idle();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const recorded = async (declared = true) =>
    (
      await store.put({
        library: 'voices',
        content: { name: '录的', language: 'zh-Hans', transcript: '你好', origin: 'recorded', consent: declared ? consent : { declared: false, statement: null } },
        file: { bytes: wav(1), fileName: 'ref.wav' },
      })
    ).entry;

  it('新建：没有录音的音色，首尾空白去掉、其余原样；重启之后还在；解析给出那个 ID', async () => {
    const entry = await store.linkVoice({ providerId: 'qwen', voiceId: '  Demo-Voice_7F3a ', name: ' 我的声音 ', language: 'zh-Hans', consent });
    expect(entry).toMatchObject({
      version: 1,
      content: { name: '我的声音', language: 'zh-Hans', transcript: '', origin: 'linked', consent: { declared: true } },
      clones: {},
      links: { qwen: { voiceId: 'Demo-Voice_7F3a' } },
    });
    expect('reference' in entry.content).toBe(false);
    expect(store.fileOf(entry)).toBeNull();
    expect(events).toEqual([{ type: 'entry.upsert', entry: expect.objectContaining({ links: [{ providerId: 'qwen', createdAt: expect.any(String) }], linkedOnly: true, clones: [] }) }]);
    // 摘要里只有服务商，不带 ID。
    expect(JSON.stringify(store.list('voices'))).not.toContain('Demo-Voice_7F3a');

    await store.idle();
    store = await open();
    const again = store.get({ library: 'voices', id: entry.id });
    expect(again).toEqual(entry);
    expect(resolveVoiceClone(again, 'qwen')).toMatchObject({ voiceId: 'Demo-Voice_7F3a', entry: { id: entry.id, version: 1 } });
    expect(await rejection(() => resolveVoiceClone(again, 'elevenlabs'))).toEqual({ rpc: 'conflict', code: 'VOICE_CLONE_REQUIRED', reason: 'no-recording' });
  });

  it('新建要名字与本人声明；拒绝之后不留下目录', async () => {
    expect(await rejection(() => store.linkVoice({ providerId: 'qwen', voiceId: 'v', name: '我' }))).toMatchObject({ code: 'VOICE_CONSENT_REQUIRED' });
    expect(await rejection(() => store.linkVoice({ providerId: 'qwen', voiceId: 'v', consent }))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });
    expect(await rejection(() => store.linkVoice({ providerId: 'qwen', voiceId: ' ', name: '我', consent }))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });
    expect(await rejection(() => store.linkVoice({ providerId: 'qwen', voiceId: 'v', name: '我', language: '???', consent }))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });
    expect(store.list('voices')).toEqual([]);
    expect(await fs.readdir(path.join(dir, 'library', 'voices')).catch(() => [])).toEqual([]);
  });

  it('填到已有的音色上：不出新版本、内容摘要不变；改 ID 覆盖；同一家有克隆时拒绝', async () => {
    const entry = await recorded();
    const linked = await store.linkVoice({ id: entry.id, providerId: 'qwen', voiceId: 'a' });
    expect(linked).toMatchObject({ version: 1, contentHash: entry.contentHash, links: { qwen: { voiceId: 'a' } } });
    expect((await store.linkVoice({ id: entry.id, providerId: 'qwen', voiceId: 'b' })).links).toMatchObject({ qwen: { voiceId: 'b' } });
    expect(store.list('voices')[0]).toMatchObject({ links: [{ providerId: 'qwen', createdAt: expect.any(String) }] });
    expect(store.list('voices')[0]!.linkedOnly).toBeUndefined();

    await store.recordClone(entry.id, 'elevenlabs', 'clone-1', entry.content.reference!.sha256);
    expect(await rejection(() => store.linkVoice({ id: entry.id, providerId: 'elevenlabs', voiceId: 'x' }))).toEqual({ rpc: 'conflict', code: 'VOICE_CLONE_EXISTS' });
    // 过期的克隆同样算有：远端还留着它，要先删掉。
    await store.put({
      library: 'voices',
      id: entry.id,
      content: { name: '录的', language: 'zh-Hans', transcript: '你好', origin: 'recorded', consent },
      file: { bytes: wav(2), fileName: 'ref2.wav' },
    });
    const after = store.get({ library: 'voices', id: entry.id });
    expect(after).toMatchObject({ version: 2, clones: { elevenlabs: { state: 'stale' } }, links: { qwen: { voiceId: 'b' } } });
    expect(await rejection(() => store.linkVoice({ id: entry.id, providerId: 'elevenlabs', voiceId: 'x' }))).toMatchObject({ code: 'VOICE_CLONE_EXISTS' });
    expect(await rejection(() => store.linkVoice({ id: entry.id, providerId: 'google', voiceId: 'x', name: '改名' }))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });
  });

  it('没声明过的音色：要带声明，与 ID 一起写成新版本；撤回声明后不再解析', async () => {
    const entry = await recorded(false);
    expect(await rejection(() => store.linkVoice({ id: entry.id, providerId: 'qwen', voiceId: 'a' }))).toMatchObject({ code: 'VOICE_CONSENT_REQUIRED' });
    const linked = await store.linkVoice({ id: entry.id, providerId: 'qwen', voiceId: 'a', consent });
    expect(linked).toMatchObject({ version: 2, content: { transcript: '你好', origin: 'recorded', consent: { declared: true } }, links: { qwen: { voiceId: 'a' } } });
    expect(linked.content.reference).toEqual(entry.content.reference);
    expect(resolveVoiceClone(linked, 'qwen').voiceId).toBe('a');

    const { entry: revoked } = await store.put({
      library: 'voices',
      id: entry.id,
      content: { name: '录的', language: 'zh-Hans', transcript: '你好', origin: 'recorded', consent: { declared: false, statement: null } },
    });
    expect(await rejection(() => resolveVoiceClone(revoked, 'qwen'))).toMatchObject({ code: 'VOICE_CONSENT_REQUIRED' });
  });

  it('清掉：没填过的报 not-found；没有录音时留住最后一个；清完 header 里没有 links', async () => {
    const entry = await store.linkVoice({ providerId: 'qwen', voiceId: 'a', name: '我', consent });
    expect(await rejection(() => store.unlinkVoice(entry.id, 'elevenlabs'))).toEqual({ rpc: 'not-found' });
    expect(await rejection(() => store.unlinkVoice(entry.id, 'qwen'))).toEqual({ rpc: 'conflict', code: 'VOICE_LINK_LAST' });
    await store.linkVoice({ id: entry.id, providerId: 'elevenlabs', voiceId: 'b' });
    expect((await store.unlinkVoice(entry.id, 'qwen')).links).toEqual({ elevenlabs: expect.objectContaining({ voiceId: 'b' }) });

    const own = await recorded();
    await store.linkVoice({ id: own.id, providerId: 'qwen', voiceId: 'a' });
    expect('links' in (await store.unlinkVoice(own.id, 'qwen'))).toBe(false);
    expect(await fs.readFile(path.join(dir, 'library', 'voices', own.id, 'entry.json'), 'utf8')).not.toContain('links');
  });

  it('没有录音的音色：能改名字；不能直接新建；补上录音就不再是 linked；有了录音不能改回去', async () => {
    const content = { name: '我', language: null, transcript: '', origin: 'linked' as const, consent };
    expect(await rejection(() => store.put({ library: 'voices', content }))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });
    const entry = await store.linkVoice({ providerId: 'qwen', voiceId: 'a', name: '我', consent });
    const { entry: renamed } = await store.put({ library: 'voices', id: entry.id, content: { ...content, name: '主播' } });
    expect(renamed).toMatchObject({ version: 2, content: { name: '主播', origin: 'linked' }, links: { qwen: { voiceId: 'a' } } });
    expect(await rejection(() => store.put({ library: 'voices', id: entry.id, content: { ...content, origin: 'recorded' } }))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });
    expect(await rejection(() => store.put({ library: 'voices', id: entry.id, content, file: { bytes: wav(1), fileName: 'r.wav' } }))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });

    const { entry: withAudio } = await store.put({
      library: 'voices',
      id: entry.id,
      content: { ...content, origin: 'recorded', transcript: '你好' },
      file: { bytes: wav(1), fileName: 'r.wav' },
    });
    expect(withAudio).toMatchObject({ content: { origin: 'recorded', reference: { fileName: 'r.wav' } }, links: { qwen: { voiceId: 'a' } } });
    expect(await rejection(() => store.put({ library: 'voices', id: entry.id, content }))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });
  });

  it('删除：没有克隆时不留墓碑；有克隆时墓碑只留克隆', async () => {
    const entry = await store.linkVoice({ providerId: 'qwen', voiceId: 'a', name: '我', consent });
    await store.remove('voices', entry.id);
    await expect(fs.stat(path.join(dir, 'library', 'voices', entry.id))).rejects.toThrow();

    const own = await recorded();
    await store.recordClone(own.id, 'elevenlabs', 'clone-1', own.content.reference!.sha256);
    await store.linkVoice({ id: own.id, providerId: 'qwen', voiceId: 'a' });
    await store.remove('voices', own.id);
    expect(store.cloneOf(own.id, 'elevenlabs').clone).toMatchObject({ voiceId: 'clone-1', state: 'stale' });
    expect(await fs.readFile(path.join(dir, 'library', 'voices', own.id, 'entry.json'), 'utf8')).not.toContain('"links"');
  });

  it('音色包：没有录音的不能导出；有录音的导出不带填的 ID；包里写 linked 时拒绝', async () => {
    const entry = await store.linkVoice({ providerId: 'qwen', voiceId: 'secret-id', name: '我', consent });
    const target = path.join(dir, 'voice.bcvoice');
    expect(await rejection(() => writeLibraryExport(store, entry, target))).toMatchObject({ rpc: 'conflict', code: 'VOICE_REFERENCE_REQUIRED', reason: 'no-recording' });
    await expect(fs.stat(target)).rejects.toThrow();

    const own = await recorded();
    await writeLibraryExport(store, await store.linkVoice({ id: own.id, providerId: 'qwen', voiceId: 'secret-id' }), target);
    const text = await fs.readFile(target, 'utf8');
    expect(text).not.toContain('secret-id');
    const forged = path.join(dir, 'forged.bcvoice');
    await fs.writeFile(forged, JSON.stringify({ ...JSON.parse(text), origin: 'linked' }));
    expect(await rejection(() => readLibraryImport(forged))).toMatchObject({ code: 'LIBRARY_FORMAT_INVALID' });
  });
});
