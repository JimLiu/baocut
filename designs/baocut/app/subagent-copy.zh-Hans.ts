import type {SubagentMessages} from './subagent-copy.ts';

export const zhHans: SubagentMessages = {
  "title": "子智能体",
  "open": "查看子智能体",
  "close": "关闭",
  "assignment": "分工",
  "activity": "已报告的步骤",
  "result": "结果",
  "running": "运行中",
  "waiting": "等待更新",
  "completed": "已完成",
  "failed": "失败",
  "stopped": "已中断",
  "unknown": "未提供状态",
  "launchReturned": "派出调用已返回",
  "waitingHint": "派出请求已返回，尚未收到子任务进度或终态。",
  "emptyActivity": "尚未收到子任务的活动记录。",
  "emptyResult": "尚未收到结果。",
  "scopeHint": "这里只显示已报告的任务状态、工具活动与结果。",
  "taskStatus": "子任务状态",
  "toolStatus": "派出调用状态",
  "input": "输入",
  "output": "输出"
};
