import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BaoCutClient } from '@baocut/client';
import { afterEach, describe, expect, it } from 'vitest';
import { readScriptFile, SCRIPT_FILE_MAX, transcriptText } from './prompter-script.ts';

let dir = '';
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = '';
});

describe('从文件带入', () => {
  it('给文件名与原始字节；太大的不读', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'baocut-script-'));
    const file = path.join(dir, 'talk.md');
    await writeFile(file, '# Hi');
    const script = await readScriptFile(file);
    expect(script.name).toBe('talk.md');
    expect(new TextDecoder().decode(script.bytes)).toBe('# Hi');
    await writeFile(file, Buffer.alloc(SCRIPT_FILE_MAX + 1));
    await expect(readScriptFile(file)).rejects.toThrow('2 MB');
  });
});

/** 假 Runtime：记下调用，`renderText` 按给的答复走。 */
function client(render: (documentIds: string[] | undefined) => unknown) {
  const calls: string[] = [];
  const request = async (method: string, params: { settings?: { documentIds?: string[] } }) => {
    calls.push(method);
    if (method === 'videos.target') return { target: { projectId: 'p', path: 'a.bao' } };
    if (method === 'exports.renderText') return render(params.settings?.documentIds);
    return {};
  };
  return { calls, client: { request } as unknown as Pick<BaoCutClient, 'request'> };
}
const ambiguous = (candidates: unknown[]) => Object.assign(new Error('Several documents'), { details: { code: 'EXPORT_SOURCE_AMBIGUOUS', candidates } });

describe('从视频文稿带入', () => {
  it('打开、读出、再关上', async () => {
    const { calls, client: c } = client(() => ({ outputs: [{ content: '第一段。' }] }));
    expect(await transcriptText(c, 'v')).toBe('第一段。');
    expect(calls).toEqual(['videos.target', 'videos.open', 'exports.renderText', 'videos.close']);
  });

  it('有几份时取转写，语言与第一份相同的', async () => {
    const { client: c } = client((ids) => {
      if (ids) return { outputs: [{ content: ids.join(',') }] };
      throw ambiguous([
        { documentId: 't', kind: 'translation', language: 'en' },
        { documentId: 'a', kind: 'speech', language: 'zh' },
        { documentId: 'b', kind: 'speech', language: 'en' },
        { documentId: 'c', kind: 'speech', language: 'zh' },
      ]);
    });
    expect(await transcriptText(c, 'v')).toBe('a,c');
  });

  it('没有文稿时把原因抛出来，视频照样关上', async () => {
    const { calls, client: c } = client(() => {
      throw new Error('No transcript');
    });
    await expect(transcriptText(c, 'v')).rejects.toThrow('No transcript');
    expect(calls.at(-1)).toBe('videos.close');
  });
});
