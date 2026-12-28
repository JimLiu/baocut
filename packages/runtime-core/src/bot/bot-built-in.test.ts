import fs from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOT_AGENTS, LOCALES, MAIN_CHANNEL_ID, formatRef, refOf, setLocale, type BotAgents, type Channel, type Locale } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import type { TrustedPrincipal } from '../gateway.ts';
import { botMethods } from './bot-methods.ts';
import { BotKit } from './testing/bot-kit.ts';

/**
 * 内置 bot：启用、建出来、跟随定义、删除与重新启用，以及旧主频道的迁移（docs/design/bots/bots-design.md §6、§13、§15，
 * 验收 BOTS-07、08、18、19、22、23）。定义用仓库里随应用分发的那一份。
 */

let kit: BotKit;
beforeEach(async () => {
  kit = await BotKit.open({
    otherDriver: true,
    otherModels: [{ id: 'o-main', label: 'O', description: null, tier: null, isDefault: true, efforts: [], defaultEffort: null }],
  });
});
afterEach(async () => {
  await kit.close();
  vi.unstubAllEnvs();
  setLocale('zh-Hans');
});

const desktop: TrustedPrincipal = { kind: 'desktop', connectionId: 'ui', name: 'desktop' };
const call = <T>(method: string, params: unknown) => (botMethods(() => kit.bot) as unknown as Record<string, (p: unknown, who: TrustedPrincipal) => Promise<T>>)[method]!(params, desktop);
const definition = (id: string) => kit.bot.definitionSummary(id);
const enabled = () => kit.bot.listDefinitions().filter((d) => d.enabled).map((d) => d.id);
const channels = () => kit.bot.listChannels().map((s) => s.channel);
const PICKED: BotAgents = { coordinator: { kind: 'custom', driverId: 'other', model: null, effort: null }, threads: { kind: 'default' } };

const speak = async (locale: Locale) => {
  vi.stubEnv('BAOCUT_LOCALE', locale);
  setLocale(locale);
  await kit.settle();
};

interface SavedFile {
  channels: Record<string, unknown>[];
  enabledDefinitions?: string[];
}
const rewrite = (change: (file: SavedFile) => void) => async () => {
  const saved = JSON.parse(await fs.readFile(kit.home.channelsFile, 'utf8')) as SavedFile;
  change(saved);
  await fs.writeFile(kit.home.channelsFile, JSON.stringify(saved));
};

