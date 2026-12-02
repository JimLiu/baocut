import { describe, expect, it } from 'vitest';
import { LocalScope, type LocalScopeDeps } from './local-scope.ts';
import type { LocalPrincipal } from './tool-scope.ts';

describe('LocalScope.authorize', () => {
  const principal = (client: LocalPrincipal['client']): LocalPrincipal => ({
    kind: 'local',
    connectionId: 'conn_1',
    name: 'n',
    client,
    cwd: '/tmp',
    projectDir: null,
  });

  it('提交者是发起调用的连接，连同它的种类：桌面端经目录调用提交的不算命令行', () => {
    const scope = new LocalScope({} as LocalScopeDeps);
    expect(scope.authorize(principal('cli'), true).submitter).toEqual({ kind: 'connection', id: 'conn_1', client: 'cli' });
    expect(scope.authorize(principal('desktop'), true).submitter).toEqual({ kind: 'connection', id: 'conn_1', client: 'desktop' });
  });
});
