import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BaoCutClient } from '@baocut/client';
import { editorWasmAvailable } from '@baocut/jobs';
import { newId, type Id, type Project } from '@baocut/protocol';
import { resolveRuntimeHome } from '@baocut/runtime-storage';
import { resolveEngineHostCommand } from '../videos/engine-host.ts';
import { startRuntime, type RunningRuntime } from '../runtime.ts';
import { ToolDriver, mcp, tool, until, type Loose, type ToolSession } from './testing/fake-agent.ts';

/**
 * 翻译包两个工具端到端（智能体自译对齐设计 §4.9）：出包、写回、退回重答、接着译、改一句，落到真实的引擎里。会话里的智能体经
 * MCP 端点只拿到文字；终端经 `catalog.call` 拿到整个结果。需要 engine-host、ffmpeg 与 editor-wasm，缺了就跳过。
 */

const engine = resolveEngineHostCommand();
const ffmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const ready = !!engine && ffmpeg && editorWasmAvailable();
if (!ready) console.warn('跳过翻译包工具测试：没有 engine-host、ffmpeg 或 editor-wasm');

const SENTENCES = [
  'Hello everyone.',
  'So what we ended up doing, after trying a lot of other things, was letting the model review its own work before a person looks at it.',
  'The eval runs every night.',
  'Thank you.',
];

