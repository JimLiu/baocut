/**
 * 智能体自译的实现路径复测（智能体自译对齐设计 §6、§7 第 5 步）：照会话里的智能体会看到的样子，让 `claude -p` 读
 * translate-subtitles skill、按 `documents_read`（带 translateTo）给的句子与提示（budget、pieces）先写简报、再分批翻译并给
 * 要切的句子写 `alignDraft`；每批交给 Runtime 写入时用的同一段代码（`fillTranslationAlignments`，经 editor-wasm 验收），
 * 回执的 issues 让它照着重写一次。不经 Runtime 的工具循环（分页读、patchDocument 追加）：句子与提示由同一套 WASM 算出、
 * 原样放进提示词，模型只回 JSON。只读语料，产出只写 `--out`。
 *
 * 用法：node scripts/translate-carrier-compare/agent-path.ts --corpus <dir> --out <dir> --videos id,id [--model sonnet] [--batch 60] [--skill <SKILL.md>]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { agentHints, speechSentences } from '../../packages/editor-wasm/src/node.ts';
import { fillTranslationAlignments } from '../../packages/runtime-core/src/agent-tools/translation-alignment.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { values } = parseArgs({
  options: {
    corpus: { type: 'string' },
    out: { type: 'string' },
    videos: { type: 'string' },
    model: { type: 'string', default: 'sonnet' },
    batch: { type: 'string', default: '60' },
    skill: { type: 'string' },
  },
});
if (!values.corpus || !values.out || !values.videos) throw new Error('usage: agent-path.ts --corpus <dir> --out <dir> --videos id,id');
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
const BATCH = Number(values.batch);
// --skill 换一份 skill 文本，比较写法的改动；默认用仓库里的。
const SKILL_DIR = path.join(REPO, 'skills/baocut/built-in-skills/translate-subtitles');
// 这条路让模型回 JSON 单元：写法在 skill 的参考页里，与正文一起给。
const SKILL = values.skill
  ? fs.readFileSync(values.skill, 'utf8')
  : ['SKILL.md', 'references/write-json.md'].map((file) => fs.readFileSync(path.join(SKILL_DIR, file), 'utf8')).join('\n\n');

const SYSTEM = `${SKILL}

---
This run has no tools. Each message gives you, verbatim, what the BaoCut tools would return (documents_read of the transcript with translateTo, or a write receipt), and tells you which JSON to answer with. Answer with that JSON only: no prose, no code fences. Follow the skill above for the brief, the translation rules and the alignDraft syntax.`;

type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; costUSD?: number | null };

function claude(user: string, log: fs.WriteStream, kind: string): Promise<unknown> {
  const args = ['-p', '--system-prompt', SYSTEM, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence'];
  args.push('--output-format', 'json', '--model', values.model!);
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: out, env: process.env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', () => {
      try {
        const value = JSON.parse(stdout);
        if (value.is_error) throw new Error(String(value.result ?? value.subtype));
        const text = String(value.result ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
        const usage: Usage = { ...value.usage, costUSD: value.total_cost_usd ?? null };
        log.write(`${JSON.stringify({ kind, user, text, usage })}\n`);
        resolve(JSON.parse(text));
      } catch (error) {
        reject(new Error(`claude -p failed (${kind}): ${(error as Error).message} ${stderr.slice(0, 300)}`));
      }
    });
    child.stdin.end(user);
  });
}

/** 一次调用答不成合法 JSON 时重问一次（与智能体读到工具报错后重写同理）。 */
async function ask(user: string, log: fs.WriteStream, kind: string): Promise<unknown> {
  try {
    return await claude(user, log, kind);
  } catch (error) {
    log.write(`${JSON.stringify({ kind, error: (error as Error).message })}\n`);
    return claude(user, log, `${kind}-again`);
  }
}

type Unit = { id: string; naturalText: string; alignDraft?: string };

