// i18n-ignore-file: ToolError 的消息与下一步给模型看；界面经 RPC 显示的是 rcVideo 目录里的文案，原话只放在 details 里
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  BAKE_PROVENANCE_ORIGIN,
  CODE_BUNDLE_CONTRACTS,
  type BakeRecord,
  type CodeBundleCheck,
  type CodeBundleContract,
  type CodeBundleErrorCode,
  type CodeBundleVerificationReport,
  type CodeEdit,
  type CompositionBakeJob,
  type CompositionBakeMode,
  type CompositionBakeParams,
  type CompositionBakeResult,
  type CompositionBakeTarget,
  type CompositionItem,
  type CompositionImportResult,
  type CompositionPlacement,
  type CompositionInlineFile,
  type EditResult,
  type Id,
  type JobRecord,
  type JobSubmitter,
  type Rate,
  type Sequence,
  type VersionRef,
  type VideoChange,
  type VideoOpenResult,
  type VideoSnapshot,
  type Actor,
  RpcError,
  prerenderStaleness,
} from '@baocut/protocol';
import { RcAgentTools, RcCommon, RcVideo } from '@baocut/protocol/messages/runtime-core';
import { canonicalJson, sha256Hex, type JobManager, type TaskRun, type TaskSubmission } from '@baocut/jobs';
import {
  CodeBundleError,
  CompositionHost,
  bakeComposition,
  frameTicketAt,
  inspectBundle,
  readRootAttributes,
  verifyBundle,
  type BakeResult,
  type CompositionHostOptions,
  type InspectedBundle,
  type SynthesizeOverrides,
} from '@baocut/code-runtime';
import type { Logger } from '@baocut/harness';
import { taskFailure } from '../localized.ts';
import type { VideoService } from '../videos/video-service.ts';
import { inside } from '../agent-tools/artifact-save.ts';
import { ToolError, errorBody } from '../agent-tools/tool-catalog.ts';
import { digestReceipt, resolveUserPath } from '../agent-tools/video-digest.ts';
import { frameTimes } from '../agent-tools/video-frames.ts';
import { writeContactSheet, type ContactSheet } from './contact-sheet.ts';

/**
 * 代码画面服务（架构设计 §8，代码包规范 §2、§6、§7）：浏览器合成（代码包）的导入与预览。界面经 RPC（`compositions.*`）、
 * 智能体与对外服务经工具（`compositions_import` / `compositions_preview`）走的都是这里，区别只在调用方传进来的上下文：
 * 怎么打开视频、相对路径按哪里解析、确认与提交（谁是操作者、变更卡放在哪里）、帧写到哪里。
 *
 * 浏览器合成在 Electron 离屏宿主里执行（`@baocut/code-runtime`）。宿主按需拉起、各次调用共用、串行使用，Runtime 停止时关掉。
 * 写入视频走与界面相同的 `VideoService.apply`：第一笔导入代码包与预渲染两个素材，第二笔放一个合成实例（合成的 `source.assetRef`
 * 与 `prerender` 只收已有素材的版本，不能引用同一笔里 `importAsset` 的 ref，所以分两笔）。
 *
 * `background: true`（代码包规范 §7.5）时两笔只登记代码包与放实例（长度按清单换算到序列帧率，没有替身），烘焙交给 `bake` 任务：
 * 任务不持有视频的写锁，烘完再以两笔写入替身（导入替身素材；`replaceCodeBundle` 把实例的 `prerender` 指过去），实例在此期间被改过
 * 或删掉时任务以 `COMPOSITION_BAKE_SUPERSEDED` 结束，版本冲突重试三次。任务进行中视频由 Runtime 的租约保持打开。
 * `live: true`（代码包规范 §7.6）与它的两笔相同，只是不提交任务：实例没有替身，由实时层现画，导出前带 `replace` 再导入烘焙。
 *
 * 错误照工具的写法抛 `ToolError`（错误码、给模型的原话与 `next`）；RPC 的处理函数再换成 `RpcError`。
 */

