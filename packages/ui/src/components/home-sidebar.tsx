import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MAIN_CHANNEL_ID, type Conversation, type Project } from '@baocut/protocol';
import {
  ActionButton,
  AlertDialog,
  DialogContainer,
  Menu,
  MenuItem,
  MenuTrigger,
  SideNav,
  SideNavHeader,
  SideNavSection,
  SubmenuTrigger,
  Text,
  ToastQueue,
} from '@react-spectrum/s2';
import Add from '@react-spectrum/s2/icons/Add';
import Archive from '@react-spectrum/s2/icons/Archive';
import ChevronDown from '@react-spectrum/s2/icons/ChevronDown';
import ChevronRight from '@react-spectrum/s2/icons/ChevronRight';
import AddCircle from '@react-spectrum/s2/icons/AddCircle';
import Folder from '@react-spectrum/s2/icons/Folder';
import FolderOpen from '@react-spectrum/s2/icons/FolderOpen';
import Import from '@react-spectrum/s2/icons/Import';
import More from '@react-spectrum/s2/icons/More';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { ARCHIVED } from './archived-copy.ts';
import { IMPORT_COPY } from './agent-import/import-copy.ts';
import { ImportSessionsDialog } from './agent-import/import-dialog.tsx';
import { S } from './shell-copy.ts';
import { untitled } from '../copy.ts';
import {
  buildSidebar,
  isHomeConversation,
  restGroupLabel,
  statusGroupLabel,
  type ProjectRow,
  type SessionStatus,
  type SidebarGrouping,
} from '../model/sidebar.ts';
import { botProjectIds } from '../model/bots.ts';
import { useRuntime } from '../runtime/context.tsx';
import { useChannels } from '../state/channels-store.ts';
import { useConnection } from '../state/connection-store.ts';
import { useDirectory } from '../state/directory-store.ts';
import { useProjectSettings } from '../state/project-settings-store.ts';
import { useBotEnabled } from '../state/settings-store.ts';
import { BOT_ADD, botRoute, definitionRoute, HOME, hrefFor, useShell, type Route } from '../state/shell-store.ts';
import { conversationItem, ProjectItem, type ConversationRowActions } from './home-sidebar-rows.tsx';
import { NameDialog } from './name-dialog.tsx';
import { BotSectionActions, useBotNavItems } from './bot/bot-rows.tsx';
import { BOTS_COPY } from './bot/bots-copy.ts';
import { SessionToBotDialog } from './bot/session-to-bot-dialog.tsx';
import { CreateProjectDialog } from './start/project-picker.tsx';
import { PageSidebar, SidebarTitle, sidebarBody, useSidebarGo, useSidebarRoute } from './page-sidebar.tsx';
import { useNow } from './use-now.ts';

const top = style({ display: 'flex', alignItems: 'center', paddingBottom: 16 });
const head = style({ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, width: 'full', height: 24, marginY: -4 });
const headLabel = style({ display: 'flex', alignItems: 'center', gap: 4, font: 'ui-sm', fontWeight: 'normal', color: 'gray-600' });
const empty = style({ font: 'ui-sm', color: 'gray-600', paddingX: 8, marginTop: 8, marginBottom: 0 });
/** S2 的 SideNav 默认撑满父级高度；下面还有空列表提示，按内容高度排，滚动交给外层。 */
const nav = style({ height: 'auto' });

type DialogState =
  | { kind: 'new-project' }
  | { kind: 'add-to-bot'; conversation: Conversation }
  | { kind: 'rename-project'; project: Project }
  | { kind: 'remove-project'; project: Project }
  | { kind: 'import'; project: Project | null }
  | null;
type SectionKey = 'pinned' | 'bots' | 'projects' | 'recent' | `st:${SessionStatus}`;

/** 存下来的整理方式不认识时（例如更新的版本写的）按项目分组。 */
const groupingOf = (value: SidebarGrouping): SidebarGrouping => (value === 'flat' || value === 'status' ? value : 'project');