async function run(videoId: string) {
  const doc = JSON.parse(fs.readFileSync(path.join(values.corpus!, `${videoId}.json`), 'utf8'));
  const source: string = doc.language;
  const target = source.startsWith('zh') ? 'en' : 'zh-Hans';
  const read = speechSentences(doc.speech);
  const hints = agentHints({ speech: doc.speech, sourceLanguage: source, targetLanguage: target, texts: read.sentences.map((s) => s.text) });
  const sentences = read.sentences.map((s) => {
    const hint = hints.get(s.id);
    return { id: s.id, fingerprint: s.fingerprint, wordIds: s.wordIds, text: s.text, ...(hint ? { budget: hint.budget, ...(hint.pieces ? { pieces: hint.pieces } : {}) } : {}) };
  });
  const dir = path.join(out, videoId);
  fs.mkdirSync(dir, { recursive: true });
  const log = fs.createWriteStream(path.join(dir, 'calls.jsonl'));
  const view = (list: typeof sentences) => list.map(({ id, text, budget, pieces }) => ({ id, text, budget, ...(pieces ? { pieces } : {}) }));

  const brief = await ask(
    `documents_read (view "sentences", translateTo "${target}") of a ${source} transcript, all pages joined:\n${JSON.stringify(view(sentences))}\n\nRead it through and answer with the brief JSON you would write: {"summary": ..., "terms": [{"source": ..., "target": ...}], "notes"?: ...}.`,
    log,
    'brief',
  );

  const documents = { speech: { id: 'speech', kind: 'speech', language: source } } as never;
  const readSpeech = async () => doc.speech;
  const accept = async (units: Unit[]) => {
    const op: Record<string, unknown> = {
      type: 'putDocument',
      kind: 'translation',
      language: target,
      sourceDocument: { documentId: 'speech' },
      body: {
        schema: 'baocut.translation/2',
        language: target,
        sourceBasis: { speechRef: { id: 'speech', revision: doc.revision ?? '1' }, sequenceId: 'seq', scopeLineage: [], editViewHash: read.editViewHash },
        brief,
        units: units.map((u) => {
          const s = sentences.find((x) => x.id === u.id)!;
          return { id: `t-${u.id}`, sourceSentenceId: u.id, sourceFingerprint: s.fingerprint, naturalText: u.naturalText, alignment: null, status: 'draft', ...(u.alignDraft ? { alignDraft: u.alignDraft } : {}) };
        }),
      },
    };
    const filled = await fillTranslationAlignments([op], documents, readSpeech);
    return { units: (op.body as { units: Array<{ sourceSentenceId: string; naturalText: string; alignment: { split?: { aligner?: string } } | null }> }).units, receipt: filled.alignment };
  };

  const result = new Map<string, { naturalText: string; aligner: string; drafted: boolean; firstIssue?: string; finalIssue?: string }>();
  for (let i = 0; i < sentences.length; i += BATCH) {
    const batch = sentences.slice(i, i + BATCH);
    const before = sentences.slice(Math.max(0, i - 3), i).map((s) => s.text);
    const answer = (await ask(
      `Brief: ${JSON.stringify(brief)}\nPrevious sentences (context only): ${JSON.stringify(before)}\nSentences ${i + 1}–${i + batch.length} of ${sentences.length} from documents_read (translateTo "${target}"):\n${JSON.stringify(view(batch))}\n\nTranslate every sentence. Answer with a JSON array, one object per sentence in order: {"id": sentence id, "naturalText": translation, "alignDraft": block draft (only for sentences with pieces)}.`,
      log,
      'translate',
    )) as Unit[];
    const units = answer.filter((u) => batch.some((s) => s.id === u.id) && typeof u.naturalText === 'string');
    const first = await accept(units);
    const issues = first.receipt?.issues ?? [];
    for (const u of first.units) {
      const draft = units.find((x) => x.id === u.sourceSentenceId)?.alignDraft;
      result.set(u.sourceSentenceId, { naturalText: u.naturalText, aligner: u.alignment?.split?.aligner ?? 'sentence', drafted: !!draft });
    }
    for (const issue of issues) result.get(issue.sourceSentenceId)!.firstIssue = issue.code;
    if (!issues.length) continue;
    // 回执的 issues：照着重写一次（skill 的 write-json.md §3），译文不动。
    // 补做轮两次都答不成 JSON 时，这批的问题句留成句级（真实会话里补做失败也是这样），不让整次运行失败。
    const retry = (await ask(
      `Write receipt alignment: ${JSON.stringify(first.receipt)}\nThe units with issues, with their sentence and current translation:\n${JSON.stringify(
        issues.map((issue) => {
          const s = sentences.find((x) => x.id === issue.sourceSentenceId)!;
          return { id: s.id, text: s.text, pieces: s.pieces, naturalText: result.get(s.id)!.naturalText, previousDraft: units.find((u) => u.id === s.id)?.alignDraft };
        }),
      )}\n\nRewrite each draft once. Answer with a JSON array of {"id": sentence id, "alignDraft": new draft for the current naturalText}.`,
      log,
      'retry',
    ).catch(() => [])) as Array<{ id: string; alignDraft: string }>;
    const again = retry
      .filter((r) => result.has(r.id) && typeof r.alignDraft === 'string')
      .map((r) => ({ id: r.id, naturalText: result.get(r.id)!.naturalText, alignDraft: r.alignDraft }));
    if (!again.length) continue;
    const second = await accept(again);
    for (const u of second.units) result.get(u.sourceSentenceId)!.aligner = u.alignment?.split?.aligner ?? 'sentence';
    for (const issue of second.receipt?.issues ?? []) result.get(issue.sourceSentenceId)!.finalIssue = issue.code;
  }
  log.end();

  const isBlock = (id: string) => result.get(id)?.aligner.startsWith('agent-lines') ?? false;
  // 有 pieces、带了草稿、没报问题却落成句级的：译文一行放得下、不用切（回执两边都不计），不算进要切的句子。
  const unsplit = (id: string) => {
    const r = result.get(id);
    return !!r && r.drafted && !isBlock(id) && !r.firstIssue && !r.finalIssue;
  };
  // 没译出来的句子（某批回答漏了句子）不计：量的是标块，不是批处理。
  const piecesHinted = sentences.filter((s) => s.pieces && result.has(s.id));
  const withPieces = piecesHinted.filter((s) => !unsplit(s.id));
  const usage = fs
    .readFileSync(path.join(dir, 'calls.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((c) => c.usage)
    .reduce(
      (a, c) => ({
        calls: a.calls + 1,
        output: a.output + (c.usage.output_tokens ?? 0),
        input: a.input + (c.usage.input_tokens ?? 0) + (c.usage.cache_read_input_tokens ?? 0) + (c.usage.cache_creation_input_tokens ?? 0),
        cost: a.cost + (c.usage.costUSD ?? 0),
      }),
      { calls: 0, output: 0, input: 0, cost: 0 },
    );
  const codes: Record<string, number> = {};
  for (const s of withPieces) {
    const r = result.get(s.id);
    if (r?.firstIssue) codes[r.firstIssue] = (codes[r.firstIssue] ?? 0) + 1;
  }
  const row = {
    videoId,
    source,
    target,
    words: doc.words,
    sentences: sentences.length,
    translated: result.size,
    piecesHinted: piecesHinted.length,
    fitsOneRow: piecesHinted.length - withPieces.length,
    withPieces: withPieces.length,
    drafted: withPieces.filter((s) => result.get(s.id)?.drafted).length,
    blockFirst: withPieces.filter((s) => isBlock(s.id) && !result.get(s.id)!.firstIssue).length,
    blockAfterRetry: withPieces.filter((s) => isBlock(s.id)).length,
    sentenceLevelAfterRetry: withPieces.filter((s) => !isBlock(s.id)).length,
    firstIssueCodes: codes,
    blockWithoutPieces: sentences.filter((s) => !s.pieces && isBlock(s.id)).length,
    usage,
  };
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ row, brief, units: Object.fromEntries(result) }, null, 2));
  console.log(JSON.stringify(row));
  return row;
}

const rows = await Promise.all(values.videos.split(',').map((v) => run(v.trim())));
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(rows, null, 2));
