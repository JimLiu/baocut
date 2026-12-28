import { describe, expect, it } from 'vitest';
import { RpcError } from '@baocut/protocol';
import { ProjectTools } from './project-tools.ts';
import { scopedProject, type ToolConfirmation, type ToolPrincipal, type ToolScope } from './tool-scope.ts';

/** `projects_list` 一个项目都没有时：各个面的 next 给出各自能走的路（终端的情形不必起 Runtime）。 */
describe('projects_list 的空列表', () => {
  const scope = {
    authorize: (principal: ToolPrincipal) => ({ principal, submitter: { kind: 'connection', id: 'c' } }),
    listProjects: async () => [],
  } as unknown as ToolScope;
  const harness = { conversationOf: (id: string) => ({ id, role: id === 'conv_task' ? 'thread' : undefined }) } as never;
  const tools = new ProjectTools({ harness, videos: {} as never, git: {} as never, scope });
  const list = (principal: Partial<ToolPrincipal>) =>
    tools.dispatch('projects_list', {}, principal as ToolPrincipal) as Promise<{ projects: unknown[]; next: string }>;

  it('终端：videos_create 不给 project 时落到默认的 CLI 项目，或先 projects_create', async () => {
    const { projects, next } = await list({ kind: 'local', cwd: '/tmp', projectDir: null } as Partial<ToolPrincipal>);
    expect(projects).toEqual([]);
    expect(next).toContain('projects_create');
    expect(next).toContain('CLI 项目');
    expect(next).not.toContain('把项目目录（path）作为');
  });

  it('对外服务：不能新建项目，请用户登记或在终端 mcp install', async () => {
    const { next } = await list({ kind: 'service' } as Partial<ToolPrincipal>);
    expect(next).toContain('baocut projects create');
    expect(next).toContain('baocut mcp install');
  });

  it('会话：不属于项目时新视频建在会话的工作目录里，用户要建项目时才用 projects_adopt_session', async () => {
    const { next } = await list({ kind: 'agent' } as Partial<ToolPrincipal>);
    expect(next).toContain('不属于任何项目');
    expect(next).toContain('工作目录');
    expect(next).toContain('projects_adopt_session');
  });

  it('bot 的任务：新视频进 bot 的作品项目，不叫它新建项目；那两个工具也只露给普通会话', async () => {
    const { next } = await list({ kind: 'agent', conversationId: 'conv_task' } as Partial<ToolPrincipal>);
    expect(next).toContain('bot 的作品项目');
    expect(next).not.toMatch(/projects_(create|adopt_session)/);
    expect(tools.definitions.projects_create.roles).toEqual(['chat']);
    expect(tools.definitions.projects_adopt_session.roles).toEqual(['chat']);
  });
});

/** 目录不在了的项目（`Project.missing`）在 `projects_list` 里带 `missing: true`，目录在的不带这个字段。 */
describe('projects_list 的缺失目录', () => {
  it('scopedProject 带上 missing，只在为 true 时出现', async () => {
    const base = { name: '片子', path: '/p', createdAt: 't', lastActiveAt: 't', pinned: false, archived: false };
    const scope = {
      authorize: (principal: ToolPrincipal) => ({ principal, submitter: { kind: 'connection', id: 'c' } }),
      listProjects: async () => [scopedProject({ ...base, id: 'proj_1', missing: true }), scopedProject({ ...base, id: 'proj_2' })],
    } as unknown as ToolScope;
    const tools = new ProjectTools({ harness: {} as never, videos: {} as never, git: {} as never, scope });
    const { projects } = (await tools.dispatch('projects_list', {}, { kind: 'local', cwd: '/tmp', projectDir: null } as unknown as ToolPrincipal)) as {
      projects: Array<Record<string, unknown>>;
    };
    expect(projects[0]).toMatchObject({ projectId: 'proj_1', missing: true });
    expect(projects[1]).not.toHaveProperty('missing');
  });
});

