import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { artifactRecord, holdsArtifact } from './artifact-home.ts';

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-artifact-home-'));
  await fs.mkdir(path.join(home, 'artifacts'));
});

afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});

const write = (id: string, text: string) => fs.writeFile(path.join(home, 'artifacts', `${id}.json`), text);

describe('作品记录', () => {
  it('类型与归哪条 BaoCut 会话；别的应用做的没有会话', async () => {
    await write('a1', JSON.stringify({ type: 'slides', owner: { harness: 'baocut', session: 'conv_1' } }));
    await write('a2', JSON.stringify({ type: 'docs', owner: { harness: 'claude-code', session: 's1' } }));
    expect(holdsArtifact(home, 'a1')).toBe(true);
    expect(artifactRecord(home, 'a1')).toEqual({ type: 'slides', owner: 'conv_1' });
    expect(artifactRecord(home, 'a2')).toEqual({ type: 'docs', owner: null });
  });

  it('没有这份作品、记录读不懂时不出错', async () => {
    expect(holdsArtifact(home, 'gone')).toBe(false);
    expect(holdsArtifact(path.join(home, 'nowhere'), 'a1')).toBe(false);
    expect(artifactRecord(home, 'gone')).toEqual({ type: '', owner: null });
    for (const text of ['{ "type": ', 'null', '{"type":1,"owner":{"harness":"baocut"}}']) {
      await write('bad', text);
      expect(artifactRecord(home, 'bad')).toEqual({ type: '', owner: null });
    }
  });
});
