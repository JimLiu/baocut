import { setLocale } from '@baocut/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { job, task } from '../testing/task-records.ts';
import { pillState } from './task-pill.ts';
import {
  HISTORY_LIMIT,
  HISTORY_PAGE,
  agentRow,
  clearedUpTo,
  clip,
  historyView,
  jobPercent,
  jobRow,
  jobRunsOnLabel,
  liveJobRowCount,
  runsOnLabel,
  taskGroups,
  taskRows,
  type TaskContext,
} from './task-list.ts';

const ctx: TaskContext = {
  projects: [{ id: 'p1', name: '产品发布会' }],
  conversations: [
    { id: 'c1', projectId: 'p1', activity: 'idle' },
    { id: 'c2', projectId: 'p1', activity: 'awaiting-approval' },
  ],
  video: { videoId: 'v1', name: '主视频', projectId: 'p1', assets: { a1: { name: 'interview.mp4' } } },
};

describe('jobPercent', () => {
  it('总量已知时按 done/total 向下取整，夹在 0–100', () => {
    expect(jobPercent({ progress: { done: 45, total: 100, unit: 'seconds' } })).toBe(45);
    expect(jobPercent({ progress: { done: 99.9, total: 100, unit: 'seconds' } })).toBe(99);
    expect(jobPercent({ progress: { done: 120, total: 100, unit: 'seconds' } })).toBe(100);
  });
  it('总量未知、为 0 或没有进度时为 null（不伪造百分比）', () => {
    expect(jobPercent({ progress: { done: 3, total: null, unit: 'segments' } })).toBeNull();
    expect(jobPercent({ progress: { done: 0, total: 0, unit: 'outputs' } })).toBeNull();
    expect(jobPercent({ progress: null })).toBeNull();
  });
});

describe('runsOnLabel', () => {
  it('本机、远端节点、本机的智能体、云端', () => {
    expect(runsOnLabel('local')).toBe('本机');
    expect(runsOnLabel('node:studio')).toBe('远端节点');
    expect(runsOnLabel('agent:codex')).toBe('本机 · Codex');
    expect(runsOnLabel('openai')).toBe('云端');
    expect(runsOnLabel('custom:my-gateway')).toBe('云端');
  });
});

describe('clip', () => {
  it('按码点截断并补省略号', () => {
    expect(clip('  一只橘猫  ', 40)).toBe('一只橘猫');
    expect(clip('一二三四五', 3)).toBe('一二三…');
  });
});

