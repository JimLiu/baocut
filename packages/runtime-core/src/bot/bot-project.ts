import fs from 'node:fs/promises';
import { RpcError, type Channel, type Id, type Project } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import { projectMissingError, type Harness, type Logger } from '@baocut/harness';

/*
 * 每个 bot 一个作品项目（docs/design/bots §9.2）：任务新建的视频与要交付的文档放在这里。
 *
 * - 第一次要用时才建，用 bot 的名字建在默认项目目录里；没用过的 bot 没有项目。
 * - 关系只记在 `Channel.projectId`：协调者与任务的会话不属于这个项目（移除项目会删掉属于它的会话，移动项目会改它们的工作目录）。
 * - 同一个 bot 的读取、新建、更换都排成一队：几件任务同时第一次新建视频，只建一个项目。
 */

export interface BotProjectLink {
  projectId: Id | null;
  /** 项目是 BaoCut 替这个 bot 建的（不在「项目」段再列一次）；用户选的是 false。 */
  projectOwned: boolean;
}

export interface BotProjectsOptions {
  harness: Pick<Harness, 'createProject' | 'listProjects' | 'refreshProjectPresence'>;
  /** 频道此刻的样子；没有了时 undefined。 */
  channel(id: Id): Channel | undefined;
  /** 写回两个字段：由调用方重读最新的频道再合并，不覆盖同时改的别的字段。 */
  save(channelId: Id, link: BotProjectLink): Promise<void>;
  log: Logger;
}

export class BotProjects {
  readonly #options: BotProjectsOptions;
  readonly #queues = new Map<Id, Promise<unknown>>();

  constructor(options: BotProjectsOptions) {
    this.#options = options;
  }

  /** 这个 bot 现在的作品项目（只查询，不建）；没有，或登记里已经没有它时 null。目录此刻不在的带 `missing`。 */
  current(channel: Pick<Channel, 'projectId'>): Project | null {
    return channel.projectId ? this.#registered(channel.projectId) : null;
  }

  /**
   * 要往里放东西了：已有的返回它，没有的现在建。目录不在（外置盘没接上）时抛 `PROJECT_DIR_MISSING`，不另建一个。
   */
  ensure(channelId: Id): Promise<Project> {
    return this.#serially(channelId, async () => {
      const channel = this.#options.channel(channelId);
      if (!channel) throw new RpcError('not-found', RcBot.channelNotFound({ id: channelId }));
      const existing = this.current(channel);
      if (existing) {
        const present = await folderPresent(existing.path);
        // 登记上的「不在」是上次检查的结果，和现在对不上时刷新一次，界面跟着变。
        if (present === Boolean(existing.missing)) await this.#options.harness.refreshProjectPresence();
        if (!present) throw projectMissingError(existing);
        return this.#registered(existing.id) ?? existing;
      }
      const project = await this.#options.harness.createProject({ name: channel.name });
      await this.#options.save(channelId, { projectId: project.id, projectOwned: true });
      this.#options.log.info('Created the project of a bot', { channelId, projectId: project.id });
      return project;
    });
  }

  /** 用户在设置里换位置（`null` = 下次要用时自动新建）。文件不搬；换成同一个项目时不改它是谁建的。 */
  set(channelId: Id, projectId: Id | null): Promise<void> {
    return this.#serially(channelId, async () => {
      const channel = this.#options.channel(channelId);
      if (!channel || channel.projectId === projectId) return;
      this.assertRegistered(projectId);
      await this.#options.save(channelId, { projectId, projectOwned: false });
    });
  }

  /** 项目从 BaoCut 移除了：不再指向它，下次要用时再建。 */
  forget(channelId: Id, projectId: Id): Promise<void> {
    return this.#serially(channelId, async () => {
      if (this.#options.channel(channelId)?.projectId !== projectId || this.#registered(projectId)) return;
      await this.#options.save(channelId, { projectId: null, projectOwned: false });
    });
  }

  assertRegistered(projectId: Id | null): void {
    if (projectId && !this.#registered(projectId)) throw new RpcError('not-found', RcBot.projectNotFound());
  }

  #registered(projectId: Id): Project | null {
    return this.#options.harness.listProjects().find((p) => p.id === projectId) ?? null;
  }

  async #serially<T>(channelId: Id, work: () => Promise<T>): Promise<T> {
    const run = (this.#queues.get(channelId) ?? Promise.resolve()).catch(() => {}).then(work);
    this.#queues.set(channelId, run);
    try {
      return await run;
    } finally {
      if (this.#queues.get(channelId) === run) this.#queues.delete(channelId);
    }
  }
}

/** 目录在不在。没有权限等别的错误不算不在（目录多半还在，与登记的检查一致）。 */
async function folderPresent(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(dir)).isDirectory();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
}