/** 侧栏上当前位置那一行的链接：打开着视频、任务时仍指向那条会话、那个 bot。 */
function selectedHref(route: Route): string | undefined {
  if (route.tab === 'home') return hrefFor({ tab: 'home', conversationId: route.conversationId, projectId: route.projectId });
  if (route.tab !== 'bot') return undefined;
  if (route.view === 'add') return hrefFor(BOT_ADD);
  if (route.view === 'all') return undefined;
  return hrefFor(route.definitionId ? definitionRoute(route.definitionId) : botRoute(route.channelId ?? MAIN_CHANNEL_ID));
}

/**
 * Home 的页面侧栏（产品设计 §3.1，用户修订）：区域标题、新建会话；置顶、Bots、项目、最近几段，段头可折叠。
 * 搜索与通知按用户反馈暂时移除。项目段头的「⋯」整理侧栏（按项目分组 / 在一个列表中 / 按状态分组）与会话排序，
 * 「+」新建项目或打开已有目录。按状态分组时，要你处理的会话按急迫度各成一段排在置顶下面，其余的在「其他会话」。
 */
export function HomeSidebar() {
  const runtime = useRuntime();
  const route = useSidebarRoute();
  // 在浮层里先关浮层再跳：点的就是当前位置（例如已在新会话页时点新建会话）也关。
  const go = useSidebarGo();
  const expanded = useShell((s) => s.expandedProjects);
  const setExpanded = useShell((s) => s.setExpandedProjects);
  const grouping = useShell((s) => groupingOf(s.sidebarGrouping));
  const sort = useShell((s) => s.sidebarSort);
  const projectsDir = useConnection((s) => (s.state.status === 'connected' ? s.state.runtime.projectsDir : null));
  const projects = useDirectory((s) => s.projects);
  const conversations = useDirectory((s) => s.conversations);
  const channels = useChannels((s) => s.channels);
  const botsReady = useChannels((s) => s.ready);
  const botsOn = useBotEnabled();
  const ready = useDirectory((s) => s.ready);
  const [dialog, setDialog] = useState<DialogState>(null);
  const collapsedSections = useShell((s) => s.collapsedSections);
  const collapsed = useMemo<ReadonlySet<string>>(() => new Set(collapsedSections), [collapsedSections]);
  const setCollapsed = (change: (old: string[]) => string[]) => useShell.getState().setCollapsedSections(change(useShell.getState().collapsedSections));
  const now = useNow(60_000);
  // 导入本机的 Claude Code / Codex 会话（产品设计 §3.1）：Runtime 不对浏览器开放，浏览器里不出入口。
  const canImport = runtime.host.platform !== 'web';

  const tree = useMemo(() => buildSidebar(projects, conversations, sort), [projects, conversations, sort]);
  // bot 自己建的作品项目不再列一遍，从 bot 的菜单打开（docs/design/bots §9.2）；里面有用户自己开的会话时照常列，不然会话没有入口。
  const projectRows = useMemo(() => {
    const own = botsOn ? botProjectIds(channels) : null;
    return own?.size ? tree.projects.filter((row) => row.conversations.length > 0 || !own.has(row.project.id)) : tree.projects;
  }, [tree, channels, botsOn]);

  // 当前会话所在的项目展开着，新会话在侧栏里才看得见。
  const currentProject =
    route.tab === 'home' ? (route.projectId ?? conversations.find((c) => c.id === route.conversationId)?.projectId ?? null) : null;
  useEffect(() => {
    const key = currentProject ? `proj:${currentProject}` : null;
    if (key && !useShell.getState().expandedProjects.includes(key)) setExpanded([...useShell.getState().expandedProjects, key]);
  }, [currentProject, setExpanded]);
  const expandedKeys = new Set(expanded);
  const botItems = useBotNavItems(go, botsOn && !collapsed.has('bots') ? expandedKeys : null);

  const toggleSection = (key: SectionKey) => setCollapsed((old) => (old.includes(key) ? old.filter((k) => k !== key) : [...old, key]));

  const added = (project: Project) => {
    setCollapsed((old) => old.filter((key) => key !== 'projects'));
    setExpanded([...new Set([...expanded, `proj:${project.id}`])]);
    go({ tab: 'home', conversationId: null, projectId: project.id });
  };

  const openProject = async () => {
    try {
      const project = await runtime.openProjectFromDialog();
      if (project) added(project);
    } catch (error) {
      ToastQueue.negative(S.sidebar.openFolderFailed((error as Error).message), { timeout: 5000 });
    }
  };

  const fail = (error: Error) => ToastQueue.negative(error.message, { timeout: 5000 });
  const onProjectAction = (project: Project, key: string) => {
    if (key === 'new') go({ tab: 'home', conversationId: null, projectId: project.id });
    else if (key === 'pin') runtime.updateProject(project.id, { pinned: !project.pinned }).catch(fail);
    else if (key === 'rename') setDialog({ kind: 'rename-project', project });
    else if (key === 'space') go({ tab: 'space', category: 'all', projectId: project.id });
    else if (key === 'brand') go({ tab: 'skills', brand: project.id });
    else if (key === 'reveal') void runtime.host.revealPath(project.path);
    else if (key === 'settings') useProjectSettings.getState().open(project.id);
    else if (key === 'remove') setDialog({ kind: 'remove-project', project });
    else if (key === 'import') setDialog({ kind: 'import', project });
  };

  // 从 BaoCut 移除项目（产品设计 §3.1）：目录不动，它的会话一起删。停在这个项目的页面上时回到 Home。
  const removeProject = async (project: Project) => {
    const members = new Set(conversations.filter((c) => c.projectId === project.id).map((c) => c.id));
    try {
      await runtime.removeProject(project.id);
    } catch (error) {
      ToastQueue.negative(S.sidebar.removeProjectFailed((error as Error).message), { timeout: 5000 });
      return;
    }
    const current = useShell.getState().route;
    const onIt =
      (current.tab === 'home' && (current.projectId === project.id || (current.conversationId !== null && members.has(current.conversationId)))) ||
      (current.tab === 'space' && current.projectId === project.id) ||
      (current.tab === 'skills' && current.brand === project.id);
    if (onIt) go(HOME);
    ToastQueue.neutral(S.sidebar.removedProject(project.name), { timeout: 5000 });
  };

  const actions: ConversationRowActions = {
    togglePin: (conversation) => runtime.updateConversation(conversation.id, { pinned: !conversation.pinned }).catch(fail),
    archive: (conversation) => {
      const title = conversation.title || untitled();
      runtime
        .updateConversation(conversation.id, { archived: true })
        .then(() => {
          const current = useShell.getState().route;
          if (current.tab === 'home' && current.conversationId === conversation.id) go(HOME);
          // S2 的提示条只有一个按钮：去已归档会话页并高亮这一条，恢复在那里（产品设计 §3.1）。
          ToastQueue.neutral(S.sidebar.archived(title), {
            timeout: 5000,
            actionLabel: ARCHIVED.viewArchived,
            onAction: () => useShell.getState().go({ tab: 'archived', focus: conversation.id }),
            shouldCloseOnAction: true,
          });
        })
        .catch(fail);
    },
    ...(botsOn ? { addToBot: (conversation: Conversation) => setDialog({ kind: 'add-to-bot', conversation }) } : {}),
    markUnread: (conversation) => void runtime.markUnread(conversation.id).catch(fail),
    markRead: (conversation) => void runtime.markRead(conversation.id).catch(fail),
  };
  const projectName = (c: Conversation) => projects.find((p) => p.id === c.projectId)?.name ?? null;
  const openId = route.tab === 'home' ? route.conversationId : null;
  const conversationRow = (conversation: Conversation, key: string, pinned = false) =>
    conversationItem(conversation, key, { now, projectName: projectName(conversation), pinned, open: conversation.id === openId, actions });
  const projectItem = (row: ProjectRow, key: string) => (
    <ProjectItem
      key={key}
      id={key}
      row={row}
      open={expandedKeys.has(key)}
      onAction={(k) => onProjectAction(row.project, k)}
      conversationRow={conversationRow}
      canImport={canImport}
    />
  );

  const byProject = grouping === 'project';
  const listEmpty = byProject ? !projectRows.length : !tree.flat.length;
  const listLabel = byProject
    ? S.sidebar.projects
    : grouping === 'status' && tree.byStatus.groups.length
      ? restGroupLabel()
      : S.sidebar.sessions;
  const listRows =
    grouping === 'flat'
      ? tree.flat.map((conversation) => conversationRow(conversation, `flat:${conversation.id}`))
      : grouping === 'status'
        ? tree.byStatus.rest.map((conversation) => conversationRow(conversation, `st:${conversation.id}`))
        : projectRows.map((row) => projectItem(row, `proj:${row.project.id}`));

  return (
    <PageSidebar label={S.sidebar.sessions}>
      <SidebarTitle>BaoCut</SidebarTitle>
      <div className={top}>
        <ActionButton
          isQuiet
          styles={style({ width: 'full' })}
          UNSAFE_style={{ justifyContent: 'start' }}
          onPress={() => go({ tab: 'home', conversationId: null, projectId: null })}>
          <AddCircle />
          <Text>{S.common.newSession}</Text>
        </ActionButton>
      </div>

      <div className={`${sidebarBody} bc-scroll`}>
        <SideNav
          styles={nav}
          aria-label={S.sidebar.projectsAndSessions}
          selectedRoute={selectedHref(route)}
          expandedKeys={expandedKeys}
          onExpandedChange={(keys) => setExpanded([...keys].map(String))}>
          {tree.pinned.length ? (
            <SideNavSection id="pinned">
              <SideNavHeader>
                <SectionHead label={S.sidebar.pinned} collapsed={collapsed.has('pinned')} onToggle={() => toggleSection('pinned')} />
              </SideNavHeader>
              {collapsed.has('pinned')
                ? []
                : tree.pinned.map((pin) =>
                    pin.kind === 'project'
                      ? projectItem(pin.row, `pin:${pin.row.project.id}`)
                      : conversationRow(pin.conversation, `pin:${pin.conversation.id}`, true),
                  )}
            </SideNavSection>
          ) : null}
          {grouping === 'status'
            ? tree.byStatus.groups.map((group) => {
                const key: SectionKey = `st:${group.status}`;
                const label = statusGroupLabel(group.status);
                return (
                  <SideNavSection key={key} id={key}>
                    <SideNavHeader>
                      <SectionHead label={label} collapsed={collapsed.has(key)} onToggle={() => toggleSection(key)} />
                    </SideNavHeader>
                    {collapsed.has(key)
                      ? []
                      : group.conversations.map((conversation) => conversationRow(conversation, `st:${conversation.id}`))}
                  </SideNavSection>
                );
              })
            : null}
          {botsOn && botsReady ? (
            <SideNavSection id="bots">
              <SideNavHeader>
                <SectionHead label={BOTS_COPY.nav.title} collapsed={collapsed.has('bots')} onToggle={() => toggleSection('bots')}>
                  <BotSectionActions go={go} />
                </SectionHead>
              </SideNavHeader>
              {collapsed.has('bots') ? [] : botItems}
            </SideNavSection>
          ) : null}
          <SideNavSection id="projects">
            <SideNavHeader>
              <SectionHead label={listLabel} collapsed={collapsed.has('projects')} onToggle={() => toggleSection('projects')}>
                <OrganizeMenu onImport={canImport ? () => setDialog({ kind: 'import', project: null }) : null} />
                <MenuTrigger>
                  <ActionButton isQuiet size="S" aria-label={S.sidebar.newOrOpenProject} isDisabled={!projectsDir}>
                    <Add />
                  </ActionButton>
                  <Menu aria-label={S.sidebar.newOrOpenProject} onAction={(key) => (key === 'new' ? setDialog({ kind: 'new-project' }) : void openProject())}>
                    <MenuItem id="new" textValue={S.sidebar.newProjectEllipsis}>
                      <Folder />
                      <Text slot="label">{S.sidebar.newProjectEllipsis}</Text>
                    </MenuItem>
                    <MenuItem id="open" textValue={S.sidebar.openFolderEllipsis}>
                      <FolderOpen />
                      <Text slot="label">{S.sidebar.openFolderEllipsis}</Text>
                    </MenuItem>
                  </Menu>
                </MenuTrigger>
              </SectionHead>
            </SideNavHeader>
            {collapsed.has('projects') ? [] : listRows}
          </SideNavSection>
          {byProject && tree.loose.length ? (
            <SideNavSection id="recent">
              <SideNavHeader>
                <SectionHead label={S.sidebar.recent} collapsed={collapsed.has('recent')} onToggle={() => toggleSection('recent')} />
              </SideNavHeader>
              {collapsed.has('recent') ? [] : tree.loose.map((conversation) => conversationRow(conversation, `loose:${conversation.id}`))}
            </SideNavSection>
          ) : null}
        </SideNav>
        {listEmpty && !collapsed.has('projects') ? (
          <p className={empty}>
            {!ready ? S.common.loadingEllipsis : byProject ? S.sidebar.noProjects : S.sidebar.noSessions}
          </p>
        ) : null}
      </div>

      {dialog?.kind === 'add-to-bot' ? (
        <SessionToBotDialog conversation={dialog.conversation} onClose={() => setDialog(null)} />
      ) : dialog?.kind === 'new-project' ? (
        <CreateProjectDialog onClose={() => setDialog(null)} onCreated={added} />
      ) : dialog?.kind === 'rename-project' ? (
        <NameDialog
          title={S.sidebar.renameProjectTitle}
          label={S.common.name}
          initial={dialog.project.name}
          description={S.sidebar.renameProjectHint}
          submitLabel={S.common.save}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await runtime.updateProject(dialog.project.id, { name });
            setDialog(null);
          }}
        />
      ) : null}
      <DialogContainer onDismiss={() => setDialog(null)}>
        {dialog?.kind === 'remove-project' ? (
          <AlertDialog
            variant="destructive"
            title={S.sidebar.removeProjectTitle(dialog.project.name)}
            primaryActionLabel={S.sidebar.removeProjectConfirm}
            cancelLabel={S.common.cancel}
            onPrimaryAction={() => void removeProject(dialog.project)}>
            {S.sidebar.removeProjectBody(conversations.filter((c) => c.projectId === dialog.project.id).length)}
          </AlertDialog>
        ) : dialog?.kind === 'import' ? (
          <ImportSessionsDialog project={dialog.project} onClose={() => setDialog(null)} />
        ) : null}
      </DialogContainer>
    </PageSidebar>
  );
}

