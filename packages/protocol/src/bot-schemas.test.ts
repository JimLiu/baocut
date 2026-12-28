import { describe, expect, it } from 'vitest';
import { attachmentsIn, CHANNEL_COLORS, CHANNEL_ICONS, citedFiles } from './bot.ts';
import { MAX_LOCAL_PATHS_PER_MESSAGE } from './limits.ts';
import { methodParamSchemas, parseBotDefinitionManifest, parseBotDefinitionTranslation } from './schemas.ts';

/** 频道的图标、颜色、分组与分组方法的入站校验：只认两张固定的表，名字必填、最多 40 字，多出的字段拒绝。 */

describe('channel look and group params', () => {
  const create = methodParamSchemas['channels.create'];
  const update = methodParamSchemas['channels.update'];

  it('the fixed lists have 24 icons and 10 colors, without the main channel icon', () => {
    expect(CHANNEL_ICONS).toHaveLength(24);
    expect(new Set(CHANNEL_ICONS).size).toBe(24);
    expect(CHANNEL_ICONS).not.toContain('Layers');
    expect(CHANNEL_COLORS).toHaveLength(10);
  });

  it('channels.create and channels.update take a listed icon and color, a group id, or null', () => {
    expect(create.safeParse({ name: 'Weekly', icon: 'Video', color: 'purple', groupId: 'grp_1' }).success).toBe(true);
    expect(create.safeParse({ name: 'Weekly', icon: null, color: null, groupId: null }).success).toBe(true);
    for (const icon of CHANNEL_ICONS) expect(update.safeParse({ id: 'chan_1', patch: { icon } }).success).toBe(true);
    for (const color of CHANNEL_COLORS) expect(update.safeParse({ id: 'chan_1', patch: { color } }).success).toBe(true);
    expect(update.safeParse({ id: 'chan_1', patch: { icon: null, color: null, groupId: null } }).success).toBe(true);
  });

  it('take the project a bot puts its work in, or null to make one when needed', () => {
    expect(create.safeParse({ name: 'Weekly', projectId: 'proj_1' }).success).toBe(true);
    expect(create.safeParse({ name: 'Weekly', projectId: null }).success).toBe(true);
    expect(update.safeParse({ id: 'chan_1', patch: { projectId: null } }).success).toBe(true);
    expect(update.safeParse({ id: 'chan_1', patch: { projectId: '' } }).success).toBe(false);
    expect(update.safeParse({ id: 'chan_1', patch: { projectOwned: true } }).success).toBe(false);
  });

  it('channels.delete says what happens to the videos in the folder of a bot; channels.moveVideos only takes the bot', () => {
    const remove = methodParamSchemas['channels.delete'];
    const confirm = { threads: 0, schedules: 0 };
    for (const videos of ['move', 'discard', undefined]) expect(remove.safeParse({ id: 'chan_1', confirm, videos }).success).toBe(true);
    expect(remove.safeParse({ id: 'chan_1', confirm, videos: 'keep' }).success).toBe(false);
    expect(methodParamSchemas['channels.moveVideos'].safeParse({ id: 'chan_1' }).success).toBe(true);
    expect(methodParamSchemas['channels.moveVideos'].safeParse({ id: 'chan_1', projectId: 'proj_1' }).success).toBe(false);
  });

  it('rejects icons and colors outside the lists, and an empty group id', () => {
    expect(create.safeParse({ name: 'Weekly', icon: 'Layers' }).success).toBe(false);
    expect(create.safeParse({ name: 'Weekly', color: '#ff0000' }).success).toBe(false);
    expect(update.safeParse({ id: 'chan_1', patch: { icon: 'Rocket' } }).success).toBe(false);
    expect(update.safeParse({ id: 'chan_1', patch: { color: 'teal' } }).success).toBe(false);
    expect(update.safeParse({ id: 'chan_1', patch: { groupId: '' } }).success).toBe(false);
    expect(update.safeParse({ id: 'chan_1', patch: { look: 'x' } }).success).toBe(false);
  });

  it('group names are required and at most 40 characters, trimmed', () => {
    const createGroup = methodParamSchemas['channelGroups.create'];
    const updateGroup = methodParamSchemas['channelGroups.update'];
    expect(createGroup.parse({ name: '  Tutorials  ' })).toEqual({ name: 'Tutorials' });
    expect(createGroup.safeParse({ name: 'x'.repeat(40), channelIds: ['chan_1', 'chan_2'] }).success).toBe(true);
    expect(createGroup.safeParse({ name: '' }).success).toBe(false);
    expect(createGroup.safeParse({ name: '   ' }).success).toBe(false);
    expect(createGroup.safeParse({ name: 'x'.repeat(41) }).success).toBe(false);
    expect(createGroup.safeParse({}).success).toBe(false);
    expect(createGroup.safeParse({ name: 'A', color: 'red' }).success).toBe(false);

    expect(updateGroup.safeParse({ id: 'grp_1', patch: { name: 'Series' } }).success).toBe(true);
    expect(updateGroup.safeParse({ id: 'grp_1', patch: { name: '' } }).success).toBe(false);
    expect(updateGroup.safeParse({ id: 'grp_1', patch: { name: 'x'.repeat(41) } }).success).toBe(false);
    expect(updateGroup.safeParse({ id: 'grp_1', patch: { order: 1 } }).success).toBe(false);

    expect(methodParamSchemas['channelGroups.delete'].safeParse({ id: 'grp_1' }).success).toBe(true);
    expect(methodParamSchemas['channelGroups.delete'].safeParse({ id: 'grp_1', moveTo: null }).success).toBe(false);
  });
});

