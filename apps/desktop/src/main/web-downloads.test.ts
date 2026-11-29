import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentDownloadDir, safeDownloadName, uniqueDownloadPath } from './web-downloads.ts';

describe('网页下载的文件名与位置', () => {
  it('turns the site’s filename into a plain name inside the folder', () => {
    expect(safeDownloadName('../../etc/passwd')).toBe('passwd');
    expect(safeDownloadName('C:\\Users\\x\\report.pdf')).toBe('report.pdf');
    expect(safeDownloadName('a<b>:c"d|e?f*.txt')).toBe('a_b__c_d_e_f_.txt');
    expect(safeDownloadName('.hidden')).toBe('hidden');
    expect(safeDownloadName('   ')).toBe('download');
    expect(safeDownloadName('CON.txt')).toBe('_CON.txt');
    const long = safeDownloadName(`${'x'.repeat(400)}.zip`);
    expect(long).toHaveLength(255);
    expect(long.endsWith('.zip')).toBe(true);
  });

  it('never picks a path that exists or is being written', () => {
    const taken = new Set(['/d/a (1).txt']);
    const exists = (file: string) => file === '/d/a.txt' || file === '/d/a (2).txt';
    expect(uniqueDownloadPath('/d', 'a.txt', taken, exists)).toBe(path.join('/d', 'a (3).txt'));
    expect(uniqueDownloadPath('/d', 'b', taken, exists)).toBe(path.join('/d', 'b'));
  });

  it('gives every agent download its own folder and sweeps the old ones', () => {
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-agent-dl-')), 'agent');
    const dir = new AgentDownloadDir(root, 1_000);
    const a = dir.reserve('x.bin');
    const b = dir.reserve('x.bin');
    expect(path.dirname(a)).not.toBe(path.dirname(b));
    fs.writeFileSync(a, 'a');
    dir.sweep(Date.now() + 500);
    expect(fs.existsSync(a)).toBe(true);
    dir.sweep(Date.now() + 5_000);
    expect(fs.existsSync(path.dirname(a))).toBe(false);
    const c = dir.reserve('y.bin');
    dir.discard(c);
    expect(fs.existsSync(path.dirname(c))).toBe(false);
    // 不删临时目录以外的东西。
    dir.discard('/etc/hosts');
    expect(fs.existsSync('/etc/hosts')).toBe(true);
    dir.clear();
    expect(fs.existsSync(root)).toBe(false);
  });
});