describe('jobRow', () => {
  it('在跑的转录：阶段 · 百分比、确定进度、取消动作；打开的视频给出标题', () => {
    const row = jobRow(job({ jobId: 'j1', progress: { done: 45, total: 100, unit: 'seconds' } }), ctx);
    expect(row).toMatchObject({
      kind: 'transcribe',
      title: '转录 · 主视频 · interview.mp4',
      where: 'whisper-large-v3 · 本机',
      label: '识别中 · 45%',
      tone: 'accent',
      phase: '识别中',
      pct: 45,
      progress: 45,
      live: true,
      action: { type: 'cancel', jobId: 'j1' },
      chip: null,
      projectId: 'p1',
    });
  });

  it('总量未知时只念阶段，进度条转圈', () => {
    const row = jobRow(job({ jobId: 'j1', phase: 'loading', progress: { done: 0, total: null, unit: 'seconds' } }), ctx);
    expect(row.label).toBe('加载模型');
    expect(row.progress).toBe('indet');
  });

  it('排队：念「排队中」、转圈、可取消；开始时间用提交时间', () => {
    const row = jobRow(job({ jobId: 'j2', state: 'queued', phase: 'queued', startedAt: null, createdAt: '2026-10-01T08:00:00Z' }), ctx);
    expect(row).toMatchObject({ label: '排队中', tone: 'info', queued: true, progress: 'indet', startedAt: '2026-10-01T08:00:00Z' });
    expect(row.action).toEqual({ type: 'cancel', jobId: 'j2' });
  });

  it('排队在等资源：详情那一行写 Runtime 记着的原因', () => {
    const wait = { reason: 'resources' as const, dimensions: ['memory' as const], detail: '等待资源：内存不够', since: '2026-10-01T08:00:00Z' };
    expect(jobRow(job({ jobId: 'j3', state: 'queued', phase: 'queued', startedAt: null, wait }), ctx).phase).toBe('等待资源：内存不够');
    expect(jobRow(job({ jobId: 'j4', state: 'queued', phase: 'queued', startedAt: null }), ctx).phase).toBeNull();
  });

  it('结束了的：已完成 / 失败 / 已取消 / 已中断，不再有动作与进度条', () => {
    const states = ['completed', 'failed', 'cancelled', 'interrupted'] as const;
    const rows = states.map((state) => jobRow(job({ jobId: state, state, phase: 'done', endedAt: '2026-10-01T09:10:00Z' }), ctx));
    expect(rows.map((r) => [r.label, r.tone])).toEqual([
      ['已完成', 'positive'],
      ['失败', 'negative'],
      ['已取消', 'neutral'],
      ['已中断', 'neutral'],
    ]);
    expect(rows.every((r) => r.action === null && r.progress === null && !r.live)).toBe(true);
  });

  describe('换界面语言', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      setLocale('zh-Hans');
    });

    it('结束了的状态 chip 按当前语言念，不停在模块加载时的语言', () => {
      const ended = (state: 'cancelled' | 'needs-reconciliation') =>
        jobRow(job({ jobId: state, state, phase: 'done', endedAt: '2026-10-01T09:10:00Z' }), ctx).label;
      expect([ended('cancelled'), ended('needs-reconciliation')]).toEqual(['已取消', '结果不明']);
      // 测试进程钉在简体中文（vitest.config 的 BAOCUT_LOCALE）：换英文要连环境变量一起换。
      vi.stubEnv('BAOCUT_LOCALE', 'en');
      setLocale('en');
      expect([ended('cancelled'), ended('needs-reconciliation')]).toEqual(['Cancelled', 'Result unknown']);
    });
  });

  it('崩溃后正在自动重跑的（interrupted、没有 endedAt）仍在进行：可以取消、不确定进度', () => {
    const row = jobRow(job({ jobId: 'r', state: 'interrupted', phase: 'transcribing', endedAt: null }), ctx);
    expect(row).toMatchObject({ label: '出错后自动重试', tone: 'accent', live: true, progress: 'indet' });
    expect(row.action).toEqual({ type: 'cancel', jobId: 'r' });
  });

  it('来源 chip：智能体 →「Agent」并指回会话；命令行连接 →「命令行」；App 的连接、旧记录、system 与 node 不显示', () => {
    const agent = jobRow(job({ jobId: 'j', submitter: { kind: 'agent', id: 'c2', taskId: 't9' }, videoId: null }), ctx);
    expect(agent).toMatchObject({ chip: 'agent', conversationId: 'c2', projectId: 'p1' });
    expect(jobRow(job({ jobId: 'j', submitter: { kind: 'connection', id: 'x', client: 'cli' } }), ctx).chip).toBe('cli');
    // 桌面端的导出对话框、「烘焙这些」与 Web 版发起的都是 App 自己的任务。
    expect(jobRow(job({ jobId: 'j', submitter: { kind: 'connection', id: 'x', client: 'desktop' } }), ctx).chip).toBeNull();
    expect(jobRow(job({ jobId: 'j', submitter: { kind: 'connection', id: 'x', client: 'web' } }), ctx).chip).toBeNull();
    // 3.21.2 及之前没记连接种类：分不清时不挂「命令行」。
    expect(jobRow(job({ jobId: 'j', submitter: { kind: 'connection', id: 'x' } }), ctx).chip).toBeNull();
    expect(jobRow(job({ jobId: 'j', submitter: { kind: 'system', id: 'runtime' } }), ctx).chip).toBeNull();
    expect(jobRow(job({ jobId: 'j', submitter: { kind: 'node', id: 'peer' } }), ctx).chip).toBeNull();
  });

  it('生成任务的标题取提示词或原文的前 40 个字；不在打开的视频里的转录只念种类', () => {
    const prompt = '一只橘猫趴在老城区的窗台上晒太阳，窗外是层层叠叠的灰瓦屋顶，水彩风格，暖色调，笔触松弛，留白多一些';
    const image = jobRow(
      job({
        jobId: 'g',
        kind: 'generateImage',
        generation: { capability: 'generateImage', prompt, size: null, aspectRatio: '1:1', count: 1, format: 'png', seed: null },
      }),
      ctx,
    );
    expect(image.title).toBe(`${Array.from(prompt).slice(0, 40).join('')}…`);
    const speech = jobRow(
      job({
        jobId: 's',
        kind: 'synthesizeSpeech',
        generation: { capability: 'synthesizeSpeech', text: '大家好', voice: 'alloy', language: 'zh', format: 'mp3', instructions: null, speed: null, seed: null },
      }),
      ctx,
    );
    expect(speech.title).toBe('大家好');
    expect(jobRow(job({ jobId: 't', videoId: 'other' }), ctx).title).toBe('转录');
  });

  it('烘焙代码画面的标题带视频名（视频打开着时）', () => {
    expect(jobRow(job({ jobId: 'b', kind: 'bake' }), ctx).title).toBe('烘焙代码画面 · 主视频');
    expect(jobRow(job({ jobId: 'b2', kind: 'bake', videoId: 'other' }), ctx).title).toBe('烘焙代码画面');
  });

  it('烘焙代码画面的「在哪」不念内部的烘焙方式（bake:auto）', () => {
    expect(jobRow(job({ jobId: 'b3', kind: 'bake', providerId: 'local', modelId: 'bake:auto' }), ctx).where).toBe('本机');
  });

  it('生成文本的标题取第一条 user 消息的前 40 字，换行折成空格；没有要求时只念种类（issue #125）', () => {
    const text = (jobId: string, messages: { role: 'system' | 'user' | 'assistant'; content: string }[]) =>
      job({
        jobId,
        kind: 'generateText',
        videoId: null,
        generation: {
          capability: 'generateText',
          messages,
          responseFormat: { type: 'text' },
          maxOutputTokens: 4096,
          temperature: null,
          requestedEffort: null,
          effort: null,
          seed: null,
        },
      });
    const a = jobRow(text('a', [{ role: 'system', content: '你是编辑' }, { role: 'user', content: '把这段访谈\n整理成三条要点' }]), ctx);
    const b = jobRow(text('b', [{ role: 'user', content: '给这期视频起五个标题' }]), ctx);
    expect(a.title).toBe('把这段访谈 整理成三条要点');
    expect(b.title).toBe('给这期视频起五个标题');
    const long = '请'.repeat(50);
    expect(jobRow(text('c', [{ role: 'user', content: long }]), ctx).title).toBe(`${'请'.repeat(40)}…`);
    expect(jobRow(text('d', [{ role: 'user', content: '  \n ' }]), ctx).title).toBe('生成文本');
  });

  it('导出：标题念种类与格式加视频名，位置是导出目录，阶段按种类说', () => {
    const row = jobRow(
      job({
        jobId: 'x1',
        kind: 'export',
        phase: 'generating',
        modelId: 'export:video',
        progress: { done: 1200, total: 3600, unit: 'frames' },
        export: {
          settings: { kind: 'video', format: 'mp4' },
          snapshotArtifactId: 'snap',
          videoRevision: '3',
          sequenceId: 'seq',
          destination: { dir: '/Users/me/Movies/发布会/exports', files: ['主视频.mp4'], overwrite: false },
        },
      }),
      ctx,
    );
    expect(row).toMatchObject({
      kind: 'export',
      title: '导出视频 · MP4 · 主视频',
      where: '~/Movies/发布会/exports · 本机',
      phase: '编码中',
      label: '编码中 · 33%',
    });
  });

  it('从链接导入：标题写解析出的视频标题，还没解析时写网站', () => {
    const pipeline = {
      name: 'link-import',
      params: { url: 'https://www.youtube.com/watch?v=abc', host: 'youtube.com' },
      steps: [],
      current: 0,
      stoppedAt: null,
      summary: null,
    };
    const early = job({ jobId: 'j9', kind: 'pipeline', videoId: null, assetId: null, pipeline });
    expect(jobRow(early, ctx).title).toBe('从链接导入 · youtube.com');
    const summary = { title: '访谈第一集', files: { media: '/m.mp4', subtitles: [] } };
    const done = job({ jobId: 'j9', kind: 'pipeline', videoId: null, assetId: null, pipeline: { ...pipeline, summary } });
    expect(jobRow(done, ctx).title).toBe('从链接导入 · 访谈第一集');
  });

  it('从链接导入与工具、字体任务在本机跑：位置写工具与版本 · 本机，不念「云端」；导入的阶段按流程的说法', () => {
    const pipeline = {
      name: 'link-import',
      params: { url: 'https://www.youtube.com/watch?v=abc', host: 'youtube.com' },
      steps: [],
      current: 0,
      stoppedAt: null,
      summary: null,
    };
    const link = jobRow(
      job({ jobId: 'j9', kind: 'pipeline', providerId: 'yt-dlp', modelId: '2026.08.19', phase: 'transcribing', pipeline }),
      ctx,
    );
    expect(link).toMatchObject({ where: 'yt-dlp 2026.08.19 · 本机', phase: '提交转录' });
    expect(jobRow(job({ jobId: 't1', kind: 'toolInstall', providerId: 'yt-dlp', modelId: '2026.09.01' }), ctx).where).toBe(
      'yt-dlp 2026.09.01 · 本机',
    );
    expect(jobRow(job({ jobId: 't2', kind: 'toolUpdate', providerId: 'ffmpeg', modelId: '7.1' }), ctx).where).toBe('ffmpeg 7.1 · 本机');
    expect(jobRow(job({ jobId: 'f1', kind: 'fontDownload', providerId: 'google-fonts', modelId: 'Inter' }), ctx).where).toBe(
      'Inter · 本机',
    );
  });

  it('用本机工具执行的流程（转码、超分、去水印）在本机跑：providerId 是工具名，不念「云端」', () => {
    const pipeline = (name: string) => ({ name, params: {}, steps: [], current: 0, stoppedAt: null, summary: null });
    const transcode = job({
      jobId: 'tc',
      kind: 'pipeline',
      providerId: 'ffmpeg',
      modelId: '7.1',
      videoId: null,
      pipeline: pipeline('transcode'),
    });
    expect(jobRow(transcode, ctx).where).toBe('ffmpeg 7.1 · 本机');
    const upscale = job({
      jobId: 'up',
      kind: 'pipeline',
      providerId: 'realesrgan-ncnn-vulkan',
      modelId: 'realesrgan-x4plus@0.2.0',
      videoId: null,
      pipeline: pipeline('upscale-image'),
    });
    expect(jobRow(upscale, ctx).where).toBe('realesrgan-ncnn-vulkan realesrgan-x4plus@0.2.0 · 本机');
    expect(jobRunsOnLabel(transcode)).toBe('本机');
    expect(jobRunsOnLabel(job({ jobId: 'img', kind: 'generateImage', providerId: 'openai' }))).toBe('云端');
  });
});