/** 协调者与任务各用哪个智能体（docs/design/bots §3、§13）：两份各自跟随默认或三项一起指定，旧的三项仍接受但不能混着给。 */
describe('bot agent params', () => {
  const create = methodParamSchemas['channels.create'];
  const update = methodParamSchemas['channels.update'];
  const own = { kind: 'custom', driverId: 'claude', model: 'opus', effort: null };

  it('takes both agents on create and either one on update', () => {
    expect(create.safeParse({ name: 'A', agents: { coordinator: { kind: 'default' }, threads: own } }).success).toBe(true);
    expect(create.safeParse({ name: 'A', agents: { threads: own } }).success).toBe(false);
    expect(update.safeParse({ id: 'c', patch: { agents: { threads: own } } }).success).toBe(true);
    expect(update.safeParse({ id: 'c', patch: { agents: { workers: own } } }).success).toBe(false);
  });

  it('a custom choice names all three parts, a default one names none', () => {
    const patch = (threads: unknown) => update.safeParse({ id: 'c', patch: { agents: { threads } } }).success;
    expect(patch({ kind: 'custom', driverId: 'claude' })).toBe(false);
    expect(patch({ kind: 'custom', driverId: 'claude', model: '', effort: null })).toBe(false);
    expect(patch({ kind: 'default', model: 'opus' })).toBe(false);
  });

  it('still takes the single driver, model and effort, but not together with agents', () => {
    expect(create.safeParse({ name: 'A', driverId: 'codex', model: null }).success).toBe(true);
    expect(create.safeParse({ name: 'A', driverId: 'codex', agents: { coordinator: own, threads: own } }).success).toBe(false);
    expect(update.safeParse({ id: 'c', patch: { model: null, agents: { threads: own } } }).success).toBe(false);
  });

  it('fills in a missing effort in task overrides from older clients', () => {
    const parsed = methodParamSchemas['workItems.update'].parse({
      id: 'wi',
      patch: { overrides: { accessMode: null, driverId: 'claude', model: null, budget: null, outputLanguage: null } },
    }) as { patch: { overrides: unknown } };
    expect(parsed.patch.overrides).toEqual({ accessMode: null, driverId: 'claude', model: null, effort: null, budget: null, outputLanguage: null });
  });
});

describe('files that come with a bot message', () => {
  const paths = (n: number) => Array.from({ length: n }, (_, i) => `/clips/${i}.mp4`);

  it('send and steer take up to 200 absolute paths', () => {
    for (const method of ['conversations.send', 'conversations.steer'] as const) {
      const ok = (localPaths: unknown) => methodParamSchemas[method].safeParse({ conversationId: 'c', text: 'hi', commandId: 'x', localPaths }).success;
      expect(ok(paths(MAX_LOCAL_PATHS_PER_MESSAGE)), method).toBe(true);
      expect(ok(paths(MAX_LOCAL_PATHS_PER_MESSAGE + 1)), method).toBe(false);
      expect(ok(['C:\\clips\\a.mp4']), method).toBe(true);
      expect(ok(['clips/a.mp4']), method).toBe(false);
    }
  });

  it('attachments quoted in a brief count as attachments of the conversation, also in records without files', () => {
    const attachment = { id: 'att_1', kind: 'image', fileName: 'a.png', mimeType: 'image/png', size: 1 } as const;
    const cited = { messageId: 'm', conversationId: 'c', author: 'user', via: 'typed', text: '', truncated: false, at: '' } as const;
    const items = [
      { kind: 'user-message', attachments: [{ ...attachment, id: 'att_0' }] },
      { kind: 'relay', cited: [cited, { ...cited, files: [{ kind: 'upload', attachment, path: '/x' }, { kind: 'local', path: '/y', entry: 'file' }] }] },
      { kind: 'agent-message' },
    ] as never;
    expect(attachmentsIn(items).map((a) => a.id)).toEqual(['att_0', 'att_1']);
    expect(citedFiles([cited])).toEqual([]);
  });
});