/** 宿主的共享句柄：同一个 Runtime 里的各个入口（会话、终端、对外服务、界面）共用一个 Electron 进程，串行使用；死了就重启。 */
export class SharedCompositionHost {
  readonly #options: CompositionHostOptions;
  #host: CompositionHost | null = null;
  #chain: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(options: CompositionHostOptions = {}) {
    this.#options = options;
  }

  /** 排队用宿主：前一次用完才轮到下一次（烘焙与取帧不并发抢同一个宿主）。 */
  use<T>(fn: (host: CompositionHost) => Promise<T>): Promise<T> {
    const run = this.#chain.then(async () => fn(await this.#acquire()));
    this.#chain = run.catch(() => {});
    return run;
  }

  async #acquire(): Promise<CompositionHost> {
    if (this.#closed) throw new CodeBundleError('COMPOSITION_HOST_UNAVAILABLE', 'The runtime is stopping');
    if (this.#host?.alive) return this.#host;
    if (this.#host) await this.#host.close().catch(() => {});
    this.#host = null;
    this.#host = await CompositionHost.start(this.#options);
    return this.#host;
  }

  /** Runtime 停止：关掉宿主（正在进行的取帧随之失败），之后的调用回答 `COMPOSITION_HOST_UNAVAILABLE`。 */
  async close(): Promise<void> {
    this.#closed = true;
    const host = this.#host;
    this.#host = null;
    if (host) await host.close();
  }
}

export interface CompositionServiceDeps {
  videos: VideoService;
  /** 烘焙用的 ffmpeg（绝对路径或命令名）。 */
  ffmpeg: () => string | Promise<string>;
  /** 指令烘焙用的 Render Worker（`export-worker`）；没有时 `auto` 回退像素。 */
  worker?: () => string | null;
  host: SharedCompositionHost;
  /** 后台烘焙（`background: true`）提交到的任务管理器；没有时 `background` 以 INVALID_ARGUMENTS 拒绝。 */
  jobs?: JobManager;
  log?: Logger;
}

/** 清单覆盖（包里没有 `bundle.manifest.json` 时用）。字段可以显式为 undefined：工具的参数经 zod 解析后就是这样。 */
export interface CompositionManifestInput {
  width?: number | undefined;
  height?: number | undefined;
  fps?: number | undefined;
  durationSeconds?: number | undefined;
  alpha?: boolean | undefined;
  bundleId?: string | undefined;
  revision?: string | undefined;
  entry?: string | undefined;
  contract?: CodeBundleContract | undefined;
}

interface BundleSourceInput {
  path?: string | undefined;
  files?: CompositionInlineFile[] | undefined;
  compositionId?: string | undefined;
  manifest?: CompositionManifestInput | undefined;
}

export interface CompositionImportRequest extends BundleSourceInput {
  name?: string | undefined;
  place?: { track?: string | undefined; at?: string | undefined } | undefined;
  /**
   * 原地替换时间线上已有的合成片段（代码包规范 §3.3）；与 `place`、`register` 互斥。`ripple` 让旧终点之后的内容跟着
   * 长度差移动（命令与协议规范 §4.2 `replaceCodeBundle`）；后台烘焙写回替身那一笔不挪。
   */
  replace?: { itemId: string; ripple?: boolean | undefined } | undefined;
  register?: boolean | undefined;
  /** 烘焙渲染器（代码包规范 §7），缺省 `auto`。 */
  bake?: CompositionBakeMode | undefined;
  /** 烘焙放到后台的 `bake` 任务里（代码包规范 §7.5）：先按清单长度放实例，结果带 `bakeJobId`；与 `register` 互斥。 */
  background?: boolean | undefined;
  /** 不烘焙（代码包规范 §7.6）：两笔与后台烘焙相同，但不提交任务，实例没有替身；与 `register`、`background`、`bake` 互斥。 */
  live?: boolean | undefined;
  revision?: string | undefined;
  commandId?: string | undefined;
}

export interface CompositionPreviewRequest extends BundleSourceInput {
  assetId?: string | undefined;
  at: string[];
  /** 另把这几帧拼成一张接触表（`contact-sheet.ts`）。 */
  sheet?: boolean | undefined;
}

/** 一笔修改：由调用方提交（操作者、幂等键、保护范围与变更卡都在调用方那边）。 */
export interface CompositionEdit {
  expectedRevision: string;
  label: string;
  operations: Record<string, unknown>[];
  /** 调用方给的幂等键（第二笔是 `<commandId>-place`）；没给时由调用方新生成。 */
  commandId: string | undefined;
}

/** 调用方的上下文：打开视频，以及 `path` 按哪里解析、能不能出这个目录。 */
export interface CompositionCaller {
  open(): Promise<VideoOpenResult>;
  /** `path` 相对的目录；`confine` 不为空时目录（按真实路径）必须在它里面。 */
  importBase(opened: VideoOpenResult): { cwd: string; confine: string | null };
}

export interface CompositionImportCaller extends CompositionCaller {
  /**
   * 有副作用之前的确认（会话里按访问模式问用户）；拒绝时抛出。界面发起的调用直接通过。`replace` 是要原地替换的片段
   * （`clip` 是它的名字，没有名字时是 ID）。
   */
  confirm(request: { name: string; place: boolean; replace: { itemId: Id; clip: string } | null }): Promise<void>;
  apply(opened: VideoOpenResult, edit: CompositionEdit): Promise<EditResult>;
  /** 后台烘焙任务记的提交者（`background: true` 才用）。 */
  submitter: JobSubmitter;
}

/** `compositions.bake` 的调用方：视频（要已经打开）与任务记的提交者。 */
export interface CompositionBakeCaller {
  open(): Promise<VideoOpenResult>;
  submitter: JobSubmitter;
}

export interface CompositionPreviewCaller extends CompositionCaller {
  /** 帧写到的目录（建好的真实路径）。 */
  framesDir(opened: VideoOpenResult): Promise<string>;
}

/** 预览的结果：帧写成了文件（`file` 是绝对路径），调用方决定怎么交出去（工具给路径，RPC 给媒体句柄）。 */
export interface CompositionPreview {
  videoId: Id;
  bundleId: string;
  compositionId: string;
  width: number;
  height: number;
  durationSeconds: number;
  alpha: boolean;
  frames: Array<{ at: string; file: string; sampledSeconds: number; clamped: boolean; sha256: string }>;
  /** 给了 `sheet` 时：接触表的文件与每格对应的时刻（行优先）。 */
  sheet?: ContactSheet;
}

/** 每个错误码的下一步：智能体据此改包再试（RPC 放进 `details.next`）。 */
export const BUNDLE_NEXT: Record<CodeBundleErrorCode, string> = {
  BUNDLE_MANIFEST_INVALID:
    '清单不对，或包里没有清单而尺寸、帧率、时长读不出来：在根元素上写 data-width、data-height、data-fps、data-duration（或用 manifest 覆盖）；有 bundle.manifest.json 时按 details 改正，也可以删掉它让导入时重新生成',
  BUNDLE_FILE_NOT_ALLOWED:
    '包里只能有网页、脚本、样式、图片、字体与音视频等白名单内的文件，不能有点文件与 node_modules：删掉 details 里列出的文件再试',
  BUNDLE_SYMLINK: '包里不能有符号链接：换成真实的文件再试',
  BUNDLE_TOO_LARGE: '包太大（最多 4096 个文件、单个 64 MiB、合计 256 MiB）：删掉用不到的资源或压缩后再试',
  BUNDLE_NETWORK_REFERENCE: '代码包必须离线：把依赖的库与字体放进包内、用相对路径引用，再导入；不要用 CDN、在线字体或网络请求',
  BUNDLE_HASH_MISMATCH:
    'bundle.manifest.json 的 contentHash 与文件对不上：重新打包，或删掉 bundle.manifest.json 与 files.manifest.json 让导入时重新生成',
  BUNDLE_ENTRY_MISSING: '找不到入口 HTML：在包里放 index.html，或用 manifest.entry 指定入口',
  BUNDLE_CONTRACT_UNSUPPORTED: `只支持 ${CODE_BUNDLE_CONTRACTS.join('、')} 两种浏览器合同：按其中一种改写页面`,
  COMPOSITION_ROOT_MISSING:
    '入口页面里没有带 data-composition-id 的根元素：加上它（值与 compositionId 一致），并写 data-width、data-height、data-fps、data-duration',
  COMPOSITION_TIMELINE_MISSING:
    'hyperframes/1 要在 window.__timelines[<compositionId>] 上注册暂停的、可以 seek(秒) 的时间线；baocut/1 要在 window.__baocutCompositions[<compositionId>] 上暴露 renderAt。改好再试',
  COMPOSITION_SEEK_MISMATCH:
    'seek 之后回读的时间对不上，或越过末尾的请求没有夹到时长：让 time() 返回 seek 到的时间，时长与 data-duration 一致',
  COMPOSITION_INTRINSIC_MISMATCH: '页面报告的尺寸、帧率或时长与清单不一致：让根元素的 data-* 与清单（或 manifest 覆盖）一致',
  COMPOSITION_NONDETERMINISTIC:
    '同一时刻两次取帧不一样：画面只能由 seek 到的时间决定，不要用 Date.now()、performance.now()、Math.random()（要随机就用固定种子）、CSS 动画或 requestAnimationFrame 自己推进',
  COMPOSITION_NETWORK_BLOCKED: '页面运行时发起了网络请求并被拦截：把用到的资源放进包内，用相对路径引用',
  COMPOSITION_SCRIPT_ERROR: '页面脚本出错：按 message 改正脚本再试',
  COMPOSITION_RENDER_TIMEOUT: '页面没有及时就绪或取帧超时：减少每帧的计算量，确认时间线注册了、页面没有卡住',
  COMPOSITION_HOST_UNAVAILABLE: '需要 Electron 才能渲染代码画面；安装桌面端或设置 BAOCUT_ELECTRON',
};

const ALPHA_NEXT = '画面全不透明：传 manifest.alpha=false（或根元素写 data-alpha="false"），或让背景透明';

/** `importAsset` 的 ref：从回执的 `refs` 取新素材的 ID。 */
const BUNDLE_REF = 'bundle';
const PRERENDER_REF = 'prerender';
const TRACK_REF = 'track';

/** 后台烘焙串行排队（指令烘焙已多线程光栅，并行只争 CPU）。 */
const BAKE_QUEUE = { key: 'composition-bake', concurrency: 1 };
/** 后台烘焙写入替身的行为者（与 `system:jobs` 区分，变更卡与历史里看得出是烘焙写的）。 */
const BAKE_ACTOR: Actor = { kind: 'system', id: 'system:compositions' };
/** 写入替身的两笔遇到版本冲突时重试的次数。 */
const BAKE_WRITE_ATTEMPTS = 3;

export class CompositionService {
  readonly #deps: CompositionServiceDeps;

  constructor(deps: CompositionServiceDeps) {
    this.#deps = deps;
  }

  /** 导入：验证、烘焙、两笔修改（素材，再放置）。返回的对象就是工具结果（工具另加确认的说明）。 */
  async import(args: CompositionImportRequest, caller: CompositionImportCaller): Promise<CompositionImportResult> {
    const { videos } = this.#deps;
    if ((args.path === undefined) === (args.files === undefined)) {
      throw new ToolError('INVALID_ARGUMENTS', 'path 与 files 给且只给一个：path 是代码包的目录，files 是内联的包文件');
    }
    if (args.replace && (args.place !== undefined || args.register)) {
      throw new ToolError(
        'INVALID_ARGUMENTS',
        'replace 与 place、register 不能同时给：replace 原地替换已有的合成片段，轨道与起点沿用它原来的',
      );
    }
    const background = args.background ?? false;
    if (background && args.register) throw new ToolError('INVALID_ARGUMENTS', 'background 与 register 不能同时给：register 不烘焙');
    const live = args.live ?? false;
    if (live && (args.register || background || args.bake !== undefined)) {
      throw new ToolError(
        'INVALID_ARGUMENTS',
        'live 与 register、background、bake 不能同时给：live 放实例但不烘焙；只登记用 register，要烘焙就去掉 live',
      );
    }
    if (background && !this.#deps.jobs) {
      throw new ToolError('INVALID_ARGUMENTS', '这个 Runtime 没有任务管理器，background 不可用：去掉 background 在前台烘焙');
    }
    const opened = await caller.open();
    const videoId = opened.ref.videoId;
    // 要替换的片段先查：不存在或不是合成片段时不必验证与烘焙。
    const target = args.replace ? replaceTarget(current(videos, opened), args.replace.itemId) : null;
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-composition-'));
    let bakeDir: string | null = null;
    try {
      const dir = await sourceDirectory(args, caller.importBase(opened), work);
      const bundle = await inspect(dir, args, work);
      const name = (args.name ?? bundle.manifest.bundleId).trim();
      const register = args.register ?? false;
      await caller.confirm({ name, place: !register, replace: target && { itemId: target.itemId, clip: target.clip } });

      const report = await this.#withHost((host) => verifyBundle(host, bundle));
      if (report.status === 'failed') throw verificationError(report);
      const capabilities = report.capabilities!;

      const before = current(videos, opened);
      // 烘焙帧率与秒→帧的换算都按片段所在的序列（代码包规范 §3.3、§7）：替换取原片段所在的序列，放置放在根序列上。
      const sequence = before.sequences[target?.sequenceId ?? before.rootSequenceId]!;
      const fps = sequence.fps;
      let bake: BakeResult | null = null;
      if (!register && !background && !live) {
        // 预渲染与录制都大（ProRes、绘制指令）：放在视频所在卷的 blobs/.staging 下，导入时同卷复制；建不了时退回临时目录。
        const dir = await bakeDirectory(opened.ref.path, work);
        bakeDir = dir;
        const outputFile = path.join(dir, `${safeName(bundle.manifest.bundleId)}-${safeName(bundle.manifest.revision)}.mov`);
        const ffmpeg = await this.#deps.ffmpeg();
        const log = this.#deps.log;
        bake = await this.#withHost((host) =>
          bakeComposition(host, bundle, {
            fps,
            outputFile,
            ffmpeg,
            alpha: bundle.manifest.output.alpha,
            mode: args.bake ?? 'auto',
            worker: this.#deps.worker?.() ?? null,
            workDir: dir,
            ...(log ? { log: (line: string) => log.info(line, { bundleId: bundle.manifest.bundleId }) } : {}),
          }),
        ).catch((error: unknown) => {
          if (error instanceof CodeBundleError || error instanceof ToolError) throw error;
          const reason = error instanceof Error ? error.message : String(error);
          throw new ToolError('COMPOSITION_BAKE_FAILED', `烘焙预渲染失败：${reason}`, { next: bakeFailureNext(reason) });
        });
      }

      // 第一笔：代码包与预渲染两个素材。
      const identity = { id: bundle.manifest.bundleId, revision: bundle.manifest.revision };
      const operations: Record<string, unknown>[] = [
        {
          type: 'importAsset',
          path: bundle.root,
          name,
          storage: 'managed',
          bundle: bundle.manifest,
          provenance: { origin: 'agent-import', source: { verification: report } },
          ref: BUNDLE_REF,
        },
      ];
      if (bake) {
        // 预渲染与代码包的素材 ID 要等回执才知道：烘焙记录里先写代码包清单的身份（代码包规范 §2.3 的缓存身份），
        // 真正的素材引用在合成片段的 `source.assetRef` 与 `prerender` 上，也在结果里返回。
        const record: BakeRecord = {
          bakedAssetRef: identity,
          sourceBundleRef: identity,
          parameterValuesHash: bake.parameterValuesHash,
          timeMapHash: bake.timeMapHash,
          outputProfileHash: bake.outputProfileHash,
          bakedAt: new Date().toISOString(),
          status: 'current',
          encoding: bake.encoding,
        };
        operations.push({
          type: 'importAsset',
          path: bake.file,
          name: path.basename(bake.file),
          storage: 'managed',
          provenance: { origin: BAKE_PROVENANCE_ORIGIN, source: record },
          ref: PRERENDER_REF,
        });
      }
      // 调用方没给 revision 时，别人同时写入（例如上一段的后台烘焙正在写替身）造成的版本冲突按最新版本重试。
      const latest = () => current(videos, opened).revision;
      const imported = await applyRetryingConflicts(
        (expectedRevision) =>
          caller.apply(opened, {
            expectedRevision,
            label: RcAgentTools.importAssetLabel({ name, place: false }).text,
            operations,
            commandId: args.commandId,
          }),
        args.revision ?? before.revision,
        args.revision === undefined ? latest : null,
      );
      const refs = imported.receipt.refs ?? {};
      const afterImport = current(videos, opened);
      const bundleAssetId = refs[BUNDLE_REF]!;
      const bundleRevision = afterImport.assets[bundleAssetId]!.currentRevision;
      const prerenderAssetId = bake ? refs[PRERENDER_REF]! : null;
      const prerenderRevision = prerenderAssetId ? afterImport.assets[prerenderAssetId]!.currentRevision : null;
      const assets = {
        bundle: { assetId: bundleAssetId, revision: bundleRevision },
        ...(prerenderAssetId ? { prerender: { assetId: prerenderAssetId, revision: prerenderRevision } } : {}),
      };

      // 第二笔：放一个合成片段，源是代码包素材，替身是预渲染（后台烘焙与 live 时没有替身，长度按清单换算到序列的帧率，与引擎
      // replaceCodeBundle 没有替身时的算法一致）；给了 replace 时原地换掉那个片段的代码包与替身。
      let itemId: Id | null = null;
      let trackId: Id | null = null;
      let replaced: CodeEdit | undefined;
      let after = imported.receipt.videoRevision;
      const prerenderRef: VersionRef | null =
        prerenderAssetId && prerenderRevision ? { id: prerenderAssetId, revision: prerenderRevision } : null;
      const placing = !register && (bake !== null || background || live);
      if (target && placing) {
        let swapped: EditResult;
        try {
          swapped = await applyRetryingConflicts(
            (expectedRevision) =>
              caller.apply(opened, {
                expectedRevision,
                label: RcAgentTools.replaceCompositionLabel({ name }).text,
                operations: [
                  {
                    type: 'replaceCodeBundle',
                    sequenceId: target.sequenceId,
                    itemId: target.itemId,
                    assetRef: { id: bundleAssetId, revision: bundleRevision },
                    prerender: prerenderRef,
                    ...(args.replace?.ripple ? { ripple: true } : {}),
                  },
                ],
                commandId: args.commandId !== undefined ? `${args.commandId}-place` : undefined,
              }),
            after,
            args.revision === undefined ? latest : null,
          );
        } catch (error) {
          // 引擎的 message 并进上面这句话里：留在 extra 里会盖掉它，模型就看不到第一笔已经提交。
          const { message: engineMessage, ...body } = errorBody(error);
          throw new ToolError(
            body.code,
            `代码包${bake ? '与预渲染' : ''}已经导入（第一笔已提交），替换片段 ${target.itemId} 失败：${engineMessage}`,
            {
              ...body,
              imported: assets,
              revision: after,
              next:
                body.code === 'TIMELINE_OVERLAP'
                  ? '新版本比原片段长，撞上了同一轨道上后面的片段：要后面的内容整体跟着后移，用 edits_apply 的 replaceCodeBundle 加 ripple: true 完成替换；只挪开那一个片段就先用 moveItem 往后挪（或 deleteItems 删掉）再 replaceCodeBundle。assetRef 与 prerender 取 imported 里的 bundle 与 prerender，写成 { id: assetId, revision }；不要重新导入'
                  : '素材已导入：按错误改正后用 edits_apply 的 replaceCodeBundle 完成替换（assetRef 与 prerender 取 imported 里的 bundle 与 prerender，写成 { id: assetId, revision }）；不要重新导入',
            },
          );
        }
        after = swapped.receipt.videoRevision;
        replaced = swapped.receipt.impact.codeEdits?.find((edit) => edit.itemId === target.itemId);
        itemId = target.itemId;
        trackId = target.trackId;
      } else if (placing) {
        const fromFrame = Math.round((Number(args.place?.at ?? '0') * fps.num) / fps.den);
        const span = { fromFrame, durationFrames: bake ? bake.frames : intrinsicFrames(bundle.manifest.intrinsic, fps) };
        const target = placementTrack(afterImport.sequences[sequence.id]!, args.place?.track, span);
        const item = {
          type: 'composition',
          ...('trackId' in target ? { trackId: target.trackId } : { trackRef: TRACK_REF }),
          name,
          span,
          place: {},
          source: { kind: 'bundle', assetRef: { id: bundleAssetId, revision: bundleRevision } },
          parameterValues: {},
          timeMap: { kind: 'linear', sourceIn: { ticks: '0', timescale: fps.num }, rate: { num: 1, den: 1 } },
          ...(prerenderRef ? { prerender: prerenderRef } : {}),
        };
        const placeOps: Record<string, unknown>[] = [
          ...('trackId' in target ? [] : [{ type: 'addTrack', sequenceId: sequence.id, kind: 'visual', ref: TRACK_REF }]),
          { type: 'insertItems', sequenceId: sequence.id, items: [item] },
        ];
        let placed: EditResult;
        try {
          placed = await applyRetryingConflicts(
            (expectedRevision) =>
              caller.apply(opened, {
                expectedRevision,
                // 第一期沿用导入素材的文案（「导入 … 并放到时间线上」），不另加文案键。
                label: RcAgentTools.importAssetLabel({ name, place: true }).text,
                operations: placeOps,
                commandId: args.commandId !== undefined ? `${args.commandId}-place` : undefined,
              }),
            after,
            args.revision === undefined ? latest : null,
          );
        } catch (error) {
          // 引擎的 message 并进上面这句话里：留在 extra 里会盖掉它，模型就看不到第一笔已经提交。
          const { message: engineMessage, ...body } = errorBody(error);
          throw new ToolError(body.code, `代码包${bake ? '与预渲染' : ''}已经导入（第一笔已提交），放到时间线上失败：${engineMessage}`, {
            ...body,
            imported: assets,
            revision: after,
            next: '素材已导入：换一个 place（另一条轨道或开始时间）再调用一次 compositions_import 即可；同一个代码包按内容复用已导入的素材；预渲染会重新烘焙，与上一份逐字节相同才复用，否则多出一份素材（上一份不再被引用）',
          });
        }
        after = placed.receipt.videoRevision;
        const placedRefs = placed.receipt.refs ?? {};
        const created = new Set(placed.receipt.createdIds);
        const finalVideo = current(videos, opened);
        const inserted = finalVideo.sequences[sequence.id]?.items.find((it) => created.has(it.id) && it.type === 'composition');
        itemId = inserted?.id ?? null;
        trackId = inserted?.trackId ?? ('trackId' in target ? target.trackId : (placedRefs[TRACK_REF] ?? null));
      }

      // 后台烘焙：实例放好之后提交任务；提交失败时素材与实例已经在视频里，告诉模型怎么补烘。
      let bakeJobId: Id | null = null;
      if (background && itemId) {
        const job: CompositionBakeJob = {
          sequenceId: target?.sequenceId ?? sequence.id,
          itemId,
          bundle: { id: bundleAssetId, revision: bundleRevision },
          bundleId: bundle.manifest.bundleId,
          manifestRevision: bundle.manifest.revision,
          fps,
          mode: args.bake ?? 'auto',
        };
        try {
          bakeJobId = await this.#submitBake(videoId, opened.ref.path, job, caller.submitter, args.commandId);
        } catch (error) {
          const { message: reason, ...body } = errorBody(error);
          throw new ToolError(body.code, `代码包已导入、片段 ${itemId} 已放好，但提交烘焙任务失败：${reason}`, {
            ...body,
            imported: assets,
            itemId,
            revision: after,
            next: '实例没有替身，导出前要烘焙：带 replace: { itemId } 重新导入同一个代码包（不带 background 在前台烘焙）',
          });
        }
      }

      const finalVideo = current(videos, opened);
      const prerenderRecord =
        prerenderAssetId && prerenderRevision ? finalVideo.assets[prerenderAssetId]?.revisions[prerenderRevision] : undefined;
      const { manifest } = bundle;
      const intrinsicFps = manifest.intrinsic.fps;
      return {
        status: 'committed',
        videoId,
        revision: { before: imported.receipt.previousRevision, after },
        bundle: {
          assetId: bundleAssetId,
          revision: bundleRevision,
          bundleId: manifest.bundleId,
          manifestRevision: manifest.revision,
          contentHash: manifest.contentHash,
          contract: capabilities.contract,
          compositionId: bundle.compositionId,
          width: manifest.intrinsic.width,
          height: manifest.intrinsic.height,
          fps: intrinsicFps,
          durationFrames: manifest.intrinsic.durationFrames,
          durationSeconds: round((manifest.intrinsic.durationFrames * intrinsicFps.den) / intrinsicFps.num),
          bytes: bundle.totalBytes,
          files: bundle.entries.length,
          synthesizedManifest: bundle.synthesized,
        },
        capabilities,
        verification: { status: report.status, checks: report.checks },
        prerender:
          bake && prerenderAssetId && prerenderRevision
            ? {
                assetId: prerenderAssetId,
                revision: prerenderRevision,
                frames: bake.frames,
                fps: bake.fps,
                encoding: bake.encoding,
                hasAlpha: prerenderRecord?.video?.hasAlpha ?? bake.encoding.alpha,
              }
            : null,
        itemId,
        trackId,
        bake: bake ? bake.bake : null,
        bakeJobId,
        item: itemId ? placementOf(finalVideo, itemId) : null,
        ...(replaced ? { replaced } : {}),
      };
    } catch (error) {
      throw toolError(error);
    } finally {
      if (bakeDir && bakeDir !== work) await fs.rm(bakeDir, { recursive: true, force: true }).catch(() => {});
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * 只读：代码包的长度（清单时长换算到 `fps`，与放置时的长度同一个算法）与内容指纹，不验证、不烘焙、不改视频。
   * 制作计划（`edits_assemble`）排段与判断包改没改用它。
   */
  async measure(
    bundlePath: string,
    base: { cwd: string; confine: string | null },
    fps: Rate,
  ): Promise<{ frames: number; contentHash: string; bundleId: string }> {
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-composition-'));
    try {
      const dir = await sourceDirectory({ path: bundlePath }, base, work);
      const { manifest } = await inspect(dir, {}, work);
      return { frames: intrinsicFrames(manifest.intrinsic, fps), contentHash: manifest.contentHash, bundleId: manifest.bundleId };
    } catch (error) {
      throw toolError(error);
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * 提交后台烘焙任务（代码包规范 §7.5）。暂存目录放在视频所在卷的 `blobs/.staging`（与替身素材同卷，导入时同卷复制），建不了时用
   * Runtime Home。任务进行中视频由租约保持打开，任务终结时放开。
   */
  async #submitBake(
    videoId: Id,
    videoDir: string,
    job: CompositionBakeJob,
    submitter: JobSubmitter,
    commandId: string | undefined,
  ): Promise<Id> {
    const spec = { task: 'bake' as const, videoId, itemId: job.itemId, bundle: job.bundle, fps: job.fps, mode: job.mode };
    return this.#submitBakeTask(
      videoId,
      videoDir,
      { spec, mode: job.mode, extra: { bake: job }, run: (task) => this.#runBake(task, videoId, job), itemIds: [job.itemId] },
      submitter,
      commandId,
    );
  }

  /** 提交一条 `bake` 任务（烘一段或按顺序烘几段）：暂存目录、视频租约与日志同 `#submitBake`。 */
  async #submitBakeTask(
    videoId: Id,
    videoDir: string,
    task: {
      spec: TaskSubmission['spec'];
      mode: CompositionBakeMode;
      extra: TaskSubmission['extra'];
      run: TaskSubmission['run'];
      itemIds: Id[];
    },
    submitter: JobSubmitter,
    commandId: string | undefined,
  ): Promise<Id> {
    const { videos } = this.#deps;
    const jobs = this.#deps.jobs!;
    const hash = `sha256:${sha256Hex(canonicalJson(task.spec))}`;
    const stagingParent = path.join(videoDir, 'blobs', '.staging');
    const staged = await fs.mkdir(stagingParent, { recursive: true }).then(
      () => true,
      () => false,
    );
    videos.retain(videoId);
    let jobId: Id;
    try {
      ({ jobId } = jobs.submitTask(
        {
          kind: 'bake',
          spec: task.spec,
          videoId,
          contentHash: hash,
          inputHash: hash,
          providerId: 'local',
          modelId: `bake:${task.mode}`,
          ...(task.extra ? { extra: task.extra } : {}),
          ...(commandId !== undefined ? { commandId: `${commandId}-bake` } : {}),
          queue: BAKE_QUEUE,
          ...(staged ? { stagingParent } : {}),
          run: task.run,
        },
        submitter,
      ));
    } catch (error) {
      videos.release(videoId);
      throw error;
    }
    const release = () => {
      try {
        videos.release(videoId);
      } catch {
        // 视频已经关掉（删除、Runtime 停止）：没有租约可放。
      }
    };
    void jobs.settled(jobId).then(release, release);
    this.#deps.log?.info('Composition bake submitted', { videoId, itemIds: task.itemIds, jobId });
    return jobId;
  }

  /**
   * 给视频里已经放好的代码画面烘焙（`compositions.bake`，代码包规范 §7.5）：选出要烘的段（给了 `itemIds` 时是这几个，否则是
   * 没有替身或替身过期的全部），排成一条 `bake` 任务按顺序烘。烘不了的（变速、裁掉开头、读不出清单）与已经有任务在烘的跳过，
   * 在结果里说明原因；一段都不用烘时不建任务。
   */
  async bake(args: CompositionBakeParams, caller: CompositionBakeCaller): Promise<CompositionBakeResult> {
    const { videos } = this.#deps;
    const jobs = this.#deps.jobs;
    if (!jobs) throw new ToolError('INVALID_ARGUMENTS', 'Background baking is not available in this runtime');
    try {
      const opened = await caller.open();
      const videoId = opened.ref.videoId;
      const video = current(videos, opened);
      const mode = args.bake ?? 'auto';
      const busy = new Map<Id, Id>();
      for (const job of jobs.list(videoId)) {
        if (job.kind !== 'bake' || (job.state !== 'queued' && job.state !== 'running')) continue;
        if (job.bake) busy.set(job.bake.itemId, job.jobId);
        for (const target of job.bakes ?? []) busy.set(target.itemId, job.jobId);
      }
      const located = new Map<Id, { item: CompositionBakeCandidate; sequence: Sequence }>();
      const order: Id[] = [];
      for (const sequence of compositionOrder(video)) {
        for (const item of [...sequence.items].sort((a, b) => spanStart(a) - spanStart(b))) {
          located.set(item.id, { item, sequence });
          if (item.type === 'composition') order.push(item.id);
        }
      }
      const explicit = args.itemIds !== undefined;
      const wanted = explicit ? [...new Set(args.itemIds)] : order;
      const items: CompositionBakeTarget[] = [];
      const skipped: CompositionBakeResult['skipped'] = [];
      for (const itemId of wanted) {
        const found = located.get(itemId);
        if (!found) {
          skipped.push({ itemId, name: null, reason: 'not-found' });
          continue;
        }
        const { item, sequence } = found;
        const name = item.name?.trim() || null;
        if (item.type !== 'composition') {
          skipped.push({ itemId, name, reason: 'not-composition' });
          continue;
        }
        if (!prerenderStaleness(item, video.assets, sequence.fps)) {
          if (explicit) skipped.push({ itemId, name, reason: 'current' });
          continue;
        }
        const jobId = busy.get(itemId);
        if (jobId) {
          skipped.push({ itemId, name, reason: 'baking', jobId });
          continue;
        }
        if (!linearFromZero(item)) {
          skipped.push({ itemId, name, reason: 'retimed' });
          continue;
        }
        const ref = item.source.assetRef;
        const manifest = bundleManifest(video.assets[ref.id]?.revisions[ref.revision]?.bundle);
        if (!manifest) {
          skipped.push({ itemId, name, reason: 'no-manifest' });
          continue;
        }
        items.push({
          sequenceId: sequence.id,
          itemId,
          bundle: { id: ref.id, revision: ref.revision },
          bundleId: manifest.bundleId,
          manifestRevision: manifest.revision,
          fps: sequence.fps,
          mode,
          name,
          frames: intrinsicFrames(manifest.intrinsic, sequence.fps),
        });
      }
      if (!items.length) return { videoId, jobId: null, items, skipped };
      const spec = {
        task: 'bakeItems' as const,
        videoId,
        items: items.map((t) => ({ itemId: t.itemId, bundle: t.bundle, fps: t.fps })),
        mode,
      };
      const jobId = await this.#submitBakeTask(
        videoId,
        opened.ref.path,
        { spec, mode, extra: { bakes: items }, run: (task) => this.#runBakeItems(task, videoId, items), itemIds: items.map((t) => t.itemId) },
        caller.submitter,
        args.commandId,
      );
      return { videoId, jobId, items, skipped };
    } catch (error) {
      throw toolError(error);
    }
  }

  /**
   * 按顺序烘几段（`compositions.bake` 的任务）：每段烘完立即写入替身（停止时已经写入的留着）。一段没烘成（被改了、删了、画不出来）
   * 记一条警告接着烘下一段；离屏宿主起不来时后面的段也烘不了，整条任务失败。一段都没烘成时以第一段的错误失败。
   * 进度是累计的帧数（各段按估的帧数占位）。
   */
  async #runBakeItems(task: TaskRun, videoId: Id, targets: CompositionBakeTarget[]): Promise<NonNullable<JobRecord['result']>> {
    const total = targets.reduce((sum, t) => sum + t.frames, 0);
    const baked: NonNullable<NonNullable<JobRecord['result']>['baked']> = [];
    let firstError: unknown = null;
    let offset = 0;
    task.phase('encoding', { done: 0, total, unit: 'frames' });
    for (const [index, target] of targets.entries()) {
      if (task.signal.aborted) throw new Error(RcCommon.cancelled().text);
      const staging = path.join(task.staging, String(index + 1));
      try {
        await fs.mkdir(staging, { recursive: true });
        const out = await this.#bakeOne({ jobId: task.jobId, staging, signal: task.signal, commandPrefix: `${task.jobId}-${index + 1}` }, videoId, target, {
          progress: (done, itemTotal) => {
            const scaled = itemTotal ? Math.round((Math.min(done, itemTotal) * target.frames) / itemTotal) : 0;
            task.phase('encoding', { done: offset + Math.min(target.frames, scaled), total, unit: 'frames' });
          },
          warn: (warning) => task.warn(warning),
        });
        baked.push({ itemId: target.itemId, artifactId: `${out.prerender.id}@${out.prerender.revision}`, bake: out.bake });
      } catch (error) {
        if (task.signal.aborted) throw error;
        const code = (error as { code?: unknown }).code;
        if (code === 'COMPOSITION_HOST_UNAVAILABLE') throw error;
        firstError ??= error;
        const reason = error instanceof Error ? error.message : String(error);
        task.warn({ code: typeof code === 'string' ? code : 'COMPOSITION_BAKE_FAILED', detail: `${target.itemId}: ${reason}` });
      } finally {
        await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
      }
      offset += target.frames;
      task.phase('encoding', { done: offset, total, unit: 'frames' });
    }
    const last = baked.at(-1);
    if (!last) throw firstError ?? taskFailure('COMPOSITION_BAKE_FAILED', RcVideo.compositionBakeFailed({ code: 'COMPOSITION_BAKE_FAILED' }));
    return { documentId: null, artifactId: last.artifactId, bake: last.bake, baked };
  }

  /**
   * 后台烘焙任务的执行：从代码包素材重新读包、烘焙到任务的暂存目录，再核对实例还是提交时的样子（同一个代码包、线性从 0 起的
   * `timeMap`），以两笔写入替身。结果的 `artifactId` 是替身的 `<assetId>@<revision>`。
   */
  async #runBake(task: TaskRun, videoId: Id, job: CompositionBakeJob): Promise<NonNullable<JobRecord['result']>> {
    const out = await this.#bakeOne(task, videoId, job, {
      progress: (done, total) => task.phase('encoding', { done, total, unit: 'frames' }),
      applying: () => task.phase('applying'),
      warn: (warning) => task.warn(warning),
    });
    return { documentId: null, artifactId: `${out.prerender.id}@${out.prerender.revision}`, bake: out.bake };
  }

  /**
   * 烘一段并写入替身：从代码包素材重新读包、烘焙到 `run.staging`，再核对实例还是提交时的样子（同一个代码包、线性从 0 起的
   * `timeMap`），以两笔写入替身。
   */
  async #bakeOne(
    run: Pick<TaskRun, 'jobId' | 'staging' | 'signal'> & {
      /** 两笔写入的 commandId 前缀：一条任务烘几段时每段各不相同（缺省是任务 ID）。 */
      commandPrefix?: string;
    },
    videoId: Id,
    job: CompositionBakeJob,
    report: {
      progress(done: number, total: number | null): void;
      applying?(): void;
      warn(warning: { code: string; detail: string }): void;
    },
  ): Promise<{ prerender: VersionRef; bake: BakeResult['bake'] }> {
    const { videos } = this.#deps;
    const located = await videos.assetFile(videoId, job.bundle.id, job.bundle.revision);
    const dir = path.resolve(located.root, located.file);
    let bake: BakeResult;
    try {
      const bundle = await inspectBundle(dir, { stagingDir: path.join(run.staging, 'bundle') });
      const outputFile = path.join(run.staging, `${safeName(job.bundleId)}-${safeName(job.manifestRevision)}.mov`);
      const ffmpeg = await this.#deps.ffmpeg();
      const log = this.#deps.log;
      report.progress(0, null);
      bake = await this.#withHost((host) =>
        bakeComposition(host, bundle, {
          fps: job.fps,
          outputFile,
          ffmpeg,
          alpha: bundle.manifest.output.alpha,
          mode: job.mode,
          worker: this.#deps.worker?.() ?? null,
          workDir: run.staging,
          signal: run.signal,
          onProgress: (done, total) => report.progress(done, total),
          ...(log ? { log: (line: string) => log.info(line, { bundleId: job.bundleId, jobId: run.jobId }) } : {}),
        }),
      );
    } catch (error) {
      if (run.signal.aborted) throw error;
      throw bakeFailure(error);
    }
    report.applying?.();
    const record: BakeRecord = {
      bakedAssetRef: { id: job.bundleId, revision: job.manifestRevision },
      sourceBundleRef: { id: job.bundleId, revision: job.manifestRevision },
      parameterValuesHash: bake.parameterValuesHash,
      timeMapHash: bake.timeMapHash,
      outputProfileHash: bake.outputProfileHash,
      bakedAt: new Date().toISOString(),
      status: 'current',
      encoding: bake.encoding,
    };
    const snapshot = () => {
      const video = videos.mirror(videoId)?.video;
      if (!video) throw taskFailure('VIDEO_NOT_OPEN', RcVideo.videoNotOpenOpenFirst());
      return video;
    };
    // 实例还在、还是这个代码包、还是线性从 0 起（变速或裁掉开头后替身的局部时间就对不上烘焙的帧）才写；否则烘焙的替身没有归宿。
    const guard = (video: VideoSnapshot) => {
      const item = video.sequences[job.sequenceId]?.items.find((it) => it.id === job.itemId);
      if (!item || item.type !== 'composition') return null;
      const ref = item.source.assetRef;
      if (ref.id !== job.bundle.id || ref.revision !== job.bundle.revision) return null;
      return linearFromZero(item) ? item : null;
    };
    if (!guard(snapshot())) throw taskFailure('COMPOSITION_BAKE_SUPERSEDED', RcVideo.compositionBakeSuperseded());
    const name = path.basename(bake.file);
    const imported = await retryingConflicts(() =>
      videos.applyAs(
        {
          videoId,
          commandId: `${run.commandPrefix ?? run.jobId}-prerender`,
          expectedRevision: snapshot().revision,
          label: RcAgentTools.importAssetLabel({ name, place: false }).text,
          operations: [
            {
              type: 'importAsset',
              path: bake.file,
              name,
              storage: 'managed',
              provenance: { origin: BAKE_PROVENANCE_ORIGIN, source: record },
              ref: PRERENDER_REF,
            },
          ],
        } as never,
        BAKE_ACTOR,
      ),
    );
    const prerenderAssetId = imported.receipt.refs?.[PRERENDER_REF];
    const prerenderRevision = prerenderAssetId ? snapshot().assets[prerenderAssetId]?.currentRevision : undefined;
    if (!prerenderAssetId || !prerenderRevision) {
      throw taskFailure('COMPOSITION_BAKE_FAILED', RcVideo.compositionBakeFailed({ code: 'PRERENDER_IMPORT' }), {
        detail: 'The receipt of the prerender import has no asset reference',
      });
    }
    const prerender: VersionRef = { id: prerenderAssetId, revision: prerenderRevision };
    const swapped = await retryingConflicts(() => {
      const video = snapshot();
      const item = guard(video);
      if (!item) throw taskFailure('COMPOSITION_BAKE_SUPERSEDED', RcVideo.compositionBakeSuperseded(), { prerender });
      return videos.applyAs(
        {
          videoId,
          commandId: `${run.commandPrefix ?? run.jobId}-place`,
          expectedRevision: video.revision,
          label: RcAgentTools.replaceCompositionLabel({ name: item.name?.trim() || job.bundleId }).text,
          operations: [{ type: 'replaceCodeBundle', sequenceId: job.sequenceId, itemId: job.itemId, assetRef: job.bundle, prerender }],
        } as never,
        BAKE_ACTOR,
      );
    });
    const edit = swapped.receipt.impact.codeEdits?.find((e) => e.itemId === job.itemId);
    if (edit && edit.oldDurationFrames !== edit.newDurationFrames) {
      report.warn({
        code: 'COMPOSITION_BAKE_LENGTH_ADJUSTED',
        detail: `${job.itemId}: ${edit.oldDurationFrames} -> ${edit.newDurationFrames} frames`,
      });
    }
    this.#deps.log?.info('Composition bake applied', { videoId, itemId: job.itemId, jobId: run.jobId, frames: bake.frames });
    return { prerender, bake: bake.bake };
  }

  /** 预览：按合成内部的时刻取帧，写成 PNG（同一时刻再取时覆盖）。不改视频、不验证、不烘焙。 */
  async preview(args: CompositionPreviewRequest, caller: CompositionPreviewCaller): Promise<CompositionPreview> {
    const { videos } = this.#deps;
    const given = [args.path, args.files, args.assetId].filter((v) => v !== undefined).length;
    if (given !== 1) throw new ToolError('INVALID_ARGUMENTS', 'path、files 与 assetId 给且只给一个');
    const times = frameTimes({ at: args.at });
    const opened = await caller.open();
    const videoId = opened.ref.videoId;
    const dir = await caller.framesDir(opened);
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-composition-'));
    try {
      let source: string;
      if (args.assetId !== undefined) {
        const asset = current(videos, opened).assets[args.assetId];
        if (!asset || asset.kind !== 'bundle') {
          throw new ToolError('ASSET_NOT_FOUND', `这个视频里没有代码包素材 ${args.assetId}：用 compositions_import 返回的 bundle.assetId`);
        }
        const located = await videos.assetFile(videoId, args.assetId, asset.currentRevision);
        source = path.resolve(located.root, located.file);
      } else {
        source = await sourceDirectory(args, caller.importBase(opened), work);
      }
      const bundle = await inspect(source, args, work);
      const { manifest } = bundle;
      const name = safeName(manifest.bundleId);
      const frames = await this.#withHost(async (host) => {
        const session = await host.open(bundle);
        try {
          const out = [];
          for (const at of times) {
            const ticket = frameTicketAt(bundle, { seconds: Number(at) }, { quality: 'draft' });
            const frame = await session.frame(ticket);
            const file = path.join(dir, `composition-${name}-at-${Math.round(Number(at) * 1000)}ms.png`);
            await writeAtomically(file, frame.png);
            out.push({
              at,
              file,
              sampledSeconds: round(frame.receipt.sampledSeconds),
              clamped: frame.receipt.clampedToDuration,
              sha256: frame.receipt.sha256,
            });
          }
          return { frames: out, page: session.page };
        } finally {
          await session.dispose().catch(() => {});
        }
      });
      const sheet =
        args.sheet && frames.frames.length > 0
          ? await writeContactSheet(
              await this.#deps.ffmpeg(),
              frames.frames,
              frames.page,
              path.join(dir, `composition-${name}-sheet-${sheetKey(times)}.png`),
            )
          : undefined;
      return {
        videoId,
        bundleId: manifest.bundleId,
        compositionId: bundle.compositionId,
        width: frames.page.width,
        height: frames.page.height,
        durationSeconds: round(frames.page.durationSeconds),
        alpha: manifest.output.alpha,
        frames: frames.frames,
        ...(sheet ? { sheet } : {}),
      };
    } catch (error) {
      throw toolError(error);
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  #withHost<T>(fn: (host: CompositionHost) => Promise<T>): Promise<T> {
    return this.#deps.host.use(fn);
  }
}

