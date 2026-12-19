// i18n-ignore-file: 给模型的工具说明、错误与下一步
import { z } from 'zod';
import { captionStylePatch } from './caption-style.ts';

/**
 * `edits_apply` 的操作族（命令与协议规范 §4.2）：每个操作的说明、参数的 JSON Schema 与一个最小示例，`edits_ops` 原样列出，
 * `edits_apply` 的说明由这里的说明拼成，两边不会走样。
 *
 * schema 描述的是智能体写的形态（`normalizeOperations` 补成引擎的标准形态之前）：时间写秒数，`sequenceId` 与 `alignment` 可以省略。
 * 字段的取值与适用范围仍由引擎校验，这里只给出形状、取值与说明，`edits_apply` 不按它预先拒绝。
 */

/** 操作族：与命令与协议规范 §4.2 的表同一套分法（只列智能体能用的）。 */
export const OPERATION_FAMILIES = [
  'assets',
  'items',
  'styles',
  'transitions-and-effects',
  'chapters-and-ducking',
  'speech',
  'code',
  'tracks-and-sequences',
  'documents-and-versions',
] as const;
export type OperationFamily = (typeof OPERATION_FAMILIES)[number];

export interface EditOperationSpec {
  type: string;
  family: OperationFamily;
  /** `edits_apply` 说明里的那一（几）行：形态与语义。 */
  doc: readonly string[];
  schema: z.ZodType;
  example: Record<string, unknown>;
}

const idOf = (what: string) => z.string().min(1).describe(what);
const time = z
  .union([
    z.number(),
    z.string(),
    z.object({
      unit: z.enum(['frames', 'seconds']).describe('frames（帧）或 seconds（十进制秒字符串）'),
      value: z.union([z.number(), z.string()]).describe('帧数或秒数'),
    }),
  ])
  .describe('时间：秒数（数字或数字字符串，例如 1.5），也可以写 {"unit":"frames","value":30}');
const seconds = z.union([z.number(), z.string()]).describe('秒数（数字或十进制字符串）');
const nullableNumber = (what: string) => z.number().nullable().optional().describe(`${what}；null 回到缺省`);
const ref = z.string().optional().describe('同一笔修改里后面的操作引用它的名字');
const assetTarget = z
  .union([idOf('素材 ID'), z.object({ assetId: idOf('素材 ID') }), z.object({ ref: z.string().describe('importAsset 的 ref') })])
  .describe('素材：素材 ID、{"assetId"} 或同一笔修改里 importAsset 的 {"ref"}');
const sequenceId = z.string().optional().describe('序列 ID；省略时用根序列');
const timed = {
  sequenceId,
  alignment: z
    .enum(['nearest-frame', 'exact-frame', 'floor-frame', 'ceil-frame'])
    .optional()
    .describe('时间对齐到帧：nearest-frame（缺省）、exact-frame、floor-frame、ceil-frame'),
};

function op(type: string, fields: z.ZodRawShape) {
  return z.object({ type: z.literal(type).describe('操作种类'), ...fields });
}

