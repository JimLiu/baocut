import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_BOT_AGENTS, type BotAgentEnv, type BotNeed, type RecordingSources } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import { botReadiness } from './bot-readiness.ts';
import { FakeReadiness } from './testing/bot-kit.ts';

/** 开始前看缺什么（docs/design/bots §10.3）。 */

const env: BotAgentEnv = { drivers: [], checking: [], defaultDriver: null, defaultModel: null, defaultEffort: null };

let dir: string;
let probe: FakeReadiness;
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-ready-')));
  probe = new FakeReadiness();
  probe.save = dir;
  probe.projects = dir;
});
afterEach(async () => {
  await fs.chmod(dir, 0o755).catch(() => {});
  await fs.rm(dir, { recursive: true, force: true });
});

const check = async (needs: BotNeed[] = [], project: { name: string; path: string } | null = null) =>
  Object.fromEntries((await botReadiness({ agents: DEFAULT_BOT_AGENTS, needs, env, project, probe })).items.map((item) => [item.kind, item]));

describe('botReadiness', () => {
  it('without an agent says so for both, and still checks the rest', async () => {
    const items = await check(['link-download', 'transcription']);
    expect(items['coordinator-agent']).toMatchObject({ state: 'missing', action: 'open-agent-settings' });
    expect(items['thread-agent']).toMatchObject({ state: 'missing', action: 'open-agent-settings' });
    expect(items['save-directory']).toMatchObject({ state: 'ready', detail: dir });
    expect(items['link-download']!.state).toBe('ready');
    expect(items.transcription!.state).toBe('ready');
  });

  it('a bot you made only needs the agents and the two folders; without a probe only the agents are checked', async () => {
    expect(Object.keys(await check())).toEqual(['coordinator-agent', 'thread-agent', 'save-directory', 'projects-directory']);
    const { items } = await botReadiness({ agents: DEFAULT_BOT_AGENTS, needs: ['speech'], env, project: null, probe: null });
    expect(items.map((i) => i.kind)).toEqual(['coordinator-agent', 'thread-agent']);
  });

  it('a folder that does not exist yet is fine when it can be made; a project folder that is gone is not', async () => {
    probe.save = path.join(dir, 'new', 'downloads');
    probe.projects = path.join(dir, 'new', 'projects');
    expect((await check())['save-directory']!.state).toBe('ready');
    expect((await check())['projects-directory']!.state).toBe('ready');
    const gone = path.join(dir, 'gone');
    expect((await check([], { name: 'Subtitles', path: gone }))['projects-directory']).toMatchObject({ state: 'missing', detail: RcBot.projectMissing({ name: 'Subtitles', dir: gone }).text });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder that cannot be written is missing, with the button that opens its setting', async () => {
    await fs.chmod(dir, 0o555);
    expect((await check())['save-directory']).toMatchObject({ state: 'missing', action: 'open-save-directory', detail: RcBot.needSaveFolder({ dir }).text });
  });

  it('link downloads: not installed, too old, waiting for consent', async () => {
    const link = async (tool: FakeReadiness['tool']) => {
      probe.tool = { label: 'yt-dlp', installable: true, ...tool };
      return (await check(['link-download']))['link-download'];
    };
    expect(await link({ state: 'missing' })).toMatchObject({ state: 'missing', action: 'install-component', detail: RcBot.needLinkMissing().text });
    expect(await link({ state: 'missing', installable: false })).toMatchObject({ state: 'missing', action: null });
    expect(await link({ state: 'outdated' })).toMatchObject({ detail: RcBot.needLinkOutdated().text });
    expect(await link({ state: 'installed', consentRequired: true })).toMatchObject({ state: 'missing', detail: RcBot.needLinkConsent().text });
    expect(await link({ state: 'installed' })).toMatchObject({ state: 'ready' });
  });

  it('model services: a paid one works but says that it asks every time; none is missing', async () => {
    probe.providers = { transcribe: { kind: 'cloud', label: 'Cloud' } as never, synthesizeSpeech: { kind: 'local', label: 'Local' } };
    const items = await check(['transcription', 'speech', 'image-generation']);
    expect(items.transcription).toMatchObject({ state: 'paid', detail: RcBot.needTranscriptionPaid({ provider: 'Cloud' }).text });
    expect(items.speech).toMatchObject({ state: 'ready', detail: 'Local' });
    expect(items['image-generation']).toMatchObject({ state: 'missing', action: 'download-model' });
  });

  it('screen recording: the permission on macOS, nothing to allow on Windows, the reason when it cannot record', async () => {
    const recording = async (sources: Partial<RecordingSources>) => {
      probe.sources = sources;
      return (await check(['screen-recording']))['screen-recording'];
    };
    const allowed = (screen: string) => ({ screen }) as RecordingSources['permissions'];
    expect(await recording({ platform: 'darwin', available: true, permissions: allowed('not-determined') })).toMatchObject({ state: 'missing', action: 'open-screen-permission' });
    expect(await recording({ platform: 'darwin', available: true, permissions: allowed('granted') })).toMatchObject({ state: 'ready' });
    expect(await recording({ platform: 'win32', available: true, permissions: allowed('not-determined') })).toMatchObject({ state: 'ready' });
    expect(await recording({ platform: 'darwin', available: false, reason: 'No desktop app', permissions: allowed('granted') })).toMatchObject({ state: 'missing', detail: 'No desktop app', action: null });
  });

  it('something that cannot be checked is left out instead of called missing', async () => {
    probe.linkTool = async () => {
      throw new Error('worker is gone');
    };
    expect((await check(['link-download']))['link-download']).toBeUndefined();
  });
});
