import crypto from 'node:crypto';
import type { Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { digestFile, sanitizeFileName } from '@baocut/jobs';
import { RpcError, type CitationsFile, type Id, type JobSubmitter } from '@baocut/protocol';
import { RcAgentTools } from '@baocut/protocol/messages/runtime-core';
import { checkCitations, extractCites } from '../ai-tools/ai-tool-citations.ts';
import { citationKeyOf, type CitationRegistry } from '../ai-tools/citation-registry.ts';
import { inside, refuseVideoDirectory } from './artifact-save.ts';
import { formatBytes } from './model-install-tools.ts';
import { ToolError, type ToolInfo, type ToolSet } from './tool-catalog.ts';
import { approvalField, confirmSummary, type ToolPrincipal, type ToolScope } from './tool-scope.ts';

/**
 * `downloads_save`（架构设计 §3.5、§7.9）：把会话工作目录里的一个文件复制到下载目录，交给用户。不属于项目的会话的工作目录
 * 用户看不到，智能体自己做出的结果（例如译好的字幕）经它放到下载目录，与从链接导入下载的文件放在一起。
 *
 * - 源：工作目录里的相对路径，按真实路径判断，不能经 `..`、绝对路径或符号链接指到外面；必须是普通文件，不能在视频目录
 *   （含 `video.db`）或 `.bcut` 里；不超过 `DOWNLOAD_SAVE_MAX_BYTES`。检查不过的直接拒绝，不生成审批。
 * - 目标：下载目录（与从链接导入同一个，见 `resolveDownloadsDirectory`），不存在时新建。只新建文件、不覆盖：重名时像从链接
 *   导入那样加序号（`名字-2.srt`）。文件名清理过（与下载的文件同一套规则），扩展名沿用源文件的。写完按真实路径确认在下载目录里。
 * - 风险 `command`（§3.12）：写的是工作目录以外的新文件，`autoAcceptEdits` 下照样询问；只进下载目录、不覆盖，与从链接导入
 *   下载文件同级。只给会话里的智能体（`surfaces` 只有 `agent`）：对外服务与 CLI 没有会话工作目录。
 * - 交出的文件登记为 Space 交付物（`register`，§5.7）：与从链接下载的文件同一条路，进 Space 的产物记录，按产物记录定位，
 *   回复里的链接按条目在文件标签里打开。登记失败不影响复制的结果。
 * - 带出处的写作（创作辅助集成设计 §3.4「智能体路径」）：Markdown 里有 `[s12, s15]` 这样的句子编号时，按这个会话发过的编号
 *   （`speech_sentences`、`speech_relevant`）校验，与直接调模型的写作同一个 `checkCitations`：交出的文件是去掉编号的正文，
 *   出处另存成 `baocut.citations/1` 旁文件，Space 条目带上它；没发过的编号丢弃，没有有效出处的正文段标为推断。
 *
 * `thread_deliver`（docs/design/bots §9.1）：bot 的任务会话交付文档（纪要、文稿、文案），去处是 bot 的作品项目目录。检查、起名、出处
 * 与登记同上；写的是 bot 自己的项目，不问用户。同一件任务再交同一个文件名时更新它上次写的那份，用户改过的（内容和上次交付的
 * 对不上）不动，另起一个名字。
 */

/**
 * 单个文件的上限：这个工具交出去的是智能体做出的文字结果（字幕、文稿、笔记）和少量生成的媒体，几百 KB 到几十 MB；
 * 复制在工具调用里同步完成，上限让一次调用的时间与下载目录的占用有界。更大的成片用 `export` 导出。
 */
export const DOWNLOAD_SAVE_MAX_BYTES = 200 * 1024 * 1024;

/** 文件名（含扩展名）的上限，按字符计：与从链接导入下载的文件名相同。 */
const NAME_MAX_CHARS = 120;
const EXTENSION = /^\.[A-Za-z0-9]{1,16}$/;

export interface DownloadToolsDeps {
  scope: ToolScope;
  /** 此刻的下载目录（设置 `downloads.directory`，否则主机的下载文件夹）。 */
  downloadsDirectory: () => string;
  /** 复制完成后把文件登记为 Space 交付物（`SpaceCatalog.recordHandover`）。没有时不登记（测试、工具目录）。 */
  register?: (handover: DownloadHandover) => Promise<void>;
  /** bot 的任务会话交付文档的去处（`BotService.deliveryOf`）；会话不是任务时 null。没有时 `thread_deliver` 不可用（测试、工具目录）。 */
  delivery?: (conversationId: Id) => DocumentDelivery | null;
  /** 带出处的 Markdown：会话发过的句子编号与出处旁文件的存放。没有时原样复制（测试、工具目录）。 */
  citations?: {
    registry: CitationRegistry;
    /** 把出处旁文件存进产物库，返回产物 ID。 */
    publish: (file: CitationsFile) => Promise<string>;
  };
}

/** 读进来检查出处的 Markdown 上限：再大的不是写作结果，原样复制。 */
const CITED_MARKDOWN_MAX_BYTES = 4 * 1024 * 1024;
const MARKDOWN = /\.(md|markdown)$/i;

/** 一件任务交付文档的去处与登记。 */
export interface DocumentDelivery {
  /** 作品项目的目录：没有项目时现在建；目录不在时抛 `PROJECT_DIR_MISSING`（任务随之停下）。 */
  directory(): Promise<string>;
  /** 这件任务上次交付到这个路径时的内容摘要（`deliveredVersion`）；没交付过 null。 */
  delivered(file: string): string | null;
  /** 记成任务的产物。`label` 不给时沿用已有的名字，再没有用文件名。 */
  record(output: { path: string; label: string | null; version: string }): Promise<void>;
}

/** 记在产物 `version` 里的内容摘要：智能体报告里的 `version` 最多 40 个字符，截短到放得下。 */
export function deliveredVersion(artifactId: string): string {
  return artifactId.slice(0, 40);
}

/** 一次 `downloads_save` 交出的文件：下载目录里的真实路径、字节数、内容摘要与提交者。 */
export interface DownloadHandover {
  path: string;
  bytes: number;
  /** `sha256:<hex>`：复制时按写出的内容算。 */
  artifactId: string;
  submitter: JobSubmitter;
  at: string;
  /** 带出处的 Markdown 的出处旁文件；没有时 null。 */
  citationsArtifactId: string | null;
}

// i18n-ignore-start: 给模型的工具说明、错误与下一步
const schemas = {
  downloads_save: z.strictObject({
    path: z.string().min(1).max(1000).describe('工作目录里要交给用户的文件（相对工作目录的路径）'),
    name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('可选。下载目录里的文件名；不给时用源文件名。扩展名沿用源文件的（没写时补上），重名时自动加序号，不覆盖'),
  }),
  thread_deliver: z.strictObject({
    path: z.string().min(1).max(1000).describe('The document to hand over, relative to your working folder.'),
    name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe("File name in the bot's project, in the user's language. Defaults to the source name; the extension stays that of the source."),
    label: z.string().trim().min(1).max(80).optional().describe('What the task lists it as. Defaults to the file name.'),
  }),
};

type Name = keyof typeof schemas;
type Args<N extends Name> = z.infer<(typeof schemas)[N]>;

const DEFINITIONS: Record<Name, ToolInfo> = {
  downloads_save: {
    title: '保存到下载目录',
    description: [
      '把工作目录里的一个文件复制到下载目录（设置 downloads.directory，默认系统的下载文件夹），交给用户。会话不属于项目时，工作目录用户看不到：你自己做出的结果（例如译好的 SRT 字幕、文稿）写在工作目录里，再用它放进下载目录。',
      `path 相对工作目录，不能用 .. 或符号链接指到外面，不能是视频目录或 .bcut 里的文件；只能是普通文件，不超过 ${formatBytes(DOWNLOAD_SAVE_MAX_BYTES)}。只新建文件、不覆盖：重名时自动加序号。`,
      '会按访问模式向用户确认。返回下载目录里的绝对路径 path 与字节数 bytes：把 path 告诉用户。',
      '写作结果（.md）里可以在段落末尾回引 speech_sentences / speech_relevant 给出的句子编号，例如 [s12, s15]：交出时按这个会话发过的编号校验，正文里的编号去掉，出处随 Space 条目保存；返回的 citations 写有几段有出处、几段是推断、丢了几个无效编号。',
    ].join('\n'),
    annotations: { destructiveHint: false },
    effect: 'mutation',
    examples: [{ title: '把译好的字幕交给用户', args: { path: 'out/demo.zh.srt', name: '发布会中文字幕' } }],
    // 只给会话里的智能体：对外服务与 CLI 没有会话工作目录。
    surfaces: ['agent'],
  },
  thread_deliver: {
    title: 'Deliver a document',
    description: [
      "Copy a finished document (minutes, a transcript, an article) from your working folder into the project of this bot, where the user looks for what it makes.",
      'The project is created the first time it is needed. The document is added to your task outputs for you.',
      'Delivering the same name again updates the copy you delivered before. If the user has edited that copy, it is left alone and yours gets a numbered name.',
      `Regular files only, up to ${formatBytes(DOWNLOAD_SAVE_MAX_BYTES)}. Working notes and temporary files stay in your working folder. Videos you create already go to the project; subtitle files and finished videos the user asked for go to the save location with export or downloads_save.`,
      'In Markdown, sentence numbers from speech_sentences / speech_relevant such as [s12, s15] at the end of a paragraph become its sources.',
    ].join('\n'),
    annotations: { destructiveHint: false },
    effect: 'mutation',
    examples: [{ title: 'Hand over the minutes', args: { path: 'minutes.md', name: 'Weekly sync 2026-03-04' } }],
    surfaces: ['agent'],
    roles: ['thread'],
  },
};
// i18n-ignore-end

export class DownloadTools implements ToolSet {
  readonly schemas = schemas;
  readonly definitions = DEFINITIONS;
  readonly #deps: DownloadToolsDeps;

  constructor(deps: DownloadToolsDeps) {
    this.#deps = deps;
  }

  dispatch(name: string, args: unknown, principal: ToolPrincipal): Promise<unknown> {
    // i18n-ignore: 给模型的工具说明、错误与下一步
    if (!(name in schemas)) return Promise.reject(new ToolError('UNKNOWN_TOOL', `没有这个工具：${name}`));
    return name === 'thread_deliver' ? this.#deliver(args as Args<'thread_deliver'>, principal) : this.#save(args as Args<'downloads_save'>, principal);
  }

  async #deliver(args: Args<'thread_deliver'>, principal: ToolPrincipal) {
    const { scope } = this.#deps;
    const access = scope.authorize(principal, true);
    const delivery = principal.kind === 'agent' ? this.#deps.delivery?.(principal.conversationId) : null;
    if (!delivery) throw new ToolError('UNKNOWN_TOOL', 'This tool only works in the thread of a bot task.');
    const source = { root: scope.saveRoot(access), path: args.path, ...(args.name !== undefined ? { name: args.name } : {}) };
    // 先查源文件：不合法的不为它建项目。
    await prepareDownloadSave({ ...source, downloadsDir: source.root });
    const directory = await delivery.directory().catch((error: unknown) => {
      if (error instanceof RpcError && (error.details as { code?: unknown } | undefined)?.code === 'PROJECT_DIR_MISSING') {
        throw new ToolError(
          'BOT_PROJECT_MISSING',
          `The folder of the bot's project is not there: ${error.message}`,
          { next: 'The task is paused until the user reconnects the disk or picks another location in the bot settings. End the turn.' },
        );
      }
      throw error;
    });
    const plan = await prepareDownloadSave({ ...source, downloadsDir: directory });
    const cited = await this.#cited(plan, principal);
    const saved = await plan
      .commit(cited?.content, async (file, artifactId) => delivery.delivered(file) === deliveredVersion(artifactId))
      .catch((error: unknown) => {
        if (error instanceof ToolError && error.code === 'DOWNLOADS_UNAVAILABLE') {
          throw new ToolError('BOT_PROJECT_NOT_WRITABLE', `Cannot write into the bot's project folder: ${directory}.`, error.extra);
        }
        throw error;
      });
    await delivery.record({ path: saved.path, label: args.label ?? null, version: deliveredVersion(saved.artifactId) });
    const citationsArtifactId = await this.#register(saved, cited?.file ?? null, access.submitter);
    return {
      path: saved.path,
      bytes: saved.bytes,
      updated: saved.replaced,
      ...(cited ? { citations: citationSummary(cited.file, citationsArtifactId !== null) } : {}),
      next: 'The document is in the project of this bot and listed in your task outputs. Tell the user its name; the file in your working folder is unchanged.',
    };
  }

  /** 存出处旁文件并登记成 Space 交付物。登记是附带的：文件已经交出去了，登记失败（Space 还没就绪、写记录失败）不让这次调用失败。 */
  async #register(saved: SavedDownload, citations: CitationsFile | null, submitter: JobSubmitter): Promise<string | null> {
    const citationsArtifactId = citations && this.#deps.citations ? await this.#deps.citations.publish(citations).catch(() => null) : null;
    const { path: file, bytes, artifactId } = saved;
    await this.#deps.register?.({ path: file, bytes, artifactId, submitter, at: new Date().toISOString(), citationsArtifactId }).catch(() => {});
    return citationsArtifactId;
  }

  /** 带句子编号的 Markdown：校验出处，返回去掉编号的正文与出处旁文件；不是写作结果或没有编号时 null（原样复制）。 */
  async #cited(plan: DownloadSavePlan, principal: ToolPrincipal): Promise<{ content: Buffer; file: CitationsFile } | null> {
    const citations = this.#deps.citations;
    if (!citations || !MARKDOWN.test(plan.name) || plan.bytes > CITED_MARKDOWN_MAX_BYTES) return null;
    const text = (await plan.read()).toString('utf8');
    if (!text.split(/\n\s*\n/).some((block) => extractCites(block).refs.length > 0)) return null;
    const sentences = citations.registry.issued(citationKeyOf(principal as Parameters<typeof citationKeyOf>[0]));
    // 智能体怎样选的材料（按主题还是整篇）这里不知道：记 `none`，出处本身照样精确到句。
    const checked = checkCitations({ output: text, sentences, videoIds: [], effectiveMode: 'none' });
    const videoIds = [...new Set(checked.file.paragraphs.flatMap((p) => p.cites.map((c) => c.videoId)))];
    return { content: Buffer.from(checked.markdown.endsWith('\n') ? checked.markdown : `${checked.markdown}\n`, 'utf8'), file: { ...checked.file, videoIds } };
  }

  /** 先检查源与文件名（不合法的不生成审批），确认之后才建目录、写文件。 */
  async #save(args: Args<'downloads_save'>, principal: ToolPrincipal) {
    const { scope } = this.#deps;
    const access = scope.authorize(principal, true);
    const plan = await prepareDownloadSave({
      root: scope.saveRoot(access),
      path: args.path,
      ...(args.name !== undefined ? { name: args.name } : {}),
      downloadsDir: this.#deps.downloadsDirectory(),
    });
    const planned = path.join(plan.directory, plan.name);
    const approval = await scope.confirm(access, {
      tool: 'downloads_save',
      targets: [planned],
      ...confirmSummary(RcAgentTools.downloadSaveSummary({ source: plan.source, size: formatBytes(plan.bytes), target: planned })),
    });
    const cited = await this.#cited(plan, principal);
    const saved = await plan.commit(cited?.content);
    const citationsArtifactId = await this.#register(saved, cited?.file ?? null, access.submitter);
    return {
      path: saved.path,
      bytes: saved.bytes,
      ...(cited ? { citations: citationSummary(cited.file, citationsArtifactId !== null) } : {}),
      ...approvalField(approval),
      // i18n-ignore: 给模型的工具说明、错误与下一步
      next: '文件已复制到下载目录（path 是绝对路径）。把这个路径告诉用户；工作目录里的原文件不变。',
    };
  }
}

