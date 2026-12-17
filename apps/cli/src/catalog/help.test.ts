import { LOCALES, setLocale } from '@baocut/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminBucket } from '../admin/index.ts';
import { CliError } from '../envelope.ts';
import { buildTree, commandOf, needsConfirmation, renderToolNames, summaryOf } from './command-tree.ts';
import { extractGlobals, parseToolArgs } from './flags.ts';
import { HELP_MAX_LINES, displayWidth, exampleCommand, renderCommandHelp, renderGroupHelp, renderMainHelp } from './help.ts';
import { loadSnapshot } from './snapshot.ts';
import { findTool, specOf } from './spec.ts';

const snapshot = loadSnapshot();
if (!snapshot) throw new Error('没有目录快照：先运行 npm run build:catalog');
const admin = [{ name: 'models', verbs: ['configure', 'accounts', 'usage', 'default', 'remove'] }, { name: 'settings' }, { name: 'web' }];

afterEach(() => {
  vi.unstubAllEnvs();
  setLocale('zh-Hans');
});

describe('帮助', () => {
  it.each(['zh-Hans', 'en'] as const)('一屏帮助不超过 40 行（%s）', (locale) => {
    vi.stubEnv('BAOCUT_LOCALE', locale);
    setLocale(locale);
    const text = renderMainHelp(snapshot.tools, admin);
    const lines = text.split('\n');
    expect(lines.length).toBeLessThanOrEqual(HELP_MAX_LINES);
    // 每个一级动词与多动词的名词组各占一行；只有一个动词的名词写成 `名词 动词`，共用几行。
    const tree = buildTree(snapshot.tools);
    for (const verb of tree.verbs.keys()) expect(lines.some((line) => line.startsWith(`  ${verb} `))).toBe(true);
    for (const [noun, commands] of tree.nouns) {
      if (commands.size > 1) expect(lines.some((line) => line.startsWith(`  ${noun} `)), noun).toBe(true);
      else expect(lines.some((line) => line.includes(`${noun} ${[...commands.keys()][0]}`)), noun).toBe(true);
    }
    for (const line of lines) expect(displayWidth(line), line).toBeLessThanOrEqual(100);
    expect(text).toContain('help <command>');
    expect(text).toContain('spec [<name>]');
  });

  // 真实的管理桶占后半屏好几行，各语言「更多」的宽度也不一样；cli-e2e 在没有引擎的 CI 上跳过，这里按目录快照核对。
  it.each(LOCALES)('带上真实的管理桶也不超过 40 行、不超过 100 列（%s）', (locale) => {
    vi.stubEnv('BAOCUT_LOCALE', locale);
    setLocale(locale);
    const lines = renderMainHelp(snapshot.tools, adminBucket.entries).split('\n');
    expect(lines.length).toBeLessThanOrEqual(HELP_MAX_LINES);
    expect(lines[0]).toContain('baocut status');
    expect(lines.find((line) => line.startsWith('  music '))).toContain('ACE Music https://acemusic.ai');
    expect(renderCommandHelp(buildTree(snapshot.tools).verbs.get('music')!)).toContain('ACE Music https://acemusic.ai');
    for (const line of lines) expect(displayWidth(line), line).toBeLessThanOrEqual(100);
  });

  it('pairs only adjacent short flows as needed, preserving summaries and aligning by display width', () => {
    // 缩进和命令名列占 10 列，wide 超出半行一列，left 与 right 各占整整半行。
    const flows = { first: 'Start', wide: 'x'.repeat(41), left: 'Ａ'.repeat(20), right: 'x'.repeat(40), next: 'Load', last: 'Save' };
    const tools = Object.entries(flows).map(([name, description]) => ({ ...snapshot.tools[0]!, name, description }));
    const roomy = renderMainHelp(tools, []).split('\n');
    const entries = Array.from({ length: HELP_MAX_LINES + 1 - roomy.length }, (_, i) => ({ name: `admin${i}${'x'.repeat(50)}` }));
    const compact = renderMainHelp(tools, entries).split('\n');
    expect(compact).toHaveLength(HELP_MAX_LINES);
    const [first, wide, left, right, next, last] = roomy.slice(2, 8);
    expect(compact.slice(2, 7)).toEqual([first, wide, `${left}${right}`, next, last]);
  });

  it('名词组的动词一行排不下时整个略去、以 … 收尾，不折行；help <名词> 仍列全部', () => {
    const base = snapshot.tools.find((tool) => tool.name === 'videos_list')!;
    const verbs = Array.from({ length: 20 }, (_, i) => `step-${String(i).padStart(2, '0')}`);
    const tools = [...snapshot.tools, ...verbs.map((verb) => ({ ...base, name: `widgets_${verb.replace('-', '_')}` }))];
    const lines = renderMainHelp(tools, admin).split('\n');
    const row = lines.filter((line) => line.startsWith('  widgets '));
    expect(row).toHaveLength(1);
    expect(displayWidth(row[0]!)).toBeLessThanOrEqual(100);
    expect(row[0]).toMatch(/ · …$/);
    const shown = row[0]!.slice('  widgets '.length).trim().split(' · ').slice(0, -1);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown).toEqual(verbs.slice(0, shown.length));
    const group = renderGroupHelp(tools, 'widgets', undefined)!;
    for (const verb of verbs) expect(group).toContain(`  ${verb} `);
    // 目录里真实的名词组同样：排得下的全列，排不下的是按目录顺序的前几个。
    const tree = buildTree(snapshot.tools);
    for (const [noun, commands] of tree.nouns) {
      if (commands.size === 1) continue;
      const line = lines.find((l) => l.startsWith(`  ${noun} `))!;
      expect(displayWidth(line), noun).toBeLessThanOrEqual(100);
      const listed = line.slice(2 + noun.length).trim().split(' · ');
      const cut = listed.at(-1) === '…';
      const named = cut ? listed.slice(0, -1) : listed;
      const all = [...commands.keys()];
      expect(named, noun).toEqual(cut ? all.slice(0, named.length) : all);
    }
  });

  it('bounds growing command groups while preserving full group discovery', () => {
    const tools = Array.from({ length: 12 }, (_, index) => ({
      ...snapshot.tools[0]!,
      name: `samples_long_command_${index}`,
    }));
    const main = renderMainHelp(tools, []);
    const line = main.split('\n').find((entry) => entry.startsWith('  samples '))!;
    expect(displayWidth(line)).toBeLessThanOrEqual(100);
    expect(line).toMatch(/…$/);
    const preview = line.trim().slice('samples'.length).trim().split(' · ');
    expect(preview.pop()).toBe('…');
    const verbs = tools.map((tool) => commandOf(tool).verb);
    expect(preview.length).toBeGreaterThan(0);
    expect(preview).toEqual(verbs.slice(0, preview.length));
    expect(preview.length).toBeLessThan(verbs.length);
    expect(main).toContain('help <command>');
    const group = renderGroupHelp(tools, 'samples', undefined)!;
    for (const tool of tools) expect(group).toContain(commandOf(tool).verb);
  });

  it('只有一个动词的名词并排成「名词 动词」，排在多动词的名词之后、保持顺序；多动词的名词仍各占一行', () => {
    const base = snapshot.tools.find((tool) => tool.name === 'videos_list')!;
    const tools = [
      { ...base, name: 'alpha_run' },
      { ...base, name: 'videos_list' },
      { ...base, name: 'videos_inspect' },
      { ...base, name: 'beta_go' },
      { ...base, name: 'gamma_list' },
      { ...base, name: 'gamma_show' },
      { ...base, name: 'delta_fix' },
    ];
    const lines = renderMainHelp(tools, []).split('\n');
    const objects = lines.slice(lines.indexOf(lines.find((l) => l.startsWith('  videos '))!));
    expect(objects[0]).toMatch(/^ {2}videos +list · inspect$/);
    expect(objects[1]).toMatch(/^ {2}gamma +list · show$/);
    expect(objects[2]).toBe('  alpha run   beta go   delta fix');
    expect(lines.filter((l) => l.startsWith('  alpha ') || l.startsWith('  beta '))).toEqual(['  alpha run   beta go   delta fix']);
    // 名词列的宽度只按多动词的名词算。
    expect(objects[0]!.indexOf('list')).toBe(2 + 'videos'.length + 3);
  });

  it('真实目录里只有一个动词的名词（browser read 等）共用一行，不各占一行', () => {
    const tree = buildTree(snapshot.tools);
    const singles = [...tree.nouns].filter(([, commands]) => commands.size === 1).map(([noun, commands]) => `${noun} ${[...commands.keys()][0]}`);
    expect(singles).toContain('browser read');
    const lines = renderMainHelp(snapshot.tools, adminBucket.entries).split('\n');
    const sharedLines = lines.filter((line) => singles.some((word) => line.includes(word)));
    expect(sharedLines.length).toBeLessThan(singles.length);
    // 没有一个单动词名词独占一行（`  browser   read` 那样）。
    for (const word of singles) {
      const [noun, verb] = word.split(' ');
      expect(lines.some((line) => new RegExp(`^ {2}${noun} {2,}${verb}$`).test(line)), word).toBe(false);
    }
    expect(lines.length).toBeLessThanOrEqual(40);
  });

  it('omits an oversized first command without inventing a partial name', () => {
    const tools = [{ ...snapshot.tools[0]!, name: `samples_${'a'.repeat(120)}` }];
    const line = renderMainHelp(tools, []).split('\n').find((entry) => entry.startsWith('  samples '))!;
    expect(line.trim()).toBe('samples   …');
    expect(renderGroupHelp(tools, 'samples', undefined)).toContain('a'.repeat(120));
  });

  it('每条命令的帮助都能派生，带参数、效果与示例', () => {
    const names = snapshot.tools.map((tool) => tool.name);
    for (const tool of snapshot.tools) {
      const command = commandOf(tool);
      const text = renderCommandHelp(command, names);
      expect(text.startsWith(`baocut ${command.display}`)).toBe(true);
      for (const field of Object.keys((tool.inputSchema.properties ?? {}) as object)) {
        expect(text).toContain(`--${field.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`);
      }
      if (tool.examples.length) expect(text).toContain(`baocut ${command.display}`);
    }
    const group = renderGroupHelp(snapshot.tools, 'models', admin[0]);
    expect(group).toContain('capabilities');
    expect(group).toContain('configure');
  });

  it('目录示例写成的命令行解析回同一组参数', async () => {
    for (const tool of snapshot.tools) {
      const command = commandOf(tool);
      for (const example of tool.examples) {
        const line = exampleCommand(command, example.args);
        // 要确认的命令的示例带 `--yes`：CLI 自己的旗标先取出来，与 `runCli` 一样。
        const { globals, rest: words } = extractGlobals(shellSplit(line).slice(1 + command.display.split(' ').length));
        expect(globals.yes, line).toBe(needsConfirmation(tool));
        const parsed = await parseToolArgs(command, words, globals, {
          cwd: '/',
          readFile: async () => {
            throw new Error('示例不读文件');
          },
          readStdin: async () => '',
        });
        expect(parsed, `${tool.name}: ${line}`).toEqual(example.args);
      }
    }
  });

  it('要确认的命令（videos delete、models install）：示例与通用旗标带 --yes', () => {
    const tree = buildTree(snapshot.tools);
    for (const display of [
      ['videos', 'delete'],
      ['models', 'install'],
    ]) {
      const command = tree.nouns.get(display[0]!)!.get(display[1]!)!;
      const text = renderCommandHelp(command);
      const examples = text.split('\n').filter((line) => line.startsWith(`  baocut ${command.display}`));
      expect(examples.length, command.display).toBeGreaterThan(0);
      for (const line of examples) expect(line).toMatch(/ --yes$/);
      expect(text).toMatch(/\n  --yes  /);
    }
    const wait = renderCommandHelp(tree.nouns.get('jobs')!.get('wait')!);
    expect(wait).toContain('--timeout <s>');
    expect(wait).not.toContain('--no-wait');
    // 说明是给模型的「最多 50 秒」；CLI 另写一句它一直等到终态。
    expect(wait).toContain('CLI 里的 `jobs wait` 一直等到任务结束，不受 50 秒的限制');
    // 工具自己有 project 字段时，--project 只在参数里出现一次。
    const create = renderCommandHelp(tree.nouns.get('videos')!.get('create')!);
    expect(create.match(/--project/g)).toHaveLength(1);
    expect(renderCommandHelp(tree.nouns.get('videos')!.get('inspect')!)).toContain('--project <dir>');
  });

  it('说明里的工具名写成命令；摘要取第一句', () => {
    const names = snapshot.tools.map((tool) => tool.name);
    expect(renderToolNames('先用 videos_inspect，再 edits_apply；transcribe 不动', names)).toBe(
      '先用 baocut videos inspect，再 baocut edits apply；transcribe 不动',
    );
    expect(renderToolNames('videos_import_package', names)).toBe('baocut videos import-package');
    expect(summaryOf('列出工作目录里的视频（含 video.db 的子目录）。第二句。')).toBe('列出工作目录里的视频（含 video.db 的子目录）。');
  });
});

