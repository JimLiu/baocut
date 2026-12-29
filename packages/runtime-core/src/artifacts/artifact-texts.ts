// i18n-ignore-file: 给模型的说明是英文，与 Open Artifacts 的原文一致
import { createHash } from 'node:crypto';
import { PLUGIN_SWITCH, type HostOptions } from '@openartifactsai/harness-kit';
import { toolDefinitions, type SkillResult, type ToolDefinition } from '@openartifactsai/protocol';

/**
 * BaoCut 提供哪些作品类型，以及 BaoCut 自己的规则（docs/design/artifacts §3、§6）。
 *
 * 动画（`motion`）不提供：视频、动画、动态图形和 GIF 是 BaoCut 自己的功能，两套放在一起智能体会选错。同一份 `OFFERED_TYPES` 用在三处：
 * `host` 声明（daemon 拒绝别的类型）、工具说明与 `/artifacts` skill 的正文（上游只写声明过的类型）、随应用带的运行时（打包时只装这几种）。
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

/**
 * 同一个插件自己认的开关（0.40.4 起），给没有按会话关插件的办法的智能体（Pi、OpenCode、Copilot 等）。更早的插件不认，Codex 不把环境变量
 * 传给插件，所以上面按名字关的照旧。BaoCut 自己的连接（`createHarness`）不看它。
 */
export const OPEN_ARTIFACTS_PLUGIN_ENV: Readonly<Record<string, string>> = { [PLUGIN_SWITCH]: 'off' };

/** BaoCut 自己的规则（`rules`）：Open Artifacts 把它放在 skill 的最前面，与后文不一致时以它为准。 */
export const ARTIFACT_RULES = [
  '- Videos, animations, motion graphics, title sequences and GIFs are not artifacts here. BaoCut makes them itself, with its own video tools and skills.',
  `- A digest, summary or edited transcript of a podcast, interview, talk or panel, made as an artifact, uses the template \`${PODCAST_DIGEST_TEMPLATE}\`: create it with \`type_url: "open-artifacts://type/${PODCAST_DIGEST_TEMPLATE}"\`, without calling \`quickstart\` first. When BaoCut has transcribed the recording, use that transcript, with its times and speakers, as the template's source instead of fetching captions again, and give the original link too when there is one.`,
  '- BaoCut\'s `/videos/…` links open only in the conversation: never write one into an artifact. Give a moment of a recording as its time, linked to the original recording when that has a link.',
  '- Make and change artifacts only with the artifact tools BaoCut gives you. An Open Artifacts plugin, skill or command line that the person installed for their own agent keeps another library: what it makes gets no card here, and its comments do not reach this conversation.',
].join('\n');

const RULES_SECTION = [
  "## BaoCut's rules",
  '',
  'These are the rules of BaoCut, the app you work in: where they differ from anything below, follow them.',
  '',
  ARTIFACT_RULES,
].join('\n');

/** daemon 渲染时自己写的规则那一节，标题里是 harness 名（`baocut`）；没连上时 kit 渲染的正文里没有。 */
const DAEMON_RULES = /^## baocut's rules\n[\s\S]*?(?=^## )/gim;

/** 放好 BaoCut 规则的 `/artifacts` skill。规则那一节统一由这里写，连上 daemon 前后的正文一样。 */
export function adaptSkill(skill: SkillResult): SkillResult {
  const text = skill.body.replace(DAEMON_RULES, '');
  const first = text.search(/^## /m);
  const body = first < 0 ? `${text}\n\n${RULES_SECTION}` : `${text.slice(0, first)}${RULES_SECTION}\n\n${text.slice(first)}`;
  const description = `${skill.description} Not for videos, animations or GIFs: BaoCut makes those itself.`;
  const etag = createHash('sha256').update(JSON.stringify([skill.name, description, body])).digest('hex').slice(0, 16);
  return { ...skill, description, body, etag };
}

/** 随包带的工具定义，只列 BaoCut 提供的类型：没连上 daemon 时、以及建工具目录时用；连上后 daemon 给的和它一样。 */
export const BUNDLED_TOOLS: readonly ToolDefinition[] = toolDefinitions(undefined, OFFERED_TYPES);