/** 交给模型的出处统计：几段有出处、几段是推断、丢了几个编号，出处有没有存下。 */
function citationSummary(file: CitationsFile, saved: boolean) {
  const body = file.paragraphs.filter((p) => p.role === 'body');
  return {
    cited: body.filter((p) => !p.inferred).length,
    inferred: body.filter((p) => p.inferred).length,
    dropped: file.droppedCites,
    saved,
  };
}

/** 检查过的复制计划：源（相对工作目录）、目标目录与文件名（重名时 `commit` 加序号）、源的大小。 */
export interface DownloadSavePlan {
  source: string;
  directory: string;
  name: string;
  bytes: number;
  /** 读源文件（检查出处用）。 */
  read(): Promise<Buffer>;
  /**
   * 写出：给了 `content` 时写它（去掉了编号的正文），否则复制源文件；两种都先核对源还是检查过的那个文件。
   * 重名的文件由 `mine` 按它的内容摘要认：是自己上次写的那份时换成新的，否则加序号；不给时一律加序号。
   */
  commit(content?: Uint8Array, mine?: OwnCopy): Promise<SavedDownload>;
}

/** 写好的文件：真实路径、字节数与内容摘要（`sha256:<hex>`）。 */
export interface SavedDownload {
  path: string;
  bytes: number;
  artifactId: string;
  /** 换掉了自己上次写的那份（`mine`），不是新文件。 */
  replaced: boolean;
}

