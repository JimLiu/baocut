// i18n-ignore-file: 给模型的工具说明、错误与下一步
import { z } from 'zod';
import { CODE_BUNDLE_CONTRACTS, COMPOSITION_INLINE_LIMITS, type EditResult, type VideoOpenResult } from '@baocut/protocol';
import { RcAgentTools } from '@baocut/protocol/messages/runtime-core';
import type { VideoService } from '../videos/video-service.ts';
import { videoChangeOf, type CompositionEdit, type CompositionService } from '../compositions/composition-service.ts';
import { ToolError, type ToolInfo, type ToolSet } from './tool-catalog.ts';
import { approvalField, confirmSummary, type ToolAccess, type ToolApprovalNote, type ToolPrincipal, type ToolScope } from './tool-scope.ts';
import { FRAMES_DIR, MAX_FRAMES, framesDirectory } from './video-frames.ts';
import { commandIdArg, videoArg } from './video-tools.ts';

/**
 * 代码画面工具（架构设计 §8，代码包规范 §2、§6、§7）：智能体写的浏览器合成（代码包）导入视频、验证、烘焙成带透明的预渲染替身，
 * 放到时间线上；导入前后都能按局部时间取帧看画面。
 *
 * 导入与预览的主体在 `CompositionService`（与界面的 `compositions.*` 共用）；这里是工具的入口：范围的授权与确认、打开视频、
 * 相对路径与写帧的目录，以及每笔修改的变更卡（`recordChange`）。
 */

export interface CompositionToolsDeps {
  videos: VideoService;
  scope: ToolScope;
  /** 导入与预览的主体（与界面的 `compositions.*` 共用）。 */
  compositions: CompositionService;
}

const secondsText = z.string().regex(/^\d+(\.\d+)?$/);

/** 内联文件的单个文件上限：智能体手写的网页与脚本，不是素材库（与 `compositions.*` 的同一份上限）。 */
const MAX_INLINE_BYTES = COMPOSITION_INLINE_LIMITS.maxFileBytes;
const MAX_INLINE_FILES = COMPOSITION_INLINE_LIMITS.maxFiles;

const inlineFiles = z
  .array(
    z.strictObject({
      path: z.string().min(1).max(512).describe('包内的相对路径（/ 分隔），例如 index.html、assets/logo.svg'),
      content: z.string().max(MAX_INLINE_BYTES).optional().describe('文本内容（UTF-8）；与 contentBase64 只给一个'),
      contentBase64: z
        .string()
        .max(MAX_INLINE_BYTES * 2)
        .optional()
        .describe('二进制内容（图片、字体）的 base64；与 content 只给一个'),
    }),
  )
  .min(1)
  .max(MAX_INLINE_FILES);

const manifestOverrides = z
  .strictObject({
    width: z.number().int().min(16).max(8192).optional().describe('画面宽（像素）'),
    height: z.number().int().min(16).max(8192).optional().describe('画面高（像素）'),
    fps: z.number().positive().max(240).optional().describe('帧率；29.97、23.976、59.94 按 NTSC 帧率处理'),
    durationSeconds: z.number().positive().max(3600).optional().describe('时长（秒）；要同时给 fps'),
    alpha: z.boolean().optional().describe('输出带透明（叠加层）；不给时读根元素的 data-alpha，再缺省为 true。全幅不透明的画面传 false'),
    bundleId: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,100}$/)
      .optional()
      .describe('包的 ID（字母、数字、. _ -）；不给时按内容生成'),
    revision: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,50}$/)
      .optional()
      .describe('包的版本，默认 1'),
    entry: z.string().min(1).max(512).optional().describe('入口 HTML 的包内路径；不给时用 index.html（或唯一的那个 HTML）'),
    contract: z
      .enum(CODE_BUNDLE_CONTRACTS)
      .optional()
      .describe('作者合同：hyperframes/1 或 baocut/1；不给时入口页面或它用 script src 引用的本地脚本里出现 __baocutCompositions 判为 baocut/1，否则 hyperframes/1'),
  })
  .optional()
  .describe(
    `可选。只在包里没有 bundle.manifest.json 时用：覆盖从根元素 data-* 读出的 width、height、fps、durationSeconds、alpha，以及 bundleId、revision、entry、contract（${CODE_BUNDLE_CONTRACTS.join('、')}）`,
  );

