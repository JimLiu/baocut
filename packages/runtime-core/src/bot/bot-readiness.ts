import fs from 'node:fs/promises';
import path from 'node:path';
import {
  resolveBotAgent,
  type BotAgentChoice,
  type BotAgentEnv,
  type BotAgents,
  type BotNeed,
  type BotReadiness,
  type ExternalToolStatus,
  type ModelServiceCapability,
  type ProviderKind,
  type RecordingSources,
} from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import { isPaidKind } from '../agent-tools/paid-calls.ts';
import { agentChoiceLabel, agentIssueMessage } from './agent-issues.ts';

/*
 * 开始前看缺什么（docs/design/bots §10.3）：两个智能体、两个目录，加上内置 bot 的 `needs`。只看缓存与本机状态，不调用模型、
 * 不联网；由 Runtime 接上各个服务。只负责看，不替用户装也不替用户点。
 */

type ReadinessItem = BotReadiness['items'][number];

export interface BotReadinessProbe {
  /** 保存位置与默认项目目录（绝对路径）。 */
  directories(): { save: string; projects: string };
  /** 链接下载组件此刻的状态。 */
  linkTool(): Promise<ExternalToolStatus>;
  /** 不指定时这种能力会用哪个 Provider；没有可用的时 null。 */
  capability(capability: ModelServiceCapability): Promise<{ kind: ProviderKind; label: string } | null>;
  recording(): Promise<RecordingSources>;
}

export interface BotReadinessInput {
  agents: BotAgents;
  needs: readonly BotNeed[];
  env: BotAgentEnv;
  /** 已经有的作品项目；没有时看默认项目目录能不能新建。 */
  project: { name: string; path: string } | null;
  /** 没接上时只查两个智能体。 */
  probe: BotReadinessProbe | null;
}

export async function botReadiness({ agents, needs, env, project, probe }: BotReadinessInput): Promise<BotReadiness> {
  const items: ReadinessItem[] = [agentItem('coordinator-agent', agents.coordinator, env), agentItem('thread-agent', agents.threads, env)];
  if (!probe) return { items };
  const { save, projects } = probe.directories();
  const rest = await Promise.all([
    writable(save).then((ok): ReadinessItem =>
      ok ? ready('save-directory', save) : missing('save-directory', RcBot.needSaveFolder({ dir: save }).text, 'open-save-directory'),
    ),
    projectItem(project, projects),
    // 看不出来的（录屏进程没起来之类）不列：没弄清楚的不说成缺，也不说成好了。
    ...needs.map((need) => needItem(need, probe).catch(() => null)),
  ]);
  return { items: [...items, ...rest.filter((item) => item !== null)] };
}

const ready = (kind: ReadinessItem['kind'], detail: string): ReadinessItem => ({ kind, state: 'ready', detail, action: null });
const missing = (kind: ReadinessItem['kind'], detail: string, action: ReadinessItem['action']): ReadinessItem => ({ kind, state: 'missing', detail, action });

function agentItem(kind: 'coordinator-agent' | 'thread-agent', choice: BotAgentChoice, env: BotAgentEnv): ReadinessItem {
  const { parts, issue } = resolveBotAgent(choice, env);
  return issue ? missing(kind, agentIssueMessage(issue, env).text, 'open-agent-settings') : ready(kind, parts ? agentChoiceLabel(parts, env) : '');
}

async function projectItem(project: BotReadinessInput['project'], parent: string): Promise<ReadinessItem> {
  if (project) {
    // 已经有的项目：文件夹自己要在。上级能写也不算，在别处建一个同名的空文件夹不是它。
    const ok = await canWrite(project.path);
    return ok ? ready('projects-directory', project.path) : missing('projects-directory', RcBot.projectMissing({ name: project.name, dir: project.path }).text, null);
  }
  return (await writable(parent)) ? ready('projects-directory', parent) : missing('projects-directory', RcBot.needProjectsFolder({ dir: parent }).text, null);
}

const CAPABILITY_NEEDS = {
  transcription: { capability: 'transcribe', none: RcBot.needTranscription, paid: RcBot.needTranscriptionPaid },
  speech: { capability: 'synthesizeSpeech', none: RcBot.needSpeech, paid: RcBot.needSpeechPaid },
  'image-generation': { capability: 'generateImage', none: RcBot.needImages, paid: RcBot.needImagesPaid },
} as const;

async function needItem(need: BotNeed, probe: BotReadinessProbe): Promise<ReadinessItem> {
  if (need === 'link-download') return linkItem(await probe.linkTool());
  if (need === 'screen-recording') return recordingItem(await probe.recording());
  const { capability, none, paid } = CAPABILITY_NEEDS[need];
  const provider = await probe.capability(capability);
  if (!provider) return missing(need, none().text, 'download-model');
  if (isPaidKind(provider.kind)) return { kind: need, state: 'paid', detail: paid({ provider: provider.label }).text, action: 'download-model' };
  return ready(need, provider.label);
}

function linkItem(tool: ExternalToolStatus): ReadinessItem {
  if (tool.state === 'installed') {
    if (tool.consentRequired && tool.consent?.state !== 'granted') return missing('link-download', RcBot.needLinkConsent().text, 'install-component');
    return ready('link-download', tool.label);
  }
  const action = tool.installable ? 'install-component' : null;
  if (tool.state === 'missing') return missing('link-download', RcBot.needLinkMissing().text, action);
  if (tool.state === 'outdated') return missing('link-download', RcBot.needLinkOutdated().text, action);
  return missing('link-download', tool.reason ?? RcBot.needLinkMissing().text, action);
}

/** 先看这台电脑能不能录，再看系统的权限；没问过的（not-determined）也要用户去点一次。Windows 没有这项权限。 */
function recordingItem(sources: RecordingSources): ReadinessItem {
  if (!sources.available) return missing('screen-recording', sources.reason ?? RcBot.needScreenPermission().text, null);
  const { screen } = sources.permissions;
  if (sources.platform === 'darwin' && screen !== 'granted' && screen !== 'unknown') {
    return missing('screen-recording', RcBot.needScreenPermission().text, 'open-screen-permission');
  }
  return ready('screen-recording', sources.platform);
}

/** 能不能往里写；还没有的目录看最近的那一级上级（用的时候会建出来）。没接上的外置盘停在 `/Volumes`，写不了。 */
async function writable(dir: string): Promise<boolean> {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const stat = await fs.stat(at).catch(() => null);
    if (stat) return stat.isDirectory() && canWrite(at);
    if (path.dirname(at) === at) return false;
  }
}

async function canWrite(dir: string): Promise<boolean> {
  return fs.access(dir, fs.constants.W_OK).then(
    () => true,
    () => false,
  );
}