/** 一笔修改的回执 → 会话里的变更卡（与 `edits_apply` 相同）。不属于项目的视频 `conversationId` 留空，由放卡的一方补上。 */
export function videoChangeOf(videos: VideoService, opened: VideoOpenResult, result: EditResult): VideoChange {
  const videoId = opened.ref.videoId;
  const video = opened.snapshot.video;
  // 回执的 `impact.oldDurationFrames` / `newDurationFrames` 是根序列的长度（引擎 `Video::commit` 按根序列算），
  // 所以换成秒用根序列的帧率，不跟被修改的片段所在的序列走。
  const digest = digestReceipt(result.receipt, video.sequences[video.rootSequenceId]!.fps, result.replayed);
  const { ref } = opened;
  return {
    videoId,
    videoName: videos.ref(videoId)?.name ?? ref.name,
    target: ref.source.projectId
      ? { projectId: ref.source.projectId, path: ref.relPath }
      : { conversationId: ref.source.conversationId ?? '', path: ref.relPath },
    transactionId: result.receipt.transactionId,
    label: result.receipt.label,
    ...(result.receipt.labelRef ? { labelRef: result.receipt.labelRef } : {}),
    previousRevision: result.receipt.previousRevision,
    videoRevision: result.receipt.videoRevision,
    createdIds: result.receipt.createdIds,
    updatedIds: result.receipt.updatedIds,
    deletedIds: result.receipt.deletedIds,
    durationSeconds: digest.durationSeconds,
    undoOf: result.receipt.undoOf ?? null,
  };
}