const PATH_DESCRIPTION = '代码包的目录：相对工作目录的路径或绝对路径；与 files 只给一个';
const FILES_DESCRIPTION = `内联的包文件（最多 ${MAX_INLINE_FILES} 个）：每项 path 加 content（文本）或 contentBase64（二进制），至少要有入口 HTML；与 path 只给一个`;

const schemas = {
  compositions_import: z.strictObject({
    video: videoArg,
    path: z.string().min(1).max(4096).optional().describe(PATH_DESCRIPTION),
    files: inlineFiles.optional().describe(FILES_DESCRIPTION),
    name: z.string().min(1).max(200).optional().describe('可选。素材名，也是时间线上片段的名字；不给时用包的 bundleId'),
    compositionId: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('可选。合成的 ID（根元素的 data-composition-id）；不给时读入口页面里第一个带 data-composition-id 的元素，再缺省为 main'),
    manifest: manifestOverrides,
    place: z
      .strictObject({
        track: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('可选。放到哪条视觉轨（轨道 ID）；不给时用最上面那条视觉轨（它在这段时间里空着、没锁定时），否则在最上面新建一条'),
        at: secondsText.optional().describe('可选。开始时间：时间线上的秒数（十进制字符串），默认 "0"'),
      })
      .optional()
      .describe('可选。放到时间线上的位置；不给时从 0 秒开始、放在最上面的视觉轨。画面铺满画布'),
    replace: z
      .strictObject({
        itemId: z
          .string()
          .min(1)
          .max(200)
          .describe('要替换的合成片段（上一次 compositions_import 返回的 itemId，或 videos_inspect 里 type 为 composition 的片段）'),
        ripple: z
          .boolean()
          .optional()
          .describe(
            '可选。true 时长度变了，旧终点之后所有轨道上的内容（后面的画面、旁白、字幕）跟着整体后移或前移；跨过这一刻的片段（铺底音乐等）不动，章节不动；变短时落在多出那段里的内容会被删掉。默认 false',
          ),
      })
      .optional()
      .describe(
        '可选。改了文案或颜色、重新打包（新的 revision）之后，原地替换时间线上已有的那个代码画面：片段 ID、轨道、起点、位置与大小、不透明度、名字、效果、关键帧都不变，只换代码包版本与预渲染；长度跟新的预渲染走（变短就裁掉，变长撞上同轨后面的片段会以 TIMELINE_OVERLAP 拒绝；带 ripple: true 时后面的内容跟着挪）。不给时会再放一个新片段，叠在旧的上面。与 place、register 互斥',
      ),
    register: z.boolean().optional().describe('可选。true 时只验证并登记代码包素材：不烘焙、不放到时间线上；默认 false'),
    bake: z
      .enum(['auto', 'ops', 'pixels'])
      .optional()
      .describe(
        '可选。烘焙渲染器：auto（默认）先录下 Canvas 绘制指令、在本机多线程光栅，画不出来或抽样对不上时整段改用浏览器逐帧截图，原因写在结果的 bake.fallback；ops 只走指令（画不出来就失败）；pixels 只走浏览器截图',
      ),
    background: z
      .boolean()
      .optional()
      .describe(
        '可选。true 时烘焙放到后台的 bake 任务里：导入立即返回（bakeJobId），片段先按代码包清单的长度放好、没有预渲染，烘完由任务写进替身；期间可以继续改别的片段，改了这个片段（换代码包、变速、裁开头）或删掉它时任务以 COMPOSITION_BAKE_SUPERSEDED 结束。没烘完就导出会以 EXPORT_PRERENDER_STALE 拒绝。默认 false（前台烘完再返回）；与 register 互斥',
      ),
    live: z
      .boolean()
      .optional()
      .describe(
        '可选。true 时不烘焙、也不排烘焙任务：登记代码包，按清单的长度放好片段（带 replace 时原地换包、摘掉旧的预渲染），编辑器预览时由实时层现画，导入几秒就返回。先给用户看、反复改时用；定稿后带 replace: { itemId } 不带 live 再导入一次烘出预渲染，否则导出会被拒绝。与 register、background、bake 互斥',
      ),
    revision: z
      .string()
      .regex(/^\d+$/)
      .optional()
      .describe('可选。视频当前的版本（videos_inspect 或上一次回执的 revision），不一致时不导入；不给时用最新的版本'),
    commandId: commandIdArg.optional().describe('可选。同一次导入重试时带上同一个值，引擎不会重复提交'),
  }),
  compositions_bake: z.strictObject({
    video: videoArg,
    items: z
      .array(z.string().regex(/^[^,\s]{1,200}$/))
      .min(1)
      .max(500)
      .optional()
      .describe(
        'Optional. Composition clips to bake (itemId from compositions_import or the composition clips in videos_inspect), 1 to 500. Omit to bake every composition clip whose render is missing or out of date',
      ),
    bake: z
      .enum(['auto', 'ops', 'pixels'])
      .optional()
      .describe('Optional. Bake renderer, as in compositions_import: auto (default), ops or pixels'),
    commandId: commandIdArg.optional().describe('Optional. Send the same value when retrying the same request; the job is not submitted twice'),
  }),
  compositions_preview: z.strictObject({
    video: videoArg,
    path: z.string().min(1).max(4096).optional().describe('代码包的目录：相对工作目录的路径或绝对路径；与 files、assetId 只给一个'),
    files: inlineFiles.optional().describe(`内联的包文件，写法同 compositions_import；与 path、assetId 只给一个`),
    assetId: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('已经导入这个视频的代码包素材（compositions_import 返回的 bundle.assetId）；与 path、files 只给一个'),
    at: z
      .array(secondsText)
      .min(1)
      .max(MAX_FRAMES)
      .describe(`要取帧的时刻：合成内部的局部时间（秒，十进制字符串，例如 "1.5"），最多 ${MAX_FRAMES} 个；超过时长的夹到末帧`),
    compositionId: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('可选。合成的 ID（根元素的 data-composition-id）；不给时同 compositions_import'),
    sheet: z
      .boolean()
      .optional()
      .describe('可选。true 时另把这几帧按 at 的顺序、行优先拼成一张接触表 PNG（每格最宽 480 像素，中灰底），结果的 sheet.cells 给出每格的行列与时刻；默认 false'),
    manifest: manifestOverrides,
  }),
};

