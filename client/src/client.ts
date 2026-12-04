import {translate,dictionaries} from './translations.js';
import {createPanelPoll} from './panel-poll.js';

/*
 * Browser-side declarations.
 *
 * scripts/build-client.ts compiles this file and inlines the emitted JavaScript
 * into one IIFE, so everything below is erased at build time. The declarations
 * describe the three contracts this asset meets at runtime: the host's module
 * loader, the host context (cordis services), and the JSON the host routes
 * return. `require` hands back already-built peer bundles (react, the client UI
 * primitives); their exported values stay untyped here because no declaration
 * for those client builds is part of this compilation.
 */

/** The host installs this facade on `window` before any client asset runs. */
interface BrowserModuleLoader {
  load(entry: BrowserModule): void;
}

/** One module a client asset registers with the loader. */
interface BrowserModule {
  id: string;
  factory(require: ModuleRequire): unknown;
}

/** The loader's `require`: a module factory looked up by id or package name. */
type ModuleRequire = (specifier: string) => any;

declare global {
  interface Window {
    readonly __ModuleLoader__: BrowserModuleLoader;
  }
}

/** A JSON object from one of the host's plugin routes (already parsed). */
type JsonBody = Record<string, unknown>;

/** Subscription surface the host's small stores share. */
interface ObservableSnapshot<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

/** What the session-links status panel remembers. */
type SessionNotice = 'loading' | 'choose' | 'invalid' | 'missing' | 'archived' | 'failed';

/** The status panel's notice store. */
interface NoticeStore {
  getSnapshot(): SessionNotice | null;
  subscribe(listener: () => void): () => void;
  set(next: SessionNotice | null): void;
}

/** One route read from the URL, before the session is looked up. */
type SessionRoute = {kind: 'none'} | {kind: 'invalid'} | {kind: 'session'; sessionId: string};

/** One session row of the native session store snapshot. */
interface SessionRow {
  id?: string;
  title?: string;
  displayTitle?: string;
  origin?: string;
  parentSessionId?: string;
  blank?: boolean;
  running?: boolean;
  retainedBy?: {mainView?: number};
  projections?: {values?: {title?: string}};
}

interface SessionListSnapshot {
  phase?: string;
  byId: Record<string, SessionRow>;
}

interface WorkspaceListSnapshot {
  phase?: string;
  archivedSessionIds: string[];
}

interface LocaleService {
  register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void;
  bind(namespace: string): (key: string) => string;
  getSnapshot(): {active?: string};
  subscribe(listener: () => void): () => void;
}

interface LayoutService {
  panelInfo: ObservableSnapshot<{activePanelId?: string | null}>;
  selectPanel(panelId: string | null): void;
}

/** One seat registered on a named slot. */
interface SlotSeat {
  name: string;
  key?: string;
  id?: string;
  order?: number;
  locale?: string;
  inject?: () => unknown;
  label?: () => unknown;
}

interface SlotsService {
  inject(slot: string, setup: () => unknown): unknown;
  register(seat: SlotSeat, component: unknown): () => void;
}

interface SessionsService {
  list: ObservableSnapshot<SessionListSnapshot>;
}

interface WorkspacesService {
  list: ObservableSnapshot<WorkspaceListSnapshot>;
}

interface UiWorkspaceService {
  openSession(sessionId: string): Promise<unknown> | void;
}

interface ContextMenuEntry {
  id: string;
  label: string;
  icon?: {key: string};
  failureLabel?: string;
  run(context: {sessionId: string}): Promise<void>;
}

interface ContextMenusService {
  register(menu: {
    id: string;
    target: string;
    order?: number;
    observe?: () => readonly unknown[];
    resolve: (target: {sessionId: string}) => readonly ContextMenuEntry[];
  }): () => void;
  notify(text: string, ok?: boolean): void;
}

interface RemoteService {
  session?: {page?: (payload: unknown) => Promise<unknown>};
}

/** Structural view of the browser host context this asset consumes. */
interface HostContext {
  effect(callback: () => unknown, name?: string): unknown;
  readonly locale: LocaleService;
  readonly layout: LayoutService;
  readonly slots: SlotsService;
  readonly sessions: SessionsService;
  readonly workspaces: WorkspacesService;
  readonly uiWorkspace: UiWorkspaceService;
  readonly contextMenus: ContextMenusService;
  readonly remote?: RemoteService;
  readonly configForms?: unknown;
  readonly connection?: unknown;
  get?(service: string): unknown;
  plugin(plugin: unknown): void;
}

/** The router created for the session-links module. */
interface SessionRouter {
  start(): void;
  dispose(): void;
  retry(): void;
}

interface RouterOptions {
  sessions: SessionsService;
  workspaces: WorkspacesService;
  uiWorkspace: UiWorkspaceService;
  layout: LayoutService;
  browser: BrowserWindow;
  showStatus(status: SessionNotice): void;
  clearStatus(): void;
  schedule?(task: () => void): void;
}

/** The browser window shape the router reads (a subset of the real Window). */
interface BrowserWindow {
  location: {href: string};
  history: {
    state: unknown;
    pushState(state: unknown, title: string, url: string): void;
    replaceState(state: unknown, title: string, url: string): void;
  };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  document?: {cookie?: string};
}

/* ------------------------------------------------------------------------- *
 * Task-center board and panel data. These are view models: the fields are
 * optional because a host route may omit any of them, and the panel only
 * reads the ones it renders.
 * ------------------------------------------------------------------------- */

interface BoardSchedule {
  cron?: string;
  at?: number;
  enabled?: boolean;
  mode?: string;
  nextRunAt?: number;
  endedAt?: number;
  endedReason?: string;
  skippedAt?: number;
  lastTriggeredAt?: number;
}

interface ExecutionSummaryView {
  text?: string;
  seq?: number;
}

interface ExecutionVerificationView {
  contract?: {enabled?: boolean};
  applicability?: string;
  attempts?: Array<{ok?: boolean; passed?: boolean}>;
}

interface ExecutionRecord {
  id: string;
  startedAt?: number;
  endedAt?: number;
  result?: string;
  ownResult?: string;
  timedOut?: boolean;
  sessionId?: string;
  error?: unknown;
  summary?: ExecutionSummaryView;
  verification?: ExecutionVerificationView;
}

interface BoardTask {
  id: string;
  title?: string;
  status?: string;
  description?: string;
  model?: string;
  permission?: string;
  reasoningEffort?: string;
  workspaceId?: string;
  reuseSession?: boolean;
  sessionId?: string;
  summary?: ExecutionSummaryView | string;
  result?: string;
  archivedAt?: number | null;
  updatedAt?: number;
  tags?: Array<string | {name?: string; label?: string}>;
  schedule?: BoardSchedule;
  executions?: ExecutionRecord[];
  device?: string;
}

interface DeviceRow {
  id?: string;
  deviceId?: string;
  device?: string;
  label?: string;
  sessionCount?: number;
  error?: unknown;
  listError?: {code?: string};
  online?: boolean;
  status?: string;
  sessionsAvailable?: boolean;
  workspaceRoots?: string[];
}

interface RemoteSessionRow {
  id?: string;
  sessionId?: string;
  title?: string;
  running?: boolean;
  status?: string;
  projections?: {values?: {title?: string}};
}

interface FollowupRow {
  id?: string;
  title?: string;
  text?: string;
  status?: string;
}

interface NotificationRow {
  id?: string;
  taskId?: string;
  title?: string;
  result?: string;
  chat?: {status?: string};
  push?: {status?: string};
}

interface SessionListRow {
  id?: string;
  sessionId?: string;
  title?: string;
  running?: boolean;
  status?: string;
}

interface CronRun {
  jobId?: string;
  title?: string;
  startedAt?: number;
  finishedAt?: number;
  endedAt?: number;
  timedOut?: boolean;
  error?: unknown;
  spawnError?: unknown;
  exit?: number | null;
  exitCode?: number | null;
  code?: number | null;
  stdout?: string;
  stdoutTail?: string;
  stderr?: string;
  stderrTail?: string;
}

interface CronJob {
  id: string;
  title?: string;
  command?: string | string[];
  cron?: string;
  cwd?: string;
  timeoutSeconds?: number;
  timeZone?: string;
  enabled?: boolean;
  error?: unknown;
  managedBy?: string;
  exhausted?: boolean;
  running?: boolean;
  nextRunAt?: number;
  lastRun?: CronRun | null;
  mode?: string;
  at?: number | null;
}

interface SessionObservation {
  stale?: boolean;
  observedAt?: number;
  source?: string;
  error?: unknown;
}

/** One paginated section of a panel route. */
interface SectionPage<T> {
  items?: T[];
  page: number;
  pages: number;
  total: number;
}

/** Body of a panel section route. */
interface SectionState<T> {
  sections?: Record<string, SectionPage<T>>;
  localSessionsObservation?: SessionObservation;
  automaticNotifications?: boolean;
  pushEnabled?: boolean;
  error?: unknown;
}

/** Body of `/api/task-board/state`. */
interface BoardState {
  tasks?: BoardTask[];
  state?: {tasks?: BoardTask[]};
  scheduler?: {error?: string};
}

/** Body of `/plugins/dsh-cron/state`. */
interface CronState {
  jobs?: CronJob[];
  runs?: CronRun[];
  warnings?: unknown[];
}

interface FileState {
  path?: string;
  text?: string;
}

interface DetailState {
  detail?: string;
}

/** One record route's JSON fields the panel reads. */
interface ActionResult {
  ok?: boolean;
  error?: unknown;
  sessionId?: string;
  detail?: unknown;
  records?: unknown[];
  messages?: unknown[];
  [key: string]: unknown;
}

interface HistoryPart {
  type?: string;
  text?: string;
}

interface HistoryEvent {
  type?: string;
  role?: string;
  time?: number;
  seq?: number;
  content?: unknown;
  data?: {message?: {content?: unknown}; content?: unknown};
}

interface HistoryRecord {
  event?: HistoryEvent;
  type?: string;
  role?: string;
  time?: number;
  content?: unknown;
  data?: {message?: {content?: unknown}; content?: unknown};
}

interface RemotePart {
  type?: string;
  text?: string;
}

interface RemoteEvent {
  type?: string;
  seq?: number;
  data?: {message?: {content?: unknown}};
}

interface RemoteRecord {
  event?: RemoteEvent;
  type?: string;
  seq?: number;
  data?: {message?: {content?: unknown}};
}

interface JobDraft {
  [key: string]: string | boolean;
  id: string;
  title: string;
  command: string;
  cron: string;
  cwd: string;
  timeoutSeconds: string;
  timeZone: string;
  enabled: boolean;
}

interface JobInput {
  id?: string;
  title: string;
  command: string[];
  cron: string;
  cwd: string;
  timeZone: string;
  timeoutSeconds: number;
  enabled: boolean;
}

interface SchedAction {
  kind: string;
  taskId?: string;
  patch?: {enabled?: boolean};
}

interface SchedState {
  tone: string;
  label: string;
  short: string;
  key: string;
}

interface RequestOptions {
  body?: unknown;
  timeout?: number;
  signal?: AbortSignal;
}

/** The settled view of one panel resource, as components consume it. */
interface ResourceView<T> {
  data: T | null;
  error: string;
  loading: boolean;
  refresh(): void;
}

/** A resource whose body carries one paginated section. */
interface SectionView<T> extends ResourceView<SectionState<T>> {
  value?: SectionPage<T>;
  page: number;
  setPage(page: number): void;
}

/** One action request's retry payload and outcome. */
interface ActionControl {
  busy: boolean;
  error: string;
  note: string;
  retry: {body: JsonBody; path: string; success: string} | null;
  run(body: JsonBody, path?: string, success?: string): Promise<JsonBody | null>;
  retryLast(): Promise<JsonBody | null> | null;
}

/*
 * The devices view renders this component name, which no longer resolves
 * anywhere in the asset (it survived the panel's rewrite as a dangling
 * reference). Declaring it ambiently keeps the emitted code's bare global
 * lookup — and the original ReferenceError caught by the view's Boundary —
 * instead of inventing a runtime binding for it.
 */
declare const TaskRows: (props: unknown) => unknown;

/**
 * Props an element may carry. The five event handler names are declared so their
 * handlers stay contextually typed; the event object itself is `any` because the
 * panel reads it as the host DOM dispatches it (target/currentTarget/key), and
 * this asset compiles without React's event declarations.
 */
interface ElementProps {
  [key: string]: unknown;
  onClick?: (event: any) => void;
  onChange?: (event: any) => void;
  onToggle?: (event: any) => void;
  onSubmit?: (event: any) => void;
  onKeyDown?: (event: any) => void;
  onClose?: () => void;
}

window.__ModuleLoader__.load({
  id: 'dsh-session-links-navigation',
  factory(require) {
    'use strict';
    const React = require('react');
    const { writeClipboard } = require('@deepseek-ai/dsh-client-ui-primitives');
    const NS = 'sessionLinks';
    const PANEL = 'session-links-status';
    const SESSION_ID = /^session-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    const dictionaries = {
      zh: {
        'menu.copy': '复制会话链接',
        'copy.done': '会话链接已复制',
        'copy.failed': '复制失败，请重试',
        'status.loading': '正在打开会话…',
        'status.invalid': '会话链接格式无效。请检查链接，或从左侧选择会话。',
        'status.missing': '找不到此会话，或当前账号无权访问。请检查链接，或从左侧选择会话。',
        'status.archived': '此会话已归档。请先在左侧取消归档，再重试链接。',
        'status.failed': '暂时无法打开此会话。请重试，或从左侧选择会话。',
        'status.choose': '请从左侧选择一个会话。',
        'status.title': '打开会话',
        'status.retry': '重试',
      },
      en: {
        'menu.copy': 'Copy session link',
        'copy.done': 'Session link copied',
        'copy.failed': 'Could not copy the link. Please try again.',
        'status.loading': 'Opening session…',
        'status.invalid': 'This session link is invalid. Check the link or choose a session in the sidebar.',
        'status.missing': 'This session was not found, or your account cannot access it. Check the link or choose a session in the sidebar.',
        'status.archived': 'This session is archived. Unarchive it in the sidebar, then retry the link.',
        'status.failed': 'This session could not be opened. Retry or choose a session in the sidebar.',
        'status.choose': 'Choose a session in the sidebar.',
        'status.title': 'Open session',
        'status.retry': 'Retry',
      },
    };

    function readRoute(href: string): SessionRoute {
      const url = new URL(href);
      const canonical = url.searchParams.getAll('session');
      const alias = url.searchParams.getAll('sessionId');
      if (canonical.length === 0 && alias.length === 0) return { kind: 'none' };
      if (canonical.length > 1 || alias.length > 1) return { kind: 'invalid' };
      const value = canonical[0] ?? alias[0];
      if (!SESSION_ID.test(value ?? '') || (canonical.length && alias.length && canonical[0] !== alias[0])) {
        return { kind: 'invalid' };
      }
      return { kind: 'session', sessionId: value.toLowerCase() };
    }

    function consumeTargetCookie(browser: BrowserWindow): string | undefined {
      let document: {cookie?: string} | undefined;
      let raw: unknown;
      try {
        document = browser.document;
        raw = document?.cookie;
      } catch (_) {
        return undefined;
      }
      if (typeof raw !== 'string') return undefined;
      const prefix = 'dsh-session-target=';
      const matches = raw.split(';').map((part) => part.trim()).filter((part) => part.startsWith(prefix));
      if (matches.length === 0) return undefined;
      try {
        // This is a one-time navigation hint, never an authentication cookie.
        // Match the proxy's exact root path; retain no hint after startup.
        document!.cookie = 'dsh-session-target=; Path=/; Max-Age=0; SameSite=Lax; Secure';
      } catch (_) {
        // Restricted cookie storage must not break ordinary URL navigation.
        return undefined;
      }
      const value = matches[0].slice(prefix.length);
      // Do not decode, parse as a URL, or accept multiple same-name cookies.
      return matches.length === 1 && SESSION_ID.test(value) ? value.toLowerCase() : undefined;
    }

    function sessionUrl(href: string, sessionId: string, forCopy = false): string {
      if (!SESSION_ID.test(sessionId)) throw new Error('Invalid session identity');
      const url = new URL(href);
      url.searchParams.delete('session');
      url.searchParams.delete('sessionId');
      url.searchParams.set('session', sessionId.toLowerCase());
      if (forCopy) {
        url.username = '';
        url.password = '';
        // Fragments are not used by session navigation and may carry login data.
        url.hash = '';
        for (const name of [...url.searchParams.keys()]) {
          if (/(token|secret|password|passwd|authorization|credential|api[-_]?key|access[-_]?key|signature)/i.test(name)
            || /^(auth|key|code|sig|sessioncookie|session_cookie)$/i.test(name)) url.searchParams.delete(name);
        }
      }
      return url.href;
    }

    function mainSession(snapshot: SessionListSnapshot): string | undefined {
      const candidates = Object.values(snapshot.byId).filter((row) => (row.retainedBy?.mainView ?? 0) > 0);
      // A replacement retains its successor before releasing the predecessor.
      return candidates.length === 1 ? candidates[0].id : undefined;
    }

    /**
     * Route using public services only. `showStatus` must reveal a registered
     * main panel, so an invalid target never labels another Conversation as its own.
     * Updates are coalesced after synchronous retain/release transactions.
     */
    function createRouter({ sessions, workspaces, uiWorkspace, layout, browser, showStatus, clearStatus, schedule = queueMicrotask }: RouterOptions): SessionRouter {
      let disposed = false;
      let queued = false;
      let routePending: {route: SessionRoute; serial: number} | null = null;
      let routeSerial = 0;
      let lastCurrent: string | undefined;
      let initialized = false;
      let applying = false;
      let started = false;
      let routingError = false;
      const disposers: Array<() => void> = [];

      function ready(): boolean {
        return sessions.list.getSnapshot().phase === 'ready' && workspaces.list.getSnapshot().phase === 'ready';
      }

      function writeUrl(sessionId: string, mode: 'pushState' | 'replaceState') {
        const url = sessionUrl(browser.location.href, sessionId);
        if (url !== browser.location.href) browser.history[mode](browser.history.state, '', url);
      }

      function fail(kind: SessionNotice) {
        routePending = null;
        routingError = true;
        showStatus(kind);
      }

      function runRoute(request: {route: SessionRoute; serial: number}): void {
        if (disposed || request.serial !== routeSerial || !ready()) return;
        const route = request.route;
        if (route.kind !== 'session') {
          fail(route.kind === 'none' ? 'choose' : 'invalid');
          initialized = true;
          return;
        }
        const list = sessions.list.getSnapshot();
        const summary = list.byId[route.sessionId];
        if (!summary) {
          fail('missing');
          initialized = true;
          return;
        }
        if (workspaces.list.getSnapshot().archivedSessionIds.includes(route.sessionId)) {
          fail('archived');
          initialized = true;
          return;
        }
        applying = true;
        try {
          // selectPanel(null), inside openSession, also aborts any pending native
          // blank-session restoration. No private restoration state is modified.
          const opening: Promise<unknown> | void = uiWorkspace.openSession(route.sessionId);
          if (opening && typeof opening.then === 'function') {
            // The shipped host opens synchronously. Promise adapters must not
            // leave an unhandled rejection or fail a newer, superseding route.
            opening.catch(() => {
              if (!disposed && request.serial === routeSerial) fail('failed');
            });
          }
          routePending = null;
          routingError = false;
          lastCurrent = route.sessionId;
          initialized = true;
          clearStatus();
          writeUrl(route.sessionId, 'replaceState');
        } catch (_) {
          fail('failed');
          initialized = true;
        } finally {
          applying = false;
        }
      }

      function flush(): void {
        queued = false;
        if (disposed || applying) return;
        if (routePending) {
          runRoute(routePending);
          return;
        }
        if (!ready() || layout.panelInfo.getSnapshot().activePanelId === PANEL) return;
        const current = mainSession(sessions.list.getSnapshot());
        if (current === undefined) {
          // A New Session action can clear selection without selecting a blank.
          // Remove a stale target, but do not manufacture a Session or Workspace.
          if (lastCurrent !== undefined) {
            const url = new URL(browser.location.href);
            url.searchParams.delete('session');
            url.searchParams.delete('sessionId');
            browser.history.pushState(browser.history.state, '', url.href);
            lastCurrent = undefined;
            initialized = true;
          }
          return;
        }
        if (!SESSION_ID.test(current)) return;
        if (current !== lastCurrent || routingError) {
          writeUrl(current, initialized ? 'pushState' : 'replaceState');
          lastCurrent = current;
          routingError = false;
          initialized = true;
          clearStatus();
        }
      }

      function enqueue(): void {
        if (disposed || queued) return;
        queued = true;
        schedule(flush);
      }

      function requestRoute(source: 'startup' | 'popstate' | 'retry'): void {
        let route = readRoute(browser.location.href);
        if (source === 'startup') {
          // The proxy can carry this opaque target across its token-login
          // redirect, which returns to ./ and otherwise drops the query.
          // Even an invalid explicit URL outranks the cookie; consume it once.
          const savedTarget = consumeTargetCookie(browser);
          if (route.kind === 'none' && savedTarget !== undefined) {
            route = { kind: 'session', sessionId: savedTarget };
            // Make retry/refresh deterministic after the one-time hint is gone.
            writeUrl(savedTarget, 'replaceState');
          }
        }
        const serial = ++routeSerial;
        if (source === 'startup' && route.kind === 'none') {
          enqueue();
          return;
        }
        routePending = { route, serial };
        routingError = false;
        // The status panel hides a previously restored Session immediately and
        // aborts in-flight native navigation. Run after ready to win synchronous
        // native restoration without changing its persisted selection schema.
        showStatus(route.kind === 'session' ? 'loading' : route.kind === 'none' ? 'choose' : 'invalid');
        enqueue();
      }

      function start(): void {
        if (disposed || started) return;
        started = true;
        disposers.push(sessions.list.subscribe(enqueue), workspaces.list.subscribe(enqueue), layout.panelInfo.subscribe(enqueue));
        const onPopstate = () => requestRoute('popstate');
        browser.addEventListener('popstate', onPopstate);
        disposers.push(() => browser.removeEventListener('popstate', onPopstate));
        requestRoute('startup');
      }

      function dispose(): void {
        disposed = true;
        ++routeSerial;
        routePending = null;
        for (const stop of disposers.splice(0).reverse()) stop();
      }

      return { start, dispose, retry: () => requestRoute('retry') };
    }

    function createNoticeStore(): NoticeStore {
      let value: SessionNotice | null = 'loading';
      const listeners = new Set<() => void>();
      return {
        getSnapshot: () => value,
        subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
        set(next: SessionNotice | null) { if (next === value) return; value = next; for (const listener of listeners) listener(); },
      };
    }

    function apply(ctx: HostContext) {
      ctx.effect(() => ctx.locale.register(NS, dictionaries), 'session-links: dictionaries');
      const t = ctx.locale.bind(NS);
      const status = createNoticeStore();
      let router: SessionRouter;
      const style = {
        flex: 1, minWidth: 0, overflow: 'auto', padding: 'clamp(20px, 6vw, 64px)',
        display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', textAlign: 'center',
      };
      function StatusPanel() {
        const state = React.useSyncExternalStore(status.subscribe, status.getSnapshot, status.getSnapshot);
        React.useSyncExternalStore((listener: () => void) => ctx.locale.subscribe(listener), () => ctx.locale.getSnapshot(), () => ctx.locale.getSnapshot());
        return React.createElement('div', { style, 'data-dsh-session-links-status': state ?? '', role: 'status' },
          React.createElement('h2', { style: { fontSize: '20px', margin: '0 0 12px' } }, t('status.title')),
          React.createElement('p', { style: { maxWidth: '42em', lineHeight: 1.6, margin: '0 0 20px' } }, t(`status.${state ?? 'choose'}`)),
          state !== 'loading' && state !== 'choose' ? React.createElement('button', {
            type: 'button', onClick: () => router?.retry(),
            style: { font: 'inherit', padding: '8px 18px', borderRadius: '8px', cursor: 'pointer', color: 'inherit', background: 'transparent', border: '1px solid var(--dsw-alias-border-l2)' },
          }, t('status.retry')) : null);
      }
      ctx.slots.inject('main', () => {
        const unregister = ctx.slots.register({ name: 'main', key: PANEL, locale: NS }, StatusPanel);
        router = createRouter({
          sessions: ctx.sessions, workspaces: ctx.workspaces, uiWorkspace: ctx.uiWorkspace, layout: ctx.layout,
          browser: window,
          showStatus: (kind: SessionNotice) => { status.set(kind); ctx.layout.selectPanel(PANEL); },
          clearStatus: () => status.set(null),
        });
        router.start();
        return () => {
          router.dispose();
          // Unloading cannot leave the layout pointing at an unregistered panel.
          if (ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL) ctx.layout.selectPanel(null);
          unregister();
        };
      });
      // A hidden, session-scoped DOM marker gives browser checks the exact
      // rendered Conversation identity without exposing titles, bodies or keys.
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock', id: 'session-link-current', order: 31,
      }, ({ sessionId }: {sessionId?: string}) => typeof sessionId === 'string' && SESSION_ID.test(sessionId)
        ? React.createElement('span', {
          hidden: true, 'aria-hidden': true, 'data-dsh-session-link': 'current',
          'data-session-id': sessionId,
          'data-session-href': sessionUrl(window.location.href, sessionId, true),
        }) : null));
      ctx.effect(() => ctx.contextMenus.register({
        id: 'session.copyLink', target: 'session', order: 460,
        observe: () => [ctx.locale],
        resolve: (target: {sessionId: string}) => [{
          id: 'copyLink', label: t('menu.copy'), icon: { key: 'workspace.copy' },
          failureLabel: t('copy.failed'),
          run: async () => {
            const copied = await writeClipboard(sessionUrl(window.location.href, target.sessionId, true));
            ctx.contextMenus.notify(t(copied ? 'copy.done' : 'copy.failed'), copied);
          },
        }],
      }), 'session-links: copy menu');
    }

    return {
      name: 'dsh-session-links-navigation',
      inject: ['slots', 'sessions', 'workspaces', 'uiWorkspace', 'layout', 'contextMenus', 'locale'],
      apply,
      // Pure helpers and the service adapter are also exported for independent tests.
      readRoute, consumeTargetCookie, sessionUrl, mainSession, createRouter,
    };
  },
});

// Unified browser module source. Bundle this file with esbuild into ../index.js; no runtime dependencies or shell geometry overrides.
window.__ModuleLoader__.load({
  id: 'dsh-task-center',
  factory(require) {
    'use strict';
    const React = require('react');
    // The client renders through this one creator; typing it as the element
    // boundary keeps the component tree free of per-element prop declarations
    // while still checking every helper, component prop and data shape below.
    const h = React.createElement as (type: unknown, props?: ElementProps | null, ...children: unknown[]) => unknown;
    const { MarkdownText, MarkdownDelegateProvider } = require('@deepseek-ai/dsh-client-ui-primitives');
    let activeLocale='en';
    function tr(key: string | readonly string[], ...values: Array<string | number | null | undefined>): string {
      if(typeof key !== 'string') return translate(activeLocale,key.reduce((text,part,i)=>text+(i?'{'+(i-1)+'}':'')+part,''),values);
      return translate(activeLocale,key,values);
    }
    const PANEL = 'dsh-task-center';
    const API = '/plugins/dsh-task-center/action';
    // The board client lives in this same asset as a second __ModuleLoader__ load()
    // call below; require() only materializes it, so apply() mounts it.
    const BOARD_MODULE = '@linxin666/dsh-client-ui-task-board';
    // Service union: this panel's own seats plus every service the absorbed board
    // declares in vendor/task-board/lib/client.js. A declaration-gated context
    // refuses a service the applying plugin did not declare, so the board shares
    // this module's declaration instead of getting a second one.
    const INJECT: string[] = ['slots', 'locale', 'layout', 'sessions', 'workspaces', 'connection', 'configForms', 'remote', 'remote.session', 'uiWorkspace'];
    let boardWarned = false;
    const SESSION_ID = /^session-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    const IMPORTED_SOURCES: Record<string, string> = {"session-14b127ca-6af3-5b22-996d-3d112c9cbec0":"codex","session-24da33b2-6a36-5310-b230-b7d183a9e993":"codex","session-09bd19ef-0ef8-5d84-b073-fe56e97c411d":"codex","session-ad0e817a-a1d6-57ed-bcbd-6b4b05e3d678":"codex","session-eed5fa6b-c233-574f-be0c-f840d7d68c43":"codex","session-f8870fbf-eaa5-5f8c-ace3-e29d17292d3e":"codex","session-683dd3d9-399c-513a-b75d-794c9243a70e":"codex","session-d56c08d0-46b5-5375-80f2-3f43b5b4966c":"codex","session-4e862f34-4bda-5a38-940b-da2a7687ade6":"codex","session-78c0c6f8-2a01-5e94-a070-fde878f2a6f6":"codex","session-5090ede2-dd9d-50cc-8226-4db6d01c0120":"codex","session-11ea3cec-5e31-5084-b393-3d6e20ffbc62":"codex","session-ea0f5f9d-6419-59e7-bb49-4b26b06b64ea":"codex","session-ec3e7231-6db1-5d5d-90fb-8c893a8f170b":"codex","session-24fbc2c5-944e-5836-9931-d85ff212ed11":"codex","session-ad232d54-bda4-54a3-bef4-5e405a646ae6":"codex","session-9e954524-0603-52dd-b796-91cb414ed0b4":"codex","session-ab0b0ff2-72c3-5cd0-a08b-ff24b7c71775":"codex","session-a95614d0-b338-5346-9bf6-4acf3e8496c0":"codex","session-e11f1ab4-436a-5c80-a2a9-f8387b028f0b":"codex","session-41da1c17-8f55-51e0-aed0-e6ebcee0b394":"codex","session-dfd926f7-4c8a-5096-9ab5-c6f0119397d2":"codex","session-d5373f05-87c9-5250-b4f6-371f41b52b5c":"codex","session-7eb8ff6b-d2a6-5882-bfc6-80fec207a9b1":"codex","session-a8fdca37-761e-5bc6-a678-6c59799350fb":"codex","session-c5c9fc71-973f-5a39-b853-77c1050b0f70":"codex","session-bdd58b67-90a7-5c33-9833-9e961f528b92":"codex","session-5940eb5c-909b-5951-9522-a43513f6cd35":"codex","session-d10393f3-e015-5bc4-938a-75303bef9c29":"codex","session-38d9fc9e-d109-5aa2-8ccc-d09e912feffa":"codex","session-b1620d70-ec73-51e9-b8dc-26d5b8207af2":"codex","session-a381c37e-b456-5437-aacc-3abaff1d47ba":"codex","session-c47b56ed-1e83-5c26-918a-0d341f08a405":"codex","session-6a62aa5c-485d-5e68-b36f-302e0accd693":"codex","session-c6f3406b-0adc-5119-a3df-0ef21e16dd94":"codex","session-5bc36934-e266-51c1-94e3-27d088db2a2c":"codex","session-c6a299d0-3a39-5f20-b42f-0fa7feb4f13d":"codex","session-3966ed5f-ba81-5bc3-9bc7-c5372fb8c282":"codex","session-dea02fe4-87ec-5028-ac7e-5477e64a445c":"codex","session-486fef27-52da-55c8-890c-4f78991a58ea":"codex","session-29cb421f-fa4c-543d-b316-010030a12a65":"codex","session-ccc32708-dcef-5408-b425-c60a46950e8d":"codex","session-8bd9c4e6-9bb9-57cb-b0d6-bd68e043c355":"codex","session-57b75c1c-0653-5ff1-a6d8-10f54319e2c8":"codex","session-8de06521-405e-50cc-bffc-53b272c4ab5d":"codex","session-feb72e61-4b8b-5f36-8f66-15922a580ea4":"codex","session-8b9890aa-5eb1-5467-acbc-f0c2523c9289":"codex","session-4f49d571-2e7c-50b7-9415-1292f1186e95":"codex","session-05151da1-2602-50d2-bd7b-606bf42bfc57":"codex","session-48c30970-9b2f-5ae2-8e99-6723b8c79eba":"codex","session-b2663db1-7d47-55fb-a251-bb204f45acae":"codex","session-d293f990-75a1-5899-ac02-2007f5c9ad32":"codex","session-e3c5546b-f6a3-5cb0-80fa-44b453458926":"codex","session-6b3d8d62-a647-5f63-b560-24ecc6242b58":"codex","session-a61c3ae2-b55f-5bb8-8bba-abaa0d5be013":"codex","session-d3288a41-fd28-5f97-b4c7-fa5d67ef8ede":"codex","session-101bdbf5-da18-580c-8316-ec5103352680":"codex","session-0ba7fffa-154c-54e6-8949-1123b8350eda":"codex","session-311b816c-37d6-59d2-8f52-f99c050707f1":"codex","session-ba0d041a-3ada-59ba-b29c-cf9f94497bad":"codex","session-801c7c0a-5c88-59ad-9bb4-8cffabccd2e7":"codex","session-c9a0d7a3-bfca-51ca-903e-43710cc245a9":"codex","session-477ee056-a3c1-561f-ad58-8a631e1aa998":"codex","session-d6a03300-98e4-58ec-942e-7c7cb5ef2cc9":"codex","session-d9398aba-e580-591b-bd06-b3e0d5406671":"codex","session-444370b0-3246-57c7-9566-1a3c35247961":"codex","session-30c002dc-3144-5148-b747-6f0c96791aa8":"codex","session-518610fe-6bac-56de-a53b-7e77c5df437c":"codex","session-5e1908f4-ce2e-5064-b14d-a1a184cb3eb4":"codex","session-ecb26bd7-f31e-5685-b95d-4f23f440bcfa":"codex","session-70442086-edb4-5efc-8c30-b6c646717f03":"codex","session-5533c1b5-7a3f-508b-9710-e8a33fe66e67":"codex","session-7e26e897-7296-5cf6-aab1-8e7164de280f":"codex","session-8bd9d01c-119f-5467-b795-e3051bd01e4d":"codex","session-1c81c564-c025-5a83-bb58-c5883dfb9e96":"codex","session-2de064b0-08f2-54f3-aca9-2d94b08ab54b":"codex","session-c6cc0fb8-8afe-5276-a6fb-2647b8c5c084":"codex","session-5f5a748c-aada-5d72-8747-edb5f115c2f5":"codex","session-9b4312e1-53f5-5e6c-a3a1-77ae190d87ae":"codex","session-45633e2a-3dc8-5358-b9be-4fe5f0f496f8":"codex","session-14375122-7308-565f-af6b-5df8c65e75c2":"codex","session-b30c1fcf-52be-59e8-8e68-e24c906da6f6":"codex","session-dfade3b7-a044-5ae0-b647-15b648e4bb9f":"codex","session-6509a58d-7f81-5acd-84ce-0234dab53c70":"codex","session-9101c02f-e058-5527-afc5-968c21278196":"codex","session-e34e2bb1-6289-576f-b4ea-55fc5c3413cf":"codex","session-c7a50ce6-9105-58df-beae-48031bc8b6ef":"codex","session-54b36552-f165-5998-a391-23a887217668":"codex","session-331c73f0-2127-5f88-ab8f-322ffbb6d624":"codex","session-2bff3915-b033-5d0e-a4c3-938cdc663ec2":"codex","session-0e6de2ab-3862-5f29-af9d-ff64cadb6612":"codex","session-78ddbc50-51f3-5348-b084-8fb3ba366118":"codex","session-7de47f4e-890d-5a77-8f8b-ae528b7b94b9":"codex","session-c36d053b-5721-5244-949a-63417c09bdea":"codex","session-475c9edb-30b9-55ac-8e6b-eaa1ce4df87d":"codex","session-3d99da16-aa8e-56de-a3d3-2d4e9ef349a4":"codex","session-2684451c-0bbb-516c-afcb-03db561f837c":"codex","session-9dc4a7d3-8e06-5d47-a728-894025a7b437":"codex","session-56167e8b-56d4-5ef1-8ad4-787c3b0281f0":"codex","session-bead6ba5-9bb9-5cf1-b169-7974612cc21b":"codex","session-fb87e22e-928e-5110-9388-f3af6c528ea9":"codex","session-f0265a4b-6ad2-52db-a492-4e7f7d49ac54":"codex","session-17b0cc15-1917-5051-8f40-0658ed2f14d2":"codex","session-e12302b2-37e3-59f2-80ff-0243c84c0592":"codex","session-4542bdab-ccc1-5b3e-9c93-c11c7e81828c":"codex","session-b3dedd14-18af-5c19-890e-9d2423ed32e6":"codex","session-d61da7bf-c444-58f0-aa68-8fd44c10dfbb":"codex","session-c252256b-baab-554b-8529-406bc3954a06":"codex","session-5e862368-6226-54e9-8cc6-b58dcf9c73c8":"codex","session-3759a6ca-aa23-5442-a60f-84fd8d72d0f1":"codex","session-762f95fb-5861-564b-8cfd-085b7cd73d96":"codex","session-a36578fe-afed-5210-af5f-f3a42be0a6c5":"codex","session-51d2b0be-e338-5f0c-8b2c-5d2cdfecfbd6":"codex","session-5e245f0d-f0b3-58b6-a3b8-09bfa41d5d4e":"codex","session-84aab0bc-1157-5e84-ab14-4b864ca54360":"codex","session-474e787b-7537-5b8d-a268-ecd8031f7a78":"codex","session-ab84d1da-5cd4-508b-a09a-de29f7756eb3":"codex","session-d60b8a19-a898-507a-af49-3cc47baa3cb6":"codex","session-ed59b62c-9b2f-5724-ae75-0b3ef5670a51":"codex","session-b17354fb-a5fc-5028-ae8a-f6d3a7ef314a":"codex","session-fab48b3a-a209-5d72-abb5-2f1a291f2335":"codex","session-4e034894-d3d1-5b9f-a3e8-cc19f2d90fe6":"codex","session-07a5ceb3-aa5e-5627-872c-5e844b56e307":"codex","session-f2276433-d568-5e95-8209-9a0d095ab33a":"codex","session-c16548af-805d-5510-a09a-e90e9a0f4ab1":"codex","session-793c6521-b8d5-5f5b-b007-f1962eb6bdc0":"codex","session-44ec38da-17fc-5f23-b49c-6fbb11dbdf44":"codex","session-4c9a9a7a-dfe2-5cb6-aafb-d34218faac6e":"codex","session-6618c0c4-1196-5542-bec1-cc177b8482d7":"codex","session-9c0e127d-0c6f-501a-b1e7-aed608c00695":"codex","session-e9c1739b-f58c-5030-92d9-78f1388c2cf4":"codex","session-261bbfd8-c0dc-5dff-abd9-a212ce60edd0":"codex","session-472335b2-b4ca-5352-ba1f-7213f0ab7720":"codex","session-52927c20-8355-5767-b403-2ee96f11e46b":"codex","session-bf232ccf-24f0-5ae4-bbe9-09d22b9d97c7":"codex","session-b9e4a943-0269-5d0c-91fd-f509f53c4681":"codex","session-87975012-4ecd-58bf-8514-dcc24b940aab":"codex","session-6c7fcb17-7904-5fdf-9bf0-be8eefbfc1c9":"codex","session-3869370e-3cfc-57ef-9323-5b7d2d2e4f90":"codex","session-96423fac-b9e3-53b4-bc37-0fbffbeeffc4":"codex","session-f415faf2-90f5-57a1-bb7e-551fe9eea545":"codex","session-0814d028-29bb-50e8-93ef-56127a07c88b":"codex","session-d01b36a7-6e01-5399-bc30-716fc5b09104":"codex","session-5f1b8ace-d0d5-5403-863b-e92b366005da":"codex","session-09410d31-5408-548f-887e-44785500ec02":"codex","session-378c0238-8696-5bbc-9b78-3480c449c8a8":"codex","session-9d3a66d0-3394-5d2d-8ac3-b8d6a7ebd242":"codex","session-20f0ba54-ce1b-5801-8706-21ec4876e9bd":"codex","session-3105214f-08cf-55b7-af14-3bf7970b1495":"codex","session-cc409022-ae6a-5442-8143-207abdb6db77":"codex","session-e1ae5c33-545b-52a3-bc81-9a399a1c62cd":"codex","session-304853d7-7f7e-5dc0-8c8f-837b29b89c38":"codex","session-be0291f2-0387-5faf-9c45-a20625ba4642":"codex","session-c85c7a08-20c8-5abe-b011-a477dec89b27":"codex","session-51ada3ba-e112-5a41-b1fe-87969e348fd8":"codex","session-6234b256-4d07-517e-ad7e-225ed1fa1225":"codex","session-b262256b-c473-5b05-bd89-b059dad0db0a":"codex","session-40685464-b76f-5d1a-861f-0f8ca55e4499":"codex","session-6b4ddd2c-2e4f-566a-a66b-d440802b3849":"codex","session-0a5b93fb-66ad-5fcc-84ba-94ceeef3c8e8":"codex","session-f2c3aac7-92cb-5676-9f61-0f41c843f062":"codex","session-1c89b54f-a760-5c66-adc5-4c57cf93dec1":"codex","session-8db24f30-7c9f-50d6-9cca-94c8ad6a3137":"codex","session-a9500cd0-44d3-5354-b35a-6cf0c2a680dd":"codex","session-d3ffd89f-d966-5c9e-ad17-b53c9ee42a73":"codex","session-47f66949-31cd-5dfc-86ea-4982ae095f09":"codex","session-aff6f452-7351-5ca3-b229-c8d6c5628883":"codex","session-8e52ce94-1775-52f8-bd7e-e37dd1101ac9":"codex","session-dfb6d88a-8030-5f55-bb81-4dfd6555c95b":"codex","session-419feb50-9035-5fe5-9215-b5892b2358bd":"codex","session-5279c93a-5cec-5c66-8490-0ac13a6f0ad8":"codex","session-525dfce5-ab1b-55f0-869d-a759b9ce6594":"codex","session-ec3dc6aa-bd38-5468-a92e-8c951f4e6045":"codex","session-b7357e38-ee1f-5c97-8040-9554f8191ca2":"codex","session-1c5a7902-2a8f-5fda-a603-5eb82b81c7df":"codex","session-19ab20c1-266b-533c-b61b-0778b0cd6c32":"codex","session-afc20444-5a8f-5015-85de-d93b76218d9d":"codex","session-0e54ed62-8db7-5f20-91d4-fc3fec3133b1":"codex","session-79055938-284b-599a-a395-c240e26606d3":"codex","session-9395919c-57c7-5540-a1a3-6f0d4d70c8f1":"codex","session-34fb8b22-c6ec-5620-8a82-2ee0ac073ffb":"codex","session-1720da85-9940-5ab5-b3c4-bbc2062bf4df":"codex","session-067c1643-d439-5645-b209-c130b5387b34":"codex","session-16adf9ff-6015-5c26-82ce-1885f6b2163b":"codex","session-0f26656a-1406-56ee-891d-7a70a078945e":"codex","session-53651d18-9828-5fd5-9772-0f4556e7a412":"codex","session-9d5f3729-bf6c-5526-83ac-84efbb3d987f":"codex","session-5a135de1-7965-5c03-9572-2a5775d58051":"codex","session-ec2817ec-9068-5e84-994e-433dc59a37ea":"codex","session-d3f5bbd7-2265-5334-8799-505c2f9a993b":"codex","session-4ce152db-66e9-54d4-9138-75a54f181741":"codex","session-e8f73a09-275c-5226-ae2e-9c93c2404ecd":"codex","session-787b433c-614d-5e1e-93b1-a0952eb3b1ed":"codex","session-b59e9293-913f-5309-b93e-09fb39dbf2f5":"codex","session-551a80b4-3081-578c-ac43-6728810f8400":"codex","session-a0714b62-d010-52c1-9ffe-5b69f2db49cc":"codex","session-1fbed919-9327-5233-b812-b5295708a934":"codex","session-62e10720-6e90-52bd-9b5b-db0dc81d5ba8":"codex","session-1ce810fd-b258-5c1d-8ab7-1319bd0dfe0e":"codex","session-e45d9ecd-c2ad-5b83-adad-15fe0a500de4":"codex","session-c8fc0834-8f04-589d-a056-ef0fcd3cb7c9":"codex","session-9518bace-27f2-5856-9956-41d733ec6dc4":"codex","session-42050abb-95da-5146-a724-dd1ef2db2b0f":"codex","session-071a64be-6b8f-51a3-8a9b-ce4506cab69d":"codex","session-db818257-1135-5a29-9712-a5f6a2cdd816":"codex","session-7159cce6-f356-58f8-b61c-e8831b1e0c65":"codex","session-4f199f83-47fc-5693-ac7a-3fda4a3e7d64":"codex","session-33b19db1-642f-5113-8a4f-7751fea81e00":"codex","session-1e7c7e3f-1891-59ef-baf6-fd6fda961f5d":"codex","session-0fa2a9f9-ad47-5ca5-8f02-7e9d32cf9af6":"codex","session-416371de-c949-53c5-8c44-86a703e818a7":"codex","session-a7fe5777-c0e9-59c1-897f-0cfee87a3083":"codex","session-77ead180-b123-55e6-a270-6c1a7d94d5ce":"codex","session-4bf66b01-0eb8-5459-8037-76b1ce23478d":"codex","session-61b8994a-141a-51d1-a2b6-b56e183e9ac5":"codex","session-ae18d226-3046-5acc-98cf-e0661014aa24":"codex","session-48156aa0-f312-584a-a7c4-9d32b44a8af9":"codex","session-a8f85a18-513b-5c4d-bc39-999b4ecc1886":"codex","session-fdfec05a-c744-5d42-8529-62f87ea0cd4c":"codex","session-f5a3e075-03c2-5f6a-98b5-dd16c6f83455":"codex","session-c790b6f8-a6ca-539e-8ba9-eed2a45e8475":"codex","session-d7b239b6-95c6-5eef-8209-74989caf2d28":"codex","session-7c763372-a195-55d0-a0ed-98940d3ca1f2":"codex","session-939374c7-1b46-5e65-9351-f158f07dfe6d":"codex","session-8a99aa92-c0f3-54b5-8a6f-ac066defe9a8":"codex","session-d14d212c-3f3c-5ca5-a6d2-600955e5ec73":"codex","session-7590f783-e099-50f9-9311-730c6fff6fb1":"codex","session-2eb83374-2a57-525c-8b2c-802115c9a942":"codex","session-75d3e27b-494f-55f7-ad87-d16921b35f88":"codex","session-578ee582-93d4-582a-96b0-7998c18cc712":"codex","session-68aa1377-cac7-55de-baa1-d0635ba75c1a":"codex","session-23ee2130-4e81-5f4e-b45f-19d833b71aba":"codex","session-8d231dc0-8518-59ef-8e4a-2753f4038132":"codex","session-6f7b3375-d709-505b-92c7-2aa416e45ed8":"codex","session-0326fb38-a0d2-5c2f-9484-5056853424f4":"codex","session-4d6419d4-5f0d-5de4-b427-d4c8354e067f":"codex","session-32b16027-c535-5b29-b108-62f9b9033196":"codex","session-d350f688-751b-5458-b943-6e08e7f7c42b":"codex","session-cbdb6968-2160-55c7-b829-c6cd778fd804":"codex","session-5f737dd0-1fc3-52d5-8a49-cdd08603d3be":"codex","session-e045c1d3-be16-5fde-9fcb-a75dfdfa8aa6":"codex","session-9667ca1e-5c14-5a4b-a2e7-5f007f2fe613":"codex","session-ab865e99-b59a-5a5c-bfb9-e5be842364a5":"codex","session-46b92f04-3cc0-5dc1-9684-212152c61d88":"codex","session-583baa7c-da4c-5d08-af3e-82f4e621eb29":"codex","session-76ea441c-943b-5399-ba65-4fd2e5aef49b":"codex","session-c51827b5-f4df-50b9-a524-48c3dd3ecb93":"codex","session-7aa4ecc8-d753-50f6-9774-40626cce4093":"codex","session-b2adec56-912a-5cb2-9b1b-157003e3c022":"codex","session-fe4c0eed-e9f8-58ed-b41e-d9cbf39ea861":"codex","session-0f25a0e8-1a43-5fa2-8c34-6236df3f5516":"codex","session-a8593bf6-6ef6-513c-81de-d9b3d51123b9":"codex","session-940d5c75-d83b-50f4-91ef-4adfd1e21f56":"codex","session-8115fabd-c76b-5715-92e7-d296ee66504f":"codex","session-c0cadf95-d4a7-5c3a-bf5f-b795ca6b64f8":"codex","session-bde9764a-ce16-5937-96b9-4b1dad41a1c1":"codex","session-7762a5ec-6cd4-535b-a1f7-992df2b0cf45":"codex","session-133608fb-0003-5c34-aa97-0ea8c3a5bcdd":"codex","session-487eeadb-0dd3-5548-9dca-6e13880521b2":"codex","session-6da84dae-260f-5496-a8b7-df43f1915f3a":"codex","session-a64727f5-8faa-503d-b878-c675d248c9c7":"codex","session-af74f1ef-0a09-533a-9282-2147e4f96f07":"codex","session-e61a1ac5-fe17-5e2e-992e-c81fd74e5b32":"codex","session-c3a63a07-dffb-5f56-9d92-a9c618a56aae":"codex","session-ce98f7c4-3eac-5f03-aac7-e1a69928e750":"codex","session-b538761f-620c-52c8-9e93-7b862c243066":"codex","session-d8f44ac6-0545-5827-8351-02f9e33685c7":"codex","session-9a1b76c6-27ca-5255-b745-013ff59b81a4":"codex","session-b2bb141a-710b-58bd-9175-3cf9da9de2c7":"codex","session-905a7fae-64d3-5ec4-9a4b-163d676a4d4f":"codex","session-ea60c643-c439-57c1-a3f9-1d915a5d6e2b":"codex","session-890a41ca-a9a7-5d75-bf6a-6d427e0acf3e":"codex","session-026ca163-33f7-5093-bdf1-0eb59a7847d9":"codex","session-38ef4a3c-623b-5b68-8b58-4d7805588554":"codex","session-9c8a6adf-4b8c-53cd-92bb-ebcaa8836fd1":"codex","session-78a597dc-2103-589d-b2e6-b072d4fd3ce3":"codex","session-57d68597-a75a-5081-8c3c-bc77342a766f":"codex","session-9b615e14-c76a-56c0-a7d9-9b5f0514568e":"codex","session-200abd03-33ef-594b-a935-b6cd34f18ef5":"codex","session-b2f421d8-764c-50fa-8feb-647118be45da":"codex","session-03f8182f-d12a-58ea-a600-16507c69c94e":"codex","session-2f61ca38-2ed3-5950-8f7e-c240f7a1b409":"codex","session-880b1cb8-b28b-5b0c-9eb3-5c5392b64b96":"codex","session-9282eac9-a4bd-589b-83a0-7b6368fc8966":"codex","session-ab752873-d2a8-5c84-81cd-9f10e22bd12d":"codex","session-556e8765-ae97-5f14-9fbe-f2bec27fdf27":"codex","session-01efe15c-1671-5ee6-9d0a-b412e8cdec7f":"codex","session-c6ad4b91-9fc3-5412-9d06-61885154e91a":"codex","session-601ff13b-0d66-5150-91ff-f7c5d6be3cc3":"codex","session-b2fdaa58-1e30-53a2-83b3-abcae8f9325a":"codex","session-fc1d1fca-be14-5c30-9d17-472c5193e6f3":"codex","session-85fed394-24f1-5862-8276-322472b0f7ca":"codex","session-e932d6b2-53e6-5717-83c4-34f1a74eebe1":"codex","session-e76352f9-775a-5a1d-8da4-d2de087329da":"codex","session-fe4d4384-cbcb-5775-ba5e-fd7a4a986112":"codex","session-e4150aca-bfa4-5231-92e5-65d1036beaba":"codex","session-1dc8f091-19dd-53f6-b4fa-e05e304d678c":"codex","session-0db87ddb-ebd3-582e-82c2-7f571007a5ce":"codex","session-f9088031-51f5-512a-b588-e1df78c3f272":"codex","session-a0cc6831-aa54-5b3d-9258-3e519999a687":"codex","session-87d36df1-aaf2-5bb7-9942-d8d1b6658767":"codex","session-f1a09083-37ab-5df7-8676-272a08c28efc":"codex","session-658ff1af-8b99-5d1a-88f4-c98ca6ebc0b2":"codex","session-0ee5af3a-f587-5757-91a4-41af5b6afdcc":"codex","session-1f53cc59-ca7b-5f90-862b-61beb70d2d60":"codex","session-1834ab69-aef0-5ff5-b21c-56fa3d70ad9e":"codex","session-762f0d57-b64f-5572-8e95-09d7a1fb76b8":"codex","session-7da34a93-46e1-5685-8861-77fa0eebf19a":"codex","session-04491a59-653b-5311-8f30-40cb01953b92":"codex","session-77964a29-c9be-53f6-ae69-2090d0214cca":"codex","session-75a68361-c27c-5e61-b96d-0c753fa6758d":"codex","session-1bd87448-4e31-5415-930e-daa7337a0df3":"codex","session-c8356f99-c907-5dfd-92e5-3e65d6a5f59b":"codex","session-ad42d024-82e9-5b7f-8ef7-cb8a5e69227f":"codex","session-4dcaaa40-79ac-5d4a-9c81-be27f62bd099":"codex","session-ab746a51-915c-5833-8dae-27f04c190fe4":"codex","session-83d5d610-3873-5572-9f9c-52caac5c66a1":"codex","session-9bb0d921-d6b3-5a68-8dbd-f7292a977123":"codex","session-64e2575b-a769-55c5-adbb-2fd5ba7c6d02":"codex","session-32edd145-640e-54e4-a1b0-940b2318f2ad":"codex","session-127b5dfa-d1a9-5bc4-9de2-9298ff9aed25":"codex","session-daf4094b-abc9-5a4a-aa54-a823a5e92c2c":"codex","session-2882bd4f-16ab-5448-b63f-baa0d181e34a":"codex","session-46d24451-a5f4-5648-9030-5a213e8c87fa":"codex","session-8648c634-b20f-53e9-92ba-5a8cddfa6bd5":"codex","session-421a552d-0686-5124-84d0-39edade2f587":"codex","session-42162c87-8237-5f55-8a54-068c54990b4b":"codex","session-327fff37-2506-5aea-a395-e72db177df9d":"codex","session-880251c7-e7ca-5fdf-8d79-10891a7ef393":"codex","session-5499f5a4-3728-5bcd-840a-f35c86ec3f83":"codex","session-3ad25e73-d365-5900-a539-d7156e8e4bf7":"codex","session-1ea38831-2bbb-524a-81f4-742a98ca5d59":"codex","session-42ab57ea-014a-580f-9c12-090156da7d12":"codex","session-43f29629-1fca-5739-82f6-ea1f3683f300":"codex","session-0f6aad26-9092-5648-b568-953bff47c78e":"codex","session-e1967962-f9fb-5370-a0c1-6a178711f665":"codex","session-38bd105e-044a-53fe-bac2-fea7b8f08bdc":"codex","session-5e234a53-d825-56be-813b-5d02712e7e8d":"codex","session-128b631c-4253-5a32-bad1-a819d347936f":"codex","session-16316337-496e-5792-b0df-e815691d1a82":"codex","session-88551c9e-6379-5403-8a14-41dc1981f4cd":"codex","session-867b498e-d0d9-5845-b919-c362c4b4af9e":"codex","session-edbb68a0-34ec-50d7-9756-dfac0755e5de":"codex","session-6a4fe026-a64e-5563-badd-db96b0b8f4ed":"codex","session-f0f6f031-1549-53d6-8a6b-80399c2233e7":"codex","session-2d6c2c97-dc27-55af-af92-206d38cc6111":"codex","session-21364313-0f69-5787-92c1-3b16005525a7":"codex","session-1a7ee7c0-4bc7-5684-9b55-e99ca5486e3e":"codex","session-dcfe6163-c241-553b-a23a-b25e328d6fd7":"codex","session-792bb302-ab10-5c6b-b7bf-e0a75f21265c":"codex","session-55744a3d-c9ec-5583-94e7-04e47c5b8d08":"codex","session-e646905a-6cf1-5daf-9476-57ada6ba97ce":"codex","session-aa356f0c-8d80-5297-ae16-3a1a4f34b99b":"codex","session-28de4206-ec72-53a4-8a55-3ceb1b3c4d3d":"codex","session-db4b7ee5-a59c-5480-8448-e3256856615f":"codex","session-b9f13000-51e7-5d7e-9fdf-830618231c75":"codex","session-106c0022-beae-5fd4-9232-185c78a28421":"codex","session-d270ed04-5e69-5299-a080-43545b2cc8eb":"codex","session-6666f56f-ce0f-55c0-8cd6-6b4fbabeeb6c":"codex","session-c9b8b3bd-8fc4-54f5-a319-4c963e5d0887":"codex","session-2a000608-399b-5fc0-b8ea-1d96aa7e7b1f":"codex","session-f4e80c05-67ca-554e-910f-47975fd12d5d":"codex","session-e740b365-a71b-544c-b888-a863cae25f8a":"codex","session-333e7303-2f6e-55ad-ba5c-7b2ecbacb6b2":"codex","session-46b16115-0ad1-5b51-8331-46315b9a5a49":"codex","session-7c0fdd65-72a3-521b-80f3-f3e115879f27":"codex","session-882f8f3f-879c-541e-8a2c-e60f189888aa":"codex","session-162ef244-7809-5778-a163-f7f881585281":"codex","session-75b8a964-940f-5bda-a90b-99e5469ea8a4":"codex","session-31518be5-ab7a-5a34-b03a-cce8ee67e883":"codex","session-6883e210-0678-5437-819b-f281ceca8e3f":"codex","session-5e38fdf4-8331-566b-98ba-a99a1ef2d987":"codex","session-bcb14054-14b8-5978-bb8e-e3a8d42e9191":"codex","session-b15b54ce-486b-526c-af98-b2cccfec6801":"codex","session-e05d4a4a-4f5f-5717-91f5-0d7748df0275":"codex","session-f8a43ba8-a124-5662-8c27-07bb36a36a6f":"codex","session-323041f2-6e7c-53de-a858-bd2cfef71d2f":"codex","session-55437495-8fcf-5197-a56d-265284d4083d":"codex","session-4bd67e76-2136-57c4-902f-341db62275d1":"codex","session-4a48e5ab-6146-5d45-8a51-2b2686e336bc":"codex","session-000cfcb8-1c17-5a20-a5f2-214173efee50":"codex","session-3872795d-04c7-55c7-aaef-8bf5b54207ca":"codex","session-2fb067a6-23fa-521a-97c8-cdaac761f7be":"codex","session-027736c3-7629-5be5-873f-18c4963032a9":"codex","session-5aa73c12-ffca-5b46-8d2a-cabca1c9b990":"codex","session-c1597996-643d-50a7-ba6b-43157ec715ee":"codex","session-63a328cc-e83c-5b05-94f9-96f0fe05eea0":"codex","session-ff3d6b99-5a11-5e05-a202-6c4683479e53":"codex","session-1bb359b4-31e9-577c-9a59-ac9fef039b5c":"codex","session-e93ce911-9fba-5b44-947c-5c543ad23665":"codex","session-35857ca0-c516-59d2-9d4d-329001cadfa6":"codex","session-929ce34d-f6f4-5954-a4f2-bc6db19496f6":"codex","session-ac71eeb7-0952-596e-917d-f419b66d6d71":"codex","session-f4137666-9a24-557d-b613-894acc0001b9":"codex","session-f8101825-1ff4-58b8-a82a-5ff62f21873d":"codex","session-328cd53e-6617-59c9-a7b7-f6438b6f4c85":"codex","session-51e78a6b-0c7f-5a23-ae1c-a19e4a2283c2":"codex","session-c5639c62-d922-5b2e-8eca-c019396cc9ca":"codex","session-1a79319a-e8dd-5b7f-892e-d9618c7b3bf5":"codex","session-35c2194e-2ccd-517d-a1b4-5748dadbab33":"codex","session-b5f05993-9a07-5e7e-aefb-90d8c9b57cbb":"codex","session-9f995a39-c846-5714-8465-d37c7e186bcd":"codex","session-2d3f32f8-93f7-5f8b-aedb-333561d16af3":"codex","session-6b8bbef7-9aaf-5e4e-a1ce-2efcc5d950a0":"codex","session-f89bb921-ddfb-51e1-b593-0c63d1b86976":"codex","session-2b09ae29-6be9-5b98-987a-dbcd4b99c34d":"codex","session-c6195f0c-1159-5423-9edd-4c1a7c563403":"codex","session-bed0c916-afee-553f-87f8-a53d997f353f":"codex","session-93dfc57b-9930-5504-9a83-52554b84b6b8":"codex","session-e49a2f12-ac57-5ff5-9ae9-c2313d4ce43c":"codex","session-79b8db05-0052-530d-90f3-3546d793f117":"codex","session-a8f180b7-2897-5e7f-af0a-d3b70e484880":"codex","session-28e4338e-672f-5753-b76b-babc6db6a24f":"codex","session-cfe7995f-0e96-52b5-9d6b-347dcb4d3bd8":"codex","session-a0f359b3-1342-5ce6-86d4-9433f7c8c300":"codex","session-d9925802-107c-58d1-adab-17d205338d40":"codex","session-7de6f72c-768f-5b09-9c0b-39ba23ea418e":"codex","session-e6004227-75f2-5dd0-b9f4-4008ce043d1c":"codex","session-7ad6ed57-0ec8-5c5c-9692-c7bc9741431e":"codex","session-bd71a1d8-616f-531b-adc3-87b8804aff07":"codex","session-d1eff947-8200-5255-9cee-cd96387e3edd":"codex","session-6f970aa2-761c-59a2-9be0-b7c40d7335e8":"codex","session-5a3705bf-9841-580e-a8c2-2991f5835c54":"codex","session-40131772-ea4e-5390-869b-7ed65e7e24ad":"codex","session-dc6c93e4-f7e5-541c-98a4-8ee638f60ac2":"codex","session-e6e674c5-cb7a-5f84-9655-c55a6221f993":"codex","session-55f70cc9-522a-5ad3-80dc-1c39b3bb704b":"codex","session-95632477-bbfa-5fe5-80c2-db5a43151a94":"codex","session-6efcb726-266f-50a9-ba49-ad89aca31002":"codex","session-689966fc-5c9f-5cdb-a1b3-d5d0986502e1":"codex","session-619c80f9-98a1-52c5-baef-98e812c255d1":"codex","session-3c220649-e304-5a49-8f48-650ee89fe4aa":"codex","session-63c6118a-ba24-585b-bf27-f8c73c10d91a":"codex","session-ac64c824-121f-501c-8f86-598111e26b1a":"codex","session-261b10b2-957f-5693-8498-4341c5c6d4af":"codex","session-06f1ea3f-52cb-573e-81a7-80f1b3fe9bbe":"codex","session-e10d70cd-98ab-5281-9bcd-3f8a90de39e9":"codex","session-f9408eeb-396a-5a7d-928e-72d8338b0730":"codex","session-258580ef-98aa-5814-8c88-4050d93c2d98":"codex","session-45865951-0e34-5e95-be17-e0b326bb44e1":"codex","session-d521ea44-092b-5d8c-9378-16c3d69d2dd1":"codex","session-9b70f9a0-de22-58b1-be66-ada42b3053c1":"codex","session-2d86ada0-5245-55e7-80a4-91648221a6d1":"codex","session-23c6a30e-faa5-584a-b7a8-005b81773e4b":"codex","session-d1063e2a-2481-560d-a110-c57b36e77c4b":"codex","session-689e4eb3-c89b-58f2-b3e4-f6fd05669edd":"codex","session-e3919d43-aae6-58e4-aee8-aa710ee41d92":"codex","session-538fa82b-cb7e-5f3e-91dc-fe999b0742bc":"codex","session-5bb2d7e4-8d1d-5557-ae6d-af44cb5eab13":"codex","session-8b168927-b8f6-57ce-99c8-e86f2d9b17ea":"codex","session-04cb74ae-e0f2-5073-b7b2-a52453b2a3e9":"codex","session-25d00d02-2df0-5342-994a-d94a6a1f2995":"codex","session-c33bc892-f0da-575b-ba5d-71827b854416":"codex","session-92b0d97d-70c7-53cf-8f0b-41720965f3ef":"codex","session-43e95c91-a573-5ef9-a4b9-092b6006828a":"codex","session-9284a749-e250-531f-a6b2-2e65a1cbd4f0":"codex","session-cdcdef4f-c252-5f5d-8d9c-bd162b31b642":"codex","session-0e4fb644-24df-5800-8ea9-60e747ba21d7":"codex","session-7a8672cf-afa5-55c0-bfdf-c86f647628b6":"codex","session-b60c1354-e35a-5ca6-9153-ac50e3a8dd06":"codex","session-c23d4446-9f6e-587a-9656-8350a7bf8b0f":"codex","session-76802f57-4849-5f00-a3b4-37e1646ab3aa":"codex","session-d890ccb7-5e0f-5a9f-99c4-20e08ba40dcf":"codex","session-e2c47ede-8dba-5ea6-b181-3ed871b675c5":"codex","session-c44b2331-a0f6-55cd-8794-f19548023b71":"codex","session-3f71f45e-e3ea-59fa-bb7b-6cfeb7ac53b8":"codex","session-654f9fd6-a9a1-511a-ba95-06377439a6b1":"codex","session-303479c2-61c0-5907-ae6e-f01366de0a1b":"codex","session-a9d6ee62-e707-5cca-b1e6-edbd8e932b70":"codex","session-3b640238-313b-5cc8-869d-29d702fea185":"codex","session-2f53c54d-4258-5933-b23a-752c1b7538f9":"codex","session-aafb2eb2-545e-5d6e-8f33-385213e4b0ee":"codex","session-ede6186c-001b-5321-a781-ee2b17d0d787":"codex","session-581d493d-31e0-5d57-bdc4-457bd2bf1520":"codex","session-3e7f0475-368f-5495-a857-d31bffd8da4b":"codex","session-0c533ff8-b96a-51e2-a9ba-81e6ec215dfd":"codex","session-44ffcfbb-725f-5a6d-a67c-d51b97ca5669":"codex","session-38c8df02-0337-5e9e-81c1-d7e49e7c7bb6":"codex","session-1b834464-361d-5170-b5a4-c8f2119a02f1":"codex","session-c5677df2-63e6-5d23-a64f-fc50524edefd":"codex","session-c3902085-4bfc-524d-a3ea-77e3f4ac83eb":"codex","session-f5c17ef9-4998-5cf0-93b3-73a30db9da44":"codex","session-70f8f9f4-c700-5c0f-86db-79da8897356b":"codex","session-b7fe1775-a972-5be9-84cf-d4c86313fc4b":"codex","session-6c99a23e-b29c-5fb3-8efd-b13dd2756d2b":"codex","session-210c25f2-467c-540c-9316-025bd2c8fead":"codex","session-040200bf-676d-5cb1-b920-623107d53671":"codex","session-3c52000d-b631-548e-9230-738b47dee01f":"codex","session-9418f79b-fd10-5901-963a-8ceceb9fda37":"codex","session-4fac72bd-5881-5901-863d-80409805e8a8":"codex","session-8cef9505-0303-5963-9110-a22af201c632":"codex","session-cfb94ff2-51ad-57e2-9e7a-cf9b3d23aa62":"codex","session-f97a1c1f-c8dc-52f2-99e6-70b96537b2cc":"codex","session-dff30c1e-f209-53ee-9241-1d096e9d54af":"codex","session-84cdaffa-7965-5387-88ae-f617474726d5":"codex","session-834179c4-67e5-5876-9d5a-f2581d88f419":"codex","session-e020069f-7653-5c62-94d9-d53b909a7f41":"codex","session-9ca8ee1f-739a-52c1-9484-5a9f80497eda":"codex","session-f9f40050-97ef-50a3-8cbd-63e77ab57057":"codex","session-d372a4e5-b2aa-5cf6-965f-235b6019bcd8":"codex","session-09a14deb-a1a2-5f44-ab91-b607d0968c64":"codex","session-6fcf7c91-a346-5011-8aae-84174a4e8492":"codex","session-4de1b36d-b4cf-5cd6-951c-2e2ecb1fe2e9":"codex","session-8b319b38-c9e5-583e-978f-efa6e4e0a553":"codex","session-5faf0c75-5d56-5e3b-b424-6a396eddb6d2":"codex","session-0164c640-b042-5c9f-a5a3-9fdc4155c3f9":"codex","session-ef2d3926-a0dd-5575-84fa-9f327f03f074":"codex","session-a4600908-aa28-5e41-9008-b35310406489":"codex","session-21b7c208-1dd1-57fb-b9de-fea45a1a1f10":"codex","session-7ea1cbc5-a439-5de3-974f-5557c8715b0b":"codex","session-9ec8b666-64df-5ba5-abee-52460b81b9a5":"codex","session-87441c1e-880f-58c7-b3bf-ee5695083764":"codex","session-c7e90627-bbcd-5f2e-b815-dee6790da215":"codex","session-2445187d-1392-5da0-a902-85d605d919ed":"codex","session-71fc96c2-5274-54c2-97d3-2af3bdbee3f2":"codex","session-54fbfe7d-0820-58f3-ad6b-3c034f5c6880":"codex","session-85247c76-51b9-5ab7-acda-486aead62c01":"codex","session-2f95b146-c260-5056-9719-1d5be465b13d":"codex","session-6eebbd1c-b2b6-5c90-8023-27bf6548158a":"codex","session-14080f12-d9de-57f3-9874-bbbf29fcf917":"codex","session-34e29f68-4013-5eb6-b30f-030fc9e3d24a":"codex","session-abd71d4d-f49f-54f1-bf06-782286e0041e":"codex","session-9b7052e5-2f58-5243-97d8-334925880c62":"codex","session-8be75021-f175-510e-8be4-f58e31c2c9db":"codex","session-377c3464-1b6f-5ebe-a1f8-c6898ad6814b":"codex","session-42a2955d-64ae-5206-8822-10c848dcbf81":"codex","session-338f55d7-d08b-57a8-87c1-d37e8c44fa51":"codex","session-8954bda0-b023-5faf-8ea1-8df86c5a4ab2":"codex","session-e8ef1fe1-13a3-594c-9d01-da6f6acdf1de":"codex","session-33ca6ade-9d36-54dc-9048-bcc8c10659af":"codex","session-747d453e-5e81-518a-9aff-08d1ee67a1ac":"codex","session-a73be404-b9dc-512b-b4a1-324b4e296495":"codex","session-d142c539-ae68-541f-8a81-0f067525e7d8":"codex","session-713a5f08-9251-5532-b6f5-3cb206e18165":"codex","session-bebded41-94b1-5d57-b2a7-4d3dc52ddb55":"codex","session-e660ade5-3ab7-5004-8847-14302ef8f6c4":"codex","session-ffd99e1a-8a6d-5cdf-8d44-12a2f149313f":"codex","session-92aec65e-f815-59c6-a44e-5ec2b8baca73":"codex","session-a1bda920-abe7-5905-ac12-7dcedfb7374e":"codex","session-bbf16433-d6f0-5ea7-935f-6b2e01bc13c2":"codex","session-2778caf1-7504-550c-94d5-a59989d13a2c":"codex","session-4d17ed79-ef27-5574-87de-3bb315dfa129":"codex","session-90e5df60-e691-51a5-a01c-cd6f7ba74c5d":"codex","session-dab3d428-af38-5bf6-9ee2-b05f7f1210ea":"codex","session-9a6a70d4-6538-5918-ac15-a8d3c7e978d5":"codex","session-864e2997-3d4b-52a9-8499-fdb019efd7fe":"codex","session-55630503-aef9-5788-905a-2c256fc372ce":"codex","session-406156f9-d33d-53b5-a842-948536d9adac":"codex","session-3f7065c3-020d-5d41-a854-21a5ba40ed05":"codex","session-c6968454-e779-5929-b212-34a91a519d4a":"codex","session-e754922e-adbb-55ca-8c2f-f91edde69816":"codex","session-d3ce00b0-fed8-5d49-968f-6ab81a90817c":"codex","session-cdc51e54-a145-5b13-9b49-f37be7766567":"codex","session-6b1a4819-54f3-5ac3-9106-91228ae59910":"codex","session-0c552ae8-17b0-52b8-bf4f-9913db363df1":"codex","session-2f19e70c-8c70-5fd9-b1eb-22277ba24835":"codex","session-90f2f2eb-86c6-5990-bfe1-db88486172df":"codex","session-4cdfd6b0-dc79-5a7f-825d-562961f128e8":"codex","session-c83a1e19-1388-5e64-a84a-d68d1f11c854":"codex","session-792b4219-006e-5d0d-bda4-ca36b42bd9b3":"codex","session-bc1961ac-836f-52f1-90fd-5f2f9bc72d13":"codex","session-ce07b834-2034-5e5c-94b0-54de6855a4d6":"codex","session-e16919d6-657d-5ec4-8060-5c40d6c415cd":"codex","session-48bd6533-0b6a-5d32-aab8-fba423d9c0d1":"codex","session-a8c7aca4-e0b2-50e4-a448-aa749ca51cdd":"codex","session-db512b21-ad87-590b-b00d-fe36c0aa24d6":"codex","session-40ca33cf-ac19-5681-8898-ff8f5e2dab93":"codex","session-42070646-7ce7-51b9-940b-0051b0d5d7fd":"codex","session-815952bd-d022-5119-a630-2b9eacec1178":"codex","session-e1a6fffc-95e2-54a2-86ec-4e87172dca48":"codex","session-190c039f-7411-5ffb-8dd4-9061a324ca5f":"codex","session-36f42e37-3675-5c08-87ec-10bfe63add6a":"codex","session-c683cfa5-594a-5fd6-9db8-0da30e72701e":"codex","session-75fdd430-973d-57d4-9261-d224f8b7b513":"codex","session-7af27430-e253-5e8a-ac1b-c9638f70721d":"codex","session-17a139a5-1838-5f15-9205-f66ebdd56411":"codex","session-bb558853-dada-57df-87af-2cd835b4efa6":"codex","session-5332dec4-18fc-5157-a5cd-67b83fa991b6":"codex","session-6fadc2b1-12fd-55a9-8d3e-1216fc3c2c9c":"codex","session-ac65412b-ba1c-50aa-9c3d-85c8b695390f":"codex","session-471524f5-e98b-5bda-ae7a-bf49ca37c794":"codex","session-b3b9a59f-2051-576d-98f4-c511ff6d5795":"codex","session-1680facd-8621-5dc4-9509-9dea91b72786":"codex","session-8bdee54d-a44d-5f45-9fbf-8e12f02e0173":"codex","session-76d5971b-0fcc-5b20-85d2-83df00f5c4f4":"codex","session-ebe2eaf9-3f9c-559a-b29f-873c91e36d29":"codex","session-dc77a6b6-6d0d-5d96-a255-914bc7cde2f8":"codex","session-1dcd596d-6179-5811-9993-4b654b1225c2":"codex","session-da6ff7cc-3d6a-59cb-ac19-8ea47262c3a5":"codex","session-4c6fb6af-2458-5c0e-9209-85ab5043786c":"codex","session-f4440561-2c31-5723-9021-b2131a2ec1e3":"codex","session-cd630d64-9e9f-5976-b239-200f5a05f5b1":"codex","session-477b68d2-f26b-5404-8d7a-57069326cb22":"codex","session-3d3716e4-f78e-5172-863c-452f98bb0992":"codex","session-a837a70a-61cd-56ce-9eea-09319d31bd77":"codex","session-304b1096-3f84-5aed-8024-3218ac709aac":"codex","session-d7d2f563-a655-5e8c-8cb8-e48590c34594":"codex","session-1d3ad6f5-7b15-5c0f-836f-9c12daa4155a":"codex","session-0622c5ad-6baf-5a96-ba16-5a8c227ce3be":"codex","session-aa2e90e0-6d23-592a-b993-eb4a84f07352":"codex","session-3b607e30-539f-5bb0-bb0d-f729ef61e9e4":"codex","session-3a009058-f042-5b21-a58d-3fc7423d0b85":"codex","session-076e0ba2-83a4-5f87-8221-a06e2e47d0ba":"codex","session-e736d430-2e9c-50f8-a65f-8ed7de0ea67e":"codex","session-0cd8bc10-1f3f-5091-ab41-a40abd389609":"codex","session-afdd6c80-cc1b-542f-8fcb-a24efa0bdf2a":"codex","session-e07a2619-e4eb-576a-9042-a142aef05a94":"codex","session-990ed1d6-a097-5e53-bb7c-64ff5e1055d2":"codex","session-ece29a9e-f6e2-58ee-b63c-41b34ddb4263":"codex","session-d096a74f-4171-55c6-9287-6059ac17d2cf":"codex","session-bdacfd80-7abf-56e7-baab-3bee583b20f6":"codex","session-0f50db0c-3d9e-5741-b670-c4a58c2ef031":"codex","session-6de9bd2d-1749-58dc-acc2-0226b83300c3":"codex","session-a4358c3a-9881-50ba-9a9f-333850ce95ee":"codex","session-73f9db34-34b3-5a1b-adde-109bed74bcad":"codex","session-9d91377a-215f-5ff0-b91d-f719db5f0d41":"codex","session-1e7b7fc8-accb-5261-a803-a64da03a17a7":"codex","session-9f1087bf-7c3d-5d90-ac60-f30b21701f1b":"codex","session-c0d9e5ea-c2a4-5415-8dba-53a5d70ce420":"codex","session-e7d9f6d4-a638-5d5f-bc6b-4d9f69585cff":"codex","session-2035ed91-76f1-58f0-8810-3cdf36beb3fa":"codex","session-46885ab4-4ff9-5662-be94-b367805bf4dc":"codex","session-50332513-132d-5e10-b0b8-1d617b862f92":"codex","session-1bbf6332-db67-50e4-8f9d-b8547750eb9e":"codex","session-9f0182c6-1974-5439-9b25-f7d7235c0602":"codex","session-fb8fa1a9-584f-5106-ba64-d569ac05ffb5":"codex","session-9a67f832-4fba-5ccb-a78a-e19e3e8582ef":"codex","session-1d6518bc-5cbf-5be9-8634-9bcb8878e0f9":"codex","session-5aa41165-b546-551f-8af2-9da2fb64aa0d":"codex","session-58daa6c7-e814-5963-8b31-11247c5811dd":"codex","session-8d84f6e2-24de-5ac2-b790-22b705edefcc":"codex","session-70efc06a-8dd6-5fcd-9319-19ab71d11989":"codex","session-13738788-68bb-5b9e-b806-4cc249fb5cd6":"codex","session-5ab8e364-b940-5864-bc1a-c24559560c82":"codex","session-5c21f426-6bd2-5180-8aad-bb6cb070c43e":"codex","session-cb067944-a2f9-58b8-964a-be40e8a5456d":"codex","session-297dbdc8-eb72-5ecb-b281-7e9b63676a00":"codex","session-7a2faa54-335e-535a-918a-beb2b545b8f7":"codex","session-fb1c5e2e-a9aa-5788-9c76-a89e0bcc899e":"codex","session-fa123cd3-6ebd-5cbe-a25a-40b1994f71dc":"codex","session-e7159a3d-f1f4-5475-a0d3-2136f1b3fed5":"codex","session-9631adbd-a427-5651-b110-6da0483d3876":"codex","session-7a8957c5-72c1-5519-8bc0-c15cbf8bde86":"codex","session-58994cb4-48f3-544b-ac7d-1baaaddcb971":"codex","session-598ce7fa-0309-595a-bb50-b6fe842ad989":"codex","session-3fe36d43-a16c-5ae7-84b7-7376c8ffb7fe":"codex","session-7ac43558-74b9-5df8-b845-7a29fe4f1e3e":"codex","session-23d72b4d-8695-5837-895e-8ff2ebe5ef5e":"codex","session-70f01726-2ae9-5ae4-b54b-3764042c0013":"codex","session-94e04a6e-ed5f-51dc-9225-e42837f03a16":"codex","session-4f845445-9197-5b46-ad44-24088788814f":"codex","session-a2732984-6a30-5d67-a4ef-d60bb3a05140":"codex","session-3e1c9a74-ed95-5d82-b0f9-4b75bd5e090c":"codex","session-b219bfc6-c93b-5000-87a7-2fe06c23bf84":"codex","session-126f36c1-9536-5203-9081-764999b6f375":"codex","session-8d7b34d0-9f86-53b5-a73a-6bc08e060a8b":"codex","session-78a89623-9ff9-527d-9664-b9259032945b":"codex","session-0834f675-abc2-5c97-ad62-9e12775c034e":"codex","session-894b073c-0ba5-5688-b675-99fc109752cd":"codex","session-b28ab28b-87bb-58da-aee4-2ab54001f2e4":"codex","session-5fb2ac8d-9167-5145-88c9-bf8b07e53677":"codex","session-1b494a59-092a-574e-8287-a76879731e3a":"codex","session-9db4975d-d4c8-5f69-82b9-220e32136db0":"codex","session-431f269d-f46e-5f87-8ab9-e0b10be1c551":"codex","session-5debc4a4-c281-5222-a508-713deca4fa0b":"codex","session-ffcef616-b95d-5222-baac-5fd3a2292af7":"codex","session-91dae995-df5b-5db8-b2c0-4fc3108e1d39":"codex","session-4d368f80-ebff-5b5e-9e48-49bb515442fd":"codex","session-a930df9e-0e67-5558-9d42-1cd2057c0040":"codex","session-34b0c20b-5505-5cd0-b443-a5df561669fe":"codex","session-553f0885-2775-5743-b675-7016df37aecb":"codex","session-c95ae0cc-3637-5afd-bb09-f8be36b77ef0":"codex","session-c348dbcf-f20d-5d86-b456-428a2a731b38":"codex","session-29ba7c70-fb54-53d6-ba5f-8b52d31e1170":"codex","session-63fef939-21a9-5d84-8967-e04c89787ef8":"codex","session-def5151f-abb3-53de-9242-a46b3e51d3dc":"codex","session-6ff4d96c-53cf-5ed0-a8c8-be6ac3475b34":"codex","session-1380f650-ec6b-5c11-a3dd-202ec2bb0ddf":"codex","session-25caed29-65d1-57cc-9eaf-3aa59939c622":"codex","session-67a04e2d-36de-5c94-91ed-020bdb0d1b13":"codex","session-b54ef3e4-6736-5533-a89b-cc3352f2c385":"codex","session-9ba38203-c769-5d4c-81cd-a9bc62215330":"codex","session-f461ab83-48cd-5a5a-b4b9-5fc166821735":"codex","session-900bb332-3902-5108-aa90-d768efbfdb43":"codex","session-8b77e1f2-68c5-53e0-9fc6-7fc75a2b8ac7":"codex","session-c6bd7f3c-4fde-5a01-9bdd-68489d17f23d":"codex","session-ecae586e-5773-5fc5-87b2-a3d9b2a22f32":"codex","session-655a5cf4-942f-5177-afb1-d69187afd567":"codex","session-cab63224-613d-5061-bafb-de8ae3ac1ad0":"codex","session-ed411438-4440-536e-a1ff-0eb3e9d6f3b8":"codex","session-3866cb5b-61d2-5827-9c49-f4a74e60890c":"codex","session-5c50f2b6-d6ae-5e44-b564-eb404935e8e5":"codex","session-0e7678ae-2bdd-5c6c-b07c-3ccfd785389d":"codex","session-4e062371-f2b6-5522-8147-d0c5554531d3":"codex","session-9b9da488-c579-5eb5-aed9-83168b31fd35":"codex","session-326e21a3-7aae-506e-8887-7fce0695286c":"codex","session-a7d92f0b-7d8d-5ed0-ab73-2cbe4162b9f4":"codex","session-7d77dcfb-5f30-5faf-b73e-cc080ccda30c":"codex","session-8f37d4a4-5ca9-508e-a261-31b3980581c7":"codex","session-e5515297-3bde-5d2c-8efc-ac7d1efe647d":"codex","session-77ccb23d-7afe-58ca-852d-63657326c3b0":"codex","session-6ca410d7-627f-51ce-b89f-dac4ad154b9b":"codex","session-32182f43-91c5-58c5-a663-6e04ca7beef5":"codex","session-b3f6aa70-763d-54df-8be7-ad6ad68ebfd6":"codex","session-06f8d9a1-e8a7-532a-8687-4d25c9c36812":"codex","session-3d8bf683-49a3-50f2-a3fb-039bcd603e0c":"codex","session-04f8f614-c5b6-5932-8864-b7e10121fe5a":"codex","session-f0b13d90-07df-5296-a913-48598602700e":"codex","session-81c536d3-bff7-5f27-a6a5-5d6dae733797":"codex","session-6157d102-8f7f-5510-8d05-ff973d26527e":"codex","session-5ae4dbdd-f63a-50ef-926f-6fb298bd2eec":"codex","session-460e83fb-e185-5f35-9bf4-cd003bdb23b6":"codex","session-8b335cf2-5c22-5a09-820d-c45665683f2b":"codex","session-af910919-867c-5899-a35e-ed07b8b797f6":"codex","session-f5a9e1b6-69a3-507e-b49e-973932ed3284":"codex","session-dcdc0cd4-9593-5636-b74a-0ecf62b228f2":"codex","session-9d191aea-53c6-5dc6-9081-5bd95eb31418":"codex","session-f4777c16-2379-5ea0-b0d2-748900777a6d":"codex","session-553127d5-3031-5e23-838d-afc7c14e0aee":"codex","session-e2b8e14e-c067-5a69-8113-aafff0190697":"codex","session-ae16bb16-fa9a-5f73-ab1c-196fee16774d":"codex","session-462d9f08-a6aa-501c-83e1-dfa1ab83045b":"codex","session-db00172c-8dcf-58ca-b5ea-ff20c8653195":"codex","session-d17b5542-a89c-5755-8e8f-7ee910fb08df":"codex","session-76d2c2c9-d87b-5792-b535-65c3b75f5050":"codex","session-7a935145-7610-502f-b04d-f0eaf8823815":"codex","session-ea268d72-312f-5ff0-9828-c6064d144f4e":"codex","session-95444302-cd87-587e-a159-875867c878b0":"codex","session-aedaf8b2-ef08-5dc7-8335-88dd46fef786":"codex","session-cbc5a4a9-64ce-57bd-89eb-d95732013a0e":"codex","session-8732f4f1-72cd-5437-b441-45ea0bd2ddf7":"codex","session-dd66ae73-f7df-59ef-bcc8-7fad5fb6c2f7":"codex","session-77754ec3-8804-50ce-b81a-5ede28da8dac":"codex","session-0ae5e381-5210-5746-b945-058709e5ee0f":"codex","session-753396ce-b93d-5d96-bb6e-59866fe7e9db":"codex","session-07649bf3-3c0c-5202-ac81-61b8bc94365d":"codex","session-a9d07c3f-cb86-56db-96bf-5dbcfd97ba1e":"codex","session-9cdd247e-f9af-5017-89e3-f2ba529a6e04":"codex","session-0fa072a8-bce9-55ef-92d6-31325163ae8c":"codex","session-da1b4455-e35e-586a-9ee9-d4bedffeccff":"codex","session-b8c2d5f3-489f-50b3-a14e-b2f8389761cc":"codex","session-5b1ac646-8639-5cac-8afc-d39e8c9cf111":"codex","session-7de0933b-93c9-5a3a-ae4e-30223339a6fc":"codex","session-018c1435-539c-5e44-b399-2d3ea56523cf":"codex","session-942500f4-6717-55ff-ac15-e8da891ba855":"codex","session-45c40506-b68b-552d-844f-4bf519ad9ee9":"codex","session-0953a5a2-9469-5ee0-a9ed-9726ae4c869a":"codex","session-e62ca07d-bbce-5918-a169-10f240c3477d":"codex","session-ad96eea2-ba11-54c4-b8d2-5fc635048946":"codex","session-876d4ec2-7932-5da9-9663-3f663bb48a20":"codex","session-b0c220a3-f6b4-5b3d-9a38-0c676791f8da":"codex","session-7dda8aa9-c71c-5398-8912-4c5c5f8f062e":"codex","session-9138e8f2-02d3-5b22-8cdd-2f576774b24a":"codex","session-701be4c8-6d79-571b-a67b-4f4f9bd334fe":"codex","session-970a37a4-0e4b-5a1f-a4c3-3ec44b2ceb12":"codex","session-0d12f082-585e-55a9-9d7b-ea57445a422e":"codex","session-f2d9816f-6bfd-53da-a2e3-16c245a34afc":"codex","session-6916dfc0-93cc-5241-8002-b38c21be97c7":"codex","session-8972925f-e62a-52a0-83c4-6c87c7297dc4":"codex","session-d0aeddbc-fa03-5f51-a496-22bb3e1440db":"codex","session-5fcda661-00c3-5d33-96ba-4d93dc0aef22":"codex","session-10d3c002-f689-5f36-b825-b4e7fcfd4a2a":"codex","session-71146410-0f02-5eaf-9a4a-8d7b5474d445":"codex","session-3352359e-dadd-5c85-8677-a0e68bcb887d":"codex","session-152e669a-4dad-5f1b-81a7-0a2dc92963b2":"codex","session-f50c5ae9-e0d6-5875-a16a-15a07e3e3638":"codex","session-73a7b5d7-5fe2-52f5-a9a0-5c449c17a73d":"codex","session-f979738a-ff4f-5d3a-8bb2-5dda0fe65305":"codex","session-9b48d4db-fc05-5643-b804-8f2895932af9":"codex","session-355dfb32-8846-5fad-8af9-f9052944a591":"codex","session-42895cb1-90c5-5826-a104-20550fdb8643":"codex","session-fe844e3e-772e-542d-a09c-b3e84a42e6b0":"codex","session-91ad065c-ef6a-55c4-84c2-f3e63e6c530c":"codex","session-ab5d4e9d-638e-54f1-9b80-4f35c887e775":"codex","session-b1834457-4c2b-5a21-8972-e145008933be":"codex","session-6d970eb8-62e5-5094-a8eb-e071ba6e2a3c":"codex","session-00912023-3bde-5e98-8734-994140701046":"codex","session-ef68e648-7502-53d6-b8bb-152adb70c7c6":"codex","session-844a5a96-48f8-5def-954e-e96202890076":"codex","session-76db18b2-58b7-5cc1-b1b3-b13a586663ef":"codex","session-4a1b1a61-69cf-5ebe-b416-764e7355713b":"codex","session-a41721ec-7364-5ada-9f10-ac72cc7dab2b":"codex","session-1fb4f3a6-88ab-5e32-afd7-2efb7c9b282c":"codex","session-96fece4e-6166-589b-b558-ec1ea11f8305":"codex","session-cc4fc112-94c0-5639-9cdf-93c334a24188":"codex","session-e953c001-f380-56b5-9e7d-46d88639b176":"codex","session-c059d321-9660-5d05-91b2-1b95bdd29141":"codex","session-0c157a04-2790-5ed0-a00c-ff512fe66585":"codex","session-56b3efe1-c7fa-5182-a339-66db4982086d":"codex","session-a8d53f20-b734-5621-8a03-6d22812fa132":"codex","session-aa4d2bf3-a597-5fcc-a684-50e1cf235e74":"codex","session-09697036-1830-595b-9560-2d3761f4c6e7":"codex","session-b0a3efe2-2633-5f2d-921c-34f2bbcc0227":"codex","session-dc738776-a52e-5364-93a1-af8fb96f1c17":"codex","session-9c6cfab4-65fe-59f3-a5ba-913ae99fefae":"codex","session-da98ede2-9e67-51c1-92e9-174c5ea3aed7":"codex","session-bb30b93e-107a-5227-8489-936ab62bb5d0":"codex","session-854f0bc0-0bf4-5c30-9314-526c50a00c45":"codex","session-2c6a8799-400b-5f84-bade-89bc4681ce4d":"codex","session-71de21ad-ab67-526b-9652-38ef76de37a0":"codex","session-99ba53f0-bd37-5edd-8e89-e1dd7b5fa440":"codex","session-16269f1a-55ea-5274-991e-13b15488c8c7":"codex","session-68f56289-7903-53bd-b146-131210932198":"codex","session-83758288-6bb0-5fc0-9363-5c152dd55f1d":"codex","session-f0bbca3c-6815-5342-911a-f506baccf962":"codex","session-c430ab85-bb93-50c7-a37b-b2351db184f1":"codex","session-c7ce6b8c-e311-59fe-b7ae-d18b6adbdede":"codex","session-8a5e7af7-4b11-5eeb-9544-fe3f1d7f2021":"codex","session-9519b503-f46c-5578-8690-bf9458b6a9df":"codex","session-c5faf0db-bf6b-506c-bf63-a47c411465b2":"codex","session-21f27b57-e419-5a2e-b8bc-88c14ef9b375":"codex","session-9e8dcd7b-ce2f-5fb5-bd5f-962d03089b49":"codex","session-54670984-fec7-5fa2-a192-4337f097bb6d":"codex","session-99e06965-45bc-5d7c-b4e5-ef3f17ef4496":"codex","session-6641e1aa-9f55-50d3-a5ac-ee7b25662695":"codex","session-fdc79905-8338-5ce1-8903-766952e77a96":"codex","session-72c1ba46-5902-58b1-ba39-66fe4fd61af1":"codex","session-db7cf7f7-0c14-5480-ab93-8bc995a93eac":"codex","session-2d73bff3-f9b5-5911-90db-937ed7d33950":"codex","session-805a33ae-b192-50d5-8325-3f42b98faf4c":"codex","session-7a787eb8-eb0f-59b8-945b-510c8a4fa4e3":"codex","session-5e8a5b5c-ca41-567a-af9b-3404d98e2ce6":"codex","session-3638c217-ed8c-57c1-8856-a0c8ef2c2ae8":"codex","session-4d3d855b-8cd4-54be-953b-afb97c90c895":"codex","session-3c0c1b5b-976d-5671-8116-7887c51f4507":"codex","session-2b12621c-a32b-5618-97bd-118d21266535":"codex","session-ce5eb0e2-834e-5feb-acc8-e774d722d0ae":"codex","session-118f0f9d-5ea9-56a6-9db6-2cb03697db6a":"codex","session-f1ceab41-dde5-5df3-bb47-b6f292d3dcb7":"codex","session-7ce52de3-4dff-585c-894a-2957a6207cde":"codex","session-0a4b0be0-f80d-5cef-b3db-6afb0b13f486":"codex","session-bd2f7636-9eaa-5048-8371-fd3217467f3a":"codex","session-86d8d398-435f-502a-8e0c-25376fbafeb5":"codex","session-b10a3896-5a68-5cb3-8375-b9a8e72b6610":"codex","session-87e81a96-1a04-5f7f-8806-14a278933219":"codex","session-3f341f41-1dd5-5fc9-bdd9-166f5771e0b4":"codex","session-3b8c8a30-bdf1-530d-afe9-c63fa07f3bf4":"codex","session-dc8235ef-f704-5f88-9569-630ef9d8d370":"codex","session-09fbe5fd-8922-59c6-b5b5-308afbc4f510":"codex","session-bf9d547c-1b9f-5893-ac0b-215a2106aa32":"codex","session-54660245-9b79-5158-a020-6312a44829ca":"codex","session-4781b3f2-66b6-5848-b226-80d22d30f7ad":"codex","session-2855ce30-292d-5b3c-a536-4fef85a6b62f":"codex","session-ce29d26c-3c6c-5526-bd01-0d1848c87145":"codex","session-561c45fa-021c-5358-bcf8-30d96dd42d36":"codex","session-6931565b-c2fd-551a-bfac-44384e53bb63":"codex","session-09779596-20d2-52af-8268-094f714cbdad":"codex","session-d23ff9d4-c0da-5ef0-8606-6a0cc8115034":"codex","session-ed747283-515d-5391-8d21-7e7bc5a97f0e":"codex","session-91ad55ab-8742-5b79-9137-f12af2e99502":"codex","session-a0d60417-4f4d-5ff4-874e-ce2ae82cc891":"codex","session-fc7fa5f3-0292-5adc-95e2-b4c2c7466fb9":"codex","session-e5a21f31-bc49-56f6-b82b-b9313875ec3f":"codex","session-897d4e79-1b3a-5964-8b1e-c11d1e4ec8ff":"codex","session-41e61f55-9563-5531-9404-6c3e963b2691":"codex","session-ce0c1912-068f-5d80-a622-95b71fe72472":"codex","session-40b30c78-577e-52d2-9293-4c87a7a7e638":"codex","session-e25dd554-e3e8-5220-afc8-cff7de971612":"codex","session-2f129f99-a110-57e1-9229-e81ebb721dae":"codex","session-aa725339-e6c1-5001-883f-bd280ea48ef6":"codex","session-498751ec-3290-5135-aeb4-335d24c155aa":"codex","session-54453710-6e27-5f1a-b63f-d23cab918521":"codex","session-8e34e031-b7bb-5b18-a8cd-5b8be1201798":"codex","session-ae7e7722-fd1a-5173-9091-6d8df29bf248":"codex","session-15e59ee0-de54-516a-987a-6e7c5448a2cd":"codex","session-51b6069f-cfc7-5ca4-9acf-fa5722ab220f":"codex","session-91834a1f-fc63-5e11-949d-aaf766ddfc3b":"codex","session-9fa45d1b-6870-5170-b79b-31434de2d55d":"codex","session-a9d14c53-9282-5dae-bd06-e789fb93684e":"codex","session-f7f9ae2b-5caa-508f-b1bc-613effec10b1":"codex","session-d4e3b2fd-765f-5a5f-b320-5e706cec4079":"codex","session-6beeb879-5a52-5650-98aa-4c7f15532a59":"codex","session-3cc5973c-8cc5-5335-8b17-54857fa3f14c":"codex","session-b7597218-90fa-5e91-a050-0c1169b52a1e":"codex","session-c0cfd946-8ea5-546f-a2e3-7981e64c89cf":"codex","session-1a5dca45-f086-57f2-b24b-dfb40d4308fe":"codex","session-f311a9fc-8f62-5c37-bfd3-0919220f8d5e":"codex","session-21f6d12c-5611-5780-9e90-4a4ae4e08dbb":"codex","session-2473994b-4d03-5d4d-8d80-89bb95605910":"codex","session-a60b97fa-00b8-5ea3-8935-d995594366e9":"codex","session-8b05638a-794b-5fc4-a230-668411e9b606":"codex","session-e5ed9763-c4ef-541e-9261-5812caa34e1f":"codex","session-9d78a47d-1368-5aa7-90d8-d671ece4d6ba":"codex","session-76475cca-865f-5308-b733-b0ef93e9b08f":"codex","session-58db575b-14e6-5366-87ca-3892f2d6f015":"codex","session-c37487a5-7a7d-5dae-8ae7-6931890a5633":"codex","session-36398336-e546-522b-81bf-27d7814f8e87":"codex","session-4f9c25e7-1cb7-5574-aa6a-056bb7605011":"codex","session-36474975-dce0-5461-b448-fcd82ef58807":"codex","session-c556961c-7b1f-53e7-af9c-7ccaa3836210":"codex","session-5e9f269e-2162-518d-8029-12ab65a3678b":"codex","session-60b88d50-2921-5a7a-89ea-f15eaf9bb038":"codex","session-793038bc-c85e-5173-a5ed-c58b0fba151d":"codex","session-536b5cc5-beff-5585-9e0c-98e818677219":"codex","session-2444de7b-ebbe-5314-b29d-2991350a1a40":"codex","session-4f0bc3cb-bea3-5199-9ac3-a447559f5eef":"codex","session-9d7753b5-9402-5e39-ba23-1d0da27473b1":"codex","session-da003052-b18e-5619-a121-9e5e7c79843a":"codex","session-63860adc-c3b4-5d33-ad3f-07acd8cac6e5":"codex","session-19e5450d-b629-5c72-83de-933815e45369":"codex","session-6d133432-9365-596d-908f-48b140ee77c2":"codex","session-3cab7d81-1f54-5874-a76f-d087b07d15ab":"codex","session-b3cab23d-45da-5e9e-b151-c58fc9ee2565":"codex","session-00c7dea1-fb43-58bc-b0eb-5e2ac1969a31":"codex","session-98dfab05-6190-5643-b465-b2f8e5c64188":"codex","session-9ba5a0ad-a9b9-5c9a-bd67-2a690f481dd7":"codex","session-0bba4a84-a3c6-56cd-96a5-9384156834d9":"codex","session-ac63b7ba-af35-528e-9532-64037f05cca8":"codex","session-9e369ccc-af74-5a56-9039-8ecb11b4bc1d":"codex","session-2917aa43-cd8e-5ad4-afe9-0dacdc0537e9":"codex","session-a0224e6c-1a97-533a-8d71-1f636a2c72e3":"codex","session-81e75357-1eaa-5976-854d-cc19ed489b5d":"codex","session-9f512c98-66e8-5b2f-99c9-5ba8e284738f":"codex","session-2d5a854c-b9a5-5b68-96c9-8a4825188c12":"codex","session-2ba0780d-0e7b-5bed-83b7-12629e669102":"codex","session-b4048190-9ae5-5c2e-994d-da41ff9755da":"codex","session-27b4822a-46a6-5a05-8110-c053be8e565c":"codex","session-ce327b3c-3f18-5815-9690-03da6f41de5e":"codex","session-9eaf7bfe-8936-573a-a52f-96933a0f0517":"codex","session-f340e9f4-0a38-557e-9a84-95908f1a28a4":"codex","session-3eb9e1e2-0bc2-5d7a-8551-02cf5942523f":"codex","session-ca5ff64c-5579-5b8a-8e68-7a25c925dda4":"codex","session-daee373e-f016-5834-a89d-45aad980dfbc":"codex","session-71ce0e21-7df2-578a-a019-2e1b0cc66de0":"codex","session-0095f013-8af7-550b-b91c-f13fe389a286":"codex","session-8eea8de4-fd07-55cc-800b-394db9ba6675":"codex","session-f43ae9e5-5f58-5872-9bdb-c08dfc397f38":"codex","session-5c9cc0c9-050a-56dc-9122-93a02c2e0d71":"codex","session-f942c0dd-9ab2-5f01-9550-4a5e72a160b3":"codex","session-59494ae8-bd79-5fb4-868a-cd1b07d30724":"codex","session-c4ce82e7-5936-5643-8f50-7aca9759500f":"codex","session-cc5e2329-65f9-5fc5-93be-735fa87bf192":"codex","session-59db88da-6924-566c-9f15-25f5e01cbcd4":"codex","session-915a8598-7102-5cc4-9780-1f0ebec80b69":"codex","session-924b9bbc-3c80-53e1-baef-2fc27929ec9b":"codex","session-654f7c6d-f5ce-57bf-8dc2-1f8f71325156":"codex","session-370e1cae-ba7e-5348-8a7b-63eedaa6cf61":"codex","session-17513417-d4ab-5b0c-b558-dcf5ce138e40":"codex","session-3c7e2bea-fb1b-55e8-ba7c-c4670ee7f5c0":"codex","session-2eaf724a-9598-536c-943a-bd5c2b3f4b35":"codex","session-1d52e21d-fe1c-5895-a1c3-437de16fb865":"codex","session-ba2c9b0e-beab-5ca4-a8c5-40d7adb82612":"codex","session-9b7b25bc-6be3-5880-83ed-f8b7c3c469a0":"codex","session-3fe375c7-a64f-5772-b7f5-1cf56ec539fb":"codex","session-abe2e45b-05d7-5d22-bfe3-7fbdbb14785e":"codex","session-7198086e-ea24-5f6b-9629-dc64163f770e":"codex","session-943dedfd-c94e-567b-a53f-0d120ca4941f":"codex","session-edd29e94-1bc8-59bb-b9fd-8f2522227b1f":"codex","session-6f64864b-6325-57e5-9746-ebc3f421c5b9":"codex","session-daab610b-04e3-5cb8-908e-437886717ab7":"codex","session-91484e91-7910-56a5-960d-0708642b6d30":"codex","session-119181f9-f6ca-5b8e-814a-02d76e1584f7":"codex","session-2d33ef94-0921-536b-a74b-3f96160e80d7":"codex","session-f05130de-598f-5083-a22a-1a2eed661ed8":"codex","session-bd243f07-0493-5dc0-a2fe-8be0e74ae4e1":"codex","session-150c726c-3cf0-5313-bd8a-5c23bd442096":"codex","session-10d64b86-af09-5ad3-8a2e-6eea563f012d":"codex","session-82907e16-b2fa-54fc-8ed7-d45d410e1f5c":"codex","session-ac0c27ca-0dfe-5e47-940a-f117e9c7815f":"codex","session-9473bad7-a0cc-58bf-9b4c-ec8716982e98":"codex","session-36eac328-1e3d-5b9d-a142-ad4ce4e42c75":"codex","session-d9b048ea-bc99-5e03-a8e9-963fd77fceb4":"codex","session-90ecbdb2-d952-504e-ae75-385ed5264373":"codex","session-b17d4a19-7278-5828-ade7-9a5c01529b36":"codex","session-40777ce6-5f0e-5c66-ad4b-b92c3538279a":"codex","session-9b97cb39-7611-516a-bfa6-c26b4e410fa6":"codex","session-c25433d0-3713-5e34-8b41-47a06c931105":"codex","session-fbbc6313-0980-5ce2-b450-651ff58547d0":"codex","session-fb42ead8-3553-56a0-ac26-f4cc521a7a0b":"codex","session-92f31040-b22c-52ab-b52c-89cae2789e5a":"codex","session-12696262-22f2-5cb0-915f-a71b1195cee9":"codex","session-c9cead0a-6841-5a60-a410-c5720f7b24b8":"codex","session-c9e66ead-d44f-544f-9374-5ec053176a10":"codex","session-317e8fa8-1599-573c-957d-7a4288804945":"codex","session-778a0aa9-9db5-5d3f-9365-b79fa4a7b290":"codex","session-0bae4d30-c3ad-53d8-b126-84fe7dab3d69":"codex","session-bc6d8811-a638-526b-8e35-e08031d4a160":"codex","session-dc008638-dbaf-5c8b-ae11-b5fb35e35278":"codex","session-7a63df5c-8fa5-5298-9999-aa3406ce7e5d":"codex","session-6f7fc272-736e-5ca2-9606-c150c23b2e5a":"codex","session-0be96daf-22a0-57cb-a7d4-06a8115228af":"codex","session-9c4a1025-a8af-5257-a2ee-3c7636b5f144":"codex","session-b8c7ee5c-0ba7-55fd-b901-f9845704ec49":"codex","session-12724233-13c5-5807-a797-0207592309c5":"codex","session-788b1b4b-cdb6-519c-b14e-23751defed85":"codex","session-0e83a295-ed0b-5c46-be46-e85a79737a31":"codex","session-f3bd926f-496c-54a0-abb8-d2c95f6a0451":"codex","session-77d86f94-00a6-55ce-995a-5a5bf964861a":"codex","session-1c95f1de-507c-5383-8600-185c5ee2f6ed":"codex","session-1f2d3560-1183-5859-8e50-77043b204f25":"codex","session-07326b44-1f17-57c4-993d-7c5a3a95ba41":"codex","session-61e15c60-8dca-5a8b-a70b-7ab3dc29f2b2":"codex","session-018540fc-d07e-5cef-b0b6-882cce8e3080":"codex","session-cc0037c3-4844-5af1-bee3-5605622268b7":"codex","session-97800e05-df7f-5c3b-8422-50faed276eb2":"codex","session-d9aed9a1-21c4-5aec-a406-02eb59c13979":"codex","session-ed72d91c-6619-5afb-b07d-09d687c9305b":"codex","session-033ca84b-18e0-5bca-b18e-7a59dca75d9c":"codex","session-473c89d5-cadd-57a0-b635-3649b0004ac6":"codex","session-699d87f1-81bd-5826-a93b-cd7a284b864f":"codex","session-1a2275c8-e534-5b09-b40a-545961ce2299":"codex","session-dc8d2d33-c5e0-5027-84e8-1bf7099d337a":"codex","session-968682fe-df0a-5277-8b99-771b75e4d87d":"codex","session-e68a58a1-c6a5-53d8-adbd-9761f2906590":"codex","session-9f230240-a7d8-5d87-ac4f-df5cf24b5c8f":"codex","session-3ac0935e-92df-592f-882b-02d79d3a9428":"codex","session-7166c54e-3f17-5b4b-895b-e2e5d5068d02":"codex","session-de7a94da-6ded-502f-8042-0cf85fdf4119":"codex","session-e5bb8aa6-1b22-58b2-ae2e-85573926aa3b":"codex","session-230875e5-7b36-5964-9e41-2a073f01a6ca":"codex","session-1773dc6f-437b-596f-af53-783a2d0e3e9d":"codex","session-e752619c-c989-5bd3-aec8-15d8f259e8d9":"codex","session-1ce297a8-f073-5a0c-89fb-ee5345af5f26":"codex","session-a6999893-6a95-5429-bc4e-496c0ceae489":"codex","session-9ffa4b32-37e4-5d7c-ab8c-f217010c0e14":"codex","session-eea0c441-1f48-5bf4-9d75-6f0444d7f5ee":"codex","session-0afb68a0-6be1-5511-a3f6-581f9a26ef0e":"codex","session-267f9dea-ba5e-5037-b56b-06750f6a08e1":"codex","session-07c14cc3-621b-5e4a-9749-ac20b1e62575":"codex","session-36d01639-e2fe-5b16-be81-2cf9ed129fdd":"codex","session-4ec7aaa7-cb61-59bc-b973-fd966ea5d876":"codex","session-36ca184a-389b-5a98-8907-2f118cefb9db":"codex","session-068c14d8-9a15-539b-9838-a34b17f9826d":"codex","session-b4377156-d4bb-5e6c-bb65-53f7261765d5":"codex","session-3b989087-7536-593a-a73e-1dc8b58e8c72":"codex","session-bf7f0972-1e69-5e17-8ae2-7ea57420841d":"codex","session-31361c11-021c-5765-8739-bb29ba8daf94":"codex","session-2713ef9f-c5fe-5616-be1a-551036cf3301":"codex","session-ae353153-b80d-5e41-84c0-cf11e2293766":"codex","session-526dc262-41ab-5456-98c1-180a3383adeb":"codex","session-2aefe2de-ccbb-5ec6-a4cf-37348ad6a408":"codex","session-64056b0c-6036-536b-a922-f1d63c8d84df":"codex","session-35973dda-bffc-5282-9f62-2a86c64c412d":"codex","session-ddc36e6d-c79c-567f-b957-cdbf5406d1ac":"codex","session-04a9f24f-6cff-5c7c-8b2b-440a67e496aa":"codex","session-166e7627-2f71-51fc-96f2-e59b4913979d":"codex","session-807c1519-cdfb-5560-b70b-ce4eade99610":"codex","session-a4067663-6a0d-5afd-808f-70dc837ceb6d":"codex","session-240ac20a-6e38-542c-bd6e-ffad3468c72e":"codex","session-e1c7d9b0-db0d-5dcd-a23a-114ff026233f":"codex","session-a894b07c-9e9b-53be-9c61-60e43cfc6707":"codex","session-4255476e-430f-5e78-8aec-b6afd7bd6fae":"codex","session-356da18a-773a-58fc-8200-b8a51465f16e":"codex","session-f69bdc99-70b5-5f98-b65a-2aa7734974d0":"codex","session-cdc7a228-a08f-525d-9661-8749d9b92d82":"codex","session-fa360fd7-325c-5a70-a095-aaa47a8abf95":"codex","session-f0dc93e4-0d35-5158-aa35-81ab01c82029":"codex","session-f04fc3e9-6afd-526a-9808-ee5d58771fde":"codex","session-d9ad9906-b257-5614-8371-53a859eb5721":"codex","session-23c49461-26e0-5cec-9cfc-12d8043e5114":"codex","session-1e83d1d3-06e3-57b2-aab2-07f0cf12841a":"codex","session-1ec23e42-e936-5192-9fbb-c40133fb0377":"codex","session-e2a860fe-445f-555d-8fe3-feee5de22588":"codex","session-64e4364b-cd17-5084-b95d-d464b5e1124d":"codex","session-fe3061ea-9324-5b5d-be99-d96b6eb2883c":"codex","session-025aae15-bb1c-5070-aaf3-49b2774d6c37":"codex","session-9aec2377-541e-596e-831c-fbd323236e09":"codex","session-20d1ac4b-bba6-5d02-a552-cd521aa8c99c":"codex","session-65d81840-03bc-54fa-8b3b-6ae1d68cfc9e":"codex","session-8a9d3055-6690-5fa9-be35-06e450d50ad7":"codex","session-1e7ee7d4-dc3f-5e63-b478-3790060a826c":"codex","session-302406b3-4b5a-586a-a767-4498d09af3a1":"codex","session-0cf7c817-f08e-5ca3-9303-f2433ff586c1":"codex","session-e3d4567d-531f-5e9d-8a9a-c0efb38a65fd":"codex","session-de75beb6-9b1c-5ffc-ba32-0f5d2b23aee8":"codex","session-b67da2b5-f36d-5e63-89b1-d5740d4943f6":"codex","session-9fe1faa7-9bf0-5c34-b7a7-b8ac4fa980e6":"codex","session-e7d2a3a1-0eb3-50b4-b7b6-5859150154c0":"codex","session-c59dcf5e-f38c-547d-8050-ef04e488c74b":"codex","session-4c7745ca-1a66-5928-9909-eff8acf5be39":"codex","session-071944d8-ce51-5d64-8941-778ce7ac1a8e":"codex","session-c6188fa7-8a00-5cae-a79f-a59e79005fba":"codex","session-30e1df18-c345-57fb-9517-4a68dfaad918":"codex","session-934765f1-0b6a-5012-82e6-5c227da54a1b":"codex","session-3ce95651-16c5-596f-a09e-dc5b33315bf8":"codex","session-ce16b37e-0f14-5c5e-bddf-d90559d00e25":"codex","session-321d645b-fee2-5cd1-b642-4b385604c177":"codex","session-0e529ae6-5294-508a-a0b3-f7aa3037fce7":"codex","session-45a6eba0-63b9-5bbf-b1b4-fa5121deb78c":"codex","session-42e692f1-f187-5b6a-9f74-99ef382958be":"codex","session-e34729ae-2480-52f9-b7ea-26533ad0b5c0":"codex","session-dacf7cda-5b87-5f3b-a835-d911f054f1ed":"codex","session-aab0d066-ccb3-5e3c-8afd-58415a19ddaa":"codex","session-7fa4f902-4334-5d4c-a57b-45e3c5ca115e":"codex","session-68460dba-164a-5a73-bb14-0c9e64c4dfcf":"codex","session-9dd7701f-81d7-5f7d-a8b9-945c8833b9e6":"codex","session-6de50670-aa2d-530f-ab6e-577d8b85a866":"codex","session-ee547749-33ff-50d5-bf5a-330729ebc5f9":"codex","session-eefe1a0b-304f-5497-b11c-3a39e5d420ee":"codex","session-1312d409-c1db-5b25-8cac-5b9ea9f59324":"codex","session-4cde228c-1d64-5517-af29-cc74e20020fa":"codex","session-116cd6a3-b51d-57a7-ba32-bf67a99465a5":"codex","session-17b76783-697b-5bf6-b7d0-ae6c9e3b1151":"codex","session-ee6f4a7a-0eb8-5551-86f8-afec248b43b2":"codex","session-eef25589-44b5-56b7-81b0-7a4d4297c469":"codex","session-e6c3876e-2418-5b3f-aba6-6eb1a4bfe895":"codex","session-72f031e7-3809-5c08-9e1a-fb2bc3cbb28c":"codex","session-592ec7b9-be50-5116-8324-f5836f1eb79e":"codex","session-097d77fe-151c-56fd-8a00-9075ca132d6a":"codex","session-0ed5a8c5-5b5c-57de-be8c-df732c99b7d2":"codex","session-ff5e0c75-5ecb-54db-919d-6b779a91f502":"codex","session-2f7b1afd-335f-5e88-9721-d0ab9ebee16a":"codex","session-222ac7f0-00eb-50c4-8e8f-25eaf30909a1":"codex","session-3d80bd14-a043-5e63-9c7b-a5232deea625":"codex","session-ee7e50dc-7ae8-5ad0-a184-2f1dcce1cb65":"codex","session-9d9779fa-1a77-5c1d-92a7-ce3d02b9af44":"codex","session-7eb05da5-e352-52cf-a7ea-21512df9c330":"codex","session-548b6a4b-fb1f-5339-b566-8dd5ea45197c":"codex","session-46766d6d-5fca-550d-849d-fe1c00228722":"codex","session-42732f84-aec1-5671-bf83-ea64cb5180f6":"codex","session-9b25871a-b394-5432-a84e-3ffefa647ed4":"codex","session-b50147a7-aad9-5d7d-b1cb-0046a995ad75":"codex","session-86117b1f-b98c-5a8a-8533-7528ad6bf250":"codex","session-a72f514b-47ec-53d2-9e57-11d249af3706":"codex","session-424c7210-56d2-5e10-af83-909306678a94":"codex","session-3cc2e616-fb38-509d-b1df-ecf13d9401be":"codex","session-d3eec518-7c47-5cc9-8879-458df448cb1f":"codex","session-9965e260-ad2b-5b04-ab29-cfa85b50960e":"codex","session-c479649f-9ac4-5803-907e-473d538752a6":"codex","session-37739d01-9bdf-51ab-9322-4c964bf8a87d":"codex","session-1c155881-3b31-5cdb-870b-572f4a4eacf6":"codex","session-81b02520-9b1d-52e4-b231-6f61d6ec7e69":"codex","session-15cb635b-f276-588f-8774-a4f24f112d42":"codex","session-bbab01d3-fc41-5655-8378-7a6e70ad221e":"codex","session-b2a89dae-58cf-535d-8504-dac96ddc7137":"codex","session-1741db47-61dd-589b-ae00-e2592ff7aa2b":"codex","session-e7d95323-9655-599e-8198-a29be34012e5":"codex","session-79e42d96-0b54-5f6c-90b0-38511da227ea":"codex","session-3a8eb132-c52d-59d8-bf81-bcf97288b688":"codex","session-f96340e8-2413-578b-b7fd-06be75b7c6f6":"codex","session-cd8b889c-bbf3-5cd7-aa13-f7304e69ea90":"codex","session-89e25bc7-addd-553d-8d0d-6a080e4518d9":"codex","session-738effe4-0c6e-52d2-8160-b620192e6ab2":"codex","session-32c76a1b-df81-540d-a210-9551e2e70304":"codex","session-43a8bccc-4587-550e-899c-bdf9383b1384":"codex","session-6739acbf-4695-5269-99f5-e45b9c4820a3":"codex","session-72953537-0550-582f-9520-4d4a1a7b7811":"codex","session-0e94efd4-d579-5ddb-8257-e5cdcae3421d":"codex","session-422129cb-a5a7-52b2-8db5-050c8b8c2b85":"codex","session-f065ce6f-202c-5a6c-9efd-1368025172e7":"codex","session-018a433d-a9f3-5071-aab7-9f3887d4ce50":"codex","session-a585aeb2-fc2b-59f7-b7ec-4bc49cb8c057":"codex","session-d50d4ff7-fa32-5e23-aa0a-5040897292d2":"codex","session-cfaf8cda-5c22-55f9-86df-765fd8261984":"codex","session-6620b570-b4b2-5f7e-b126-e3ea081da050":"codex","session-759c0276-bb8f-521d-b9aa-9e5134dcf489":"codex","session-341506fd-f084-5511-9e31-de26cb016b6e":"codex","session-81ee5ed7-ee02-53d0-ae9e-c845c610568f":"codex","session-fc1aaedd-7162-52ff-9ddc-25e5b21f0a15":"codex","session-adc98018-ae3d-52f3-a645-79f80f691843":"codex","session-0cb38f49-07cb-57ac-a1d2-56fee519fd02":"codex","session-53b1639b-4776-520b-b190-b7c92e1bb95b":"codex","session-b3a9ad12-f76f-52ac-9878-0ce3323a05ca":"codex","session-107070af-229a-51ef-b2e9-e83a4db0b107":"codex","session-ac6b6cb7-9edc-5813-b335-292cf79c07e9":"codex","session-562da850-8f91-5305-b4e0-88bb8819f376":"codex","session-f0aace54-60e2-57ff-9136-baa04696caae":"codex","session-64f33337-1030-5682-96f5-30ce2fda9cbe":"codex","session-6cbe8c0f-6b29-54ff-a27b-a27775ab4c93":"codex","session-72e3f3aa-07be-5c1d-9534-a4899cf4a1dd":"codex","session-c48127f9-2f80-51c1-a7da-760d3f32cd0d":"codex","session-53da571a-6947-5f13-a3a3-f1731713b344":"codex","session-05271728-fa8f-50a4-ac03-cbb570a1ed70":"codex","session-4a0d986d-cf18-5c0b-b762-1dd130d9e98a":"codex","session-0c141713-5828-52bb-898c-5164dfe29a9e":"codex","session-1dd67924-b628-54ae-a8b2-03351ac67e1f":"codex","session-5703554b-71bf-5022-92af-1b5055994d05":"codex","session-2a096fa2-2f84-5f2a-ad92-a8b01a9457df":"codex","session-8e63717e-57c3-53c9-b716-cd14b82b9395":"codex","session-327d31d2-0078-54cf-a6a2-42b14a05f82c":"codex","session-68fc4571-9e56-55cf-b099-9a571ce8330e":"codex","session-da341a4d-9a90-5a0e-9edf-e62fe5cec194":"codex","session-e48df9cb-50cb-5f6c-a072-fa39e52b7a55":"codex","session-488736b3-a59b-57b8-b90c-7fa794ac42ba":"codex","session-91d889e7-de94-58e8-ba3c-a38510d89263":"codex","session-30793e01-48fb-548b-ba42-c288f2fb9299":"codex","session-b70b8b90-df6f-52da-8025-e7b954e9d828":"codex","session-e646ba33-96a0-51a2-b271-1983e0fd9fb3":"codex","session-ca5c8a53-c4cf-5890-ad16-91111378c4b9":"codex","session-38bff6b4-8f81-5703-9878-f92538b42b38":"codex","session-e8a2bc71-0007-5a89-8267-d463137df5d2":"codex","session-2430a453-7293-5b14-b2c9-677d2facd415":"codex","session-f3263cc1-3097-5a7e-aaf8-cdb11e40f213":"codex","session-58aa8937-0f14-5764-9bfa-17bb37f47b35":"codex","session-936c8a26-c756-5f9d-a25c-7fe75c30793e":"codex","session-5d16ec86-70ff-554d-8593-c7a55968d614":"codex","session-1400fe2b-11af-579f-875e-f61eb592c8c5":"codex","session-802dd727-1600-55cc-90de-eb33c7b3285c":"codex","session-3cccfa66-1d5e-5876-9e0c-a368373dc56e":"codex","session-8de7349a-7161-5fce-8913-73c06b4444d6":"codex","session-99240e1a-c3c4-57d9-97cd-ac3122d1066b":"codex","session-29336744-efd6-5636-8350-a8056cf6c0b1":"codex","session-19304723-eb42-5eb0-b14d-edec07c476b0":"codex","session-a7bc35aa-4a26-5d51-a564-935d8ab5d3e2":"codex","session-4f7ca5d1-daff-599f-a0a2-5c322b2a2850":"codex","session-d74b2df5-0bd2-51e8-98b0-6a13e95e3ad4":"codex","session-7f731840-c436-5c10-81bf-3f4f0acdbd2d":"codex","session-cf0278ca-993a-5511-8c3f-5d7a5893f605":"codex","session-ca3a461d-5cdb-51c8-8a4e-8bedc252e0a1":"codex","session-77cc9a23-b3a3-5b6f-b432-ae213217ce1b":"codex","session-f8a372af-718a-591c-8556-1c28485cc24e":"codex","session-85dd1491-2f66-50cf-804c-8ecf47e844f3":"codex","session-655c4843-ec2d-5f2d-8872-e7854e04c251":"codex","session-541dfa64-22cb-5403-960d-769601cd209a":"codex","session-167e9a28-8f0a-56aa-b7ec-61197f75ab6e":"codex","session-513b419e-234b-5065-bd20-8786c19a5fc5":"codex","session-8da2ba08-8e2e-521f-a335-3ae088901bd6":"codex","session-1cb06bc9-7902-58f2-ac65-eecca8f6e27c":"codex","session-24b7df36-af3d-59f9-bd75-1fed3015f0e2":"codex","session-ccba20d7-3411-510b-a513-7552eec3e01e":"codex","session-e4d5e4a6-78dd-5df3-9ad8-f3e450c7ad4a":"codex","session-60420a18-8748-5033-ae04-34237492843c":"codex","session-1da449f4-d7fd-55ef-80b6-3a58e2b36b90":"codex","session-28ebfe41-f130-545b-90d9-5e837e9d7514":"codex","session-52230f75-69c9-51a5-87d5-eab3b3a20bc3":"codex","session-e5b25e7a-c868-5d5c-9419-217c0353f767":"codex","session-e4da11af-e1a7-50fd-ba2e-8a5caa0fdd22":"codex","session-a2963c17-135b-5b8a-bc89-cf2b3a232785":"codex","session-7be2ed1a-69f4-5f07-9461-5e510008c10e":"codex","session-0ef29411-f584-58a3-b3ba-6b9b960c4369":"codex","session-54676450-3568-575a-9233-8768e9954f1d":"codex","session-0daeecb7-08f1-5057-a6f1-a08d086948a4":"codex","session-c80248d4-f085-5f9b-9a24-78441b69555e":"codex","session-6d2100e7-6509-5c3c-8a5a-97d0b761205f":"codex","session-88ce8ea2-3c9c-53e8-9631-00c153217ba0":"codex","session-92698cdb-6a95-58a7-96c5-2bd13b5153c6":"codex","session-94fcd2fe-b73a-5d7a-a413-7bff3e8252af":"codex","session-b5b7e44d-b550-5a66-8432-6da1819e65d4":"codex","session-5610f194-c086-5354-a772-833378eacef7":"codex","session-f1983dbc-5e88-534a-b197-ebada5855623":"codex","session-4f6465f7-9a4b-5e79-abc1-9f910894e6fc":"codex","session-9a2bad58-9e8c-5e61-a5a9-7fbf74a7de39":"codex","session-a9901324-280e-5e15-a3f3-d98a49343c34":"codex","session-b086bc32-12cc-5b58-9fb8-da848980cd70":"codex","session-6e290530-e250-5f3b-b6db-8f3534f5505d":"codex","session-5c3b4a82-f39c-5dde-9e12-07f09a1bcc17":"codex","session-bfbf3dc2-e05d-544c-8f6a-c3df6ee47567":"codex","session-03977db1-5eb3-5318-bb32-76fe60496ae2":"codex","session-bc2f8101-92d3-5c5a-966e-fe24953ba9f8":"codex","session-36d98492-6052-5f66-91fa-14e900c98202":"codex","session-c406aa47-13fb-554a-9db8-9f99f664c184":"codex","session-3f825a2a-c5d0-58b1-82eb-84e8fa0e13f3":"codex","session-e1bb9420-4a5f-543c-87b9-fe0ed0279397":"codex","session-ada2f296-a76c-545c-a34a-171f99ae7d3b":"codex","session-4d7eec23-b023-5b94-a9dd-88108619ad4c":"codex","session-635b052f-85fc-5e49-8f7c-0059930a9472":"codex","session-89b91b79-8e27-58bc-b1c5-c13c189da9c5":"codex","session-c2243869-b3e2-5208-83df-4f9382a734b3":"codex","session-ab0784c3-ac62-53eb-a1fd-cbbe0fedc38a":"codex","session-e3f76403-ef9c-5ea7-9db7-62ba187f8667":"codex","session-c7239014-be9d-5c79-a058-0e1259a25217":"codex","session-f2e1deb7-948f-50e3-9849-bebf93a263d2":"codex","session-be093be7-1582-5c22-ae1d-d1399ffd98b6":"codex","session-7c08bdda-c73b-5e7b-91b9-3b9aadf0d979":"codex","session-85d9e077-0a33-5ace-b06d-0f5ba5b6f789":"codex","session-eb431f4a-5f5b-5b18-9bd5-ac1225d0e66e":"codex","session-cf7755b0-a0e9-517f-a2a5-ffe475ae4e39":"codex","session-70fe0c20-08a3-501a-8ab0-7f94611cf6c2":"codex","session-96df68b8-1b28-549f-ac1c-09ee170e33af":"codex","session-463476d0-7bc6-5f1c-9a84-0adc1b7c750f":"codex","session-a82b2986-9a92-5fa8-ab17-697df3eea39d":"codex","session-65c68aa7-a4fa-5310-ad8e-6eab23bdd8ea":"codex","session-d47e53bd-af76-5c44-a6b0-5450a99ab008":"codex","session-408c641c-b2fc-58e5-bb2b-2d37689e1372":"codex","session-3193ccfd-acef-56a6-a526-55c71bbae5c9":"codex","session-9b16705a-711f-5dbd-97ca-d567f736dd8f":"codex","session-13ecbd15-6d4a-5bad-ab03-9220fe7b5b98":"codex","session-f8160782-83bc-5745-92b0-88aa0c7733cc":"codex","session-62072460-83a8-5119-9e85-7fa4925211b1":"codex","session-660a5496-6893-51a0-9371-0a443cad35a6":"codex","session-b261cee2-6aa8-582b-aa0f-3ea5d6f487d1":"codex","session-6f846a5f-dfa8-5f38-b5ec-6683852eaf49":"codex","session-d6c6bf75-3852-551d-be6d-573731fcbba9":"codex","session-8bfa98fb-ac9c-569c-996e-561ba7449490":"codex","session-fa5abb25-12dc-5dfa-8142-caf117dc33e7":"codex","session-cb37c090-2a5e-5c72-8ee6-b66ec8a2eb97":"codex","session-85e1b324-17ce-5231-a0a8-07d13dc5399d":"codex","session-4af0dd73-ea78-5d77-8e46-175325a5b055":"codex","session-fff627a6-83ad-5a21-bac4-59c7810ddf60":"codex","session-e3df1760-011f-58ef-8cdb-27f8595ebf45":"codex","session-e58d9b1b-e23e-5a4a-9ba8-e630ec37073b":"codex","session-a547152a-e5d2-566d-86c6-3e34896199a7":"codex","session-a79c37ea-7582-5cc1-9d8e-231c01d4bfa6":"codex","session-0169fa62-4a62-5d0e-9f0c-65e8bd9389d3":"codex","session-0f22a738-a344-5087-b903-506745721fff":"codex","session-3e069b2c-b357-594c-a095-c45f2a8d39ee":"codex","session-70c7e922-ef22-563d-8aa4-bb788911d8c0":"codex","session-92cff4d7-675d-5a13-83a6-f5ef48960b5c":"codex","session-eb3008f2-11ce-574a-8b65-ebe76bae464c":"codex","session-7ef68fb5-c219-59a7-94c7-d7553f40e553":"codex","session-7855b4a7-ccfd-5e14-8831-87421419242e":"codex","session-794dbec4-8773-5167-be29-a200b1008244":"codex","session-e681cd40-3665-5351-a62b-e996339c5dba":"codex","session-72f4fff3-b8e3-51fe-aa71-7a2ebb9bfb68":"codex","session-02b2dd15-be4c-5a97-9ff0-628426f43e93":"codex","session-be0d74d7-3a80-5dab-a95b-e7bd2748619f":"codex","session-210b6803-245d-546c-b813-6733aed9a46b":"codex","session-4b303bc5-aad1-539b-a732-200a6b080bfa":"codex","session-ffe91d7c-6b46-533f-9367-8cc287a3a0ba":"codex","session-b29bd682-b6c5-560b-adc4-056850c7945e":"codex","session-ec9e75f3-d9fe-545c-96cf-b5d42f72c082":"codex","session-7e3c5484-d77c-59bc-a7dc-c4d895829f48":"codex","session-243c3cd0-e589-5f53-ab4f-22c8fcde8820":"codex","session-460d427e-6043-5bac-bd32-7c0152391692":"codex","session-b27867d5-1005-5e33-8692-1a9868c2b2f2":"codex","session-ff292ca5-cc99-57b1-bb1e-5f31864852ba":"codex","session-897be8dd-9353-5944-a9bb-bcea42a163c1":"codex","session-6f113d45-3f52-54de-af4b-ef1945daffe0":"codex","session-13d55e98-14cd-56c3-bec7-a66fc55f3203":"codex","session-02e0267d-0da2-5989-8891-a211edd91ea8":"codex","session-a6ae0146-b687-597c-8c4c-8e288c469124":"codex","session-17f14512-a5d6-51a4-8728-dcd34c1a1d78":"codex","session-6a1aa92e-7eb4-5c4c-8136-7e501843dc15":"codex","session-a0bd1199-8389-5785-84d1-6881d785b049":"codex","session-99edc630-9dc9-5810-9fd2-9a46344aa8a8":"codex","session-cb5aacf4-61b5-54dc-bea9-d8e49d29d522":"codex","session-d8bd5b06-fe48-5445-984b-b7a88205ebbb":"codex","session-25e8dd3c-a9e4-5c2c-86ab-f0fc6a15f6cb":"codex","session-4b1cc16d-b8c9-5b58-8094-354ba926580c":"codex","session-f3668ae6-43e7-56b0-ab1d-1b97fd1675d1":"codex","session-d3fd51dc-5ead-5947-8f8b-98c47cdb44a3":"codex","session-e81bdba0-c7cc-5a5b-a2a8-4d930c4ce744":"codex","session-3d8b3a9c-cdd4-501e-80d5-c58f2cc2aa7c":"codex","session-fd19a823-015a-5a3e-b88b-d279893e8e14":"codex","session-918522c4-e2be-57ba-9da7-7e8e764b67e1":"codex","session-e904d605-efd6-53fb-94e0-03a41cc69423":"codex","session-f517d3fb-4f12-5aed-ac01-3d392b979c08":"codex","session-eb5fbfd5-51d7-5331-bdca-bfec29794c44":"codex","session-b1c49f5f-5190-5140-bc65-f8ed80d9c2c9":"codex","session-c1768338-ec99-5721-9a33-9a3659de0a0f":"codex","session-a606d1c2-865a-5bbb-befd-1155fbf1cc57":"codex","session-e5804339-ce68-523a-903e-57afa51e531a":"codex","session-9584d9cc-60c7-5d62-be9a-39726778d8d5":"codex","session-a9952e81-0fd4-5010-99a5-0a35f7006b68":"codex","session-85e5a5bc-1ac1-50c7-92e3-7d4cddb9c445":"codex","session-84e53627-c53f-57de-b327-79b588f41d9c":"codex","session-a0160091-f639-5094-a5a8-0c29c3bca23d":"codex","session-70ad3e1c-f09a-55e6-9c3f-f2964ffbc686":"codex","session-7a14b00d-f90e-522f-ae14-e0f97f817b2d":"codex","session-d813fdb9-d782-5b88-951e-432fca661302":"codex","session-a5ea457b-92fb-5252-9e1d-63ef3f0439f4":"codex","session-f39f1a6d-6c0c-5da6-ac3a-eb82b4e3bb61":"codex","session-1062233e-da8e-588a-a4d5-a4ee3568724d":"codex","session-31d70239-d075-5855-a35c-3cbd1868c5fd":"codex","session-d159dc6e-9252-50a7-953a-5d100860cf4f":"codex","session-b1ce898c-0c88-5b91-9597-329276badbc2":"codex","session-2ad3c2c1-a07f-5122-bbcc-c804c14e98aa":"codex","session-d8af95e1-cb80-554b-9434-ccfe3d29ef9f":"codex","session-b608d68e-9ad6-582c-9cca-5a99598e25d6":"codex","session-f16def1c-2955-5dc4-8a56-4f923afaeef4":"codex","session-3a91b47f-2466-5fb4-94cf-2785416f687f":"codex","session-0d5ab210-71d4-544b-9737-61c2ac69404a":"codex","session-4f0e754d-c445-554d-94d6-f96eefd655e9":"codex","session-0427f8fc-80ba-5ff8-b181-3729b91d7050":"codex","session-817756f5-b22e-5ac6-8b75-0b7cfa6047c2":"codex","session-14e15672-0af3-547b-ae33-4f3cba0bfa4d":"codex","session-a510cfe4-5212-54b3-bee1-ddb537c43136":"codex","session-3d46cc17-764f-5486-ae5a-d816b8a4a8e2":"codex","session-226aeccc-6810-5701-a908-dda7da55563d":"codex","session-6da35769-5cd4-521c-af96-b0162bb7a7d2":"codex","session-941ec23b-034e-56c7-a574-11b4d2c066b7":"codex","session-10d31da3-4256-5587-b7ac-bd0036e4b1da":"codex","session-8ede02c7-a4ed-56c1-8791-e4b8d2d7309f":"codex","session-befd7362-365b-5e44-b55d-1ecf23a7d96a":"codex","session-7c9dfdee-88b1-5f1a-acda-3a8082172dd7":"codex","session-8fe3f311-d1f3-5106-991f-597085894f71":"codex","session-fd9f5b85-24de-5814-ac84-403fe86d1812":"codex","session-82c0cb0b-cc05-516a-970d-95e5892522a3":"codex","session-9a3ea8cc-7458-5f97-8e5d-4f13960aa136":"codex","session-ccf847fd-601a-5abf-b4df-d6d121ee950e":"codex","session-8ca6e2ed-3ccc-5af9-91a3-5aa61c682086":"codex","session-b0fca3c5-d670-5e22-a5e2-d98adbe5382c":"codex","session-7fa1495c-ddba-56cb-8259-e94b4d504883":"codex","session-a43af505-feca-59ca-9914-e6c7b10371e8":"codex","session-33957924-ea45-5fe8-bfdf-66fc29adc98e":"codex","session-9fec7b17-27db-5c63-980f-27ef15f41539":"codex","session-6ca98bd1-f658-53e5-bcde-09ed74ab844b":"codex","session-1cca98f8-5f5d-5a44-8580-35ba77b5a4eb":"codex","session-ef2ed8f1-cf40-5e7c-8180-8868fb3c61a5":"codex","session-5432f537-31a3-5e7f-aa03-3d208cd95e66":"codex","session-19a4eafe-375a-5a92-acda-76762e29b2f7":"codex","session-337cadad-b267-5222-ab61-0944b92f720e":"codex","session-e7128624-ea3b-5cc2-b444-7008eee11e9f":"codex","session-0259346a-a566-5085-9020-3d45a03e3564":"codex","session-08fca4c4-f4c3-5bc2-a8a8-23e811b54543":"codex","session-678b16a4-f8c2-5610-894c-7108504ec5fa":"codex","session-aa7c255e-b03c-5914-933d-91b84cfbfa89":"codex","session-ef0bb3a0-7dd9-52e1-b228-25da6ec45ecb":"codex","session-9e85b661-1e90-5648-b498-70b8fa3b1d7f":"codex","session-d0e651fa-4cd5-5bb5-9d3b-d5139f7175e3":"codex","session-54576ad7-7223-52d0-8d0c-a489e634181c":"codex","session-3b103d2c-3fbe-5384-aa00-0862e9ac90ad":"codex","session-8c405c2f-f1b1-50d0-967b-9d4d136864f7":"codex","session-1e868fb6-d4dd-5a4f-af0c-31b2f7c7dcc7":"codex","session-88c3d4f3-9670-5ebb-a8c0-2d29ae258d18":"codex","session-0a70f48c-6f73-5d3a-888c-6a3919d89915":"codex","session-cf895ef4-b0f1-51f5-9310-63c39e51c42c":"codex","session-78bd7a6d-eb60-52fc-8407-d85715684339":"codex","session-218a2e63-5c47-5297-8030-77ee5a8d3289":"codex","session-397973dd-d0a9-5fee-a1a2-9afad8aef795":"codex","session-4ae7c017-d9df-5080-8376-58c7603a7215":"codex","session-c3b31c3e-5edb-537a-bb6b-64003d3f9b7b":"codex","session-91400d31-cf30-5865-8638-04a85d2464d1":"codex","session-23542e34-c13b-5f7d-890c-f0c679a585af":"codex","session-6e42f34c-29db-5809-a50e-2205bbe52e8d":"codex","session-3e6123e3-f29f-5243-ad3b-8f4054289b3c":"codex","session-47e1ad1c-e3be-504b-9d7e-f8b8c6449000":"codex","session-231d1383-ab67-5dc0-806b-aa954f56c85b":"codex","session-d69821dc-caf5-5964-8c88-f384ef30cebb":"codex","session-e415f034-04ad-51ef-a735-67293fcdf6aa":"codex","session-feb07983-37ff-5ce1-a6bd-62ea03cab2b5":"codex","session-d21db3f4-3fdd-5610-9305-99404ee6a37e":"codex","session-b2b72b29-9484-5b11-bb92-b9dce0b5fe64":"codex","session-197fc647-678c-5342-86d9-3ee4b016e2cf":"codex","session-1d3b34bb-b470-5f88-bb78-39e8e56da8e4":"hermes","session-0746a93c-2f0b-5fd1-9efc-c4f1eac4fab3":"hermes","session-cd77c058-8e80-56ab-a133-b1e748bc33dd":"hermes","session-d2d3f347-2f33-5f44-813b-063844b164cd":"hermes","session-5fc0582e-9fd3-5940-86de-1428dc7703bd":"hermes","session-ab06175b-891e-5245-80e2-c598998e3841":"hermes","session-96f809e4-3f0c-5867-b494-89650c581073":"hermes","session-df5b7c7c-1300-57db-b9c8-3602b0eb9e6c":"hermes","session-ef185b00-6acb-58ba-a727-401556b62891":"hermes","session-093da01a-6353-531f-a271-6f13cf91ad6a":"hermes","session-4e60f055-06f2-5b06-a6f2-c99adec50aa3":"hermes","session-eb1fab97-b4ee-5cad-8d73-14b85f0ff53d":"hermes","session-46e7a158-4e8b-573d-9cb6-3099e9499693":"hermes","session-17574e40-8612-5589-a126-3020bb95ed14":"hermes","session-1b190934-44cb-5ae9-a79d-c98f955b79d2":"hermes","session-23674227-0280-5750-bf6f-caf2559683a8":"hermes","session-6494b9ef-9bdc-5db6-bdaf-40d616db6bc0":"hermes","session-c18fbf27-f3a2-5032-bc34-2199f8f62210":"hermes","session-4be2d9e1-6756-579b-bfe0-8e4a4209d3b0":"hermes","session-ef6b3545-c692-573f-907d-cfb61554511e":"hermes","session-b86f2097-e591-51ad-87fa-20cb4a53bee3":"hermes","session-e6ea8657-6ae1-5764-8033-2725f2a4fcf9":"hermes","session-c73db545-58ad-5e76-bf1a-c747da811478":"hermes","session-de8026e5-7992-5be9-9bef-2014ea3dcca6":"hermes","session-2fc0f0bc-5110-53a3-9c6a-7603c350436c":"hermes","session-07771ab0-64c1-5902-a619-19814b5fa522":"hermes","session-24e214db-9cb6-5202-8646-36d6950e6167":"hermes","session-f9dc840d-6317-562b-8e6f-7df87fde893f":"hermes","session-31e8d2dd-4607-5137-bbc9-e53b19acb61e":"hermes","session-f8ccff33-ecbf-5f6a-8bdf-ecbff2d73f9c":"hermes","session-01b4d0f2-e810-5984-aa9e-39f85397c83a":"hermes","session-ccf18dc5-b9d1-5b73-b9dc-81d1cff55e8e":"hermes","session-8de94499-4a0e-5e6b-a3af-3a1879227f3b":"hermes","session-be996e83-1dc5-5883-976b-dac8a838a2b5":"hermes","session-64ae90d8-bfca-5965-be44-c196f1f73372":"hermes","session-03b41b8b-7c8e-5001-9d16-3cd2cc32c3f7":"hermes","session-9d81e3dc-63d7-5f48-8907-dc054d8f2b07":"hermes","session-37746348-cdca-5b35-8551-75e49f6403e5":"hermes","session-2b218e03-e596-5d90-afa8-177aacec9d2f":"hermes","session-61b6d947-c554-5181-92ef-b84951fdb16e":"hermes","session-9b4c2f1c-3804-53c6-8e25-cf65fac32ec3":"hermes","session-46399f99-0fc0-5c0f-a5f7-47355b2787c2":"hermes","session-073105ee-84e0-5fca-a87e-66833f35f4dc":"hermes","session-0a17cadf-6983-5583-a16e-f1a20c8e0ab1":"hermes","session-975d66a7-7b43-5f0e-a0e3-f42eb8b5b022":"hermes","session-9a042497-1521-5035-91bb-e841cb03b224":"hermes","session-a0ee4ea3-b6be-5668-b945-d6ad18bc81a2":"hermes","session-378b1516-38dd-5879-b885-2e85cea619b1":"hermes","session-9aa0477a-4ea6-557e-bc0d-218504afef0c":"hermes","session-9172a155-fcf2-540b-93eb-2c73a957b764":"hermes","session-7cd90c4c-b4a1-5842-a9b1-8b1b5b515a26":"hermes","session-0c4b900a-74b5-5f8c-be7b-4fe7da09d605":"hermes","session-d60a20dd-c451-5ac3-ba70-2ba37473afcb":"hermes","session-3f879fd2-6733-5fc0-ad64-9f33552c6abf":"hermes","session-75da9c48-7a21-5985-96e1-dc807a7ccde7":"hermes","session-07016db6-9ad4-5ef1-9160-2a7adf75eea1":"hermes","session-ebed1fe9-1ae2-5897-bae5-0ea8e88b1aa2":"hermes","session-ebdfb5af-1b00-5692-bb44-c7aa595876a8":"hermes","session-811cad29-f06a-5664-90f4-f8df47085e16":"hermes","session-f8017c07-12a8-50c2-a428-915970f91b4b":"hermes","session-e5eb3664-1c51-5810-a508-4ddc455fbf6d":"hermes","session-90092f1b-ef04-5af4-b30b-7e2c46153329":"hermes","session-ae302e1a-c561-5eec-a927-a8148a6c6c6e":"hermes","session-70c084ef-c376-5a02-bdf1-963e78c595fc":"hermes","session-d0cc0f49-11df-5c4e-a30b-df854ab5077e":"hermes","session-e888b0fd-07b3-54f0-adb3-3969b4903034":"hermes","session-c96adb39-a1ec-5817-9fc4-7dce21692c72":"hermes","session-069876b7-7009-5e2a-b77d-4460ff662adc":"hermes","session-30444d5b-6bf7-51f3-980e-19ff6af50657":"hermes","session-18439fc8-9035-52bf-8e86-0a92d1d69d92":"hermes","session-2276aa91-c3a2-53c6-80b0-0afd743c4031":"hermes","session-a46833e1-5d47-510f-812e-14353460a854":"hermes","session-6c08453f-1db0-5c77-b984-8523aeb15ea3":"hermes","session-e7fb071d-739d-5335-be74-d4600b59b344":"hermes","session-cd06659f-2825-5c78-859e-e2a64a304759":"hermes","session-838301ef-5ac5-5c74-988b-0ab1640fab69":"hermes","session-8511fc7e-d6c1-56d9-b543-9821955c32c7":"hermes","session-bbfcffee-977f-5e3d-9ef5-7fc7686f96b8":"hermes","session-2cc65223-d42d-5cd1-9ed0-d0dcaad615fa":"hermes","session-a7abf140-49b6-5cfc-83e5-c883a3410da1":"hermes","session-214ee4aa-2fe0-5759-ba73-b0075728fb20":"hermes","session-d4d4495e-c71e-5e93-b72d-762c6e609915":"hermes","session-5843893b-f916-5b88-8012-9e549c79b2f1":"hermes","session-9bb8ba04-7726-5975-a1ce-2f8b06df12e5":"hermes","session-4788f34a-39fe-5c8a-960a-71af8410d904":"hermes","session-6c13ce21-7ff6-555a-841e-efd242a27fc4":"hermes","session-178c52fc-2b75-5ec9-9ad3-0dccdfdaccd0":"hermes","session-3e668e60-18b7-5a1f-ac0f-1b10cea0b7bb":"hermes","session-7ad97f25-90cc-5ab1-9eeb-efe6067aed17":"hermes","session-064674c5-3b9c-5ac7-b907-29f163ca73df":"hermes","session-ca3a5268-bf5a-5b65-9abe-b0d126cf7852":"hermes","session-fbb2ce2a-937e-5e2e-bffd-c6126e9fa43e":"hermes","session-5d172d02-0e9e-5eb5-a166-85c1315472e4":"hermes","session-810aae6a-e523-57f6-ab94-615376137f25":"hermes","session-3db42b5d-7f72-5ec1-b1b8-7cb4bbb943c8":"hermes","session-b0177012-2163-51dd-b630-675b22e462dd":"hermes","session-ce1a68ad-c55f-57b8-a499-df6a29288183":"hermes","session-a6b487e3-e626-5956-9fb0-4653ad8ad08a":"hermes","session-e00a3c4c-ab6c-5c3b-a06f-70e7a4201ce6":"hermes","session-353f4018-aa18-5496-8079-c0cabec4e2bb":"hermes","session-b6abe4a9-0eda-5631-b667-834e60bac4cd":"hermes","session-72f97b23-8c18-54a4-81a2-072e2d528006":"hermes","session-0b39f93c-57ba-58f5-891e-c853fad0fc9b":"hermes","session-f8a98b7f-92ed-5cae-ba73-3d4f87690aa9":"hermes","session-970e26ab-d18f-501d-a592-8a944a2f5bb4":"hermes","session-a072bd71-bd18-52fa-a411-45dba8b0efd1":"hermes","session-5f29ebd0-2dff-5d37-91f7-6d1ed1530e75":"hermes","session-18a382ca-49ae-5520-9a4a-12f3710afb27":"hermes","session-9c54b2fd-4408-5be7-8c66-864f9773c4f3":"hermes","session-27ddb402-6a93-572a-be8d-18fedf036cfd":"hermes","session-5768aec6-f3b2-5575-9401-af7892ed99ca":"hermes","session-04e01b6f-4aec-5766-8c67-28289a56450f":"hermes","session-dd9135b0-832a-5a26-a6ab-a6e89c8dc366":"hermes","session-2b0cdea2-fdfe-56c7-a62d-1175a57d8b35":"hermes","session-909ab96a-3ed3-5934-947e-f3f4ec1b98a5":"hermes","session-d4b0f1d8-f87a-5da9-ad13-7d9b5efab3d1":"hermes","session-4a70f691-dd2d-5eaf-a84b-0c013e192d13":"hermes","session-331cd97f-97c2-5c1d-9132-028b2a24791a":"hermes","session-c49ec4ae-76e9-5b22-9f63-53f194517da7":"hermes","session-ed46e2ad-ad4d-516b-8f70-8a4eadf04bfc":"hermes","session-62e95c54-1b84-5ee6-b474-678a9711dc68":"hermes","session-6564a19a-1e7e-5ba6-8be4-3e6d361ad9eb":"hermes","session-baf9f55f-7d42-5656-8338-139414658ca4":"hermes","session-f48c9fa2-f6a2-5be3-a1eb-ede7c65bac24":"hermes","session-b267b52d-932f-51e7-85df-052e093f0b21":"hermes","session-da119aa3-8b68-5dbc-a068-3f9f7d652afd":"hermes","session-01671358-f6ea-5609-b847-1dbd14d48778":"hermes","session-fda67792-cef9-5ed9-849b-17ef41ed1757":"hermes","session-06efa4c4-79ef-59c7-8e6c-9030c9cecaec":"hermes","session-74f14cd6-d5e3-5455-a7a2-3d68a44f8e04":"hermes","session-bb868fa5-0b49-58c5-8c44-e1541e1d510c":"hermes","session-0fc04351-fb1b-5d33-9759-9a680dcccbda":"hermes","session-48985292-8cb6-5fef-ae3d-12fb62a6fdbf":"hermes","session-69f73424-80c9-54ef-a600-7a9f251de6df":"hermes","session-310dd98d-7989-53c3-bb54-a38832168508":"hermes","session-d746f1be-8711-5d2b-8daf-8afaed9b4d5b":"hermes","session-5b051c4c-969f-5701-8a62-b79d693c085c":"hermes","session-c5c3e7f8-4344-548b-b414-d9b090e0d045":"hermes","session-054676b2-e4b6-5a9a-851a-be0dc3e99c04":"hermes","session-5fce12cb-c32a-5c12-9d81-d65c5316981c":"hermes","session-3baece89-0024-53f8-af3d-34fc11d03865":"hermes","session-42c9e4e4-d335-525c-90bf-cdef06293e97":"hermes","session-e567a8da-138b-5531-862b-f886fe51951e":"hermes","session-85231258-dd17-51d3-bed0-18685eedc042":"hermes","session-26e3f76f-2346-5994-9417-b41fb26acbcb":"hermes","session-95493dd5-b6b4-5f17-95fd-104bfd214eae":"hermes","session-6728de6d-7651-5812-b8e1-e019711e3b09":"hermes","session-5743e2bf-8491-5f9c-a17f-be43693f266e":"hermes","session-cf93f745-140f-56a9-99bb-db93ecfa2ba2":"hermes","session-38e3f747-b9a3-5116-91c1-04cc86014ff6":"hermes","session-8eddee0b-0de4-5f16-99a1-6d57772a617f":"hermes","session-a5088911-f7b9-5cb1-b0c7-d93f31ac401e":"hermes","session-11c1865d-239a-55e3-a416-161928f70aa4":"hermes","session-8f986726-0c6c-51e7-85f2-e9b2b0255d25":"hermes","session-68e66202-932f-5227-a0a6-99d5803cd504":"hermes","session-ffa6f43b-f53c-5020-8e51-f70d0d030b52":"hermes","session-ed1d53db-ee34-5298-8193-1748e48a6c7a":"hermes","session-43389483-9862-5347-a4d3-99c16be2fc33":"hermes","session-32cf0e9a-5fa3-532c-bad7-d111a3d84c5a":"hermes","session-b5a5bd50-e59b-5580-9d7a-276ed42fdfd1":"hermes","session-bf41b2bc-1ab9-59a2-806c-f470148d4510":"hermes","session-97cc00cc-f08e-59cd-98a1-de8aef90ba74":"hermes","session-e06452ed-1f99-5ba2-836b-0c8fdbcd37f6":"hermes","session-a96572fe-70c3-5a33-99fe-d395d8b8a112":"hermes","session-301843a4-bb3b-5788-b392-031aefb8b87e":"hermes","session-753941ab-0461-56da-a889-c9b1d18ae123":"hermes","session-a2fbe96d-fbe6-57bb-96d6-306d5cb35637":"hermes","session-332fa799-1e86-5a21-aca2-92cffe95a6fd":"hermes","session-7d5f0d66-07d2-5491-8dd7-60e50626cd36":"hermes","session-ae70f1e3-cfe1-5e6b-98c4-bb40f1e78b23":"hermes","session-46f9a955-9923-53eb-b945-c74ca1cf1a77":"hermes","session-fe93db73-d086-5dff-8fb0-325c2dc13d97":"hermes","session-e19e19fc-a035-59ac-9d3c-0491cff50ef8":"hermes","session-fd18c378-0f68-567f-899b-82b28f314e21":"hermes","session-bbba22cd-2e5d-5c8c-883e-5699f956f22a":"hermes","session-63076980-f7be-5398-9e7b-cce5205da330":"hermes","session-504e7cd5-6213-5e3b-b3fd-6d7915f78531":"hermes","session-8d167515-b472-5a4d-8086-8ecdd4dbfc65":"hermes","session-79d21598-87d5-5aae-8360-9a5a516e6a0d":"hermes","session-d295d8ad-c7b6-531e-a394-4ea8872c4a05":"hermes","session-66037d95-402a-5a8b-934b-7ff5a725197a":"hermes","session-25dca4ea-d9aa-523e-963e-041f1d39ca69":"hermes","session-32efe263-d7d9-5776-9eaa-1d11aa8e0acb":"hermes","session-b752053f-bd6b-5a1e-97bd-a2c54b134724":"hermes","session-26428539-eb4c-5e44-b5ce-49442a83d479":"hermes","session-efbc1c93-dafb-5326-8084-7e4efeea5ac2":"hermes","session-6850c6c0-94ba-528c-84b5-9df362747e9b":"hermes","session-be034fbf-b2fa-53be-9027-45fa81ad5d47":"hermes","session-343aa154-18f1-5973-a310-eef83bbab1a9":"hermes","session-688e7fff-7c9c-5282-aacb-093cadfec151":"hermes","session-b2e3176b-828b-5e60-9153-96d974df0757":"hermes","session-91dae68e-8772-58f5-abe5-1ebdffafc572":"hermes","session-64384582-8422-526c-8bea-dad3845ec01d":"hermes","session-6ad302a8-66f3-56dd-952a-782bc6b21abd":"hermes","session-d70306ff-2187-56ad-943a-232435c91bd2":"hermes","session-82dc8415-2475-56c2-bd74-63cafc9000c8":"hermes","session-745fe109-01e6-5bc8-a7b0-43769f4a4706":"hermes","session-e1d77d67-9877-5476-8423-04cb9778fd88":"hermes","session-7ec5052b-6a4f-5b37-9f18-5aeb09855c5d":"hermes","session-4371adb7-ef7a-5854-8386-f2400ff43989":"hermes","session-7e81e413-83eb-5709-a0ef-3117a8b974e2":"hermes","session-1c1ab8b7-13fc-5b6f-a60d-f1c20ff0ab0a":"hermes","session-77871664-2dc8-51b7-8bfb-da088921728b":"hermes","session-2d04ec62-013e-5672-9226-433bd87ecc4f":"hermes","session-4082e53f-b1de-5438-8fcf-4088d20ffe9f":"hermes","session-51c2b5a1-61c9-517c-b51d-fbe90255c363":"hermes","session-73f85e77-d849-5033-800f-5480721296d9":"hermes","session-5e656642-3254-5a4b-9605-fdd6257d5f63":"hermes","session-fc8f6593-815a-5097-96e4-f2debda25812":"hermes","session-b6059a60-5f6c-5342-8f5f-eeadc90d1f3c":"hermes","session-98f74f2f-9c25-53a5-b62f-a0ff1a8b1814":"hermes","session-afa5ab63-1ddd-5da2-8269-4f6abefb1b8f":"hermes","session-62e0487d-8086-5b31-a76e-5b3fd8a99aee":"hermes","session-3ce9525e-4c7c-5589-a330-40d2a6e3bb48":"hermes","session-d2553d52-c8d7-5e64-9c18-e0ac619a8c76":"hermes","session-9c6cafc6-580e-502b-a6f8-12bc782c83ac":"hermes","session-f33088d4-4841-5034-a373-6563a65200db":"hermes","session-eb05dd70-25c7-582b-997c-c8f9861d6bb5":"hermes","session-fd7be47b-be35-5c27-9727-0aff53b557a9":"hermes","session-217e680e-5ca9-5ebf-b2f9-f99bd16124d8":"hermes","session-8014043f-5360-5e11-94a6-bcb18ae5de1d":"hermes","session-9c16807c-cfae-5e96-81e3-c2c059c43764":"hermes","session-2552fae1-0a46-5627-9cc2-5b7b5d8b62dc":"hermes","session-1815e54b-761d-5599-a150-a3a18762f5c7":"hermes","session-cf448977-282d-56fa-bda9-c46f1ae73306":"hermes","session-6d565780-d1f4-5366-b340-7e5699e0ce8e":"hermes","session-5d9b7636-5278-5e7f-ad5f-c6d0f1eb94ae":"hermes","session-f9918dbe-d052-520c-bc01-8bf1c6ae514f":"hermes","session-b7629f3f-a61e-52c2-b1e6-9b1bae8050c3":"hermes","session-8250f17b-d2c4-5946-af4e-a49816d16ba4":"hermes","session-e37270df-c694-5c54-954b-061f5b21c5ea":"hermes","session-e05f0eb6-23b9-5629-b3c5-6d1c4d4c321b":"hermes","session-3784f2dd-04a1-5df1-b25d-06cbcf11886f":"hermes","session-1c14ac45-31f1-52f0-950d-1065e8b737c4":"hermes","session-53da6476-dd23-5eda-bc68-7bb844906a7b":"hermes","session-4a70ebc6-1344-55d4-9690-169d713d2b53":"hermes","session-d1480c2e-b47e-5540-9f0d-0004e82ccc0f":"hermes","session-6166e8ad-71eb-5290-b440-4846d48437e7":"hermes","session-52d5c287-0930-555f-9f64-1d1ea31f56cc":"hermes","session-63959168-a7ce-53cf-8982-568c428be30d":"hermes","session-57357dcc-4903-5177-8ed4-b83a9ec9933b":"hermes","session-59a01c30-9707-550b-8abb-13996f9bb3b0":"hermes","session-55131196-fc9c-5732-b52d-6c6d957d3378":"hermes","session-7ba2fd07-4c19-546f-9337-e22b8f6812f0":"hermes","session-5a94d6d8-fbbd-5e8b-8026-ad317ff6db00":"hermes","session-0a733f09-5d51-5ec2-812d-e35a7948318c":"hermes","session-3f84db47-637e-5686-913b-44801a1dcb10":"hermes","session-58840d2e-cc4e-5d50-8eb1-8ffa47cd741c":"hermes","session-5c245771-7195-5d15-99ad-b87f79c4ed33":"hermes","session-4b733aca-077e-55b0-a223-28938fe21228":"hermes","session-601e45cd-c089-583d-a858-61e76b14d93d":"hermes","session-a4e9bba9-b3ab-5d52-b5f9-baa46f07e087":"hermes","session-5db5acd3-e605-510d-95e9-7d0a7934a8bf":"hermes","session-c7ce3aed-41c9-583b-ad86-eec128a0877e":"hermes","session-8c2ee5fa-4248-5e4c-bf31-55659e4aba43":"hermes","session-2c06909b-342f-54a8-a724-d9b43317cfcb":"hermes","session-514f8e56-1446-575f-bf03-b851321e612f":"hermes","session-82fd12ca-a252-572a-a729-c53f116c34b7":"hermes","session-e6972fc0-398b-5827-bafb-9381c91fdedc":"hermes","session-9476c383-f1e8-5c76-82d6-819779b751a1":"hermes","session-de748749-55a6-5218-860e-6590d65b9834":"hermes","session-a1f3fc2f-53cb-5845-a48d-60844436697e":"hermes","session-62a9926c-f92f-5e17-bfed-0919156f2d8d":"hermes","session-af6783c3-02c3-5137-8a12-6bb1a4c17f71":"hermes","session-00df6d59-47d2-588e-a45b-6fef1e425370":"hermes","session-e0f17200-0fce-5c5f-a213-bb30070517da":"hermes","session-faf11ebe-77cb-51a0-9937-3b8993b774b3":"hermes","session-aedde3c2-6aec-5105-b5f1-f7609d7c49c3":"hermes","session-e379f9ff-cc35-55bb-8ad0-6c384ff3bdba":"hermes","session-3cf87256-2a97-5e6b-b046-5d88a2aa333e":"hermes","session-13427274-da5a-5136-9500-72d7825dda1a":"hermes","session-93cd4d83-0e42-539d-a459-7c764864e4cf":"hermes","session-d11d2935-dcda-553b-acf5-37f841bb6004":"hermes","session-841ebc01-99ef-5ef6-9b94-5d47658a0ed0":"hermes","session-be8a241a-bd7e-569e-bf2e-59094f1b7349":"hermes","session-2381a486-9ec2-54a9-a133-5dd418027a91":"hermes","session-70c36d1c-9316-5480-af88-81bf44f7066e":"hermes","session-03918aa6-052d-5296-b78b-a475c6dd6a23":"hermes","session-17dd01e6-c727-5f4d-9a85-6bfb2cd33f5c":"hermes","session-797985c5-00f9-5217-87d8-91590544c0fb":"hermes","session-696130bd-8f7d-5696-a900-9c1578bcb395":"hermes","session-e5ddfe3a-0eed-5363-9d10-e6d29f71730d":"hermes","session-4e9e91e2-9c51-559c-9b3a-3fdac2bc46c2":"hermes","session-24fbdad5-1126-5d95-b17b-a9260d440d8e":"hermes","session-f3a2e463-4cdd-5171-a941-7ed3adb986fa":"hermes","session-205cd447-9931-5d8f-b7bc-0330de70aa7a":"hermes","session-fc1d8af0-bdc6-54f3-9ac0-8bffefcdb901":"hermes","session-7d61772f-5b28-561f-965c-2ada9a854de5":"hermes","session-ce4d9131-5f8c-5391-aea6-1bb3170d5944":"hermes","session-3e0cc884-deac-5a04-a995-a3c8a7253096":"hermes","session-9df712ff-39b3-5f7c-a48b-85bb2424c7ee":"hermes","session-2ffff496-04e1-5845-8b38-35c7b9d11c28":"hermes","session-a1611590-3ceb-5683-aecd-19557c9936c6":"hermes","session-6e112235-1842-59b4-878a-1101079cac08":"hermes","session-8067c529-f515-5aa0-bc06-a5e0ff05bbf7":"hermes","session-115fcf63-3f4f-5450-8df3-6b9dbdd9ad32":"hermes","session-572c2aa6-5134-530d-8851-78439646e01d":"hermes","session-eed5fe2a-a069-51e8-bec3-fe925d348a28":"hermes","session-5f3eead8-bac0-5c6e-8aeb-403dfe7181de":"hermes","session-79e7fbfe-7493-56d3-99e1-569acd9be4da":"hermes","session-180913cf-9af0-5069-92f9-d3d7ff9d60a3":"hermes","session-e6a698db-0c0b-50a8-bd0e-e917d0279afe":"hermes","session-14a4bf66-cfd3-54ce-b81c-983d26ba6ae5":"hermes","session-b9f06cec-2bfb-5917-8ede-956203475d47":"hermes","session-c5cce0e5-453d-54da-895a-634f55f71c9b":"hermes","session-0ad55348-339b-50d9-9d4a-6937d75af71b":"hermes","session-32c6b9a2-bc89-5b00-8b47-41b52e7f3438":"hermes","session-68a8013a-9696-5a97-9fcf-9b5869e35aac":"hermes","session-f182230f-8a02-5b6a-aa77-c26ae05cbe36":"hermes","session-f7baff9c-d4b5-51b8-99a3-3deb9093736c":"hermes","session-f61b925b-3181-510f-b80e-14fa8fddbda5":"hermes","session-431d8bb3-4777-5693-a1ab-a405e0268de8":"hermes","session-6b6f3712-b828-5d80-9fd3-bfe080494b53":"hermes","session-175b6ef9-25c8-5f04-a3d5-5eea450b5147":"hermes","session-08ac99c2-dd07-507d-b425-3b9ff3db6cc7":"hermes","session-cc455413-5d5e-5cf3-bbeb-19087d6e88d1":"hermes","session-966fdfe2-8410-5f60-94ec-14e01b27ed86":"hermes","session-17f9d100-2828-59d1-b3f7-7fde8a115f49":"hermes","session-44bc9642-16d4-513c-ae65-b2fca8aff2e3":"hermes","session-d5da62a5-99de-5318-8c0c-691b7e11f957":"hermes","session-7436636b-7326-5510-8b32-838eea7893cf":"hermes","session-a715edb8-86ff-5661-b908-aba2a717b40c":"hermes","session-5880d87a-ac0f-50e6-8feb-90e7415adb6f":"hermes","session-96e67547-401c-52b7-ac77-aa07d15faaa3":"hermes","session-6808b808-5db5-5772-8d84-77552a04462b":"hermes","session-59b37cd6-b2a6-57c2-8484-3770acf22051":"hermes","session-1af8a86c-2fbe-5dc5-9771-136056d8e0c0":"hermes","session-318e4fb2-21a3-579a-8520-64f8ef60d1f9":"hermes","session-19e4f2c1-a9f2-5d64-bb9f-494289af0867":"hermes","session-28fff778-28ed-5c34-bd2e-45a0d5052713":"hermes","session-f0c07a05-b54b-5af0-ac1e-693412b5c1fd":"hermes","session-1e5adfdc-bc20-5aaa-ad62-b0dd55ce2940":"hermes","session-96a5585e-dfdc-5a18-b3a7-da569001458d":"hermes","session-54c0e500-f1ca-5a87-be11-27edbeff3781":"hermes","session-a5f0f68c-0927-5cc3-92a8-326a862ed36e":"hermes","session-886f9e55-688d-53ef-ae4e-307e9de852fc":"hermes","session-0aaeaa54-6f72-5e91-8263-f3d1a4afa282":"hermes","session-9cce3bed-55ef-53e5-88f2-9f82e07fdec8":"hermes","session-a4d7cd6e-c55d-5e27-b9ba-5cdc597cd952":"hermes","session-ed2973d1-2efb-5e67-ab19-93a91cea0bd4":"hermes","session-c0146e55-7cf0-5b6e-993c-2b9f474b6f81":"hermes","session-75229822-9865-5a41-b38a-e73820ba77ee":"hermes","session-e828584f-d977-5af0-aff3-7727e9f371d6":"hermes","session-9494b4a2-695c-52a5-99da-4e0aabb7988f":"hermes","session-4a4d701c-f3e5-5e1c-98ad-10ab34b059e7":"hermes","session-93018109-3216-5735-baf7-ec647d9cdbd3":"hermes","session-30c71e7d-112c-5f78-a2a9-77595693b431":"hermes","session-97386aa3-cb6a-5fb2-b58e-79c0645ee158":"hermes","session-a49bbf1a-d0aa-5d33-8ed9-af9647d19431":"hermes","session-913087e9-8512-579c-9730-c3f63d5fff56":"hermes","session-87945c7a-1039-583a-9270-097a48755549":"hermes","session-e969902b-b010-5eb5-a757-bfc5f6b38ed1":"hermes","session-72cbdd27-08ce-54dd-9d5f-9b394c40ee33":"hermes","session-4eea3280-e2c2-57ac-8a3e-5aa183d72a12":"hermes","session-0649932f-b735-507d-924d-dd1aa273e271":"hermes","session-f23b8baa-701e-5795-a23e-940022331514":"hermes","session-f006e491-c55e-5579-a66a-6cac035acc94":"hermes","session-edc454df-3e9f-5a61-8aa5-ddffc289fcee":"hermes","session-790a68f3-3faa-5745-acf8-bca99546db2d":"hermes","session-fdbed4da-effc-5e59-9015-341892ea0a3c":"hermes","session-cb9f8f44-2565-5a6d-b318-65063a4c1061":"hermes","session-927c9a39-e9b8-52a5-ba3d-063a37031b5c":"hermes","session-763a6966-ba87-5344-95e3-5e99896a8876":"hermes","session-c95ba13d-86b9-5130-bb78-b6d3fb046859":"hermes","session-9dcffbd8-17bf-5aa6-b222-56856fc40da6":"hermes","session-1d6f9958-e9ae-5d3e-a64a-85dab4ccd545":"hermes","session-d22f2866-d8a3-543b-b470-aad8077819f9":"hermes","session-c1f56c89-5f3c-511d-9df4-1a84bf3123e7":"hermes","session-8f85ebfc-03e6-586c-b945-9a67885a6e81":"hermes","session-a14aa9cd-4a90-5be2-82bf-040fafed37ee":"hermes","session-3423df7c-e06e-52b5-860a-986418acd203":"hermes","session-393f8a2a-3226-591b-ae63-4a9272a59a61":"hermes","session-3e8543a4-67bd-57c1-b534-cb7c60199006":"hermes","session-bdbf0748-f27a-562b-91c0-1365fca01615":"hermes","session-d6b8593a-8757-5f02-822a-808555f87720":"hermes","session-b77e09ee-a5a4-5a38-8ab0-36d666e81c26":"hermes","session-1f128a98-9cf2-5e24-bdfc-a9743657bb24":"hermes","session-06d5ee92-d1e2-5cfc-b641-7b02034cc232":"hermes","session-f20aa64b-32b2-5181-af24-b01c94d5d926":"hermes","session-0831197e-02ea-5384-8385-0b79148e7b23":"hermes","session-0cdd9b38-da4c-5bb8-a5b5-ad0ac35e32a5":"hermes","session-87b0ad90-c88a-589c-b3d5-0aead95e1c28":"hermes","session-8cefb259-75e1-59af-bb31-e90ccdd04e25":"hermes","session-901cf4a1-b1db-5025-9e63-00316399d13a":"hermes","session-6d843d87-2910-5b55-ae0a-4e143c40b017":"hermes","session-1664d347-934b-5221-8a4b-e7ff85793a67":"hermes","session-8042e267-e147-57bc-93b7-6a697a5fcbbf":"hermes","session-41cfe980-3363-5991-b3cf-fdfbac63226c":"hermes","session-19430445-c8e5-5fc5-a7ab-a6fd71ad0e72":"hermes","session-b9688727-2f42-5045-9b99-bc525a603d34":"hermes","session-a1437c2c-eeb8-5acf-9d24-dff2c96659d7":"hermes","session-64736908-55f7-55ed-990b-be90403f4f20":"hermes","session-8e51f1b2-408d-5474-a30a-1bf9fbee38c7":"hermes","session-6fb9bab4-6c5a-5c26-ae25-2cd838d615b9":"hermes","session-8df58d4b-7d15-540b-a611-767d98c4b84f":"hermes","session-6add9dd1-0b07-5bae-a404-7630b5499020":"hermes","session-1dbd2d8d-1d94-5751-bcc3-6501c36c923c":"hermes","session-bcccbae8-c2e0-5c31-a129-ea280ef85181":"hermes","session-55677442-e86b-50ea-ad3b-754ef3b94445":"hermes","session-d048f5fa-4031-5891-9559-f4803d13253f":"hermes","session-633f0e94-cdfe-593e-a028-164bdd956a02":"hermes","session-cab7d697-6a89-55e3-b4de-6c1fe7db0a0e":"hermes","session-0a0fc1b6-a74a-5e17-ac9c-86ebcf44cb90":"hermes","session-61768e0a-bc89-5aff-bd00-52dae47e4781":"hermes","session-f3e379ed-0998-5755-bca0-787155fb469e":"hermes","session-252ca963-3058-5fb2-b4ef-fe1850cf7c6d":"hermes","session-322b2f67-0564-50ac-9fa7-ecaeb8ad8add":"hermes","session-d1d34ec6-2d36-5030-b737-b317fd0f6bfb":"hermes","session-68130ae6-ff03-5498-b683-166a67b23ee2":"hermes","session-02f96c44-121e-542e-a23e-6d932086dbae":"hermes","session-c9f1c7c5-3840-5a19-bf19-27d4209a370d":"hermes","session-3cab52ab-2b54-5b81-8227-c0e8679e106d":"hermes","session-7bcf7892-7165-5b30-aaaa-0c40db851e07":"hermes","session-50d76282-5024-5dad-9ee4-be2f10db0a21":"hermes","session-29bf43ac-ff28-58db-aba7-e788c76b4f5a":"hermes","session-a9c65161-2195-588a-9c3d-0acd1d0ed6a1":"hermes","session-b56bba5b-453e-5c38-b5ba-dcc7c577cba5":"hermes","session-7d257a0f-6465-5149-b3cc-e4d07e8c7a73":"hermes","session-aeb39078-4a04-5135-9f59-9eb09f71781f":"hermes","session-185cc795-be25-52f7-af17-ca05c0788d0a":"hermes","session-893591f9-b5c2-5d91-b911-a7b33f9e906c":"hermes","session-963b3264-e356-538f-9be8-fd6aac856c7a":"hermes","session-3ff89e2a-9a77-5d64-b819-120c60274be7":"hermes","session-a0b0224b-12a1-57ef-abbf-049be83afcb8":"hermes","session-04afd1a8-14c5-50d8-8bb8-8d43bb80f99e":"hermes","session-283e2f9e-a1d0-53d3-9bf0-6bf4fed51063":"hermes","session-b46b92d6-d545-5e55-be72-443dfb31045c":"hermes","session-e229a079-fea4-5e3d-b7b1-f278ca8f47b3":"hermes","session-cdf60cdc-c48a-5dd4-9a30-cad07f0dd8b6":"hermes","session-1c052a06-9cfd-5ea5-9a3e-b3c4f26a7eac":"hermes","session-48f96402-046a-5316-a5ff-56b5979deb2a":"hermes","session-61a3871b-4c31-54e9-9d73-33c599509e7b":"hermes","session-a6a498a0-ddb7-500a-b0e1-f657b71fb299":"hermes","session-70886587-f82e-58b5-8ecc-0570d79dbb15":"hermes","session-14fea56f-6b40-5ef2-a68b-c0c65c234ce4":"hermes","session-093d8715-d17b-5874-ab02-a9f486819a39":"hermes","session-3ec5691d-2bcb-5638-b440-6e84a8d37a6b":"hermes","session-60e57fc9-e9ea-5fac-9987-65bc673294f9":"hermes","session-c8bb951e-c4a3-587c-ad8f-dc354816dde1":"hermes","session-ac11a7ed-717b-5d10-aa49-07c915f83674":"hermes","session-9595c66e-07bd-5e35-9103-e0a3cc8c33a2":"hermes","session-8ade35a8-8837-565e-b371-67188b17600e":"hermes","session-2ba7bb0a-8267-5339-81b4-17eb1badfd30":"hermes","session-9af372b0-1d72-5422-a438-82373a4af871":"hermes","session-c2dcba5c-833d-5050-90b6-a85ebde363d6":"hermes","session-e3fe31e1-7d5d-522f-aafe-b16f829406ad":"hermes","session-87cb576e-b60f-5c36-9c4a-3f914de79583":"hermes","session-0ecb6345-2838-536e-bc18-b54f11caa0db":"hermes","session-34370f05-5117-5a7b-9212-e37e6a536b6c":"hermes","session-e0ad83de-bc9a-5d4f-b164-f53f68662e50":"hermes","session-088ac460-670b-5fc3-b5a4-9d84ddeeb923":"hermes","session-112c1758-d9a8-5949-b899-ae30e86a7bae":"hermes","session-4e68c005-3135-5e66-8245-616c5b6948ab":"hermes","session-e87a1360-fcb5-54f3-b50b-fd22fe0b5517":"hermes","session-04161043-7ec2-5f22-ada3-4e85e383c061":"hermes","session-852563fe-f998-5b9b-904f-2cddacaf911c":"hermes","session-8abeaa85-9e46-5115-bc03-07b669c832bd":"hermes","session-2fa82e0e-216d-55c7-9bd4-a236b9f51f75":"hermes","session-213d3612-82f6-59d8-a7a1-9a4dbb3a7cbb":"hermes","session-0fe09b01-624d-50c1-ac67-db9c5385b190":"hermes","session-9413e511-2e13-56c7-a459-5051d82f3bc4":"hermes","session-39311396-bfe9-5b11-be0a-55788150b3ea":"hermes","session-73fda66f-2057-574a-826b-3bf7625577fb":"hermes","session-1f6ef359-8d51-5221-a6de-33570c1df166":"hermes","session-24334efb-5c82-5a8c-8fbf-fba1b85dd95a":"hermes","session-a99db17d-d783-56d6-ab6b-56f0680caf18":"hermes","session-1d16d065-11bf-57be-8fd6-d3059a103bee":"hermes","session-41637bf7-6c05-527d-a9d5-a8a8ea7bf353":"hermes","session-1dc8dee9-cd42-5933-838c-434e3c313702":"hermes","session-ffdad912-cf92-5bba-b4a4-8dca881e3d38":"hermes","session-fe400e5f-03c2-5ea1-80d2-ff895a7ae226":"hermes","session-f8317d82-e252-54c0-a991-f49330fc8aea":"hermes","session-645f1957-4fda-544a-b93b-e9ff6b0fc594":"hermes","session-026b7de0-b1c7-578a-a034-cc6bd40325f4":"hermes","session-3f0da5dd-64c1-52fa-a4aa-c5acb6bef7ee":"hermes","session-8e30bdbc-24e0-5506-934a-db5a580589c9":"hermes","session-08db0494-97c1-5f9c-acb6-1b4703c6aeb8":"hermes","session-3b84a05a-6d51-5074-b634-af5b18ea1179":"hermes","session-18a25726-740d-5b9e-ae64-b8af900a5dec":"hermes","session-a7a9fb6f-eb34-5e93-8d58-df3eefb58f0a":"hermes","session-62aeff90-f8ab-5c17-93d8-3e5a15e7f562":"hermes","session-ad8663f3-3a85-50c1-a039-70800bd83eaa":"hermes","session-242426d1-8dd3-5ceb-90cd-33c28b9ac15a":"hermes","session-072ba82a-8517-575d-938e-43128cb20c1a":"hermes","session-4a5091a6-39b8-58cb-aaa9-69d16918d738":"hermes","session-b1abde81-7ccb-5040-a0b7-43d328c18ac6":"hermes","session-3f834506-d3db-5092-891a-12a61ad89086":"hermes","session-8e99e466-5b53-5d60-965c-55d3cd7797ac":"hermes","session-4d6b1ca9-fea8-59b5-9a5a-d28bbacb48b0":"hermes","session-9f2fa56c-a2fa-5b35-945e-eec3fc856407":"hermes","session-9d0fa5f2-843d-5952-8ca7-abe30b2e3ac5":"hermes","session-c495f1b9-e1f5-5151-a80b-7076924d1976":"hermes","session-f0c3a184-c154-55c5-984e-48f9c8389ac4":"hermes","session-3b75e9e6-b871-5174-847d-ae690e96402c":"hermes","session-a1242ff5-553f-5be5-a5cf-fa060a2465a6":"hermes","session-860a478e-e040-535e-985e-6d0ad92cd466":"hermes","session-0f340f08-cf4f-5ab3-b026-8844e09a91ae":"hermes","session-df451131-6ca2-5667-9f88-09fa6c815332":"hermes","session-5d9b7afd-8521-593d-ba18-ee0a7454268b":"hermes","session-0774fc5b-c824-5db0-b302-8e8f3bd1d862":"hermes","session-c10919cb-e475-5bc6-bc0d-4f7e9832fa10":"hermes","session-110afe16-66ee-5b36-a739-a71f7493f5f6":"hermes","session-6d42392e-9cb5-5539-b873-0f2c7b203823":"hermes","session-43f5fc15-b51c-5e99-ae37-b159ad6f036d":"hermes","session-8c4f1abd-1f0e-5422-a74b-41bab75da11a":"hermes","session-775a32ea-c746-5170-bb3c-923b9e47c628":"hermes","session-733db5cd-b9b8-543e-bc1e-8ec0e741067d":"hermes","session-efaadeb0-9664-5ded-97b7-52a9dbc965a9":"hermes","session-1bdaa200-6395-53fe-a7be-e07b61aaaf6e":"hermes","session-9e67e4ba-d9e3-5a50-8f56-9e0d14b37e75":"hermes","session-abeeb8ad-8ce6-573a-96dc-7e2b80e30d41":"hermes","session-dc1a2b68-f3a3-5726-8026-44b1dd0a896a":"hermes","session-166b7bdf-39b3-5196-9a1b-0e67fb222797":"hermes","session-4e49cb89-6b04-5303-9578-481232675b1d":"hermes","session-a3b8083f-7c1e-5678-9d58-be791de4f04a":"hermes","session-96337070-cf1e-5fd5-a709-1735bb908db2":"hermes","session-8c4790de-0c7b-50f6-a9e9-70b2cd283c87":"hermes","session-c63ac39d-b2a3-5556-b9a2-8075355db8e4":"hermes","session-5b5ad632-2c0c-5b4e-8421-fc5f7e47fa59":"hermes","session-d3ea9a14-ec2c-5acc-b6d9-40463fbacdd2":"hermes","session-357c650d-62de-5be2-b8d1-3c476a950483":"hermes","session-afdb3d76-09e3-5491-b23e-3679e29e4c06":"hermes","session-e7ab8b4a-ebf5-505f-94ef-cdd2366a2367":"hermes","session-0b5c9330-9b28-5c97-bf35-1a92f7c83c3b":"hermes","session-0cee6796-ec71-5569-9f45-0bfa1fcfc816":"hermes","session-eaef2617-3c51-529b-87ef-fd246d472df8":"hermes","session-eddd574a-01b6-5bf7-8f0c-f0b6520bf51b":"hermes","session-865e5d19-cf49-50e1-be2d-b06e630c2d61":"hermes","session-00c87d0c-9a64-54d5-ad4c-053c8b6d0e21":"hermes","session-f2f490c8-a98f-5e45-afa8-aff0dad9e620":"hermes","session-fb9a8fc7-a50b-553d-b6e6-ba29b82779ee":"hermes","session-f747ef26-c640-5e6c-91d3-b82fec9a62dd":"hermes","session-f310d1d6-5307-571c-a89a-c1d6a59c1b86":"hermes","session-33426641-9b22-5f93-bfab-64c35ee0249d":"hermes","session-70a8ed00-5219-5986-85e8-5d8ce91c4537":"hermes","session-1de22e3c-9474-5b65-81ad-f15750ea4815":"hermes","session-6f0f3ee0-1e0c-5c79-8446-b295ed61da85":"hermes","session-98c6e47c-20e1-5a88-b83b-bfed09976c37":"hermes","session-d928820e-2857-5e5a-9109-671c506018aa":"hermes","session-cf748705-a073-5e47-ae6d-aa24b1ab1133":"hermes","session-570d6c50-902e-50da-8de4-3ac49fd83840":"hermes","session-85b00a10-942c-58c5-9b09-333b6c18362d":"hermes","session-861dc5da-377f-5a72-876a-187d7acf7c42":"hermes","session-bb610744-4940-5f47-85d2-0cbd24c69462":"hermes","session-16b67fad-1fbb-5c10-8804-91f5e3529408":"hermes","session-7fb9b977-c1fe-5808-9633-227f8f43a97c":"hermes","session-bc3ae5f7-a96d-5b22-9176-cd705b0596be":"hermes","session-77ef3437-6615-5b02-ad2a-de9ca9377d34":"hermes","session-ad5d14e6-1e85-5be7-aae6-e7641df4123e":"hermes","session-f8616bb8-fabb-5f08-8a5a-fa3026603fe6":"hermes","session-d84196aa-3db2-50ac-97f8-398ad99a9c61":"hermes","session-422ca586-b596-5dea-8d1b-57761a665549":"hermes","session-b6a49651-b674-5295-acae-d68307c370e5":"hermes","session-3beef00c-7280-5750-81f4-2352962d4750":"hermes","session-d9a62c6f-d3a9-5946-8bf6-d78c2a750aec":"hermes","session-235f5798-da6e-54be-99a5-1bc648935b1d":"hermes","session-39c28519-b17a-5938-8e94-cfdfc32c19e2":"hermes","session-529a223a-f87e-5bcd-8b4d-0e97f425be22":"hermes","session-916e0b9f-7a74-5610-83b5-152dc5a094ea":"hermes","session-b76a286e-8fbe-5a9d-b7f0-579aee870155":"hermes","session-2dc8323e-faea-58b9-af65-ca1988003561":"hermes","session-bd11893a-54dc-5a16-838d-6853ccad859f":"hermes","session-0a00a7c5-83cf-53b2-95b2-4725b9d7e89d":"hermes","session-0667c8a2-adf3-5a94-822a-05955599b9d4":"hermes","session-0f3c75c7-6859-5428-a612-23bc588d82e9":"hermes","session-64f79fae-65e3-5ea1-8592-65212b80b61c":"hermes","session-0f92fd2d-ae61-5049-bd2e-685e84fc5f1c":"hermes","session-b3ab9f71-3f03-5165-8923-f80bf9852aa4":"hermes","session-d7cd9836-649b-5269-b4e8-02991883123a":"hermes","session-1f634616-0600-5b95-bb2e-b3270d8fc0ab":"hermes","session-e5305bb5-f209-5a76-9e1a-9efe96a8a895":"hermes","session-0948da14-73e6-5975-99b2-a5f8aadd39aa":"hermes","session-237cfba0-f516-506e-a5dd-f6900dde7d60":"hermes","session-b601014a-a6fc-5d4f-bd35-19fdfbd9a4cd":"hermes","session-81e309ae-8e51-5702-bd1c-c295f8793eaf":"hermes","session-b5759dbf-11ba-5ca1-be98-d484d31e49d9":"hermes","session-722e460f-b2de-5c92-88ed-e30abeb7e7c0":"hermes","session-fcddc1e0-d039-56e1-ad27-df462daad2be":"hermes","session-2323c4a6-2a7d-54c9-a954-a3ed76577e74":"hermes","session-b06eeff1-fe2b-56d3-83b9-07c684d10c2f":"hermes","session-e511d0ef-d407-5049-8ca5-1ec37cb4f03d":"hermes","session-96767641-1c44-5a38-b2f6-810bf4e80d2a":"hermes","session-2d9a935d-3d32-5e08-b09a-8e47cfc9a2ee":"hermes","session-0478433a-6490-57b4-a3c6-fe8dfe04013e":"hermes","session-0a74b7d1-e692-5468-8631-23f5a9e68c41":"hermes","session-fe1be602-a08f-5dd7-b888-132570880cbd":"hermes","session-8474c0ac-34cf-5a9b-9b5b-7f03318afa23":"hermes","session-a6b91dfa-6b3c-5600-a342-bd7b57c97ce9":"hermes","session-6ad22774-3595-5a7c-9b98-8e61c39d81a1":"hermes","session-139737ce-67a4-5423-8ebe-8e5abd2e8649":"hermes","session-74a54ba1-3b48-5c10-b90c-5b6e79967648":"hermes","session-8bced87d-7e23-5f1e-8f93-f36565d724e9":"hermes","session-77428449-8c4f-5379-a947-390118b1fbb3":"hermes","session-48c03623-c080-5677-9050-d8df7706f0c6":"hermes","session-a21d92bc-1f8b-57a2-b92a-65532a156090":"hermes","session-c675d69c-3138-57b8-ae92-eb6a0e4b456f":"hermes","session-db299a9e-7109-5182-872a-55a88b7e6aae":"hermes","session-1ade63a8-a34a-5267-a26d-5cdaa53cd368":"hermes","session-857cdc3f-ea9e-57ce-b126-6da7679b39c4":"hermes","session-86744a81-048c-50c8-9403-7c5ddb5a8a66":"hermes","session-ea15c4e7-40f3-5f73-9f69-2a2f3823784e":"hermes","session-d8c54ffc-54e0-51e2-87aa-a092c9c6cfb7":"hermes","session-7f261fe4-a8d0-5ee5-bdae-ca360806b33c":"hermes","session-edf6ebb2-1cdf-5454-af13-9da8db141e30":"hermes","session-338660ee-2fee-53e4-957d-ed59a63ceaa0":"hermes","session-a995b99d-c5d5-5b7f-b85c-bf0d77111729":"hermes","session-53b620ab-7873-533b-a689-af692abb8918":"hermes","session-561e1992-6a96-53eb-b8e5-a8a2b1548c19":"hermes","session-bc45dcca-66d7-549d-bf3b-9d6c72f542f7":"hermes","session-7ae3f87a-84f9-526f-b327-d74304614a1c":"hermes","session-16b7710e-1570-5af9-82b9-f091c47a91a4":"hermes","session-0a60432e-271c-552a-9b8a-017e919d31e0":"hermes","session-87eeecba-e4e2-508f-99d0-709929a9cc64":"hermes","session-9a9ebaeb-233b-5d68-b70b-5111aa2e4663":"hermes","session-984dffca-b9d6-5d7e-a490-6b75e9b5d4bf":"hermes","session-30911103-df34-5c33-9cac-4a4a10ef6a23":"hermes","session-fe05ac4e-a9e2-56e6-abc3-c55e14fac158":"hermes","session-2909c3f9-2699-5f7e-b685-a84d7919bf77":"hermes","session-afa0e418-25f0-54e6-9a55-719037e389d3":"hermes","session-d4901cbb-4cbe-5b6a-aa4c-331f59c162d6":"hermes","session-70bbd080-6e94-562a-8949-2b0ececec6c1":"hermes","session-cd763fb8-2bf7-53e6-9e45-1c546f66cbfa":"hermes","session-f1f166c0-30be-5018-b121-505094c0a005":"hermes","session-376ef637-7885-5b1d-9090-73b6edcad600":"hermes","session-dc1d9a24-2bb0-5ace-bdc1-0074a29722fc":"hermes","session-80c920d0-c087-55db-8175-ebbd943d1cea":"hermes","session-5feee69e-e1f2-5f49-83b2-7e00522ef957":"hermes","session-f1e82c94-8e8d-5d2d-aa98-737697554af1":"hermes","session-9fe7c799-7d17-52d7-b06b-2ae672e1e175":"hermes","session-8049d693-b730-5fa7-bf9f-410aa6a90baf":"hermes","session-baad517a-9328-55a6-ba5a-92413a36f50b":"hermes","session-542c596f-802a-58d1-b50e-cc8bc887d0bb":"hermes","session-f4eeca57-efa5-56e6-8cdf-ff208058b239":"hermes","session-ca70fbc2-0788-5bb9-88e7-0e8df1ad8e61":"hermes","session-e6e739c6-d6b6-548a-8e28-0abb2137dec5":"hermes","session-ef95ffc5-565d-5730-be2b-c6dfaa9b702e":"hermes","session-1e8b2050-2818-57bd-a1f3-27378820420a":"hermes","session-27141d23-5b46-5c68-9ba8-a738af2c00dd":"hermes","session-f3453573-f776-5e59-bc7d-1298c8b31923":"hermes","session-60e07c79-d280-58eb-86a1-7d87aaa8b73c":"hermes","session-17be396d-24df-5b10-a596-31254a10dc58":"hermes","session-249be07a-f0e6-59eb-a6f4-0d04c16a987a":"hermes","session-a82e0c0b-26fc-511f-98b0-8072ce9a7cfe":"hermes","session-4308f860-8fcd-569c-8197-67a52b15d63c":"hermes","session-2db47144-613f-5398-93e7-8211b3b73335":"hermes","session-b208099b-f458-5074-845c-880ada6b6587":"hermes","session-5c340cb1-c2ae-5f99-a335-9da502d42048":"hermes","session-585e05f9-e379-5195-9cfd-0671de88bd0a":"hermes","session-22cdebee-2c5b-5cab-a8f5-35a4b5f07c1a":"hermes","session-d9f04004-2669-5dd5-93e9-d66142ac5b91":"hermes","session-fdfc1cfb-d8d5-5136-876c-7933ebe7d2fe":"hermes","session-4030dec2-5b24-5c57-bcd4-cb0d3b46fdea":"hermes","session-8f3f10cb-4edc-5835-a99a-224c1ad221b2":"hermes","session-14d61c68-9777-5720-a837-4da952fe8a0a":"hermes","session-160fc68b-a626-513f-8cc8-6d0954e4592b":"hermes","session-ab238a92-ecf2-5081-86e8-d4df7ad9bf8f":"hermes","session-3e430959-fd91-536b-86cc-bcb59ebb335a":"hermes","session-0d9d1e78-af42-5acf-95b4-94cf01aed7a2":"hermes","session-c03263f6-8d2e-55b3-8f33-8cb6163d5b2a":"hermes","session-ecf17a61-a074-5133-8105-b540753c3a02":"hermes","session-f2b92c65-8c17-55c9-ae5e-90e9936d001a":"hermes","session-809244da-6623-5021-9347-8cfcaa0fc9f2":"hermes","session-6d46c977-51e2-53a3-81d6-8b8a19b7f77f":"hermes","session-834f853c-1af3-5093-9a39-6343b678527f":"hermes","session-7fb16258-4873-59c8-a08d-2843cd351e12":"hermes","session-9c30e8cd-69f4-5ae6-8fed-e2e901779246":"hermes","session-95410302-9634-53a3-84a3-07bf375c3e49":"hermes","session-6c9ccd26-ea95-50ce-aeb5-70bfd16bdf4d":"hermes","session-942fc114-bec2-5f12-83e1-31b0f178bb5b":"hermes","session-97c55e99-5d33-5e97-a488-fe6aa13845e2":"hermes","session-c0d5b0df-4732-5a2b-b8f8-d765fb01a32b":"hermes","session-4421d6bf-edde-5141-a14c-063ac95a33fe":"hermes","session-ba71664c-3c47-50a6-8318-b6517b21d95d":"hermes","session-5e1e9080-3fb1-51f9-a101-9b86d8df1e75":"hermes","session-7907dd64-e8db-5e57-a403-c2e399794387":"hermes","session-5e1df763-e216-524f-b743-5c2db644b57f":"hermes","session-10ec901e-bc6a-5208-8001-b53f0cdc32ae":"hermes","session-57dbff36-1b02-59e4-9d3c-fcde260132eb":"hermes","session-585e00d2-bbdd-510c-8dd5-1f3d581877d8":"hermes","session-5da27752-7de6-5045-b697-51169a5fd16d":"hermes","session-3c4f41b5-e756-52ce-9375-f01e3bf1b681":"hermes","session-18322b38-80f0-5f1a-b316-1ca5f467eb92":"hermes","session-196f391c-6aee-56d4-9a9d-690640929ee9":"hermes","session-010b3eab-9de5-5eac-941c-14d56cb2a3fe":"hermes","session-e171f286-afcf-5506-9c2e-3b996427056f":"hermes","session-38f26bcb-a77c-5ae8-a480-f195a74ec17a":"hermes","session-edb532c7-b3c3-57a1-9f34-1d16ce4f685a":"hermes","session-0fb3344d-0fed-5ade-b909-16bf0d2ceca5":"hermes","session-9acec0b9-7ce0-559a-89c9-41d105aa6fa1":"hermes","session-3c74536f-a159-5bf2-b94b-2d5f02521c12":"hermes","session-a59d8bb9-cc8f-5b6b-94aa-8341c0e94604":"hermes","session-613583d2-9477-5d87-9d86-39b3297a9906":"hermes","session-2c5771aa-2db5-56c7-a5ca-17296abb22ca":"hermes","session-d86592ca-ae87-5e83-b856-d551dcec8642":"hermes","session-f01f44ea-d01e-5c56-af84-516f0a3e337d":"hermes","session-6875d2ba-44fc-51a8-a33f-3f575e39f07a":"hermes","session-ab66b0dd-c221-553f-a9c7-471d0a7e3dc6":"hermes","session-7d009755-62fe-5edb-9ff4-b637d0f90e36":"hermes","session-cea21361-80da-5aad-b9f5-c4b780b59603":"hermes","session-017b2855-3a66-5647-8d8e-48bae8e3cef7":"hermes","session-dcea8681-f7ef-55b0-ac89-f64626275890":"hermes","session-fa995428-1882-52b9-a20f-35f1a95b1a62":"hermes","session-b984834d-8b8c-5edb-a753-4ee4ea75606f":"hermes","session-55ac3a2e-5a0d-5b26-8ecd-8d94ff8eb2ad":"hermes","session-cb6eb922-6c15-550c-86c9-2bc3fdde43d9":"hermes","session-1f4fc21c-6bc1-5a9d-a106-1f6323054159":"hermes","session-e139cf22-f0ba-55fa-8168-dc7c42714be0":"hermes","session-719a0169-c8ff-5258-b6ba-8d4b36f2fab0":"hermes","session-060af8ee-e11a-5508-8da6-4eb28116f3ce":"hermes","session-b520c2e3-7dba-5619-8916-05351a291c7b":"hermes","session-9db59028-f555-5993-a2b7-b64111a5a668":"hermes","session-b68634a9-362f-512d-85a6-e536974391a2":"hermes","session-d092da30-71e8-5ec5-a801-46dbb3524d78":"hermes","session-1b9e9a3d-812e-5db6-87e6-fa9d58fa0869":"hermes","session-b0562ed9-81bc-5902-9975-9f4c9808815c":"hermes","session-a8cb3841-75a3-5963-97c9-8a4bf43d4d41":"hermes","session-70214956-f831-5bcf-8afd-350312af6152":"hermes","session-63ad116c-c24e-5dc2-b1aa-5e755fea04dc":"hermes","session-8b28d2e2-2052-55a7-be11-e0709b1e1228":"hermes","session-cc628d62-7340-5d09-80ff-c864ad022503":"hermes","session-fae92878-c936-56de-b85a-763ff913c805":"hermes","session-e1621def-d7b0-530f-b3aa-149775a24732":"hermes","session-21c62427-f6b5-53ab-a6e4-d02cb9e7d056":"hermes","session-dca7ee5c-e0f6-52af-858c-e0902b98799d":"hermes","session-0a860aec-6d0a-58a9-9ace-86731064bf90":"hermes","session-2b3454b6-8c03-5283-9aa3-170c5292d360":"hermes","session-589ae9d2-1b7c-574f-b780-3499a145272c":"hermes","session-8c263e18-0132-5c23-8a9c-71b30b779c9c":"hermes","session-3c333524-ae9e-5a27-92c8-568b52fd1c8b":"hermes","session-44eeec36-4628-5265-94d8-0a6415415488":"hermes","session-37fbf8e7-6ff2-5474-aa30-62f4ae64c83d":"hermes","session-ba3e2b65-5259-5e70-b841-909dbb5cfba7":"hermes","session-2edeeffd-ce2b-537e-b3fc-2cdbc3589779":"hermes","session-43996c3e-c620-5b9f-84b1-0fc64d584cef":"hermes","session-4dfee8db-8cbc-5ae4-bf50-15d6707fe973":"hermes","session-668e6e7a-888f-5f9d-bd33-b5f119ee2447":"hermes","session-7e2e38b2-8e1b-54f6-9ef6-a2947e5091aa":"hermes","session-41a87582-d442-5557-84c0-f9b79e906616":"hermes","session-6d054ddb-26e0-529b-8b1a-3c3bdc7faa6f":"hermes","session-cac69ead-1c08-5ee6-ae75-78179e154c24":"hermes","session-8545afb1-5c87-58b5-bf81-d64da9ec1f7e":"hermes","session-8278de8a-47bf-5347-a97b-cebf898da8a3":"hermes","session-67f46b97-3100-5d4d-b400-ae5939dd89b7":"hermes","session-74882766-dcd8-59ee-96c6-2a38b6956a49":"hermes","session-773c8f37-1e56-567f-8291-bb2c088e90a5":"hermes","session-4c5095ea-3454-5ade-932f-24588ceff792":"hermes","session-ae5a1b33-479b-56ad-b8dc-da6ce7f40167":"hermes","session-b72a3635-039e-5bb3-8d15-da13664ffe67":"hermes","session-271bde5b-db3d-5ac0-a02c-0f24d6541d06":"hermes","session-123c9691-93b3-5f2e-bb1e-e5dfed199c48":"hermes","session-a43e659c-18bb-539d-83be-d69b30236dc1":"hermes","session-98463aee-6ba5-5a46-91d8-11737fa8f694":"hermes","session-d83f5a73-baf0-55fa-ab0a-61fd1323bffb":"hermes","session-da7beac4-7adc-53fb-b5ff-73db8b941c90":"hermes","session-810d6149-2179-550c-b586-8f7fa65874b7":"hermes","session-7c27fa84-d9b6-5f67-b206-9abdcfa26d35":"hermes","session-5d303201-97b1-5739-a03f-dc531b7bf70d":"hermes","session-58100604-7431-54f3-8a39-d98de17a552a":"hermes","session-ed088305-9f60-5ceb-bd3a-e77f3ca7f201":"hermes","session-4bfe3c2a-503c-5ed6-bf78-352753114596":"hermes","session-e5c98d44-a020-5c38-a2a7-70d016f359b9":"hermes","session-ccf6a6be-01e4-545d-8af3-aba4ae114e10":"hermes","session-e0079ad6-8ea8-53fe-aba8-b374bb5f0e45":"hermes","session-b9758412-c2d5-5765-b23e-769335909481":"hermes","session-3be06681-8edc-51ae-9b97-2a9f3a60d396":"hermes","session-4199010a-079a-5d05-9e63-21f7f9cc619a":"hermes","session-c0f13f78-4a9b-5ad0-8307-a60957705463":"hermes","session-c29166b5-9d78-5b29-9ef1-43a06f62e96d":"hermes","session-1c949042-984e-5a74-8b50-1a503c2d33f9":"hermes","session-2f33c2de-f19d-52a0-8729-2be2e998cc4b":"hermes","session-2047bd6c-b463-5422-8206-233e2633f68a":"hermes","session-3015ec94-8344-56ed-890a-4e4000137e7d":"hermes","session-3a6a59d3-a5b7-5e0e-a6b5-b2c502393194":"hermes","session-86dc710e-1761-5092-b2ec-d47e366fd384":"hermes","session-5b29dab2-62d2-5b51-ac11-7a2df4f76e30":"hermes","session-75ba7ba9-7544-5a58-b753-123028e88f1a":"hermes","session-26723324-6862-56f6-ac01-53aee8ec9ee3":"hermes","session-bec53c6a-9099-502b-9223-361713742efd":"hermes","session-7543fd9e-324f-5953-9b19-24b342d6f9cc":"hermes","session-a274693e-2dfd-58cf-b0a0-3f284f92adc3":"hermes","session-ec04108b-4575-5133-baf5-b364453b4732":"hermes","session-0df6c4b6-e0cd-5c59-aeca-09df513769b3":"hermes","session-2c97ce5b-d0ef-54a2-8b05-7f6186b866d1":"hermes","session-b2263ac5-b6f4-5b9f-8733-fba34b7cec2d":"hermes","session-13ed23e2-c2fe-5a72-bf0c-d834f2e09a05":"hermes","session-23a385da-f8d1-5e3d-9f7c-7461417b151c":"hermes","session-fb3129ce-0eaa-5c9f-b49b-81d19cb172cb":"hermes","session-63892ef7-42a9-5803-b32d-ca1203b9b750":"hermes","session-431344aa-061e-5361-a8e0-c5c4af0249b7":"hermes","session-5bb43687-0c33-517e-889e-007ced454727":"hermes","session-cd9135b4-d5dd-5053-ad3e-2e5b72e57de5":"hermes","session-51ed13b2-e9bf-52f2-ab2b-84020ed2b4c4":"hermes","session-b73c4912-a49b-5955-9410-7edcb2b4b09e":"hermes","session-b468261b-1d3b-55ba-a30b-c6f7be724c48":"hermes","session-fdb7c9ec-9746-5eee-9e98-4513fba4a920":"hermes","session-cd93b846-2e79-5bcd-b05c-449b31d18edb":"hermes","session-a8e40677-c83d-5805-a777-8d7763e48f58":"hermes","session-a27ee2b6-b14d-51dd-85fa-c4b49c7d0de4":"hermes","session-498de666-4027-510e-8104-409aa56c8ae0":"hermes","session-c9089979-1008-5a30-8f0d-5cab6454fab6":"hermes","session-c0282e29-b8c4-5ad9-a9d6-f9b48018275e":"hermes","session-698199a2-303d-56d0-8135-94ef3456d7e2":"hermes","session-2390926e-5a2f-51e3-b778-072c32ecc60c":"hermes","session-199a25ac-2389-501a-ba6c-f9c04bb68704":"hermes","session-067abd72-519b-5369-b4e1-d30c58754d8c":"hermes","session-2df27242-c6c7-54f7-82b2-116287498e7c":"hermes","session-521fab04-0e40-5d73-913a-0f54f3627d54":"hermes","session-86aa948d-68ef-5924-acc8-156259bef5f7":"hermes","session-51274f20-aca1-520c-b271-320d1b5015e2":"hermes","session-c7a0eb3e-54b0-56dc-bd36-7a7da8c34be5":"hermes","session-657617e1-b1f6-5a9a-8740-5967dbd2c337":"hermes","session-32b33e98-812b-511b-9cd1-f30489695944":"hermes","session-b9e4d109-64cc-5aed-9080-1532489908f1":"hermes","session-3708892b-93c9-5b11-9b2e-c6ae59027d00":"hermes","session-0cfdc38d-c68f-5364-a3c1-e26933b56a41":"hermes","session-e4850504-9ea7-5943-96c4-47550d0dec89":"hermes","session-c7befc0c-3e6d-5e8f-bf28-dc4ab873f6f4":"hermes","session-9582ec50-0399-5f4c-98e1-16e95486a994":"hermes","session-545fb953-b40d-5294-a092-a61bb48413e7":"hermes","session-6d41b849-4983-5ef8-8507-34c716d155a1":"hermes","session-af294724-d417-5729-a506-9246d677111a":"hermes","session-0d477361-e684-5b47-ba8c-51f7242d833e":"hermes","session-3812ee12-d7bb-5cab-91ac-a5c84e439737":"hermes","session-b86a467a-529a-57d9-9129-7e1fa2ca7bf8":"hermes","session-ca03053b-ade5-5532-ba3f-deff1480d091":"hermes","session-dc10633b-c6c3-58e1-8750-e8ac473740d5":"hermes","session-4ae36425-950b-516b-9066-6cfc84da977b":"hermes","session-63807e0e-1f05-56db-9109-2fe4ae6c26fd":"hermes","session-337bf32a-206c-5593-b1e1-b7c838922305":"hermes","session-ef6f70da-5397-5ed1-b796-7a508262e10f":"hermes","session-a4674ca2-cc1f-515a-8b02-0d68fadc1868":"hermes","session-073fcc79-d8e2-5828-9e90-658edcd15286":"hermes","session-b46d1dd6-58f0-56d1-ac52-4cb128b29c6a":"hermes","session-9484ca66-b013-51ae-88d9-2fe1c393a056":"hermes","session-1feb142c-694d-5c47-a101-09fb1baf9ade":"hermes","session-9c7f941d-3f61-54f9-ad4c-5e75d69f6d61":"hermes","session-56da123d-e3e2-532d-8cf7-999c95993bb9":"hermes","session-b076472a-cd78-555a-99f5-ab3d515522b6":"hermes","session-3e09645a-e127-50f5-971d-b817dcd0d05d":"hermes","session-91a693a2-57e6-5e28-8625-482fc14cbd47":"hermes","session-77552cfe-f6cb-5f8f-95a5-5eefe5ff9afa":"hermes","session-acc9eb57-f615-511c-bf99-590d747ba5ab":"hermes","session-6cfb4850-03f3-5100-b0cd-3b38c7d0943a":"hermes","session-fadcc760-f7d6-51dd-8b5f-11fe8056b660":"hermes","session-d5d6adb9-81b2-50ce-9c81-cfe347c843c6":"hermes","session-e21ca0fe-10e7-568c-aa36-3fe04bfaa84d":"hermes","session-1014ed44-b201-5f12-a556-8d4e06c24755":"hermes","session-266c72da-3816-59e1-9ac5-f2eabbe0a85a":"hermes","session-fb93ad1d-bb42-5aa0-b08e-f7d897b809bc":"hermes","session-d269cd56-edab-5d49-a726-3d1a60b74943":"hermes","session-9953a2df-549e-57d4-8617-b35eb52341c6":"hermes","session-50a71b05-e378-5589-804f-bbfe7e166b9a":"hermes","session-154adad2-9cb8-5b5b-ab3c-02d121e82dc1":"hermes","session-05eae38f-f02a-580b-9d6c-420b92a2bc11":"hermes","session-ace8db7f-b3d0-5b6f-a7a9-7ae3019170fd":"hermes","session-da672afe-f68d-54e6-8665-7a54ad7aec63":"hermes","session-052e3c7b-e44a-59b8-8656-4c1eaa846020":"hermes","session-55e4d7b4-af3d-506d-8b46-092a41d62b95":"hermes","session-e84d5f0f-c192-5423-a57e-e0486c37019d":"hermes","session-1f55824d-05f7-554c-b2f8-7dff93353bac":"hermes","session-ff7ae7b2-f603-5944-aca3-a17a8d04b905":"hermes","session-bc9251f6-4eb5-50b4-9cf4-268a3e719b17":"hermes","session-232782d5-767e-5625-b142-d5f5b428e958":"hermes","session-d688c672-3572-5528-9fa5-8a3be1aa9e2c":"hermes","session-29be6a22-3bd5-558f-ad91-24d386d69bf7":"hermes","session-73307d6e-578c-5c05-a2d1-12a5fb0bd2d3":"hermes","session-1c515827-7514-5575-8a2f-2ab9da5061be":"hermes","session-f07120cc-6709-5db4-88cf-566cf37ef395":"hermes","session-8fae9ce3-91d5-5651-b69b-c361990aab21":"hermes","session-46156d19-4c10-53f3-a777-4996afe6b6a6":"hermes","session-624e16e7-517e-56d2-9759-2f9af16558db":"hermes","session-a51994e1-4f89-5b26-8f6d-4cf5e495c744":"hermes","session-9a927533-2844-5dcd-b7bc-279894e27baa":"hermes","session-fffef1e6-5d70-56e5-95ac-af33cc707c6f":"hermes","session-d2c9738d-27ce-5e9a-bf93-0e935374e9d2":"hermes","session-ee16ffa9-9274-5792-8437-c23983ea4963":"hermes","session-4943c679-6490-5cf8-a0f7-35f98195d0ce":"hermes","session-50819995-0181-5f95-911e-c2b57781e7ea":"hermes","session-588480f3-3df6-5baf-a80f-f97cac950abe":"hermes","session-f7ed59ab-7478-5e90-8201-6074f777df91":"hermes","session-eded83c9-0abd-56d8-9ca6-6a0db8b3382b":"hermes","session-81204501-4188-5384-a2d0-e7aabd473aef":"hermes","session-544c5d1b-b39a-5135-9b67-09be683ff2c9":"hermes","session-3ab0b96b-eb75-5001-9c12-37b995340e5f":"hermes","session-adec51fe-a320-5ea3-9094-003c2840a3cc":"hermes","session-ebf6d66b-4e4a-51d2-b0d5-16b372d80c09":"hermes","session-af5f3e0a-6da6-52c1-8806-d34b7ea99457":"hermes","session-ed54f28d-bb9d-5a08-aa6c-f30cb87d4bf1":"hermes","session-c6a221c6-57df-5cf9-94ef-545652f52bf9":"hermes","session-90abfe3c-f3c6-55f2-8240-130b22a893e1":"hermes","session-6d9abdeb-0663-5cd8-ad06-47f11bfb6aca":"hermes","session-fe5a3859-7151-5f05-9ee5-450b235a4613":"hermes","session-3761d8a6-1912-581b-8758-b6cd8c8d55b7":"hermes","session-b247d0fd-b21c-5d1b-a7c6-37356736b70d":"hermes","session-814809c7-6ba3-507a-8bfe-25448dd3ad51":"hermes","session-7b735b8a-f856-5fbb-a740-4d1d6a745f9d":"hermes","session-f2306fb1-33d9-5e22-a76a-af1b7eb13d82":"hermes","session-ccb52055-3f2f-584c-a2cb-9693048ae36b":"hermes","session-406cc84b-7871-52c7-a1f8-ba2f86a27c40":"hermes","session-91ee8fd6-9097-530a-9911-d7348cb4a7b9":"hermes","session-2382b9d8-eee6-5bcd-8396-2c321ecea87d":"hermes","session-a5eb5b16-da3f-57e8-9184-368de976e49a":"hermes","session-b92bb4c2-1e59-5be4-a2f3-9c4932509567":"hermes","session-5e8153be-cb25-536f-b8a5-3d8412b28ebe":"hermes","session-29bfa4c6-0aca-5df8-91b6-b85a6aff00ad":"hermes","session-36e4416d-0f3e-55e4-a500-1da36551041d":"hermes","session-7150f447-d1a0-5662-9e06-79e190a1e746":"hermes","session-fe25958a-96df-554b-b372-5b49ad195318":"hermes","session-7ae294e9-7982-58c0-9bbb-37799d67e196":"hermes","session-d8b15a85-a00b-56bc-a06b-df32e74a95ce":"hermes","session-bf8f7dde-d5f4-55a2-8283-53c87e6afb1c":"hermes","session-9b9a032f-a009-5a15-a8ba-d78745f43228":"hermes","session-43ce308a-644b-5793-96e4-346db9ac06bc":"hermes","session-f626ed03-22c8-580e-855d-f1c2cb2900e4":"hermes","session-8d7e5066-5f11-5df7-b672-922479ffc368":"hermes","session-a53de2ca-bd1a-53dc-aef4-6d6aa61d2f1b":"hermes","session-8c55ee5f-915d-5ac6-ad7d-b7e178cdac4d":"hermes","session-cecff401-015d-571c-8db3-b4b2dc556056":"hermes","session-4a1b9da0-0d9e-597a-9531-76479f314bb4":"hermes","session-469f65a6-f9a6-54ba-9917-d95f9b2ca1bc":"hermes","session-32a34656-79fa-5bb8-a92d-afaab12fcc68":"hermes","session-24a9e5b2-8329-5cd0-8f3a-4829be7ad767":"hermes","session-53ac2a09-e2bd-56b8-93c5-4bc81e85eef3":"hermes","session-2ae47d99-51a1-5df4-a625-0335542c5d60":"hermes","session-162b412b-3175-558c-9c8b-9c4fa21238a9":"hermes","session-3558db33-d950-5e03-9e05-a97a858fb3c6":"hermes","session-af1ef275-ff52-5d3f-84c9-dffca57e3e16":"hermes","session-4aec0836-c513-5d71-9430-02e8f958330e":"hermes","session-9e97d7dc-6d23-52aa-8a8d-e41543d26132":"hermes","session-17abc833-2a16-5d8e-86f2-72d58add5026":"hermes","session-ddd49eb7-7c97-58cd-99d9-f71acd51397f":"hermes","session-13d1c55d-b71e-5221-a972-6c41848c6b46":"hermes","session-502693f1-c6b2-58f5-99da-8f86cb808d8a":"hermes","session-50ae22e8-6b7a-5abb-86f5-908f0905c1dc":"hermes","session-73d8039c-c8a5-5f19-925b-95f3a5a4cf38":"hermes","session-547e5858-c379-53c1-b5d1-77ae673d18fa":"hermes","session-dc232c66-7cf3-5cf3-aa4c-85957b3ff641":"hermes","session-5cdaafbb-5c59-5c53-8bcd-00c8577da214":"hermes","session-31bb2c51-900b-54ab-a5cf-62099c18cdf1":"hermes","session-77e531bb-6ff2-52a3-bb64-8ad9739c0080":"hermes","session-44cdbbfb-c233-581a-9920-2f4e5ce30a79":"hermes","session-d90619d5-2b7f-5011-9bd9-9b9ccfead533":"hermes","session-5e5b8286-ae9e-5a7a-9d92-bc1196426a73":"hermes","session-b73af7dd-6306-53b0-8456-060db8451e2c":"hermes","session-266822a1-ca44-5091-9f6a-8a43ea3f33b6":"hermes","session-51267d6a-6bba-594d-9238-1d3451cd3cc9":"hermes","session-6ac60c3d-5de9-5331-895f-6e6404b6ab7b":"hermes","session-c774f12e-7ae2-5b0f-86e3-ab5b76164025":"hermes","session-a37c1703-a181-5657-a735-1b3f66d28af1":"hermes","session-07e707b1-3243-553c-b341-98938ba92b8c":"hermes","session-47f03544-e959-53e1-a85d-056d41a145fd":"hermes","session-498e4da7-84ea-570d-84e1-b0187569ea1f":"hermes","session-13ea4649-58b8-5a08-bd18-69c58f09a4cc":"hermes","session-2cd63a57-a401-5b58-87f0-e9557a6b0e14":"hermes","session-1581f306-9f9f-5fd6-99f6-c53e62d889f7":"hermes","session-84d097c1-0e4b-5797-b141-a8d4a12dd998":"hermes","session-5cc0da35-eb08-5a85-9ece-80db072b1cb8":"hermes","session-8f1ad301-ae02-5d4f-803c-0f5279f26deb":"hermes","session-60eebeaa-c950-51e5-b545-301780dd3190":"hermes","session-949958b1-a73a-5f12-b0e0-d4b79c34a744":"hermes","session-7fb6a844-ce61-5418-883f-31d153200fce":"hermes","session-4dd70839-4c57-563e-832a-f327f2578dcc":"hermes","session-26e6b94c-21d9-5c53-b316-2095a096d215":"hermes","session-7e592ed1-230a-5d79-b347-9e9826718dce":"hermes","session-195830dc-946a-5c1a-a1c7-5d0c08cda050":"hermes","session-10dcf2a3-84af-551b-b451-6f987912d1a2":"hermes","session-867ef3ef-b8ed-5fba-9097-68a04c9b7783":"hermes","session-b168daf2-2379-5e48-b83a-2ef6f86cac72":"hermes","session-061e28fd-b6ea-53da-90c0-006b8b83da4f":"hermes","session-111bbd94-ad87-5c4d-aed5-91c725fde4c4":"hermes","session-601bb82d-98ae-5ce6-8601-63eae70f9ad8":"hermes","session-dd349e21-27db-566d-8d5e-f13095f67ef3":"hermes","session-8eb3d656-a21b-524d-a476-91bbe8798967":"hermes","session-9b529142-de58-59d7-8e08-a5c266eef83b":"hermes","session-3d885f5a-824e-53de-944a-78980fb65b3b":"hermes","session-cb1912e6-2e57-5a2f-a994-281222f9ada5":"hermes","session-e37f29b0-7c3d-5290-81ad-e32e4d91f160":"hermes","session-fdfe7be3-f626-5e8d-81e9-97fa5f44c7c3":"hermes","session-a921bf05-fd78-5b2b-850a-d9548ad2007b":"hermes","session-799d7890-4999-549d-8479-30b81f47c53e":"hermes","session-922578cd-87a3-5ef8-ae34-142e73d60d3c":"hermes","session-f34df203-fdd3-5f21-a306-ebf7ff30534b":"hermes","session-fae8fc50-5404-5349-b592-de62875e3fcb":"hermes","session-c65bfc7d-408a-521f-ac6d-968abd12ab9e":"hermes","session-9f60ae4a-2311-5ff1-b3fa-b1ee849638d5":"hermes","session-1037f07b-515f-5d34-b1d2-c32abbbc49ba":"hermes","session-c284c888-464e-5ee1-a28a-3c30ec61a00b":"hermes","session-945acf13-1d62-517e-878c-2420bf17e1df":"hermes","session-b4b46dfc-e134-59de-9c16-1660f5bbaff9":"hermes","session-3dbdb890-5954-5b48-b6df-5373cc2dfac0":"hermes","session-68a3d6da-b1d5-5a54-90be-90af4a45b9cb":"hermes","session-b69af194-0385-57de-b966-6a19e4bb524b":"hermes","session-20ca9483-f0ab-5bd8-90e5-c0954666d5bc":"hermes","session-4dc0d83a-788b-5285-bf30-92690a10dc55":"hermes","session-a0c6cb66-bbfb-5d5b-a283-4113ee8ae09a":"hermes","session-ecd2d440-2bac-5717-8936-9f05ee77bc56":"hermes","session-7798c915-c696-54d0-95bf-3d4df12271d9":"hermes","session-8c89b80c-e594-50dc-8ec6-297118da0796":"hermes","session-6ab7b8a9-d983-53e7-8c3d-64533212bcad":"hermes","session-d04ba790-73cf-5700-8286-14005a9b1163":"hermes","session-942939d9-1679-5396-94b3-37ffbc747446":"hermes","session-1bd977ef-cca8-5706-8167-df79d95e5d8f":"hermes","session-64dcb70e-f135-5aba-b427-bfab2cbb9ab6":"hermes","session-4c400a1f-9508-59d3-93a6-d0514bb8f494":"hermes","session-b6ed302c-8e7c-5e5a-930e-9489e03c6c65":"hermes","session-14fb1440-3584-51ad-88c4-02821b0e1c01":"hermes","session-6a4b5419-06fb-58aa-be01-645794c321b4":"hermes","session-69b6c17c-566c-51cf-9237-49feda6174c9":"hermes","session-247401af-921c-5f06-9227-85d3b03bbc66":"hermes","session-27ece36d-a0ca-5f86-9d3e-51f48b96e957":"hermes","session-5bb9280d-9b23-5182-b777-d066879a3059":"hermes","session-02d18de2-8519-5ee5-a5a4-193eb64a8def":"hermes","session-76e36fe6-1577-5557-b0dd-a3f9b3392f12":"hermes","session-59d9ad4b-18e8-5d53-9dda-54c29d00425f":"hermes","session-df9d5648-086e-5765-a31d-28a1f79487cf":"hermes","session-c116810f-0e60-5204-b6e3-4fc8e220d63d":"hermes","session-7836079b-49f7-59ef-b6d5-87a08818fcf6":"hermes","session-593f8bbb-26ee-51c5-9d12-0722e0de3450":"hermes","session-a4e56762-6b4a-5972-815b-ccb0c024b7e1":"hermes","session-9142af8a-4016-55d7-b0f9-62c269c2d11a":"hermes","session-ed5fa7cd-650e-5a88-8814-a9dbab667494":"hermes","session-d39efa70-947f-58c3-a65e-25e1b084f93b":"hermes","session-4f22c91b-367f-54fc-9364-e9dd6fca100f":"hermes","session-0c878cf2-f359-5164-96ce-14399ef80e06":"hermes","session-f25b1140-1e01-5fe0-bfb0-8f1144ee5ea0":"hermes","session-729928b1-ce47-561b-adf2-a2c3ac83520e":"hermes","session-4b32dd86-b909-549b-8866-4a4ea1c4716f":"hermes","session-6467941a-8c20-53ee-a305-41724e96843b":"hermes","session-cc51228d-fd4f-5be7-a061-6cc49ac46f4e":"hermes","session-16302f7c-43b6-58e1-b8f5-7b42ed2654af":"hermes","session-540d2524-24fc-5147-b4b8-4246a65fb6ff":"hermes","session-85b6b8df-8544-5e66-89b1-29fcad1b90bb":"hermes","session-4eea10a3-3f7e-5ad4-af45-dafdc94289e2":"hermes","session-0cf60c4c-9b94-51d9-ba5a-64dd059d71bd":"hermes","session-aea1f838-82d3-5106-b8c7-abed83399685":"hermes","session-a31ecaec-b09a-564f-8bce-b4ee1e987125":"hermes","session-57eb040f-2832-5e24-b7b9-f08b98e3b15f":"hermes","session-ba247a54-aaec-5e2c-ac40-6c3fd029c97d":"hermes","session-f20998fc-c807-56fd-9117-1bbfae9927f5":"hermes","session-991357f3-520b-5eb9-8646-8071dbe9f70e":"hermes","session-ecc67bd3-871e-5d2c-94f4-1e87f66d2ff2":"hermes","session-807bb8a6-31a7-517d-b523-ef5634f4b401":"hermes","session-7b9c8afc-1940-54e0-8031-caf3f5e948e8":"hermes","session-e96a29e4-51e6-5893-92a3-aed80de54acd":"hermes","session-8a7c70ce-8c44-5341-ac49-0ff360ea4aec":"hermes","session-aab2742e-0a99-5696-a184-86ebc43bd7ff":"hermes","session-4c43d225-4a2a-5823-8dce-1ae43176f38e":"hermes","session-ec4aaab6-16f1-5c58-915f-661bd1969229":"hermes","session-0c023ca1-7684-5d63-9b1f-451d24835438":"hermes","session-b8a9626e-bbc1-5c23-8d2a-615b096253e6":"hermes","session-62945b10-2ae1-5025-90aa-28c92467fcd9":"hermes","session-dd90d93f-d948-5ab9-aa52-74adf877e7b2":"hermes","session-ad23758e-1556-57e4-8f9f-4f176d96f438":"hermes","session-ede8c82f-bdaa-59a4-b498-ad6e05f43ed1":"hermes","session-6d0dd0c4-e9c6-5d10-a10c-2a4cc3049288":"hermes","session-ded8f0fb-4aab-57f5-91a6-ae08df08845e":"hermes","session-e94224cd-39b3-5cb3-9f03-b0e3257c213d":"hermes","session-8053af6b-7f08-5f1b-b1a7-d222e74fabfb":"hermes","session-6f04523d-5886-51d0-b746-19b0f02ec76b":"hermes","session-458f3f12-6a3a-5526-a1ff-3b4b75d860c1":"hermes","session-090c1314-b5e3-5196-bb34-547569cc745f":"hermes","session-4276785a-f552-5aea-9d9b-1c68a313c932":"hermes","session-a3bbf828-d0db-5dd7-b1e9-b69808650154":"hermes","session-ebf531dd-e4e0-5a64-8d87-fecaad73e897":"hermes","session-6cf5d1dc-70c0-5ea5-8fda-ba38d948aee1":"hermes","session-b4c47dc6-8658-5ae1-86b1-e290b70541be":"hermes","session-cb36ba68-cd24-5934-991a-13d957f6e740":"hermes","session-aa7714f3-ab00-5940-8d5a-f0320aca6a82":"hermes","session-3938f6b9-1de0-575b-b7aa-947fdb6587b8":"hermes","session-f83a8cdf-4f51-526d-aa03-4519589f79e4":"hermes","session-23124204-63f3-597a-bf1f-427cfc2699bd":"hermes","session-f3d1898e-3b90-50e0-93bd-4ac7cd8774d5":"hermes","session-0a67a785-2dde-504d-8a67-fb11ee605ea8":"hermes","session-18cbd6a2-637b-5f20-af32-76e4683779bf":"hermes","session-8483d6ca-eabe-5f28-a321-5fe1544635cd":"hermes","session-f59059d2-3a88-5bd9-9138-ea6a3a57fd2f":"hermes","session-bba00986-d6f8-5ed6-a8d1-72eaf9bbad93":"hermes","session-c3b958e1-5196-5932-8c57-60df49926cb7":"hermes","session-9989e4fa-c79a-50da-a290-5a51e6d057b2":"hermes","session-1adcd84b-da34-5a74-a72d-15e9cf3ecfe2":"hermes","session-7bc0a335-df9d-5864-8d02-50e92169f49a":"hermes","session-bd0d09c0-b727-5efd-bef9-4d1d55985724":"hermes","session-460c86e2-f1d8-5b67-9c0f-6915884f9d76":"hermes","session-672f4442-10bf-59b8-afd4-bf544c00fe6c":"hermes","session-f10a5803-c0be-5491-be21-18c30a44df08":"hermes","session-29a4ff0b-5d0d-5951-9515-97a0afb28144":"hermes","session-98290989-33c0-50d4-b5c3-2b6be2786d2c":"hermes","session-4e630b49-cbff-58c2-8605-b0979fb159b8":"hermes","session-d6dadd30-7648-5c51-ad52-08834a591279":"hermes","session-1e13207f-0da7-5c62-af67-691548bd71d0":"hermes","session-a8b52d09-8a6b-522e-b8f9-2b8190772d1f":"hermes","session-229f8da1-3af5-5721-a5ee-da26f63b68c2":"hermes","session-7064a887-461e-5c6b-9913-611ade3eb5a4":"hermes","session-0110882e-c4a9-5fab-8ab9-82410cd05357":"hermes","session-3c536bb9-5a7e-5995-bd78-cb4a42dc0425":"hermes","session-b8fefb7e-51ab-54bd-8bc6-784a5c9301f6":"hermes","session-184b027d-cddc-5dc1-ba52-5e09c1263a94":"hermes","session-7e8d754b-0f15-56a1-b697-7c4559395fbf":"hermes","session-9c13316d-ca85-5a12-9003-4ff6d2b49b21":"hermes","session-867a13cd-5f84-585f-aefd-5f02e5df46fb":"hermes","session-30fa2fb1-9709-5915-89b0-f9dda9387110":"hermes","session-7cfad0ec-7502-5fbb-af57-f2462f92b4f1":"hermes","session-3da85a16-c74a-57d7-8cd5-fe95895d3fc5":"hermes","session-dff6c9b6-bd38-5071-b3cd-ac8eab4cbdd1":"hermes","session-cbecf10e-064c-5558-b281-b94a3a76ad87":"hermes","session-8656b20a-1f9d-55b5-ada6-9af1ad1bca03":"hermes","session-8017f82b-e5c1-5898-9fb0-b3841fa5b8b2":"hermes","session-b987189a-3602-5905-8540-f4986b8f72d2":"hermes","session-dee605df-3f1d-5126-8a9e-3ea879d100b8":"hermes","session-83071057-e948-5dda-9b52-fc9f6df32209":"hermes","session-2b59811a-08d8-538f-b529-e1dd97d1e596":"hermes","session-103ee27d-bcc3-5782-89fe-cb5744710cfd":"hermes","session-8d9227e1-a73f-528c-8d83-28dcad8cc4be":"hermes","session-d5a3e8be-6ff2-512a-ba95-5e82f7ba5252":"hermes","session-8b95cf39-1d20-5f22-a881-f6d51909252a":"hermes","session-eba9a013-7430-5a4c-b5cd-4117a6d26f75":"hermes","session-d6b11926-2489-554b-93ea-beae05773c28":"hermes","session-95b5071b-3783-5bf1-9376-e683f175bd82":"hermes","session-2ae27227-e93a-5e46-a291-83dc53c39141":"hermes","session-9a404148-e9ea-5771-9a3c-6728930c03c7":"hermes","session-ffc64f2c-5599-5f1e-b9a2-3c71c796c963":"hermes","session-2b0f8390-823a-568d-a00c-2d79d8dbc426":"hermes","session-1b58285c-1d15-50c1-86bf-b8a01590c741":"hermes","session-45ca94be-3012-5185-be5c-6cb8937e1ed6":"hermes","session-52ff57ce-4988-5ea1-a661-3e7043b2fdad":"hermes","session-58e151b3-b449-5e22-8a06-eafe28c58add":"hermes","session-3d666971-57b8-5a7b-94e6-a7bf1769e6a3":"hermes","session-3a310b51-c60b-5742-b509-484f10b8a7bb":"hermes","session-ce15fd41-58c6-5c78-97ae-53f593790a32":"hermes","session-31ec8108-f6ff-548c-a1dd-a41f17b82e94":"hermes","session-4e1ab413-7261-59eb-9d59-7a1442f612a3":"hermes","session-5defe531-a2f8-5a33-8f77-c3844e410f32":"hermes","session-791f3ed1-6444-5e71-8b20-7e1f05a31dbe":"hermes","session-873158aa-6a32-5d02-84d7-8ac696dad178":"hermes","session-c9133f6b-bc31-5a61-93ea-c883b8381f0d":"hermes","session-ef099de2-6122-52f3-9235-2732efd82e7c":"hermes","session-3ae61540-b1bc-5508-bc06-7177cb97766a":"hermes","session-06da1fa4-90c0-5011-9808-cd5c4e4c4201":"hermes","session-b123e392-e98e-517c-9bae-476224fa4a25":"hermes","session-3ac0915a-9cf5-5edd-be4f-84e3651ef82e":"hermes","session-34f9c65d-e2c9-543b-962d-166c23f172ce":"hermes","session-5b433a0e-14aa-55c4-9d9e-63f7f06f31a9":"hermes","session-7dfd5fd5-c009-5969-9835-3e961aae600b":"hermes","session-fe723c13-23f8-5c28-b7e2-23a360ccbdf6":"hermes","session-a47458b0-18ef-584b-8730-63888deb954a":"hermes","session-5840ec22-10ef-5b96-b894-028f80469c86":"hermes","session-d5220008-bcc8-5fc8-88ef-26a9588f36fc":"hermes","session-61047fe4-ed27-582b-8c5f-c023160738f7":"hermes","session-d8b5418f-868d-5cda-bd1d-5d53c0147479":"hermes","session-721617fe-4eca-57f7-aa1d-21fb8c719b57":"hermes","session-1d9b917a-c24c-5cfa-9143-2132b61fd259":"hermes","session-4a74fe00-92aa-5d53-ad67-e7aa8d12991f":"hermes","session-af6f9c22-4265-5481-97b9-85c7a6535178":"hermes","session-4f666104-742c-530e-a110-45c024198032":"hermes","session-91aee6d3-8393-5fe3-bb2c-d04ada01637f":"hermes","session-34dcb0c5-a7fc-5864-b964-0ed6c7e5c46e":"hermes","session-1538d1d0-807f-556a-8dbd-7ec0cbe0fea5":"hermes","session-fa0608ac-4f8c-5df7-b520-61f160046502":"hermes","session-13bf3ab9-cb99-5292-8754-1d6a9dd73d6e":"hermes","session-c459dc1b-b907-5706-90de-e308a816549e":"hermes","session-c2392b65-cb0a-5e4b-b030-c384b9418eab":"hermes","session-20fb8e27-13ac-592e-b918-ae18146ddd66":"hermes","session-5be32688-4f7b-53e2-8bf4-99bcfb48acb8":"hermes","session-31429b3d-aeab-5c26-89c3-59ddeb5f89a1":"hermes","session-f8baca18-6d5d-50d0-9497-3b44cb05fb0b":"hermes","session-b6654acc-0dee-552f-b91c-2a84e8d20b51":"hermes","session-6b540d07-f471-5dfc-a71c-3362f9de716f":"hermes","session-831b1cdb-ebd3-5b2e-8591-83469d401e76":"hermes","session-4e000221-fc49-5841-aa9c-0eff053b0fa9":"hermes","session-e5cdf884-da47-5bf6-889b-8caefe5ae752":"hermes","session-c327af70-9ae7-565b-bc30-62b34016acbe":"hermes","session-811bf045-96ad-5791-803b-198890a713a1":"hermes","session-ef5cd5f3-9343-587b-b776-db1b547e32e3":"hermes","session-37c87f56-b6a6-5c9d-9e52-885bde45da2d":"hermes","session-74bedb83-74d9-575b-9a96-3151b3a0ad13":"hermes","session-3c5ad18d-5b38-5c7a-8cfe-f2c00fde2a8e":"hermes","session-eb33366b-9123-5dc0-8056-8be89bf5fdb2":"hermes","session-3794fe6d-a900-55c2-8095-614f0a15763d":"hermes","session-02c0c800-1f02-5971-af18-ab4d50852d47":"hermes","session-20db14f6-3784-50ee-8cd9-8c54e305224d":"hermes","session-59affa8c-8b34-5dbb-bb58-b93d0dda3ecf":"hermes","session-e85a8450-65af-5d4b-9a49-703f1f677cc7":"hermes","session-39c0ecee-f34e-51f6-b2fb-74f2ae576dfc":"hermes","session-65a98c5c-c6d8-5b1c-8998-33999164fa8d":"hermes","session-9e61be69-76c8-5285-b88c-30fca2fcfdad":"hermes","session-b37bfa36-72fa-5967-8b80-8ef162492c6f":"hermes","session-7988eb49-589a-5d46-af26-e38c6234b19a":"hermes","session-53182ab6-26bc-57db-a8ba-e1a09be10663":"hermes","session-3bccf514-ecd4-5879-8ee5-ffe737b85702":"hermes","session-5801f24a-3670-5308-b19a-8c26aa8c7176":"hermes","session-cd12abc2-9811-5811-b12b-3c68ec4f4be3":"hermes","session-6466b8c3-f28d-569b-8ac8-8a348675956c":"hermes","session-d85b4668-c539-5a80-9a4f-d555dbc4496f":"hermes","session-7e2cd406-e769-5644-88d9-276011faf2d1":"hermes","session-5e6dbcb0-9127-51dd-b122-e87b446e722b":"hermes","session-0e1fa365-c84b-5ed7-9e7d-2eebe3891684":"hermes","session-564a33a8-6c15-522e-946c-8203d3b505de":"hermes","session-34006679-0f58-5e77-9705-5a4575ad290d":"hermes","session-a7de4c6d-901e-552e-8a30-71367b2a80f9":"hermes","session-05acba99-14f4-5077-b3b8-3762afb0cf40":"hermes","session-7cf2756c-e6fd-5a0b-88a1-adac6fe6af4c":"hermes","session-d7849c34-b9bd-5899-be9f-4c4d5dfe19a9":"hermes","session-7f2ca1a5-0290-5fa9-93d2-6585633b0231":"hermes","session-7b1c6f11-340a-5e6d-86b5-b373855d4661":"hermes","session-399e98be-9907-5b84-aef1-caf3c4dfd549":"hermes","session-d64e0e13-7667-5aa2-a5d0-45e7fa731e68":"hermes","session-dbff429d-0548-535f-8263-3e128c4136c1":"hermes","session-8e05b6dc-5b2a-53a3-add6-27756c743b7b":"hermes","session-ecce4775-5001-5e82-8edc-0899d6a1767c":"hermes","session-b3d2d385-ee9f-5c53-b907-0185420a30f8":"hermes","session-d5f3e616-58d4-54f6-b1ba-6788f982c5a7":"hermes","session-7af9efe0-4b1e-5ac0-a661-1a893c0c9966":"hermes","session-d0943392-bddf-5c11-89c0-d61addf6ce50":"hermes","session-a2c3d698-83e8-5aa9-85c5-5257c1f49eda":"hermes","session-624f36cc-df8c-5e09-9f52-d63022d42e1b":"hermes","session-a5de7555-d38a-5da4-bf1f-98ceaa1c3ec3":"hermes","session-b5b5a5e8-dc04-5c18-88bf-e0e7344e43b1":"hermes","session-95444acd-d4b5-5964-a174-1ec8d1be8365":"hermes","session-9b3463e1-fc89-53e2-8b9f-f21a1114d20a":"hermes","session-28f03668-615f-5c04-b3cb-e0de027a87d0":"hermes","session-6d5e7cb5-3e4e-56d1-9c5a-bab0545a43fc":"hermes","session-a0a1d57e-19ae-534b-b8f8-b212bf33903f":"hermes","session-3b33236a-ecc4-5134-9dbe-71e670e5b41f":"hermes","session-48cb0033-bf32-5dfb-a6e5-411cd49b6086":"hermes","session-6c7ba6d2-b6f5-52db-8141-5f2c89778ce8":"hermes","session-550e5171-f13b-59a0-8c84-3e5a300028e0":"hermes","session-43071045-b43f-53ee-b6ce-1af0a2cbd381":"hermes","session-653a6a81-d9cd-5178-8023-ceb86d9bf397":"hermes","session-450a5a37-f236-5248-86c0-1a7d0299e437":"hermes","session-4921fe42-bece-53b0-b0e1-12227c1f28ba":"hermes","session-97c2b102-8529-5550-97a4-7e5ece9a1091":"hermes","session-4ec4a3fa-5b32-5ecb-8af2-43666b893863":"hermes","session-67158137-c3df-50b2-89c3-8f6472ee2864":"hermes","session-18482e72-57b8-5ecb-9793-db47130d28f0":"hermes","session-e15376f5-b42e-523c-9fa1-2f13ea18acb6":"hermes","session-c58fd7cc-ecf5-5e3b-a723-d1b60e17ac23":"hermes","session-a5ebfacf-07b1-5e22-a693-c0e36259534e":"hermes","session-630c38ba-b861-586c-b768-217dabe100ec":"hermes","session-aa5f6bdc-d437-52c0-9624-b43662a6e294":"hermes","session-b6136628-e02f-584e-b0ec-83acc44714be":"hermes","session-96be83c3-b5d9-5ad4-8fa0-a6f398f69e7a":"hermes","session-80f96863-2845-5314-a7f7-3460eeddd516":"hermes","session-a1750d00-32d9-5219-ac6b-932f719f1e1a":"hermes","session-37b847e5-be68-5366-a455-2f8801cb8af9":"hermes","session-e2084732-ed70-572e-b61a-490e0a706471":"hermes","session-840ead8f-cf33-52a8-afc7-0c70f9ca1590":"hermes","session-7c125d7a-fc74-5aaf-ad97-4fee6fbd7d48":"hermes","session-58cf555a-dc9b-5b40-b496-bee2719936b7":"hermes","session-40317456-0f78-50c7-bf26-66f897ba4aac":"hermes","session-4a0f6a16-4f89-5120-b320-3bc73fd1fd1e":"hermes","session-f56e306f-1697-5868-90ec-bd3a70374d43":"hermes","session-accfa1c2-a247-5fad-b668-71ffae558ba5":"hermes","session-4ee92d5d-c11b-5326-9c5f-b29037076fdf":"hermes","session-f28b748f-79a8-520b-b1d7-40b2a22ebecc":"hermes","session-b6e781ec-518c-50c6-af7a-7c782117a67e":"hermes","session-ad77374d-4ffb-528a-b808-a13bb315dd98":"hermes","session-cdae522b-c2bf-58e3-adaa-fc78769ab608":"hermes","session-bb22d2ee-0457-50f6-8803-a03707de44f6":"hermes","session-0b8d314b-6c65-5beb-9c16-f540a9c15039":"hermes","session-651da161-9c1c-5c70-9b24-03e786f70c61":"hermes","session-1896de8d-1c73-50c2-91bf-cdfbe5c5c848":"hermes","session-39414323-08c6-59f1-9d40-defc4db5be4a":"hermes","session-daa9dfd9-ca31-5f56-ba16-817dc0317e0d":"hermes","session-483e30a2-efa7-5bc3-b5ee-1b7320c0bacb":"hermes","session-5d19927f-0adf-5dd2-99f0-d2dbaadf1235":"hermes","session-b26a55f8-3835-511c-a30e-8b00bae752ee":"hermes","session-26db7122-fcb8-50b2-8aaa-bb52fd3efe13":"hermes","session-a5c0dba3-8d15-5dcd-8ab7-805cf73b855e":"hermes","session-42848ad4-2e03-5b90-a2c1-d555100f90ee":"hermes","session-50fcbb0c-434c-5e13-90a7-912ae7ebab49":"hermes","session-c1759dc8-7897-5d5f-9490-82e81ea3c1af":"hermes","session-cd671e47-5d00-5554-9c61-2d39a0c0e7a5":"hermes","session-9c9cbf6e-0cb7-5be6-9586-29f8b8e89ec4":"hermes","session-11bf78dd-ab54-5487-803b-00269b98a00e":"hermes","session-5ce90a69-5bb9-5432-bc25-620e4ad34dd0":"hermes","session-9a0ab36c-81ce-5b38-a57c-96b8652a6fa2":"hermes","session-8af794fa-fc01-5c51-b0c9-56e5fc332526":"hermes","session-f89efe0d-c89b-57fb-8569-1b499968feb1":"hermes","session-ba9de922-17f6-53be-a57a-4c682f8ace78":"hermes","session-685245ae-3372-525b-834d-6c3839c0fe51":"hermes","session-b4be0ad2-1b82-5b51-a463-3c47e5bfc085":"hermes","session-13140556-f284-5c3f-ae0c-23716c9fdcc0":"hermes","session-5ce06b25-0839-50a4-b8df-316227cbebb3":"hermes","session-c64d511e-92f6-5124-814f-d0930a39d851":"hermes","session-5e9b85dd-8c83-50aa-b379-26675f6f8e35":"hermes","session-7396b6cb-5422-569f-80c1-49b2453cfaa5":"hermes","session-f527af6c-11b9-5c8e-bc73-1cc998d53e11":"hermes","session-1027c0a3-6d28-5e1b-a3e4-fa8040e7b0ad":"hermes","session-d0bff7a4-ff70-58f3-967f-fb9c2bad2301":"hermes","session-d7f3b485-a538-58da-ba1d-c00a766250cc":"hermes","session-06dfe5e5-ec0d-517d-ab6e-19512cf95674":"hermes","session-6e74c64d-815c-513d-81b3-80e98583e5b4":"hermes","session-b7d83ffe-b988-5ea3-b4f2-e06dd4ffbc02":"hermes","session-ce24ec94-554f-5df6-b57b-9bc9eb39d695":"hermes","session-a27e62e5-be88-58db-a50f-cc59347bb09a":"hermes","session-23a0e740-05b6-5b54-9d7f-75b627ca3c3d":"hermes","session-68a35701-e313-536d-950c-4e129209d120":"hermes","session-b7b45be5-698b-55c4-a45a-30d4c2669621":"hermes","session-8db82826-7e22-5cf9-897a-f0a6e209ffc0":"hermes","session-eb03fc08-fd47-5d38-9a8d-2e2e806fa74c":"hermes","session-4b217fda-c51d-560f-bb53-4a91cae62f78":"hermes","session-35b2fcff-8c83-5975-b88a-c518e9c6fe47":"hermes","session-b9476d2c-a931-5688-a6ca-6eab4b3b4894":"hermes","session-17c4953b-d97c-5595-a93b-1a2b4e72dcea":"hermes","session-6a00efed-66f2-5d1d-b280-ef0dd11daf4f":"hermes","session-bb940ff5-49ac-53e3-b697-207ca740d6a8":"hermes","session-9742c995-72eb-5695-b46d-1af5b3e7f4bd":"hermes","session-f47fb443-1180-55a1-bbd8-e546d0a85596":"hermes","session-874ad5fc-bd90-560a-bd14-16e07a36eb85":"hermes","session-7ce2e418-8279-50ca-9f42-1fcfd6413b5c":"hermes","session-550bcc4d-d66a-54d2-bbb6-514df3f72cc6":"hermes","session-7d1df8bf-fb33-5a80-a89a-db77e0a47d03":"hermes","session-7425c6e2-a7ed-5cc6-bdb3-4f693113bec1":"hermes","session-b0e98c88-862e-5b67-88ab-1702d3a26f37":"hermes","session-12e88666-2588-575f-8ae2-3aab4dca9064":"hermes","session-4b2b67d7-8b30-5571-8be1-13d1d095775a":"hermes","session-462cd32d-5abe-5c03-8c47-e0255b17bb5e":"hermes","session-75088baf-ba23-5602-a103-e6eadaa51757":"hermes","session-96fa4cab-d430-5de1-9e4a-4a187c5daa77":"hermes","session-0f99ce1d-0a09-5458-8c26-3b08f9bea00f":"hermes","session-2de4f678-c3d4-594d-b17c-1a24c6a8eb6a":"hermes","session-03507707-f167-5d12-b3ae-772643202d82":"hermes","session-167bf602-1b5f-5fe8-b64a-690bf3e92383":"hermes","session-af2b0646-4159-54ee-851a-495eede62944":"hermes","session-11b21e22-02e5-56b7-8acb-feacd4a37ac9":"hermes","session-8601a843-87f2-5eb3-bdcf-da8bf2a28edf":"hermes","session-97cac288-864a-54f5-a7f1-97ab01c57a92":"hermes","session-84520557-0222-5d34-b575-423a4b506880":"hermes","session-e6065aef-2e8b-5c5b-a26c-016774ec7d78":"hermes","session-d753531a-859a-56cc-9fa4-3aae4e4e8d65":"hermes","session-845fd03e-74cf-54ff-a9f8-ba6bb7cef062":"hermes","session-8e8c95e3-e8f4-5e39-886a-53265bc03cd6":"hermes","session-fbfbed24-7e2a-59d0-8981-ce6b3b604ab1":"hermes","session-867bcb48-a093-506a-9c80-8acb0cb865cc":"hermes","session-4a5faaf3-8224-5063-8e1d-0c7d020a83d2":"hermes","session-03cb8bf5-46dd-50cd-a2b3-98c6f44e6bfc":"hermes","session-b82ed579-b023-55d5-b260-ce7f9da830ce":"hermes","session-fd5e63cf-14cb-5636-9a93-c1b8a1619cd7":"hermes","session-c2ad9ffc-0d83-51d5-92d4-1898f00ab857":"hermes","session-60b99dce-c386-5f5c-8956-86af4136f530":"hermes","session-c58c59fd-cb9b-5f29-b384-8578bb90b4a9":"hermes","session-dfba9141-500f-5fad-a232-85c0979551b2":"hermes","session-9e94cc7c-c9a8-5dff-8151-89d936d2b853":"hermes","session-4e80e7e6-21ba-5255-be97-e4d0016d22ac":"hermes","session-e55d2cc1-adaf-5577-b3fc-2122c140594c":"hermes","session-383a6248-02f0-560a-9aed-cb4d19eb9468":"hermes","session-42fa27b0-5171-5245-b498-381866942321":"hermes","session-92198247-fb5a-513c-914c-a1d7c28c4f23":"hermes","session-483e55e4-f34e-560e-bd86-ca7115cfb79f":"hermes","session-1c61773f-653a-5d19-a478-e8b679c617b7":"hermes","session-9decf90d-983a-56bc-9eaf-2e50412e26af":"hermes","session-2303409d-5e5c-5842-a7a7-20b024756af3":"hermes","session-fa97d9b9-58c3-595c-8b59-458c07355194":"hermes","session-ebd67525-a044-5624-846c-4e03666cf55f":"hermes","session-d18a6d41-1724-5c29-9144-9acd4694dc5e":"hermes","session-11902282-3425-54e2-a969-cb60ef69bb3f":"hermes","session-635a8055-a41c-5b52-b03d-706f96dd215b":"hermes","session-b3fcb7a4-12d0-5ce7-9b40-884761f5f6ea":"hermes","session-0162414e-86be-543a-9eb2-5f88c6b5738e":"hermes","session-65199950-1ac5-54de-9a05-d5cb7fa30819":"hermes","session-a2a79676-c738-592f-a009-b5369cef81d6":"hermes","session-d4c1ca57-d846-5905-83bc-922bba56923d":"hermes","session-b1a14b19-3e49-5663-b2da-7d498ceb700e":"hermes","session-97c150af-71b2-5f63-8e1a-cb9b1cd61fd0":"hermes","session-9c2cf47c-daa2-541a-9e91-3a8c7e0e52df":"hermes","session-5be1dd13-4478-54d8-b14b-35714f19b513":"hermes","session-d842a50c-24a9-5178-828f-1e7b1a596aca":"hermes","session-b0362655-f616-519f-acb8-fa414f0dee35":"hermes","session-35b55c8c-6931-5c5a-ae8a-37151d456ea2":"hermes","session-09c438c5-d7ff-50dd-aa89-d8a70d49aa89":"hermes","session-b5f97c5f-cb92-5329-9940-96459d95522e":"hermes","session-a1c5825b-ff78-5035-98e8-9fffa98f42b8":"hermes","session-c3501cc8-d407-5e59-b871-362580658900":"hermes","session-bb30993f-4dcc-539b-9095-40a8549bcae3":"hermes","session-577873ab-a867-5b44-bcd7-6f7f6ab8ee71":"hermes","session-b16d6a39-ea09-50ad-83e8-47329caef701":"hermes","session-2ac42281-9250-5284-ae0a-9f25ad9330d2":"hermes","session-2dd46cb6-a4e0-5b71-ab5a-49131a322706":"hermes","session-22edf502-6d3f-5c3d-9e20-9a6c24f94b32":"hermes","session-2e8e5b5f-595c-5b2c-bd68-aacf42258f1b":"hermes","session-bd8add64-2586-5a0d-8ea1-2ab0b718abc2":"hermes","session-bc395e43-a103-58d4-ba54-5f4e513e33f5":"hermes","session-f94507f3-5c88-53ad-90e8-86daee164d0a":"hermes","session-b7b53d13-e886-5eb6-b365-cd401a2517ea":"hermes","session-a836db11-a8d0-5570-bc0f-17214a69ecd6":"hermes","session-48d94ee6-0ed0-5b6a-a689-2512534b9828":"hermes","session-da8d1938-e861-549f-b0fe-6c0ebc3e041d":"hermes","session-3822695c-4b94-559e-be66-e5a8a5cbdc8e":"hermes","session-cc74c6fc-0358-571a-9585-011ec2d6d8a0":"hermes","session-d6957cea-87ac-545b-ab78-ae908fb3bc28":"hermes","session-d280b84d-4f88-5a2c-81ba-70a8cbd1cb95":"hermes","session-46083422-e69a-523d-b6ef-177b5551a700":"hermes","session-715ca621-d9c3-586a-8390-2bf8c533f6ed":"hermes","session-5cdc6012-338e-5d63-a5b6-b7b0bf2d4ae5":"hermes","session-02abed55-0d38-5cab-8ccf-8fdfdaf47c88":"hermes","session-606a9c0f-87bb-5dc6-a02a-51b80358437d":"hermes","session-9ed2d720-c1d5-569f-86cd-62a433645970":"hermes","session-bad2bd4a-b5f2-5323-ae9e-8950741a4d83":"hermes","session-d664d895-4f9c-57fc-a728-037ed388fe5b":"hermes","session-5bd88291-a06f-5552-8082-84e084d9aa49":"hermes","session-e82c479e-e2f4-5e25-b9d5-458555e46d6e":"hermes","session-1c41a372-7476-5772-819f-acb888082714":"hermes","session-79a5dc57-bb3f-53ac-8f80-4d6e891f1b04":"hermes","session-5039002b-9125-532e-bba5-835efd9f6ad4":"hermes","session-63af0db8-bf2c-51d4-a939-54171c6258cc":"hermes","session-f51c3985-c74c-5cb6-9471-f867470941c7":"hermes","session-380ea25d-63b8-5555-a3ed-e8f78354ddaa":"hermes","session-f9ac7a0c-d189-57ae-a432-4cf7691ccd27":"hermes","session-1aa38996-4b3e-5e6f-980f-5e52d77263d5":"hermes","session-82ace2d5-6411-59ed-83d4-9cbf74c3cbd9":"hermes","session-7517cb4b-e4aa-5715-824f-d852b44a422f":"hermes","session-ec201f5f-0b0b-59b4-a6f9-dea08e4d6ff8":"hermes","session-df47cd9c-b9d3-5ced-a589-b1b1db3fbf2c":"hermes","session-1ae72990-7e79-5187-bb6c-30625840b186":"hermes","session-93767814-bd6d-5b3d-b1dd-6091b1e7a593":"hermes","session-ef29b293-c110-554e-9cf0-f3bd3975e275":"hermes","session-efda9563-572a-57fe-bcf7-af18a1b9d705":"hermes","session-8e29cfb7-e588-599b-b845-b48c7477afee":"hermes","session-8aeb68b6-cbec-5e8f-8600-4f974dc244b5":"hermes","session-85819609-936e-589f-ac84-7d4e030457a2":"hermes","session-ff7df1d6-1e99-575a-b995-360cf5167174":"hermes","session-ea4f780a-9461-5350-9234-ad1c26d0688c":"hermes","session-172dd9e5-6b4a-5233-a3cd-d2055865578b":"hermes","session-b1335d14-66e3-5b2f-bef4-79d4946a9f50":"hermes","session-ef50d53c-2071-5fa9-b2c2-d187acfc1b0e":"hermes","session-2ebb62ec-0a20-51ed-ab54-6af80eae8e91":"hermes","session-403d92db-077d-50e3-9fc4-7cf063a7cb1f":"hermes","session-a9ad436d-b0c0-5799-af2f-14732faff31c":"hermes","session-c81a9197-c4fa-5cdf-8f06-4a5022e14248":"hermes","session-4865ef43-a322-5fa5-8751-81fa100bcfb8":"hermes","session-bd105e79-38cc-5dc5-a656-ca7b3014c2df":"hermes","session-f0e23984-2d01-56df-ad01-aaee89df81ce":"hermes","session-a2c717ac-a000-5ff4-a2a7-01d4327e48bd":"hermes","session-64095c5b-d5a9-545e-a4df-a01bd781be2a":"hermes","session-a4647199-0663-555d-81bf-49528e99e19d":"hermes","session-09f6099e-63ee-5ff0-805c-7fcaa9d67543":"hermes","session-b9cf38a3-f363-518a-aeaa-bc5ecf3775b7":"hermes","session-02d9fa96-3d6e-5a10-989a-5a1be777f41c":"hermes","session-49cdaea0-9578-5546-a78d-32a93e21399f":"hermes","session-598df5a2-f956-5e42-92ff-5da014ca97fa":"hermes","session-4ce4ddab-bf12-59e9-bcfe-cd908eb45219":"hermes","session-22e6b69f-ac01-5719-b2a3-cbf9e1ccc67d":"hermes","session-27eec217-dd84-5823-be7e-f087ad69d1d6":"hermes","session-87e48371-fcde-55f2-ae69-f1f718caa6a0":"hermes","session-0e319af8-f850-5622-a739-e8915d148c70":"hermes","session-f110f7a2-1a01-5058-afd3-cfb583bbcb4c":"hermes","session-d57c1d0f-c073-518e-9127-078df685eb3b":"hermes","session-1aad580c-782e-5580-93a5-0d71407a7ef4":"hermes","session-3039bb43-8e79-5bb9-879b-77d908ffb39b":"hermes","session-fffb663b-7c8b-5703-885b-50644b785508":"hermes","session-b5d12b88-32aa-5cac-a944-42d48d28545b":"hermes","session-9c9caed9-bef8-5525-9cba-160ef0c99545":"hermes","session-1d22ff7f-e1af-526b-97e5-03c4722e02b3":"hermes","session-b649e2a2-8254-55cb-b13c-a2e93d47c0bb":"hermes","session-02221a17-6421-5b47-9667-4076bbe7dec5":"hermes","session-a021b047-9790-58bb-9717-422993dce956":"hermes","session-ac20c917-0dbb-5e88-9d03-8c070b821288":"hermes","session-47c9bb51-5837-57ad-a24a-43fe5ab0b01d":"hermes","session-78312783-0dfa-5207-8c45-b2ad15c0b701":"hermes","session-572ce248-5a6e-5fe0-a6c2-b988589e61d8":"hermes","session-36df7865-4015-56ef-a397-b8bd9aa6082f":"hermes","session-b331227c-950a-5300-9d4c-8bbf1531e4df":"hermes","session-19352416-df5d-5a64-8f77-79155fa46221":"hermes","session-a6f0606b-ed0a-56f7-bf49-549c23f4e607":"hermes","session-4c27cf0a-bf01-5c87-877b-d07d1cbab108":"hermes","session-40431d88-74f2-5f70-8b80-a8b50eb08d5c":"hermes","session-7787adac-9232-5878-a141-1cc137e0dfef":"hermes","session-01de9bd8-79fb-5c66-bd07-d81de4c398e6":"hermes","session-23ed7e1f-53d9-52a6-ad03-e14cf4af41f9":"hermes","session-16999373-3d24-5f42-92c3-1b54fef988fd":"hermes","session-bca08656-3a3d-574a-b7f0-f82e13b1a4f4":"hermes","session-2a32439a-24e0-57d1-beaf-3caf4ed38f8c":"hermes","session-e2b5e0f0-a69b-5fac-a6dc-87ae72b4e444":"hermes","session-8639b8c5-0ec2-5daf-ba8f-01df9528146c":"hermes","session-ec86014e-ef1c-50a4-89a4-578c516daf21":"hermes","session-ddecbeaa-d7bf-5e6e-abb9-1d10fc6d8498":"hermes","session-65c6d1aa-6a75-5e25-924d-db4360c77521":"hermes","session-6ae083e9-43b5-5bb0-9e35-40af5196598e":"hermes","session-f914ef84-c7b4-522f-819c-1e2a2ac8b0da":"hermes","session-e600b224-8a73-58a2-9b2a-92dd126348a0":"hermes","session-6b5928e0-d514-5b17-9283-7d0f55056708":"hermes","session-8d2848b2-1c77-5e3e-8151-924dd240edbd":"hermes","session-2f424d70-ac8a-5fba-8e93-f89f88de3993":"hermes","session-5faeb182-9804-5a9f-a744-e8c254eaacda":"hermes","session-f44b5d15-3c63-5984-90e7-619dd6bfa0b8":"hermes","session-d22ac368-f510-51ac-baab-3d69efe810d2":"hermes","session-2b2209fb-1612-597a-8ae8-542ca4521154":"hermes","session-faa7f3dd-fdce-50ae-931e-37046f2c5913":"hermes","session-7e7e2436-7f9e-550b-a42d-143d632ad25e":"hermes","session-16331455-080c-5cdc-944c-311105363da2":"hermes","session-b446df67-7aa5-5404-a573-dae4187483a1":"hermes","session-1541d63d-7b1c-5891-863f-85df66f6c1f0":"hermes","session-f0cbc3e5-e631-5c54-8b7d-fcc03ac3e4c7":"hermes","session-c17cf2fb-cbf3-596d-b37a-d8f55aa61d42":"hermes","session-d36c0d90-aec1-5385-832a-2d6af6ded666":"hermes","session-9c46430e-735f-5467-a021-6ba2ea1c1d7e":"hermes","session-6822c862-4f7a-5546-876a-829c55611e95":"hermes","session-a6961326-f8f7-5b2f-838d-1e23c16cc45c":"hermes","session-c9756756-bae3-5165-af21-4d09b87e7c93":"hermes","session-65dda8cb-5aee-59d9-a449-8ca914bda8e8":"hermes","session-1c411044-90ed-52c3-aaae-1bb8ab22928d":"hermes","session-f67478f0-e3b7-5a39-92c0-22744bd26ef1":"hermes","session-2f75ae63-a92e-59b8-bd13-44948a9c7ec5":"hermes","session-24bb9ab4-b575-554a-8086-8c92a87395f0":"hermes","session-49f76529-f158-51c2-a4c1-dbef3bc5add6":"hermes","session-a51f22a4-7292-5ac6-a813-37ba9aecc6d5":"hermes","session-20d87843-4058-586d-8a46-8f4a03d6d901":"hermes","session-51dd3a9a-2a28-50cd-8b4e-3ca94ada536c":"hermes","session-17dd4b9d-92a3-5ad3-84a5-2f9d32cff05e":"hermes","session-524b1b95-ad8a-5fbb-849b-dddbeb29316d":"hermes","session-f12b043f-7d13-55bf-91fa-2ffdae65515a":"hermes","session-72f63ba0-e164-551b-939b-9f88b6b76785":"hermes","session-e6b7f4e3-65b7-57e9-9b6f-26e93a2440e9":"hermes","session-cb54e2e3-dde3-54b0-ada2-2bc1c6f0d0ad":"hermes","session-395e760d-1f8e-58ab-8e7b-406b64865feb":"hermes","session-57632f2e-5bac-5294-8d2f-198697200e54":"hermes","session-39709783-dcfb-5fc9-9d61-d7e6143a4ae2":"hermes","session-0807e356-53d9-51d8-89d8-36e91507d85a":"hermes","session-324731bf-6163-50cd-ab72-6ffc0fc7c91e":"hermes","session-30da853a-32a1-5d90-9e3d-52bed24d4bd0":"hermes","session-b8dd6b38-6179-5145-bbb5-83a2af8afe4f":"hermes","session-7353bb97-af43-5c62-aa96-672fc2ff8b3e":"hermes","session-b7b2af66-93a6-5f51-b915-75833bfd613b":"hermes","session-822675cf-a4b3-542a-968a-3bd14226ff46":"hermes","session-a3737be0-ebec-5784-a7c9-85eb7873c588":"hermes","session-7181e35a-f76b-5f50-9cbe-fbd30a0665e5":"hermes","session-9979eeec-17fa-5711-95f2-5245d5060661":"hermes","session-5b308f4f-299a-5304-a4ce-da5927b63c74":"hermes","session-b76fdfdf-2d5f-5f80-91dc-7c3963bc04a8":"hermes","session-0c2637bf-b110-5eb4-92e4-2a883e9f719d":"hermes","session-a70bc273-dadd-5c34-9c3f-af4589e38652":"hermes","session-0a3f2866-c07a-53a7-b857-c727a5b0d8ec":"hermes","session-3dcaad7e-cbcc-5356-a8da-e8561e3b6fc0":"hermes","session-f8d14ef0-05f7-5de5-b1cc-684a5a4c58dd":"hermes","session-e3b6fdda-9e83-5deb-8038-e16faa20e9e2":"hermes","session-ffe72748-649d-558d-bb54-eacfa57da3b0":"hermes","session-c2773c48-61bd-5f0c-92a3-acd067886c1a":"hermes","session-f5d3c037-271a-5345-92a1-5165315944f8":"hermes","session-5c87908a-3ad8-58cc-bbe1-48c30233ffa6":"hermes","session-b8f053a8-902b-5fcc-aa61-76cc233ca9e8":"hermes","session-dbaf475f-b9a7-5225-814b-ad8508fbbfdd":"hermes","session-f965af4f-7e98-5bf4-a786-0a73d5cf59cd":"hermes","session-c3cee008-c08e-5e6b-8ac9-ae96f5bed963":"hermes","session-2ad2baf1-439b-56eb-a4c7-77c2e270dc6e":"hermes","session-b8bbfeb6-08cf-5f0c-867b-95512b44b56b":"hermes","session-f128483f-f3a9-5faa-a880-2b529997b480":"hermes","session-355f11d9-2795-56b2-b81d-514f3ac2ade1":"hermes","session-9cc8f69e-24bc-5a19-9144-7ccc91ede619":"hermes","session-55b0616c-0b4c-5c45-8dd7-b4e66a8a4bab":"hermes","session-6bc513fe-4aa0-566f-bfbe-5941559905ae":"hermes","session-943ef22a-5533-5047-a79b-138f5d4960c8":"hermes","session-5a0ae3e1-3443-566e-b51e-cfcbc2bc3c7d":"hermes","session-28eb2462-0070-5f5c-acae-b5b86a640b40":"hermes","session-a764fe35-21dd-5e32-ae03-8f9ff9af4a4e":"hermes","session-e0683a04-6d8c-5196-bfb4-ba511b33be9e":"hermes","session-db52d166-5da9-53e7-8d00-675a948a7743":"hermes","session-fd13c7bc-005f-5359-8aa1-a38af24381b4":"hermes","session-1785d788-757f-5ee1-ac67-9d4f1a05212c":"hermes","session-ea5641f7-75a8-5f24-920a-1360aeec6b8c":"hermes","session-816b4d11-ed90-5a2a-a00c-973bfdb681dc":"hermes","session-7e974f27-6cb5-5c96-808a-8dd3fccbcaf3":"hermes","session-92f8d54d-f063-55d1-aa8d-eb232e4258f3":"hermes","session-ecda63e3-4c38-552e-9ad1-b6b9fca01884":"hermes","session-d68e3b6e-e8f4-59b2-ab3c-15b028a1450d":"hermes","session-ffb13b1f-0b16-5bee-872c-ca3fc866733b":"hermes","session-026ee81e-b391-543d-9128-ae3f83f9aaf2":"hermes","session-67038916-174e-58c6-b10c-0a388a27ea8f":"hermes","session-87549d72-db48-57ec-a37d-28d07ddcb3d6":"hermes","session-7183b3ec-d42b-51b4-a462-429567d9cf85":"hermes","session-bc0faa89-863e-5a51-9579-7f7c9f204f43":"hermes","session-dcf8089d-7e84-5e9a-8e16-73211e2d5ad5":"hermes","session-15490ea4-24bb-5931-b1c6-e39c70392ed1":"hermes","session-8a111027-0c23-5655-af2b-46dfb7ea138f":"hermes","session-cde25e93-e5e1-5dbe-8ae9-13df4be978ad":"hermes","session-3657c28d-e0cf-5bd2-a8e6-39e784eaad63":"hermes","session-d4373f70-a526-5d39-98bd-39f824920c21":"hermes","session-0cd31692-219f-5490-b017-8158b1085266":"hermes","session-9c7bd99c-e987-584a-b91f-924f4edcfc2f":"hermes","session-e0893352-b290-510b-84f5-6642fa31c282":"hermes","session-40a54aa7-5a97-5e57-a081-bddd22b30bde":"hermes","session-64034619-f3f2-5a89-aa23-8466b3da6e83":"hermes","session-8f983321-1593-556d-aec1-0bbc29223221":"hermes","session-0c867609-a376-5e0d-aa9b-cbb9131d4aa2":"hermes","session-06887425-d4bc-52ba-9db7-a26f3067a3f2":"hermes","session-9087fd9b-361e-534f-8669-c2a3a8c6eee0":"hermes","session-92920d08-b92c-58f7-ae46-bd85ad93a992":"hermes","session-ac2b07be-3f4b-5c7f-a2e8-c2109bd139c2":"hermes","session-7babf346-08d5-53ea-9894-3110b9d2cfd9":"hermes","session-ebe2f65f-2e7b-58b6-a59d-147dca39cdf5":"hermes"};
    const labels: Record<string, string> = {running:'执行中',queued:'已排队',todo:'待办',backlog:'待规划',done:'已完成',succeeded:'已完成',failed:'失败',cancelled:'已取消',blocked:'等待恢复',pending:'待发送',sent:'已送达',accepted:'已接收',watching:'跟踪中',waiting:'等待执行',retry:'重试中',unknown:'待确认',uncertain:'待确认',skipped:'未关联',idle:'空闲',paused:'已暂停',dispatching:'安排中',dispatched:'已安排',enabled:'已启用',disabled:'已停用',online:'在线',offline:'离线',managed:'系统管理',exhausted:'次数用完',delivered:'已送达',timeout:'超时'};
    const text = (value: unknown): string => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value) as string;
    function list<T>(value: readonly T[] | null | undefined): T[];
    function list<T = unknown>(value: unknown): T[];
    function list(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
    const status = (value?: string): string => tr(labels[value as string] || (value as string) || '未知');
    const stamp = (value: unknown): string => { if (value == null || value === '') return '—'; const date = new Date(value as string | number); return Number.isNaN(date.getTime()) ? text(value) : date.toLocaleString(activeLocale, {hour12:false}); };
    const last = <T,>(array: readonly T[] | null | undefined): T | undefined => list(array).at(-1);
    const message = (error: unknown): string => {
      const shape = (error ?? {}) as {message?: unknown; error?: unknown};
      const nested = typeof shape.error === 'object' && shape.error !== null ? (shape.error as {message?: unknown}) : undefined;
      return text(shape.message || nested?.message || shape.error || error).slice(0, 700);
    };
    // `ctx` is the cordis service container: a lookup returns whichever service
    // the host composed into this fiber, which no client-side type can enumerate.
    const service = (ctx: HostContext | undefined, name: string): any => { try { return ctx?.get?.(name) || (ctx as unknown as Record<string, unknown> | undefined)?.[name]; } catch { return undefined; } };
    const uuid = (): string => {
      if (window.crypto.randomUUID) return window.crypto.randomUUID();
      const bytes=window.crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
      const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
    };

    const CSS = `
      .dtc{--tc-bg:var(--dsw-alias-background-primary,var(--color-bg-primary,Canvas));--tc-card:var(--dsw-alias-background-secondary,var(--color-bg-secondary,Canvas));--tc-fg:var(--dsw-alias-label-primary,var(--color-text-primary,CanvasText));--tc-muted:var(--dsw-alias-label-secondary,var(--color-text-secondary,GrayText));--tc-border:var(--dsw-alias-border-l2,color-mix(in srgb,currentColor 18%,transparent));--tc-success:light-dark(#18703b,#80d5a0);--tc-active:light-dark(#175cbb,#8bbaff);--tc-wait:light-dark(#885500,#edc36c);--tc-danger:light-dark(#b32630,#ff9ba3);--tc-neutral:var(--tc-muted);color:var(--tc-fg);background:var(--tc-bg);height:100%;min-height:0;overflow:auto;padding:20px;box-sizing:border-box;font-size:14px;line-height:1.5;container-type:inline-size}
      .dtc *{box-sizing:border-box}.dtc button{max-width:100%;overflow-wrap:anywhere}.dtc .dtc-actions,.dtc .dtc-row{min-width:0}.dtc select{max-width:100%}.dtc pre{max-width:100%}.dtc h1{font-size:20px;margin:0}.dtc h2{font-size:16px;margin:0}.dtc h3{font-size:14px;margin:0}.dtc p{margin:8px 0}.dtc-head,.dtc-row,.dtc-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.dtc-head{justify-content:space-between;margin-bottom:12px}.dtc-muted{color:var(--tc-muted);font-size:12px}.dtc button,.dtc input,.dtc textarea,.dtc select{font:inherit;color:inherit}.dtc button{min-height:36px;padding:6px 10px;background:transparent;border:1px solid var(--tc-border);border-radius:6px;cursor:pointer}.dtc button:hover:not(:disabled){background:color-mix(in srgb,currentColor 7%,transparent)}.dtc button:disabled{opacity:.45;cursor:not-allowed}.dtc button[aria-pressed=true]{color:var(--tc-active);border-color:currentColor;background:color-mix(in srgb,var(--tc-active) 9%,transparent)}.dtc .dtc-primary{background:var(--dsw-alias-interactive-primary,Highlight);color:var(--dsw-alias-label-on-primary,HighlightText);border-color:transparent;font-weight:600}.dtc :focus-visible{outline:2px solid var(--tc-active);outline-offset:2px}.dtc-tabs{display:flex;gap:4px;border-bottom:1px solid var(--tc-border);padding-bottom:10px;margin-bottom:16px}.dtc-tabs button{border-color:transparent}.dtc-tabs button[aria-selected=true]{color:var(--tc-active);border-color:color-mix(in srgb,var(--tc-active) 40%,transparent);background:color-mix(in srgb,var(--tc-active) 10%,transparent);font-weight:650}.dtc-card{border:1px solid var(--tc-border);border-radius:8px;padding:14px;margin:0 0 12px;background:var(--tc-card);min-width:0}.dtc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));gap:12px}.dtc-grid>.dtc-card{margin-bottom:0}.dtc-grid:has(>.dtc-card){margin-bottom:12px}.dtc-card .dtc-grid{margin:12px 0}.dtc-field{display:flex;flex-direction:column;gap:4px;min-width:0}.dtc-field>span{font-size:12px;color:var(--tc-muted)}.dtc-field input,.dtc-field textarea,.dtc-field select,.dtc-head>select{width:100%;padding:8px 10px;background:var(--tc-bg);border:1px solid var(--tc-border);border-radius:6px;min-height:38px}.dtc-head>select{width:auto;max-width:100%}.dtc-field textarea{min-height:96px;resize:vertical}.dtc-wide{grid-column:1/-1}.dtc-note{color:var(--tc-success);padding:8px 10px;border:1px solid color-mix(in srgb,currentColor 28%,transparent);border-left:3px solid currentColor;border-radius:6px;background:color-mix(in srgb,currentColor 5%,transparent);overflow-wrap:anywhere;margin:10px 0}.dtc-error{color:var(--tc-danger)}.dtc-badge{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:550;padding:2px 8px;border:1px solid color-mix(in srgb,currentColor 25%,transparent);border-radius:5px;background:color-mix(in srgb,currentColor 9%,transparent);white-space:nowrap;color:var(--tc-neutral)}.dtc-badge[data-tone=success]{color:var(--tc-success)}.dtc-badge[data-tone=active]{color:var(--tc-active)}.dtc-badge[data-tone=wait]{color:var(--tc-wait)}.dtc-badge[data-tone=danger]{color:var(--tc-danger)}.dtc-table-wrap{overflow-x:auto;margin-bottom:16px}.dtc table{width:100%;border-collapse:collapse}.dtc-table-wrap th,.dtc-table-wrap td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--tc-border);vertical-align:top;overflow-wrap:anywhere}.dtc-table-wrap th{font-size:12px;color:var(--tc-muted);font-weight:500}.dtc-table-wrap td:first-child{min-width:120px}.dtc-table-wrap td .dtc-actions{gap:6px}.dtc-table-wrap td button{min-height:32px;font-size:12px;padding:5px 8px}.dtc pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;font-size:12px;padding:10px;border-radius:6px;background:color-mix(in srgb,currentColor 5%,transparent)}.dtc details{margin:8px 0}.dtc summary{cursor:pointer;font-size:12px;color:var(--tc-muted)}.dtc summary:hover{color:var(--tc-fg)}.dtc-empty{padding:24px;text-align:center;color:var(--tc-muted)}.dtc-identifiers{font-size:12px;overflow-wrap:anywhere}.dtc-dock{display:flex;flex-direction:column;align-items:center;gap:4px;padding:0 12px 6px}.dtc-dock button{font:inherit;font-size:13px;padding:4px 14px;border-radius:6px;color:var(--dsw-alias-label-secondary,inherit);background:transparent;border:1px solid var(--dsw-alias-border-l2,currentColor);cursor:pointer}.dtc-dock small{color:var(--dsw-alias-label-secondary,inherit)}
      .dtc-section{margin-top:18px}
      .dtc-tasks{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
      .dtc-task{border:1px solid var(--tc-border);border-left:3px solid var(--tc-border);border-radius:8px;background:var(--tc-card);min-width:0}
      .dtc-task[data-tone=active]{background:color-mix(in srgb,var(--tc-active) 6%,var(--tc-card));border-left-color:var(--tc-active)}
      .dtc-task[data-tone=wait]{background:color-mix(in srgb,var(--tc-wait) 5%,var(--tc-card));border-left-color:var(--tc-wait)}
      .dtc-task[data-tone=danger]{background:color-mix(in srgb,var(--tc-danger) 7%,var(--tc-card));border-left-color:var(--tc-danger)}
      .dtc-task[data-tone=success]{border-left-color:color-mix(in srgb,var(--tc-success) 55%,var(--tc-border))}
      .dtc-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
      .dtc-icon{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;min-height:28px;padding:0;border-radius:6px;color:var(--tc-muted);border-color:transparent}
      .dtc-icon:hover{color:var(--tc-fg)}
      .dtc-task[data-open=true]{border-color:color-mix(in srgb,var(--tc-active) 45%,var(--tc-border))}
      .dtc-task-line{display:flex;gap:8px;align-items:center;padding:7px 10px;min-width:0}
      .dtc-task-line button{min-height:26px;padding:2px 8px;flex:none;white-space:nowrap}
      .dtc-task-line .dtc-caret{flex:none;width:22px;min-height:22px;padding:0;border-color:transparent;color:var(--tc-muted)}
      .dtc-task-title{font-weight:600;flex:1 1 auto;min-width:5em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dtc-task-line .dtc-badge{flex:none}
      .dtc-reply h3{margin:0 0 6px;font-size:13px;color:var(--tc-muted);font-weight:600}
      .dtc-reply-text p{margin:0 0 .6em}
      .dtc-reply-text h3,.dtc-reply-text h4,.dtc-reply-text h5{margin:.7em 0 .35em;font-size:13px;font-weight:600}
      .dtc-reply-text ul,.dtc-reply-text ol{margin:.2em 0 .7em;padding-left:1.5em}
      .dtc-reply-text li{margin:.15em 0}
      .dtc-reply-text code{font-family:var(--dsw-font-monospace,ui-monospace,Menlo,monospace);font-size:12px;background:color-mix(in srgb,currentColor 8%,transparent);border-radius:4px;padding:1px 4px}
      .dtc-reply-text pre{background:color-mix(in srgb,currentColor 6%,transparent);border-radius:6px;padding:8px 10px;overflow:auto;margin:.4em 0 .7em}
      .dtc-reply-text pre code{background:none;padding:0}
      .dtc-reply-text blockquote{margin:.4em 0;padding-left:10px;border-left:2px solid var(--tc-border);color:var(--tc-muted)}
      .dtc-reply-text a{color:var(--tc-active)}
      .dtc-reply-text hr{border:0;border-top:1px solid var(--tc-border);margin:.8em 0}
      .dtc-file{font:inherit;font-size:12px;padding:0 4px;border:1px solid var(--tc-border);border-radius:4px;background:color-mix(in srgb,currentColor 6%,transparent);color:var(--tc-active);cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:baseline}
      .dtc-file:hover{background:color-mix(in srgb,var(--tc-active) 12%,transparent)}
      .dtc-preview-backdrop{position:fixed;inset:0;z-index:80;background:color-mix(in srgb,#000 42%,transparent);display:flex;justify-content:flex-end}
      .dtc-preview{width:min(760px,92vw);height:100%;overflow:auto;background:var(--tc-bg);border-left:1px solid var(--tc-border);padding:14px 16px;display:flex;flex-direction:column;gap:10px;box-shadow:-8px 0 28px color-mix(in srgb,#000 22%,transparent)}
      .dtc-preview-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
      .dtc-preview-path{font-size:12px;color:var(--tc-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dtc-preview-code{margin:0;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;background:color-mix(in srgb,currentColor 5%,transparent);border-radius:6px;padding:10px}
      .dtc-reply-text{white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:1.6;border-left:2px solid var(--tc-border);padding-left:10px;max-height:42vh;overflow:auto}
      .dtc-task-body{border-top:1px solid var(--tc-border);padding:10px;display:flex;flex-direction:column;gap:8px}
      .dtc-chips{display:flex;gap:6px;flex-wrap:wrap}
      .dtc-chip{font-size:12px;color:var(--tc-muted);border:1px solid var(--tc-border);border-radius:5px;padding:1px 6px;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
      .dtc-execs{display:flex;flex-direction:column;gap:5px;font-size:12px}
      .dtc-exec{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
      .dtc-stack{display:flex;flex-direction:column;gap:10px;margin-top:18px}
      .dtc-details{border:1px solid var(--tc-border);border-radius:8px;padding:10px 12px;background:var(--tc-card);min-width:0}
      .dtc-details summary{cursor:pointer;font-weight:600}
      .dtc-details[open] summary{margin-bottom:10px}
      .dtc-views{display:flex;gap:18px;margin:8px 0 0;border-bottom:1px solid var(--tc-border)}
      .dtc .dtc-views button{border:0;border-bottom:2px solid transparent;border-radius:0;background:none;min-height:32px;padding:5px 0 7px;font-size:12.5px;color:var(--tc-muted)}
      .dtc .dtc-views button[aria-pressed=true]{color:var(--tc-active);border-bottom-color:var(--tc-active);background:none;font-weight:600}
      .dtc-sched{margin-top:10px}
      .dtc-sched-filters{display:flex;gap:6px;overflow-x:auto;padding:2px 0 4px;scrollbar-width:none;flex-wrap:nowrap}
      .dtc-sched-filters::-webkit-scrollbar{display:none}
      .dtc-sched-filters button{flex:none;white-space:nowrap;font-size:11px;padding:3px 6px;min-height:26px}
      .dtc-agenda{list-style:none;margin:8px 0 4px;padding:0}
      .dtc-agenda li{border-top:1px solid var(--tc-border)}
      .dtc-agenda li:last-child{border-bottom:1px solid var(--tc-border)}
      .dtc-agenda button{display:grid;grid-template-columns:44px 10px minmax(0,1fr) auto;align-items:center;gap:8px;width:100%;min-height:32px;padding:4px 4px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left}
      .dtc-agenda button:hover{background:color-mix(in srgb,currentColor 6%,transparent)}
      .dtc-agenda time{font-size:11px;color:var(--tc-muted);font-variant-numeric:tabular-nums;text-align:right}
      .dtc-agenda .t{font-size:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      .dtc-agenda .s{font-size:11px;color:var(--tc-muted);white-space:nowrap}
      .dtc-sched-group{border-top:1px solid var(--tc-border)}
      .dtc-sched-group:last-of-type{border-bottom:1px solid var(--tc-border)}
      .dtc-sched-group>summary{display:flex;align-items:center;gap:7px;padding:8px 2px;cursor:pointer;list-style:none;font-size:12px}
      .dtc-sched-group>summary::before{content:'';width:0;height:0;border-left:5px solid currentColor;border-top:4px solid transparent;border-bottom:4px solid transparent;opacity:.55;transition:transform .15s ease}
      .dtc-sched-group[open]>summary::before{transform:rotate(90deg)}
      .dtc-sched-group>summary::-webkit-details-marker{display:none}
      .dtc-sched-group>summary:hover{background:color-mix(in srgb,currentColor 5%,transparent)}
      .dtc-sched-group>summary .nm{font-weight:600}
      .dtc-sched-group>summary .n{font-size:10.5px;color:var(--tc-muted);background:color-mix(in srgb,currentColor 8%,transparent);border-radius:999px;padding:0 6px}
      .dtc-sched-group>summary .note{margin-left:auto;font-size:10.5px;color:var(--tc-muted);font-variant-numeric:tabular-nums}
      .dtc-sched-list{list-style:none;margin:0;padding:0}
      .dtc-sched-row{border-top:1px solid color-mix(in srgb,var(--tc-border) 70%,transparent)}
      .dtc-sched-row[data-open=true]{background:color-mix(in srgb,currentColor 3%,transparent);border-radius:8px}
      .dtc-sched-line{display:grid;grid-template-columns:16px 10px minmax(0,1fr) auto auto auto;align-items:center;gap:6px;padding:6px 2px}
      .dtc-sched-line button{border:0;background:transparent;min-height:0;padding:2px 4px;border-radius:5px}
      .dtc-sched-line button:hover{background:color-mix(in srgb,currentColor 7%,transparent)}
      .dtc .dtc-sched-title{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:13px;font-weight:600;line-height:1.4;color:var(--tc-fg);text-align:left;border:0;background:transparent;padding:0;min-height:0}
      .dtc .dtc-sched-meta{font-size:12px;color:var(--tc-muted);white-space:nowrap;font-variant-numeric:tabular-nums}
      .dtc .dtc-sched-meta[data-tone=danger]{color:var(--tc-danger)}
      .dtc .dtc-sched-meta[data-tone=success]{color:var(--tc-success)}
      .dtc-sched-badge{font-size:10px;line-height:1;padding:3px 5px;border-radius:5px;border:1px solid var(--tc-border);color:var(--tc-muted);white-space:nowrap}
      .dtc-sched-toggle{font-size:10.5px;color:var(--tc-muted);white-space:nowrap}
      .dtc-sched-body{padding:4px 10px 12px 26px}
      .dtc-sched-reply{font-size:12px;color:var(--tc-fg);border-left:1px solid var(--tc-border);padding-left:10px;margin:4px 0 8px;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;line-height:1.55}
      .dtc-sched-execs{list-style:none;margin:6px 0;padding:0}
      .dtc-sched-execs li{display:block;font-size:11px}
      .dtc .dtc-exec-open{display:grid;grid-template-columns:104px 10px minmax(0,1fr) auto;align-items:center;gap:6px;width:100%;padding:4px 2px;border:0;background:transparent;color:inherit;font:inherit;font-size:11px;text-align:left;min-height:0;border-radius:6px;cursor:pointer}
      .dtc-sched-execs li:hover,.dtc .dtc-exec-open:hover{background:color-mix(in srgb,currentColor 4%,transparent)}
      .dtc-sched-execs time{color:var(--tc-muted);font-variant-numeric:tabular-nums;white-space:nowrap}
      .dtc-sched-execs .w{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      .dtc-sched-execs .vw{font-size:11px;color:var(--tc-muted);cursor:pointer;white-space:nowrap}
      .dtc .dtc-exec-open:hover .vw{color:var(--tc-active)}
      .dtc-sched-strategy{font-size:11px;color:var(--tc-muted);margin:6px 0}

      .dtc-schedbar{display:flex;align-items:center;gap:8px;margin:10px 0 6px}
      .dtc-schedcount{font:11px/1.4 var(--mono,ui-monospace,monospace);color:var(--tc-muted);font-variant-numeric:tabular-nums}
      .dtc-spacer{flex:1}
      .dtc .dtc-iconbtn{width:28px;height:28px;min-height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--tc-muted);display:inline-grid;place-items:center;cursor:pointer}
      .dtc .dtc-iconbtn:hover{background:color-mix(in srgb,currentColor 9%,transparent);color:var(--tc-fg)}
      .dtc .dtc-iconbtn:disabled{opacity:.4;cursor:not-allowed}
      .dtc-schedfilters{display:flex;gap:2px;overflow-x:auto;border-bottom:1px solid var(--tc-border);margin:0 0 6px;scrollbar-width:none}
      .dtc-schedfilters::-webkit-scrollbar{display:none}
      .dtc .dtc-schedfilter{appearance:none;border:0;background:none;min-height:32px;padding:5px 8px 7px;font-size:12px;color:var(--tc-muted);border-bottom:2px solid transparent;border-radius:0;white-space:nowrap;cursor:pointer;display:inline-flex;align-items:center;gap:5px}
      .dtc .dtc-schedfilter:hover{color:var(--tc-fg)}
      .dtc .dtc-schedfilter[aria-pressed=true]{color:var(--tc-active);border:0;border-bottom:2px solid var(--tc-active);background:transparent}
      .dtc .dtc-schedfilter .n{font:10px/1 var(--mono,ui-monospace,monospace);font-variant-numeric:tabular-nums;opacity:.65}
      .dtc-agenda{list-style:none;margin:4px 0 8px;padding:0}
      .dtc-agenda li{border-top:1px solid color-mix(in srgb,var(--tc-border) 65%,transparent)}
      .dtc-agenda li:last-child{border-bottom:1px solid color-mix(in srgb,var(--tc-border) 65%,transparent)}
      .dtc .dtc-agenda button{display:grid;grid-template-columns:42px 9px minmax(0,1fr) 14px;align-items:center;gap:8px;width:100%;min-height:32px;padding:5px 2px;border:0;border-radius:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
      .dtc .dtc-agenda button:hover{background:color-mix(in srgb,currentColor 5%,transparent)}
      .dtc-agenda time{font:10.5px/1 var(--mono,ui-monospace,monospace);color:var(--tc-muted);text-align:right;font-variant-numeric:tabular-nums}
      .dtc-agenda .t{font-size:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      .dtc-agenda svg{color:var(--tc-muted)}
      .dtc .dtc-sgroup>summary{display:flex;align-items:center;gap:8px;padding:7px 2px;list-style:none;font-size:12px;color:var(--tc-muted);border-top:1px solid color-mix(in srgb,var(--tc-border) 65%,transparent);cursor:pointer}
      .dtc .dtc-sgroup>summary::-webkit-details-marker{display:none}
      .dtc .dtc-sgroup>summary .nm{font-weight:600;color:var(--tc-fg)}
      .dtc .dtc-sgroup>summary .n{font:10px/1 var(--mono,ui-monospace,monospace);font-variant-numeric:tabular-nums;margin-left:2px}
      .dtc .dtc-sgroup>summary .chev{margin-left:auto;transition:transform .15s ease}
      .dtc .dtc-sgroup[open]>summary .chev{transform:rotate(90deg)}
      .dtc-sched-list{list-style:none;margin:0;padding:0}
      .dtc .dtc-sched-line{display:grid;grid-template-columns:9px minmax(0,1fr) auto 28px;align-items:center;gap:8px;padding:7px 2px;min-height:38px;border-radius:6px}
      .dtc .dtc-sched-line:hover{background:color-mix(in srgb,currentColor 4%,transparent)}
      .dtc .dtc-sched-title{font-size:13px;font-weight:600;line-height:1.4;color:var(--tc-fg);min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-align:left;border:0;background:transparent;padding:0;min-height:0;cursor:pointer}
      .dtc .dtc-sched-meta{font:10.5px/1 var(--mono,ui-monospace,monospace);color:var(--tc-muted);white-space:nowrap;font-variant-numeric:tabular-nums}
      .dtc .dtc-sched-meta[data-tone=danger]{color:var(--tc-danger)}
      .dtc .dtc-sched-power{width:28px;height:28px;color:var(--tc-muted)}
      .dtc-sched-flag{display:inline-flex;align-items:center;vertical-align:-2px;margin-left:3px;color:var(--tc-muted)}
      .dtc .dtc-sched-power[data-enabled=true]{color:var(--tc-muted)}
      .dtc .dtc-sched-power:hover{color:var(--tc-fg)}
      .dtc-sched-body{padding:2px 2px 10px 25px}
      .dtc-sched-reply{font-size:12px;line-height:1.55;color:var(--tc-fg);border-left:1px solid var(--tc-border);padding-left:10px;margin:2px 0 8px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
      .dtc-sched-actions{display:flex;align-items:center;gap:2px;margin:0 0 6px}
      .dtc .dtc-textbtn{border:0;background:none;padding:4px 6px;font:inherit;font-size:11px;color:var(--tc-active);cursor:pointer;border-radius:5px}
      .dtc .dtc-textbtn:hover{background:color-mix(in srgb,currentColor 8%,transparent)}
      .dtc-sched-execs{list-style:none;margin:2px 0;padding:0}
      .dtc-sched-execs li{display:block}
      .dtc .dtc-exec-open{display:grid;grid-template-columns:92px 9px minmax(0,1fr) 14px;align-items:center;gap:6px;width:100%;padding:4px 2px;border:0;background:transparent;color:inherit;font:inherit;font-size:11px;text-align:left;min-height:0;border-radius:5px;cursor:pointer}
      .dtc .dtc-exec-open:hover{background:color-mix(in srgb,currentColor 5%,transparent)}
      .dtc-sched-execs time{font:10px/1 var(--mono,ui-monospace,monospace);color:var(--tc-muted);font-variant-numeric:tabular-nums;white-space:nowrap}
      .dtc-sched-execs .w{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      .dtc-sched-execs svg{color:var(--tc-muted)}
      .dtc-sched-strategy{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:6px 0}
      .dtc-sched-chip{display:inline-flex;align-items:center;gap:4px;font:10.5px/1 var(--mono,ui-monospace,monospace);color:var(--tc-muted);border:1px solid color-mix(in srgb,var(--tc-border) 80%,transparent);border-radius:5px;padding:3px 5px;white-space:nowrap}
      .dtc-sched-chip svg{color:var(--tc-muted)}
      .dtc-sched-chip[data-tone=danger]{color:var(--tc-danger);border-color:color-mix(in srgb,var(--tc-danger) 25%,transparent)}

      .dtc-reader{width:min(880px,92vw);max-height:min(86vh,86dvh);padding:0;border:1px solid var(--tc-border);border-radius:12px;background:var(--tc-bg);color:var(--tc-fg);box-shadow:0 24px 70px rgba(0,0,0,.35);overflow:hidden}
      .dtc-reader[open]{display:flex;flex-direction:column}
      .dtc-reader::backdrop{background:rgba(10,12,16,.45)}
      .dtc-reader-head{display:flex;align-items:flex-start;gap:10px;padding:14px 16px 10px;border-bottom:1px solid var(--tc-border)}
      .dtc-reader-head h2{font-size:15px;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .dtc-reader-meta{font-size:11px;color:var(--tc-muted);margin-top:3px;font-variant-numeric:tabular-nums}
      .dtc-reader-body{flex:1;overflow:auto;padding:14px 20px 20px;overscroll-behavior:contain}
      .dtc-reader-body:focus-visible{outline:2px solid var(--tc-active);outline-offset:-2px}
      .dtc-reader-prose{max-width:720px;margin:0 auto}
      .dtc-reader-body h1{font-size:21px;line-height:1.45;margin:0 0 16px;font-weight:650}
      .dtc-reader-body h2{font-size:19px;line-height:1.45;margin:20px 0 10px;font-weight:650}
      .dtc-reader-body h3{font-size:16px;line-height:1.5;margin:16px 0 8px;font-weight:600}
      .dtc-reader-body p{margin:0 0 14px;font-size:14px;line-height:1.7}
      .dtc-reader-body pre{max-height:none;font-size:13px;background:color-mix(in srgb,currentColor 4%,transparent)}
      .dtc-reader-body table{font-size:13px}
      .dtc-reader-foot{display:flex;flex-wrap:nowrap;gap:8px;align-items:center;justify-content:flex-end;padding:9px 12px calc(9px + env(safe-area-inset-bottom,0px));border-top:1px solid var(--tc-border)}
      .dtc-reader-foot button{min-height:30px;font-size:11.5px;padding:4px 8px}
      .dtc-reader-foot .dtc-actions{flex:none}
      .dtc-reader-art button{max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-height:30px}
      .dtc-reader-art{display:flex;flex-wrap:nowrap;gap:5px;align-items:center;flex:1 1 auto;min-width:0;overflow-x:auto;scrollbar-width:none}
      .dtc-reader-art button{font-size:10.5px;padding:2px 6px;min-height:24px}
      .dtc-reader-note{font-size:12px;color:var(--tc-muted);padding:12px;border:1px solid var(--tc-border);border-radius:8px;background:var(--tc-card)}

      .dtc .dtc-sched-switch{position:relative;width:32px;height:18px;min-height:0;padding:0;border:0;border-radius:999px;background:light-dark(#c4c7cc,#4a4d52);flex:none;cursor:pointer}
      .dtc .dtc-sched-switch::after{content:'';position:absolute;inset:-12px -6px}
      .dtc .dtc-sched-switch[aria-checked=true]{background:light-dark(#175cbb,#4d93f8)}
      .dtc .dtc-sched-switch .knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .16s ease}
      .dtc .dtc-sched-switch[aria-checked=true] .knob{transform:translateX(14px)}
      .dtc .dtc-reader-close{border:0;background:transparent;width:36px;height:36px;min-height:36px;padding:0;border-radius:6px;color:var(--tc-muted)}
      .dtc .dtc-reader-close:hover{background:color-mix(in srgb,currentColor 8%,transparent);color:var(--tc-fg)}
      .dtc-confirm{width:min(430px,92vw);max-height:none}
      .dtc-confirm-body{padding:14px 18px 4px;font-size:12.5px;line-height:1.6;color:var(--tc-fg)}
      .dtc-confirm-body p{margin:0 0 8px}
      .dtc-confirm-foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--tc-border)}
      .dtc-sched .dtc-section-head{margin-top:12px;display:flex;align-items:baseline;gap:8px}
      @container(max-width:380px){.dtc-sched-filters{flex-wrap:wrap;overflow:visible}}
      .dtc:has(dialog.dtc-reader[open]){overflow:hidden}
      body:has(dialog.dtc-reader[open]){overflow:hidden}
      @media(pointer:coarse){.dtc .dtc-reader-close{width:44px;height:44px;min-height:44px}.dtc .dtc-exec-open{min-height:44px}.dtc .dtc-sched-switch{width:40px;height:24px}.dtc .dtc-sched-switch::after{inset:-10px -2px}.dtc .dtc-sched-switch .knob{width:20px;height:20px}.dtc .dtc-sched-switch[aria-checked=true] .knob{transform:translateX(16px)}.dtc .dtc-sched-switch{height:24px}.dtc .dtc-sched-line{min-height:48px}}
      .dtc-sched .dtc-details{margin:10px 0 0;border:0;border-top:1px solid var(--tc-border);border-radius:0;padding:0;background:transparent;min-width:0}
      .dtc-sched .dtc-details>summary{padding:8px 2px !important;min-height:0 !important;background:transparent}
      .dtc-sched .dtc-details>summary{padding:8px 2px;font-size:12px;color:var(--tc-fg)}
      .dtc-sched .dtc-details>summary:before{content:'▸';margin-right:6px;color:var(--tc-muted)}
      .dtc-sched .dtc-details[open]>summary:before{content:'▾'}
      @container(max-width:600px){.dtc-head{align-items:flex-start}.dtc-table-wrap table,.dtc-table-wrap tbody,.dtc-table-wrap tr,.dtc-table-wrap td{display:block}.dtc-table-wrap thead{display:none}.dtc-table-wrap tr{padding:10px 0;border-bottom:1px solid var(--tc-border)}.dtc-table-wrap td{border:0;padding:4px 0}.dtc-table-wrap td:before{content:attr(data-label) '：';color:var(--tc-muted);font-size:12px}.dtc-table-wrap td>.dtc-actions{margin-top:4px}.dtc-tabs button{flex:1;padding:8px 4px}.dtc-card{padding:12px}.dtc-grid{grid-template-columns:1fr}.dtc-actions{gap:6px}.dtc td:first-child{min-width:0}}
      @media(max-width:600px){.dtc{padding:10px}}
      /* Compact the frame, not the touch targets or the task actions. */
      .dtc .dtc-primary{background:var(--dsw-alias-button-primary-fill,#175cbb);color:var(--dsw-alias-label-primary-foreground,#fff)}
      .dtc .dtc-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#124b99)}
      @container(max-width:600px){
        .dtc-head{gap:6px;align-items:center;margin-bottom:8px}
        .dtc h1{font-size:16px;line-height:1.35}
        .dtc-head>.dtc-actions{margin-left:auto;gap:4px}
        .dtc-head button{padding-inline:8px;font-size:12px}
        .dtc-section,.dtc-stack{margin-top:12px}
        .dtc-task-line{gap:4px;padding:4px 6px;flex-wrap:wrap}
        .dtc-task-title{min-width:6em;white-space:normal;overflow:visible;line-height:1.4}
        .dtc-chips{gap:4px}
        .dtc-chip{white-space:normal;overflow-wrap:break-word}
      }
      @media(pointer:coarse){
        .dtc button,.dtc select,.dtc input,.dtc-details>summary{min-height:44px}
        .dtc-task-line .dtc-caret,.dtc-task-line .dtc-icon{min-width:44px;min-height:44px}
      }
      /* Layout refinement (2026-11-22): one aligned row per task, compact frame,
         and a scroll container that survives every panel host. */
      .dtc{overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-gutter:stable;touch-action:pan-y;padding:14px 16px 26px}
      .dtc::-webkit-scrollbar{width:9px;height:9px}
      .dtc::-webkit-scrollbar-track{background:transparent}
      .dtc::-webkit-scrollbar-thumb{background:color-mix(in srgb,currentColor 16%,transparent);background-clip:content-box;border:2px solid transparent;border-radius:999px}
      .dtc-page-head{gap:8px;margin:0 0 10px;align-items:center}
      .dtc-page-head h1{font-size:18px;line-height:1.25;font-weight:650;letter-spacing:-.01em}
      .dtc-page-head>.dtc-actions{flex:none;gap:6px}
      .dtc-page-head button{min-height:32px;padding:5px 10px;border-radius:7px;font-size:12px}
.dtc-btn-group{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--tc-border);border-radius:10px;background:color-mix(in srgb,currentColor 3%,transparent);flex:none}
.dtc-btn-group .dtc-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:30px;min-width:30px;height:30px;min-height:30px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--tc-muted);line-height:1}
.dtc-btn-group .dtc-icon-btn:hover:not(:disabled){background:color-mix(in srgb,currentColor 8%,transparent);color:var(--tc-fg)}
.dtc-btn-group .dtc-icon-btn[aria-pressed=true]{color:var(--tc-active);background:color-mix(in srgb,var(--tc-active) 10%,transparent)}
.dtc-btn-group .dtc-icon-btn.dtc-accent{color:var(--tc-active)}
      .dtc-section{margin-top:14px}
      .dtc-section-head{margin:0 0 8px;gap:6px 8px;align-items:center;flex-wrap:nowrap}
      .dtc-section-title{display:flex;align-items:center;gap:8px;min-width:0}
      .dtc-section-head h2{font-size:14px;line-height:1.3;font-weight:650}
      .dtc-section-head .dtc-actions{gap:4px;margin-left:auto;flex:none}
      .dtc-section-head button{min-height:30px;padding:4px 8px;font-size:12px;border-radius:7px}
      .dtc-count{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:20px;padding:0 7px;border-radius:999px;background:color-mix(in srgb,currentColor 8%,transparent);color:var(--tc-muted);font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}
      .dtc-tasks{margin:0;padding:0;gap:0;border:1px solid var(--tc-border);border-radius:10px;overflow:hidden;background:var(--tc-card)}
      .dtc-task{border:0;border-bottom:1px solid var(--tc-border);border-radius:0;background:transparent}
      .dtc-task:last-child{border-bottom:0}
            .dtc-task[data-tone=active],.dtc-task[data-tone=wait],.dtc-task[data-tone=danger],.dtc-task[data-tone=success]{background:transparent}
      .dtc-task[data-open=true]{background:color-mix(in srgb,var(--tc-active) 7%,var(--tc-card))}
      .dtc-task-line{display:grid;grid-template-columns:24px 9px minmax(0,1fr) 32px;align-items:center;gap:8px;min-height:48px;padding:0 8px 0 6px;flex-wrap:nowrap}
      .dtc-task-line .dtc-caret{width:24px;min-width:24px;height:32px;min-height:32px;padding:0;border-color:transparent;color:var(--tc-muted)}
      .dtc-task-line .dtc-caret:hover{color:var(--tc-fg);background:transparent}
      .dtc-task-title{min-width:0;font-size:13px;font-weight:600;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .dtc-task[data-open=true] .dtc-task-title{white-space:normal;overflow:visible;text-overflow:clip;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
      .dtc-status-dot{width:9px;height:9px;border-radius:50%;background:var(--tc-muted);justify-self:center}
      .dtc-status-dot[data-tone=success]{background:var(--tc-success)}
      .dtc-status-dot[data-tone=active]{background:var(--tc-active)}
      .dtc-status-dot[data-tone=wait]{background:var(--tc-wait)}
      .dtc-status-dot[data-tone=danger]{background:var(--tc-danger)}
      .dtc-task-line .dtc-icon{width:32px;min-width:32px;height:32px;min-height:32px;justify-self:end}
      .dtc-task-body{border-top:1px solid var(--tc-border);padding:10px 12px 12px;display:flex;flex-direction:column;gap:8px}
      .dtc-task-body .dtc-reply-text{max-height:min(42vh,420px);overscroll-behavior:contain}
.dtc-details{padding:0 12px}
      .dtc-details>summary{min-height:44px;display:flex;align-items:center;gap:8px;margin:0;list-style:none}
      .dtc-details>summary::-webkit-details-marker{display:none}
      .dtc-details>summary::before{content:'';width:0;height:0;border-left:5px solid currentColor;border-top:4px solid transparent;border-bottom:4px solid transparent;opacity:.55;flex:none;transition:transform .15s}
      .dtc-details[open]>summary::before{transform:rotate(90deg)}
      .dtc-details[open]{padding:10px 12px}
      .dtc-details[open]>summary{margin-bottom:8px}
      .dtc-exec button{min-height:30px;min-width:30px;padding:2px 6px;font-size:12px}
      @container(max-width:600px){
        .dtc{padding:10px 10px 22px}
        .dtc-task-line .dtc-caret,.dtc-task-line .dtc-icon{position:relative}
        .dtc-task-line .dtc-caret::after,.dtc-task-line .dtc-icon::after{content:'';position:absolute;inset:-8px;border-radius:8px}
        .dtc-page-head{margin-bottom:8px}
        .dtc-page-head h1{font-size:17px}
        .dtc-page-head button{font-size:11.5px;padding:4px 8px}
        .dtc-btn-group{padding:1px;gap:1px}
        .dtc-btn-group .dtc-icon-btn{width:28px;min-width:28px;height:28px;min-height:28px}
        .dtc-section{margin-top:12px}
        .dtc-section-head{gap:4px 6px}
        .dtc-section-head button{padding:4px 7px}
        .dtc-task-line{gap:4px;padding:0 4px 0 2px;min-height:46px}
        .dtc-task-title{font-size:12.5px}
        .dtc-task-line .dtc-caret,.dtc-task-line .dtc-icon{min-width:28px;min-height:28px;width:28px;height:28px}
        .dtc-task-body{padding:8px 10px 10px}
      }
    `;

    async function request(path: string, options: RequestOptions = {}): Promise<JsonBody> {
      const controller = new AbortController();
      const relay = () => controller.abort();
      options.signal?.addEventListener('abort', relay, {once:true});
      if (options.signal?.aborted) controller.abort();
      const timer = setTimeout(() => controller.abort(), options.timeout || 15000);
      try {
        const response = await fetch(path, {credentials:'same-origin',cache:'no-store',signal:controller.signal,
          ...(options.body ? {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(options.body)} : {})});
        let data: JsonBody;
        try { data = await response.json() as JsonBody; } catch { throw new Error(response.ok ? tr('服务器返回了无法读取的数据') : tr`请求失败（HTTP ${response.status}）`); }
        if (!response.ok || data?.ok === false) {
          const detail = message(data?.error || data?.message);
          throw new Error(response.status === 401 || response.status === 403 ? tr('登录状态已失效或没有权限，请重新登录') : response.status === 404 ? tr('此功能尚未就绪，请检查任务中心插件') : detail || tr`请求失败（HTTP ${response.status}）`);
        }
        return data;
      } catch (error) {
        if ((error as {name?: string} | undefined)?.name === 'AbortError') throw new Error(tr('请求已取消或超时；执行请求可能已接收，请先刷新状态或重试同一请求'));
        throw error;
      } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', relay); }
    }
    const Active = React.createContext(false);
    const emptySnapshot = Object.freeze({});
    function useObservable<T>(source: ObservableSnapshot<T> | undefined): Partial<T> {
      // An absent service still has to render: it subscribes to nothing and
      // resolves to the frozen empty snapshot, which consumers read optionally.
      return React.useSyncExternalStore((callback: () => void) => source?.subscribe?.(callback) || (()=>{}), () => source?.getSnapshot?.() || emptySnapshot, () => source?.getSnapshot?.() || emptySnapshot) as Partial<T>;
    }
    function useResource<T>(path: string, enabled = true, once = false): ResourceView<T> {
      const active = React.useContext(Active);
      const [state, setState] = React.useState({data:null,error:null});
      const controller = React.useMemo(()=>createPanelPoll<T>({fetcher:(url: string, init: RequestInit)=>fetch(url, init),onChange:setState,interval:once?false:15000}),[once]);
      const [version,setVersion] = React.useState(0);
      React.useEffect(()=>{
        const sync=()=>controller.update({mounted:true,visible:active && enabled && !document.hidden,url:path});
        sync();document.addEventListener('visibilitychange',sync);
        return ()=>{document.removeEventListener('visibilitychange',sync);controller.update({mounted:false});};
      },[controller,path,active,enabled,version]);
      React.useEffect(()=>()=>controller.dispose(),[controller]);
      return {...state,error:state.error ? (state.error.code==='timeout'?tr('请求超时；正在显示上次收到的数据。'):message(state.error)) : '',loading:!state.data&&!state.error,refresh:()=>setVersion((n: number)=>n+1)};
    }
    const panelURL=(section: string,page=1,device?: string): string=>'/plugins/dsh-task-center/panel?'+new URLSearchParams({section,page:String(page),limit:'10',...(section==='remoteSessions'&&device?{device}:{})});
    const detailURL=(section: string,id: string): string=>'/plugins/dsh-task-center/panel?'+new URLSearchParams({section,id});
    function useSection<T>(section: string, device?: string, enabled=true): SectionView<T> {
      const [page,setPage]=React.useState(1);
      const source=useResource<SectionState<T>>(panelURL(section,page,device),enabled);
      return {...source,value:source.data?.sections?.[section],page,setPage};
    }
    function Pager({source}: {source: SectionView<unknown>}) {
      const value=source.value;
      return h('nav',{className:'dtc-actions','aria-label':tr('分页')},h(Button,{disabled:!value||value.page<=1,onClick:()=>source.setPage(value!.page-1)},tr('上一页')),h('span',{className:'dtc-muted'},tr`第 ${value?.page||source.page} / ${Math.max(1,value?.pages||1)} 页 · 共 ${value?.total||0} 条`),h(Button,{disabled:!value||value.page>=value.pages,onClick:()=>source.setPage(value!.page+1)},tr('下一页')));
    }
    function RecordDetail({section,row}: {section: string; row: {id?: string}}) {
      const [open,setOpen]=React.useState(false);
      const source=useResource<DetailState>(detailURL(section,row.id||''),open&&!!row.id,true);
      return h('div',null,h(Button,{disabled:!row.id,onClick:()=>setOpen((v: boolean)=>!v)},open?tr('收起'):tr('详情')),open?h('div',null,h(SourceState,{source}),source.data?.detail?h('pre',null,text(source.data.detail)):null):null);
    }
    function currentSession(ctx: HostContext): string | undefined {
      const rows = service(ctx,'sessions')?.list?.getSnapshot?.()?.byId as Record<string, SessionRow> | undefined;
      return Object.values(rows || {}).find((row: SessionRow) => row && (row.retainedBy?.mainView || 0) > 0)?.id;
    }
    function openBoard(ctx: HostContext): void {
      const layout = service(ctx,'layout');
      if (!layout?.selectPanel) throw new Error(tr('当前宿主未提供看板导航，请检查布局插件'));
      layout.selectPanel('task-board');
    }
    async function openSession(ctx: HostContext, sessionId: string): Promise<void> {
      if (!SESSION_ID.test(sessionId || '')) throw new Error(tr('会话标识无效'));
      const ui = service(ctx,'uiWorkspace');
      if (!ui?.openSession) throw new Error(tr('当前宿主未提供会话导航'));
      await ui.openSession(sessionId);
      service(ctx,'layout')?.selectPanel?.(null);
    }
    function statusTone(value: unknown): string {
      // A non-string status never matched one of these lists anyway.
      if (typeof value === 'string' && ['done','succeeded','sent','accepted','delivered','online','enabled'].includes(value)) return 'success';
      if (typeof value === 'string' && ['running','watching','retry','dispatching','dispatched'].includes(value)) return 'active';
      if (typeof value === 'string' && ['queued','todo','backlog','blocked','pending','waiting','unknown','uncertain','exhausted'].includes(value)) return 'wait';
      if (typeof value === 'string' && ['failed','timeout'].includes(value)) return 'danger';
      return 'neutral';
    }
    // Only a failed probe means offline: a timed-out session list is a
    // degraded-but-online device, and a credential failure says so explicitly.
    function deviceBadgeValue(d?: DeviceRow): string { return d?.online === true ? 'online' : d?.online === false ? (d?.status === 'auth-failed' ? 'failed' : 'offline') : 'unknown'; }
    function deviceBadgeLabel(d?: DeviceRow): string {
      if (d?.online === false) return d?.status === 'auth-failed' ? tr('认证失败') : tr('离线');
      if (d?.online !== true) return tr('状态待确认');
      return d?.sessionsAvailable === false ? tr('在线（列表超时）') : tr('在线');
    }
    function Badge({value,label}: {value?: string; label?: string}) { const tone=statusTone(value); return h('span',{className:'dtc-badge','data-tone':tone},h('span',{'aria-hidden':true},({success:'✓',active:'▶',wait:'◷',danger:'!',neutral:'−'} as Record<string,string>)[tone]),label||status(value)); }
    function Identifiers({items}: {items: Array<[string, string | null | undefined]>}) { return h('details',{className:'dtc-identifiers'},h('summary',null,tr('标识详情')),...items.filter(([,value])=>value).map(([label,value])=>h('div',{key:label},tr`${label}：${value}`))); }
    function Button({children,primary,...props}: {children?: unknown; primary?: boolean; [key: string]: unknown}) { return h('button',{type:'button',className:primary?'dtc-primary':undefined,...props},children); }
    function Notice({children,error}: {children?: unknown; error?: boolean}) { return children ? h('div',{className:'dtc-note'+(error?' dtc-error':''),role:error?'alert':'status'},children) : null; }
    function Field({label,wide,children}: {label?: unknown; wide?: boolean; children?: unknown}) { return h('label',{className:'dtc-field'+(wide?' dtc-wide':'')},h('span',null,label),children); }
    function Table({head,rows,empty=tr('暂无记录')}: {head: string[]; rows: unknown[][]; empty?: string}) { return rows.length ? h('div',{className:'dtc-table-wrap'},h('table',null,h('thead',null,h('tr',null,...head.map(x=>h('th',{key:x},x)))),h('tbody',null,...rows.map((row,i)=>h('tr',{key:i},...row.map((cell,j)=>h('td',{key:j,'data-label':head[j]},cell))))))) : h('p',{className:'dtc-empty'},empty); }
    function SourceState({source}: {source: {error?: unknown; loading?: boolean}}) { return h(React.Fragment,null,h(Notice,{error:true},source.error),source.loading?h('p',{role:'status'},tr('正在读取…')):null); }
    function useAction(onSuccess?: (data: JsonBody) => unknown): ActionControl {
      const [state,setState] = React.useState({busy:false,error:'',note:'',retry:null});
      const lock = React.useRef(false);
      const run = async (body: JsonBody, path: string = API, success: string = tr('操作已完成')): Promise<JsonBody | null> => {
        if (lock.current) return null;
        lock.current = true; setState({busy:true,error:'',note:'',retry:null});
        try {
          const data = await request(path,{body,timeout:70000});
          setState({busy:false,error:'',note:success,retry:null});
          await onSuccess?.(data);
          return data;
        } catch (error) {
          setState({busy:false,error:message(error),note:'',retry:{body,path,success}});
          return null;
        } finally { lock.current = false; }
      };
      return {...state,run,retryLast:()=>state.retry?run(state.retry.body,state.retry.path,state.retry.success):null} as ActionControl;
    }
    function ActionState({action}: {action: ActionControl}) { return h(React.Fragment,null,h(Notice,{error:true},action.error),h(Notice,null,action.note),action.retry?h(Button,{disabled:action.busy,onClick:action.retryLast},tr('重试同一请求')):null); }
    const PreviewContext = React.createContext(null);
    const PREVIEWABLE = /\.(?:md|markdown|txt|json|jsonl|log|ya?ml|toml|ini|csv|tsv|py|js|mjs|cjs|ts|tsx|jsx|sh|css|html|puml|mmd)$/i;
    const ABSOLUTE_PATH = /(^|\s)(\/[^\s`<>()（）\[\]]+)/g;
    /** Split plain text into strings and clickable file paths. */
    function pathNodes(value: unknown, keyBase: string, onOpenFile?: (path: string) => void): unknown[] {
      if (!onOpenFile) return [value];
      const parts: unknown[] = [], text = String(value ?? '');
      let last = 0, match: RegExpExecArray | null;
      ABSOLUTE_PATH.lastIndex = 0;
      while ((match = ABSOLUTE_PATH.exec(text)) !== null) {
        const start = match.index + match[1].length;
        if (start > last) parts.push(text.slice(last, start));
        const candidate = match[2];
        if (PREVIEWABLE.test(candidate)) parts.push(h('button',{key:keyBase+'-f'+(parts.length),type:'button',className:'dtc-file',onClick:()=>onOpenFile(candidate),title:tr('文件预览')},candidate.replace(/^.*\//,'')));
        else parts.push(candidate);
        last = start + candidate.length;
      }
      if (last < text.length) parts.push(text.slice(last));
      return parts;
    }
    function PreviewPanel({path,onClose}: {path: string; onClose(): void}) {
      const [state,setState] = React.useState({loading:true});
      React.useEffect(()=>{
        let cancelled=false;
        setState({loading:true});
        request('/plugins/dsh-task-center/file?'+new URLSearchParams({path}),{timeout:20000})
          .then((data: FileState)=>{if(!cancelled)setState({data});})
          .catch((error: unknown)=>{if(!cancelled)setState({error:message(error)});});
        return ()=>{cancelled=true;};
      },[path]);
      React.useEffect(()=>{
        const onKey=(event: KeyboardEvent)=>{if(event.key==='Escape')onClose();};
        window.addEventListener('keydown',onKey);
        return ()=>window.removeEventListener('keydown',onKey);
      },[onClose]);
      const data: FileState | undefined=state.data;
      const isMarkdown=/\.(md|markdown)$/i.test(data?.path||path);
      return h('div',{className:'dtc-preview-backdrop',onClick:onClose},
        h('section',{className:'dtc-preview',role:'dialog','aria-modal':'true','aria-label':tr('文件预览'),onClick:event=>event.stopPropagation()},
          h('header',{className:'dtc-preview-head'},h('span',{className:'dtc-preview-path',title:path},data?.path||path),h(Button,{onClick:onClose},tr('关闭'))),
          h(Notice,{error:true},state.error),
          state.loading?h('p',{role:'status'},tr('正在读取…')):null,
          data?(isMarkdown?h('div',{className:'dtc-reply-text'},h(Markdown,{text:data.text})):h('pre',{className:'dtc-preview-code'},data.text)):null));
    }
    function inlineMarkdown(source: unknown, keyBase: string, onOpenFile?: (path: string) => void): unknown[] {
      const nodes: unknown[] = [];
      const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/;
      let rest = String(source ?? '');
      let index = 0;
      while (rest) {
        const match = pattern.exec(rest);
        if (!match) { nodes.push(...pathNodes(rest, keyBase + '-tail', onOpenFile)); break; }
        if (match.index > 0) nodes.push(...pathNodes(rest.slice(0, match.index), keyBase + '-pre' + index, onOpenFile));
        const token = match[0];
        const key = keyBase + '-' + (index++);
        if (token.startsWith('`')) nodes.push(h('code', {key}, token.slice(1, -1)));
        else if (token.startsWith('**')) nodes.push(h('strong', {key}, token.slice(2, -2)));
        else if (token.startsWith('*')) nodes.push(h('em', {key}, token.slice(1, -1)));
        else {
          const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
          const label = link ? link[1] : token, href = link ? link[2] : '';
          // Only real web links become anchors; a local path stays text so a click cannot navigate the app away.
          if (/^https?:\/\//i.test(href)) nodes.push(h('a', {key, href, target: '_blank', rel: 'noreferrer noopener'}, label));
          else if (onOpenFile && href.startsWith('/') && PREVIEWABLE.test(href)) nodes.push(h('button', {key, type: 'button', className: 'dtc-file', onClick: () => onOpenFile(href), title: tr('文件预览')}, label));
          else nodes.push(h('code', {key}, label));
        }
        rest = rest.slice(match.index + token.length);
      }
      return nodes;
    }
    /** Small markdown subset for agent replies: headings, lists, quotes, code, rules, inline emphasis. */
    function Markdown({text:source}: {text: unknown}) {
      const onOpenFile = React.useContext(PreviewContext) as ((path: string) => void) | null;
      const inline = (value: string, key: string) => inlineMarkdown(value, key, onOpenFile ?? undefined);
      const lines = text(source).split('\n');
      const blocks: unknown[] = [];
      let paragraph: string[] = [], items: {ordered: boolean; rows: string[]} | null = null, quoted: string[] = [], fence: string[] | null = null, key = 0;
      const flushParagraph = () => { if (paragraph.length) { blocks.push(h('p', {key: 'p' + (key++)}, inline(paragraph.join(' '), 'p' + key))); paragraph = []; } };
      const flushItems = () => {
        if (!items) return;
        const tag = items.ordered ? 'ol' : 'ul';
        blocks.push(h(tag, {key: 'l' + (key++)}, ...items.rows.map((row, index) => h('li', {key: index}, inline(row, 'l' + key + '-' + index)))));
        items = null;
      };
      const flushQuote = () => { if (quoted.length) { blocks.push(h('blockquote', {key: 'q' + (key++)}, inline(quoted.join(' '), 'q' + key))); quoted = []; } };
      for (const line of lines) {
        if (fence) {
          if (/^\s*```/.test(line)) { blocks.push(h('pre', {key: 'c' + (key++)}, h('code', null, fence.join('\n')))); fence = null; }
          else fence.push(line);
          continue;
        }
        if (/^\s*```/.test(line)) { flushParagraph(); flushItems(); flushQuote(); fence = []; continue; }
        if (!line.trim()) { flushParagraph(); flushItems(); flushQuote(); continue; }
        const heading = /^(#{1,4})\s+(.*)$/.exec(line);
        if (heading) { flushParagraph(); flushItems(); flushQuote(); blocks.push(h('h' + Math.min(heading[1].length + 2, 6), {key: 'h' + (key++)}, inline(heading[2], 'h' + key))); continue; }
        if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { flushParagraph(); flushItems(); flushQuote(); blocks.push(h('hr', {key: 'r' + (key++)})); continue; }
        const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
        const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
        if (bullet || numbered) {
          flushParagraph(); flushQuote();
          const ordered = !!numbered;
          if (!items || items.ordered !== ordered) { flushItems(); items = {ordered, rows: []}; }
          items.rows.push((bullet || numbered)![1]);
          continue;
        }
        const quote = /^\s*>\s?(.*)$/.exec(line);
        if (quote) { flushParagraph(); flushItems(); quoted.push(quote[1]); continue; }
        flushItems(); flushQuote(); paragraph.push(line.trim());
      }
      flushParagraph(); flushItems(); flushQuote();
      if (fence) blocks.push(h('pre', {key: 'c' + (key++)}, h('code', null, fence.join('\n'))));
      return h(React.Fragment, null, ...blocks);
    }
    function Glyph(name: string, size=16): unknown {
      const paths: Record<string, string> = {
        run:'M7 4.5l12 7.5-12 7.5z',
        rerun:'M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5',
        follow:'M4 5h16v10H9l-5 4z',
        link:'M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
        chevronDown:'M7 10l5 5 5-5',
        chevronRight:'M10 7l5 5-5 5',
        board:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
        back:'M19 12H5M12 19l-7-7 7-7',
        refresh:'M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5',
        archive:'M4 7h16v13H4zM2 4h20v3H2zM9 11h6',
        close:'M6 6l12 12M18 6 6 18',
        more:'M5 12h.01M12 12h.01M19 12h.01',
        clock:'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
        alert:'M12 8v5M12 16h.01M10.3 3.9 2.7 17a1.6 1.6 0 0 0 1.4 2.4h15.8a1.6 1.6 0 0 0 1.4-2.4L13.7 3.9a1.6 1.6 0 0 0-2.8 0z',
        minus:'M5 12h14',
        chat:'M4 5h16v10H9l-5 4z',
        pause:'M8 5v14M16 5v14',
        pauseCircle:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 9v6M14 9v6',
        playCircle:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 8l6 4-6 4z',
        book:'M4 5h7v14H4zM13 5h7v14h-7z',
      };
      return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:name==='run'?'currentColor':'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:paths[name]||paths.run}));
    }
    function oneLine(value: unknown, limit=140): string {
      const line = text(value).replace(/\s+/g,' ').trim();
      return line.length > limit ? line.slice(0, limit - 1) + '…' : line;
    }
    function taskSummary(task: BoardTask, execution?: ExecutionRecord): string {
      const summary = task.summary;
      const own = typeof summary === 'string' ? summary : summary?.text;
      return execution?.summary?.text || own || task.result || '';
    }
    function verificationOf(execution?: ExecutionRecord): {label: string; tone: string} | null {
      const verification = execution?.verification;
      if (!verification?.contract?.enabled) return null;
      if (verification.applicability === 'goal-disabled') return {label:tr('验收未启用'),tone:'neutral'};
      const attempts = list(verification.attempts);
      if (!attempts.length) return {label:tr('验收'),tone:'wait'};
      const passed = attempts.at(-1)?.ok === true || attempts.at(-1)?.passed === true;
      return {label:passed ? tr('验收通过') : tr('验收未通过'),tone:passed ? 'success' : 'danger'};
    }
    function TaskRow({task,ctx,onChanged,defaultOpen=false}: {task: BoardTask; ctx: HostContext; onChanged?: () => void; defaultOpen?: boolean}) {
      const [open,setOpen] = React.useState(defaultOpen === true);
      const [follow,setFollow] = React.useState(false);
      const [followText,setFollowText] = React.useState('');
      const [note,setNote] = React.useState('');
      const action = useAction(()=>onChanged?.());
      const executions = list(task.executions);
      const execution = last(executions);
      const sessionId = execution?.sessionId || task.sessionId;
      const running = task.status === 'running';
      const archived = task.archivedAt != null;
      const reply = text(taskSummary(task,execution)).trim();
      const verification = verificationOf(execution);
      const navigate = (fn: () => unknown) => async () => { try { await fn(); setNote(''); } catch(error) { setNote(message(error)); } };
      const sendFollow = async (event: {preventDefault(): void}) => {
        event.preventDefault();setNote('');
        const owner = currentSession(ctx);
        if (!owner) return setNote(tr('请先从侧栏打开一个主管会话。'));
        if (!followText.trim()) return setNote(tr('请填写追加要求。'));
        const data = await action.run({action:'follow_up',taskId:task.id,text:followText.trim(),supervisorSessionId:owner,requestId:uuid()},API,tr('追加要求已登记；运行中的任务会在当前执行结束后继续。'));
        if (data) {setFollow(false);setFollowText('');}
      };
      const chips: Array<[string, string]> = ([
        task.model && [tr('模型'),task.model],
        task.permission && [tr('权限'),task.permission],
        task.reasoningEffort && [tr('推理强度'),task.reasoningEffort],
        task.workspaceId && [tr('工作区'),String(task.workspaceId).slice(0,8)],
        task.schedule?.cron && [tr('计划'),task.schedule.cron],
        task.schedule?.at && [tr('计划'),stamp(task.schedule.at)],
        list(task.tags).length && [tr('标签'),list(task.tags).slice(0,3).map(tag=>typeof tag==='string'?tag:tag?.name||tag?.label||'').filter(Boolean).join(' ')],
      ] as Array<[string, string] | false | undefined>).filter((chip): chip is [string, string] => Boolean(chip));
      return h('li',{className:'dtc-task','data-open':open?'true':'false','data-status':task.status||'','data-tone':statusTone(task.status),title:status(task.status)},
        h('div',{className:'dtc-task-line'},
          h('button',{type:'button',className:'dtc-caret','aria-expanded':open,'aria-label':tr('任务详情'),onClick:()=>setOpen((value: boolean)=>!value)},Glyph(open?'chevronDown':'chevronRight',14)),
          h('span',{className:'dtc-status-dot','data-tone':statusTone(task.status),title:status(task.status),'aria-hidden':'true'}),
          h('span',{className:'dtc-task-title',title:task.title||task.id},task.title||task.id),
          h('span',{className:'dtc-sr'},status(task.status)),
          sessionId?h('button',{type:'button',className:'dtc-icon','aria-label':tr('执行会话'),title:tr('执行会话'),onClick:navigate(()=>openSession(ctx,sessionId as string))},Glyph('link')):null),
        open?h('div',{className:'dtc-task-body'},
          h(Notice,{error:true},note),h(ActionState,{action}),
          reply?h('div',{className:'dtc-reply'},h('h3',null,tr('最后回答')),h('div',{className:'dtc-reply-text'},h(Markdown,{text:reply}))):null,
          chips.length?h('div',{className:'dtc-chips'},...chips.map(([label,value])=>h('span',{key:label,className:'dtc-chip'},tr`${label}：${value}`))):null,
          verification?h('div',{className:'dtc-chips'},h('span',{className:'dtc-chip'},verification.label)):null,
          task.description?(text(task.description).length>200
            ?h('details',null,h('summary',null,tr('描述')),h('div',{className:'dtc-reply-text'},h(Markdown,{text:task.description})))
            :h('div',{className:'dtc-reply-text'},h(Markdown,{text:task.description}))):null,
          h('div',{className:'dtc-actions'},
            h(Button,{onClick:navigate(()=>openBoard(ctx))},tr('打开看板')),
            sessionId?h(Button,{onClick:navigate(()=>openSession(ctx,sessionId as string))},tr('执行会话')):null,
            h(Button,{disabled:action.busy,onClick:()=>setFollow((value: boolean)=>!value)},tr('追加要求'))),
          follow?h('form',{onSubmit:sendFollow},h(Field,{label:tr('要求')},h('textarea',{value:followText,onChange:event=>setFollowText(event.target.value),maxLength:24000,required:true,disabled:action.busy})),h('div',{className:'dtc-actions'},h(Button,{type:'submit',primary:true,disabled:action.busy},tr('提交追加要求')),h(Button,{onClick:()=>setFollow(false),disabled:action.busy},tr('取消')))):null,
          executions.length?h('div',null,h('h3',null,tr('执行记录')),h('div',{className:'dtc-execs'},...executions.slice(-5).reverse().map(row=>h('div',{key:row.id,className:'dtc-exec'},
            h('span',{className:'dtc-muted'},stamp(row.startedAt)),
            h('span',{className:'dtc-status-dot','data-tone':statusTone(row.timedOut?'timeout':row.result||row.ownResult||'unknown'),title:status(row.timedOut?'timeout':row.result||row.ownResult||'unknown'),'aria-hidden':'true'}),h('span',{className:'dtc-sr'},status(row.timedOut?'timeout':row.result||row.ownResult||'unknown')),
            row.sessionId?h('button',{type:'button','aria-label':tr('执行会话'),onClick:navigate(()=>openSession(ctx,row.sessionId as string))},'🔗'):null,
            row.summary?.text?h('details',null,h('summary',null,tr('结论')),h('pre',null,text(row.summary.text))):null,
            row.error?h('span',{className:'dtc-error'},oneLine(row.error,80)):null)))):null,
          h(Identifiers,{items:[[tr('任务'),task.id],[tr('会话'),sessionId]]})):null);
    }
    function TasksSection({ctx}: {ctx: HostContext}) {
      const source = useResource<BoardState>('/api/task-board/state');
      const [showArchived,setShowArchived] = React.useState(false);
      const tasks = list(source.data?.tasks || source.data?.state?.tasks).filter(task => task.archivedAt != null || !isScheduledTask(task));
      const visible = tasks.filter(task=>showArchived||task.archivedAt==null);
      const order: Record<string, number> = {running:0,todo:1,failed:2,backlog:3,done:4};
      const sorted = visible.slice().sort((a,b)=>(order[a.status ?? '']??9)-(order[b.status ?? '']??9)||(b.updatedAt||0)-(a.updatedAt||0));
      return h('section',{className:'dtc-section'},
        h('div',{className:'dtc-head dtc-section-head'},
          h('div',{className:'dtc-section-title'},h('h2',null,tr('任务')),h('span',{className:'dtc-count','aria-label':tr`${sorted.length} 个任务`},String(sorted.length))),
          h('div',{className:'dtc-actions dtc-btn-group',role:'group','aria-label':tr('任务列表操作')},
            h(Button,{className:'dtc-icon-btn',onClick:source.refresh,title:tr('刷新'),'aria-label':tr('刷新')},Glyph('refresh',16)),
            h(Button,{className:'dtc-icon-btn','aria-pressed':showArchived,onClick:()=>setShowArchived((value: boolean)=>!value),title:showArchived?tr('隐藏已归档'):tr('显示已归档'),'aria-label':showArchived?tr('隐藏已归档'):tr('显示已归档')},Glyph('archive',16)))),
        h(SourceState,{source}),
        sorted.length?h('ul',{className:'dtc-tasks'},...sorted.map(task=>h(TaskRow,{key:task.id,task,ctx,onChanged:source.refresh}))):h('p',{className:'dtc-empty'},tr('暂无任务')));
    }
    function resultValue(data: JsonBody | null): ActionResult { return (data?.result ?? data?.value ?? data) as ActionResult; }
    function historyText(data: JsonBody | null): string {
      const value = resultValue(data);
      const records = list<HistoryRecord>(value?.records || value?.messages);
      if (!records.length) return text(value);
      return records.map((record: HistoryRecord) => {
        const event = (record.event || record) as HistoryEvent;
        const parts = event.data?.message?.content || event.data?.content || event.content;
        const content = list<HistoryPart>(parts).filter((part: HistoryPart)=>part?.type==='text').map((part: HistoryPart)=>part.text).join('\n');
        return content ? `${stamp(event.time)} · ${event.type || event.role || tr('消息')}\n${content}` : '';
      }).filter(Boolean).join('\n\n') || tr('此页没有文本消息。');
    }
    function DevicesPage({ctx}: {ctx: HostContext}) {
      const source = useSection<DeviceRow>('devices');
      const taskSource = useSection<BoardTask>('tasks');
      const [device,setDeviceRaw] = React.useState('');
      const [sessionId,setSessionId] = React.useState('');
      const [cwd,setCwd] = React.useState('');
      const [prompt,setPrompt] = React.useState('');
      const [follow,setFollow] = React.useState(null);
      const [followText,setFollowText] = React.useState('');
      const [result,setResult] = React.useState('');
      const [validation,setValidation] = React.useState('');
      const [owner,setOwner] = React.useState(()=>currentSession(ctx));
      const action = useAction(()=>{source.refresh();taskSource.refresh();remoteSource.refresh();});
      React.useEffect(()=>{
        const roster = service(ctx,'sessions')?.list;
        const sync=()=>setOwner(currentSession(ctx)); sync();
        return roster?.subscribe?.(sync);
      },[ctx]);
      const devices = list(source.value?.items);
      const selected = devices.find(d=>(d.id||d.deviceId||d.device)===device);
      const remoteSource = useSection<RemoteSessionRow>('remoteSessions',device,!!device);
      const sessions = list(remoteSource.value?.items);
      const tasks = list(taskSource.value?.items);
      const chooseDevice = (value?: string) => {setDeviceRaw(value);remoteSource.setPage(1);setSessionId('');const d=devices.find(d=>(d.id||d.deviceId||d.device)===value);setCwd(d?.workspaceRoots?.[0]||'');};
      const remote = async (kind: string) => {
        setValidation('');
        if (!device) return setValidation(tr('请先选择设备。'));
        if (kind !== 'create' && !sessionId) return setValidation(tr('请先选择执行会话。'));
        if (['create','prompt'].includes(kind) && !owner) return setValidation(tr('请先从侧栏打开一个主管会话，再回到任务中心。'));
        if (kind === 'create' && !cwd.startsWith('/')) return setValidation(tr('请填写设备允许的绝对工作目录。'));
        if (kind === 'prompt' && !prompt.trim()) return setValidation(tr('请填写任务或追加要求。'));
        const args = {action:kind,device,...(sessionId?{sessionId}:{}),...(kind==='create'?{cwd}:{}),...(kind==='prompt'?{text:prompt.trim()}:{})};
        const body = {action:'remote',args,...(['create','prompt'].includes(kind)?{supervisorSessionId:owner,requestId:uuid()}:{})};
        const data=await action.run(body,API,({create:tr('会话已创建。填写要求后点击发送任务。'),prompt:tr('要求已提交，请在执行状态中查看进展。'),cancel:tr('已请求暂停当前执行。'),history:tr('结果已读取。')} as Record<string, string>)[kind]);
        if (data) {
          const value=resultValue(data);
          if (kind==='create'&&value?.sessionId) setSessionId(value.sessionId);
          if (kind==='history') setResult(historyText(data));
          if (kind==='prompt') setPrompt('');
        }
      };
      const sendFollow = async (event: {preventDefault(): void}) => {
        event.preventDefault();setValidation('');
        if (!owner) return setValidation(tr('请先从侧栏打开一个主管会话。'));
        if (!followText.trim()) return setValidation(tr('请填写追加要求。'));
        const data=await action.run({action:'follow_up',taskId:follow.id,text:followText.trim(),supervisorSessionId:owner,requestId:uuid()},API,tr('追加要求已登记；运行中的任务会在当前执行结束后继续。'));
        if(data){setFollow(null);setFollowText('');}
      };
      return h('section',null,h('div',{className:'dtc-head'},h('span',{className:'dtc-muted'},tr('设备状态')),h(Button,{onClick:source.refresh},tr('刷新状态'))),h(SourceState,{source}),h('div',{className:'dtc-grid'},...devices.map((d,i)=>h('div',{key:d.id||d.deviceId||i,className:'dtc-card'},h('div',{className:'dtc-row'},h('h3',null,d.label||d.id||d.deviceId||d.device),h(Badge,{value:deviceBadgeValue(d),label:deviceBadgeLabel(d)})),h('p',{className:'dtc-muted'},tr`${d.sessionCount??'—'} 个会话`),d.error?h(Notice,{error:true},message(d.error)):null,d.listError?h(Notice,{error:true},tr('会话列表不可用')+'：'+(d.listError.code||'unavailable')):null,h(Button,{'aria-pressed':device===(d.id||d.deviceId||d.device),onClick:()=>chooseDevice(d.id||d.deviceId||d.device)},device===(d.id||d.deviceId||d.device)?tr('已选择'):tr('选择设备'))))),
        h(Pager,{source}),h('div',{className:'dtc-card'},h('h3',null,tr('派发任务')),owner?h(Identifiers,{items:[[tr('回报会话'),owner]]}):h(Notice,{error:true},tr('请先从侧栏打开主管会话，以接收回报。')),h('div',{className:'dtc-grid'},h(Field,{label:tr('设备')},h('select',{value:device,onChange:e=>chooseDevice(e.target.value),disabled:action.busy},h('option',{value:''},tr('请选择设备')),...devices.map(d=>h('option',{key:d.id||d.deviceId||d.device,value:d.id||d.deviceId||d.device},d.label||d.id||d.deviceId||d.device)))),h(Field,{label:tr('执行会话')},h('select',{value:sessionId,onChange:e=>setSessionId(e.target.value),disabled:action.busy},h('option',{value:''},tr('选择已有会话，或下方新建')),sessionId&&!sessions.some(s=>(s.sessionId||s.id)===sessionId)?h('option',{value:sessionId},sessionId):null,...sessions.map(s=>h('option',{key:s.sessionId||s.id,value:s.sessionId||s.id},`${s.title||s.projections?.values?.title||s.sessionId||s.id}${s.running?tr(' · 执行中'):''}`)))),h(Field,{label:tr('新会话工作目录'),wide:true},h('input',{value:cwd,onChange:e=>setCwd(e.target.value),placeholder:selected?.workspaceRoots?.join(tr(' 或 '))||tr('设备允许的绝对路径'),disabled:action.busy})),h(Field,{label:tr('任务内容 / 追加要求'),wide:true},h('textarea',{value:prompt,onChange:e=>setPrompt(e.target.value),maxLength:24000,disabled:action.busy,placeholder:tr('描述要执行的任务，或向选中会话补充要求…')}))),device?h('div',null,h(SourceState,{source:remoteSource}),h(Pager,{source:remoteSource})):null,h('div',{className:'dtc-actions'},h(Button,{disabled:action.busy||!device,onClick:()=>remote('create')},tr('新建执行会话')),h(Button,{primary:true,disabled:action.busy||!sessionId,onClick:()=>remote('prompt')},tr('发送要求')),h(Button,{disabled:action.busy||!sessionId,onClick:()=>remote('cancel')},tr('暂停执行')),h(Button,{disabled:action.busy||!sessionId,onClick:()=>remote('history')},tr('查看结果'))),h(Notice,{error:true},validation),h(ActionState,{action})),
        result?h('div',{className:'dtc-card'},h('div',{className:'dtc-head'},h('h3',null,tr('执行结果')),h(Button,{onClick:()=>setResult('')},tr('收起'))),h('pre',null,result)):null,
        follow?h('form',{className:'dtc-card',onSubmit:sendFollow},h('h3',null,tr`追加要求：${follow.title||follow.id}`),h(Field,{label:tr('要求')},h('textarea',{value:followText,onChange:e=>setFollowText(e.target.value),maxLength:24000,required:true,disabled:action.busy})),h('div',{className:'dtc-actions'},h(Button,{type:'submit',primary:true,disabled:action.busy},tr('提交追加要求')),h(Button,{disabled:action.busy,onClick:()=>setFollow(null)},tr('取消')))):null,
        h('h2',null,tr('任务与结果')),h(SourceState,{source:taskSource}),h(TaskRows,{tasks,ctx,onFollow:setFollow,onRemoteTask:(task: BoardTask)=>{chooseDevice(task.device);setSessionId(task.sessionId||'');setResult(task.summary||'');setValidation(tr('已选择该任务的执行会话，可在上方追加要求、暂停执行或查看结果。'));}}),
        h(Pager,{source:taskSource}),h(LocalSessions,{ctx}),h(NotificationStatus),h(FollowupStatus));
    }
    /**
     * Session ids the host's own conversation list never shows: subagent
     * children (`origin === 'subagent'`, at any depth) and the blank
     * "new session" placeholder. `session/list` carries all of them, so a table
     * fed from it lists one extra row per delegated child unless it applies the
     * same visibility rule. Read from the native session store because the panel
     * payload deliberately carries no projections.
     */
    function hiddenSessionIds(ctx: HostContext): Set<string> {
      const byId: Record<string, SessionRow>=ctx?.sessions?.list?.getSnapshot?.()?.byId||{};
      const hidden=new Set<string>();
      for(const [id,row] of Object.entries(byId)){
        if(row?.origin==='subagent'||(typeof row?.parentSessionId==='string'&&row.parentSessionId!=='')||row?.blank===true) hidden.add(id);
      }
      return hidden;
    }
    function LocalSessions({ctx}: {ctx: HostContext}) {
      const [open,setOpen]=React.useState(false);
      const source=useSection<SessionListRow>('sessions',undefined,open);
      const observation=source.data?.localSessionsObservation;
      const hidden=hiddenSessionIds(ctx);
      return h('details',{onToggle:e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}},h('summary',null,tr('本机会话')),open?h('div',null,h(SourceState,{source}),observation?h(Notice,{error:!!observation.error},`${observation.stale?tr('会话数据已过期；当前状态待确认。'):tr('最近采样：')} ${stamp(observation.observedAt)} · ${observation.source||'—'} ${message(observation.error||'')}`):null,h(Table,{head:[tr('会话'),tr('状态'),tr('操作')],rows:list(source.value?.items).filter(row=>!hidden.has((row.sessionId||row.id) as string)).map(row=>[row.title||row.sessionId,status(observation?.stale?'unknown':row.running?'running':row.status),h(Button,{onClick:()=>openSession(ctx,(row.sessionId||row.id) as string).catch(()=>{})},tr('执行会话'))])}),h(Pager,{source})):null);
    }
    function FollowupStatus() {
      const [open,setOpen]=React.useState(false);
      const source=useSection<FollowupRow>('followups',undefined,open);
      return h('details',{onToggle:e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}},h('summary',null,tr('追加要求记录')),open?h('div',null,h(SourceState,{source}),h(Table,{head:[tr('追加要求'),tr('状态'),tr('详情')],rows:list(source.value?.items).map(row=>[row.text,h(Badge,{value:row.status}),h(RecordDetail,{key:row.id,section:'followups',row})])}),h(Pager,{source})):null);
    }
    function NotificationStatus() {
      const [open,setOpen]=React.useState(false);
      const source=useSection<NotificationRow>('notifications',undefined,open);
      const action=useAction(source.refresh);
      const retry=(row: NotificationRow,channel: string)=>action.run({action:'notification_retry',id:row.id,channel},API,tr('已请求重试通知，请刷新查看送达状态。'));
      return h('details',{onToggle:e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}},h('summary',null,tr('通知送达记录')),open?h('div',null,h(SourceState,{source}),h(Notice,{error:true},message(source.data?.error||'')),h('p',{className:'dtc-muted'},tr`自动跟踪：${source.data?.automaticNotifications?tr('已启用'):tr('未就绪')} · 用户推送：${source.data?.pushEnabled?tr('已启用'):tr('未配置')}`),h(Table,{head:[tr('任务'),tr('执行结果'),tr('会话回报'),tr('用户通知'),tr('操作')],rows:list(source.value?.items).map(row=>[row.title||row.taskId,h(Badge,{value:row.result}),h(Badge,{value:row.chat?.status}),h(Badge,{value:row.push?.status}),h('div',{className:'dtc-actions'},h(RecordDetail,{key:row.id,section:'notifications',row}),row.chat?.status==='failed'?h(Button,{disabled:action.busy,onClick:()=>retry(row,'chat')},tr('重试会话回报')):null,row.push?.status==='failed'?h(Button,{disabled:action.busy,onClick:()=>retry(row,'push')},tr('重试用户通知')):null)])}),h(Pager,{source}),h(Button,{disabled:action.busy,onClick:()=>action.run({action:'retry'},'/plugins/dsh-task-center/notifications',tr('已请求重试通知，请刷新查看送达状态。'))},tr('重试待送达通知')),h(ActionState,{action})):null);
    }

    function jobDraft(job?: CronJob | null): JobDraft {
      return {id:job?.id||'',title:job?.title||'',command:job?.command?JSON.stringify(job.command,null,2):'["/usr/bin/python3", "/path/to/script.py"]',cron:job?.cron||'0 9 * * *',cwd:job?.cwd||'',timeoutSeconds:String(job?.timeoutSeconds||600),timeZone:job?.timeZone||'Asia/Shanghai',enabled:job?.enabled===true};
    }
    function jobInput(draft: JobDraft, editing: boolean): JobInput {
      const id=draft.id.trim();
      if (!editing && (!/^[a-zA-Z0-9_.-]{1,80}$/.test(id)||['__proto__','constructor','prototype','.','..'].includes(id))) throw new Error(tr('脚本 ID 需为 1–80 位字母、数字、点、横线或下划线。'));
      let command: unknown;try{command=JSON.parse(draft.command);}catch{throw new Error(tr('command 必须是合法 JSON 字符串数组，例如 ["python3", "script.py"]。'));}
      if(!Array.isArray(command)||!command.length||command.some(p=>typeof p!=='string'||p.includes('\0'))||!command[0].trim()) throw new Error(tr('command 必须是非空 argv 字符串数组。'));
      const cron=draft.cron.trim();if(cron.split(/\s+/).length!==5) throw new Error(tr('cron 需要五段：分 时 日 月 星期。'));
      const timeZone=draft.timeZone.trim();try{new Intl.DateTimeFormat('zh-CN',{timeZone});}catch{throw new Error(tr('请输入有效 IANA 时区，例如 Asia/Shanghai。'));}
      if(!timeZone) throw new Error(tr('请填写时区。'));
      const timeoutSeconds=Number(draft.timeoutSeconds);if(!Number.isInteger(timeoutSeconds)||timeoutSeconds<=0||timeoutSeconds>86400) throw new Error(tr('超时秒数必须是 1–86400 的整数。'));
      const cwd=draft.cwd.trim();if(cwd&&!cwd.startsWith('/')) throw new Error(tr('工作目录须为绝对路径，或留空使用默认目录。'));
      return {...(!editing?{id}:{}),title:draft.title.trim(),command,cron,cwd,timeZone,timeoutSeconds,enabled:draft.enabled===true} as JobInput;
    }
    function JobEditor({job,onClose,onSaved}: {job?: CronJob | null; onClose(): void; onSaved?: () => void}) {
      const [draft,setDraft]=React.useState(()=>jobDraft(job));
      const [error,setError]=React.useState('');
      const action=useAction(onSaved);
      const set=(key: string,value: string | boolean)=>setDraft((old: JobDraft)=>({...old,[key]:value}));
      const submit=async (event: {preventDefault(): void})=>{event.preventDefault();setError('');try{const input=jobInput(draft,!!job);const body=job?{action:'update',jobId:job.id,patch:input}:{action:'create',job:input};const data=await action.run(body,'/plugins/dsh-cron/action',tr('脚本已保存'));if(data)onClose();}catch(e){setError(message(e));}};
      return h('form',{className:'dtc-card',onSubmit:submit,'aria-label':job?tr('编辑脚本'):tr('创建脚本')},h('h3',null,job?tr('编辑脚本'):tr('创建脚本')),h('div',{className:'dtc-grid'},...[
        ['id',tr('脚本 ID'),'text'],['title',tr('名称'),'text'],['cron',tr('cron（分 时 日 月 星期）'),'text'],['timeZone',tr('时区'),'text'],['cwd',tr('工作目录（可留空）'),'text'],['timeoutSeconds',tr('超时（秒）'),'number']
      ].map(([key,label,type])=>h(Field,{key,label},h('input',{type,value:draft[key],required:['id','cron','timeZone','timeoutSeconds'].includes(key),min:type==='number'?1:undefined,disabled:action.busy||(key==='id'&&!!job),onChange:e=>set(key,e.target.value)}))),h(Field,{label:tr('命令与参数（JSON 数组）'),wide:true},h('textarea',{value:draft.command,required:true,spellCheck:false,onChange:e=>set('command',e.target.value),disabled:action.busy}))),h('label',{className:'dtc-row'},h('input',{type:'checkbox',checked:draft.enabled,onChange:e=>set('enabled',e.target.checked),disabled:action.busy}),tr('保存后启用定时调度')),h('p',{className:'dtc-muted'},tr('首项为可执行文件，后续为参数；shell 脚本请填写文件路径。')),h(Notice,{error:true},error),h(ActionState,{action}),h('div',{className:'dtc-actions'},h(Button,{type:'submit',primary:true,disabled:action.busy},action.busy?tr('保存中…'):tr('保存脚本')),h(Button,{onClick:onClose,disabled:action.busy},tr('取消'))));
    }
    function CronPage() {
      const source=useResource<CronState>('/plugins/dsh-cron/state');
      const [editor,setEditor]=React.useState(undefined);
      const [filter,setFilter]=React.useState('');
      const action=useAction(()=>source.refresh());
      const jobs=list(source.data?.jobs);
      const run=async(job: CronJob,kind: string)=>action.run({action:kind,jobId:job.id},'/plugins/dsh-cron/action',kind==='run'?tr('运行请求已提交，请刷新查看结果。'):kind==='enable'?tr('脚本已启用'):tr('脚本已停用'));
      return h('section',null,h('div',{className:'dtc-head'},h('span',{className:'dtc-muted'},tr`${jobs.length} 个脚本`),h('div',{className:'dtc-actions'},h(Button,{primary:true,onClick:()=>setEditor(null),disabled:editor!==undefined},tr('创建脚本')),h(Button,{onClick:source.refresh},tr('刷新')))),h(SourceState,{source}),h(Notice,{error:true},list<string>(source.data?.warnings).join('\n')),editor!==undefined?h(JobEditor,{key:editor?.id||'new',job:editor,onClose:()=>setEditor(undefined),onSaved:source.refresh}):null,h(ActionState,{action}),h(Table,{head:[tr('脚本'),tr('计划'),tr('状态'),tr('执行时间'),tr('操作')],rows:jobs.map(job=>[
        h('div',null,h('strong',null,job.title||job.id),h(Identifiers,{items:[[tr('脚本'),job.id]]}),job.error?h(Notice,{error:true},text(job.error)):null),h('div',null,job.cron,h('div',{className:'dtc-muted'},job.timeZone)),h(Badge,{value:job.error?'failed':job.managedBy?'managed':job.exhausted?'exhausted':job.running?'running':job.enabled?'enabled':'disabled'}),h('div',null,tr`下次：${stamp(job.nextRunAt)}`,h('div',{className:'dtc-muted'},tr`上次：${stamp(job.lastRun?.finishedAt||job.lastRun?.startedAt||job.lastRun?.endedAt)}`)),h('div',{className:'dtc-actions'},h(Button,{disabled:action.busy||!!job.error||!!job.managedBy,onClick:()=>run(job,job.enabled?'disable':'enable')},job.enabled?tr('停用'):tr('启用')),h(Button,{disabled:action.busy||!!job.error||!!job.managedBy||job.running,onClick:()=>run(job,'run')},tr('运行一次')),h(Button,{disabled:editor!==undefined||!!job.managedBy||!Array.isArray(job.command)||job.mode==='once'||job.at!=null,onClick:()=>setEditor(job),title:job.mode==='once'||job.at!=null?tr('一次性脚本保留原计划；此简易编辑器仅编辑 cron 脚本'):!Array.isArray(job.command)?tr('等待后端提供可编辑命令'):undefined},tr('编辑')),h(Button,{onClick:()=>setFilter(job.id)},tr('结果')))
      ]),empty:tr('尚未创建定时脚本。')}),h('div',{className:'dtc-head'},h('h2',null,tr('执行结果')),h('select',{'aria-label':tr('筛选脚本结果'),value:filter,onChange:e=>setFilter(e.target.value)},h('option',{value:''},tr('全部脚本')),...jobs.map(job=>h('option',{key:job.id,value:job.id},job.title||job.id)))),h(Table,{head:[tr('脚本'),tr('开始 / 结束'),tr('结果'),tr('输出')],rows:list(source.data?.runs).filter(run=>!filter||run.jobId===filter).slice(-40).reverse().map(run=>[run.title||run.jobId,h('div',null,stamp(run.startedAt),h('div',{className:'dtc-muted'},stamp(run.finishedAt||run.endedAt))),h('div',null,h(Badge,{value:run.timedOut?'timeout':run.error||run.spawnError?'failed':(run.exit??run.exitCode??run.code)===0?'succeeded':(run.exit??run.exitCode??run.code)!=null?'failed':(run.finishedAt||run.endedAt)?'unknown':'running'}),h('div',{className:'dtc-muted'},run.error||run.spawnError?text(run.error||run.spawnError):tr`退出码 ${run.exit??run.exitCode??run.code??'—'}`)),h('details',null,h('summary',null,tr('查看输出')),h('pre',null,text(run.stdout||run.stdoutTail||tr('无标准输出'))),run.stderr||run.stderrTail?h('pre',null,text(run.stderr||run.stderrTail)):null)])}));
    }

    function sourceOf(ctx: HostContext, sessionId: string): string | undefined {
      if (Object.prototype.hasOwnProperty.call(IMPORTED_SOURCES,sessionId)) return IMPORTED_SOURCES[sessionId];
      const row=service(ctx,'sessions')?.list?.getSnapshot?.()?.byId?.[sessionId];
      for(const title of [row?.title,row?.displayTitle,row?.projections?.values?.title]){const match=typeof title==='string'&&/(?:^|[^a-z0-9])(hermes|codex)(?=$|[^a-z0-9])/i.exec(title);if(match)return match[1].toLowerCase();}
      return undefined;
    }
    class Boundary extends React.Component {
      constructor(props: {children?: unknown}){super(props);this.state={error:''};}
      static getDerivedStateFromError(error: unknown){return{error:message(error)};}
      render(){return this.state.error?h(Notice,{error:true},tr`此页暂时无法显示：${this.state.error}`):this.props.children;}
    }
    function Collapsible({title,children}: {title?: unknown; children?: unknown}) {
      const [open,setOpen] = React.useState(false);
      return h('details',{className:'dtc-details',onToggle:event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}},h('summary',null,title),open?children:null);
    }
    /* ---------- scheduled tasks view ---------- */
    const CADENCE_KEYS: readonly string[] = ['daily','weekly','monthly','monitor','custom'];
    function schedLabel(key: string): string {
      const labels: Record<string, string> = {daily:tr('日更'),weekly:tr('周更'),monthly:tr('月更'),monitor:tr('监测'),custom:tr('自定义'),paused:tr('已暂停')};
      return labels[key] || tr('自定义');
    }
    function isScheduledTask(task?: BoardTask): boolean {
      const schedule = task?.schedule;
      return !!schedule && !!(schedule.cron || schedule.nextRunAt != null || schedule.mode === 'once');
    }
    function schedCadence(task?: BoardTask): string {
      const tags = list(task?.tags).map(tag => typeof tag === 'string' ? tag : tag?.name || '');
      if (tags.includes('silent-monitor')) return 'monitor';
      const fields = String(task?.schedule?.cron || '').trim().split(/\s+/);
      if (fields.length === 5) {
        if (fields[4] !== '*' && fields[4] !== '?') return 'weekly';
        if (fields[3] !== '*' && fields[3] !== '?') return 'monthly';
        if (fields[2] !== '*' && fields[2] !== '?') return 'monthly';
        return 'daily';
      }
      return task?.schedule?.mode === 'once' ? 'custom' : 'custom';
    }
    function schedEnabled(task?: BoardTask): boolean { return task?.schedule?.enabled === true; }
    function schedNextAt(task?: BoardTask): number | undefined {
      const value = task?.schedule?.nextRunAt ?? (task?.schedule?.mode === 'once' ? task?.schedule?.at : undefined);
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    }
    function schedDay(ms: number): string {
      const date = new Date(ms), now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      const diff = Math.round((target.getTime() - start.getTime()) / 86400000);
      if (diff === 0) return tr('今天');
      if (diff === 1) return tr('明天');
      if (diff === 2) return tr('后天');
      return `${date.getMonth()+1}-${String(date.getDate()).padStart(2,'0')}`;
    }
    function schedClock(ms?: number): string { return new Date(ms as number).toLocaleTimeString(activeLocale, {hour12:false, hour:'2-digit', minute:'2-digit'}); }
    function schedStamp(ms?: number | null): string {
      if (ms == null) return '—';
      const date = new Date(ms as number);
      if (Number.isNaN(date.getTime())) return '—';
      return date.toLocaleString(activeLocale, {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false});
    }
    function schedNextLabel(task?: BoardTask): string {
      if (!schedEnabled(task)) return tr('已暂停调度');
      const ms = schedNextAt(task);
      if (!ms) return tr('未排期');
      if (ms < Date.now() - 60000) return tr('已逾期');
      return `${schedDay(ms)} ${schedClock(ms)}`;
    }
    function schedSameDay(ms: number): boolean {
      const date = new Date(ms), now = new Date();
      return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
    }
    function execResult(execution?: ExecutionRecord): string {
      if (!execution) return 'unknown';
      if (execution.endedAt == null) return 'running';
      return execution.timedOut ? 'timeout' : (execution.result || execution.ownResult || 'unknown');
    }
    function execText(execution?: ExecutionRecord): string { return text(execution?.summary?.text).trim(); }
    function execSilent(execution?: ExecutionRecord): boolean {
      if (execResult(execution) !== 'succeeded') return false;
      const value = execText(execution).replace(/\s+/g, '').toLowerCase();
      return value === '[silent]' || value === 'no_reply' || value === '';
    }
    function schedEnded(task?: BoardTask): boolean {
      const schedule = task?.schedule;
      if (schedule?.endedAt != null || schedule?.endedReason != null) return true;
      return schedule?.mode === 'once' && typeof schedule.at === 'number' && schedule.at < Date.now() && schedule.enabled !== true;
    }
    function schedSkipped(task?: BoardTask): boolean {
      const schedule = task?.schedule;
      return schedule?.skippedAt != null && (schedule?.lastTriggeredAt == null || schedule.skippedAt > schedule.lastTriggeredAt);
    }
    function schedState(task: BoardTask): SchedState {
      const execution = list(task.executions).at(-1);
      if (task.status === 'running' || execResult(execution) === 'running') return {tone:'active', label:tr('执行中'), short:tr('执行中'), key:'running'};
      if (schedEnded(task)) return {tone:'neutral', label:tr('调度已结束'), short:tr('已结束'), key:'ended'};
      if (!schedEnabled(task)) return {tone:'neutral', label:tr('已暂停'), short:tr('暂停'), key:'paused'};
      if (!execution) return {tone:'wait', label:tr('未跑过'), short:tr('未跑过'), key:'idle'};
      const result = execResult(execution);
      if (result === 'failed' || result === 'timeout') return {tone:'danger', label:tr('上次失败'), short:tr('失败'), key:'failed'};
      if (result === 'cancelled') return {tone:'neutral', label:tr('已取消'), short:tr('已取消'), key:'cancelled'};
      if (result === 'unknown') return {tone:'wait', label:tr('待确认'), short:tr('待确认'), key:'unknown'};
      if (execSilent(execution)) return {tone:'success', label:tr('上次静默'), short:tr('静默'), key:'silent'};
      return {tone:'success', label:tr('上次成功'), short:tr('成功'), key:'ok'};
    }
    function execTone(execution?: ExecutionRecord): string {
      const result = execResult(execution);
      if (result === 'failed' || result === 'timeout') return 'danger';
      if (result === 'running') return 'active';
      if (result === 'cancelled') return 'neutral';
      if (result === 'unknown') return 'wait';
      return 'success';
    }
    function schedPreview(value: unknown, limit = 240): string {
      const plain = text(value)
        .replace(/^\[truncated \d+ chars\]\s*/, '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/[*_`>#|-]{1,}/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return plain.length > limit ? plain.slice(0, limit - 1) + '…' : plain;
    }
    function schedResultText(execution?: ExecutionRecord): string {
      if (!execution) return tr('未跑过');
      const result = execResult(execution);
      if (result === 'failed' || result === 'timeout') return tr('失败');
      if (result === 'running') return tr('执行中');
      if (result === 'cancelled') return tr('已取消');
      if (result === 'unknown') return tr('待确认');
      if (execSilent(execution)) return tr('静默');
      return tr('成功');
    }
    function SchedReader({ctx, task, execution, onClose}: {ctx: HostContext; task: BoardTask; execution: ExecutionRecord; onClose(): void}) {
      const preview = React.useContext(PreviewContext);
      const dialog = React.useRef(null);
      const body = React.useRef(null);
      const [state, setState] = React.useState({loading:true, text:'', error:''});
      const [actionError, setActionError] = React.useState('');
      const labels = {code:{copyLabel:tr('复制'),copiedLabel:tr('已复制')}, footnotes:tr('脚注')};
      React.useEffect(() => {
        const node = dialog.current;
        if (!node) return undefined;
        try { node.showModal(); } catch {}
        const frame = requestAnimationFrame(() => body.current?.focus());
        return () => { cancelAnimationFrame(frame); try { if (node.open) node.close(); } catch {} };
      }, []);
      React.useEffect(() => {
        const node = dialog.current;
        if (!node) return undefined;
        const closed = () => onClose?.();
        node.addEventListener('close', closed);
        return () => node.removeEventListener('close', closed);
      }, [onClose]);
      React.useEffect(() => {
        let cancelled = false;
        const summary = execText(execution);
        const load = async () => {
          let full = '';
          let fullError = '';
          try {
            const sessionId = execution?.sessionId;
            const seq = execution?.summary?.seq;
            const page = ctx?.remote?.session?.page;
            if (sessionId && typeof seq === 'number' && typeof page === 'function') {
              const response = await page.call(ctx.remote!.session, {address:{kind:'session', sessionId}, throughSeq:seq, maxMessages:40}) as {ok?: boolean; error?: {message?: unknown} | unknown; value?: unknown} | undefined;
              if (response?.ok === false) throw new Error(text((response?.error as {message?: unknown})?.message || response?.error));
              const value = (response?.value ?? response) as {records?: unknown[]} | undefined;
              const records = list<RemoteRecord>(value?.records);
              let hit: RemoteEvent | RemoteRecord | undefined;
              for (const record of records) { const event: RemoteEvent | RemoteRecord = record?.event || record; if (event?.type === 'assistant/message' && event.seq === seq) { hit = event; break; } }
              if (!hit) for (const record of records) { const event: RemoteEvent | RemoteRecord = record?.event || record; if (event?.type === 'assistant/message' && (event.seq ?? 0) <= seq) hit = event; }
              if (hit) full = list<RemotePart>(hit?.data?.message?.content).filter((part: RemotePart) => part?.type === 'text').map((part: RemotePart) => part.text).join('\n').trim();
            }
          } catch (error) { full = ''; fullError = message(error); }
          if (!cancelled) {
            const content = full || summary;
            const silent = execSilent(execution) && (content === '' || /^\[?silent\]?$/i.test(content.trim()));
            const truncated = full === '' && /^\[truncated \d+ chars\]/.test(summary);
            let text = silent ? tr('本轮没有新增内容（[SILENT]），按策略已归档。') : (content.replace(/^\[truncated \d+ chars\]\s*/, '') || tr('本轮没有可读文本。'));
            const failed = execution && ['failed','timeout'].includes(execResult(execution));
            // The local `text` above shadows the module's text() helper in this
            // scope; the branch therefore throws. It is kept verbatim (the cast
            // only lets the shadowed call through the type checker).
            if (failed && full === '' && summary === '' && (text as unknown as (value: unknown) => string)(execution?.error).trim()) text = tr('执行失败：{0}', (text as unknown as (value: unknown) => string)(execution.error).trim());
            const chunk = truncated ? (summary.match(/^\[truncated (\d+) chars\]/) || [])[1] : undefined;
            const error = chunk ? tr('摘要已截断，仅显示后 {0} 字。', chunk) : (fullError ? tr('完整结果读取失败（{0}），以下是摘要。', fullError) : '');
            setState({loading:false, text, error});
          }
        };
        load();
        return () => { cancelled = true; };
      }, [ctx, execution?.id]);
      const artifacts = React.useMemo(() => {
        const paths = new Map<string, true>();
        const candidates: string[] = [];
        for (const match of state.text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) candidates.push(match[1]);
        for (const match of state.text.matchAll(/`([^`]+)`/g)) candidates.push(match[1].trim());
        for (const match of state.text.matchAll(/(?:^|\s)(\/[^\s`<>()（）\[\]]+)/g)) candidates.push(match[1].trim());
        for (const value of candidates) {
          const path = value.replace(/[。，；：、,.!?;:'"”’)\]]+$/g, '');
          if (path.startsWith('/') && PREVIEWABLE.test(path)) paths.set(path, true);
        }
        return [...paths.keys()].slice(0, 8);
      }, [state.text]);
      const meta = [schedStamp(execution?.endedAt || execution?.startedAt), execution ? schedResultText(execution) : '', schedLabel(schedCadence(task))].filter(Boolean).join(' · ');
      const trap = (event: KeyboardEvent) => {
        if (event.key !== 'Tab') return;
        const nodes = [...(dialog.current?.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])') || [])].filter(node => !node.disabled && node.offsetParent !== null);
        if (!nodes.length) return;
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      };
      return h('dialog', {ref:dialog, className:'dtc-reader', 'aria-labelledby':'dtc-reader-title', onClose:onClose,
        onClick:event => { if (event.target === event.currentTarget) onClose(); }, onKeyDown:trap},
        h('header', {className:'dtc-reader-head'},
          h('div', {style:{minWidth:0, flex:'1 1 auto'}}, h('h2', {id:'dtc-reader-title'}, task.title || task.id), h('div', {className:'dtc-reader-meta'}, meta)),
          h('div', {className:'dtc-reader-actions'},
            execution?.sessionId ? h('button', {type:'button', className:'dtc-iconbtn', title:tr('打开会话'), 'aria-label':tr('打开会话'), onClick:() => openSession(ctx, execution.sessionId as string).catch((error: unknown) => setActionError(message(error)))}, Glyph('chat', 16)) : null,
            h('button', {type:'button', className:'dtc-iconbtn dtc-reader-close', title:tr('关闭'), 'aria-label':tr('关闭'), onClick:onClose}, Glyph('close', 16)))),
        h('div', {className:'dtc-reader-body', ref:body, tabIndex:0, role:'document', 'aria-label':tr('本轮结果全文'), 'aria-busy':state.loading},
          h(Notice, {error:true}, state.error),
          h(Notice, {error:true}, actionError),
          state.loading ? h('p', {className:'dtc-reader-note', role:'status'}, tr('正在读取本轮结果…'))
            : h('div', {className:'dtc-reader-prose'}, h(MarkdownDelegateProvider, {openFile:(path: string) => { onClose(); preview?.(path); }}, h(MarkdownText, {text:state.text, labels}))),
          artifacts.length ? h('div', {className:'dtc-reader-art'}, ...artifacts.map((path: string) => h('button', {key:path, type:'button', className:'dtc-sched-chip', title:path, onClick:() => { onClose(); preview?.(path); }}, Glyph('book', 11), path.split('/').pop()))) : null),
        );
    }

    function SchedRunDialog({task, busy, onClose, onConfirm}: {task: BoardTask; busy: boolean; onClose(): void; onConfirm(): void}) {
      const dialog = React.useRef(null);
      React.useEffect(() => {
        const node = dialog.current;
        if (!node) return undefined;
        try { node.showModal(); } catch {}
        const frame = requestAnimationFrame(() => document.getElementById('dtc-run-cancel')?.focus());
        return () => { cancelAnimationFrame(frame); try { if (node.open) node.close(); } catch {} };
      }, []);
      React.useEffect(() => {
        const node = dialog.current;
        if (!node) return undefined;
        const closed = () => onClose?.();
        node.addEventListener('close', closed);
        return () => node.removeEventListener('close', closed);
      }, [onClose]);
      return h('dialog', {ref:dialog, className:'dtc-reader dtc-confirm', 'aria-labelledby':'dtc-run-title dtc-run-task', 'aria-describedby':'dtc-run-desc'},
        h('header', {className:'dtc-reader-head'},
          h('div', {style:{minWidth:0, flex:'1 1 auto'}}, h('h2', {id:'dtc-run-title'}, tr('立即运行这个任务？')), h('div', {id:'dtc-run-desc', className:'dtc-reader-meta'}, tr('会消耗模型额度；跑完后结果回到这里，不会新建侧栏会话。'))),
          h(Button, {className:'dtc-reader-close', onClick:onClose, 'aria-label':tr('关闭')}, Glyph('close',16))),
        h('div', {className:'dtc-confirm-body'}, h('p', {id:'dtc-run-task'}, task.title || task.id), task.schedule?.cron ? h('p', {className:'dtc-muted'}, tr`cron：${task.schedule.cron}`) : null),
        h('footer', {className:'dtc-confirm-foot'},
          h(Button, {id:'dtc-run-cancel', onClick:onClose, disabled:busy}, tr('取消')),
          h(Button, {primary:true, onClick:onConfirm, disabled:busy}, tr('立即运行'))));
    }
    function SchedRow({ctx, task, open, onToggle, onChanged}: {ctx: HostContext; task: BoardTask; open: boolean; onToggle(): void; onChanged?: () => void}) {
      const [note, setNote] = React.useState({text:'', error:false});
      const [busy, setBusy] = React.useState(false);
      const [reader, setReader] = React.useState(null);
      const [runOpen, setRunOpen] = React.useState(false);
      const state = schedState(task);
      const executions = list(task.executions);
      const last = executions.at(-1);
      const labels = {code:{copyLabel:tr('复制'),copiedLabel:tr('已复制')}, footnotes:tr('脚注')};
      const post = async (action: SchedAction) => {
        setBusy(true); setNote({text:'', error:false});
        try {
          const response = await fetch('api/task-board/action', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({requestId:uuid(), action})});
          const data = await response.json().catch(() => ({})) as JsonBody;
          if (!response.ok || data.ok === false) throw new Error((data.error as string) || ('HTTP ' + response.status));
          setNote({text: action.kind === 'run' ? tr('已提交运行请求') : action.patch?.enabled ? tr('已启用调度') : (state.key === 'running' ? tr('已暂停后续调度；当前这轮仍会继续。') : tr('已暂停调度')), error:false});
          onChanged?.();
        } catch (error) { setNote({text:message(error), error:true}); }
        finally { setBusy(false); }
      };
      const toggle = () => post({kind:'set-schedule', taskId:task.id, patch:{enabled:!schedEnabled(task)}});
      const run = () => setRunOpen(true);
      const strategy = task.reuseSession === true ? tr('复用') : task.reuseSession === false ? tr('独立') : null;
      const ended = schedEnded(task);
      const skipped = schedSkipped(task);
      const lastText = execText(last);
      const lastBody = execSilent(last) ? tr('静默') : lastText ? schedPreview(lastText) : (['failed','timeout'].includes(execResult(last)) && text(last?.error).trim() ? text(last!.error).trim() : tr('本轮没有可读文本。'));
      const overdue = schedEnabled(task) && (schedNextAt(task) ?? Infinity) < Date.now() - 60000;
      const metaText = !schedEnabled(task) ? tr('已暂停') : overdue ? tr('已逾期') : schedNextLabel(task);
      return h('li', {className:'dtc-sched-row', 'data-open':open ? 'true' : 'false', id:'dtc-sched-' + task.id},
        h('div', {className:'dtc-sched-line', onClick:event => { if (!event.target.closest('button')) onToggle(); }},
          h('span', {className:'dtc-status-dot', 'data-tone':overdue || skipped ? 'wait' : state.tone, title:state.label, 'aria-hidden':'true'}),
          h('button', {type:'button', className:'dtc-sched-title', title:task.title || task.id, 'aria-expanded':open, 'aria-controls':'dtc-sched-body-' + task.id, onClick:onToggle}, task.title || task.id),
          h('span', {className:'dtc-sched-meta', 'data-tone':overdue || state.key === 'failed' ? 'danger' : undefined, title:state.label},
            metaText,
            skipped ? h('span', {className:'dtc-sched-flag', title:tr('上次触发被跳过'), role:'img', 'aria-label':tr('上次触发被跳过')}, Glyph('alert', 11)) : null),
          h('button', {type:'button', className:'dtc-iconbtn dtc-sched-power', 'data-enabled':schedEnabled(task) ? 'true' : 'false', 'aria-disabled':busy || ended, 'aria-busy':busy, 'aria-label':tr`${task.title || task.id}：自动调度`, title:ended ? tr('计划已结束') : schedEnabled(task) ? tr('暂停调度') : tr('启用调度'), onClick:busy || ended ? undefined : toggle}, Glyph(schedEnabled(task) ? 'pauseCircle' : 'playCircle', 16))),
        h(Notice, {error:note.error}, note.text),
        open ? h('div', {className:'dtc-sched-body', id:'dtc-sched-body-' + task.id},
          last ? h('div', {className:'dtc-sched-reply'}, lastBody) : null,
          h('div', {className:'dtc-sched-actions'},
            h('button', {type:'button', className:'dtc-iconbtn', disabled:busy || state.key === 'running', title:state.key === 'running' ? tr('当前这轮仍在运行') : tr('立即运行'), 'aria-label':tr('立即运行'), onClick:run}, Glyph('play', 16)),
            last?.sessionId ? h('button', {type:'button', className:'dtc-iconbtn', title:tr('打开会话'), 'aria-label':tr('打开会话'), onClick:() => openSession(ctx, last.sessionId as string).catch((error: unknown) => setNote({text:message(error), error:true}))}, Glyph('chat', 16)) : null,
            h('button', {type:'button', className:'dtc-iconbtn', title:tr('打开看板'), 'aria-label':tr('打开看板'), onClick:() => { try { openBoard(ctx); } catch (error) { setNote({text:message(error), error:true}); } }}, Glyph('board', 16)),
            last ? h('button', {type:'button', className:'dtc-textbtn', onClick:() => setReader({execution:last})}, tr('全文')) : null),
          !last ? h('p', {className:'dtc-muted'}, tr('还没有执行记录。')) : null,
          executions.length ? h('div', null,
            h('h3', null, tr('最近执行')),
            h('ul', {className:'dtc-sched-execs'}, ...executions.slice(-5).reverse().map(execution => h('li', {key:execution.id},
              h('button', {type:'button', className:'dtc-exec-open', 'aria-label':`${schedStamp(execution.endedAt || execution.startedAt)} · ${schedResultText(execution)} · ${execSilent(execution) ? tr('静默') : schedPreview(execText(execution), 50)}`, onClick:() => setReader({execution})},
                h('time', null, schedStamp(execution.endedAt || execution.startedAt)),
                h('span', {className:'dtc-status-dot', 'data-tone':execTone(execution), 'aria-hidden':'true'}),
                h('span', {className:'w'}, execSilent(execution) ? tr('静默') : (schedPreview(execText(execution), 70) || (['failed','timeout'].includes(execResult(execution)) && text(execution?.error).trim() ? text(execution.error).trim() : tr('无文本')))),
                Glyph('chevronRight', 13))))) ) : null,
          h('div', {className:'dtc-sched-strategy'},
            strategy ? h('span', {className:'dtc-sched-chip'}, Glyph('refresh', 11), strategy) : null,
            task.schedule?.cron ? h('span', {className:'dtc-sched-chip'}, Glyph('clock', 11), task.schedule.cron) : null,
            ended ? h('span', {className:'dtc-sched-chip', 'data-tone':'danger'}, Glyph('alert', 11), tr('已结束')) : null,
            skipped ? h('span', {className:'dtc-sched-chip', 'data-tone':'danger'}, Glyph('alert', 11), tr('跳过')) : null)) : null,
        runOpen ? h(SchedRunDialog, {task, busy, onClose:() => setRunOpen(false), onConfirm:() => { setRunOpen(false); post({kind:'run', taskId:task.id}); }}) : null,
        reader ? h(SchedReader, {ctx, task, execution:reader.execution, onClose:() => setReader(null)}) : null);
    }
    function ScheduledPage({ctx}: {ctx: HostContext}) {
      const source = useResource<BoardState>('/api/task-board/state');
      const [filter, setFilter] = React.useState('all');
      const [openId, setOpenId] = React.useState('');
      const [openGroups, setOpenGroups] = React.useState(() => new Set<string>(['daily']));
      const rows = list(source.data?.tasks).filter(task => !task.archivedAt && isScheduledTask(task))
        .map(task => ({task, cadence:schedCadence(task), state:schedState(task)}));
      const enabledRows = rows.filter(row => schedEnabled(row.task));
      const counts = CADENCE_KEYS.reduce<Record<string, number>>((map, key) => ({...map, [key]:enabledRows.filter(row => row.cadence === key).length}), {});
      const pausedCount = rows.filter(row => !schedEnabled(row.task)).length;
      const filters: Array<{key: string; label: string; n: number}> = [{key:'all', label:tr('全部'), n:rows.length}, ...CADENCE_KEYS.map(key => ({key, label:schedLabel(key), n:counts[key] ?? 0})), {key:'paused', label:tr('已暂停'), n:pausedCount}].filter(item => item.key === 'all' || item.n > 0);
      const visible = filter === 'all' ? rows : filter === 'paused' ? rows.filter(row => !schedEnabled(row.task)) : rows.filter(row => row.cadence === filter && schedEnabled(row.task));
      const agenda = visible.filter(row => schedEnabled(row.task) && (schedNextAt(row.task) ?? 0) > Date.now() - 60000 && schedSameDay(schedNextAt(row.task) as number))
        .sort((a,b) => (schedNextAt(a.task) ?? 0) - (schedNextAt(b.task) ?? 0));
      const groups: readonly string[] = ['daily','weekly','monthly','monitor','custom'];
      const groupOf = (key: string) => visible.filter(row => row.cadence === key && schedEnabled(row.task));
      const paused = visible.filter(row => !schedEnabled(row.task));
      const openRow = (id: string) => { setOpenId((current: string) => current === id ? '' : id); };
      const showGroup = (key: string, open: boolean) => setOpenGroups((previous: Set<string>) => { const next = new Set(previous); if (open) next.add(key); else next.delete(key); return next; });
      const reveal = (id: string) => {
        const row = rows.find(item => item.task.id === id);
        if (!row) return;
        const key = schedEnabled(row.task) ? row.cadence : 'paused';
        setFilter('all'); setOpenId(id); showGroup(key, true);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const node = document.getElementById('dtc-sched-' + id);
          node?.scrollIntoView({block:'start', behavior:'smooth'});
          node?.querySelector<HTMLElement>('.dtc-sched-title')?.focus();
        }));
      };
      return h('section', {className:'dtc-sched'},
        h('div', {className:'dtc-schedbar'},
          h('span', {className:'dtc-schedcount'}, tr`${rows.length} 个计划${pausedCount ? ' · ' + pausedCount + ' 暂停' : ''}`),
          h('span', {className:'dtc-spacer'}),
          h('button', {type:'button', className:'dtc-iconbtn', 'aria-label':tr('刷新'), title:tr('刷新'), onClick:source.refresh}, Glyph('refresh', 16)),
          h('button', {type:'button', className:'dtc-iconbtn', 'aria-label':tr('打开看板'), title:tr('打开看板'), onClick:() => { try { openBoard(ctx); } catch (error) { console.error(error); } }}, Glyph('board', 16))),
        h(SourceState, {source}),
        source.data?.scheduler?.error ? h(Notice, {error:true}, tr('调度错误：{0}', source.data.scheduler.error)) : null,
        h('div', {className:'dtc-schedfilters', role:'group', 'aria-label':tr('按周期筛选')},
          ...filters.map(item => h('button', {key:item.key, type:'button', className:'dtc-schedfilter', 'aria-pressed':filter === item.key, onClick:() => setFilter(item.key)}, h('span', null, item.label), item.n ? h('span', {className:'n'}, String(item.n)) : null))),
        source.data && !source.loading && !source.error && rows.length === 0 ? h('p', {className:'dtc-empty'}, tr('还没有定时任务。')) : null,
        source.data && !source.loading && !source.error && rows.length > 0 && !visible.length ? h('p', {className:'dtc-empty'}, filter === 'paused' ? tr('没有已暂停的计划') : tr('当前筛选没有计划')) : null,
        agenda.length ? h('div', null,
          h('div', {className:'dtc-section-head'}, h('h2', null, tr('今天还会跑')), h('span', {className:'dtc-muted'}, tr`${agenda.length} 项`)),
          h('ol', {className:'dtc-agenda'}, ...agenda.map(({task}) => h('li', {key:task.id}, h('button', {type:'button', onClick:() => reveal(task.id)},
            h('time', null, schedClock(schedNextAt(task))),
            h('span', {className:'dtc-status-dot', 'data-tone':schedState(task).tone, 'aria-hidden':'true'}),
            h('span', {className:'t'}, task.title || task.id),
            Glyph('chevronRight', 14)))))) : null,
        ...groups.map(key => {
          const items = groupOf(key).slice().sort((a,b) => (schedNextAt(a.task) ?? Infinity) - (schedNextAt(b.task) ?? Infinity));
          if (!items.length) return null;
          return h('details', {key, className:'dtc-sgroup', open:openGroups.has(key), onToggle:event => showGroup(key, event.currentTarget.open)},
            h('summary', null, h('span', {className:'nm', role:'heading', 'aria-level':3}, schedLabel(key)), h('span', {className:'n'}, String(items.length)), h('span', {className:'chev'}, Glyph('chevronRight', 13))),
            h('ul', {className:'dtc-sched-list'}, ...items.map(row => h(SchedRow, {key:row.task.id, ctx, task:row.task, open:openId === row.task.id, onToggle:() => openRow(row.task.id), onChanged:source.refresh}))));
        }),
        paused.length ? h('details', {className:'dtc-sgroup', open:openGroups.has('paused'), onToggle:event => showGroup('paused', event.currentTarget.open)},
          h('summary', null, h('span', {className:'nm'}, tr('已暂停')), h('span', {className:'n'}, String(paused.length)), h('span', {className:'chev'}, Glyph('chevronRight', 13))),
          h('ul', {className:'dtc-sched-list'}, ...paused.map(row => h(SchedRow, {key:row.task.id, ctx, task:row.task, open:openId === row.task.id, onToggle:() => openRow(row.task.id), onChanged:source.refresh})))) : null,
        h('div', {className:'dtc-section'},
          h('details', {className:'dtc-sgroup'},
            h('summary', null, h('span', {className:'nm'}, tr('脚本')), h('span', {className:'chev'}, Glyph('chevronRight', 13))),
            h(Boundary, null, h(CronPage)))));
    }
    function Page({ctx}: {ctx: HostContext}) {
      const selection=useObservable<{activePanelId?: string | null}>(service(ctx,'layout')?.panelInfo);
      const locale=useObservable<{active?: string}>(service(ctx,'locale'));
      activeLocale=locale.active||'en';
      const [error,setError]=React.useState('');
      const [view,setView]=React.useState('tasks');
      const [preview,setPreview]=React.useState(null);
      const back=()=>{try{service(ctx,'layout')?.selectPanel(null);}catch(e){setError(message(e));}};
      const board=()=>{try{openBoard(ctx);}catch(e){setError(message(e));}};
      return h(Active.Provider,{value:selection.activePanelId===PANEL},h(PreviewContext.Provider,{value:setPreview},h('main',{className:'dtc','data-dsh-task-center':'1'},h('style',null,CSS),
        h('header',{className:'dtc-head dtc-page-head'},h('h1',null,tr('任务中心')),h('div',{className:'dtc-actions dtc-btn-group',role:'group','aria-label':tr('页面操作')},h(Button,{className:'dtc-icon-btn dtc-accent',onClick:board,title:tr('打开任务看板'),'aria-label':tr('打开任务看板')},Glyph('board',18)),h(Button,{className:'dtc-icon-btn',onClick:back,title:tr('返回对话'),'aria-label':tr('返回对话')},Glyph('back',18)))),
        h(Notice,{error:true},error),
        h('nav',{className:'dtc-views','aria-label':tr('视图')},
          h('button',{type:'button','aria-pressed':view==='tasks',onClick:()=>setView('tasks')},tr('任务')),
          h('button',{type:'button','aria-pressed':view==='scheduled',onClick:()=>setView('scheduled')},tr('定时任务'))),
        view==='scheduled'
          ? h(Boundary,null,h(ScheduledPage,{ctx}))
          : h(React.Fragment,null,
              h(Boundary,null,h(TasksSection,{ctx})),
              h('div',{className:'dtc-stack'},
                h(Collapsible,{title:tr('设备与会话')},h(Boundary,null,h(DevicesPage,{ctx}))),
                h(Collapsible,{title:tr('通知与记录')},h(Boundary,null,h(NotificationStatus),h(FollowupStatus),h(LocalSessions,{ctx}))))),
        preview?h(PreviewPanel,{path:preview,onClose:()=>setPreview(null)}):null)));
    }
    function Icon({size=18}: {size?: number}) { return h('svg',{'data-dsh-panel-entry':PANEL,width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.6,'aria-hidden':true},h('rect',{x:3,y:3,width:18,height:18,rx:4}),h('path',{d:'m7 8 1.5 1.5L11 7M13 8h4M7 14h3M13 14h4M7 18h10'})); }
    // The board's tag bar is a <details> after the vendored patch; this keeps it one line until opened.
    const GLOBAL_CSS = `
      html .dsh-mmd-bar,html .dsh-plantuml-head{display:flex;align-items:center;flex-wrap:nowrap;overflow-x:auto;gap:6px;padding:3px 8px;scrollbar-width:thin}
      html .dsh-mmd-bar::-webkit-scrollbar,html .dsh-plantuml-head::-webkit-scrollbar{height:4px}
      html .dsh-mmd-badge{font-size:11px;line-height:1;margin-right:auto;padding:0 4px}
      html .dsh-mmd-btn{flex:0 0 auto;white-space:nowrap;min-width:0;min-height:30px;padding:0 8px;font-size:11.5px;line-height:1.3;border-radius:5px}
      html .dsh-mmd-action-slot{flex:0 0 auto;gap:4px}
      html .dsh-plantuml-head{font-size:11px}
      html .dsh-plantuml-seg>button,html .dsh-plantuml-action{flex:0 0 auto;white-space:nowrap;padding:0 7px}
      html .md-code-block:has(.dsh-mmd[data-view='diagram'])>div:has(>[data-code-block-banner]),html .md-code-block:has(.dsh-plantuml)>div:has(>[data-code-block-banner]){display:none}

      @container (max-width: 768px) {
        [data-dsh-taskboard-board] .Sr3ygG_board{gap:8px;padding:0 10px 12px}
        [data-dsh-taskboard-board] .Sr3ygG_boardHeader{flex-wrap:wrap;gap:6px;min-height:0;padding:6px 0}
        [data-dsh-taskboard-board] .Sr3ygG_boardTools{flex-wrap:wrap;justify-content:flex-start;gap:6px;width:100%;margin:0;overflow:visible}
        [data-dsh-taskboard-board] .Sr3ygG_boardTools>button{height:34px;min-height:34px;padding:0 10px;font-size:12px}
        [data-dsh-taskboard-board] .Sr3ygG_boardTools>.Sr3ygG_primaryButton{width:34px;min-width:34px;padding:0;justify-content:center;border-radius:8px}
        [data-dsh-taskboard-board] .Sr3ygG_search{flex:1 1 140px;min-width:90px;height:34px;font-size:12px}
        [data-dsh-taskboard-board] .Sr3ygG_projectFilter>.Sr3ygG_select{height:34px;font-size:12px;padding-inline:8px}
        [data-dsh-taskboard-board] .Sr3ygG_toolbarTagFilter>summary{height:34px;min-height:34px;padding:0 9px}
        [data-dsh-taskboard-board] .Sr3ygG_columns{display:flex;flex-direction:column;gap:8px;overflow-x:hidden;overflow-y:auto;padding:0 0 16px;scroll-snap-type:none}
        [data-dsh-taskboard-board] .Sr3ygG_column{flex:none;min-height:0;width:auto;border-radius:10px;scroll-snap-align:none;scroll-snap-stop:normal}
        [data-dsh-taskboard-board] .Sr3ygG_columnHeader{min-height:34px;padding:6px 10px}
        [data-dsh-taskboard-board] .Sr3ygG_cards{flex:none;max-height:none;overflow:visible;padding:0 8px 8px}
        [data-dsh-taskboard-board] .Sr3ygG_columnEmpty{padding:8px 10px;text-align:left;font-size:12px;line-height:1.5}
        [data-dsh-taskboard-board]:has(.Sr3ygG_card) .Sr3ygG_column:not(:has(.Sr3ygG_card)){display:none}
        [data-dsh-taskboard-board] > header [class$="_boardTools"] > button::before,
        [data-dsh-taskboard-board] > header [data-dsh-part="tag-filter"] > summary::before{content:none!important;background:none!important;mask:none!important}
        [data-dsh-taskboard-board] > header [class$="_boardTools"] > button,
        [data-dsh-taskboard-board] > header [data-dsh-part="tag-filter"] > summary{height:36px!important;min-height:36px!important;block-size:36px!important;min-block-size:36px!important}
        [data-dsh-taskboard-board][data-dsh-toolbar-layout="compact"] .Sr3ygG_boardTools > button[type="button"],
        [data-dsh-taskboard-board][data-dsh-toolbar-layout="compact"] .Sr3ygG_toolbarTagFilter > summary{height:36px!important;min-height:36px!important;block-size:36px!important;min-block-size:36px!important}
        [data-dsh-taskboard-board] [data-dsh-part="card"]{display:grid!important;grid-template-columns:minmax(0,1fr) auto!important;grid-template-areas:"title title" "meta status";column-gap:8px!important;row-gap:6px!important;align-items:center!important;padding:10px 12px!important}
        [data-dsh-taskboard-board] [data-dsh-part="card"] > *{grid-column:auto!important}
        [data-dsh-taskboard-board] [data-dsh-part="card"] > [data-dsh-part="card-open"]{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;grid-area:auto!important}
        [data-dsh-taskboard-board] [data-dsh-part="card"] > :not([data-dsh-part="card-open"]){position:relative;z-index:1}
        [data-dsh-taskboard-board] [class$="_cardTitleRow"]{grid-area:title!important;min-width:0}
        [data-dsh-taskboard-board] [class$="_cardTitle"]{font-size:13px!important;line-height:1.45!important;white-space:normal!important;display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
        [data-dsh-taskboard-board] [class$="_cardMeta"]{grid-area:meta!important;display:flex!important;align-items:center!important;gap:6px!important;min-width:0!important;font-size:11px!important}
        [data-dsh-taskboard-board] [class$="_cardStatus"]{grid-area:status!important;justify-self:end!important;display:inline-flex!important;align-items:center!important;font-size:11px!important;color:var(--dsw-alias-label-tertiary)!important;white-space:nowrap!important;min-width:0!important}
        [data-dsh-taskboard-board] [class$="_cardStatusText"]{display:inline-flex!important;align-items:center!important;gap:4px!important}
        [data-dsh-taskboard-board] [class$="_cardDecoration"]{display:inline-flex!important;align-items:center!important}
        [data-dsh-taskboard-board] [class$="_cardSchedule"]{font-size:11px!important;color:var(--dsw-alias-label-tertiary)!important;display:inline-flex!important;align-items:center!important;gap:3px!important}
        [data-dsh-taskboard-board] [data-dsh-part="card-excerpt"],
        [data-dsh-taskboard-board] [data-dsh-part="card-tags"],[data-dsh-taskboard-board] [class$="_cardTags"],
        [data-dsh-taskboard-board] [class$="_cardTime"]{display:none!important}
        [data-dsh-taskboard-board] [data-dsh-part="card-title"]{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:normal}
        [data-dsh-taskboard-board] [data-dsh-part="card"]{padding:8px 10px;row-gap:4px}
      }

      /* Sidebar: one icon row. The custom sidebar keeps achievements/context
         in a fixed lead group and puts task center/board/settings in a second
         scrollable strip; merging the wrappers removes both the split and the
         few-pixel horizontal scroll. */
      [data-window-drag]:has(> .dshsn-toolsWrap[data-wide="true"]) > .dshsn-lead,
      [data-window-drag]:has(> .dshsn-toolsWrap[data-wide="true"]) > .dshsn-toolsWrap,
      [data-window-drag]:has(> .dshsn-toolsWrap[data-wide="true"]) .dshsn-tools{display:contents}
      /* Board mobile: the shell reserves a 48px top strip for the sidebar
         toggle, which leaves the board toolbar alone on the next line. Pull
         board panels into that strip and reserve the toggle's left space in
         the toolbar instead, so the two share one row. */

      .dtc-bf-button{width:36px;height:36px;min-height:36px;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;justify-content:center;position:relative;cursor:pointer;flex:none}
      .dtc-bf-button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
      .dtc-bf-button[data-active="true"]{color:var(--dsw-alias-state-business-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 45%,transparent)}
      .dtc-bf-button[data-active="true"]::after{content:'';position:absolute;top:6px;right:6px;width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-state-business-primary)}
      .dtc-bf{width:min(420px,calc(100vw - 24px));padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-shadow-lv3)}
      .dtc-bf::backdrop{background:rgba(10,12,16,.42)}
      .dtc-bf-inner{display:flex;flex-direction:column;max-height:min(80vh,640px)}
      .dtc-bf-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px 10px;border-bottom:1px solid var(--dsw-alias-separator-primary)}
      .dtc-bf-head h2{margin:0;font-size:15px;font-weight:600}
      .dtc-bf-icon{width:32px;height:32px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
      .dtc-bf-icon:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
      .dtc-bf-body{display:flex;flex-direction:column;gap:10px;padding:14px 16px;overflow-y:auto}
      .dtc-bf-field{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}
      .dtc-bf-input{box-sizing:border-box;width:100%;height:38px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-specific-input-major,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;outline:none}
      .dtc-bf-input:focus{border-color:var(--dsw-alias-state-business-primary)}
      .dtc-bf-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-top:2px}
      .dtc-bf-tags{display:flex;flex-wrap:wrap;gap:6px;min-height:24px;max-height:176px;overflow-y:auto;padding-right:2px;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l3) transparent}
      .dtc-bf-tags::-webkit-scrollbar{width:6px}
      .dtc-bf-tags::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l3);border-radius:999px}
      .dtc-bf-chip{min-height:30px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;line-height:1.2}
      .dtc-bf-chip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
      .dtc-bf-chip[data-state="include"]{color:var(--dsw-alias-state-business-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent)}
      .dtc-bf-chip[data-state="exclude"]{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);text-decoration:line-through}
      .dtc-bf-hint{margin:0;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
      .dtc-bf-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--dsw-alias-separator-primary)}
      .dtc-bf-clear,.dtc-bf-apply{height:34px;padding:0 14px;border-radius:8px;font:inherit;font-size:13px;cursor:pointer;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary)}
      .dtc-bf-clear:hover{background:var(--dsw-alias-interactive-bg-hover)}
      .dtc-bf-apply{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-state-business-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font-weight:600}
      [data-dsh-taskboard-board] [data-dtc-filter-hidden]{display:none!important}
      .dtc-bf-empty{margin:12px;padding:24px 12px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:12px}
      [data-dtc-filter-empty="true"]{display:none!important}
      @media (max-width: 768px) {
        [class$="_mainPanel"]:has([data-dsh-taskboard-view]){padding-top:0!important}
        [data-dsh-taskboard-board] > header{padding-left:56px!important}
      }
`;
    const BOARD_CSS = [
      'details[data-dsh-part="tag-filter"]{display:inline-flex;align-items:center;gap:6px;flex-wrap:nowrap;max-width:100%}',
      'details[data-dsh-part="tag-filter"]>summary{cursor:pointer;list-style:none;white-space:nowrap;user-select:none;padding:2px 8px;border:1px solid var(--dsw-alias-border-l2,color-mix(in srgb,currentColor 20%,transparent));border-radius:6px;font-size:12px}',
      'details[data-dsh-part="tag-filter"]>summary::-webkit-details-marker{display:none}',
      'details[data-dsh-part="tag-filter"]>summary::after{content:"▾";margin-left:6px;font-size:10px;opacity:.65}',
      'details[data-dsh-part="tag-filter"]:not([open])>*:not(summary){display:none!important}',
      'details[data-dsh-part="tag-filter"][open]{flex-wrap:wrap;row-gap:6px}',
      'details[data-dsh-part="tag-filter"][open]>summary{background:color-mix(in srgb,currentColor 8%,transparent)}',
      // Keep the vendored board intact. Scope overrides to its public root and
      // CSS-module local-name suffixes, never a build-specific hash.
      `[data-dsh-taskboard-board] > header button{height:auto;min-height:30px;white-space:normal}
       [data-dsh-taskboard-board] > header button[class*="_primaryButton"]{background:var(--dsw-alias-button-primary-fill,#175cbb);color:var(--dsw-alias-label-primary-foreground,#fff)}
       [data-dsh-taskboard-board] > header button[class*="_primaryButton"]:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#124b99)}
       [data-dsh-taskboard-board] :is(button,input,select,summary):focus-visible{outline:2px solid var(--dsw-alias-label-link,#175cbb);outline-offset:2px}
       [data-dsh-taskboard-board] [data-dsh-part="card"] [class$="_cardMeta"]{flex-wrap:wrap;gap:4px 6px;height:auto}
       [data-dsh-taskboard-board] [data-dsh-part="card"] [class$="_cardTags"]{flex-wrap:wrap;gap:4px;height:auto}
       [data-dsh-taskboard-board] [data-dsh-part="card"] [data-dsh-part="tag-badge"]{max-width:100%;white-space:normal;overflow-wrap:break-word;height:auto}
       @container (max-width:768px){
         [data-dsh-taskboard-board]{gap:6px;padding:8px}
         [data-dsh-taskboard-board] > header{gap:4px 8px}
         [data-dsh-taskboard-board] > header > h2{flex:0 0 auto;font-size:15px;white-space:normal}
         [data-dsh-taskboard-board] > header > span{flex:1 1 140px;min-width:0;margin:0;font-size:11px;line-height:1.35;white-space:normal;overflow:visible;overflow-wrap:break-word}
         [data-dsh-taskboard-board] > header > div{gap:6px;flex:1 0 100%;min-width:0;justify-content:flex-start}
         [data-dsh-taskboard-board] > header > div > label{flex:0 1 calc(42% - 3px);min-width:0;gap:4px}
         [data-dsh-taskboard-board] > header > div > label > span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
         [data-dsh-taskboard-board] [data-dsh-part="project-filter"]{width:100%;min-width:0;max-width:100%;padding-inline:6px}
         [data-dsh-taskboard-board] > header > div > input[type="search"]{flex:1 1 calc(58% - 3px);width:0;min-width:0;padding-inline:8px}
         [data-dsh-taskboard-board] > header > div > button{flex:0 1 auto;min-width:44px;padding:5px 9px}
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"]{margin:0;gap:4px}
         [data-dsh-taskboard-board] [data-dsh-part="card"]{--dsh-tb-card-gap:4px}
         [data-dsh-taskboard-board] [data-dsh-part="card-time"]{white-space:normal}
       }
       @media(pointer:coarse){
         [data-dsh-taskboard-board] > header :is(button,input,select),
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"] :is(summary,button){min-height:44px;min-width:44px}
         [data-dsh-taskboard-board] > header :is(input,select){font-size:16px}
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"] > summary{display:inline-flex;align-items:center}
       }`,
      // Layout refinement (2026-11-22): a compact header and one reliable
      // vertical scroll area per column on phones; the status stripe is already
      // carried by the column and the result badge, so the card loses its
      // 3px accent rail.
      `@container (max-width:768px){
         [data-dsh-taskboard-board]{padding:8px 10px 12px;gap:8px}
         [data-dsh-taskboard-board] > header{gap:4px 8px;margin:0}
         [data-dsh-taskboard-board] > header > h2{font-size:16px}
         [data-dsh-taskboard-board] > header > [class$="_detailMeta"]{font-size:10px;line-height:1.2;margin:0;flex:1 0 100%;opacity:.72}
         [data-dsh-taskboard-board] [class$="_columns"]{overscroll-behavior:contain}
         [data-dsh-taskboard-board] [class$="_cards"]{overscroll-behavior:contain;scrollbar-width:thin;padding-bottom:max(14px,env(safe-area-inset-bottom))}
       }
       [data-dsh-taskboard-board] [data-dsh-part="card"]{--dsh-tb-card-stripe:0px}
       [data-dsh-taskboard-board] [class$="_cardResult"]{box-sizing:border-box;width:8px;height:8px;min-width:8px;padding:0;border:0;border-radius:50%;font-size:0;line-height:0;color:transparent!important;background:var(--dsw-alias-state-warn-primary,#b8860b)!important}
       [data-dsh-taskboard-board] [class$="_cardResult"][data-result=succeeded]{background:var(--dsw-alias-state-success-primary,#18703b)!important}
       [data-dsh-taskboard-board] [class$="_cardResult"][data-result=failed]{background:var(--dsw-alias-state-error-primary,#b32630)!important}
       [data-dsh-taskboard-board] [class$="_cardResult"][data-result=cancelled]{background:var(--dsw-alias-label-tertiary,#777)!important}`,
      // Phone header compaction (2026-11-22): one project/search row, one
      // button row, a compact tag row, and no host-meta row. The board's own
      // stylesheet loads after this one, so these layout overrides are marked
      // important on purpose.
      `@container (max-width:768px){
         [data-dsh-taskboard-board]{padding:8px 10px 4px!important;gap:6px!important}
         [data-dsh-taskboard-board] > header{gap:6px 8px!important;margin:0!important}
         [data-dsh-taskboard-board] > header > button[data-dsh-center-view-back]{width:36px!important;min-width:36px!important;min-height:36px!important;padding:0!important;justify-content:center!important}
         [data-dsh-taskboard-board] > header > button[data-dsh-center-view-back] > span{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip-path:inset(50%)!important;white-space:nowrap!important}
         [data-dsh-taskboard-board] > header > h2{font-size:16px!important;line-height:1.25!important}
         [data-dsh-taskboard-board] > header > [class$="_detailMeta"]{display:none!important}
         [data-dsh-taskboard-board]{position:relative}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"]{display:flex!important;flex-wrap:wrap!important;gap:6px!important;width:100%!important;flex:1 0 100%!important;margin:0!important;align-items:center!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > label{flex:1 1 calc(50% - 3px)!important;min-width:0!important;display:block!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > label > span{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip-path:inset(50%)!important;white-space:nowrap!important}
         [data-dsh-taskboard-board] [data-dsh-part="project-filter"]{width:100%!important;min-width:0!important;min-height:36px!important;font-size:13px!important;padding:0 8px!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > [class$="_search"]{flex:1 1 calc(50% - 3px)!important;width:0!important;min-width:0!important;min-height:36px!important;font-size:13px!important;padding:0 8px!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button{flex:0 0 36px!important;width:36px!important;min-width:36px!important;height:36px!important;min-height:36px!important;padding:0!important;font-size:0!important;display:inline-flex!important;align-items:center!important;justify-content:center!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button::before{content:'';width:16px;height:16px;background:currentColor;flex:none}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button[data-dsh-part="subtask-filter"]::before{mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M4 6h16M4 12h10M4 18h7'/%3E%3C/svg%3E") center/16px 16px no-repeat}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button:not([data-dsh-part="subtask-filter"]):not([class*="_primaryButton"])::before{mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.8'%3E%3Cpath d='M4 7h16v13H4zM2 4h20v3H2zM9 11h6'/%3E%3C/svg%3E") center/16px 16px no-repeat}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button[class*="_primaryButton"]::before{display:none!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button[class*="_primaryButton"] svg{width:16px!important;height:16px!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button[data-dsh-part="subtask-filter"]{border-radius:8px 0 0 8px!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button[data-dsh-part="subtask-filter"] + button{border-radius:0 8px 8px 0!important;margin-left:-1px!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button[class*="_primaryButton"]{margin-left:6px!important}
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button[data-active=true],
         [data-dsh-taskboard-board] > header > [class$="_boardTools"] > button[data-active=true]:hover{background:transparent!important;color:var(--dsw-alias-state-business-primary,#175cbb)!important;border-color:color-mix(in srgb,currentColor 45%,transparent)!important}
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"]{position:relative!important;align-self:flex-end!important;width:36px!important;height:36px!important;margin:-42px 0 0 0!important;padding:0!important;flex:none!important;z-index:4!important}
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"] > summary{width:36px!important;height:36px!important;padding:0!important;font-size:0!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;border:1px solid var(--dsw-alias-border-l2,color-mix(in srgb,currentColor 20%,transparent))!important;border-radius:8px!important;background:transparent!important;list-style:none!important}
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"] > summary::-webkit-details-marker{display:none!important}
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"] > summary::before{content:'';width:16px;height:16px;background:currentColor;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linejoin='round'%3E%3Cpath d='M3 5h18l-7 8v6l-4 2v-8z'/%3E%3C/svg%3E") center/16px 16px no-repeat}
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"] > summary::after{display:none!important}
         [data-dsh-taskboard-board] [data-dsh-part="tag-filter"][open]{position:fixed!important;left:10px!important;right:10px!important;bottom:10px!important;top:auto!important;width:auto!important;height:auto!important;max-height:min(60vh,520px)!important;overflow:auto!important;-webkit-overflow-scrolling:touch!important;margin:0!important;padding:8px!important;background:var(--dsw-alias-bg-layer-2,#fff)!important;border:1px solid var(--dsw-alias-border-l2,#ccc)!important;border-radius:12px!important;box-shadow:0 8px 28px color-mix(in srgb,#000 22%,transparent)!important;z-index:20!important}
       }`,
    ].join('\n');
    /** Label icon-only board controls from their own text, once, as a tooltip. */
    function labelBoardControls(): void {
      if (typeof document === 'undefined') return;
      const board = document.querySelector('[data-dsh-taskboard-board]');
      if (!board) return;
      for (const control of board.querySelectorAll<HTMLElement>('header button, [data-dsh-part="tag-filter"] > summary')) {
        if (control.title) continue;
        const label = (control.textContent || '').replace(/\s+/g, ' ').trim();
        if (label) control.title = label;
      }
    }

    /**
     * Board filter popover: the vendored board renders a permanent search
     * input. Replace it with a funnel button and a dialog that supports both
     * include and exclude text/labels, filtering the rendered cards in place.
     */
    function installBoardFilter(ctx: HostContext): (() => void) | undefined {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || !document.body) return undefined;
      const state = {include:'', exclude:'', tags:new Map<string, string>()};
      let button: HTMLButtonElement | null = null;
      let dialog: HTMLDialogElement | null = null;
      let includeInput: HTMLInputElement | null = null;
      let excludeInput: HTMLInputElement | null = null;
      let tagWrap: HTMLElement | null = null;
      let draft = new Map<string, string>();
      let scheduled = false;

      const tf = (key: string): string => translate(service(ctx,'locale')?.getSnapshot?.()?.active || activeLocale, key);
      const terms = (value: string): string[] => String(value || '').toLowerCase().split(/\s+/).filter(Boolean);
      const findBoard = (): Element | null => document.querySelector('[data-dsh-taskboard-board]');
      const findCards = (board: Element | null): Element[] => [...(board?.querySelectorAll('[data-dsh-part="card"]') || [])];
      const cardTags = (card: Element): string[] => [...card.querySelectorAll('[data-dsh-part="tag-badge"]')]
        .map(item => (item.textContent || '').trim()).filter(Boolean);
      const isFiltered = (): boolean => !!(state.include || state.exclude || state.tags.size);

      function updateButton(): void {
        if (!button) return;
        button.dataset.active = isFiltered() ? 'true' : 'false';
        button.title = tf('筛选任务');
        button.setAttribute('aria-label', tf('筛选任务'));
      }

      function renderTags(): void {
        if (!tagWrap) return;
        const board = findBoard();
        const counts = new Map<string, number>();
        for (const card of findCards(board)) {
          for (const tag of cardTags(card)) counts.set(tag, (counts.get(tag) || 0) + 1);
        }
        const tags = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh')).map(([name]) => name);
        const label = dialog!.querySelector('[data-tags-label]');
        if (label) label.textContent = tf('标签') + ' · ' + tags.length;
        tagWrap.textContent = '';
        if (!tags.length) {
          const empty = document.createElement('span');
          empty.className = 'dtc-bf-hint';
          empty.textContent = tf('没有标签');
          tagWrap.append(empty);
          return;
        }
        for (const tag of tags) {
          const value = draft.get(tag) || '';
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'dtc-bf-chip';
          chip.dataset.state = value || 'neutral';
          chip.dataset.tag = tag;
          chip.textContent = (value === 'include' ? '＋ ' : value === 'exclude' ? '− ' : '') + tag;
          chip.title = tf('点击标签切换：包含 / 排除 / 不筛选') + ' · ' + (counts.get(tag) || 0);
          chip.addEventListener('click', () => {
            const next = !value ? 'include' : value === 'include' ? 'exclude' : '';
            if (next) draft.set(tag, next); else draft.delete(tag);
            renderTags();
          });
          tagWrap.append(chip);
        }
      }

      function ensureDialog(): HTMLDialogElement | null {
        if (dialog?.isConnected) return dialog;
        if (typeof HTMLDialogElement === 'undefined') return null;
        dialog = document.createElement('dialog');
        dialog.className = 'dtc-bf';
        dialog.id = 'dtc-board-filter-dialog';
        dialog.setAttribute('aria-labelledby', 'dtc-bf-title');
        dialog.innerHTML = [
          '<div class="dtc-bf-inner">',
          '<header class="dtc-bf-head"><h2 id="dtc-bf-title">' + tf('筛选任务') + '</h2>',
          '<button type="button" class="dtc-bf-icon" data-close aria-label="' + tf('关闭') + '">',
          '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
          '</button></header>',
          '<div class="dtc-bf-body">',
          '<label class="dtc-bf-field"><span>' + tf('包含文字') + '</span><input class="dtc-bf-input" data-include type="text" autocomplete="off"></label>',
          '<label class="dtc-bf-field"><span>' + tf('排除文字') + '</span><input class="dtc-bf-input" data-exclude type="text" autocomplete="off"></label>',
          '<div class="dtc-bf-label" data-tags-label>' + tf('标签') + '</div>',
          '<div class="dtc-bf-tags" data-tags role="group" aria-label="' + tf('标签') + '"></div>',
          '<p class="dtc-bf-hint">' + tf('点击标签切换：包含 / 排除 / 不筛选') + '</p>',
          '</div>',
          '<footer class="dtc-bf-foot"><button type="button" class="dtc-bf-clear" data-clear>' + tf('清除') + '</button>',
          '<button type="button" class="dtc-bf-apply" data-apply>' + tf('应用') + '</button></footer>',
          '</div>',
        ].join('');
        document.body.append(dialog);
        includeInput = dialog.querySelector<HTMLInputElement>('[data-include]');
        excludeInput = dialog.querySelector<HTMLInputElement>('[data-exclude]');
        tagWrap = dialog.querySelector<HTMLElement>('[data-tags]');
        dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog!.close());
        dialog.addEventListener('click', event => { if (event.target === dialog) dialog!.close(); });
        dialog.querySelector('[data-clear]')!.addEventListener('click', () => {
          state.include = ''; state.exclude = ''; state.tags.clear();
          includeInput!.value = ''; excludeInput!.value = '';
          apply(); updateButton(); dialog!.close();
        });
        dialog.querySelector('[data-apply]')!.addEventListener('click', () => {
          state.include = includeInput!.value.trim();
          state.exclude = excludeInput!.value.trim();
          state.tags = new Map([...draft].filter(([, value]) => value === 'include' || value === 'exclude'));
          apply(); updateButton(); dialog!.close();
        });
        return dialog;
      }

      function openDialog(): void {
        const el = ensureDialog();
        if (!el) return;
        includeInput!.value = state.include;
        excludeInput!.value = state.exclude;
        draft = new Map(state.tags);
        renderTags();
        el.showModal();
        includeInput!.focus();
      }

      function apply(): void {
        const board = findBoard();
        if (!board) return;
        const include = terms(state.include);
        const exclude = terms(state.exclude);
        const includeTags = [...state.tags].filter(([, value]) => value === 'include').map(([tag]) => tag);
        const excludeTags = [...state.tags].filter(([, value]) => value === 'exclude').map(([tag]) => tag);
        let visibleCount = 0;
        for (const card of findCards(board)) {
          const text = ((card as HTMLElement).innerText || '').toLowerCase();
          const tags = cardTags(card);
          const included = include.every(term => text.includes(term)) && includeTags.every(tag => tags.includes(tag));
          const excluded = exclude.some(term => text.includes(term)) || excludeTags.some(tag => tags.includes(tag));
          const hidden = !included || excluded;
          if (card.hasAttribute('data-dtc-filter-hidden') !== hidden) card.toggleAttribute('data-dtc-filter-hidden', hidden);
          if (!hidden) visibleCount += 1;
        }
        for (const column of board.querySelectorAll('[class$="_column"]')) {
          const cards = [...column.querySelectorAll('[data-dsh-part="card"]')];
          if (!cards.length) continue;
          const count = cards.filter(card => !card.hasAttribute('data-dtc-filter-hidden')).length;
          const badge = column.querySelector('[class$="_columnCount"]');
          if (badge && badge.textContent !== String(count)) badge.textContent = String(count);
          column.toggleAttribute('data-dtc-filter-empty', isFiltered() && count === 0);
        }
        let note = board.querySelector<HTMLElement>('[data-dtc-filter-note]');
        if (isFiltered() && visibleCount === 0) {
          if (!note) {
            note = document.createElement('p');
            note.className = 'dtc-bf-empty';
            note.dataset.dtcFilterNote = 'true';
            note.textContent = tf('没有符合筛选条件的任务');
            board.append(note);
          }
          note.hidden = false;
        } else if (note) {
          note.hidden = true;
        }
        board.toggleAttribute('data-dtc-filtered', isFiltered());
        updateButton();
      }

      function ensureButton(): void {
        const board = findBoard();
        if (!board) return;
        const header = board.querySelector(':scope > header');
        if (!header) return;
        const search = header.querySelector<HTMLInputElement>('input[type="search"]');
        const tagFilter = header.querySelector<HTMLElement>('[data-dsh-part="tag-filter"]');
        if (search) {
          search.style.display = 'none';
          search.setAttribute('data-dtc-native-hidden', 'true');
        }
        if (tagFilter) {
          tagFilter.style.display = 'none';
          tagFilter.setAttribute('data-dtc-native-hidden', 'true');
        }
        if (!button || !button.isConnected) {
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'dtc-bf-button';
          button.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3h11L9.3 8.3V13l-2.6 1V8.3z"/></svg>';
          button.addEventListener('click', openDialog);
          const tools = search?.parentElement || header;
          tools.insertBefore(button, search || null);
          updateButton();
        }
      }

      function schedule(): void {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          ensureButton();
          apply();
        });
      }

      const observer = new MutationObserver(schedule);
      observer.observe(document.body, {childList:true, subtree:true});
      ensureButton();
      apply();
      return () => {
        observer.disconnect();
        button?.remove();
        dialog?.remove();
        button = null; dialog = null;
      };
    }

    function watchBoardLabels(): (() => void) | undefined {
      labelBoardControls();
      if (typeof MutationObserver === 'undefined' || typeof document === 'undefined' || !document.body) return undefined;
      const observer = new MutationObserver(labelBoardControls);
      observer.observe(document.body, { childList: true, subtree: true });
      return () => observer.disconnect();
    }
    function ensureBoardStyle(): (() => void) | undefined {
      if (typeof document === 'undefined' || !document.head) return undefined;
      if (document.getElementById('dsh-task-center-board-style')) return undefined;
      const style = document.createElement('style');
      style.id = 'dsh-task-center-board-style';
      style.textContent = BOARD_CSS + '\n' + GLOBAL_CSS;
      document.head.appendChild(style);
      return () => style.remove();
    }
    function apply(ctx: HostContext): void {
      ctx.plugin(require('dsh-session-links-navigation'));
      ctx.effect?.(()=>ensureBoardStyle(), 'task-center: board tag filter');
      ctx.effect?.(()=>watchBoardLabels(), 'task-center: board control labels');
      ctx.effect?.(()=>installBoardFilter(ctx), 'task-center: board filter');
      ctx.effect?.(()=>service(ctx,'locale')?.register?.(PANEL,dictionaries));
      ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:PANEL,inject:()=>({ctx})},Page));
      ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:PANEL,order:8,label:()=>translate(service(ctx,'locale')?.getSnapshot?.()?.active||'en','任务中心')},Icon));
      // Mount the absorbed board after this panel's own seats are registered. A
      // failure here must never take the task center down, so it is reported once.
      try {
        const board = require(BOARD_MODULE);
        if (!board || typeof board.apply !== 'function') throw new Error('the board client module exported no apply()');
        board.apply(ctx);
      } catch (error) {
        if (!boardWarned) {
          boardWarned = true;
          if (typeof console !== 'undefined') console.warn('[dsh-task-center] task board UI registration failed:', error);
        }
      }
    }
    return {name:PANEL,inject:INJECT,apply,
      // Pure adapters exported for the local no-network contract smoke test.
      __test:{statusTone,deviceBadgeValue,deviceBadgeLabel,Badge,Identifiers,CSS,tr,setLocale:(value: string)=>{activeLocale=value;},panelURL,detailURL,useResource,Pager,RecordDetail,request,jobInput,jobDraft,currentSession,openBoard,openSession,sourceOf,historyText,Page,TasksSection,TaskRow,oneLine,verificationOf,Collapsible,DevicesPage,CronPage,JobEditor,schedCadence,schedNextLabel,schedState,ScheduledPage,SchedRow,SchedReader}};
  }
});
