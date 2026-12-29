import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveRuntimeHome } from '@baocut/runtime-storage';
import { compileCacheDir } from './compile-cache.ts';

describe('compileCacheDir', () => {
  it('放在 Runtime Home 的 cache/ 下，与 resolveRuntimeHome 认的是同一个目录', () => {
    for (const env of [{}, { BAOCUT_HOME: '/tmp/baocut-home' }, { BAOCUT_HOME: 'relative-home' }]) {
      expect(compileCacheDir(env, () => true)).toBe(path.join(resolveRuntimeHome(env).cacheDir, 'compile-cache'));
    }
  });

  it('Runtime Home 还不存在时不建', () => {
    const asked: string[] = [];
    expect(compileCacheDir({ BAOCUT_HOME: '/tmp/none' }, (dir) => (asked.push(dir), false))).toBeNull();
    expect(asked).toEqual([path.resolve('/tmp/none')]);
  });
});