type ToolName = keyof typeof schemas;
type ImportArgs = z.infer<(typeof schemas)['compositions_import']>;
type PreviewArgs = z.infer<(typeof schemas)['compositions_preview']>;
type BakeArgs = z.infer<(typeof schemas)['compositions_bake']>;

const TINY_OVERLAY = [
  '<!doctype html><html><body style="margin:0;background:transparent">',
  '<div id="root" data-composition-id="main" data-width="1920" data-height="1080" data-fps="30" data-duration="3" data-alpha="true">',
  '<div id="title" style="position:absolute;left:120px;bottom:120px;font:600 64px sans-serif;color:#fff">Hello</div></div>',
  '<script>const el=document.getElementById("title");let t=0;const render=()=>{el.style.opacity=String(Math.min(1,t/0.5));};',
  'window.__timelines={main:{seek(s){t=s;render();},time(){return t;},duration(){return 3;},pause(){},play(){},timeScale(){return 1;}}};render();</script>',
  '</body></html>',
].join('');

const DEFINITIONS: Record<ToolName, ToolInfo> = {
  compositions_import: {
    title: '导入代码画面',
    description: [
      '把一段用网页代码写的动画（代码包）导入视频：验证、烘焙成带透明的预渲染视频，并放到时间线上。',
      '代码包是一个目录（path），或内联的几个文件（files）：入口 HTML（默认 index.html）加它用到的脚本、样式、图片与字体，全部用包内相对路径引用，不能访问网络（CDN、在线字体、fetch 都不行）。',
      '作者合同二选一：hyperframes/1——根元素带 data-composition-id、data-width、data-height、data-fps、data-duration（秒），页面背景透明（没有清单时默认按透明叠加层处理；全幅不透明的画面传 manifest.alpha=false 或写 data-alpha="false"）；页面在 window.__timelines[<compositionId>] 上注册一条暂停的时间线（seek(秒)、time()、duration()、pause()），画面只由 seek 到的时间决定。baocut/1——页面在 window.__baocutCompositions[<compositionId>] 上暴露 initialize(context)（context.target 是根元素；在这里等图片与字体加载完）、renderAt(time, params)（time 是 { ticks, timescale }，秒 = Number(ticks) / timescale，不是秒数；params 目前是空对象）与 dispose，画面只由 time 决定。整镜整段的画面用 baocut/1（单张 Canvas 能走指令烘焙），叠加的贴片与动态图形用 hyperframes/1。包里有 bundle.manifest.json 时按清单，没有时按根元素的 data-* 与 manifest 覆盖生成清单。',
      '导入时在离屏浏览器里验证：根元素与时间线、seek 回读、末帧夹到时长、同一时刻两次取帧一致（确定性）、声明透明时确有透明像素、运行时没有网络请求。通过后按视频根序列的帧率逐帧烘焙成 ProRes 预渲染（带透明时 4444、不透明时 422 HQ；预览与导出用它。baocut/1 的 Canvas 画面先录绘制指令、在本机光栅，比浏览器逐帧截图快得多，见 bake），代码包与预渲染作为素材收进视频（第一笔修改），再放一个合成片段（第二笔修改，可以分别撤销）：默认从 0 秒、铺满画布、放在最上面的视觉轨（那条轨在这段时间里被占着或锁着时新建一条），place 可以改轨道与开始时间：place.track 是视觉轨的 ID，place.at 是时间线上的秒数（十进制字符串）；几段代码画面按整帧首尾相接时，at 写上一段结束的帧数除以帧率的小数（1826 帧、30 fps 写 "60.8666666667"）。register: true 时只验证并登记代码包素材。background: true 时烘焙放到后台的 bake 任务里（jobs_* 看进度），导入立刻返回，片段先没有预渲染；多段连续导入时用它，不用等每段烘完。live: true 时不烘焙：片段没有预渲染，预览由实时层现画，用户看过、定稿后再带 replace 不带 live 导入一次烘焙。',
      '改已经放上去的代码画面（改文案、改色）：改源文件、用新的 revision 重新打包，再带 replace: { itemId } 导入——第二笔用 replaceCodeBundle 原地换掉那个片段的代码包与预渲染，其余设置都保留；不带 replace 会多出一个叠在上面的片段。时长变了、后面的画面与旁白要整体跟着挪时写 replace: { itemId, ripple: true }。',
      '这是给视频加动画标题、字幕条、图表、转场卡等代码画面的正路：不要自己用浏览器录屏或 ffmpeg 渲染 mp4 再当素材导入。导入之前可以先用 compositions_preview 按时刻取帧看画面。',
      '返回 bundle（素材 assetId 与版本、bundleId、contentHash、尺寸、帧率、时长、文件数）、capabilities（实测的透明、随机访问等）、verification（每项检查）、prerender（预渲染素材与帧数）、bake（renderer 是 drawop-cpu 或 browser-pixels、fps、seconds，回退到截图时有 fallback.reason）、itemId 与 trackId，以及 item（itemId、trackId、fromFrame、durationFrames、startSeconds、endSeconds；只登记时这三项为 null）、bakeJobId（background 时的烘焙任务，否则 null；live 时 prerender 与 bake 都是 null）；带 replace 时另有 replaced（换掉的旧代码包与预渲染、oldDurationFrames 与 newDurationFrames；ripple 挪动过内容时有 rippleFrames）。',
      '错误码：BUNDLE_MANIFEST_INVALID（清单不对，或读不出尺寸、帧率、时长）、BUNDLE_FILE_NOT_ALLOWED、BUNDLE_SYMLINK、BUNDLE_TOO_LARGE、BUNDLE_NETWORK_REFERENCE（引用了网络：把库与字体放进包内）、BUNDLE_HASH_MISMATCH、BUNDLE_ENTRY_MISSING、BUNDLE_CONTRACT_UNSUPPORTED、COMPOSITION_ROOT_MISSING（没有 data-composition-id 的根元素）、COMPOSITION_TIMELINE_MISSING（没有注册时间线）、COMPOSITION_SEEK_MISMATCH、COMPOSITION_INTRINSIC_MISMATCH（页面与清单的尺寸、帧率、时长不一致）、COMPOSITION_NONDETERMINISTIC（画面用了 Date.now、Math.random 或自走的动画）、COMPOSITION_ALPHA_MISMATCH（声明透明而画面全不透明）、COMPOSITION_VERIFICATION_FAILED、COMPOSITION_NETWORK_BLOCKED、COMPOSITION_SCRIPT_ERROR、COMPOSITION_RENDER_TIMEOUT、COMPOSITION_HOST_UNAVAILABLE（没有 Electron）。每个错误带 next，按它改包再导入。',
    ].join('\n'),
    effect: 'mutation',
    examples: [
      {
        title: '内联一个透明标题，放到 1.5 秒处',
        args: { video: 'demo', files: [{ path: 'index.html', content: TINY_OVERLAY }], name: '片头标题', place: { at: '1.5' } },
      },
      {
        title: '导入打包好的目录，接在上一段代码画面后面（同一条轨），后台烘焙',
        args: { video: 'demo', path: 'scenes/s2', name: '第二段', place: { track: 'track_01J…', at: '60.8666666667' }, background: true },
      },
      {
        title: '改色后用第 2 版原地替换时间线上的片段',
        args: { video: 'demo', path: 'graphics/lower-third/2', replace: { itemId: 'item_01J…' } },
      },
    ],
    surfaces: ['agent', 'cli', 'mcp'],
    positional: 'video',
  },
  compositions_bake: {
    title: 'Bake code compositions',
    description: [
      'Bake render stand-ins for composition clips already on the timeline, from the code bundles stored in the video, as one background bake job.',
      'Use it after importing with live: true, or when export refuses with EXPORT_PRERENDER_STALE or EXPORT_UNSUPPORTED_CONTENT for composition clips, and the code has not changed: it needs no source files. If you changed the code, import the new bundle with replace: { itemId } instead.',
      'Without items it takes every composition clip whose render is missing or out of date; with items it checks each one. Clips are baked one after another (root sequence first, then by start time), and each stand-in is written into the video as soon as it is baked. A clip that fails is recorded as a warning (detail "<itemId>: <reason>") and the job moves on; the job fails only when none was baked.',
      'Returns videoId, jobId (null when there is nothing to bake), items (the clips queued, in order, with name and frames, the frame count at the sequence frame rate) and skipped (each { itemId, name, reason, jobId? }). Skip reasons: not-found (no such clip in the video), not-composition, current (render already up to date; only reported for clips you named), baking (already in another bake job, given as jobId; not queued twice), retimed (speed changed or start trimmed: import again with replace), no-manifest (the stored bundle has no readable manifest).',
      'Progress is frames: done and total add up over all clips. When the job completes, result.baked lists { itemId, artifactId, bake } per baked clip. It does not export: export again afterwards. Needs the Electron offscreen host (COMPOSITION_HOST_UNAVAILABLE otherwise).',
    ].join('\n'),
    effect: 'job',
    examples: [
      { title: 'Bake everything that is missing or stale', args: { video: 'demo' } },
      { title: 'Bake two clips', args: { video: 'demo', items: ['item_01J…a', 'item_01J…b'] } },
    ],
    surfaces: ['agent', 'cli'],
    positional: 'video',
  },
  compositions_preview: {
    title: '预览代码画面',
    description: [
      '在离屏浏览器里按合成内部的时刻取代码画面的帧，写成 PNG，用来检查排版与动画。',
      '代码包给目录（path）、内联文件（files，写法同 compositions_import），或已经导入这个视频的代码包素材（assetId）。at 是合成的局部时间（秒），超过时长的夹到末帧（clamped: true）。帧是代码包自己的画面（透明处保留透明），不是与视频合成后的画面；不改视频、不验证、不烘焙。',
      `文件写在写文件目录（会话与终端是工作目录）下的 ${FRAMES_DIR}/<videoId>/，名为 composition-<bundleId>-at-<毫秒>ms.png，同一时刻再取时覆盖。`,
      'sheet: true 时另拼一张接触表（composition-<bundleId>-sheet-<首>-<尾>ms-<帧数>.png），看一张图就能查完文字重叠、空画面、上一段残留与元素出画；格子里不写时刻：按 at 给的顺序从左到右排、一行满了换行，对不上时看 sheet.cells（index、row、column、at）。查转场与入场时，在切点前后约 1 秒里密集地取十几帧再拼。',
      '返回 frames（每帧 at、file、实际采样的 sampledSeconds、clamped 与 PNG 的 sha256：两次取同一时刻摘要相同才说明画面是确定的）、尺寸与时长，给了 sheet 时还有 sheet（file、columns、rows、cellWidth、cellHeight、cells）。错误码与 compositions_import 相同，另有 COMPOSITION_SHEET_FAILED（拼表失败，单帧照样写好了）。',
    ].join('\n'),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    effect: 'mutation',
    examples: [
      { title: '导入前看几个时刻', args: { video: 'demo', path: 'graphics/lower-third', at: ['0', '1.2', '3.5'] } },
      { title: '看已经导入的代码包', args: { video: 'demo', assetId: 'asset_01J…', at: ['0.5'] } },
      {
        title: '在 4 秒的切点前后密集取帧拼成接触表',
        args: { video: 'demo', path: 'scenes/act-1', at: ['3.4', '3.6', '3.8', '3.9', '4', '4.1', '4.2', '4.4', '4.6'], sheet: true },
      },
    ],
    surfaces: ['agent', 'cli', 'mcp'],
    positional: 'video',
  },
};