/** `projects_adopt_session`：给不给 `project` 走两种确认，绑定交给范围（`ToolScope.bindSession`）。范围与 Harness 都是假的。 */
describe('projects_adopt_session', () => {
  const agent = { kind: 'agent', conversationId: 'conv_1' } as unknown as ToolPrincipal;

  function setup(projectId: string | null = null) {
    const confirmed: ToolConfirmation[] = [];
    const bound: unknown[] = [];
    const project = { id: 'prj_new', name: '访谈', path: '/Volumes/T7/访谈' };
    const scope = {
      authorize: (principal: ToolPrincipal) => ({ principal, submitter: { kind: 'agent', id: 'conv_1' } }),
      confirm: async (_access: unknown, request: ToolConfirmation) => {
        confirmed.push(request);
        return { mode: 'ask', risk: request.risk ?? 'command', decidedBy: 'user' };
      },
      locateBinding: async (_access: unknown, target: string) => ({ path: target, project: null }),
      bindSession: async (_access: unknown, options: unknown) => {
        bound.push(options);
        return project;
      },
    } as unknown as ToolScope;
    const harness = {
      getConversation: () => ({ conversation: { id: 'conv_1', projectId, cwd: '/sessions/conv_1' } }),
      listProjects: () => (projectId ? [{ id: projectId, name: '已有', path: '/p' }] : []),
    };
    const tools = new ProjectTools({ harness: harness as never, videos: {} as never, git: {} as never, scope });
    const adopt = (args: Record<string, unknown>) => tools.dispatch('projects_adopt_session', args, agent) as Promise<Record<string, unknown>>;
    return { adopt, confirmed, bound };
  }

  it('给了 project：按 high 确认、卡上写明目录，放进那里；不给时在默认目录下新建、按 edit', async () => {
    const into = setup();
    const result = await into.adopt({ project: '/Volumes/T7/访谈', name: '访谈' });
    expect(into.confirmed[0]).toMatchObject({ tool: 'projects_adopt_session', risk: 'high', targets: ['/sessions/conv_1', '/Volumes/T7/访谈'] });
    expect(into.confirmed[0]!.summary).toContain('/Volumes/T7/访谈');
    expect(into.bound).toEqual([{ binding: { path: '/Volumes/T7/访谈', project: null }, name: '访谈' }]);
    expect(result).toMatchObject({ projectId: 'prj_new', path: '/Volumes/T7/访谈', created: true });

    const fresh = setup();
    await fresh.adopt({});
    expect(fresh.confirmed[0]).toMatchObject({ risk: 'edit', targets: ['/sessions/conv_1'] });
    expect(fresh.bound).toEqual([{}]);
  });

  it('已经属于项目：原样返回，不确认、不绑定', async () => {
    const owned = setup('prj_old');
    expect(await owned.adopt({ project: '/Volumes/T7/访谈' })).toMatchObject({ projectId: 'prj_old', created: false, existing: true });
    expect(owned.confirmed).toEqual([]);
    expect(owned.bound).toEqual([]);
  });
});

/** `projects_git_commit`：暂停与没有仓库时不报错，交回原因与下一步；智能体不能替用户允许过滤器或初始化。 */
describe('projects_git_commit', () => {
  const project = { id: 'prj_1', name: 'Show', path: '/work/show' };
  const scope = {
    authorize: (principal: ToolPrincipal) => ({ principal, submitter: { kind: 'connection', id: 'c' } }),
    createRoot: async () => ({ root: project.path, scope: { projectId: project.id } }),
    confirm: async () => null,
  } as unknown as ToolScope;
  const harness = { listProjects: () => [project] } as never;
  const run = (commit: () => Promise<unknown>) =>
    new ProjectTools({ harness, videos: {} as never, git: { commit } as never, scope }).dispatch('projects_git_commit', {}, {
      kind: 'agent',
    } as ToolPrincipal) as Promise<Record<string, unknown>>;

  it('提交之后交回提交与分支', async () => {
    const result = await run(async () => ({ committed: true, commit: 'abc', files: 3, videos: [], status: { branch: 'main' } }));
    expect(result).toMatchObject({ committed: true, commit: 'abc', files: 3, branch: 'main' });
    expect(result.next).toContain('没有推送');
  });

  it('本地过滤器暂停时：paused 带原因，next 请用户自己允许', async () => {
    const result = await run(async () => {
      throw new RpcError('conflict', 'paused by filters', { code: 'GIT_PAUSED', reason: 'local-config', remedy: 'allow them' });
    });
    expect(result).toMatchObject({ committed: false, paused: { reason: 'local-config', message: 'paused by filters', remedy: 'allow them' } });
    expect(result.next).toContain('baocut projects git-allow');
    expect(result.next).toContain('不能替用户允许');
  });

  it('不在仓库里时：unavailable 带原因，不替用户初始化', async () => {
    const result = await run(async () => {
      throw new RpcError('conflict', 'not a repo', { code: 'GIT_UNAVAILABLE', reason: 'not-repo' });
    });
    expect(result).toMatchObject({ committed: false, unavailable: { reason: 'not-repo' } });
    expect(result.next).toContain('不要替用户初始化');
  });

  it('别的错误照常抛出', async () => {
    await expect(
      run(async () => {
        throw new RpcError('internal', 'boom', { code: 'GIT_FAILED' });
      }),
    ).rejects.toThrow('boom');
  });
});