/** 调用方给的代码包：目录（按 `base` 解析，`confine` 不为空时不能出它）或内联文件（写进临时目录）。 */
async function sourceDirectory(
  args: { path?: string | undefined; files?: CompositionInlineFile[] | undefined },
  base: { cwd: string; confine: string | null },
  work: string,
): Promise<string> {
  if (args.files !== undefined) return writeInlineFiles(args.files, path.join(work, 'source'));
  const resolved = resolveUserPath(args.path!, base.cwd);
  const real = await fs.realpath(resolved).catch(() => null);
  if (!real)
    throw new ToolError('BUNDLE_ENTRY_MISSING', `读不到代码包目录 ${args.path}`, {
      next: 'path 要是代码包的目录（相对工作目录或绝对路径）',
    });
  if (base.confine !== null && !inside(real, await fs.realpath(base.confine))) {
    throw new ToolError('PATH_OUTSIDE_PROJECT', '代码包目录要在视频所在的项目目录里（相对项目目录的路径）');
  }
  const stat = await fs.stat(real);
  if (!stat.isDirectory()) {
    throw new ToolError(
      'INVALID_ARGUMENTS',
      `${args.path} 不是目录：代码包是一个目录（入口 HTML 与它用到的文件）；单个 HTML 用 files 内联`,
    );
  }
  return real;
}

