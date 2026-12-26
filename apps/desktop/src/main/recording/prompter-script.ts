import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { BaoCutClient } from '@baocut/client';
import type { Id } from '@baocut/protocol';
import { RB } from './recording-bar-copy.ts';

/*
 * 提词窗的稿子从哪读（提词器设计 §3）：当前视频的文稿经 Runtime 排好（剪掉的部分不在里面，段落与导出的文稿相同），文本文件由主进程
 * 直接读。只读，不改来源。
 */

/** 再大就不是要念的稿子了：10 万字的上限按每字 4 字节算也不到这么多。 */
export const SCRIPT_FILE_MAX = 2 * 1024 * 1024;

export async function readScriptFile(file: string): Promise<{ name: string; bytes: Uint8Array }> {
  if ((await stat(file)).size > SCRIPT_FILE_MAX) throw new Error(RB.scriptTooBig(2));
  return { name: path.basename(file), bytes: new Uint8Array(await readFile(file)) };
}

/**
 * 一部视频的文稿。`exports.renderText` 要这条连接也打开着这部视频；有几份转写时（每段素材一份）按时间合成一份，不同语言的只取第一份那种。
 */
export async function transcriptText(client: Pick<BaoCutClient, 'request'>, videoId: Id): Promise<string> {
  const { target } = await client.request('videos.target', { videoId });
  await client.request('videos.open', target);
  try {
    const render = async (documentIds?: Id[]) => {
      const { outputs } = await client.request('exports.renderText', {
        videoId,
        settings: { kind: 'transcript', format: 'txt', speakers: false, ...(documentIds ? { documentIds } : {}) },
      });
      return outputs[0]?.content ?? '';
    };
    try {
      return await render();
    } catch (error) {
      const documents = candidates(error);
      if (!documents.length) throw error;
      return await render(documents);
    }
  } finally {
    await client.request('videos.close', { videoId }).catch(() => {});
  }
}

/** 有几份可选时 Runtime 列出候选：取其中的转写（没有就取全部），语言与第一份相同的。 */
function candidates(error: unknown): Id[] {
  const details = (error as { details?: { code?: unknown; candidates?: Array<{ documentId: Id; kind: string; language: string | null }> } } | null)?.details;
  if (details?.code !== 'EXPORT_SOURCE_AMBIGUOUS' || !Array.isArray(details.candidates)) return [];
  const speech = details.candidates.filter((c) => c.kind === 'speech');
  const list = speech.length ? speech : details.candidates;
  return list.filter((c) => c.language === list[0]!.language).map((c) => c.documentId);
}