describe('liveJobRowCount', () => {
  it('与任务表同一种数法：流程的步骤不另算，在跑的流程与它的转录算一行，结束的不算', () => {
    const jobs = [
      job({ jobId: 'parent', kind: 'pipeline' }),
      job({ jobId: 'step', kind: 'pipeline-step', parentJobId: 'parent' }),
      job({ jobId: 'asr', kind: 'transcribe', submitter: { kind: 'pipeline', id: 'parent' } }),
      job({ jobId: 'tc', kind: 'pipeline', providerId: 'ffmpeg' }),
      job({ jobId: 'tc-step', kind: 'pipeline-step', parentJobId: 'tc' }),
      job({ jobId: 'exp', kind: 'export', state: 'queued' }),
      job({ jobId: 'old', kind: 'export', state: 'completed', endedAt: '2026-10-01T09:05:00Z' }),
    ];
    expect(liveJobRowCount(jobs)).toBe(3);
    expect(liveJobRowCount(jobs)).toBe(taskRows([], jobs, ctx).filter((r) => r.live).length);
  });
});

describe('jobRow：智能体自己翻译', () => {
  it('标题是「翻译 · 视频 · 语言」，在哪只写本机 · Driver，第一批写进视频之前阶段是通读文稿，进度转圈，不给取消；能打开会话', () => {
    const row = jobRow(
      job({
        jobId: 'at1',
        kind: 'agentTranslate',
        videoId: 'v1',
        phase: 'generating',
        providerId: 'agent:codex',
        modelId: 'codex',
        submitter: { kind: 'agent', id: 'c1', taskId: 't1' },
        translation: { sourceDocumentId: 'd1', targetLanguage: 'en', sentences: 62 },
      }),
      ctx,
    );
    expect(row).toMatchObject({
      kind: 'agentTranslate',
      title: '翻译 · 主视频 · 英语',
      where: '本机 · Codex',
      phase: 'Agent 通读文稿',
      label: 'Agent 通读文稿',
      pct: null,
      progress: 'indet',
      action: null,
      chip: 'agent',
      conversationId: 'c1',
      projectId: 'p1',
    });
  });

  it('分批写进视频之后阶段是逐句翻译，按已覆盖的句数画百分比', () => {
    const row = jobRow(
      job({
        jobId: 'at2',
        kind: 'agentTranslate',
        videoId: 'v1',
        phase: 'generating',
        providerId: 'agent:codex',
        modelId: 'codex',
        submitter: { kind: 'agent', id: 'c1', taskId: 't1' },
        translation: { sourceDocumentId: 'd1', targetLanguage: 'en', sentences: 62 },
        progress: { done: 24, total: 62, unit: 'units' },
      }),
      ctx,
    );
    expect(row).toMatchObject({ label: 'Agent 逐句翻译 · 38%', pct: 38, progress: 38, action: null });
  });
});

