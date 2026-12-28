import { sameAgentParts, type BotDefinitionSummary, type Channel } from '@baocut/protocol';
import { Button, Link, ProgressCircle } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { channelLook } from '../../model/bot.ts';
import { acceptsKey, definitionRow, followsDefault, starterText } from '../../model/bots.ts';
import { useShell } from '../../state/shell-store.ts';
import { focusComposer, useBotCall } from './bot-actions.ts';
import { describeAgents, describeParts, resolveBotAgents, useBotAgentEnv } from './bot-agents.ts';
import { BotLanguageField } from './bot-language.tsx';
import { BotNeeds } from './bot-needs.tsx';
import { useBotReadiness } from './bot-readiness.ts';
import { BOTS_COPY as B } from './bots-copy.ts';
import { BotGlyph, HUE } from './channel-glyph.tsx';

const inner = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 12,
  width: 'full',
  maxWidth: 560,
  margin: 'auto',
  paddingX: 24,
  paddingY: 32,
  boxSizing: 'border-box',
  textAlign: 'center',
});
const glyph = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  size: 56,
  borderRadius: 'xl',
  backgroundColor: { default: 'gray-100', isTinted: '--bc-hue-tint' },
});
const glyphIcon = style({ '--iconWidth': { type: 'width', value: 28 }, transform: 'scale(1.4)', display: 'flex' });
const title = style({ margin: 0, marginTop: 4, font: 'title-xl', color: 'gray-900' });
const summaryText = style({ margin: 0, font: 'ui', color: 'gray-800' });
const hint = style({ margin: 0, font: 'ui-sm', color: 'gray-600' });
const starters = style({ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 8 });
const language = style({ marginTop: 8, textAlign: 'start' });
const models = style({ margin: 0, marginTop: 8, font: 'ui-sm', color: 'gray-700' });
const needs = style({ width: 'full', marginTop: 12, textAlign: 'start' });
const needsTitle = style({ margin: 0, marginBottom: 8, font: 'ui-sm', fontWeight: 'bold', color: 'gray-700' });
const checking = style({ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, font: 'ui-sm', color: 'gray-600' });

/** 自己建的 bot 不挑输入。 */
const ANY_INPUT = ['text', 'url', 'media'] as const;

const firstLine = (purpose: string): string => purpose.trim().split('\n')[0]!.trim();

/**
 * bot 的开场页（docs/design/bots §4.6、§10.3、§11.3，原型 page-bot-intro.jsx）：对话还空着时占着中间栏。名称与一句话介绍、
 * 能给它什么、起手提示、输出语言、用的是哪个模型，以及还没准备好的东西；没准备好也能直接发消息。
 * 归档的只读、没启用的先启用：只剩名字、它做什么和接受什么，其余等能用了再说。
 */
export function BotIntro({ channel, definition, draftKey }: { channel: Channel | null; definition: BotDefinitionSummary | null; draftKey: string }) {
  const env = useBotAgentEnv();
  const go = useShell((s) => s.go);
  const call = useBotCall();
  const live = channel ? !channel.archived : !!definition && (definition.isDefault || definition.enabled);
  const agents = channel?.agents ?? null;
  const { readiness, error } = useBotReadiness(
    live ? (channel ? { channelId: channel.id } : { definitionId: definition!.id }) : null,
    // 换了模型，或 Agent 的状态变了，再问一次
    `${JSON.stringify(agents)}|${env?.drivers.map((d) => `${d.id}:${d.state}`).join()}`,
  );
  const look = channel ? channelLook(channel) : definitionRow(definition!);
  const name = channel?.name ?? definition!.name;
  // 内置 bot 的跟着界面语言走；自己建的 bot 用起草它的智能体写下的那几条。
  const starterTexts = definition?.starters ?? channel?.starters ?? [];
  const summary = definition?.summary || firstLine(channel?.purpose ?? '') || B.intro.anything;
  const open = readiness?.items.filter((item) => item.state !== 'ready') ?? [];

  const setLanguage = (outputLanguage: string | null) =>
    void (channel
      ? call('channels.update', { id: channel.id, patch: { outputLanguage } })
      : call('channels.startDefinition', { definitionId: definition!.id, overrides: { outputLanguage } }));
  const fill = (text: string) => {
    useShell.getState().setDraft(draftKey, starterText(text));
    focusComposer(draftKey);
  };

  return (
    <div className={inner}>
      <span className={`${glyph({ isTinted: !!look.color })}${look.color ? ` ${HUE[look.color]}` : ''}`} aria-hidden="true">
        <span className={glyphIcon}>
          <BotGlyph icon={look.icon} color={look.color} />
        </span>
      </span>
      <h2 className={title}>{name}</h2>
      <p className={summaryText}>{summary}</p>
      {channel?.archived ? null : <p className={hint}>{B.intro.hint(B.intro.accepts[acceptsKey(definition?.accepts ?? ANY_INPUT)])}</p>}
      {live && starterTexts.length ? (
        <div className={starters} role="group" aria-label={B.intro.starters}>
          {starterTexts.map((text) => (
            <Button key={text} size="S" variant="secondary" fillStyle="outline" onPress={() => fill(text)}>
              {text}
            </Button>
          ))}
        </div>
      ) : null}
      {live && definition?.asksOutputLanguage ? (
        <div className={language}>
          <BotLanguageField
            compact
            label={definition.id === 'subtitle-translate' ? B.intro.translateTo : B.intro.language}
            value={channel?.outputLanguage ?? null}
            onChange={setLanguage}
          />
        </div>
      ) : null}
      {live && env ? (
        <p className={models}>
          {modelLine(env, agents, channel?.driverId ?? null)}{' '}
          {resolveBotAgents(agents, env).coordinator.parts ? null : <Link onPress={() => go({ tab: 'settings', section: 'agent' })}>{B.intro.models.setUp}</Link>}
        </p>
      ) : null}
      {live && !readiness && !error ? (
        <span className={checking} role="status">
          <ProgressCircle size="S" isIndeterminate aria-label={B.intro.ready.checking} />
          {B.intro.ready.checking}
        </span>
      ) : null}
      {live && error ? <span className={checking}>{B.intro.ready.failed}</span> : null}
      {open.length ? (
        <section className={needs}>
          <h3 className={needsTitle}>{open.some((item) => item.state === 'missing') ? B.intro.ready.missing : B.intro.ready.paid}</h3>
          <BotNeeds items={open} />
        </section>
      ) : null}
    </div>
  );
}

function modelLine(env: NonNullable<ReturnType<typeof useBotAgentEnv>>, agents: Channel['agents'] | null, current: Channel['driverId'] | null): string {
  const { coordinator, threads } = resolveBotAgents(agents, env, current);
  if (!followsDefault(agents) || !sameAgentParts(coordinator.parts, threads.parts)) return B.intro.models.custom(describeAgents(env, agents, current));
  return threads.parts ? B.intro.models.default(describeParts(env, threads.parts)) : B.intro.models.none;
}
