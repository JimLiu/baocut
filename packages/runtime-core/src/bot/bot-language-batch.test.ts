import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { batchTitle, type ArtifactRef, type Id } from '@baocut/protocol';
import { BotKit, userMessageIn } from './testing/bot-kit.ts';

/* 一个源视频要几种语言（需求 BOT-VE-09）：一次建几件任务，先开工的那件做出视频，其余的再各自复制一份。 */

let kit: BotKit;
beforeEach(async () => {
  kit = await BotKit.open();
});
afterEach(async () => {
  await kit.close();
});

interface Started {
  tasks: { workItemId: Id; language: string; queued: boolean }[];
  duplicates: unknown[];
}
const video = (id: string): ArtifactRef => ({ kind: 'video', projectId: 'prj_bot', videoId: id, label: id, version: null });

const startBatch = (languages: string[], create: Record<string, unknown> = {}) =>
  kit.coordinatorTurn('Publish https://example.com/talk in English, Japanese and Spanish', (ctx) =>
    ctx.call<Started>('thread_start', {
      create: { title: 'Launch talk', sourceMessageId: userMessageIn(ctx), ...create },
      languages,
      citedMessageIds: [userMessageIn(ctx)],
      brief: 'Burn the captions in.',
    }),
  );

/** 线程交出一份视频、停在「待你审阅」。 */
const deliver = (id: Id, outputs: ArtifactRef[]) =>
  kit.threadTurn(id, 'Go on', (ctx) =>
    ctx.call('thread_report', { stop: 'needs-review', headline: 'The video is ready.', outputs }),
  );

describe('one video in several languages (BOT-VE-09)', () => {
  it('makes one task per language; the others wait for the first video and then copy it', async () => {
    const { tasks } = await startBatch(['en', 'ja', 'es', 'JA']);
    expect(tasks.map((t) => t.language)).toEqual(['en', 'ja', 'es']);
    expect(tasks.map((t) => t.queued)).toEqual([false, true, true]);
    const [en, ja, es] = tasks.map((t) => t.workItemId) as [Id, Id, Id];
    const items = [en, ja, es].map((id) => kit.item(id));
    expect(new Set(items.map((i) => i.batch!.id)).size).toBe(1);
    expect(items.map((i) => i.batch!.index)).toEqual([0, 1, 2]);
    expect(items.map((i) => i.overrides?.outputLanguage)).toEqual(['en', 'ja', 'es']);
    expect(items.map((i) => i.title)).toEqual(['en', 'ja', 'es'].map((l) => batchTitle('Launch talk', l)));
    expect(items[0]!.title).toMatch(/^Launch talk · \S+/);
    // 每件都有自己的占位：界面把它们合成一张卡，回复与 CLI 仍按任务认。
    expect(kit.items(kit.main.conversationId).filter((i) => i.kind === 'work-item-ref')).toHaveLength(3);
    const first = kit.turns(kit.threadOf(en))[0]!;
    expect(first).toContain('<baocut-language-batch language="en">');
    expect(first).toContain('This task goes first');
    expect(first).toContain('outputLanguage="en"');

    await deliver(en, [video('vid_en')]);
    await kit.until(() => kit.item(ja).threadId && kit.item(es).threadId);
    await kit.settle();
    for (const [id, language] of [[ja, 'ja'], [es, 'es']] as const) {
      const brief = kit.turns(kit.threadOf(id))[0]!;
      expect(brief).toContain(`<baocut-language-batch language="${language}" source-task="${en}">`);
      expect(brief).toContain('video project=prj_bot video=vid_en');
      expect(brief).toContain(`variant "${language}"`);
      expect(brief).toContain('Burn the captions in.');
    }
  });

  it('when the first task ends without a video, the next one goes first', async () => {
    const { tasks } = await startBatch(['en', 'ja', 'es']);
    const [en, ja, es] = tasks.map((t) => t.workItemId) as [Id, Id, Id];
    await kit.bot.userTransition(en, { type: 'dismiss' });
    await kit.until(() => kit.item(ja).threadId);
    await kit.settle();
    expect(kit.turns(kit.threadOf(ja))[0]).toContain('This task goes first');
    expect(kit.item(es)).toMatchObject({ status: 'upNext', threadId: null });
  });

  it('a first task that waits for the user keeps the others waiting, also after a restart', async () => {
    const { tasks } = await startBatch(['en', 'ja']);
    const [en, ja] = tasks.map((t) => t.workItemId) as [Id, Id];
    await kit.bot.stopItem(en);
    await kit.settle();
    expect(kit.item(ja)).toMatchObject({ status: 'upNext', threadId: null });
    await kit.restart();
    await kit.settle();
    expect(kit.item(ja)).toMatchObject({ status: 'upNext', threadId: null, batch: { language: 'ja', index: 1, title: 'Launch talk' } });
    await kit.bot.deleteRecord(en, false, { files: [] });
    await kit.until(() => kit.item(ja).threadId);
  });

  it('refuses a batch without create, with one language, or for a user task', async () => {
    const existing = await kit.bot.createItem({ channelId: kit.main.id, title: 'Existing', owner: 'agent' });
    const codes = await kit.coordinatorTurn('In English and Japanese please', async (ctx) => {
      const create = { title: 'Talk', sourceMessageId: userMessageIn(ctx) };
      const tries = [
        await ctx.tryCall('thread_start', { workItemId: existing.id, languages: ['en', 'ja'] }),
        await ctx.tryCall('thread_start', { create, languages: ['zh-hans', 'zh-Hans'] }),
        await ctx.tryCall('thread_start', { create: { ...create, owner: 'user' }, languages: ['en', 'ja'] }),
      ];
      return tries.map((t) => (t.ok ? 'ok' : t.error.code));
    });
    expect(codes).toEqual(['INVALID_ARGUMENTS', 'INVALID_ARGUMENTS', 'USER_TASK']);
    expect(kit.bot.listItems(kit.main.id).filter((i) => i.batch)).toHaveLength(0);
  });
});