describe('agentRow', () => {
  it('在跑：沿用任务状态的字，转圈，可以停止', () => {
    const row = agentRow(task({ taskId: 't1', projectId: 'p1', conversationTitle: '剪口播' }), ctx);
    expect(row).toMatchObject({
      kind: 'agent',
      label: '正在工作',
      tone: 'accent',
      progress: 'indet',
      action: { type: 'stop', taskId: 't1' },
      where: '产品发布会 › 剪口播',
      videoId: null,
      chip: null,
    });
  });

  it('会话在等批准：念「需要你确认」，不画进度条', () => {
    const row = agentRow(task({ taskId: 't2', conversationId: 'c2' }), ctx);
    expect(row).toMatchObject({ waiting: true, label: '需要你确认', tone: 'notice', progress: null, live: true });
  });

  it('会话只等智能体的提问：念「需要你回答」，胶囊上同样', () => {
    const asking: TaskContext = { ...ctx, conversations: [{ id: 'c3', projectId: 'p1', activity: 'awaiting-answer' }] };
    const row = agentRow(task({ taskId: 't4', conversationId: 'c3' }), asking);
    expect(row).toMatchObject({ waiting: true, label: '需要你回答', tone: 'notice', progress: null, live: true });
    expect(pillState(row)).toBe('需要你回答');
  });

  it('正在停止仍算进行中但不能再停；会话标题与目标相同时只写项目', () => {
    const row = agentRow(task({ taskId: 't3', status: 'stopping', goal: '剪口播', conversationTitle: '剪口播' }), ctx);
    expect(row).toMatchObject({ live: true, label: '正在停止', action: null, where: '不属于任何项目' });
  });

  it('结束了的：已完成 / 已停止 / 失败', () => {
    const tones = (['completed', 'stopped', 'failed'] as const).map((status) => agentRow(task({ taskId: status, status }), ctx));
    expect(tones.map((r) => [r.label, r.tone, r.live])).toEqual([
      ['已完成', 'positive', false],
      ['已停止', 'neutral', false],
      ['失败', 'negative', false],
    ]);
  });
});