export class CompositionTools implements ToolSet {
  readonly schemas = schemas;
  readonly definitions = DEFINITIONS;
  readonly #deps: CompositionToolsDeps;

  constructor(deps: CompositionToolsDeps) {
    // 目录一致性测试只构造、不调用：依赖用到时才取。
    this.#deps = deps;
  }

  dispatch(name: string, args: unknown, principal: ToolPrincipal): Promise<unknown> {
    switch (name as ToolName) {
      case 'compositions_import':
        return this.#import(args as ImportArgs, principal);
      case 'compositions_preview':
        return this.#preview(args as PreviewArgs, principal);
      case 'compositions_bake':
        return this.#bake(args as BakeArgs, principal);
    }
    throw new ToolError('UNKNOWN_TOOL', `没有这个工具：${name}`);
  }

  async #import(args: ImportArgs, principal: ToolPrincipal) {
    const { scope, compositions } = this.#deps;
    const access = scope.authorize(principal, true);
    let approval: ToolApprovalNote | void = undefined;
    const result = await compositions.import(args, {
      open: () => scope.open(args.video, access),
      importBase: (opened) => scope.importBase(access, opened),
      confirm: async ({ name, place, replace }) => {
        approval = await scope.confirm(access, {
          tool: 'compositions_import',
          video: args.video,
          ...confirmSummary(
            replace
              ? RcAgentTools.replaceCompositionSummary({ name, clip: replace.clip })
              : RcAgentTools.importAssetSummary({ name, place }),
          ),
        });
      },
      apply: (opened, edit) => this.#apply(access, opened, principal, edit),
      submitter: access.submitter,
    });
    return { ...result, ...approvalField(approval) };
  }

  async #preview(args: PreviewArgs, principal: ToolPrincipal) {
    const { scope, compositions } = this.#deps;
    const access = scope.authorize(principal, false);
    const preview = await compositions.preview(args, {
      open: () => scope.open(args.video, access),
      importBase: (opened) => scope.importBase(access, opened),
      framesDir: (opened) => framesDirectory(scope.saveRoot(access, opened), opened.ref.videoId, scope.importBase(access, opened).confine),
    });
    return {
      ...preview,
      note: '帧是代码包自己的画面（透明处保留透明），不是与视频合成后的画面；超过时长的时刻夹到末帧（clamped: true）。',
    };
  }

  /** 补烘（代码包规范 §7.5）：与界面的 `compositions.bake` 同一个服务，起的任务记在调用方名下。 */
  async #bake(args: BakeArgs, principal: ToolPrincipal) {
    const { scope, compositions } = this.#deps;
    const access = scope.authorize(principal, true);
    const approval = await scope.confirm(access, {
      tool: 'compositions_bake',
      video: args.video,
      ...confirmSummary(RcAgentTools.bakeCompositionsSummary({ items: args.items?.join(', ') ?? null })),
    });
    const result = await compositions.bake(
      {
        video: args.video,
        ...(args.items ? { itemIds: args.items } : {}),
        ...(args.bake ? { bake: args.bake } : {}),
        ...(args.commandId ? { commandId: scope.commandId(access, args.commandId) } : {}),
      },
      { open: () => scope.open(args.video, access), submitter: access.submitter },
    );
    const busy = result.skipped.find((s) => s.reason === 'baking')?.jobId;
    return {
      ...result,
      ...approvalField(approval),
      next: result.jobId
        ? 'Bake job submitted. Wait for it with jobs_wait (progress with jobs_inspect); it is done only when state is completed. Then export again. Do not submit it twice.'
        : busy
          ? `Nothing new was queued: clips marked baking are already in bake job ${busy}; wait for it with jobs_wait. See skipped for the rest.`
          : result.skipped.length
            ? 'Nothing was queued: see skipped for why. retimed clips need compositions_import with replace; current clips are already baked.'
            : 'Nothing to bake: every composition clip already has an up-to-date render.',
    };
  }

  /** 提交一笔修改，回执放一张变更卡（与 `edits_apply` 相同）。 */
  async #apply(access: ToolAccess, opened: VideoOpenResult, principal: ToolPrincipal, edit: CompositionEdit): Promise<EditResult> {
    const { videos, scope } = this.#deps;
    const videoId = opened.ref.videoId;
    const result = await videos.apply(
      {
        videoId,
        commandId: scope.commandId(access, edit.commandId),
        expectedRevision: edit.expectedRevision,
        operations: edit.operations as never,
        label: edit.label,
      },
      principal,
      { ...taskOf(access), protections: scope.protections?.(access, videoId) ?? [] },
    );
    scope.recordChange(access, videoChangeOf(videos, opened, result));
    return result;
  }
}

/** 会话的调用带着进行中的任务号（记进事务的来源）；对外服务的没有。 */
function taskOf(access: ToolAccess): { taskId?: string } {
  const taskId = (access as { taskId?: unknown }).taskId;
  return typeof taskId === 'string' ? { taskId } : {};
}
