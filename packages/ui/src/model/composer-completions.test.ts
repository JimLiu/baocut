import { describe, expect, it } from 'vitest';
import type { SpaceEntry, SpaceEntryKind, WorkItem } from '@baocut/protocol';
import {
  activeCompletion,
  appendMentionAnchor,
  applySlash,
  COMPLETION_TRIGGER,
  mentionCandidates,
  mentionText,
  slashMatches,
  taskCandidates,
  taskMentionText,
  videoMentionCandidates,
} from './composer-completions.ts';

const entry = (id: string, relPath: string, extra: Partial<SpaceEntry> & { kind?: SpaceEntryKind } = {}): SpaceEntry => ({
  id,
  kind: 'document',
  name: relPath.split('/').at(-1)!,
  fileName: relPath.split('/').at(-1)!,
  source: { projectId: 'p1', conversationId: null },
  relPath,
  size: 1,
  lastActivityAt: '2026-10-01T00:00:00Z',
  status: null,
  user: { favorite: false, displayName: null, trashedAt: null },
  ...extra,
});

describe('斜杠命令', () => {
  it('只认正文开头、还没敲空格的 /token', () => {
    expect(activeCompletion('/')).toEqual({ kind: 'slash', query: '', raw: '/' });
    expect(activeCompletion('/tra')).toEqual({ kind: 'slash', query: 'tra', raw: '/tra' });
    expect(activeCompletion('/translate ')).toBeNull();
    expect(activeCompletion('说点什么\n/tra')).toBeNull();
    expect(activeCompletion('看看 a/b')).toBeNull();
    expect(activeCompletion('看看 /tmp')).toBeNull();
  });

  it('列出接入了 Agent 的工具（不含智能裁剪与剪成短视频），按命令前缀或中文标签筛', () => {
    expect(slashMatches('').map((c) => c.cmd)).toEqual([
      '/polish',
      '/chapters',
      '/speakers',
      '/retranscribe',
      '/clean',
      '/translate',
      '/refresh',
      '/dub',
      '/summary',
      '/blog',
      '/title',
      '/desc',
      '/cover',
      '/export',
      '/artifacts',
    ]);
    expect(slashMatches('tr').map((c) => c.cmd)).toEqual(['/translate']);
    expect(slashMatches('re').map((c) => c.cmd)).toEqual(['/retranscribe', '/refresh']);
    expect(slashMatches('导出').map((c) => c.cmd)).toEqual(['/export']);
  });

  it('从菜单选：替换开头已有的 /token，正文里只留 `/xxx `', () => {
    expect(applySlash('', '/polish')).toBe('/polish ');
    expect(applySlash('/tr 第二段', '/translate')).toBe('/translate 第二段');
    expect(applySlash('把第二段翻成英文', '/translate')).toBe('/translate 把第二段翻成英文');
  });

  it('触发正则与判断一致：开头或空白后面的 / 和 @', () => {
    expect(COMPLETION_TRIGGER.test('/x')).toBe(true);
    expect(COMPLETION_TRIGGER.test('a/b')).toBe(false);
    expect(COMPLETION_TRIGGER.test('看 @x')).toBe(true);
    expect(COMPLETION_TRIGGER.test('me@x.com')).toBe(false);
  });
});

describe('@ 提及', () => {
  it('@ 前面得是开头或空白；查询里不能有空白与引号', () => {
    expect(activeCompletion('@')).toEqual({ kind: 'mention', query: '', raw: '@' });
    expect(activeCompletion('参考 @clip')).toEqual({ kind: 'mention', query: 'clip', raw: '@clip' });
    expect(activeCompletion('第一行\n@cl')).toEqual({ kind: 'mention', query: 'cl', raw: '@cl' });
    expect(activeCompletion('me@example.com')).toBeNull();
    expect(activeCompletion('@clip 之后')).toBeNull();
    expect(activeCompletion('@"a b')).toBeNull();
  });

  it('插入文本：路径带空白或引号才加引号，引号转义', () => {
    expect(mentionText('intro.mp4')).toBe('@intro.mp4');
    expect(mentionText('素材/第一 集.mp4')).toBe('@"素材/第一 集.mp4"');
    expect(mentionText('say "hi".srt')).toBe('@"say \\"hi\\".srt"');
  });

  it('「+」菜单的引用：末尾补一个 @，前面不是空白先补空格', () => {
    expect(appendMentionAnchor('')).toBe('@');
    expect(appendMentionAnchor('看看')).toBe('看看 @');
    expect(appendMentionAnchor('看看 ')).toBe('看看 @');
  });

  it('候选只取这个项目里、不在回收站的；视频在前，按最近活动', () => {
    const entries = [
      entry('a', 'notes.md', { lastActivityAt: '2026-10-02T00:00:00Z' }),
      entry('b', 'trip', { kind: 'video', lastActivityAt: '2026-09-01T00:00:00Z' }),
      entry('c', 'old.md', { lastActivityAt: '2026-08-01T00:00:00Z' }),
      entry('d', 'gone.md', { user: { favorite: false, displayName: null, trashedAt: '2026-10-01T00:00:00Z' } }),
      entry('e', 'other.md', { source: { projectId: 'p2', conversationId: null } }),
    ];
    const scope = { projectId: 'p1', conversationId: 'c1' };
    expect(mentionCandidates(entries, scope, '').map((c) => c.id)).toEqual(['b', 'a', 'c']);
    expect(mentionCandidates(entries, scope, 'NOTE').map((c) => c.id)).toEqual(['a']);
    expect(mentionCandidates(entries, scope, '')[0]).toMatchObject({ label: 'trip', description: '视频 · trip', insert: '@trip' });
  });

  it('不属于项目的会话用自己的工作目录；新会话没有项目时没有候选', () => {
    const entries = [entry('a', 'x.md', { source: { projectId: null, conversationId: 'c1' } }), entry('b', 'y.md')];
    expect(mentionCandidates(entries, { projectId: null, conversationId: 'c1' }, '').map((c) => c.id)).toEqual(['a']);
    expect(mentionCandidates(entries, { projectId: null, conversationId: null }, '')).toEqual([]);
  });
});

