import { describe, expect, it } from 'vitest';
import { renderSkill } from '@openartifactsai/harness-kit';
import { ARTIFACT_RULES, BUNDLED_TOOLS, OFFERED_TYPES, PODCAST_DIGEST_TEMPLATE, adaptSkill } from './artifact-texts.ts';

/** 和 `ArtifactsService` 一样渲染：只写 BaoCut 提供的类型，作品由会话里的卡片打开。 */
const render = async () =>
  (await renderSkill(null, { command: 'artifacts', agentName: 'BaoCut', tools: 'native', opens: 'host', builtins: OFFERED_TYPES, cards: true })).skill;

describe('给智能体的作品说明（对着装着的那一版 Open Artifacts）', () => {
  it('skill 里没有动画作品，提供的类型都在', async () => {
    const adapted = adaptSkill(await render());
    // 上游只写声明过的类型：哪天又把视频、动画、GIF 指到 motion，这里会失败。
    const withoutRules = adapted.body.replace(ARTIFACT_RULES, '');
    expect(withoutRules).not.toMatch(/\bmotion\b|animated film|\bfilm\b/i);
    expect(adapted.description).not.toMatch(/motion piece|animated video|a promo/);
    expect(adapted.description).toMatch(/Not for videos, animations or GIFs/);
    for (const type of OFFERED_TYPES) expect(adapted.body).toContain(`\`${type}\``);
    // 作品从卡片打开，回复里不给带端口的页面地址：上游自己写着，规则里不再重复。
    expect(withoutRules).toMatch(/card/);
    // 规则里写明：会话专用的视频链接不进作品
    expect(ARTIFACT_RULES).toContain('`/videos/…` links open only in the conversation');
    // 用户给自己的智能体装的 Open Artifacts 插件在会话里也看得到：写明只用 BaoCut 给的工具
    expect(ARTIFACT_RULES).toContain('only with the artifact tools BaoCut gives you');
  });

  it('BaoCut 的规则放在最前面的一节；daemon 已经写进正文时（标题是 harness 名）不重复', async () => {
    const skill = await render();
    const adapted = adaptSkill(skill);
    expect(adapted.body.match(/^## .*/m)?.[0]).toBe("## BaoCut's rules");
    expect(adapted.body.match(/^## /gm)?.length).toBe((skill.body.match(/^## /gm)?.length ?? 0) + 1);
    expect(adapted.etag).not.toBe(skill.etag);
    expect(adapted.body).toContain(`open-artifacts://type/${PODCAST_DIGEST_TEMPLATE}`);
    expect(adaptSkill(adapted).body).toBe(adapted.body);
    const first = skill.body.search(/^## /m);
    const fromDaemon = `${skill.body.slice(0, first)}## baocut's rules\n\nThese are the rules of baocut.\n\n${ARTIFACT_RULES}\n\n${skill.body.slice(first)}`;
    expect(adaptSkill({ ...skill, body: fromDaemon }).body).toBe(adapted.body);
  });

  it('工具定义里可选的类型没有 motion', () => {
    expect(JSON.stringify(BUNDLED_TOOLS)).not.toMatch(/\bmotion\b/);
    expect(JSON.stringify(BUNDLED_TOOLS)).toMatch(/data, sheets, page, other/);
    expect(BUNDLED_TOOLS.map((def) => def.name)).toEqual(['Artifact', 'ArtifactData', 'ArtifactComments']);
  });
});
