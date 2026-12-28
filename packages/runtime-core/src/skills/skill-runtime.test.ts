import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BaoCutClient } from '@baocut/client';
import { RpcError, newId, type Id } from '@baocut/protocol';
import { resolveRuntimeHome, type RuntimeHome } from '@baocut/runtime-storage';
import { startRuntime, type RunningRuntime } from '../runtime.ts';
import { ToolDriver, tool, until, type ToolSession } from '../agent-tools/testing/fake-agent.ts';
import { writeSkill } from './testing/skill-fixtures.ts';

/**
 * Agent skill 端到端（架构设计 §3.8、§12.9）：经真实的 RPC 网关管理 skill，假智能体收到会话开始的索引、点选 skill 的正文，
 * 并经真实的 MCP 端点调用 `skills_read`。内置目录是测试里建的临时目录。
 */

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcError) return error;
    throw error;
  }
  throw new Error('应该被拒绝');
}

describe('Agent skill 端到端', () => {
  let dir: string;
  let builtin: string;
  let home: RuntimeHome;
  let driver: ToolDriver;
  let runtime: RunningRuntime;
  let client: BaoCutClient;

  async function boot(): Promise<void> {
    driver = new ToolDriver();
    // 不写 Open Artifacts 的 `/artifacts` skill（它有自己的测试），索引里只有测试建的 skill。
    runtime = await startRuntime({ home, drivers: () => [driver], watchSpace: false, skillsDir: builtin, artifacts: null });
    const { endpoint, token } = runtime.discovery;
    client = new BaoCutClient({
      resolve: async () => ({ endpoint, token }),
      client: { kind: 'desktop', name: 'test', version: '0' },
      reconnect: false,
    });
    await client.connect();
  }

  async function send(text: string, skill?: string, skills?: string[]): Promise<{ conversationId: Id; session: ToolSession }> {
    const { conversation } = await client.request('conversations.create', {});
    const before = driver.sessions.length;
    await client.request('conversations.send', {
      conversationId: conversation.id,
      text,
      commandId: newId('cmd'),
      ...(skill ? { skill: { id: skill } } : {}),
      ...(skills ? { skills: skills.map((id) => ({ id })) } : {}),
    });
    // 每个对话一个原生会话：新出现的那个就是这条消息的。
    const session = await until(() => driver.sessions[before]);
    await until(() => session.inputs.length > 0);
    return { conversationId: conversation.id, session };
  }

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-skill-runtime-'));
    builtin = path.join(dir, 'builtin-skills');
    await fs.mkdir(builtin);
    home = resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') });
  });

  afterEach(async () => {
    client?.close();
    await runtime?.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('会话指导是说明书按工具桥面渲染的正文；没有 craft 时索引里只有说明书页', async () => {
    await boot();
    const { session } = await send('你好');
    const instructions = session.options.developerInstructions!;
    // 真实的 skills/baocut/：SKILL.md 正文在前，skill 索引附在后面。
    expect(instructions.startsWith('# BaoCut\n')).toBe(true);
    expect(instructions).toContain('### 三条底线');
    expect(instructions).toContain('`<baocut-editor-context>`');
    expect(instructions).toContain('用 `jobs_wait` 等：一次最多 50 秒');
    expect(instructions).not.toMatch(/baocut [a-z]|--yes|退出码|\{\{/);
    const index = instructions.slice(instructions.indexOf('<baocut-skills>'));
    expect(index).toMatch(/前 \d+ 个是上面的指导引用的说明书页/);
    for (const id of ['baocut-catalog-media', 'baocut-catalog-subtitles', 'baocut-workflows', 'baocut-conventions']) {
      expect(index).toContain(`- ${id}：`);
    }
    expect(session.inputs[0]).toBe('你好');
    // 说明书页不进设置里的列表，不能开关。
    expect((await client.request('skills.list', {})).skills).toEqual([]);
    expect(await rejection(client.request('skills.setEnabled', { id: 'baocut-workflows', enabled: false }))).toMatchObject({
      code: 'not-found',
      details: { code: 'SKILL_NOT_FOUND' },
    });
  });

  it('skills_read 能读说明书页；同 id 的用户 skill 让位', async () => {
    await writeSkill(home.skillsDir, 'baocut-conventions');
    await boot();
    const { session } = await send('开始');
    const page = await tool(session, 'skills_read', { id: 'baocut-conventions' });
    expect(page.isError).toBe(false);
    expect(page.body).toMatchObject({
      id: 'baocut-conventions',
      origin: 'builtin',
      userInstalled: false,
      path: 'SKILL.md',
      files: ['SKILL.md'],
    });
    expect(page.body.content).toContain('# 约定');
    expect(page.body.content).toContain('`jobs_wait`');
    expect(page.body.content).not.toContain('{{');
    const other = await tool(session, 'skills_read', { id: 'baocut-conventions', path: 'references/x.md' });
    expect(JSON.stringify(other.body)).toContain('SKILL_FILE_NOT_FOUND');
    const list = await client.request('skills.list', {});
    expect(list.diagnostics).toEqual([expect.objectContaining({ code: 'builtin-conflict', scope: 'user', dir: 'baocut-conventions' })]);
    // 终端与 MCP 读到的是同一页的 CLI 面：工具名是 baocut 命令，没有工具桥面的写法与占位符。
    const outside = await client.request('catalog.call', { name: 'skills_read', args: { id: 'baocut-conventions' }, cwd: dir });
    expect(outside).toMatchObject({
      ok: true,
      result: { id: 'baocut-conventions', origin: 'builtin', path: 'SKILL.md', files: ['SKILL.md'] },
    });
    const cliPage = (outside as { result: { content: string; next?: string } }).result;
    expect(cliPage.content).toContain('# 约定');
    expect(cliPage.content).toContain('baocut jobs wait');
    expect(cliPage.content).not.toContain('`jobs_wait`');
    expect(cliPage.content).not.toContain('{{');
    expect(cliPage.next).toBeUndefined();
    // 页里引用别的 craft 时给命令，不给装好的说明书里才有的 ../craft/ 链接。
    const subtitles = await client.request('catalog.call', { name: 'skills_read', args: { id: 'baocut-catalog-subtitles' }, cwd: dir });
    const subtitlesPage = (subtitles as { result: { content: string } }).result;
    expect(subtitlesPage.content).toContain('`baocut skills read polish-transcript`');
    expect(subtitlesPage.content).not.toContain('../craft/');
  });

  it('开着的 skill 出现在会话开始的索引里，关着的不出现；开关经 RPC 持久', async () => {
    await writeSkill(builtin, 'caption-layout', { description: '字幕排版规则' });
    await writeSkill(builtin, 'b-roll');
    await boot();
    const off = await client.request('skills.setEnabled', { id: 'b-roll', enabled: false });
    expect(off.skill).toMatchObject({ id: 'b-roll', enabled: false });
    expect(off.skills.map((s) => [s.id, s.enabled])).toEqual([
      ['b-roll', false],
      ['caption-layout', true],
    ]);
    const { session } = await send('排一下字幕');
    expect(session.options.developerInstructions).toContain('<baocut-skills>');
    expect(session.options.developerInstructions).toContain('- caption-layout：caption-layout — 字幕排版规则');
    expect(session.options.developerInstructions).not.toContain('b-roll');
    expect(JSON.parse(await fs.readFile(home.skillPrefsFile, 'utf8'))).toMatchObject({ enabled: { 'b-roll': false } });
  });

  it('改了 skill 开关或自定义指导：同一会话的下一轮按新的指导重建原生会话，没改时接着用', async () => {
    await writeSkill(builtin, 'caption-layout', { description: '字幕排版规则' });
    await boot();
    const { conversationId, session } = await send('排一下字幕');
    expect(session.options.developerInstructions).toContain('- caption-layout：');
    expect(session.options.developerInstructions).not.toContain('<baocut-user-instructions>');

    const next = async (text: string, from: ToolSession): Promise<ToolSession> => {
      from.finish();
      await until(() => runtime.harness.getConversation(conversationId).conversation.activity !== 'running');
      const sessions = driver.sessions.length;
      const inputs = from.inputs.length;
      await client.request('conversations.send', { conversationId, text, commandId: newId('cmd') });
      return until(() => driver.sessions[sessions] ?? (from.inputs.length > inputs ? from : undefined));
    };

    const same = await next('再看一遍', session);
    expect(same).toBe(session);

    await client.request('skills.setEnabled', { id: 'caption-layout', enabled: false });
    await client.request('settings.set', { values: { 'agent.customInstructions': '回复用中文。' } });
    const rebuilt = await next('按新的来', session);
    expect(rebuilt).not.toBe(session);
    await until(() => rebuilt.inputs.length > 0);
    expect(rebuilt.options.developerInstructions).not.toContain('- caption-layout：');
    expect(rebuilt.options.developerInstructions).toContain('<baocut-user-instructions>\n');
    expect(rebuilt.options.developerInstructions).toContain('回复用中文。');
  });

  it('点选 skill 发送：智能体拿到正文，消息带 skill 标记；关着的也能点选；不存在时拒绝', async () => {
    await writeSkill(builtin, 'caption-layout', { extra: '# 字幕\n\n每行不超过 16 个字。', files: { 'references/fonts.md': '字体表' } });
    await boot();
    await client.request('skills.setEnabled', { id: 'caption-layout', enabled: false });
    const { conversationId, session } = await send('排一下字幕', 'caption-layout');
    const turn = session.inputs[0]!;
    expect(turn.startsWith('排一下字幕\n\n<baocut-skill id="caption-layout">')).toBe(true);
    expect(turn).toContain('每行不超过 16 个字。');
    expect(turn).toContain('references/fonts.md');
    const message = runtime.harness.getConversation(conversationId).items.find((i) => i.kind === 'user-message');
    expect(message).toMatchObject({ text: '排一下字幕', skills: [{ id: 'caption-layout', name: 'caption-layout', origin: 'builtin' }] });

    const { conversation } = await client.request('conversations.create', {});
    const missing = await rejection(
      client.request('conversations.send', { conversationId: conversation.id, text: 'x', commandId: newId('cmd'), skill: { id: 'nope' } }),
    );
    expect(missing).toMatchObject({ code: 'not-found', details: { code: 'SKILL_NOT_FOUND' } });
  });

  it('一条消息点选几个 skill：按挂上的顺序各一段，旧写法的 skill 排在最前，重复的只算一次', async () => {
    await writeSkill(builtin, 'caption-layout');
    await writeSkill(builtin, 'b-roll');
    await boot();
    const { conversationId, session } = await send('剪一下', 'b-roll', ['caption-layout', 'b-roll']);
    const turn = session.inputs[0]!;
    expect(turn.indexOf('<baocut-skill id="b-roll">')).toBeGreaterThan(0);
    expect(turn.indexOf('<baocut-skill id="caption-layout">')).toBeGreaterThan(turn.indexOf('<baocut-skill id="b-roll">'));
    expect(turn.match(/<baocut-skill id=/g)).toHaveLength(2);
    const message = runtime.harness.getConversation(conversationId).items.find((i) => i.kind === 'user-message');
    expect(message).toMatchObject({ skills: [{ id: 'b-roll' }, { id: 'caption-layout' }] });

    const { conversation } = await client.request('conversations.create', {});
    const missing = await rejection(
      client.request('conversations.send', {
        conversationId: conversation.id,
        text: 'x',
        commandId: newId('cmd'),
        skills: [{ id: 'caption-layout' }, { id: 'nope' }],
      }),
    );
    expect(missing).toMatchObject({ code: 'not-found', details: { code: 'SKILL_NOT_FOUND' } });
  });

  it('skills_read：取正文与同目录文件；路径穿越与不存在的 skill 返回工具错误', async () => {
    await writeSkill(builtin, 'caption-layout', { files: { 'references/fonts.md': '字体表' } });
    await boot();
    const { session } = await send('开始');
    const main = await tool(session, 'skills_read', { id: 'caption-layout' });
    expect(main.isError).toBe(false);
    expect(main.body).toMatchObject({ id: 'caption-layout', origin: 'builtin', userInstalled: false, path: 'SKILL.md' });
    expect(main.body.content).toContain('name: caption-layout');
    expect(main.body.files).toEqual(['SKILL.md', 'references/fonts.md']);
    expect((await tool(session, 'skills_read', { id: 'caption-layout', path: 'references/fonts.md' })).body).toMatchObject({
      content: '字体表',
    });
    const escape = await tool(session, 'skills_read', { id: 'caption-layout', path: '../../store/skill-prefs.json' });
    expect(escape.isError).toBe(true);
    expect(JSON.stringify(escape.body)).toContain('SKILL_FILE_NOT_FOUND');
    const unknown = await tool(session, 'skills_read', { id: 'nope' });
    expect(unknown.isError).toBe(true);
    expect(JSON.stringify(unknown.body)).toContain('SKILL_NOT_FOUND');
  });

  it('经 RPC 添加、查看、读文件、移除；readFile 拒绝路径穿越', async () => {
    await boot();
    const source = await writeSkill(path.join(dir, 'src'), 'My Notes', { files: { 'notes.md': '笔记' } });
    const added = await client.request('skills.add', { path: source, commandId: newId('cmd') });
    expect(added.skill).toMatchObject({ id: 'my-notes', origin: 'personal', enabled: true, path: path.join(home.skillsDir, 'my-notes') });
    expect((await client.request('skills.get', { id: 'my-notes' })).files.map((f) => f.path)).toEqual(['SKILL.md', 'notes.md']);
    expect(await client.request('skills.readFile', { id: 'my-notes', path: 'notes.md' })).toMatchObject({ content: '笔记' });
    expect((await rejection(client.request('skills.readFile', { id: 'my-notes', path: '../x' }))).code).toBe('invalid-request');
    expect((await rejection(client.request('skills.add', { path: source }))).details).toMatchObject({ code: 'SKILL_EXISTS' });

    // 用户安装的 skill 在点选段与索引里带信任说明。
    const { session } = await send('整理笔记', 'my-notes');
    expect(session.options.developerInstructions).toContain('（用户安装）');
    expect(session.inputs[0]).toContain('用户安装的 skill');

    const removed = await client.request('skills.remove', { id: 'my-notes' });
    expect(removed.removed).toEqual({ id: 'my-notes', path: path.join(home.skillsDir, 'my-notes') });
    expect(removed.skills).toEqual([]);
  });

  it('项目品牌：项目会话每条消息带 BRAND.md 段（模板之后、skill 之前），摘掉的只记标记；skills_read 给目录与素材', async () => {
    await writeSkill(builtin, 'caption-layout', { files: { 'assets/logo.svg': '<svg/>' } });
    await boot();
    const projectDir = path.join(dir, 'show');
    await fs.mkdir(path.join(projectDir, 'brand'), { recursive: true });
    await fs.writeFile(path.join(projectDir, 'BRAND.md'), '# Show\n\nAlways teal.');
    await fs.writeFile(path.join(projectDir, 'brand', 'intro.mp3'), 'mp3');
    const { project } = await client.request('projects.open', { path: projectDir });
    const brandPath = path.join(project.path, 'BRAND.md');
    expect((await client.request('brands.list', {})).brands).toMatchObject([{ projectId: project.id, path: brandPath, fileCount: 2 }]);
    const handle = await client.request('brands.openHandle', { projectId: project.id, path: 'brand/intro.mp3' });
    expect(handle.url).toMatch(/^http/);

    const { conversation } = await client.request('conversations.create', { projectId: project.id });
    const before = driver.sessions.length;
    await client.request('conversations.send', {
      conversationId: conversation.id,
      text: '做片头',
      commandId: newId('cmd'),
      skills: [{ id: 'caption-layout' }],
    });
    const session = await until(() => driver.sessions[before]);
    await until(() => session.inputs.length > 0);
    const turn = session.inputs[0]!;
    expect(turn.startsWith('做片头\n\n<baocut-project-brand')).toBe(true);
    expect(turn).toContain('Always teal.');
    expect(turn).toContain(path.join(project.path, 'brand', 'intro.mp3'));
    expect(turn.indexOf('<baocut-skill id="caption-layout">')).toBeGreaterThan(turn.indexOf('</baocut-project-brand>'));
    const first = runtime.harness.getConversation(conversation.id).items.find((i) => i.kind === 'user-message');
    expect(first).toMatchObject({ brand: { state: 'applied', path: brandPath } });

    const read = await tool(session, 'skills_read', { id: 'caption-layout' });
    expect(read.body).toMatchObject({ dir: path.join(builtin, 'caption-layout'), assets: ['assets/logo.svg'] });
    const skillHandle = await client.request('skills.openHandle', { id: 'caption-layout', path: 'assets/logo.svg' });
    expect(skillHandle.url).toMatch(/^http/);

    session.finish();
    await until(() => runtime.harness.getConversation(conversation.id).conversation.activity !== 'running');
    await client.request('conversations.send', {
      conversationId: conversation.id,
      text: '这条不用',
      commandId: newId('cmd'),
      skipProjectBrand: true,
    });
    await until(() => session.inputs.length > 1);
    expect(session.inputs[1]).not.toContain('<baocut-project-brand');
    const messages = runtime.harness.getConversation(conversation.id).items.filter((i) => i.kind === 'user-message');
    expect(messages[1]).toMatchObject({ brand: { state: 'skipped', path: brandPath } });

    // 不属于项目的会话不带。
    const scratch = await send('随便');
    expect(scratch.session.inputs[0]).not.toContain('<baocut-project-brand');
  });
});

describe('会话指导的说明书', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-agent-guidance-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('找不到或渲染不了时 Runtime 启动失败，不带着空指导开会话', async () => {
    const home = resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') });
    const start = (agentSkillsDir: string | null) =>
      startRuntime({ home, drivers: () => [new ToolDriver()], watchSpace: false, skillsDir: null, agentSkillsDir });
    await expect(start(null)).rejects.toThrow(/找不到说明书目录/);
    await expect(start(path.join(dir, 'missing'))).rejects.toThrow(/说明书目录不存在/);
    const broken = path.join(dir, 'skills', 'baocut');
    await fs.mkdir(broken, { recursive: true });
    await fs.writeFile(path.join(broken, 'SKILL.md'), '# BaoCut\n\n<!-- surface: agent -->\n没有闭合\n');
    await expect(start(path.join(dir, 'skills'))).rejects.toThrow(/会话指导渲染失败.*SKILL\.md:3：surface 标记没有闭合/);
    await fs.writeFile(path.join(broken, 'SKILL.md'), '# BaoCut\n\n先 {{tool:no_such_tool}}。\n');
    await expect(start(path.join(dir, 'skills'))).rejects.toThrow(/工具桥面的目录里没有这个工具/);
  });
});