describe('taskRows / taskGroups', () => {
  it('Agent 任务与 Job 合成一张表，后起的在前；进行中含排队与正在停止', () => {
    const rows = taskRows(
      [task({ taskId: 'a', status: 'completed', startedAt: '2026-10-01T08:00:00Z' }), task({ taskId: 'c', status: 'stopping', startedAt: '2026-10-01T10:00:00Z' })],
      [
        job({ jobId: 'b', state: 'queued', startedAt: null, createdAt: '2026-10-01T09:00:00Z' }),
        job({ jobId: 'd', state: 'failed', startedAt: '2026-10-01T11:00:00Z' }),
      ],
      ctx,
    );
    expect(rows.map((r) => r.id)).toEqual(['d', 'c', 'b', 'a']);
    const [active, history] = taskGroups(rows);
    expect(active.items.map((r) => r.id)).toEqual(['c', 'b']);
    expect(history.items.map((r) => r.id)).toEqual(['d', 'a']);
    expect([active.label, history.label]).toEqual(['进行中', '历史']);
  });

  it('只检索、问答的 Agent 任务不进表；会话外有作用、提交过 Job 或没有标记的照常列出', () => {
    const rows = taskRows(
      [
        task({ taskId: 'search', status: 'running', sideEffects: false }),
        task({ taskId: 'edit', status: 'completed', sideEffects: true }),
        task({ taskId: 'export', status: 'running', sideEffects: false }),
        task({ taskId: 'legacy', status: 'completed' }),
      ],
      [job({ jobId: 'j1', submitter: { kind: 'agent', id: 'c1', taskId: 'export' } })],
      ctx,
    );
    expect(rows.map((r) => r.id).sort()).toEqual(['edit', 'export', 'j1', 'legacy']);
  });

  it('固定流程的步骤折叠在父任务下，不单独成行；流程提交的、还在跑的转录与它合成一行', () => {
    const jobs = [
      job({ jobId: 'parent', kind: 'pipeline' }),
      job({ jobId: 'step', kind: 'pipeline-step', parentJobId: 'parent' }),
      job({ jobId: 'asr', kind: 'transcribe', submitter: { kind: 'pipeline', id: 'parent' } }),
    ];
    expect(taskRows([], jobs, ctx).map((r) => r.id)).toEqual(['parent']);
    expect(
      taskRows([], jobs, ctx, { fold: false })
        .map((r) => r.id)
        .sort(),
    ).toEqual(['asr', 'parent']);
  });

  it('转录流程（重新转录）：与它的转写合成一行，念转录的标题、阶段与转写的进度，不念「流程」与按步骤数的 50%', () => {
    const replace = { documentId: 'd1', revision: '1', fingerprint: 'f', translations: 'carry' };
    const steps = [
      { name: 'target', label: '目标', status: 'skipped' as const, jobId: null, attempts: 0, output: null },
      { name: 'transcribe', label: '转写', status: 'running' as const, jobId: 'step', attempts: 1, output: null },
    ];
    const pipeline = {
      name: 'transcribe',
      params: { videoId: 'v1', landing: { kind: 'replace', assetId: 'a1', replace } },
      steps,
      current: 1,
      stoppedAt: null,
      summary: null,
    };
    const parent = job({
      jobId: 'retx',
      kind: 'pipeline',
      assetId: null,
      modelId: 'qwen3-asr-1.7b@mlx-8bit',
      progress: { done: 2, total: 4, unit: 'steps' },
      submitter: { kind: 'agent', id: 'c1', taskId: 't1' },
      pipeline,
    });
    const asr = job({
      jobId: 'asr',
      kind: 'transcribe',
      modelId: 'qwen3-asr-1.7b@mlx-8bit',
      progress: { done: 1, total: 34, unit: 'segments' },
      submitter: { kind: 'pipeline', id: 'retx' },
    });
    const [row, ...rest] = taskRows([], [parent, asr], ctx);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      id: 'retx',
      title: '转录 · 主视频 · interview.mp4',
      kind: 'transcribe',
      kindText: '转录',
      where: 'qwen3-asr-1.7b@mlx-8bit · 本机',
      label: '识别中 · 2%',
      pct: 2,
      chip: 'agent',
      conversationId: 'c1',
      action: { type: 'cancel', jobId: 'retx' },
    });
    // 转写排队时这一行也在排队。
    expect(taskRows([], [parent, { ...asr, state: 'queued', progress: null }], ctx)[0]).toMatchObject({ id: 'retx', queued: true, label: '排队中' });
    // 转写做完、流程还在写回：仍念「转录」与它的标题，不露「流程」。
    const writing = taskRows([], [{ ...parent, phase: 'applying', progress: { done: 3, total: 4, unit: 'steps' } }, { ...asr, state: 'completed' }], ctx);
    expect(writing.find((r) => r.id === 'retx')).toMatchObject({ kind: 'transcribe', kindText: '转录', title: '转录 · 主视频 · interview.mp4' });
    // 编辑器没开着这个视频时只念种类。
    expect(jobRow(parent, { ...ctx, video: null })).toMatchObject({ title: '转录', kindText: '转录' });
  });

  it('从链接导入走到转录：与它的转录合成一行，沿用导入的 ID、标题与取消，念转录的阶段、进度与模型 · 本机', () => {
    const pipeline = { name: 'link-import', params: { host: 'youtube.com' }, steps: [], current: 0, stoppedAt: null, summary: null };
    const parent = job({ jobId: 'imp', kind: 'pipeline', providerId: 'yt-dlp', modelId: '2026.08.19', phase: 'transcribing', pipeline });
    const asr = job({
      jobId: 'asr',
      kind: 'transcribe',
      modelId: 'qwen3-asr',
      progress: { done: 62, total: 100, unit: 'seconds' },
      submitter: { kind: 'pipeline', id: 'imp' },
    });
    const [row, ...rest] = taskRows([], [parent, asr], ctx);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      id: 'imp',
      title: '从链接导入 · youtube.com',
      kind: 'transcribe',
      kindText: '转录',
      where: 'qwen3-asr · 本机',
      phase: '识别中',
      pct: 62,
      action: { type: 'cancel', jobId: 'imp' },
    });
    // 任务详情按 ID 找原样的行；转录结束后（或导入已经结束）各是各的。
    expect(
      taskRows([], [parent, asr], ctx, { fold: false })
        .map((r) => r.id)
        .sort(),
    ).toEqual(['asr', 'imp']);
    const ended = taskRows([], [parent, { ...asr, state: 'completed' }], ctx);
    expect(ended.find((r) => r.id === 'imp')).toMatchObject({
      kind: 'pipeline',
      kindText: '从链接导入',
      where: 'yt-dlp 2026.08.19 · 本机',
    });
    expect(ended.map((r) => r.id).sort()).toEqual(['asr', 'imp']);
  });

  it('从链接导入建字幕层那一步念「生成字幕」，不念导入视频', () => {
    const steps = [
      { name: 'import', label: '导入', status: 'completed' as const, jobId: null, attempts: 1, output: null },
      { name: 'captions', label: '字幕层', status: 'running' as const, jobId: null, attempts: 1, output: null },
    ];
    const pipeline = { name: 'link-import', params: { host: 'youtube.com' }, steps, current: 1, stoppedAt: null, summary: null };
    expect(jobRow(job({ jobId: 'cap', kind: 'pipeline', phase: 'applying', pipeline }), ctx).phase).toBe('生成字幕');
  });
});

