import { describe, expect, it } from 'vitest';
import { renderSkill } from '@openartifactsai/harness-kit';
import { TOOL_DEFINITIONS } from '@openartifactsai/protocol';
import { ARTIFACT_RULES, BUNDLED_TOOLS, OFFERED_TYPES, PODCAST_DIGEST_TEMPLATE, adaptSkill, offeredTools } from './artifact-texts.ts';

describe('给智能体的作品说明（对着装着的那一版 Open Artifacts）', () => {
  it('skill 里没有动画作品：不再把视频、动画、GIF 指到 motion，其余类型还在', async () => {
    const { skill } = await renderSkill(null, { command: 'artifacts', agentName: 'BaoCut', tools: 'native', opens: 'host' });
    // 原文确实写着 motion：上游哪天去掉了，这份改写也就不需要了。
    expect(skill.body).toMatch(/`motion`/);
    const adapted = adaptSkill(skill);
    // 规则里写明：会话专用的视频链接不进作品，回复里不给带端口的页面地址
    expect(ARTIFACT_RULES).toContain('`/videos/…` links open only in the conversation');
    expect(ARTIFACT_RULES).toContain('`http://127.0.0.1:…`');
    // 用户给自己的智能体装的 Open Artifacts 插件在会话里也看得到：写明只用 BaoCut 给的工具
    expect(ARTIFACT_RULES).toContain('only with the artifact tools BaoCut gives you');
    const withoutRules = adapted.body.replace(ARTIFACT_RULES, '');
    expect(withoutRules).not.toMatch(/`motion`|"motion"|Motion film|animated film|\bfilm\b/);
    expect(adapted.description).not.toMatch(/motion piece|animated video|a promo/);
    expect(adapted.description).toMatch(/Not for videos, animations or GIFs/);
    for (const type of OFFERED_TYPES) expect(adapted.body).toContain(`\`${type}\``);
    // 只动了那几处：长度差不大，段落结构不变。
    expect(adapted.body.match(/^## /gm)?.length).toBe((skill.body.match(/^## /gm)?.length ?? 0) + 1);
    expect(adapted.etag).not.toBe(skill.etag);
  });

  it('BaoCut 的规则放在最前面的一节；daemon 已经写进正文时（标题是 harness 名）不重复', async () => {
    const { skill } = await renderSkill(null, { command: 'artifacts', agentName: 'BaoCut', tools: 'native', opens: 'host' });
    const adapted = adaptSkill(skill);
    expect(adapted.body.match(/^## .*/m)?.[0]).toBe("## BaoCut's rules");
    expect(adapted.body).toContain(`open-artifacts://type/${PODCAST_DIGEST_TEMPLATE}`);
    expect(adaptSkill(adapted).body).toBe(adapted.body);
    const first = skill.body.search(/^## /m);
    const fromDaemon = `${skill.body.slice(0, first)}## baocut's rules\n\nThese are the rules of baocut.\n\n${ARTIFACT_RULES}\n\n${skill.body.slice(first)}`;
    expect(adaptSkill({ ...skill, body: fromDaemon }).body).toBe(adapted.body);
  });

  it('工具定义里可选的类型没有 motion，别的不变', () => {
    expect(JSON.stringify(TOOL_DEFINITIONS)).toMatch(/\bmotion\b/);
    expect(JSON.stringify(BUNDLED_TOOLS)).not.toMatch(/\bmotion\b/);
    expect(JSON.stringify(BUNDLED_TOOLS)).toMatch(/data, sheets, page, other/);
    expect(offeredTools(TOOL_DEFINITIONS).map((def) => def.name)).toEqual(['Artifact', 'ArtifactData', 'ArtifactComments']);
  });
});
