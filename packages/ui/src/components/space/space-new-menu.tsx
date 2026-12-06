import type { ComponentType } from 'react';
import type { Id } from '@baocut/protocol';
import { Button, Header as MenuHeader, Heading as MenuHeading, Menu, MenuItem, MenuSection, MenuTrigger, SubmenuTrigger, Text, ToastQueue } from '@react-spectrum/s2';
import Add from '@react-spectrum/s2/icons/Add';
import Archive from '@react-spectrum/s2/icons/Archive';
import DeviceDesktop from '@react-spectrum/s2/icons/DeviceDesktop';
import FileAdd from '@react-spectrum/s2/icons/FileAdd';
import Filmstrip from '@react-spectrum/s2/icons/Filmstrip';
import Import from '@react-spectrum/s2/icons/Import';
import { mediaKindOf } from '../../model/new-flow.ts';
import { placeKindOf, videoNameOf } from '../../model/space-actions.ts';
import { useRuntime } from '../../runtime/context.tsx';
import type { RuntimeSession } from '../../runtime/session.ts';
import { useConnection } from '../../state/connection-store.ts';
import { useDirectory, useProject } from '../../state/directory-store.ts';
import { useShell } from '../../state/shell-store.ts';
import { RC } from '../recording/recording-copy.ts';
import { blockText, useRecordingEntry } from '../recording/recording-host.tsx';
import { S } from '../shell-copy.ts';
import { createBlankVideo } from '../start/blank-video.ts';
import { openHome } from '../start/open-home.ts';
import { SPACE_COPY as COPY } from './space-copy.ts';

/** 动作失败时的一句话（Runtime 的拒绝原因原样带上）。 */
export const failed = (what: string) => (error: Error) => ToastQueue.negative(COPY.failed(what, error.message), { timeout: 6000 });

/**
 * 把便携包打开成新视频并进编辑器（架构设计 §5.8）：包里带着全部素材，解开要一会儿，先挂一条进行中的提示。
 * 校验不过时 Runtime 拒绝、不留下视频目录，原样报给用户。成功时返回 true。
 */
export async function openPackageAs(runtime: RuntimeSession, scope: { projectId: Id } | { conversationId: Id }, path: string): Promise<boolean> {
  const name = videoNameOf(path);
  const close = ToastQueue.neutral(COPY.packageOpening(name));
  try {
    const target = await runtime.importPackage(scope, path);
    close();
    useShell.getState().openVideo(target);
    ToastQueue.positive(COPY.packageOpened(name), { timeout: 4000 });
    return true;
  } catch (error) {
    close();
    failed(COPY.openPackage)(error as Error);
    return false;
  }
}

/**
 * 「新建」（产品设计 §4 用户修订；原型 page-space.jsx 的新建菜单）：
 * - 新建空视频：不转录、不排队，立即可用；
 * - 从文件新建视频：新建空视频，导入选的文件放上主序列，再进编辑器（不自动转录：转录是另一个要排队的任务）；
 * - 从便携包新建视频：选一个 .baocut，在项目里建成新视频（`videos.importPackage`，只在桌面端）；
 * - 导入素材：登记为项目的素材，不放进任何视频（导入框里选项目）。
 * - 录制新视频：打开录制启动器，录成项目里的一个新视频（屏幕录制设计 §11；Web 不列，录不了时置灰并说明原因）。
 * 视频是项目目录下的一个子目录：筛了项目时直接建在那里，否则先选项目。
 */