/** 目标目录里已有的这个文件（真实路径、内容摘要）是不是自己写的、没被改过。 */
export type OwnCopy = (file: string, artifactId: string) => Promise<boolean>;

interface PrepareParams {
  /** 会话的工作目录。 */
  root: string;
  /** 相对工作目录的源路径。 */
  path: string;
  name?: string;
  downloadsDir: string;
  maxBytes?: number;
}

/** 先检查、后写：这一步只读，不建目录、不写文件；`commit` 时按打开的文件句柄再核对一次，检查之后被换掉的源拒绝。 */
export async function prepareDownloadSave(params: PrepareParams): Promise<DownloadSavePlan> {
  const max = params.maxBytes ?? DOWNLOAD_SAVE_MAX_BYTES;
  const rootReal = await fs.realpath(params.root);
  const given = params.path;
  if (path.isAbsolute(given) || path.win32.isAbsolute(given) || given.split(/[\\/]+/).includes('..')) throw outsideSource();
  const resolved = path.resolve(rootReal, given);
  if (resolved === rootReal || !inside(resolved, rootReal)) throw outsideSource();

  const stat = await fs.lstat(resolved).catch(() => null);
  // i18n-ignore-start: 给模型的工具说明、错误与下一步
  if (!stat) throw new ToolError('FILE_NOT_FOUND', `工作目录里没有这个文件：${given}`);
  if (stat.isSymbolicLink()) throw new ToolError('PATH_IS_SYMLINK', 'path 是一个符号链接：给它指向的、在工作目录里的文件');
  if (!stat.isFile()) throw new ToolError('NOT_A_FILE', 'path 要是一个普通文件（不是目录）');
  // i18n-ignore-end
  // 上级目录按真实路径判断：经过指向别处的符号链接目录的也算在外面。
  const dirReal = await fs.realpath(path.dirname(resolved));
  if (!inside(dirReal, rootReal)) throw outsideSource();
  const base = path.basename(resolved);
  await refuseVideoDirectory(rootReal, dirReal, [base]).catch((error: unknown) => {
    if (error instanceof ToolError && error.code === 'PATH_INSIDE_VIDEO') {
      // i18n-ignore: 给模型的工具说明、错误与下一步
      throw new ToolError('PATH_INSIDE_VIDEO', '不能复制视频目录（含 video.db 的目录）或 .bcut 里的文件：要交出视频的内容用 export');
    }
    throw error;
  });
  if (stat.size > max) throw tooLarge(stat.size, max);

  const file = path.join(dirReal, base);
  const name = downloadFileName(params.name ?? base, path.extname(base));
  const directory = path.resolve(params.downloadsDir);
  return {
    source: path.relative(rootReal, file),
    directory,
    name,
    bytes: stat.size,
    read: () => fs.readFile(file),
    commit: (content, mine) => copyInto(file, stat, directory, name, max, content, mine),
  };
}