/**
 * 段头：段名 + 折叠钮（展开箭头只在悬停、聚焦或已折叠时出现），右边可以挂这一段的操作。
 * 段头里的控件自己处理焦点与按键，不让 SideNav 把它们转给某一行。
 */
function SectionHead({ label, collapsed, onToggle, children }: { label: string; collapsed: boolean; onToggle: () => void; children?: ReactNode }) {
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <span className={`${head} bc-section-head`} onFocus={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <ActionButton
        isQuiet
        size="S"
        aria-label={S.sidebar.toggleSection(collapsed, label)}
        aria-expanded={!collapsed}
        styles={style({ flexGrow: 1, minWidth: 0, marginStart: -8 })}
        UNSAFE_style={{ justifyContent: 'start' }}
        UNSAFE_className="bc-section-toggle"
        onPress={onToggle}>
        <Text>
          <span className={headLabel}>
            {label}
            <span className="bc-section-chevron">
              <Chevron />
            </span>
          </span>
        </Text>
      </ActionButton>
      {children ? <span className="bc-section-actions">{children}</span> : null}
    </span>
  );
}

/** 项目段头的「⋯」：整理侧栏（按项目分组 / 在一个列表中 / 按状态分组）、会话排序、导入本机的外部会话，与 Home ›「已归档会话」。 */
function OrganizeMenu({ onImport }: { onImport: (() => void) | null }) {
  const go = useSidebarGo();
  const grouping = useShell((s) => groupingOf(s.sidebarGrouping));
  const sort = useShell((s) => s.sidebarSort);
  const archivedCount = useDirectory((s) => s.conversations.filter((c) => c.archived && isHomeConversation(c)).length);
  const { setSidebarGrouping, setSidebarSort } = useShell.getState();
  return (
    <MenuTrigger>
      <ActionButton isQuiet size="S" aria-label={S.sidebar.organizeLabel}>
        <More />
      </ActionButton>
      <Menu
        aria-label={S.sidebar.sidebarSettings}
        onAction={(key) => {
          if (key === 'archived') go({ tab: 'archived' });
          else if (key === 'import') onImport?.();
        }}>
        <SubmenuTrigger>
          <MenuItem id="organize" textValue={S.sidebar.organize}>
            <Text slot="label">{S.sidebar.organize}</Text>
          </MenuItem>
          <Menu
            aria-label={S.sidebar.organize}
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[grouping]}
            onSelectionChange={(keys) => keys !== 'all' && setSidebarGrouping(groupingOf([...keys][0] as SidebarGrouping))}>
            <MenuItem id="project" textValue={S.sidebar.byProject}>
              <Text slot="label">{S.sidebar.byProject}</Text>
            </MenuItem>
            <MenuItem id="flat" textValue={S.sidebar.flat}>
              <Text slot="label">{S.sidebar.flat}</Text>
            </MenuItem>
            <MenuItem id="status" textValue={S.sidebar.byStatus}>
              <Text slot="label">{S.sidebar.byStatus}</Text>
            </MenuItem>
          </Menu>
        </SubmenuTrigger>
        <SubmenuTrigger>
          <MenuItem id="sort" textValue={S.sidebar.sortSessions}>
            <Text slot="label">{S.sidebar.sortSessions}</Text>
          </MenuItem>
          <Menu
            aria-label={S.sidebar.sortSessions}
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[sort]}
            onSelectionChange={(keys) => keys !== 'all' && setSidebarSort([...keys][0] === 'name' ? 'name' : 'recent')}>
            <MenuItem id="recent" textValue={S.sidebar.byRecent}>
              <Text slot="label">{S.sidebar.byRecent}</Text>
            </MenuItem>
            <MenuItem id="name" textValue={S.sidebar.byName}>
              <Text slot="label">{S.sidebar.byName}</Text>
            </MenuItem>
          </Menu>
        </SubmenuTrigger>
        {onImport ? (
          <MenuItem id="import" textValue={IMPORT_COPY.menuAll}>
            <Import />
            <Text slot="label">{IMPORT_COPY.menuAll}</Text>
          </MenuItem>
        ) : null}
        <MenuItem id="archived" textValue={ARCHIVED.title}>
          <Archive />
          <Text slot="label">{ARCHIVED.title}</Text>
          {archivedCount ? <Text slot="description">{ARCHIVED.sessionCount(archivedCount)}</Text> : null}
        </MenuItem>
      </Menu>
    </MenuTrigger>
  );
}