describe('built-in bot params', () => {
  const ok = (method: 'channels.startDefinition' | 'channels.setDefinitionEnabled' | 'channels.resetToDefinition' | 'channels.readiness' | 'channels.create', params: unknown) =>
    methodParamSchemas[method].safeParse(params).success;

  it('channels.startDefinition takes the edits of the user, checked like the settings of any bot', () => {
    expect(ok('channels.startDefinition', { definitionId: 'subtitle-translate' })).toBe(true);
    expect(ok('channels.startDefinition', { definitionId: 'subtitle-translate', overrides: { name: 'Subtitles', icon: 'Video' }, outputLanguage: 'ja', commandId: 'c' })).toBe(true);
    expect(ok('channels.startDefinition', { definitionId: 'subtitle-translate', overrides: { name: '' } })).toBe(false);
    expect(ok('channels.startDefinition', { definitionId: 'subtitle-translate', overrides: { groupId: 'grp_1' } })).toBe(false);
    expect(ok('channels.startDefinition', {})).toBe(false);
  });

  it('a definition id is a directory name, never a path', () => {
    for (const definitionId of ['', '../x', 'a/b', 'A', 'x'.repeat(61)]) {
      expect(ok('channels.setDefinitionEnabled', { definitionId, enabled: true }), definitionId).toBe(false);
      expect(ok('channels.create', { name: 'Weekly', fromDefinition: definitionId }), definitionId).toBe(false);
    }
    expect(ok('channels.setDefinitionEnabled', { definitionId: 'short-clips', enabled: false })).toBe(true);
    expect(ok('channels.create', { name: 'Weekly', fromDefinition: 'short-clips' })).toBe(true);
  });

  it('channels.resetToDefinition names the fields to restore, channels.readiness one bot or one definition', () => {
    expect(ok('channels.resetToDefinition', { channelId: 'chan_1', fields: ['name', 'purpose', 'icon', 'color'] })).toBe(true);
    expect(ok('channels.resetToDefinition', { channelId: 'chan_1', fields: [] })).toBe(false);
    expect(ok('channels.resetToDefinition', { channelId: 'chan_1', fields: ['agents'] })).toBe(false);
    expect(ok('channels.readiness', { channelId: 'chan_1' })).toBe(true);
    expect(ok('channels.readiness', { definitionId: 'general' })).toBe(true);
    expect(ok('channels.readiness', { channelId: 'chan_1', definitionId: 'general' })).toBe(false);
    expect(ok('channels.readiness', {})).toBe(false);
  });
});

describe('built-in bot files', () => {
  const manifest = {
    schema: 1,
    id: 'short-clips',
    version: '1.0.0',
    language: 'en',
    order: 30,
    name: 'Short clips',
    summary: 'Cuts a long video into shorts.',
    icon: 'Filmstrip',
    color: 'orange',
    accepts: ['url', 'media'],
    starters: ['Cut this into three shorts:'],
    skills: ['shorts-segments'],
    needs: ['transcription'],
    asksOutputLanguage: false,
  };
  const message = (value: unknown) => {
    const result = parseBotDefinitionManifest(value);
    return result.ok ? null : result.message;
  };

  it('a manifest has no agent, model or effort, and the default bot is not switched on separately', () => {
    expect(message(manifest)).toBeNull();
    for (const field of ['agent', 'agents', 'driverId', 'model', 'effort']) expect(message({ ...manifest, [field]: 'x' }), field).toContain(field);
    expect(message({ ...manifest, default: true })).toBeNull();
    expect(message({ ...manifest, default: true, enabledByDefault: true })).toContain('enabledByDefault');
    expect(message({ ...manifest, starters: ['a', 'b', 'c', 'd'] })).toContain('starters');
    expect(message({ ...manifest, needs: ['camera'] })).toContain('needs');
    expect(message({ ...manifest, icon: 'Layers' })).toContain('icon');
  });

  it('a translation has as many starters as the original', () => {
    const translation = { name: 'Clips', summary: 'x', starters: ['a'] };
    expect(parseBotDefinitionTranslation(translation, 1).ok).toBe(true);
    expect(parseBotDefinitionTranslation(translation, 2)).toEqual({ ok: false, message: 'starters: expected 2 entries' });
    expect(parseBotDefinitionTranslation({ ...translation, icon: 'Video' }, 1).ok).toBe(false);
  });
});