/** 检查代码包；清单覆盖换成 `inspectBundle` 的写法（时长按帧率换成帧数）。合成清单时暂存在 `work` 里，随它删掉。 */
async function inspect(
  dir: string,
  args: { compositionId?: string | undefined; manifest?: CompositionManifestInput | undefined },
  work: string,
): Promise<InspectedBundle> {
  const m = args.manifest;
  const overrides: SynthesizeOverrides = {};
  if (m) {
    if (m.durationSeconds !== undefined && m.fps === undefined) {
      throw new ToolError('INVALID_ARGUMENTS', 'manifest.durationSeconds 要和 manifest.fps 一起给（时长按帧率换成帧数）');
    }
    if (m.width !== undefined) overrides.width = m.width;
    if (m.height !== undefined) overrides.height = m.height;
    if (m.fps !== undefined) overrides.fps = m.fps;
    if (m.durationSeconds !== undefined && m.fps !== undefined)
      overrides.durationFrames = Math.max(1, Math.round(m.durationSeconds * m.fps));
    if (m.bundleId !== undefined) overrides.bundleId = m.bundleId;
    if (m.revision !== undefined) overrides.revision = m.revision;
    if (m.entry !== undefined) overrides.entry = m.entry;
    if (m.contract !== undefined) overrides.contract = m.contract;
  }
  // NTSC 帧率的时长：fps 按 n*1000/1001 处理，帧数用整数比算才准。
  if (m?.durationSeconds !== undefined && m.fps !== undefined && !Number.isInteger(m.fps)) {
    const ntsc = Math.round(m.fps * 1.001);
    if (Math.abs((ntsc * 1000) / 1001 - m.fps) < 0.005)
      overrides.durationFrames = Math.max(1, Math.round((m.durationSeconds * ntsc * 1000) / 1001));
  }
  // 没有清单时默认按透明叠加层合成：调用方与根元素的 data-alpha 都没说时为 true（全幅不透明的画面传 manifest.alpha=false）。
  overrides.alpha = m?.alpha ?? (await rootAlpha(dir, m?.entry)) ?? true;
  return inspectBundle(dir, {
    manifest: overrides,
    ...(args.compositionId !== undefined ? { compositionId: args.compositionId } : {}),
    stagingDir: path.join(work, 'bundle'),
  });
}

