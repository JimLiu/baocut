import { getLocale, newId } from '@baocut/protocol';
import { formatMode, parseModeOption } from './approvals-output.ts';
import { M } from './chat-copy.ts';
import { defineNoun } from './context.ts';
import { followTurn } from './follow.ts';
import { parseChatSkill } from './skills-output.ts';
import { parseChatTemplate } from './templates-output.ts';

/**
 * `baocut chat <消息>`：在会话里发一条消息，跟到这次任务结束。给人读时回复正文流到 stdout、工具调用与提示流到 stderr；
 * `--json` 时过程全部写 stderr，stdout 只有最后的信封（`{conversationId, taskId, status}`）。任务失败时退出码 1。
 * 审批：`--yes` 自动批准（仅当前会话）；终端里逐个问；不在终端里又没给 `--yes` 时拒绝并说明。
 */
export const chat = defineNoun({
  name: 'chat',
  get usage() {
    return M.help;
  },
  options: {
    project: { type: 'string' },
    conversation: { type: 'string' },
    template: { type: 'string' },
    skill: { type: 'string' },
    mode: { type: 'string' },
    yes: { type: 'boolean' },
  },
  async run(ctx) {
    const { client, values } = ctx;
    const text = ctx.args.join(' ').trim();
    if (!text) throw ctx.usageError(M.missingMessage);
    const mode = ctx.parse(() => parseModeOption(values.mode));
    // 模板按 CLI 的输出语言挂（模板包规范 §3.6），和 `baocut templates show` 看到的是同一版本。
    const parsedTemplate = ctx.parse(() => parseChatTemplate(values.template));
    const template = parsedTemplate ? { ...parsedTemplate, language: getLocale() } : undefined;
    const skill = ctx.parse(() => parseChatSkill(values.skill));

    // 先查模板，免得为一个挂不上的模板新建一个空会话（没有这个模板时 Runtime 报 TEMPLATE_NOT_FOUND）。
    if (template) {
      const { manifest } = (await client.request('templates.get', { id: template.id, language: template.language })).template;
      if (manifest.kind !== 'scene') {
        throw ctx.usageError(M.templateIsExample(manifest.title, manifest.id));
      }
    }
    let conversationId = values.conversation;
    if (!conversationId) {
      const projectId = values.project ? (await client.request('projects.open', { path: ctx.resolve(values.project) })).project.id : null;
      const { conversation } = await client.request('conversations.create', { projectId, commandId: newId('cmd') });
      conversationId = conversation.id;
      ctx.log(M.sessionCreated(conversation.id, conversation.cwd));
    }
    const id = conversationId;

    const { taskId, status, error } = await followTurn(ctx, {
      conversationId: id,
      yes: values.yes === true,
      send: async () =>
        (
          await client.request('conversations.send', {
            conversationId: id,
            text,
            commandId: newId('cmd'),
            ...(template ? { template } : {}),
            ...(skill ? { skill } : {}),
            ...(mode ? { accessMode: mode } : {}),
          })
        ).taskId,
      onSent: () => {
        if (template) ctx.log(M.chatTemplate(template.id));
        if (skill) ctx.log(M.chatSkill(skill.id));
        if (mode) ctx.log(M.chatMode(formatMode(mode)));
      },
    });
    if (status === 'failed') {
      return ctx.fail({ code: 'TASK_FAILED', message: error ?? M.taskFailed, conversationId: id, taskId });
    }
    return ctx.done({ conversationId: id, taskId, status }, []);
  },
});