describe('bot 会话里的引用（BOT-SG-06）', () => {
  it('@ 列出 bot 的文件夹与它作品项目里的，任务会话也用主会话那个文件夹', () => {
    const entries = [
      entry('note', 'notes/plan.md', { source: { projectId: null, conversationId: 'main' } }),
      entry('film', 'trip.bcut', { kind: 'video', source: { projectId: 'work', conversationId: null } }),
      entry('other', 'x.md', { source: { projectId: 'p2', conversationId: null } }),
      entry('mine', 'y.md', { source: { projectId: null, conversationId: 'thread' } }),
    ];
    const bot = { projectId: 'work', channelId: 'ch', folderConversationId: 'main' };
    expect(mentionCandidates(entries, { projectId: null, conversationId: 'thread', bot }, '').map((c) => c.id)).toEqual(['film', 'note']);
    expect(mentionCandidates(entries, { projectId: null, conversationId: 'main', bot: { ...bot, projectId: null } }, '').map((c) => c.id)).toEqual(['note']);
  });

  it('# 列出任务：没做完的在前，合并掉的不列；标题带空白才加引号', () => {
    expect(activeCompletion('接着做 #剪')).toEqual({ kind: 'task', query: '剪', raw: '#剪' });
    expect(activeCompletion('# 标题')).toBeNull();
    expect(activeCompletion('a#b')).toBeNull();
    const task = (id: string, title: string, over: object) => ({ id, title, status: 'active', resolution: null, updatedAt: '2026-12-01', ...over }) as unknown as WorkItem;
    const items = [
      task('done', '剪第一集', { status: 'resolved', resolution: { kind: 'done' }, updatedAt: '2026-12-09' }),
      task('old', '剪第二集', {}),
      task('new', '翻译字幕', { updatedAt: '2026-12-05' }),
      task('gone', '剪第三集', { status: 'resolved', resolution: { kind: 'merged' } }),
    ];
    expect(taskCandidates(items, '').map((i) => i.id)).toEqual(['new', 'old', 'done']);
    expect(taskCandidates(items, '剪').map((i) => i.id)).toEqual(['old', 'done']);
    expect(taskMentionText('剪第二集')).toBe('#剪第二集');
    expect(taskMentionText('Cut episode 2')).toBe('#"Cut episode 2"');
  });
});

describe('@ 引用这个视频的章节与说话人', () => {
  const mentions = {
    chapters: [
      { id: 'm1', index: 0, label: '开场', title: '开场', start: 12.4, end: 90.9 },
      { id: 'm2', index: 1, label: ' ', title: '第 2 章', start: 90.9, end: 3725 },
    ],
    speakers: [
      { id: 'd1:s1', name: '主持人' },
      { id: 'd1:s2', name: 'Guest' },
    ],
  };

  it('章节插入序号、名字与起止时间；没起名的只写序号；说话人写名字', () => {
    expect(videoMentionCandidates(mentions, '')).toEqual([
      { id: 'chapter:m1', label: '开场', description: '章节 · 00:12–01:30', insert: '@第 1 章 开场（00:12–01:30）' },
      { id: 'chapter:m2', label: '第 2 章', description: '章节 · 01:30–01:02:05', insert: '@第 2 章（01:30–01:02:05）' },
      { id: 'speaker:d1:s1', label: '主持人', description: '说话人', insert: '@说话人「主持人」' },
      { id: 'speaker:d1:s2', label: 'Guest', description: '说话人', insert: '@说话人「Guest」' },
    ]);
  });

  it('查询匹配名字，也认「章节」「说话人」与「第 N 章」', () => {
    const ids = (query: string) => videoMentionCandidates(mentions, query).map((c) => c.id);
    expect(ids('开')).toEqual(['chapter:m1']);
    expect(ids('章节')).toEqual(['chapter:m1', 'chapter:m2']);
    expect(ids('第2章')).toEqual(['chapter:m2']);
    expect(ids('说话')).toEqual(['speaker:d1:s1', 'speaker:d1:s2']);
    expect(ids('guest')).toEqual(['speaker:d1:s2']);
    expect(ids('没有')).toEqual([]);
  });
});