/** 入口 HTML 根元素的 `data-alpha`；读不到或没写时 undefined（有清单时覆盖不生效，这里读错也无妨）。 */
async function rootAlpha(dir: string, entry: string | undefined): Promise<boolean | undefined> {
  const html = await fs.readFile(path.join(dir, ...(entry ?? 'index.html').split('/')), 'utf8').catch(() => null);
  return html === null ? undefined : readRootAttributes(html).alpha;
}

/** 内联文件写进 `dir`：路径必须是包内的相对路径（不含 `..`、绝对路径与反斜杠），内容二选一。 */
async function writeInlineFiles(files: CompositionInlineFile[], dir: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  const seen = new Set<string>();
  for (const [index, file] of files.entries()) {
    const segments = file.path.split('/');
    if (
      file.path.startsWith('/') ||
      file.path.includes('\\') ||
      /^[A-Za-z]:/.test(file.path) ||
      segments.some((s) => s === '' || s === '.' || s === '..')
    ) {
      throw new ToolError('INVALID_ARGUMENTS', `files[${index}].path 要是包内的相对路径（/ 分隔，不含 . 与 ..）：${file.path}`);
    }
    if (seen.has(file.path)) throw new ToolError('INVALID_ARGUMENTS', `files 里 ${file.path} 出现了两次`);
    seen.add(file.path);
    if ((file.content === undefined) === (file.contentBase64 === undefined)) {
      throw new ToolError('INVALID_ARGUMENTS', `files[${index}]（${file.path}）的 content 与 contentBase64 给且只给一个`);
    }
    const data = file.content !== undefined ? Buffer.from(file.content, 'utf8') : Buffer.from(file.contentBase64!, 'base64');
    const target = path.join(dir, ...segments);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data);
  }
  return dir;
}