describe.skipIf(!ready)('翻译包工具（真实引擎）', () => {
  let dir: string;
  let audio: string;
  let runtime: RunningRuntime;
  let client: BaoCutClient;
  let cli: BaoCutClient;
  let driver: ToolDriver;
  let project: Project;
  let videoId: Id;
  let videoPath: string;
  let speechId: Id;

  const connect = async (kind: 'desktop' | 'cli') => {
    const { endpoint, token } = runtime.discovery;
    const connected = new BaoCutClient({ resolve: async () => ({ endpoint, token }), client: { kind, name: 'test', version: '0' }, reconnect: false });
    await connected.connect();
    return connected;
  };

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-translation-tools-'));
    audio = path.join(dir, 'voice.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', '-ac', '1', audio]);
    driver = new ToolDriver();
    runtime = await startRuntime({
      home: resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') }),
      drivers: () => [driver],
      watchSpace: false,
      engineHost: engine,
      videoGraceMs: 100,
      modelWorker: null,
    });
    client = await connect('desktop');
    cli = await connect('cli');
    ({ project } = await client.request('projects.create', { name: '翻译包' }));
  });

  afterAll(async () => {
    client?.close();
    cli?.close();
    await runtime?.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  let clips = 0;
  beforeEach(async () => {
    clips += 1;
    const opened = await client.request('videos.create', { projectId: project.id, name: `样片 ${clips}` });
    videoId = opened.ref.videoId;
    videoPath = opened.ref.relPath;
    let at = 0;
    const words = SENTENCES.flatMap((sentence) => {
      const spoken = sentence.split(' ').map((text) => ({ start: (at += 300) - 300, end: at, text }));
      at += 700;
      return spoken;
    }).map((word, i) => ({ id: `w${i + 1}`, ...word }));
    await edit([
      { type: 'importAsset', path: audio, ref: 'a' },
      { type: 'addItem', sequenceId: opened.snapshot.video.rootSequenceId, asset: { ref: 'a' }, alignment: 'nearest-frame' },
      {
        type: 'putDocument',
        kind: 'speech',
        language: 'en',
        sourceAsset: { ref: 'a' },
        body: { schema: 'baocut.speech/1', clock: 'source-asset', timescale: 1000, speakers: [], words, sentences: null, chapters: [] },
      },
    ]);
    speechId = Object.values(video().documents).find((d) => d.kind === 'speech')!.id;
  });

  const video = () => runtime.videos.mirror(videoId)!.video;
  const edit = (operations: Loose[]) =>
    client.request('edits.apply', { videoId, commandId: newId('cmd'), expectedRevision: video().revision, operations: operations as never });
  const translation = async () => {
    const record = Object.values(video().documents).find((d) => d.kind === 'translation')!;
    return { record, body: (await runtime.videos.document(videoId, record.id)).body as Loose };
  };

  async function send(autonomy: 'plan' | 'auto', conversationId: Id): Promise<ToolSession> {
    const before = driver.sessions.length;
    await client.request('conversations.send', { conversationId, text: '翻译', commandId: newId('cmd'), autonomy });
    const session = await until(() => driver.sessions.slice(before).find((s) => s.turnId));
    await until(() => runtime.harness.agentRun(conversationId).taskId);
    return session;
  }

  /** 终端调用：整个结果。 */
  async function run(name: string, args: Record<string, unknown>): Promise<Loose> {
    const outcome = await cli.request('catalog.call', { name, args: { video: videoPath, to: 'zh-Hans', ...args }, cwd: project.path });
    return outcome.ok ? (outcome.result as Loose) : { error: outcome.error };
  }

  it('会话里的智能体只拿到文字：出包、写回、建字幕的下一步；译完时进度记录结束', async () => {
    const { conversation } = await client.request('conversations.create', { projectId: project.id });
    const session = await send('auto', conversation.id);
    const call = async (name: string, args: Record<string, unknown>) => {
      const { result } = await mcp(session, 'tools/call', { name, arguments: { video: videoPath, to: 'zh-Hans', ...args } });
      return { isError: !!(result as Loose).isError, text: (result as Loose).content[0].text as string };
    };
    const plan = await call('translations_plan', {});
    expect(plan.isError).toBe(false);
    expect(plan.text).toMatch(/^Translate into zh-Hans: 4 sentences \(1–4 of 4\)\./);
    expect(plan.text).toContain('\n1 Hello everyone.\n2 [');
    expect(plan.text).toContain(' ¦ ');
    // 智能体看不到句子 ID、指纹与词 ID。
    expect(plan.text).not.toMatch(/fingerprint|sourceSentenceId|schema|w1\b/);
    expect(plan.text).toMatch(/next: Answer with translations_apply \{ video: ".+", to: "zh-Hans", sourceRevision: "\d+", answers: "…" \}$/);
    const job = await until(() => runtime.models.jobs.list().find((j) => j.kind === 'agentTranslate' && j.videoId === videoId));
    expect(job.state).toBe('running');

    const marks = plan.text.split('\n').find((line) => line.startsWith('2 ['))!.split('¦').length;
    const parts = ['我们试了很多办法，', '最后的做法是', '让模型先检查一遍，', '再交给人看', '才算完'].slice(0, marks);
    const done = await call('translations_apply', {
      sourceRevision: video().documents[speechId]!.currentRevision,
      answers: ['#summary 讲怎么让模型自查。', '#term eval = 评测', '1 大家好。', `2 ${parts.join('｜')}。`, '3 评测每晚都会跑。', '4 谢谢。'].join('\n'),
    });
    expect(done.text).toMatch(/^Wrote 4 sentences \(1 aligned part by part\)\. 4 of 4 translated into zh-Hans\./);
    // 译完的那一次把原文与译文并排列出来通读，下一步先交要改的，再建字幕。
    expect(done.text).toContain('\n\nRead the translation through once against its source (1–4 of 4)');
    expect(done.text).toContain('\n1 Hello everyone.\n  = 大家好。\n2 ');
    expect(done.text).toMatch(/next: Send the fixes, if there are any: translations_apply \{ .+ \}\nThen: Every sentence is translated\. Put it on screen: captions_create \{ video:/);
    const { record, body } = await translation();
    expect(record).toMatchObject({ language: 'zh-Hans', sourceDocumentId: speechId });
    expect(body.brief).toEqual({ summary: '讲怎么让模型自查。', terms: [{ source: 'eval', target: '评测' }] });
    expect(body.units.map((u: Loose) => u.naturalText)).toEqual(['大家好。', `${parts.join('')}。`, '评测每晚都会跑。', '谢谢。']);
    expect(body.units[1].alignment).toMatchObject({ correspondence: 'block' });
    // 放得进同一条的相邻两片会被验收并成一块。
    expect(body.units[1].alignment.blocks.length).toBeGreaterThan(1);
    expect(body.units.some((u: Loose) => 'alignDraft' in u)).toBe(false);
    await until(() => runtime.models.jobs.list().find((j) => j.jobId === job.jobId)?.state === 'completed');

    // 画面上有了这份译文的字幕层之后，下一步是导出。
    await tool(session, 'captions_create', { video: videoPath, documentId: record.id, bilingual: true });
    expect((await call('translations_plan', {})).text).toMatch(/^All 4 sentences are already translated into zh-Hans\.\n\nnext: .*on screen/);
  });

  it('不合格的句子连同原因进下一包，合格的先写进去；接着答只补没写成的', async () => {
    const plan = await run('translations_plan', { terms: ['eval = 评测', 'PR = PR; diff = diff'] });
    expect(plan).toMatchObject({ documentId: speechId, translationId: null, total: 4, pending: 4 });
    expect(plan.text).toContain('#term eval = 评测');
    expect(plan.next).toBe(
      `Write the answer to a file, then run: baocut translations apply '${videoPath}' --to zh-Hans --terms 'eval = 评测' --terms 'PR = PR; diff = diff' --source-revision ${plan.sourceRevision} --answers @answers.txt`,
    );
    const first = await run('translations_apply', {
      terms: ['eval = 评测', 'PR = PR; diff = diff'],
      sourceRevision: plan.sourceRevision,
      answers: '1 大家好。\n2 一｜二｜三｜四｜五｜六｜七｜八\n3 评估每晚都会跑。\n9 多出来的',
    });
    expect(first).toMatchObject({ written: 2, total: 4, pending: 2, rejected: [{ number: 2, problem: expect.stringMatching(/^the source has \d parts but the translation has 8$/) }] });
    expect(first.text).toContain('No sentence has the number 9');
    expect(first.text).toContain('3 The eval runs every night.\n  → 评估每晚都会跑。\n  term "eval" should read "评测"');
    expect(first.text).toMatch(/Not written, answer it again:\n\(the source has .+\)\n2 \[\d+\] So what we ended up doing/);
    expect(first.text).toMatch(/Translate into zh-Hans: 1 sentence \(4–4 of 4\)\.\n\n4 Thank you\./);
    // 术语已经记在译文里，后面的命令不再带。
    expect(first.next).not.toContain('--terms');

    const second = await run('translations_apply', {
      sourceRevision: first.sourceRevision,
      answers: '2 先让模型检查一遍，再给人看。\n3 评测每晚都会跑。\n4 谢谢。',
    });
    expect(second).toMatchObject({ written: 3, pending: 0, translationId: first.translationId });
    expect(second.text).not.toContain('Look at these');
    const { body } = await translation();
    expect(body.brief.terms).toEqual([
      { source: 'eval', target: '评测' },
      { source: 'PR', target: 'PR' },
      { source: 'diff', target: 'diff' },
    ]);
    expect(body.units.map((u: Loose) => u.naturalText)).toEqual(['大家好。', '先让模型检查一遍，再给人看。', '评测每晚都会跑。', '谢谢。']);
    // 句子按转写的句序排，后补的也在原位。
    expect(Object.values(video().documents).filter((d) => d.kind === 'translation')).toHaveLength(1);
  });

  it('出包之后改了转写：原文变了的那句不写、进下一包；别的照常写', async () => {
    const plan = await run('translations_plan', {});
    await edit([{ type: 'patchDocument', documentId: speechId, changes: [{ path: ['words', { id: 'w1' }, 'text'], value: 'Welcome' }] }]);
    const applied = await run('translations_apply', { sourceRevision: plan.sourceRevision, answers: '1 大家好。\n4 谢谢。' });
    expect(applied).toMatchObject({ written: 1, pending: 3 });
    expect(applied.sourceRevision).not.toBe(plan.sourceRevision);
    expect(applied.text).toContain('The transcript changed since the pack was made: 1 no longer match');
    expect(applied.text).toContain('\n1 Welcome everyone.');
  });

  it('一句都没写成时不动视频；整份重译从上一包之后接着来', async () => {
    const before = video().revision;
    const none = await run('translations_apply', { answers: '#summary 概要。\n2 一｜二｜三｜四｜五｜六｜七｜八' });
    expect(none).toMatchObject({ written: 0, translationId: null });
    expect(none.text).toMatch(/^Nothing was written: none of the 1 lines passed\. The # lines were not kept either/);
    expect(video().revision).toBe(before);
    expect((await run('translations_apply', { answers: '好的，翻译如下：' })).error).toMatchObject({ code: 'INVALID_ARGUMENTS' });

    await run('translations_apply', { answers: '1 大家好。\n2 先让模型检查一遍。\n3 评测每晚都会跑。\n4 谢谢。' });
    expect(await run('translations_plan', {})).toMatchObject({ pending: 0 });
    const redo = await run('translations_plan', { redoFrom: 1 });
    expect(redo).toMatchObject({ pending: 4 });
    expect(redo.next).toContain('--redo-from 1');
    // 漏答的一句列回去，答了的不再出现。
    const part = await run('translations_apply', { redoFrom: 1, answers: '1 各位好。\n3 评测天天晚上跑。' });
    expect(part).toMatchObject({ written: 2, rejected: [{ number: 2, problem: 'no answer for this sentence' }] });
    expect(part.text).toContain('\n4 Thank you.');
    expect(part.next).toContain('--redo-from 4');
    expect((await translation()).body.units.map((u: Loose) => u.naturalText)).toEqual(['各位好。', '先让模型检查一遍。', '评测天天晚上跑。', '谢谢。']);
  });

  it('模型没有分片、两边都在停顿处断开时，按那一处对齐；对不上的照整句写', async () => {
    const words = ['Someone', 'asked', 'for', 'it,', 'and', 'we', 'made', 'the', 'cut.'].map((text, i) => ({ id: `n${i + 1}`, text, start: i * 400, end: i * 400 + 400 }));
    await edit([{ type: 'putDocument', documentId: speechId, kind: 'speech', language: 'en', body: { schema: 'baocut.speech/1', clock: 'source-asset', timescale: 1000, speakers: [], words, sentences: null, chapters: [] } }]);
    const done = await run('translations_apply', { answers: '1 有人提了要求，我们就剪了。' });
    expect(done.text).toMatch(/^Wrote 1 sentence \(1 aligned part by part\)/);
    expect(done.text).not.toContain('Look at these');
    const unit = (await translation()).body.units[0];
    expect(unit.naturalText).toBe('有人提了要求，我们就剪了。');
    expect(unit.alignment.blocks.map((b: Loose) => [b.sourceWordRange.firstWordId, b.sourceWordRange.lastWordId])).toEqual([
      ['n1', 'n4'],
      ['n5', 'n9'],
    ]);
  });

  it('改一句时只交了半句：不写，原来的译文留着；带上 ! 才换；换掉的列出来', async () => {
    const full = '我们最后的做法，是先让模型把整件事检查一遍，再交给人看。';
    const marks = (await run('translations_plan', {})).text.split('\n').find((line: string) => line.startsWith('2 ['))!.split('¦').length as number;
    await run('translations_apply', { answers: `1 大家好。\n2 ${[full, ...Array.from({ length: marks - 1 }, () => '＿')].join('｜')}\n3 评测每晚都会跑。\n4 谢谢。` });
    const half = await run('translations_apply', { answers: '2 再交给人看。' });
    expect(half).toMatchObject({ written: 0, rejected: [{ number: 2, problem: expect.stringContaining(full) }] });
    expect(half.text).toContain('write the number as 2!');
    expect((await translation()).body.units[1].naturalText).toBe(full);
    const sure = await run('translations_apply', { answers: '2! 再交给人看。\n3 评测每晚都跑。' });
    expect(sure).toMatchObject({ written: 2, pending: 0 });
    expect(sure.text).toContain(`Replaced:\n2 ${full} → 再交给人看。\n3 评测每晚都会跑。 → 评测每晚都跑。`);
  });

  it('改一句时画面上的字幕跟着换；撤销一次回到改之前', async () => {
    await run('translations_apply', { answers: '1 大家好。\n2 先让模型检查一遍。\n3 评测每晚都会跑。\n4 谢谢。' });
    const { record } = await translation();
    const created = await cli.request('catalog.call', { name: 'captions_create', args: { video: videoPath, documentId: record.id }, cwd: project.path });
    expect(created.ok).toBe(true);
    const fixed = await run('translations_apply', { answers: '4 多谢各位。' });
    expect(fixed).toMatchObject({ written: 1, pending: 0, syncedCaptions: 1 });
    expect(fixed.text).toContain('The captions already on screen were updated to match.');
    const undone = await cli.request('catalog.call', { name: 'edits_undo', args: { video: videoPath, transactionId: fixed.transactionId }, cwd: project.path });
    expect(undone.ok).toBe(true);
    expect((await translation()).body.units[3].naturalText).toBe('谢谢。');
  });

  it('译完时通读这一趟写的全部句子，只列一次；改一句之后直接往下做；人审过的不列', async () => {
    const first = await run('translations_apply', { answers: '1 大家好。\n2 先让模型检查一遍。' });
    expect(first.text).not.toContain('Read the translation through');
    const last = await run('translations_apply', { answers: '3 评测每晚都会跑。\n4 多谢你。' });
    expect(last.text).toContain('(1–4 of 4)');
    expect(last.text).toContain('\n1 Hello everyone.\n  = 大家好。\n');
    expect(last.text).toContain('\n4 Thank you.\n  = 多谢你。');
    expect(last.next).toMatch(/^Send the fixes, if there are any: baocut translations apply .+ --to zh-Hans --source-revision \d+ --answers @answers\.txt\nThen: Every sentence is translated\./);

    const fixed = await run('translations_apply', { answers: '4 谢谢大家。' });
    expect(fixed.text).toContain('Replaced:\n4 多谢你。 → 谢谢大家。');
    expect(fixed.text).not.toContain('Read the translation through');
    expect(fixed.next).toMatch(/^Every sentence is translated\./);

    const { record, body } = await translation();
    await edit([{ type: 'patchDocument', documentId: record.id, changes: [{ path: ['units', { id: body.units[3].id }, 'status'], value: 'reviewed' }] }]);
    const rest = await run('translations_plan', { reviewFrom: 2 });
    expect(rest.text).toContain('(2–3 of 4)');
    expect(rest.text).not.toContain('谢谢大家');
    expect((await run('translations_plan', { reviewFrom: 1, redoFrom: 1 })).error).toMatchObject({ code: 'INVALID_ARGUMENTS' });

    // 整份重译到底也通读。
    const again = await run('translations_apply', { redoFrom: 1, answers: '1 各位好。\n2 先让模型自查一遍。\n3 评测每晚都跑。\n4 谢谢。' });
    expect(again.text).toContain('\n1 Hello everyone.\n  = 各位好。');
  });

  it('规划模式下两个都拒绝；没有转写、术语写错时说明', async () => {
    const planning = await client.request('conversations.create', { projectId: project.id });
    const session = await send('plan', planning.conversation.id);
    for (const [name, args] of [['translations_plan', {}], ['translations_apply', { answers: '1 大家好。' }]] as const) {
      expect((await tool(session, name, { video: videoPath, to: 'zh-Hans', ...args })).body.error.code).toBe('PLAN_ONLY');
    }
    expect((await run('translations_plan', { terms: ['nonsense'] })).error).toMatchObject({ code: 'INVALID_ARGUMENTS' });
    const empty = await client.request('videos.create', { projectId: project.id, name: `空 ${clips}` });
    expect((await run('translations_plan', { video: empty.ref.relPath })).error).toMatchObject({ code: 'NO_TRANSCRIPT' });
  });
});