describe('historyView（产品设计 §6.1）', () => {
  const now = Date.parse('2026-10-18T12:00:00Z');
  const DAY = 24 * 60 * 60 * 1000;
  const ended = (jobId: string, daysAgo: number, state: 'completed' | 'failed' | 'needs-reconciliation' = 'completed') =>
    jobRow(job({ jobId, state, phase: 'done', endedAt: new Date(now - daysAgo * DAY).toISOString() }), ctx);

  it('按结束时间排、新的在前，只列最近 20 条；展开时每次多列 50 条，接着最近的往下排', () => {
    const rows = Array.from({ length: 25 }, (_, i) => ended(`j${i}`, (25 - i) / 10));
    const view = historyView(rows, { now, clearedAt: null, more: 0 });
    expect(view.items).toHaveLength(HISTORY_LIMIT);
    expect(view.items[0]!.id).toBe('j24');
    expect([view.older, view.expanded]).toEqual([5, 0]);
    const all = historyView(rows, { now, clearedAt: null, more: HISTORY_PAGE });
    expect(all.items).toHaveLength(25);
    expect([all.older, all.expanded]).toEqual([0, 5]);
    expect(all.clearable).toHaveLength(HISTORY_LIMIT);
  });

  it('上千条时只画出点开的那几批：每次 50 条，按结束时间往更早的接着列', () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ended(`j${i}`, i / 100));
    const once = historyView(rows, { now, clearedAt: null, more: HISTORY_PAGE });
    expect(once.items).toHaveLength(HISTORY_LIMIT + HISTORY_PAGE);
    expect(once.items.map((r) => r.id).slice(18, 22)).toEqual(['j18', 'j19', 'j20', 'j21']);
    expect([once.older, once.expanded]).toEqual([1200 - 70, 50]);
    const twice = historyView(rows, { now, clearedAt: null, more: 2 * HISTORY_PAGE });
    expect(twice.items).toHaveLength(120);
    expect(twice.items.at(-1)!.id).toBe('j119');
  });

  it('展开也列出清空过的与 30 天前的，顺序不变', () => {
    const rows = [ended('old', 40), ended('cleared', 2), ended('new', 0.5)];
    const view = historyView(rows, { now, clearedAt: now - DAY, more: HISTORY_PAGE });
    expect(view.items.map((r) => r.id)).toEqual(['new', 'cleared', 'old']);
    expect(view.clearable.map((r) => r.id)).toEqual(['new']);
  });

  it('结束超过 30 天的不列；清空过的（不晚于 clearedAt 结束）不列，之后结束的照常列出', () => {
    const rows = [ended('old', 31, 'failed'), ended('edge', 29), ended('before', 2), ended('after', 0.5)];
    const view = historyView(rows, { now, clearedAt: now - DAY, more: 0 });
    expect(view.items.map((r) => r.id)).toEqual(['after']);
    expect(view.older).toBe(3);
    expect(historyView(rows, { now, clearedAt: null, more: 0 }).items.map((r) => r.id)).toEqual(['after', 'before', 'edge']);
  });

  it('要用户决定的（结果不明）不受上限、30 天与清空的限制，也不在能清空的里', () => {
    const ask = ended('ask', 60, 'needs-reconciliation');
    expect(ask.attention).toBe(true);
    expect(ended('done', 1).attention).toBe(false);
    const rows = [...Array.from({ length: 22 }, (_, i) => ended(`j${i}`, 1 + i / 100)), ask];
    const view = historyView(rows, { now, clearedAt: now, more: 0 });
    expect(view.items.map((r) => r.id)).toEqual(['ask']);
    expect(view.clearable).toEqual([]);
    const open = historyView(rows, { now, clearedAt: null, more: 0 });
    expect(open.items).toHaveLength(HISTORY_LIMIT + 1);
    expect(open.clearable.map((r) => r.id)).not.toContain('ask');
  });

  it('清空到能清空的里最晚的结束时间；没有可清的是 null', () => {
    const rows = [ended('a', 3), ended('b', 1)];
    expect(clearedUpTo(rows)).toBe(now - DAY);
    expect(clearedUpTo([])).toBeNull();
    const cleared = historyView([...rows, ended('c', 0.1)], { now, clearedAt: clearedUpTo(rows), more: 0 });
    expect(cleared.items.map((r) => r.id)).toEqual(['c']);
  });
});
