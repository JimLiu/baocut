// i18n-ignore-file: 给模型的说明是英文，与 Open Artifacts 的原文一致
import { createHash } from 'node:crypto';
import type { HostOptions } from '@openartifactsai/harness-kit';
import { TOOL_DEFINITIONS, type SkillResult, type ToolDefinition } from '@openartifactsai/protocol';

/**
 * BaoCut 提供哪些作品类型，以及据此改写 Open Artifacts 给智能体的说明（docs/design/artifacts §3、§6）。
 *
 * 动画（`motion`）不提供：视频、动画、动态图形和 GIF 是 BaoCut 自己的功能，两套放在一起智能体会选错。daemon 按 `host` 声明拒绝它，
 * 但工具说明与 `/artifacts` skill 的正文是所有应用共用的，仍然写着「动画用 motion」，所以在交给智能体之前去掉这几处。
 * 上游改了措辞、去不干净时 `artifact-texts.test.ts` 会失败。
 */

/** 自带类型里除 `motion` 外的全部。没列出的类型 daemon 不提供，它们的模板也不提供。 */
export const OFFERED_TYPES = ['slides', 'design', 'design-system', 'whiteboard', 'sheets', 'data', 'docs', 'page'];

/** 播客、访谈的精华与文稿用的官方模板；随 daemon 第一次启动装好（`host.preinstall`）。 */
export const PODCAST_DIGEST_TEMPLATE = 'podcast-digest@open-artifacts';

/** BaoCut 自己的 home 的声明（写进 `<home>/open-artifacts/host.json`）；共用的 home 不接受它。 */
export const ARTIFACT_HOST: HostOptions = { title: 'BaoCut', types: { builtins: OFFERED_TYPES }, preinstall: [PODCAST_DIGEST_TEMPLATE] };

/**
 * Open Artifacts 给 Claude Code、Codex 等装的插件（后一个是 0.23 改名前的）。用户给自己的智能体装了它时，BaoCut 的会话里会有两套同样的
 * 作品工具，另一套连的是共用的作品库：那里没有预装的模板，做出来的作品会话里没有卡片，也不受 `ARTIFACT_HOST` 限制。
 * 只写规则挡不住，所以在 BaoCut 的会话里关掉它们（`ToolGrant.disabledPlugins`）。
 */
export const OPEN_ARTIFACTS_PLUGINS = ['open-artifacts@open-artifacts', 'open-artifact@open-artifact'];

/** BaoCut 自己的规则（`rules`）：Open Artifacts 把它放在 skill 的最前面，与后文不一致时以它为准。 */
export const ARTIFACT_RULES = [
  '- Videos, animations, motion graphics, title sequences and GIFs are not artifacts here. BaoCut makes them itself, with its own video tools and skills.',
  `- A digest, summary or edited transcript of a podcast, interview, talk or panel, made as an artifact, uses the template \`${PODCAST_DIGEST_TEMPLATE}\`: create it with \`type_url: "open-artifacts://type/${PODCAST_DIGEST_TEMPLATE}"\`, without calling \`quickstart\` first. When BaoCut has transcribed the recording, use that transcript, with its times and speakers, as the template's source instead of fetching captions again, and give the original link too when there is one.`,
  '- BaoCut\'s `/videos/…` links open only in the conversation: never write one into an artifact. Give a moment of a recording as its time, linked to the original recording when that has a link.',
  '- The conversation shows a card that opens each artifact. In your replies name an artifact by its title, and never give the address of its page (`http://127.0.0.1:…`): it stops working when the port changes.',
  '- Make and change artifacts only with the artifact tools BaoCut gives you. An Open Artifacts plugin, skill or command line that the person installed for their own agent keeps another library: what it makes gets no card here, and its comments do not reach this conversation.',
].join('\n');

const RULES_SECTION = [
  "## BaoCut's rules",
  '',
  'These are the rules of BaoCut, the app you work in: where they differ from anything below, follow them.',
  '',
  ARTIFACT_RULES,
].join('\n');

/** 原文里提到动画作品的地方。空白写成 `\s+`：原文按栏宽折行，换行的位置会变。 */
const SKILL_EDITS: readonly (readonly [RegExp, string])[] = [
  [/, a short animated motion piece(?=,)/g, ''],
  [/;\s+a short animated video, an explainer, a promo or a GIF(?=;)/g, ''],
  [
    /-\s+an animated film, explainer, product demo[^→]*→\s+`motion`/g,
    '- a video, an animation, a motion graphic or a GIF → not an artifact: BaoCut makes these itself',
  ],
  [/;\s+a film as MP4, MOV, GIF, HTML or a source ZIP(?=;)/g, ''],
  [/\s+`motion`\s+\(an animated film[^)]*\),/g, ''],
  [/\s+"motion", "video", "animation", "motion graphics"\s+or\s+"GIF"\s+mean\s+`motion`;/g, ''],
  [/\s+`open-artifacts import <file\.zip>` also turns a Motion film's source ZIP[\s\S]*?stays with that browser\./g, ''],
];

/** daemon 渲染时自己写的规则那一节，标题里是 harness 名（`baocut`）；没连上时 kit 渲染的正文里没有。 */
const DAEMON_RULES = /^## baocut's rules\n[\s\S]*?(?=^## )/gim;

/** 去掉动画作品、放好 BaoCut 规则的 `/artifacts` skill。规则那一节统一由这里写，连上 daemon 前后的正文一样。 */
export function adaptSkill(skill: SkillResult): SkillResult {
  const edit = (text: string) => SKILL_EDITS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
  const text = edit(skill.body.replace(DAEMON_RULES, ''));
  const first = text.search(/^## /m);
  const body = first < 0 ? `${text}\n\n${RULES_SECTION}` : `${text.slice(0, first)}${RULES_SECTION}\n\n${text.slice(first)}`;
  const description = `${edit(skill.description)} Not for videos, animations or GIFs: BaoCut makes those itself.`;
  const etag = createHash('sha256').update(JSON.stringify([skill.name, description, body])).digest('hex').slice(0, 16);
  return { ...skill, description, body, etag };
}

/**
 * `open` 没有窗口可以显示时的回执。原文让智能体把本机地址交给用户；BaoCut 里用户从会话的作品卡片打开，地址换端口就失效，
 * 智能体还会把 `opened: false` 当成没做完，把任务记成失败。所以去掉地址，换成 BaoCut 的说法。
 */
export function adaptOpenResult<T extends object>(result: T): T {
  if ((result as { opened?: unknown }).opened !== false) return result;
  const { view_url: _address, ...rest } = result as T & { view_url?: unknown };
  return { ...rest, next: NOT_SHOWN } as unknown as T;
}

const NOT_SHOWN =
  'No BaoCut window could show the page just now. This is not a failure and nothing is left to do: the artifact is ready, and the person opens it from its card in the conversation, where its page has Share and Export. Tell them so, and do not try to open it another way.';

/** 给智能体看的工具定义：可选的类型里没有 `motion`。 */
export function offeredTools(definitions: readonly ToolDefinition[]): readonly ToolDefinition[] {
  return definitions.map((def) => mapStrings(def, (text) => text.replace(/\bmotion, (?=page\b)/g, '')));
}

/** 随包带的工具定义：没连上 daemon 时、以及建工具目录时用。 */
export const BUNDLED_TOOLS: readonly ToolDefinition[] = offeredTools(TOOL_DEFINITIONS);

function mapStrings<T>(value: T, edit: (text: string) => string): T {
  if (typeof value === 'string') return edit(value) as T;
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, edit)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, edit)])) as T;
  return value;
}