export function NewMenu({ projectId, onImport }: { projectId: Id | null; onImport: () => void }) {
  const runtime = useRuntime();
  const projects = useDirectory((s) => s.projects);
  const connected = useConnection((s) => s.state.status === 'connected');
  const open = useProject(projectId);
  // 目录不在了的项目建不了视频：当作没筛项目，在子菜单里选别的项目。
  const owner = open && !open.archived && !open.missing ? open : undefined;
  // 空视频直接建（16:9）并打开（原型 page-space.jsx `newProject({entry: 'blank', dir})`）；视频、音频文件到那个项目的起始页挂成素材，
  // 在输入框里说怎么处理（加字幕、音频转视频、翻译…）。图片照旧直接建视频放上时间线。
  const createBlank = (projectId: Id) => createBlankVideo(runtime, projectId, '16:9');
  const createFromFile = async (projectId: Id) => {
    const [path] = await runtime.host.pickMediaFiles();
    if (!path) return;
    const kind = placeKindOf(path);
    if (!kind) return void ToastQueue.neutral(COPY.pickNotMedia, { timeout: 4000 });
    if (kind !== 'image' && mediaKindOf(path) !== 'other') return openHome(projectId, { materials: [path] });
    const name = videoNameOf(path);
    try {
      const { target, importError } = await runtime.createVideoFromFile({ projectId }, path, kind, name);
      useShell.getState().openVideo(target);
      if (importError) ToastQueue.negative(COPY.createdEmpty(importError), { timeout: 8000 });
      else ToastQueue.positive(COPY.createdFromFile(name), { timeout: 4000 });
    } catch (error) {
      failed(COPY.newVideo)(error as Error);
    }
  };
  // 别处导出的便携包：桌面端用系统的打开对话框选 .baocut（网页宿主没有，菜单里不列）。
  const pickFiles = runtime.host.pickFiles;
  const createFromPackage = async (projectId: Id) => {
    if (!pickFiles) return;
    const [path] = await pickFiles({
      title: COPY.pickPackageTitle,
      buttonLabel: COPY.pickPackageButton,
      filters: [{ name: COPY.pickPackageFilter, extensions: ['baocut'] }],
    });
    if (path) await openPackageAs(runtime, { projectId }, path);
  };
  const recording = useRecordingEntry();
  const recordBlocked = recording.entry.kind === 'disabled' ? blockText(recording.entry.block) : null;
  const createByRecording = (projectId: Id) => recording.open({ target: { create: { projectId } } });
  const choices = projects.filter((p) => !p.archived).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));

  /** 没筛项目时，「新建空视频」「从文件新建视频」「从便携包新建视频」各带一个选项目的子菜单。 */
  const projectMenu = (id: 'blank' | 'file' | 'package' | 'record', Icon: ComponentType, label: string, hint: string, run: (projectId: Id) => unknown) =>
    owner ? (
      <MenuItem id={id} textValue={label}>
        <Icon />
        <Text slot="label">{label}</Text>
        <Text slot="description">{COPY.createIn(owner.name, hint)}</Text>
      </MenuItem>
    ) : (
      <SubmenuTrigger>
        <MenuItem id={id} textValue={label}>
          <Icon />
          <Text slot="label">{label}</Text>
          <Text slot="description">{hint}</Text>
        </MenuItem>
        <Menu
          aria-label={COPY.whichProjectFor(label)}
          disabledKeys={choices.length ? choices.filter((p) => p.missing).map((p) => p.id) : ['none']}
          onAction={(key) => key !== 'none' && void run(String(key))}>
          <MenuSection>
            <MenuHeader>
              <MenuHeading>{COPY.whichProject}</MenuHeading>
            </MenuHeader>
            {choices.length ? (
              choices.map((p) => (
                <MenuItem key={p.id} id={p.id} textValue={p.name}>
                  <Text slot="label">{p.name}</Text>
                  {p.missing ? <Text slot="description">{S.sidebarRows.folderMissing}</Text> : null}
                </MenuItem>
              ))
            ) : (
              <MenuItem id="none" textValue={COPY.noProject}>
                <Text slot="label">{COPY.noProject}</Text>
              </MenuItem>
            )}
          </MenuSection>
        </Menu>
      </SubmenuTrigger>
    );

  return (
    <MenuTrigger>
      <Button variant="accent" size="M" isDisabled={!connected}>
        <Add />
        <Text>{COPY.newLabel}</Text>
      </Button>
      <Menu
        aria-label={COPY.newLabel}
        onAction={(key) => {
          if (key === 'import') onImport();
          else if (owner && key === 'blank') void createBlank(owner.id);
          else if (owner && key === 'file') void createFromFile(owner.id);
          else if (owner && key === 'package') void createFromPackage(owner.id);
          else if (owner && key === 'record') createByRecording(owner.id);
        }}
        disabledKeys={recordBlocked ? ['record'] : []}>
        <MenuSection>
          {projectMenu('blank', Filmstrip, COPY.newBlank, COPY.newBlankHint, createBlank)}
          {projectMenu('file', FileAdd, COPY.newFromFile, COPY.newFromFileHint, createFromFile)}
          {pickFiles ? projectMenu('package', Archive, COPY.newFromPackage, COPY.newFromPackageHint, createFromPackage) : null}
          {recording.entry.kind === 'hidden' ? null : recordBlocked ? (
            <MenuItem id="record" textValue={RC.recordNewVideo}>
              <DeviceDesktop />
              <Text slot="label">{RC.recordNewVideo}</Text>
              <Text slot="description">{recordBlocked}</Text>
            </MenuItem>
          ) : (
            projectMenu('record', DeviceDesktop, RC.recordNewVideo, RC.recordTip, createByRecording)
          )}
        </MenuSection>
        <MenuSection>
          <MenuItem id="import" textValue={COPY.importAssets}>
            <Import />
            <Text slot="label">{COPY.importAssets}</Text>
            <Text slot="description">{COPY.importAssetsHint}</Text>
          </MenuItem>
        </MenuSection>
      </Menu>
    </MenuTrigger>
  );
}