/**
 * 下载目录里的文件名：扩展名沿用源文件的（不是 `.` 加 1–16 个字母数字的不算扩展名），名字没以它结尾时补上；其余部分按下载的
 * 文件名同一套规则清理（去掉路径分隔符、控制字符与开头的 `.`、`-`），连扩展名不超过 120 个字符。
 */
export function downloadFileName(given: string, sourceExtension: string): string {
  const ext = EXTENSION.test(sourceExtension) ? sourceExtension : '';
  const matched = ext !== '' && given.toLowerCase().endsWith(ext.toLowerCase()) && given.length > ext.length;
  const stem = sanitizeFileName(matched ? given.slice(0, -ext.length) : given);
  const limited = [...stem]
    .slice(0, NAME_MAX_CHARS - ext.length)
    .join('')
    .replace(/[.\s]+$/, '');
  return `${limited || 'download'}${matched ? given.slice(-ext.length) : ext}`;
}

async function copyInto(
  file: string,
  checked: Stats,
  directory: string,
  name: string,
  max: number,
  content?: Uint8Array,
  mine?: OwnCopy,
): Promise<SavedDownload> {
  // 不跟随符号链接打开源，再按句柄核对它还是检查过的那个文件。
  let source: fs.FileHandle;
  try {
    source = await fs.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // i18n-ignore-start: 给模型的工具说明、错误与下一步
    if (code === 'ELOOP') throw new ToolError('PATH_IS_SYMLINK', 'path 是一个符号链接：给它指向的、在工作目录里的文件');
    if (code === 'ENOENT') throw new ToolError('FILE_NOT_FOUND', '文件在检查之后不见了');
    // i18n-ignore-end
    throw error;
  }
  try {
    const now = await source.stat();
    if (!now.isFile() || now.ino !== checked.ino || now.dev !== checked.dev) {
      // i18n-ignore: 给模型的工具说明、错误与下一步
      throw new ToolError('SOURCE_CHANGED', '文件在检查之后被换掉了：确认它是你要交出的文件后重新调用');
    }
    if (now.size > max) throw tooLarge(now.size, max);

    try {
      await fs.mkdir(directory, { recursive: true });
    } catch (error) {
      throw unavailable(directory, error);
    }
    const dirReal = await fs.realpath(directory);
    const ext = path.extname(name);
    const stem = ext ? name.slice(0, -ext.length) : name;
    for (let n = 1; n < 10_000; n++) {
      const target = path.join(dirReal, `${stem}${n === 1 ? '' : `-${n}`}${ext}`);
      const own = mine ? await ownCopy(target, mine) : false;
      // 换掉自己上次写的那份：先写到旁边的临时文件，写完再改名换上，中途失败时旧的还在。
      const written = own ? path.join(dirReal, `.${crypto.randomUUID()}.partial`) : target;
      let out: fs.FileHandle;
      try {
        // 'wx'：已经存在（含符号链接）时失败，不覆盖、不跟随；权限按 0644 新建，不沿用源文件的可执行位。
        out = await fs.open(written, 'wx', 0o644);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw unavailable(directory, error);
      }
      let bytes = 0;
      const hash = crypto.createHash('sha256');
      try {
        if (content) {
          // 改写过的正文（去掉了出处编号）：不比源大，已在内存里。
          for (let done = 0; done < content.length;) done += (await out.write(content, done, content.length - done)).bytesWritten;
          bytes = content.length;
          hash.update(content);
        } else {
          // 按块从句柄读、往句柄写，不把整个文件读进内存；读到的超过上限（检查之后文件变大了）时放弃。
          const buffer = Buffer.allocUnsafe(1024 * 1024);
          for (;;) {
            const { bytesRead } = await source.read(buffer, 0, buffer.length, bytes);
            if (bytesRead === 0) break;
            bytes += bytesRead;
            if (bytes > max) throw tooLarge(bytes, max);
            hash.update(buffer.subarray(0, bytesRead));
            for (let done = 0; done < bytesRead;) done += (await out.write(buffer, done, bytesRead - done)).bytesWritten;
          }
        }
      } catch (error) {
        await out.close().catch(() => {});
        await fs.rm(written, { force: true });
        throw error;
      }
      await out.close();
      if (!inside(await fs.realpath(written), dirReal)) {
        await fs.rm(written, { force: true });
        throw unavailable(directory);
      }
      if (own) {
        // 写新内容的这段时间里用户改了它：不换，照重名处理。
        if (!(await ownCopy(target, mine!))) {
          await fs.rm(written, { force: true });
          continue;
        }
        await fs.rename(written, target);
      }
      return { path: target, bytes, artifactId: `sha256:${hash.digest('hex')}`, replaced: own };
    }
    // i18n-ignore: 给模型的工具说明、错误与下一步
    throw new ToolError('DOWNLOAD_NAME_EXHAUSTED', `下载目录里同名的文件太多：换一个 name`);
  } finally {
    await source.close().catch(() => {});
  }
}