describe('spec', () => {
  it('整个目录与一项都带接口版本，能当 JSON 解析', () => {
    const whole = JSON.parse(JSON.stringify(specOf(snapshot, snapshot.editOps, undefined))) as Record<string, unknown>;
    expect(whole.interfaceVersion).toBe(snapshot.interfaceVersion);
    expect(whole.tools).toHaveLength(snapshot.tools.length);
    for (const name of ['videos_inspect', 'videos.inspect', 'videos inspect']) {
      expect(specOf(snapshot, snapshot.editOps, name)).toMatchObject({
        interfaceVersion: snapshot.interfaceVersion,
        tool: { name: 'videos_inspect' },
      });
    }
    expect(findTool(snapshot.tools, 'videos.import-package')?.name).toBe('videos_import_package');
    expect(specOf(snapshot, snapshot.editOps, 'transcribe')).toMatchObject({ tool: { name: 'transcribe', effect: 'job' } });
  });

  it('edits.<操作> 给操作的 schema；不认识的名字是 INVALID_ARGUMENTS', () => {
    expect(specOf(snapshot, snapshot.editOps, 'edits.renameVideo')).toMatchObject({ operation: { type: 'renameVideo' } });
    expect(specOf(snapshot, snapshot.editOps, 'renameVideo')).toMatchObject({ operation: { type: 'renameVideo' } });
    expect(specOf(snapshot, snapshot.editOps, 'edits.apply')).toMatchObject({ tool: { name: 'edits_apply' } });
    expect(() => specOf(snapshot, snapshot.editOps, 'edits.nope')).toThrow(CliError);
    expect(() => specOf(snapshot, snapshot.editOps, 'nope')).toThrow(CliError);
  });
});

/** 按 POSIX shell 的单引号规则切词（`exampleCommand` 只用单引号）。 */
function shellSplit(line: string): string[] {
  const words: string[] = [];
  let word = '';
  let quoted = false;
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (quoted) {
      if (char === "'") quoted = false;
      else word += char;
    } else if (char === "'") {
      quoted = true;
      started = true;
    } else if (char === '\\' && line[i + 1] === "'") {
      word += "'";
      i++;
    } else if (char === ' ') {
      if (started) words.push(word);
      word = '';
      started = false;
    } else {
      word += char;
      started = true;
    }
  }
  if (started) words.push(word);
  return words;
}