/**
 * 合成片段放在哪条轨：给了轨道 ID 就是它；不给时用最上面那条视觉轨（没锁定、这段时间里空着），否则在最上面新建一条
 * （叠加层要盖在已有画面上面）。
 */
function placementTrack(
  sequence: Sequence,
  track: string | undefined,
  span: { fromFrame: number; durationFrames: number },
): { trackId: Id } | { trackRef: string } {
  if (track !== undefined) return { trackId: track };
  const top = sequence.tracks.filter((t) => t.kind === 'visual').sort((a, b) => b.order - a.order)[0];
  if (!top || top.locked) return { trackRef: TRACK_REF };
  const end = span.fromFrame + span.durationFrames;
  const busy = sequence.items.some((item) => {
    if (item.trackId !== top.id || !('span' in item)) return false;
    const s = item.span;
    return s.fromFrame < end && span.fromFrame < s.fromFrame + s.durationFrames;
  });
  return busy ? { trackRef: TRACK_REF } : { trackId: top.id };
}

/** `replace` 指向的片段：必须在时间线上，而且是合成片段。 */
function replaceTarget(video: VideoSnapshot, itemId: string): { sequenceId: Id; itemId: Id; trackId: Id; clip: string } {
  for (const sequence of Object.values(video.sequences)) {
    const item = sequence.items.find((it) => it.id === itemId);
    if (!item) continue;
    if (item.type !== 'composition') {
      throw new ToolError('INVALID_ARGUMENTS', `片段 ${itemId} 是 ${item.type}，不是合成片段：replace 只能替换代码画面`, {
        next: '用 videos_inspect 找 type 为 composition 的片段 itemId，或去掉 replace 新放一个',
      });
    }
    return { sequenceId: sequence.id, itemId, trackId: item.trackId, clip: item.name?.trim() || itemId };
  }
  throw new ToolError('INVALID_ARGUMENTS', `时间线上没有片段 ${itemId}`, {
    next: 'replace.itemId 用上一次 compositions_import 返回的 itemId，或 videos_inspect 里 type 为 composition 的片段',
  });
}

/** 片段在时间线上的位置：所在序列的帧与秒。 */
function placementOf(video: VideoSnapshot, itemId: Id): CompositionPlacement | null {
  for (const sequence of Object.values(video.sequences)) {
    const item = sequence.items.find((it) => it.id === itemId);
    if (!item || !('span' in item)) continue;
    const { fromFrame, durationFrames } = item.span;
    const seconds = (frames: number) => round((frames * sequence.fps.den) / sequence.fps.num);
    return {
      itemId,
      trackId: item.trackId,
      fromFrame,
      durationFrames,
      startSeconds: seconds(fromFrame),
      endSeconds: seconds(fromFrame + durationFrames),
    };
  }
  return null;
}

