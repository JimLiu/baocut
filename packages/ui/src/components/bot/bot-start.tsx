import { DEFAULT_AGENT_MODE, type BotDefinitionSummary } from '@baocut/protocol';
import { ToastQueue } from '@react-spectrum/s2';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { sendFailureMessage } from '../../model/agent-skills.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { definitionDraftKey, holdBotDraft } from '../../state/bot-draft.ts';
import { useBotCall } from './bot-actions.ts';
import { CoordinatorBar, DisabledBar } from './bot-bars.tsx';
import { BotIntro } from './bot-intro.tsx';
import { useCoordinatorPick } from './bot-pick.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import { Composer } from '../composer.tsx';

const column = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0, minHeight: 0 });
const scroll = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, minHeight: 0, overflowY: 'auto' });

/** 没用过的 bot 没有会话可以 @，也没有在等的任务。 */
const NO_SCOPE = { projectId: null, conversationId: null };

/**
 * 还没用过的内置 bot（docs/design/bots §6.3）：开场页加输入框，发第一句时才建出来，建好以后 BotPage 原地换成它的对话。
 * 第二步没发成时 bot 已经在了，话、图片和文件跟着搬过去，留在输入框里。没启用的先启用，不给输入框。
 */
export function BotStart({ definition }: { definition: BotDefinitionSummary }) {
  const runtime = useRuntime();
  const call = useBotCall();
  const agent = useCoordinatorPick({ channel: null, definition, started: false });
  const draftKey = definitionDraftKey(definition.id);
  const enabled = definition.isDefault || definition.enabled;

  return (
    <section className={column} aria-label={definition.name}>
      <div className={`${scroll} bc-scroll`}>
        <BotIntro channel={null} definition={definition} draftKey={draftKey} />
      </div>
      {enabled ? (
        <>
          {agent?.issue ? <CoordinatorBar issue={agent.issue} target={{ definitionId: definition.id }} agents={null} /> : null}
          <Composer
            draftKey={draftKey}
            role="channel"
            driverId={null}
            model={null}
            effort={null}
            lockedTo={null}
            onAgentChange={() => {}}
            botAgent={agent ?? PENDING_AGENT}
            accessMode={DEFAULT_AGENT_MODE}
            onAccessModeChange={() => {}}
            busy={false}
            placeholder={B.composer.placeholder}
            autoFocus
            mentionScope={NO_SCOPE}
            onSend={async (text, attachments, skills, { skipProjectBrand, localPaths }) => {
              const release = holdBotDraft(definition.id);
              const started = await call('channels.startDefinition', { definitionId: definition.id });
              const conversationId = started?.channel.conversationId ?? null;
              try {
                if (!conversationId) return false;
                await runtime.send(conversationId, text, undefined, attachments.map((a) => a.id), undefined, skills, undefined, { skipProjectBrand, localPaths });
                return true;
              } catch (error) {
                ToastQueue.negative(sendFailureMessage(error), { timeout: 5000 });
                return false;
              } finally {
                release(conversationId);
              }
            }}
          />
        </>
      ) : (
        <DisabledBar definition={definition} />
      )}
    </section>
  );
}

/** Agent 视图还没到：先不画选择器。 */
export const PENDING_AGENT = { driverId: null, issue: null, picker: () => null, hideAccess: true };