/** 已有的目标是普通文件，而且内容还是自己上次写的。 */
async function ownCopy(target: string, mine: OwnCopy): Promise<boolean> {
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat?.isFile() || stat.size > DOWNLOAD_SAVE_MAX_BYTES) return false;
  const digest = await digestFile(target).catch(() => null);
  return digest !== null && mine(target, `sha256:${digest.digest}`);
}

function outsideSource(): ToolError {
  // i18n-ignore: 给模型的工具说明、错误与下一步
  return new ToolError('PATH_OUTSIDE_WORKSPACE', 'path 要是这个会话工作目录里的文件（相对路径，不含 ..，不经过指向别处的符号链接）');
}

function tooLarge(size: number, max: number): ToolError {
  // i18n-ignore: 给模型的工具说明、错误与下一步
  return new ToolError('FILE_TOO_LARGE', `文件有 ${formatBytes(size)}，超过了 ${formatBytes(max)} 的上限：成片用 export 导出`, {
    bytes: size,
    limit: max,
  });
}

function unavailable(directory: string, error?: unknown): ToolError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  // i18n-ignore-start: 给模型的工具说明、错误与下一步
  return new ToolError(
    'DOWNLOADS_UNAVAILABLE',
    `下载目录不能写入：${directory}。请用户检查设置里的下载目录（downloads.directory）是否存在、可写${code === 'ENOSPC' ? '，磁盘是否已满' : ''}`,
    code ? { reason: code } : {},
  );
  // i18n-ignore-end
}