describe('BOTS-07 the bots that are there from the start', () => {
  it('the default bot and the two enabled ones; looking at them builds nothing', async () => {
    expect(enabled()).toEqual(['general', 'subtitle-translate', 'video-edit']);
    expect(channels().map((c) => c.id)).toEqual([MAIN_CHANNEL_ID]);
    const { definitions } = await call<{ definitions: { id: string; channelId: string | null }[] }>('channels.list', {});
    expect(definitions.map((d) => [d.id, d.channelId]).slice(0, 2)).toEqual([
      ['general', MAIN_CHANNEL_ID],
      ['subtitle-translate', null],
    ]);
  });

  it('enabling only changes the list: no bot, no conversation, no model call', async () => {
    const conversations = kit.harness.directorySnapshot().conversations.length;
    kit.events = [];
    await call('channels.setDefinitionEnabled', { definitionId: 'meeting-notes', enabled: true });
    expect(enabled()).toContain('meeting-notes');
    expect(definition('meeting-notes').channelId).toBeNull();
    expect(kit.harness.directorySnapshot().conversations).toHaveLength(conversations);
    // 没用过的直接去掉；重复的点击不出错。
    await call('channels.setDefinitionEnabled', { definitionId: 'meeting-notes', enabled: false });
    await call('channels.setDefinitionEnabled', { definitionId: 'meeting-notes', enabled: false });
    expect(enabled()).not.toContain('meeting-notes');
    expect(kit.events.filter((e) => (e as { type?: string }).type === 'bot.definitions')).toHaveLength(2);
  });

  it('two clients that start it at the same time get the same bot, empty and on the default model', async () => {
    const start = () => call<{ channel: Channel }>('channels.startDefinition', { definitionId: 'subtitle-translate' });
    const [a, b] = await Promise.all([start(), start()]);
    expect(b.channel.id).toBe(a.channel.id);
    expect(channels()).toHaveLength(2);
    expect(a.channel).toMatchObject({ name: '字幕翻译', kind: 'topic', agents: DEFAULT_BOT_AGENTS, definition: { id: 'subtitle-translate', customized: [] }, templateId: null });
    expect(a.channel.purpose).toBe(definition('subtitle-translate').purpose);
    expect(kit.items(a.channel.conversationId)).toEqual([]);
    expect(kit.turns(a.channel.conversationId)).toEqual([]);
    expect(definition('subtitle-translate')).toMatchObject({ enabled: true, channelId: a.channel.id });
  });

  it('starting one that is already there does not change its settings', async () => {
    const first = await kit.bot.startDefinition('video-edit', { name: 'My cuts' });
    const second = await kit.bot.startDefinition('video-edit', { name: 'Other', agents: PICKED });
    expect(second).toMatchObject({ id: first.id, name: 'My cuts', agents: DEFAULT_BOT_AGENTS });
  });

  it('an unknown one is not found', async () => {
    await expect(call('channels.startDefinition', { definitionId: 'nope' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(call('channels.setDefinitionEnabled', { definitionId: 'nope', enabled: true })).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('BOTS-08 what nobody changed follows the app', () => {
  it('a new interface language changes the untouched fields, the title of the conversation and the list', async () => {
    const plain = await kit.bot.startDefinition('subtitle-translate');
    const mine = await kit.bot.startDefinition('video-edit', { purpose: 'Only cut silence.' });
    await speak('en');
    await kit.until(() => kit.bot.channel(plain.id).name !== '字幕翻译');
    expect(kit.bot.channel(plain.id)).toMatchObject({ name: definition('subtitle-translate').name, purpose: definition('subtitle-translate').purpose, updatedAt: plain.updatedAt });
    await kit.until(() => kit.harness.conversationOf(plain.conversationId)!.title === definition('subtitle-translate').name);
    expect(kit.bot.channel(mine.id)).toMatchObject({ name: definition('video-edit').name, purpose: 'Only cut silence.' });
    expect(definition('subtitle-translate').name).not.toMatch(/\p{Script=Han}/u);
  });

  it('a new version of the app updates the untouched fields only', async () => {
    const channel = await kit.bot.startDefinition('subtitle-translate', { name: 'My subtitles' });
    await kit.restart({
      whileDown: rewrite((file) => {
        const saved = file.channels.find((c) => c.id === channel.id)!;
        Object.assign(saved, { purpose: 'What version 0.9 said.', color: 'red', definition: { id: 'subtitle-translate', version: '0.9.0', customized: ['name'] } });
      }),
    });
    expect(kit.bot.channel(channel.id)).toMatchObject({
      name: 'My subtitles',
      purpose: definition('subtitle-translate').purpose,
      color: definition('subtitle-translate').color,
      definition: { version: definition('subtitle-translate').version, customized: ['name'] },
    });
  });

  it('a changed field stays; restoring it brings the built-in text back and follows again', async () => {
    const channel = await kit.bot.startDefinition('subtitle-translate');
    await kit.bot.updateChannel(channel.id, { purpose: 'Translate only.', color: 'red' });
    expect(kit.bot.channel(channel.id).definition!.customized.sort()).toEqual(['color', 'purpose']);
    const { channel: restored } = await call<{ channel: Channel }>('channels.resetToDefinition', { channelId: channel.id, fields: ['purpose'] });
    expect(restored).toMatchObject({ purpose: definition('subtitle-translate').purpose, color: 'red', definition: { customized: ['color'] } });
    const own = await kit.bot.createChannel({ name: 'Mine' });
    await expect(call('channels.resetToDefinition', { channelId: own.id, fields: ['name'] })).rejects.toMatchObject({ code: 'invalid-request' });
  });

  it('a bot made from a built-in one is an ordinary bot: it keeps the text it started with', async () => {
    const copy = await kit.bot.createChannel({ name: 'French subtitles', fromDefinition: 'subtitle-translate' });
    expect(copy).toMatchObject({ definition: null, templateId: 'subtitle-translate', purpose: definition('subtitle-translate').purpose, icon: definition('subtitle-translate').icon });
    expect(definition('subtitle-translate').channelId).toBeNull();
    await speak('en');
    expect(kit.bot.channel(copy.id).purpose).toBe(copy.purpose);
  });
});

describe('BOTS-18 the output language', () => {
  it('empty follows the interface language and is written into the brief; one that was picked stays', async () => {
    const channel = await kit.bot.startDefinition('subtitle-translate');
    const brief = async (title: string) => {
      const item = await kit.bot.createItem({ channelId: channel.id, title, owner: 'agent' });
      await kit.bot.startItem(item.id, { attended: true });
      await kit.until(() => kit.item(item.id).threadId && kit.turns(kit.threadOf(item.id)).length);
      return kit.turns(kit.threadOf(item.id))[0]!;
    };
    expect(await brief('One')).toContain('outputLanguage="zh-Hans"');
    await speak('en');
    expect(await brief('Two')).toContain('outputLanguage="en"');
    await kit.bot.updateChannel(channel.id, { outputLanguage: 'ja' });
    expect(await brief('Three')).toContain('outputLanguage="ja"');
  });

  it('the language picked on the opening page is stored with the bot', async () => {
    const { channel } = await call<{ channel: Channel }>('channels.startDefinition', { definitionId: 'subtitle-translate', outputLanguage: 'fr' });
    expect(channel.outputLanguage).toBe('fr');
  });
});

describe('BOTS-19 the default bot', () => {
  it('can be edited, but not archived, deleted or switched off', async () => {
    const id = kit.main.id;
    await kit.bot.updateChannel(id, { name: 'Helper', icon: 'Star', color: 'red', agents: PICKED });
    expect(kit.bot.channel(id)).toMatchObject({ name: 'Helper', icon: 'Star', color: 'red', agents: PICKED, definition: { id: 'general' } });
    await expect(kit.bot.archiveChannel(id, true)).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(kit.bot.deleteChannel(id, { threads: 0, schedules: 0 })).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(kit.bot.setDefinitionEnabled('general', false)).rejects.toMatchObject({ code: 'invalid-request' });
    expect(kit.bot.listDefinitions()[0]).toMatchObject({ id: 'general', isDefault: true, enabled: true, channelId: id });
  });

  /** 这一版之前写下的主频道：没有 `definition`，也没有启用的列表。 */
  const old = (fields: Record<string, unknown>) =>
    rewrite((file) => {
      delete file.enabledDefinitions;
      const main = file.channels.find((c) => c.id === MAIN_CHANNEL_ID)!;
      delete main.definition;
      Object.assign(main, { purpose: '', icon: null, color: null }, fields);
    });

  it('the old main channel becomes it, whatever language its name was written in', async () => {
    const ref = refOf(RcBot.mainChannelName());
    for (const locale of LOCALES) {
      const { conversationId } = kit.bot.channel(MAIN_CHANNEL_ID);
      await kit.restart({ whileDown: old({ name: formatRef(ref, '', locale) }) });
      expect(kit.bot.channel(MAIN_CHANNEL_ID), locale).toMatchObject({ name: '通用助手', conversationId, definition: { id: 'general', customized: [] } });
    }
    expect(enabled()).toEqual(['general', 'subtitle-translate', 'video-edit']);
    expect(channels()).toHaveLength(1);
  });

  it('a name and instructions the user wrote stay, and so do the agents of one that was used', async () => {
    const agents: BotAgents = { coordinator: { kind: 'custom', driverId: 'other', model: null, effort: null }, threads: { kind: 'custom', driverId: 'other', model: null, effort: null } };
    await kit.restart({ whileDown: old({ name: 'Everything else', purpose: 'Be brief.', agents }) });
    expect(kit.bot.channel(MAIN_CHANNEL_ID)).toMatchObject({ name: 'Everything else', purpose: 'Be brief.', agents, definition: { customized: ['name', 'purpose'] } });
  });

  it('one that was never used goes back to the default model; one with a conversation keeps its agents', async () => {
    const agents: BotAgents = { coordinator: { kind: 'custom', driverId: 'other', model: null, effort: null }, threads: { kind: 'custom', driverId: 'other', model: null, effort: null } };
    await kit.restart({ whileDown: old({ name: 'Everything', agents }) });
    expect(kit.bot.channel(MAIN_CHANNEL_ID).agents).toEqual(DEFAULT_BOT_AGENTS);
    await kit.send(kit.main.conversationId, 'hello');
    await kit.settle();
    await kit.restart({ whileDown: old({ name: 'Everything', agents }) });
    expect(kit.bot.channel(MAIN_CHANNEL_ID)).toMatchObject({ name: '通用助手', agents });
    expect(kit.items(kit.main.conversationId).filter((i) => i.kind === 'user-message')).toHaveLength(1);
  });
});

describe('BOTS-22 change before enabling, delete and enable again', () => {
  it('changing first builds the bot, enables it and remembers what was changed', async () => {
    const { channel } = await call<{ channel: Channel }>('channels.startDefinition', {
      definitionId: 'meeting-notes',
      overrides: { name: '周会', purpose: definition('meeting-notes').purpose, icon: definition('meeting-notes').icon, color: 'pink', agents: PICKED, maxAccessMode: 'acceptEdits', outputLanguage: 'en' },
    });
    expect(channel).toMatchObject({ name: '周会', color: 'pink', agents: PICKED, maxAccessMode: 'acceptEdits', outputLanguage: 'en', definition: { id: 'meeting-notes', customized: ['name', 'color'] } });
    expect(enabled()).toContain('meeting-notes');
  });

  it('one that was used cannot just be switched off; deleting it also takes it off the list, and it starts from scratch', async () => {
    const first = await kit.bot.startDefinition('subtitle-translate', { name: 'My subtitles' });
    await expect(call('channels.setDefinitionEnabled', { definitionId: 'subtitle-translate', enabled: false })).rejects.toMatchObject({ code: 'conflict', details: { code: 'BOT_IN_USE' } });
    await kit.bot.deleteChannel(first.id, { threads: 0, schedules: 0 });
    expect(definition('subtitle-translate')).toMatchObject({ enabled: false, channelId: null });
    await kit.restart();
    expect(enabled()).toEqual(['general', 'video-edit']);
    const again = await kit.bot.startDefinition('subtitle-translate');
    expect(again.id).not.toBe(first.id);
    expect(again.name).toBe('字幕翻译');
    expect(definition('subtitle-translate').enabled).toBe(true);
  });

  it('an archived one keeps its place and is not built twice', async () => {
    const first = await kit.bot.startDefinition('subtitle-translate');
    await kit.bot.archiveChannel(first.id, true);
    expect(definition('subtitle-translate')).toMatchObject({ enabled: true, channelId: first.id });
    expect((await kit.bot.startDefinition('subtitle-translate')).id).toBe(first.id);
  });
});

describe('BOTS-23 built-in bots that come with an update', () => {
  it('are offered, not enabled: the list is only filled the first time', async () => {
    // 上一版里没有「视频剪辑」：列表存下时只有字幕翻译，还有一个这一版不再带的。
    await kit.restart({ whileDown: rewrite((file) => void (file.enabledDefinitions = ['subtitle-translate', 'gone'])) });
    expect(enabled()).toEqual(['general', 'subtitle-translate']);
    expect(kit.bot.listDefinitions().find((d) => d.id === 'video-edit')).toMatchObject({ enabled: false, channelId: null });
    await kit.restart({ whileDown: rewrite((file) => void (file.enabledDefinitions = [])) });
    expect(enabled()).toEqual(['general']);
  });
});

describe('what a bot still needs', () => {
  it('can be asked before the bot is used, and a bot you made has no needs of its own', async () => {
    const kinds = async (target: unknown) => (await call<{ items: { kind: string }[]; ownVideos: number }>('channels.readiness', target)).items.map((i) => i.kind);
    expect(await kinds({ definitionId: 'subtitle-translate' })).toEqual(['coordinator-agent', 'thread-agent', 'save-directory', 'projects-directory', 'link-download', 'transcription']);
    expect(channels()).toHaveLength(1);
    const own = await kit.bot.createChannel({ name: 'Mine' });
    expect(await kinds({ channelId: own.id })).toEqual(['coordinator-agent', 'thread-agent', 'save-directory', 'projects-directory']);
  });
});