export const EDIT_OPERATIONS: readonly EditOperationSpec[] = [
  {
    type: 'importAsset',
    family: 'assets',
    doc: [
      '- {"type":"importAsset","path":"素材文件（相对工作目录或绝对路径）","name"?:"素材名","ref"?:"同一笔修改里引用它的名字","storage"?:"linked"|"managed"}：把媒体文件登记为视频的素材。默认 linked：文件留在原处、不复制，视频只记下它在哪里，之后移动或删除这个文件，素材就缺失了；给 "storage":"managed" 才把 bytes 复制进视频目录（用户要求复制进视频，或文件是你生成之后会清理的临时文件时）。',
      '- {"type":"importAsset","artifactId":"sha256:…","name"?,"ref"?}：把生成的产物（jobs_inspect 的 outputs 里的 artifactId）导入为素材，不重新生成；来源记为那次生成，bytes 总是收进视频（managed）。path 与 artifactId 只给一个。',
    ],
    schema: op('importAsset', {
      path: z.string().optional().describe('素材文件：相对工作目录或绝对路径；与 artifactId 只给一个'),
      artifactId: z.string().optional().describe('生成或下载的产物（jobs_inspect 的 outputs 里的 artifactId）；与 path 只给一个'),
      name: z.string().optional().describe('素材名'),
      ref: ref,
      storage: z
        .enum(['linked', 'managed'])
        .optional()
        .describe('linked（缺省，文件留在原处）或 managed（复制进视频目录）；产物总是 managed'),
    }),
    example: { type: 'importAsset', path: 'demo.mp4', ref: 'clip' },
  },
  {
    type: 'collectAssets',
    family: 'assets',
    doc: [
      '- {"type":"collectAssets","assetIds":["素材 ID"]}：把已经链接的素材的 bytes 收进视频目录（linked → managed），素材版本不变；已经在视频里的不做事。',
    ],
    schema: op('collectAssets', {
      assetIds: z.array(idOf('素材 ID')).min(1).describe('要收进视频目录的链接素材'),
    }),
    example: { type: 'collectAssets', assetIds: ['asset_1'] },
  },
  {
    type: 'removeAssets',
    family: 'assets',
    doc: [
      '- {"type":"removeAssets","assetIds":["素材 ID"]}：从视频里删掉没有任何引用的素材（片段与它的预渲染替身、章节缩略图、文档的来源都不再指向它）；还有引用时拒绝（details.usedBy 列出谁在用）。代码包与它烘焙出的预渲染替身成对删除。先用 assets_prune 看哪些能删。',
    ],
    schema: op('removeAssets', {
      assetIds: z.array(idOf('素材 ID')).min(1).describe('要删掉的、没有引用的素材'),
    }),
    example: { type: 'removeAssets', assetIds: ['asset_1'] },
  },
  {
    type: 'addItem',
    family: 'items',
    doc: [
      '- {"type":"addItem","asset":"素材 ID" 或 {"ref":"importAsset 的 ref"},"at"?:秒,"trackId"?,"name"?}：把素材放到时间线上；省略 at 时接在轨道末尾，省略 trackId 时用第一条未锁定的同类轨道（视频、图片放视觉轨，音频放音频轨）。',
    ],
    schema: op('addItem', {
      asset: assetTarget,
      at: time.optional().describe('开始时间；省略时接在轨道末尾'),
      trackId: idOf('轨道 ID').optional().describe('放在哪条轨道；省略时用第一条未锁定的同类轨道'),
      name: z.string().optional().describe('片段名'),
      ...timed,
    }),
    example: { type: 'addItem', asset: { ref: 'clip' }, at: 1 },
  },
  {
    type: 'insertItems',
    family: 'items',
    doc: [
      '- {"type":"insertItems","items":[{"type","trackId"|"trackRef","span":{"fromFrame","durationFrames"},…}]}：按实例的完整字段一次写入一批片段（视频格式规范 §3.4–§3.9 的 SequenceItem，不带 id 与 lineage），时间是整帧、不再量化。用在 addItem 表达不了的字段上：视频的 timeMap（{"kind":"linear","sourceIn":{"ticks","timescale"},"rate":{"num":1,"den":1}}，从原片哪一刻起放）、crop（四边比例）、focalPoint、mode / fit / place、embeddedAudio（{"enabled","volume","fadeIn"?,"fadeOut"?}，淡变与 sourceIn 同样写 {"ticks","timescale"}）；文字实例的 text 与 style（text 也可换成计时读数 counter，或章节文字 chapter：{"field":"title"|"summary"|"number","numberFormat"?:"1"|"01"|"1/N"}，画此刻所在章节的标题、摘要或序号，章节之外不画；一个 chapter 文字从 0 帧铺到片尾就是跟着章节换的小标题，改章节不用动它，三者只给一个）；字幕实例的 documentId（或同一笔 putDocument 的 documentRef）、styleDocumentId、scopeItemIds；内置元素声波 visualizer（{"style"} 必填，缺省跟着整条序列混好的声音动）与进度条 progress（{"style"} 必填），不写 place 时按种类的缺省落位（声波横条贴在画面底部、高为画面的 20%）。视频、图片给 assetRef（{"id","revision"}，revision 取 videos_inspect 素材列表里的 revision）或同一笔 importAsset 的 assetImportRef，二者只给一个；新轨道用同一笔 addTrack 的 trackRef。角色贴纸（会动的卡通角色）是 {"type":"sticker","sticker":{"source":"asset"}} 指向 puppet 素材（.bcpuppet 或 .mavatar 角色包；内置主播的角色包用 hosts_show 取），动作轨（嘴型、点头等，format 为 baocut-puppet-track 的 JSON）给 motionRef 或同一笔 importAsset 的 motionImportRef，motionIn（{"ticks","timescale"}，缺省 0）是实例开头对着动作轨的第几秒；没有动作轨时只做待机动作。字段与重叠由引擎校验。',
    ],
    schema: op('insertItems', {
      items: z
        .array(z.looseObject({ type: z.string().describe('实例种类：video、image、text、caption、sticker、visualizer、progress 等') }))
        .min(1)
        .describe('要写入的实例，字段同视频格式规范的 SequenceItem'),
      sequenceId,
    }),
    example: {
      type: 'insertItems',
      items: [
        {
          type: 'video',
          trackId: 'track_v1',
          assetImportRef: 'clip',
          span: { fromFrame: 30, durationFrames: 90 },
          mode: 'fullscreen',
          fit: 'cover',
          crop: { left: 0.1, top: 0, right: 0.1, bottom: 0 },
          timeMap: { kind: 'linear', sourceIn: { ticks: '12500', timescale: 1000 }, rate: { num: 1, den: 1 } },
          embeddedAudio: { enabled: true, volume: 0.8 },
        },
      ],
    },
  },
  {
    type: 'moveItem',
    family: 'items',
    doc: [
      '- {"type":"moveItem","itemId","at"?:秒,"offset"?:秒,"trackId"?}：移动片段；at 是新的开始时间，offset 是相对移动（可为负），二选一。',
    ],
    schema: op('moveItem', {
      itemId: idOf('片段 ID'),
      at: time.optional().describe('新的开始时间；与 offset 二选一'),
      offset: time.optional().describe('相对移动（可为负）；与 at 二选一'),
      trackId: idOf('轨道 ID').optional().describe('移到哪条轨道；省略时不换轨'),
      ...timed,
    }),
    example: { type: 'moveItem', itemId: 'item_1', at: 5 },
  },
  {
    type: 'arrangeItem',
    family: 'items',
    doc: [
      '- {"type":"arrangeItem","itemId","direction":"forward"|"backward"|"front"|"back"}：调整画面片段的叠放次序（前移一层 / 后移一层 / 移到最前 / 移到最后）。叠放次序就是轨道的上下：与别的片段共用一条轨道时拆到相邻新建的轨道上，独占一条轨道时整条轨道挪位；已经在最前 / 最后时拒绝。',
    ],
    schema: op('arrangeItem', {
      itemId: idOf('片段 ID'),
      direction: z.enum(['forward', 'backward', 'front', 'back']).describe('forward 前移一层、backward 后移一层、front 移到最前、back 移到最后'),
      sequenceId,
    }),
    example: { type: 'arrangeItem', itemId: 'item_1', direction: 'forward' },
  },
  {
    type: 'moveItems',
    family: 'items',
    doc: ['- {"type":"moveItems","moves":[{"itemId","at"?,"offset"?,"trackId"?}]}：一次移动多个片段。'],
    schema: op('moveItems', {
      moves: z
        .array(
          z.object({
            itemId: idOf('片段 ID'),
            at: time.optional().describe('新的开始时间；与 offset 二选一'),
            offset: time.optional().describe('相对移动（可为负）'),
            trackId: idOf('轨道 ID').optional().describe('移到哪条轨道'),
          }),
        )
        .min(1)
        .describe('每个片段怎么移动'),
      ...timed,
    }),
    example: {
      type: 'moveItems',
      moves: [
        { itemId: 'item_1', offset: 2 },
        { itemId: 'item_2', offset: 2 },
      ],
    },
  },
  {
    type: 'trimItem',
    family: 'items',
    doc: ['- {"type":"trimItem","itemId","edge":"start"|"end","at":秒}：裁切片段的开头或结尾，at 是这条边在时间线上的新位置。'],
    schema: op('trimItem', {
      itemId: idOf('片段 ID'),
      edge: z.enum(['start', 'end']).describe('裁哪一边：start（开头）或 end（结尾）'),
      at: time.describe('这条边在时间线上的新位置'),
      ...timed,
    }),
    example: { type: 'trimItem', itemId: 'item_1', edge: 'end', at: 8 },
  },
  {
    type: 'splitItem',
    family: 'items',
    doc: [
      '- {"type":"splitItem","itemId","at":秒}：在时间线上的这个位置把片段一分为二；关键帧按两半各自的窗口分开，裁切时关键帧跟着内容走。',
    ],
    schema: op('splitItem', {
      itemId: idOf('片段 ID'),
      at: time.describe('在时间线上的这个位置拆开'),
      ...timed,
    }),
    example: { type: 'splitItem', itemId: 'item_1', at: 3.5 },
  },
  {
    type: 'joinItems',
    family: 'items',
    doc: [
      '- {"type":"joinItems","itemIds":["片段 ID","片段 ID"],"keep"?:"first"|"second"}：把同一轨道上首尾相接、取自同一素材且源时间连续的两个片段合并回一个（拆分的逆）；关键帧一并拼回。其余设置不一致时失败，details.keys 列出不一致的字段，再用 keep 指明取 itemIds 里第一个还是第二个的设置。',
    ],
    schema: op('joinItems', {
      itemIds: z.array(idOf('片段 ID')).length(2).describe('同一轨道上首尾相接的两个片段'),
      keep: z.enum(['first', 'second']).optional().describe('设置不一致时取 itemIds 里 first（第一个）还是 second（第二个）的'),
    }),
    example: { type: 'joinItems', itemIds: ['item_1', 'item_2'] },
  },
  {
    type: 'deleteItems',
    family: 'items',
    doc: ['- {"type":"deleteItems","itemIds":["..."]}：删除片段（不移动其他片段，留下空隙）。挂在这些片段上的转场一起删掉，列在回执的 removedTransitions。'],
    schema: op('deleteItems', {
      itemIds: z.array(idOf('片段 ID')).min(1).describe('要删的片段（不移动其他片段）'),
      sequenceId,
    }),
    example: { type: 'deleteItems', itemIds: ['item_1'] },
  },
  {
    type: 'removeRange',
    family: 'items',
    doc: [
      '- {"type":"removeRange","from":秒,"to":秒,"trackIds":["..."]}：波纹删除——在列出的轨道上删掉这段时间并让后面的内容前移补上（口播剪掉一句话、一段停顿）。盖住这段时间的视频、音频片段被拆开、删掉中间；文字、图片、字幕片段缩短；之后的片段前移。没列出的轨道不动，所以要连同画面一起动的配音、字幕轨都要列上；列出的轨道或要动的片段锁着时整笔失败（TARGET_LOCKED）。经被拆片段投影的字幕跟着走。',
    ],
    schema: op('removeRange', {
      from: time.describe('起点'),
      to: time.describe('终点'),
      trackIds: z.array(idOf('轨道 ID')).min(1).describe('在哪些轨道上删并前移；要一起动的配音、字幕轨都要列上'),
      ...timed,
    }),
    example: { type: 'removeRange', from: 12, to: 15.5, trackIds: ['track_v1', 'track_a1'] },
  },
  {
    type: 'insertRange',
    family: 'items',
    doc: [
      '- {"type":"insertRange","at":秒,"duration":秒,"trackIds":["..."],"straddle"?}：波纹插入——removeRange 的反向：在列出的轨道上从 at 起空出 duration，起点不早于 at 的片段整体后移（给一段画面、一句旁白腾地方）。跨在 at 上的片段缺省在 at 拆开、右段后移（straddle:"split"）；"stay" 让它原地不动（铺底音乐、贯穿的标题）。到序列末尾的片段总是不动。没列出的轨道与章节不动，章节要跟着挪就在同一笔里另写 upsertChapter；列出的轨道或要动的片段锁着时整笔失败（TARGET_LOCKED）；不再相接的转场删掉，列在回执的 removedTransitions。',
    ],
    schema: op('insertRange', {
      at: time.describe('从哪一刻起空出'),
      duration: time.describe('空出多长'),
      trackIds: z.array(idOf('轨道 ID')).min(1).describe('在哪些轨道上后移；要一起动的配音、字幕轨都要列上'),
      straddle: z.enum(['split', 'stay']).optional().describe('跨在 at 上的片段：split（缺省）拆开、右段后移；stay 原地不动'),
      ...timed,
    }),
    example: { type: 'insertRange', at: 30, duration: 4, trackIds: ['track_v1', 'track_a1'] },
  },
  {
    type: 'linkItems',
    family: 'items',
    doc: [
      '- {"type":"linkItems","itemIds":["片段 ID"],"kind":"recording","recording"?:{"documentId"}|{"ref"}}：把同一次录制的屏幕、摄像头与声音片段（同一条序列上的视频与音频片段，都还不在别的组里）登记成一个联动组；recording 是这一组来自的录制清单（kind recording 的文档，或同一笔 putDocument 的 ref）。登记之后 moveItem、moveItems、trimItem、splitItem、setSpeed 指到一个成员就整组进行，removeRange、insertRange 与剪口也带上没列出轨道上的成员，各成员在同一时刻对着同一录制时刻；拆分出来的右半登记成新组。外观（位置、大小、遮罩、音量）只改指到的那个。删整组要在 deleteItems 里列出全部成员。单独改一个成员的时间（joinItems 合并成员、replaceItemAsset 给新的 timeMap）失败（details.rule: link-group）：先 unlinkItems，或用 syncLinkedItem 校正。任一成员或它的轨道锁着时整笔失败（TARGET_LOCKED，details.itemId 指出是哪个成员）。',
    ],
    schema: op('linkItems', {
      itemIds: z.array(idOf('片段 ID')).min(1).describe('同一次录制的视频与音频片段'),
      kind: z.literal('recording').describe('recording'),
      recording: z
        .union([z.object({ documentId: idOf('录制清单的文档 ID') }), z.object({ ref: z.string().describe('同一笔 putDocument 的 ref') })])
        .optional()
        .describe('这一组来自的录制清单'),
      sequenceId,
    }),
    example: { type: 'linkItems', itemIds: ['item_screen', 'item_camera', 'item_mic'], kind: 'recording', recording: { documentId: 'doc_recording' } },
  },
  {
    type: 'unlinkItems',
    family: 'items',
    doc: ['- {"type":"unlinkItems","groupId":"联动组 ID"}：解组：删掉登记，清掉成员的 linkGroupId，之后各自编辑。组 ID 是片段的 linkGroupId。'],
    schema: op('unlinkItems', {
      groupId: idOf('联动组 ID（片段的 linkGroupId）'),
      sequenceId,
    }),
    example: { type: 'unlinkItems', groupId: 'lg_1' },
  },
  {
    type: 'syncLinkedItem',
    family: 'items',
    doc: [
      '- {"type":"syncLinkedItem","itemId","offset":秒}：同步校正：联动组里一个成员（例如对不上口型的麦克风）的源起点加上 offset（可为负，正数让它播得更靠后的内容），位置与长度不变，其余成员不动；之后的整组编辑保留这个校正。不在组里时失败；超出素材时 SOURCE_TIME_OUT_OF_RANGE。',
    ],
    schema: op('syncLinkedItem', {
      itemId: idOf('联动组里的片段 ID'),
      offset: seconds.describe('源起点加上多少秒（可为负）'),
      sequenceId,
    }),
    example: { type: 'syncLinkedItem', itemId: 'item_mic', offset: 0.04 },
  },
  {
    type: 'duplicateLinkGroup',
    family: 'items',
    doc: [
      '- {"type":"duplicateLinkGroup","groupId":"联动组 ID","at":秒}：复制整个联动组：成员复制成新的片段、登记成新的组（同一份录制清单），最早的成员从 at 开始，屏幕取景（放大与光标）文档一并复制成新文档；之后两组各改各的。新的片段与取景文档列在回执的 createdIds，新组的 ID 是它们的 linkGroupId。',
    ],
    schema: op('duplicateLinkGroup', {
      groupId: idOf('联动组 ID（片段的 linkGroupId）'),
      at: time.describe('复制出来的最早的成员从哪一刻开始'),
      ...timed,
    }),
    example: { type: 'duplicateLinkGroup', groupId: 'lg_1', at: 60 },
  },
  {
    type: 'updateItem',
    family: 'items',
    doc: [
      '- {"type":"updateItem","itemId","name"?,"enabled"?,"locked"?,"followPolicy"?}：改片段的名字（空字符串清掉）、启用、锁定与跟随策略。followPolicy 整个替换：{"kind":"follow-cuts"}（新建片段的缺省，跟着剪口移动、缩短）、{"kind":"sequence-fixed"}（固定在时间线的时刻上，剪口不动它）或 {"kind":"item-local","itemId":"目标片段 ID"}（保持相对那个片段的位置：目标移动、拆开、修剪起点时跟着动，目标删掉时一起删，回执的 removedWithTarget）。按词跟随的 speech-anchor 求不出位置时片段留在原处，列在回执的 orphanedAnchors。',
    ],
    schema: op('updateItem', {
      itemId: idOf('片段 ID'),
      name: z.string().optional().describe('片段名；空字符串清掉'),
      enabled: z.boolean().optional().describe('启用'),
      locked: z.boolean().optional().describe('锁定'),
      followPolicy: z
        .object({
          kind: z.enum(['follow-cuts', 'sequence-fixed', 'item-local']).describe('follow-cuts、sequence-fixed 或 item-local'),
          itemId: idOf('item-local 时跟随的目标片段').optional(),
        })
        .optional()
        .describe('跟随策略，整个替换'),
      sequenceId,
    }),
    example: { type: 'updateItem', itemId: 'item_1', followPolicy: { kind: 'sequence-fixed' } },
  },
  {
    type: 'replaceItemAsset',
    family: 'items',
    doc: [
      '- {"type":"replaceItemAsset","itemId","assetRef"?:{"id","revision"},"assetImportRef"?,"timeMap"?}：原地换一个视频、图片、音频片段或素材贴纸的素材：片段 ID、轨道、起点与长度、位置与裁剪、效果、遮罩、关键帧、声音、名字与跟随都不变，转场、字幕的 scopeItemIds 与闪避规则照样指着它。assetRef（revision 取 videos_inspect 素材列表里的 revision）与同一笔 importAsset 的 assetImportRef 只给一个。种类：视频片段换视频，图片换图片，音频换音频或视频；素材贴纸换图片、Lottie 或角色包，角色贴纸换上一条动作轨时只换它的 motionRef（重新配音后换动作轨用这个，角色不动），贴纸没有 timeMap。timeMap 给了就整个替换（写法同 insertItems，例如从新素材 0 秒起放），省略是不改；图片没有 timeMap。新素材盖不住片段取用的源区间时以 SOURCE_TIME_OUT_OF_RANGE 拒绝，不截短、不推开别人：新素材更短时同一笔里先 trimItem 收短，或给从 0 起的 timeMap。新素材的余量不够的两侧转场会被去掉，列在回执的 removedTransitions；回执的 impact.assetSwaps 列出前后的素材版本。一次换一个片段，多个片段写多条。',
    ],
    schema: op('replaceItemAsset', {
      itemId: idOf('要换素材的视频、图片、音频片段或素材贴纸'),
      assetRef: z
        .object({ id: idOf('素材 ID'), revision: z.string().describe('素材版本') })
        .optional()
        .describe('换上的已有素材版本；与 assetImportRef 只给一个'),
      assetImportRef: z.string().optional().describe('同一笔修改里 importAsset 的 ref，取那个素材的当前版本；与 assetRef 只给一个'),
      timeMap: z
        .looseObject({ kind: z.enum(['linear', 'hold']).describe('linear（从 sourceIn 起按 rate 放）或 hold（停在 sourceAt）') })
        .optional()
        .describe('整个替换时间映射，写法同 insertItems 的 timeMap；省略是不改，图片与贴纸不能给'),
      sequenceId,
    }),
    example: {
      type: 'replaceItemAsset',
      itemId: 'item_1',
      assetImportRef: 'take2',
      timeMap: { kind: 'linear', sourceIn: { ticks: '0', timescale: 1000 }, rate: { num: 1, den: 1 } },
    },
  },
  {
    type: 'setSpeed',
    family: 'items',
    doc: [
      '- {"type":"setSpeed","itemId","rate":{"num":3,"den":2}}：视频、音频恒定变速（0.1–20 倍，分数须约分）；取用的素材范围不变，长度随之变化，盖住后面的片段时失败。',
    ],
    schema: op('setSpeed', {
      itemId: idOf('视频或音频片段 ID'),
      rate: z
        .object({ num: z.number().int().positive().describe('分子'), den: z.number().int().positive().describe('分母') })
        .describe('速率（约分过的分数），0.1–20 倍'),
      sequenceId,
    }),
    example: { type: 'setSpeed', itemId: 'item_1', rate: { num: 3, den: 2 } },
  },
  {
    type: 'setTransform',
    family: 'styles',
    doc: [
      '- {"type":"setTransform","itemId","x"?,"y"?,"w"?,"scale"?,"scaleY"?,"rot"?,"flipX"?,"flipY"?}：改画面上的摆法，按画幅的百分比：x、y 是框中心（0–100，50 为正中，向右、向下增大），w 是框宽占画幅宽的百分比，高按内容的宽高比推出；scale 等比缩放、scaleY 再乘在高上，rot 是绕中心顺时针的角度。只改给出的字段，给 null 回到按种类的缺省。铺满画布（mode 为 fullscreen）的视频与图片不看 x、y、w 与缩放，只看旋转与镜像；要让它们按位置摆放，先用 setStyle 把 mode 改成 pip。改画布尺寸时片段跟着画布走。字幕与音频没有。',
    ],
    schema: op('setTransform', {
      itemId: idOf('画面片段 ID'),
      x: nullableNumber('框中心的横向位置（画幅宽的百分比，50 为正中）'),
      y: nullableNumber('框中心的纵向位置（画幅高的百分比）'),
      w: nullableNumber('框宽占画幅宽的百分比'),
      scale: nullableNumber('等比缩放'),
      scaleY: nullableNumber('再乘在高上的缩放'),
      rot: nullableNumber('绕中心顺时针的角度'),
      flipX: z.boolean().optional().describe('水平镜像'),
      flipY: z.boolean().optional().describe('垂直镜像'),
      sequenceId,
    }),
    example: { type: 'setTransform', itemId: 'item_1', x: 75, y: 25, w: 30 },
  },
  {
    type: 'setStyle',
    family: 'styles',
    doc: [
      '- {"type":"setStyle","itemId","mode"?:"fullscreen"|"pip","fit"?:"cover"|"contain","bg"?:"blur"|"black"|"#RRGGBB","opacity"?,"radius"?,"mask"?:{"shape":"ellipse","feather"?},"crop"?:{"left","top","right","bottom"},"focalPoint"?:{"x","y","zoom"?},"panels"?:[{"rect":{"x","y","w","h"},"focalPoint":{"x","y","zoom"?}}],"screenView"?:{"documentId"},"style"?:{…},"verticalAlign"?:"top"|"center"|"bottom"}：改片段的外观，只改给出的字段，给 null 回到缺省。mode 只用于视频、图片、素材贴纸、占位框与白板：fullscreen 铺满画布（画中画的位置与宽保留，切回 pip 时还原），pip 按 setTransform 的位置与宽摆放，缺省为 pip；fit 是铺满时裁切（cover）还是留边（contain），bg 是留边的底。opacity 在 0 到 1；radius 是圆角，按 540 短边下的像素；mask 的 feather 不小于 0；crop 每边是 0 到 1 的比例，左右、上下之和小于 1，只用于视频与图片；focalPoint 是 cover 裁掉多余部分时留哪一段（x、y 在 0 到 1，0 贴左 / 上，0.5 居中，1 贴右 / 下），源画面不裁，换画幅时还在；zoom 是在刚好铺满之上再放大多少（1 到 4，缺省 1），源上 x、y 那一点在画面上不动、围着它放大；只用于视频与图片。panels 把全屏 cover 的视频分成 2 到 4 格（rect 是画面的百分比，不重叠；上下两格是 {x:0,y:0,w:100,h:50} 与 {x:0,y:50,w:100,h:50}），每格各按自己的 focalPoint 铺满这一格，有 panels 时片段的 focalPoint 不起作用；数组整份替换，null 换回一人；mode 或 fit 改得不再是全屏 cover 时格子跟着去掉。screenView 只用于屏幕录制的视频片段，引用一份屏幕取景文档（kind screen-view，录屏时的放大与光标），文档必须是给这段画面写的，有 panels 的视频不能有，null 去掉。style 与 verticalAlign 只用于文字片段；字幕的位置与样式用 setCaptionStyle。',
    ],
    schema: op('setStyle', {
      itemId: idOf('画面片段 ID'),
      mode: z.enum(['fullscreen', 'pip']).nullable().optional().describe('fullscreen（铺满画布）或 pip（画中画）'),
      fit: z.enum(['cover', 'contain']).nullable().optional().describe('铺满时 cover（裁切）或 contain（留边）'),
      bg: z.string().nullable().optional().describe('留边的底：blur、black 或 #RRGGBB'),
      opacity: nullableNumber('不透明度，0 到 1'),
      radius: nullableNumber('圆角，540 短边下的像素'),
      mask: z
        .object({ shape: z.literal('ellipse').describe('ellipse'), feather: z.number().optional().describe('羽化，不小于 0') })
        .nullable()
        .optional()
        .describe('遮罩'),
      crop: z
        .object({
          left: z.number().describe('左边裁掉的比例'),
          top: z.number().describe('上边裁掉的比例'),
          right: z.number().describe('右边裁掉的比例'),
          bottom: z.number().describe('下边裁掉的比例'),
        })
        .nullable()
        .optional()
        .describe('裁剪（视频与图片），每边 0 到 1'),
      focalPoint: z
        .object({
          x: z.number().describe('0 贴左、0.5 居中、1 贴右'),
          y: z.number().describe('0 贴上、0.5 居中、1 贴下'),
          zoom: z.number().optional().describe('在刚好铺满之上再放大多少，1 到 4，缺省 1；围着取景点放大'),
        })
        .nullable()
        .optional()
        .describe('取景点（视频与图片）：cover 留下哪一段'),
      panels: z
        .array(
          z.object({
            rect: z
              .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
              .describe('这一格在画面上的矩形：左上角与宽高，画面的百分比'),
            focalPoint: z
              .object({ x: z.number(), y: z.number(), zoom: z.number().optional() })
              .describe('这一格的取景点与放大，同 focalPoint，只是铺满指铺满这一格'),
          }),
        )
        .nullable()
        .optional()
        .describe('分屏（只用于全屏 cover 的视频）：2 到 4 格，不重叠；整份替换，null 去掉换回一人'),
      screenView: z
        .object({ documentId: idOf('屏幕取景文档 ID') })
        .nullable()
        .optional()
        .describe('屏幕录制的视频片段的取景（放大与光标）；null 去掉'),
      style: z.record(z.string(), z.unknown()).nullable().optional().describe('文字样式对象（只用于文字片段）'),
      verticalAlign: z.enum(['top', 'center', 'bottom']).nullable().optional().describe('文字的垂直对齐：top、center、bottom'),
      sequenceId,
    }),
    example: { type: 'setStyle', itemId: 'item_1', mode: 'pip', opacity: 0.8 },
  },
  {
    type: 'setText',
    family: 'styles',
    doc: [
      '- {"type":"setText","itemId","text"}、{"type":"setText","itemId","counter":{"mode":"countdown"|"countup","format"?:"s"|"mm:ss"|"hh:mm:ss"}} 或 {"type":"setText","itemId","chapter":{"field":"title"|"summary"|"number","numberFormat"?:"1"|"01"|"1/N"}}：改文字片段的文字，或改成计时读数、章节文字；三者只给一个，给了的替换另外两个。章节文字每一帧画此刻所在章节的标题、摘要或序号（numberFormat 只用于 number：1、01 补零、1/N 带总章数），不在章节里或章节没有摘要时不画；章节增删改后自动跟着变。计时读数与章节文字不能用 typewriter、riseWords 入场。',
    ],
    schema: op('setText', {
      itemId: idOf('文字片段 ID'),
      text: z.string().optional().describe('新的文字；与 counter、chapter 只给一个'),
      counter: z
        .object({
          mode: z.enum(['countdown', 'countup']).describe('countdown（倒计时）或 countup（正计时）'),
          format: z.enum(['s', 'mm:ss', 'hh:mm:ss']).optional().describe('s、mm:ss 或 hh:mm:ss'),
        })
        .optional()
        .describe('改成计时读数；与 text、chapter 只给一个'),
      chapter: z
        .object({
          field: z.enum(['title', 'summary', 'number']).describe('title（章节标题）、summary（章节摘要）或 number（第几章）'),
          numberFormat: z.enum(['1', '01', '1/N']).optional().describe('只用于 number：1（缺省）、01（补零到两位）、1/N（第几章/共几章）'),
        })
        .optional()
        .describe('改成章节文字：画此刻所在章节的标题、摘要或序号；与 text、counter 只给一个'),
      sequenceId,
    }),
    example: { type: 'setText', itemId: 'item_1', text: '第一章' },
  },
  {
    type: 'setCaptionStyle',
    family: 'styles',
    doc: [
      '- {"type":"setCaptionStyle","itemId","style"?:{"y"?,"verticalAlign"?,"x"?,"width"?,"fontSize"?,"fontWeight"?,"fontFamily"?,"fontColor"?,"textAlign"?,"alignWithinWrap"?,"lineHeight"?,"letterSpacing"?,"punct"?,"textOutline"?:{"on","color"?,"width"?},"dropShadow"?:{"on"},"background"?,"backgroundColor"?,"order"?:"trans"|"orig","gap"?,"origStyle"?:{…}|null,"transStyle"?:{…}|null,"wordAnimation"?:{"catalogId":"none"|"colourHighlight","active"?:{"color"}},"textMotion"?:{"karaoke":{"color","unit"?:"grapheme"|"word","guide"?,"nextLine"?}|null}},"styleDocumentId"?,"styleDocument"?:{"ref"}}：改字幕实例的位置与样式，三者只给一个；只在用户要求时用，缺省样式（包括逗号、句号、分号换成空格的标点设置）不是错误，不要自己改。style 只给要改的键（与 captions_create 的 style 相同，都是字幕样式文档里的键）：y 是画面高度的百分比（0 顶、100 底，缺省 86），verticalAlign 说字幕块哪条边落在 y 上（top / center / bottom，缺省 center），x 是块中心、width 是折行宽度，都按画面宽度的百分比（缺省 50、80），fontSize 按 540 短边下的像素（缺省 30），textOutline / dropShadow / background 开关描边、投影与底板；textAlign 是各行的对齐，配 alignWithinWrap: true 时长短句都贴住折行区域的同一条边（左边在 x − width/2），lineHeight 是字号的倍数，punct: false 照原文画标点，fontWeight 低于 700 时一并去掉粗体。双语的原文、译文两行共用这份样式，按比例画（fontSize 30 时原文 20、译文 32）：order 定上下次序（trans 译文在上，缺省；orig 原文在上），gap 是两行的距离（540 短边下的像素，缺省 6）；一行要不同的字号、字重、字体、字色、行高、字距、描边、投影或底板时写进它的 origStyle / transStyle（只给要不同的键，fontSize 写了就不跟比例），x、y 一起给时这一行离开两行的堆栈、单独摆到那里（x 是它的中心，verticalAlign 说哪条边落在 y 上），另一行留在根上的 y；null 去掉这一行的全部覆盖。根上改这几样外观时两行覆盖里的同名键一起去掉，两行都按新值画。当前词效果：默认样式把念到的词染成青绿色（#18E1D6），wordAnimation 的 catalogId 写 none 不高亮，写 colourHighlight 配 active.color 换成这一期的颜色；textMotion.karaoke 开 KTV 扫色，念到哪里哪里从 fontColor 变成 karaoke.color（unit: word 整词变色），同时当前词换成 none，原有的入场、出场保留，null 去掉扫色；两者都只在带词时间的字幕上起作用，双语的译文行借原文的词时间一起扫。实例有样式文档时合进那一份、写一个新版本，共用它的字幕层（双语的两层）一起变；没有时以默认样式为底新建一份，序列上其余还没有样式的字幕一起挂上。styleDocumentId 换用视频里一份已有的字幕样式（kind caption-style）；styleDocument 的 ref 指同一笔里 putDocument 新建的样式（比如照 library_show 的 captionStyle 写的）。只用于字幕；文字片段用 setStyle。',
    ],
    schema: op('setCaptionStyle', {
      itemId: idOf('字幕实例 ID'),
      style: captionStylePatch.optional().describe('只给要改的样式键；与 styleDocumentId、styleDocument 只给一个'),
      styleDocumentId: idOf('换用的字幕样式文档 ID（kind caption-style）').optional(),
      styleDocument: z
        .object({ ref: z.string().describe('同一笔里 putDocument 的 ref') })
        .optional()
        .describe('换用同一笔里新建的字幕样式'),
      sequenceId,
    }),
    example: { type: 'setCaptionStyle', itemId: 'item_caption_1', style: { y: 78, verticalAlign: 'bottom', background: true } },
  },
  {
    type: 'setAudioMix',
    family: 'styles',
    doc: [
      '- {"type":"setAudioMix","itemId","muted"?,"volume"?,"fadeIn"?:秒,"fadeOut"?:秒}：改音频、视频或有声合成的声音；volume 是线性倍数，在 0 到 4，1 为原音量（0.5 约 -6 dB，2 约 +6 dB）；淡变 0 表示去掉。',
    ],
    schema: op('setAudioMix', {
      itemId: idOf('音频、视频或有声合成片段 ID'),
      muted: z.boolean().optional().describe('静音'),
      volume: z.number().min(0).max(4).optional().describe('线性倍数，0 到 4，1 为原音量'),
      fadeIn: seconds.optional().describe('淡入（秒），0 去掉'),
      fadeOut: seconds.optional().describe('淡出（秒），0 去掉'),
      sequenceId,
    }),
    example: { type: 'setAudioMix', itemId: 'item_1', volume: 0.5, fadeOut: 1 },
  },
  {
    type: 'setTransition',
    family: 'transitions-and-effects',
    doc: [
      '- {"type":"setTransition","leftItemId"?,"rightItemId"?,"kind","params"?,"duration"?:秒,"easing"?,"placement"?,"audioCrossfade"?}：设置转场。两个 ID 都给是同一轨道上首尾相接的两个画面片段之间；只给 rightItemId 是这个片段的入场，只给 leftItemId 是出场。kind：dissolve（溶解）、wipe（擦除）、slide（滑入）、zoom（缩放）、iris（圆形展开），不带 params，单侧两侧都可以；dip-to-color（params {"color":"#RRGGBB"}）与 push（params {"direction":"left"|"right"|"up"|"down"}）只用于两侧。easing：linear、ease-in、ease-out、ease-in-out；placement：center（默认）、start-at-cut、end-at-cut。同一条边上原有的转场被替换。两侧转场必须给 duration，不超过 10 秒；素材在剪切点两侧余量（handles）不够时失败（TRANSITION_HANDLES_INSUFFICIENT，details 给出缺几帧），先裁短片段或缩短转场。单侧转场只能居中、不能交叉淡化声音，duration 在 0.1–2 秒，不给时 0.5 秒；片段变短时生效的长度缩到片段长度的一半，回执的 shortenedTransitions 列出。之后移动、裁切、删除让转场不再成立时，引擎删掉它并在回执的 removedTransitions 里说明原因。',
    ],
    schema: op('setTransition', {
      leftItemId: idOf('左边（出场）的片段').optional(),
      rightItemId: idOf('右边（入场）的片段').optional(),
      kind: z
        .enum(['dissolve', 'wipe', 'slide', 'zoom', 'iris', 'dip-to-color', 'push'])
        .describe('dissolve、wipe、slide、zoom、iris；dip-to-color 与 push 只用于两侧'),
      params: z.record(z.string(), z.unknown()).optional().describe('dip-to-color 的 {"color"}、push 的 {"direction"}'),
      duration: time.optional().describe('长度；两侧转场必须给，不超过 10 秒'),
      easing: z.enum(['linear', 'ease-in', 'ease-out', 'ease-in-out']).optional().describe('linear、ease-in、ease-out、ease-in-out'),
      placement: z.enum(['center', 'start-at-cut', 'end-at-cut']).optional().describe('center（缺省）、start-at-cut、end-at-cut'),
      audioCrossfade: z.boolean().optional().describe('同时交叉淡化声音（只用于两侧）'),
      ...timed,
    }),
    example: { type: 'setTransition', leftItemId: 'item_1', rightItemId: 'item_2', kind: 'dissolve', duration: 0.5 },
  },
  {
    type: 'removeTransition',
    family: 'transitions-and-effects',
    doc: ['- {"type":"removeTransition","transitionId"}：删除转场。'],
    schema: op('removeTransition', {
      transitionId: idOf('转场 ID'),
      sequenceId,
    }),
    example: { type: 'removeTransition', transitionId: 'transition_1' },
  },
  {
    type: 'setEffects',
    family: 'transitions-and-effects',
    doc: [
      '- {"type":"setEffects","itemId","fx":{…}|null}：整个替换视频、图片、贴纸、占位框、白板或合成片段的效果（fx），给 null 去掉；没写的字段不生效，保留已有的要一起带上。字段：brightness、exposure、contrast、saturation、temperature、hue（-1 到 1，0 为不变；hue 乘 180 度）；grayscale、sharpen、noise、vignette（0 到 1）；blur（0–100）；filterPreset（none、calm1、calm2、calm3、clean1–3、cottage1–3、peckham1–3）；effectPreset（none、invert、night_vision、thermal_vision、old、polaroid、filmic、snowy、box_blur、bokeh_blur）与 effectIntensity（0 到 1）；shadow {"offsetX","offsetY","blur","color","opacity"}；stroke {"width","color"}。长度都按 540 短边下的像素。',
    ],
    schema: op('setEffects', {
      itemId: idOf('画面片段 ID'),
      fx: z.record(z.string(), z.unknown()).nullable().describe('整个替换的效果对象；null 去掉'),
      sequenceId,
    }),
    example: { type: 'setEffects', itemId: 'item_1', fx: { brightness: 0.1, saturation: -0.2 } },
  },
  {
    type: 'setChapters',
    family: 'chapters-and-ducking',
    doc: [
      '- {"type":"setChapters","chapters":[{"chapterId"?,"at":秒,"title","summary"?,"thumbnail"?:"图片素材 ID"}]}：整个替换章节列表（按时间严格递增，第一章通常在 0）。章节固定在时间线的时刻上，不跟着片段移动；剪口（addCuts、restoreCut）例外，章节跟着内容走。',
    ],
    schema: op('setChapters', {
      chapters: z
        .array(
          z.object({
            chapterId: idOf('沿用的章节 ID').optional(),
            at: time.describe('章节开始的时间'),
            title: z.string().describe('标题'),
            summary: z.string().optional().describe('摘要'),
            thumbnail: idOf('缩略图的图片素材 ID').optional(),
          }),
        )
        .describe('整份章节列表，按时间严格递增'),
      ...timed,
    }),
    example: {
      type: 'setChapters',
      chapters: [
        { at: 0, title: '开场' },
        { at: 42, title: '演示' },
      ],
    },
  },
  {
    type: 'upsertChapter',
    family: 'chapters-and-ducking',
    doc: [
      '- {"type":"upsertChapter","chapterId"?,"at"?:秒,"title"?,"summary"?,"thumbnail"?}：新建一章（不给 chapterId，须给 at 与 title）或修改一章；summary、thumbnail 给 null 去掉。',
    ],
    schema: op('upsertChapter', {
      chapterId: idOf('要改的章节；不给时新建').optional(),
      at: time.optional().describe('章节开始的时间；新建时必须给'),
      title: z.string().optional().describe('标题；新建时必须给'),
      summary: z.string().nullable().optional().describe('摘要；null 去掉'),
      thumbnail: idOf('缩略图的图片素材 ID').nullable().optional(),
      ...timed,
    }),
    example: { type: 'upsertChapter', at: 90, title: '总结' },
  },
  {
    type: 'removeChapter',
    family: 'chapters-and-ducking',
    doc: ['- {"type":"removeChapter","chapterId"}：删除一章。'],
    schema: op('removeChapter', {
      chapterId: idOf('章节 ID'),
      sequenceId,
    }),
    example: { type: 'removeChapter', chapterId: 'chapter_1' },
  },
  {
    type: 'setDucking',
    family: 'chapters-and-ducking',
    doc: [
      '- {"type":"setDucking","ruleId"?,"trigger":{"kind":"items","trackIds"?,"itemIds"?} 或 {"kind":"speech"},"target":{"trackIds"?,"itemIds"?},"depth"?,"attack"?:秒,"release"?:秒,"enabled"?,"name"?}：闪避，例如人声响起时把背景音乐压低。trigger 的 items 是这些轨道与片段发声时；speech 是有人说话时：按视频里转写文稿的词时间（剪掉的词不算），预览与导出都按它压低；视频没有带时间的文稿时不压低，导出警告 DUCK_NO_SPEECH。不给 ruleId 时新建（须给 trigger 与 target），给了只改给出的字段。depth 是压低的 dB，在 0–60，默认 10；attack 默认 0.02 秒、release 默认 0.35 秒。触发组与目标组不能重叠。',
    ],
    schema: op('setDucking', {
      ruleId: idOf('要改的规则；不给时新建').optional(),
      trigger: z
        .object({
          kind: z.enum(['items', 'speech']).describe('items（这些轨道与片段发声时）或 speech（有人说话时）'),
          trackIds: z.array(z.string()).optional().describe('items 的轨道'),
          itemIds: z.array(z.string()).optional().describe('items 的片段'),
        })
        .optional()
        .describe('什么时候压低；新建时必须给'),
      target: z
        .object({
          trackIds: z.array(z.string()).optional().describe('被压低的轨道'),
          itemIds: z.array(z.string()).optional().describe('被压低的片段'),
        })
        .optional()
        .describe('压低谁；新建时必须给'),
      depth: z.number().min(0).max(60).optional().describe('压低的 dB，缺省 10'),
      attack: seconds.optional().describe('压下去的时间（秒），缺省 0.02'),
      release: seconds.optional().describe('恢复的时间（秒），缺省 0.35'),
      enabled: z.boolean().optional().describe('启用'),
      name: z.string().optional().describe('规则名'),
      sequenceId,
    }),
    example: {
      type: 'setDucking',
      trigger: { kind: 'items', trackIds: ['track_voice'] },
      target: { trackIds: ['track_music'] },
      depth: 12,
    },
  },
  {
    type: 'removeDucking',
    family: 'chapters-and-ducking',
    doc: ['- {"type":"removeDucking","ruleId"}：删除闪避规则。'],
    schema: op('removeDucking', {
      ruleId: idOf('规则 ID'),
      sequenceId,
    }),
    example: { type: 'removeDucking', ruleId: 'duck_1' },
  },
  {
    type: 'addCuts',
    family: 'speech',
    doc: [
      '- {"type":"addCuts","assetId":"被剪的素材 ID","cuts":[{"from":秒,"to":秒,"ref"?:"建议 ID"}]}：口播剪辑——在这个素材的剪口集合里记下删掉的源区间（素材自己的时钟上的秒，不是时间线上的秒），并按剪口重排：播放这个素材的视频、音频片段在剪口处拆开、删掉中间，它们所在轨道上之后的内容前移；其他轨道上跟随剪口（followPolicy 为 follow-cuts，新建片段的缺省；要固定在时间线上先用 updateItem 改成 sequence-fixed）的片段一起移动、缩短，整个落在剪掉范围里的删掉（回执的 removedByCuts）；章节跟着内容前移，落在剪掉范围里的回到剪口处，整章都剪掉的删掉。与已有剪口间隔不超过 0.02 秒的合并。剪口集合的文档列在视频的 documents 里（kind 为 cut-set）。',
    ],
    schema: op('addCuts', {
      assetId: idOf('被剪的素材 ID'),
      cuts: z
        .array(
          z.object({
            from: seconds.describe('素材时钟上的起点（秒，不是时间线上的秒）'),
            to: seconds.describe('素材时钟上的终点（秒）'),
            ref: idOf('出处：剪辑建议的 ID').optional(),
          }),
        )
        .min(1)
        .describe('删掉的源区间'),
      sequenceId,
    }),
    example: { type: 'addCuts', assetId: 'asset_1', cuts: [{ from: 3.2, to: 4.1 }] },
  },
  {
    type: 'restoreCut',
    family: 'speech',
    doc: [
      '- {"type":"restoreCut","assetId":"素材 ID","cutId":"剪口 ID"}：恢复一个剪口，把删掉的部分放回接缝处、之后的内容与章节后移（正在接缝上的章不动）；找不到接缝时只从剪口集合里去掉（回执的 cutsNotRelaid）。',
    ],
    schema: op('restoreCut', {
      assetId: idOf('素材 ID'),
      cutId: idOf('剪口 ID'),
      sequenceId,
    }),
    example: { type: 'restoreCut', assetId: 'asset_1', cutId: 'cut_1' },
  },
  {
    type: 'proposeCuts',
    family: 'speech',
    doc: [
      '- {"type":"proposeCuts","assetId":"素材 ID","speechDocumentId"?,"detect"?:{"pauses"?,"fillers"?,"minPause"?:秒,"compressTo"?:秒,"maxGap"?:秒,"fillerLanguage"?:"auto"|"en"|"zh","customFillers"?:["词"],"trimChapterStarts"?}}：按这个素材的转写检测口癖（嗯、呃、um 等，含「就是」「you know」这类只在断句处算的软口癖）与长停顿（缺省 0.8 秒以上、3 秒以下的停顿压缩到 0.3 秒，句末多留 0.1 秒），写成剪辑提案：视频的 documents 里 kind 为 editorial-proposal 的文档（每个素材一份，再提出时整份替换）。不改时间线；已经剪掉的不再提出；素材有几份转写时用 speechDocumentId 指明。用 documents_read 读提案：suggestions 每条有 id、kind（filler 或 pause）、源区间 t0/t1（按 timescale 的刻度）、text、reason 与 status。不检测重复的句子。',
    ],
    schema: op('proposeCuts', {
      assetId: idOf('素材 ID'),
      speechDocumentId: idOf('用哪份转写；素材有几份时指明').optional(),
      detect: z
        .object({
          pauses: z.boolean().optional().describe('检测长停顿，缺省 true'),
          fillers: z.boolean().optional().describe('检测口癖，缺省 true'),
          minPause: seconds.optional().describe('最短的停顿（秒），缺省 0.8'),
          compressTo: seconds.optional().describe('停顿压缩到（秒），缺省 0.3'),
          maxGap: seconds.optional().describe('更长的不算停顿（秒），缺省 3'),
          fillerLanguage: z.enum(['auto', 'en', 'zh']).optional().describe('口癖表：auto、en 或 zh'),
          customFillers: z.array(z.string()).optional().describe('另外当作口癖的词'),
          trimChapterStarts: z.boolean().optional().describe('章节之间的停顿也压缩'),
        })
        .optional()
        .describe('检测参数；不给的取缺省'),
    }),
    example: { type: 'proposeCuts', assetId: 'asset_1', detect: { minPause: 1 } },
  },
  {
    type: 'acceptCutSuggestions',
    family: 'speech',
    doc: [
      '- {"type":"acceptCutSuggestions","proposalId":"提案文档 ID","suggestionIds":["建议 ID"]}：接受提案里的建议，按建议的源区间剪掉（同 addCuts，剪口的 ref 是建议 ID），建议标成 accepted，一笔事务、可撤销。转写在提出之后改过时失败（details.rule 为 proposal-stale），先重新 proposeCuts。要改区间就不用这个，直接用 addCuts 并把建议 ID 写进 ref。',
    ],
    schema: op('acceptCutSuggestions', {
      proposalId: idOf('提案文档 ID'),
      suggestionIds: z.array(idOf('建议 ID')).min(1).describe('接受的建议'),
      sequenceId,
    }),
    example: { type: 'acceptCutSuggestions', proposalId: 'doc_proposal_1', suggestionIds: ['s1', 's2'] },
  },
  {
    type: 'replaceCodeBundle',
    family: 'code',
    doc: [
      '- {"type":"replaceCodeBundle","itemId":"合成片段 ID","assetRef":{"id":"代码包素材 ID","revision"},"prerender"?:{"id":"预渲染素材 ID","revision"}|null,"parameterValues"?:{…}}：原地换时间线上一个合成片段（代码画面）的代码包版本与预渲染：片段 ID、轨道、起点、位置与大小、不透明度、名字、效果、遮罩、关键帧、声音都不变。长度取新预渲染的长度（没有预渲染时取代码包清单的 intrinsic），变短就裁掉，变长撞上同轨后面的片段以 TIMELINE_OVERLAP 拒绝（先 moveItem 挪开或 deleteItems）。片段有参数而新包去掉或换了参数 Schema 时要同时给 parameterValues。回执的 impact.codeEdits 列出换掉的旧版本与前后的帧数。通常不用手写：compositions_import 带 replace 时就是这一步；第二笔失败时按它的 next 用这里完成。',
    ],
    schema: op('replaceCodeBundle', {
      itemId: idOf('要替换的合成片段（type 为 composition）'),
      assetRef: z
        .object({ id: idOf('代码包素材 ID'), revision: z.string().describe('素材版本') })
        .describe('新的代码包素材版本（compositions_import 返回的 bundle.assetId 与 bundle.revision）'),
      prerender: z
        .object({ id: idOf('预渲染素材 ID'), revision: z.string().describe('素材版本') })
        .nullable()
        .optional()
        .describe('新的预渲染（compositions_import 返回的 prerender.assetId 与 prerender.revision）；null 或省略是不要预渲染'),
      parameterValues: z.record(z.string(), z.unknown()).optional().describe('整个替换片段的参数；省略时保留原来的'),
      sequenceId,
    }),
    example: {
      type: 'replaceCodeBundle',
      itemId: 'item_lower_third',
      assetRef: { id: 'asset_bundle_2', revision: '1' },
      prerender: { id: 'asset_prerender_2', revision: '1' },
    },
  },
  {
    type: 'addTrack',
    family: 'tracks-and-sequences',
    doc: [
      '- {"type":"addTrack","kind":"visual"|"audio","name"?,"ref"?}：新增一条轨道，排在最上面（画面轨上面的盖住下面的）；同一笔后面的 insertItems 用 trackRef 指向 ref。',
    ],
    schema: op('addTrack', {
      kind: z.enum(['visual', 'audio']).describe('visual（画面）或 audio（声音）'),
      name: z.string().optional().describe('轨道名'),
      ref,
      sequenceId,
    }),
    example: { type: 'addTrack', kind: 'audio', name: '背景音乐' },
  },
  {
    type: 'deleteTrack',
    family: 'tracks-and-sequences',
    doc: [
      '- {"type":"deleteTrack","trackId"}：删掉一条空轨道，其他轨道的上下顺序不变。轨道上还有片段时拒绝（details.itemIds 列出它们），先 deleteItems 删掉或 moveItem 挪到别的轨道，可以写在同一笔修改里；被闪避规则用着时也拒绝。',
    ],
    schema: op('deleteTrack', {
      trackId: idOf('轨道 ID'),
      sequenceId,
    }),
    example: { type: 'deleteTrack', trackId: 'track_2' },
  },
  {
    type: 'updateTrack',
    family: 'tracks-and-sequences',
    doc: [
      '- {"type":"updateTrack","trackId","locked"?,"visible"?,"muted"?,"name"?,"volume"?}：修改轨道。volume 是轨道音量（线性倍数 0–4，1 为原样），乘在这条轨道上所有片段自己的音量上、不改片段；要整条轨道一起变响或变轻时用它，单个片段用 setAudioMix。',
    ],
    schema: op('updateTrack', {
      trackId: idOf('轨道 ID'),
      locked: z.boolean().optional().describe('锁定'),
      visible: z.boolean().optional().describe('可见'),
      muted: z.boolean().optional().describe('静音'),
      name: z.string().optional().describe('轨道名'),
      volume: z.number().min(0).max(4).optional().describe('轨道音量：线性倍数，0 到 4，1 为原样；乘在片段音量上'),
      sequenceId,
    }),
    example: { type: 'updateTrack', trackId: 'track_1', muted: true },
  },
  {
    type: 'moveTrack',
    family: 'tracks-and-sequences',
    doc: [
      '- {"type":"moveTrack","trackId","target","position":"above"|"below"}：把一条轨道挪到同类的另一条轨道（target）上面或下面，片段跟着轨道走；别的种类的轨道不动。',
    ],
    schema: op('moveTrack', {
      trackId: idOf('轨道 ID'),
      target: idOf('作为参照的同类轨道 ID'),
      position: z.enum(['above', 'below']).describe('放在参照轨道的上面（above）还是下面（below）'),
      sequenceId,
    }),
    example: { type: 'moveTrack', trackId: 'track_2', target: 'track_1', position: 'below' },
  },
  {
    type: 'updateSequence',
    family: 'tracks-and-sequences',
    doc: [
      '- {"type":"updateSequence","name"?,"canvas"?:{"width","height"},"background"?:"#RRGGBB"}：改画布尺寸（像素）与底色（不透明的纯色）。片段的位置按画幅的百分比保存，改尺寸时跟着画布走。',
    ],
    schema: op('updateSequence', {
      name: z.string().optional().describe('序列名'),
      canvas: z
        .object({ width: z.number().int().describe('宽（像素）'), height: z.number().int().describe('高（像素）') })
        .optional()
        .describe('画布尺寸'),
      background: z.string().optional().describe('底色 #RRGGBB'),
      sequenceId,
    }),
    example: { type: 'updateSequence', canvas: { width: 1080, height: 1920 } },
  },
  {
    type: 'renameSpeakers', family: 'speech',
    doc: ['- {"type":"renameSpeakers","documentId","speakers":[{"id","name"}]}：只改已有转写里的指定说话人姓名，不要读出、上传整份正文；ID 不存在或重复时整笔拒绝，词、时间、归属保持不变。'],
    schema: op('renameSpeakers', { documentId: idOf('转写文档 ID'), speakers: z.array(z.object({ id: idOf('说话人 ID'), name: z.string().trim().min(1).max(200) })).min(1) }),
    example: { type: 'renameSpeakers', documentId: 'doc_1', speakers: [{ id: 'spk-1', name: 'Mark Zuckerberg' }] },
  },
  {
    type: 'updateWords', family: 'speech',
    doc: [
      '- {"type":"updateWords","documentId","words":[{"id","text"}]}：按 word ID 只校订词文本，不改 ID、顺序、时间或 speaker；未知或重复 ID 整笔拒绝。从这份转写生成的原文字幕层由 Runtime 在同一笔里跟着改字，时间与切条不动（回执的 syncedCaptions 是跟着改了几份字幕文档；keptCaptionCues 列出文字被手改过、没跟着改的句子）；改字不用删掉字幕层重建。',
    ],
    schema: op('updateWords', { documentId: idOf('转写文档 ID'), words: z.array(z.object({ id: idOf('词 ID'), text: z.string() })).min(1) }),
    example: { type: 'updateWords', documentId: 'doc_1', words: [{ id: 'w1', text: 'Hello' }] },
  },
  {
    type: 'patchDocument', family: 'documents-and-versions',
    doc: ['- {"type":"patchDocument","documentId","changes":[{"path":["字段",{"id":"条目 ID"},"字段"],"value":新值} 或 {"path":[…],"remove":true}],"summary"?}：已有文档的局部字段更新（词、字幕 cues、译文 units、章节与样式等）；数组用稳定 ID 定位，不用下标。路径非空，父路径与条目须存在；重复路径、未知或不唯一 ID、修改 id 整笔拒绝。条目路径以 {id} 结尾时可 remove；新建给 value（含相同 id）与 beforeId（null 追加），挪位给 moveBefore（null 挪到末尾）。结构变化也只传受影响的条目。未给出的字段与文档元信息原样保留；最终正文仍经 putDocument 的格式校验，版本校验、撤销、幂等与 edits_apply 相同。'],
    schema: op('patchDocument', {
      documentId: idOf('文档 ID'),
      changes: z.array(z.union([
        z.object({ path: z.array(z.union([z.string(), z.object({ id: idOf('数组条目的稳定 ID') })])).min(1), value: z.unknown(), beforeId: z.string().nullable().optional() }),
        z.object({ path: z.array(z.union([z.string(), z.object({ id: idOf('数组条目的稳定 ID') })])).min(1), remove: z.literal(true) }),
        z.object({ path: z.array(z.union([z.string(), z.object({ id: idOf('数组条目的稳定 ID') })])).min(1), moveBefore: z.string().nullable() }),
      ])).min(1),
      summary: z.unknown().optional(),
    }),
    example: { type: 'patchDocument', documentId: 'doc_1', changes: [{ path: ['units', { id: 'u1' }, 'naturalText'], value: 'Hello' }] },
  },
  {
    type: 'putDocument',
    family: 'documents-and-versions',
    doc: [
      '- {"type":"putDocument","documentId"?,"kind","name"?,"language"?,"sourceAsset"?:{"assetId"},"sourceDocument"?:{"documentId"},"body":{…},"summary"?}：写入一份文档（转写、译文等）的新版本，body 是完整的正文对象（先用 documents_read 读出当前正文再改）；局部修改用 renameSpeakers、updateWords 或 patchDocument；只有新建或整体替换才传完整 body。给 documentId 时改那份文档（kind 不能变），不给时新建。译文用 kind "translation"，sourceDocument 指向它译自的文档。正文与原来相同时不产生新版本。',
    ],
    schema: op('putDocument', {
      documentId: idOf('要改的文档；不给时新建').optional(),
      kind: z.string().describe('文档种类：speech（转写）、translation（译文）等；改已有文档时不能变'),
      name: z.string().optional().describe('文档名'),
      language: z.string().optional().describe('语言（BCP 47），译文必须给'),
      sourceAsset: z
        .object({ assetId: idOf('素材 ID') })
        .optional()
        .describe('来源素材（转写）'),
      sourceDocument: z
        .object({ documentId: idOf('文档 ID') })
        .optional()
        .describe('来源文档（译文译自的转写）'),
      body: z.record(z.string(), z.unknown()).describe('完整的正文对象（先 documents_read 读出当前正文再改）'),
      summary: z.unknown().optional().describe('文档摘要'),
    }),
    example: {
      type: 'putDocument',
      documentId: 'doc_speech_1',
      kind: 'speech',
      body: { schema: 'baocut.speech/1', clock: 'source-asset', timescale: 1000, speakers: [], words: [], sentences: null, chapters: [] },
    },
  },
  {
    type: 'regenerateAutoZooms',
    family: 'documents-and-versions',
    doc: [
      '- {"type":"regenerateAutoZooms","documentId"}：按录制清单指针轨里的点击重新生成屏幕取景文档（kind screen-view）的自动缩放区间（origin auto）。没改过的自动区间整批替换；手加的（manual）与改过的（edited）留着，新区间让开它们；结果与原来一样时不出新版本。录屏导入时已经生成过一次，删掉或改乱自动区间之后用它重来。文档不是屏幕取景、取景不按录制时钟、录制没录鼠标（pointer.mode none）时失败（INVALID_OPERATION）。要读已经提交的清单与指针轨，和同一笔里新建的取景文档不能放在一起。',
    ],
    schema: op('regenerateAutoZooms', { documentId: idOf('屏幕取景文档 ID（kind screen-view）') }),
    example: { type: 'regenerateAutoZooms', documentId: 'doc_view' },
  },
  {
    type: 'createCheckpoint',
    family: 'documents-and-versions',
    doc: ['- {"type":"createCheckpoint","name","note"?}：在历史里留一个检查点。'],
    schema: op('createCheckpoint', {
      name: z.string().describe('检查点名'),
      note: z.string().optional().describe('备注'),
    }),
    example: { type: 'createCheckpoint', name: '粗剪完成' },
  },
  {
    type: 'renameVideo',
    family: 'documents-and-versions',
    doc: ['- {"type":"renameVideo","name"}：改视频名（不改目录名）。'],
    schema: op('renameVideo', {
      name: z.string().describe('新的视频名（不改目录名）'),
    }),
    example: { type: 'renameVideo', name: '发布会精剪' },
  },
  {
    type: 'setVideoBrief',
    family: 'documents-and-versions',
    doc: [
      '- {"type":"setVideoBrief","brief":{"markdown","language"?}|null}：整份写入视频速览（站在观众角度的说明：出处、讲什么、出场的人、要点），存在视频上，videos_inspect 的 brief 读回；null 清掉。正文是 Markdown，不带「视频速览」标题，最多 20000 字；要点的时间链接照抄工具结果里的 href（`/videos/<videoId>?t=<秒>`），存进去后跟着视频走。language 是正文的语言（BCP 47）。',
    ],
    schema: op('setVideoBrief', {
      brief: z
        .object({
          markdown: z.string().min(1).describe('速览正文，Markdown，不带标题'),
          language: z.string().optional().describe('正文的语言，BCP 47'),
        })
        .nullable()
        .describe('整份速览；null 清掉'),
    }),
    example: { type: 'setVideoBrief', brief: { markdown: '**Episode 42** · 3:26 · 英语\n\n三位开发者聊……', language: 'zh-Hans' } },
  },
];

/** `edits_apply` 认得的操作种类，按上表的顺序。 */
export const OPERATION_TYPES = EDIT_OPERATIONS.map((spec) => spec.type) as [string, ...string[]];

/** `edits_ops` 的一项：说明、JSON Schema 与示例。 */
export function describeOperation(spec: EditOperationSpec) {
  const { $schema: _, ...schema } = z.toJSONSchema(spec.schema, { io: 'input' }) as Record<string, unknown>;
  return {
    type: spec.type,
    family: spec.family,
    description: spec.doc.map((line) => line.replace(/^- /, '')).join('\n'),
    schema,
    example: spec.example,
  };
}