type CompositionBakeCandidate = Sequence['items'][number];

/** 选段的顺序：根序列在前，其余序列按 ID。 */
function compositionOrder(video: VideoSnapshot): Sequence[] {
  const root = video.sequences[video.rootSequenceId];
  const rest = Object.values(video.sequences)
    .filter((s) => s.id !== video.rootSequenceId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return root ? [root, ...rest] : rest;
}

function spanStart(item: CompositionBakeCandidate): number {
  return 'span' in item && item.span ? item.span.fromFrame : 0;
}

/**
 * 后台烘焙给得了替身的实例：线性、从 0 起、不变速的 `timeMap`（变速或裁掉开头后替身的局部时间就对不上烘焙的帧）。
 * 选段与写入前的核对用同一条规则。
 */
function linearFromZero(item: CompositionItem): boolean {
  const map = item.timeMap;
  return map.kind === 'linear' && map.sourceIn.ticks === '0' && map.rate.num === map.rate.den;
}

/** 代码包素材版本上记的清单（引擎按对象保存）：身份、版本与固有时长；读不出时为 null。 */
function bundleManifest(bundle: unknown): { bundleId: string; revision: string; intrinsic: { durationFrames: number; fps: Rate } } | null {
  const m = bundle as { bundleId?: unknown; revision?: unknown; intrinsic?: { durationFrames?: unknown; fps?: { num?: unknown; den?: unknown } } } | null;
  const fps = m?.intrinsic?.fps;
  if (
    typeof m?.bundleId !== 'string' ||
    typeof m.revision !== 'string' ||
    typeof m.intrinsic?.durationFrames !== 'number' ||
    typeof fps?.num !== 'number' ||
    typeof fps.den !== 'number'
  )
    return null;
  return { bundleId: m.bundleId, revision: m.revision, intrinsic: { durationFrames: m.intrinsic.durationFrames, fps: { num: fps.num, den: fps.den } } };
}

/** 清单长度换算到序列的帧率（向下取整），与引擎 `replaceCodeBundle` 没有替身时一致；最少一帧。 */
function intrinsicFrames(intrinsic: { durationFrames: number; fps: Rate }, fps: Rate): number {
  return Math.max(1, Math.floor((intrinsic.durationFrames * intrinsic.fps.den * fps.num) / (intrinsic.fps.num * fps.den)));
}

/** 写入替身的一笔：版本冲突（别人同时在改）重试，其他错误原样抛。 */
async function retryingConflicts<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write();
    } catch (error) {
      const details = error instanceof RpcError ? (error.details as { code?: unknown } | undefined) : undefined;
      if (
        attempt < BAKE_WRITE_ATTEMPTS &&
        error instanceof RpcError &&
        error.code === 'conflict' &&
        details?.code === 'PROJECT_REVISION_CONFLICT'
      )
        continue;
      throw error;
    }
  }
}

/** 后台烘焙失败 → 任务错误：代码包与工具的错误保留错误码，原话放进 details；其他的记 COMPOSITION_BAKE_FAILED。 */
function bakeFailure(error: unknown): unknown {
  if (error instanceof CodeBundleError) {
    return taskFailure(error.code, RcVideo.compositionBakeFailed({ code: error.code }), {
      detail: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
  }
  if (error instanceof ToolError)
    return taskFailure(error.code, RcVideo.compositionBakeFailed({ code: error.code }), { detail: error.message, ...error.extra });
  if (error instanceof RpcError) return error;
  const detail = error instanceof Error ? error.message : String(error);
  return taskFailure('COMPOSITION_BAKE_FAILED', RcVideo.compositionBakeFailed({ code: 'COMPOSITION_BAKE_FAILED' }), {
    detail,
    next: bakeFailureNext(detail),
  });
}

// i18n-ignore-start: 给模型的工具说明、错误与下一步
/** 烘焙失败的下一步：指令烘焙画不出来（`bake: 'ops'`）是代码包的画法问题；其余多半是 ffmpeg。 */
function bakeFailureNext(reason: string): string {
  if (/instruction bake cannot render|CANVAS_OPS_UNSUPPORTED/.test(reason)) {
    return '指令烘焙画不出这个包：每帧开头先 setTransform(1, 0, 0, 1, 0, 0) 再整幅 clearRect 或不透明的整幅 fillRect（铺满画布的 drawImage 不算清屏），只用 Canvas 2D 的绘制调用；或改 bake: "auto" 退回浏览器逐帧截图';
  }
  return '检查 ffmpeg 是否可用（BAOCUT_FFMPEG 或 PATH 里的 ffmpeg）；也可以先用 register: true 只登记代码包';
}
// i18n-ignore-end

/**
 * 导入的一笔写入：`pinned` 是这一笔要求的版本；`latest` 给出时（调用方没有自己钉住版本），版本冲突按当时的最新版本重试
 * 几次（并发的后台烘焙在写替身时就会这样），否则原样抛。
 */
async function applyRetryingConflicts(
  write: (expectedRevision: string) => Promise<EditResult>,
  pinned: string,
  latest: (() => string) | null,
): Promise<EditResult> {
  let expected = pinned;
  for (let attempt = 1; ; attempt++) {
    try {
      return await write(expected);
    } catch (error) {
      if (!latest || attempt >= BAKE_WRITE_ATTEMPTS || errorBody(error).code !== 'PROJECT_REVISION_CONFLICT') throw error;
      expected = latest();
    }
  }
}

/** 验证没通过：第一项失败的检查给出错误码与下一步，全部检查放进错误。 */
function verificationError(report: CodeBundleVerificationReport): ToolError {
  const failed = report.checks.filter((c): c is CodeBundleCheck & { status: 'failed' } => c.status === 'failed');
  const first = failed[0];
  const code = first?.code ?? (first?.id === 'alpha' ? 'COMPOSITION_ALPHA_MISMATCH' : 'COMPOSITION_VERIFICATION_FAILED');
  const next = first?.code ? BUNDLE_NEXT[first.code] : first?.id === 'alpha' ? ALPHA_NEXT : '按 checks 里失败的项改正代码包再试';
  return new ToolError(code, `代码包没有通过验证：${failed.map((c) => `${c.id}${c.detail ? `（${c.detail}）` : ''}`).join('；')}`, {
    checks: report.checks,
    next,
  });
}

/** 代码包运行时的错误换成工具错误：错误码原样，带 details 与下一步。 */
function toolError(error: unknown): unknown {
  if (!(error instanceof CodeBundleError)) return error;
  return new ToolError(error.code, error.message, {
    ...(error.details !== undefined ? { details: error.details } : {}),
    next: BUNDLE_NEXT[error.code],
  });
}

/** 当前的视频：镜像里的最新状态，镜像不在时用打开时的快照。 */
function current(videos: VideoService, opened: VideoOpenResult): VideoSnapshot {
  return videos.mirror(opened.ref.videoId)?.video ?? opened.snapshot.video;
}

async function writeAtomically(file: string, data: Buffer): Promise<void> {
  const tmp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file).catch(async (error: unknown) => {
    await fs.rm(tmp, { force: true });
    throw error;
  });
}

/** 接触表的文件名：首尾时刻与帧数（毫秒），同一组时刻再取时覆盖。 */
function sheetKey(times: readonly string[]): string {
  const ms = (at: string) => Math.round(Number(at) * 1000);
  return `${ms(times[0]!)}-${ms(times[times.length - 1]!)}ms-${times.length}`;
}

/** 文件名里用的 ID：只留字母、数字与 . _ -。 */
function safeName(text: string): string {
  return text.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) || 'bundle';
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * 烘焙的工作目录：视频目录的 `blobs/.staging/` 下（视频格式规范：发布前的临时区，引擎 GC 清掉超过 1 小时的残留），与预渲染素材同卷；
 * 建不了（只读、不是本地目录）时用 `fallback`。调用方的 `fallback` 清理时一并删掉；放在视频里的由 `finally` 删。
 */
async function bakeDirectory(videoDir: string, fallback: string): Promise<string> {
  try {
    const staging = path.join(videoDir, 'blobs', '.staging');
    await fs.mkdir(staging, { recursive: true });
    return await fs.mkdtemp(path.join(staging, 'composition-bake-'));
  } catch {
    return fallback;
  }
}
