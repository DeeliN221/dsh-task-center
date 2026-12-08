// Unit tests for the shipped browser half.
//
// `client/index.js` is a classic script with no build chain, so the tests run the
// exact bytes the page loads: a vm context with a fake window evaluates the file,
// the module-table registrations are captured, and the returned plugin is
// materialized the way the boot graph materializes it. No browser is involved.
//
// Run with: pnpm test (globs `test/*.test.ts`)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const BUNDLE_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'index.js')
const MODULE_ID = 'dsh-session-links-navigation'
const PACKAGE_ID = 'dsh-task-center'

const SESSION_A = 'session-4f9c2a10-8b7d-4e21-9c3a-5d6e7f8a9b0c'
const SESSION_B = 'session-11111111-2222-4333-8444-555555555555'

interface RegisterCall {
  id: string
  factory: (require: (spec: string) => unknown) => unknown
}

interface Warning {
  text: string
  detail?: unknown
}

interface Environment {
  /** Every module id the bundle registered, in registration order. */
  ids: string[]
  /** The materialized package row, as the boot graph imports it. */
  plugin: any
  window: any
  warnings: Warning[]
  /** URLs passed to `history.replaceState`, in call order. */
  replaced: string[]
  /** Cookie values written through `document.cookie`. */
  cookieWrites: string[]
}

interface EnvironmentOptions {
  href?: string
  cookie?: string
  language?: string
}

/**
 * Evaluate the shipped bundle with a browser-shaped window and materialize the
 * package row the boot graph imports.
 * @param options - initial page URL, raw cookie string and page language.
 * @returns the registrations, the plugin exports, and the recorded side effects.
 */
function boot(options: EnvironmentOptions = {}): Environment {
  const registrations = new Map<string, RegisterCall['factory']>()
  const warnings: Warning[] = []
  const replaced: string[] = []
  const cookieWrites: string[] = []
  const documentStub = {
    current: options.cookie ?? '',
    get cookie(): string {
      return this.current
    },
    set cookie(value: string) {
      this.current = value
      cookieWrites.push(value)
    },
  }
  const windowStub: any = {
    __ModuleLoader__: {
      load(handoff: RegisterCall) {
        assert.equal(typeof handoff.factory, 'function', `factory for ${handoff.id}`)
        assert.equal(registrations.has(handoff.id), false, `duplicate registration for ${handoff.id}`)
        registrations.set(handoff.id, handoff.factory)
      },
    },
    location: { href: options.href ?? 'https://harness.test/' },
    document: documentStub,
    history: {
      state: { key: 'boot' },
      replaceState(state: unknown, _title: string, url: string) {
        replaced.push(url)
        windowStub.location.href = new URL(url, windowStub.location.href).href
      },
    },
  }
  const sandbox = {
    window: windowStub,
    URL,
    console: {
      warn(text: unknown, detail?: unknown) {
        warnings.push(detail === undefined ? { text: String(text) } : { text: String(text), detail })
      },
    },
  }
  vm.runInContext(readFileSync(BUNDLE_PATH, 'utf8'), vm.createContext(sandbox), { filename: 'client/index.js' })
  // The module table resolves a registration to its factory exports, memoized per id.
  const cache = new Map<string, unknown>()
  // The 0.3.2 mark module is materialized by the package row's merged factory;
  // it only needs React's element factory and the store hook at module scope.
  const reactStub = { createElement: () => null, useSyncExternalStore: () => false }
  const requireModule = (id: string): unknown => {
    if (id === 'react') return reactStub
    if (cache.has(id)) return cache.get(id)
    const factory = registrations.get(id)
    assert.ok(factory !== undefined, `bundle registers ${id}`)
    const exports = factory(requireModule)
    cache.set(id, exports)
    return exports
  }
  return {
    ids: [...registrations.keys()],
    plugin: requireModule(PACKAGE_ID),
    window: windowStub,
    warnings,
    replaced,
    cookieWrites,
  }
}

/** A client plugin context with the three services the browser half injects. */
function fakeContext(options: {
  sessions?: { phase: string; byId: Record<string, unknown> }
  workspaces?: { phase: string; archivedSessionIds: string[] }
  openSession?: (sessionId: string) => void
  unarchiveSession?: (sessionId: string) => Promise<unknown> | unknown
} = {}): { ctx: any; effectLabels: string[]; publish(next?: Partial<{
  sessions: { phase: string; byId: Record<string, unknown> }
  workspaces: { phase: string; archivedSessionIds: string[] }
}>): void } {
  const effects: string[] = []
  const watches: Array<{ read(): unknown; listeners: Set<() => void> }> = []
  const state = {
    sessions: { phase: 'pending', byId: {}, ...options.sessions },
    workspaces: { phase: 'pending', archivedSessionIds: [], ...options.workspaces },
  }
  const list = (key: 'sessions' | 'workspaces') => ({
    getSnapshot: () => state[key],
    subscribe(listener: () => void) {
      const watch = { read: () => state[key], listeners: new Set([listener]) }
      watches.push(watch)
      return () => {
        watch.listeners.delete(listener)
      }
    },
  })
  const services = new Map<string, unknown>([
    ['sessions', { list: list('sessions') }],
    ['workspaces', { list: list('workspaces') }],
    ['uiWorkspace', {
      openSession(sessionId: string) {
        if (options.openSession === undefined) throw new Error('openSession must not be called')
        options.openSession(sessionId)
      },
      ...(options.unarchiveSession === undefined ? {} : {
        unarchiveSession(sessionId: string) {
          return options.unarchiveSession!(sessionId)
        },
      }),
    }],
  ])
  const ctx = {
    get(name: string) {
      return services.get(name)
    },
    effect(factory: () => (() => void) | void, label?: string) {
      effects.push(String(label))
      const dispose = factory()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
  }
  return {
    ctx,
    effectLabels: effects,
    publish(next = {}) {
      if (next.sessions !== undefined) state.sessions = next.sessions
      if (next.workspaces !== undefined) state.workspaces = next.workspaces
      for (const watch of watches) for (const listener of [...watch.listeners]) listener()
    },
  }
}

const READY_SESSIONS = { phase: 'ready', byId: { [SESSION_A]: { id: SESSION_A } } }
const READY_WORKSPACES = { phase: 'ready', archivedSessionIds: [] as string[] }

test('the bundle registers both module ids and the entry is the deep-link module', () => {
  const env = boot()
  assert.deepEqual(env.ids, [MODULE_ID, PACKAGE_ID])
  assert.equal(env.plugin.name, MODULE_ID)
  assert.equal(env.plugin.inject.join(','), 'sessions,workspaces,uiWorkspace')
  assert.equal(typeof env.plugin.apply, 'function')
  assert.equal(typeof env.plugin.readRoute, 'function')
  assert.equal(typeof env.plugin.consumeTargetCookie, 'function')
  assert.equal(typeof env.plugin.clearRoute, 'function')
  assert.equal(typeof env.plugin.followRoute, 'function')
})

test('readRoute accepts the canonical parameter, the alias, and their agreement', () => {
  const { readRoute } = boot().plugin
  assert.equal(readRoute('https://harness.test/').kind, 'none')
  assert.equal(readRoute('https://harness.test/?tab=2').kind, 'none')
  assert.equal(readRoute(`https://harness.test/?session=${SESSION_A}`).sessionId, SESSION_A)
  assert.equal(readRoute(`https://harness.test/?sessionId=${SESSION_A}`).sessionId, SESSION_A)
  assert.equal(readRoute(`https://harness.test/?session=${SESSION_A}&sessionId=${SESSION_A}`).sessionId, SESSION_A)
  assert.equal(readRoute(`https://harness.test/?session=${SESSION_A.toUpperCase()}`).sessionId, SESSION_A)
})

test('readRoute rejects ambiguity, duplicates and malformed identities', () => {
  const { readRoute } = boot().plugin
  assert.equal(readRoute(`https://harness.test/?session=${SESSION_A}&sessionId=${SESSION_B}`).kind, 'invalid')
  assert.equal(readRoute(`https://harness.test/?session=${SESSION_A}&session=${SESSION_B}`).kind, 'invalid')
  assert.equal(readRoute(`https://harness.test/?sessionId=${SESSION_A}&sessionId=${SESSION_B}`).kind, 'invalid')
  assert.equal(readRoute('https://harness.test/?session=session-123').kind, 'invalid')
  assert.equal(readRoute('https://harness.test/?session=session-00000000-0000-0000-0000-00000000000z').kind, 'invalid')
  assert.equal(readRoute('https://harness.test/?session=').kind, 'invalid')
  assert.equal(readRoute('not a url').kind, 'invalid')
})

test('consumeTargetCookie reads one hint, clears it, and normalizes its case', () => {
  const env = boot({ cookie: `theme=dark; dsh-session-target=${SESSION_A.toUpperCase()}; other=1` })
  assert.equal(env.plugin.consumeTargetCookie(env.window), SESSION_A)
  assert.equal(env.cookieWrites.length, 1)
  // The hint is dropped on the exact root path the proxy wrote it on.
  assert.equal(env.cookieWrites[0].startsWith('dsh-session-target=; Path=/; Max-Age=0'), true)
})

test('consumeTargetCookie ignores absent, duplicated and malformed hints', () => {
  const absent = boot({ cookie: 'theme=dark' })
  assert.equal(absent.plugin.consumeTargetCookie(absent.window), undefined)
  assert.equal(absent.cookieWrites.length, 0)

  const malformed = boot({ cookie: 'dsh-session-target=session-123' })
  assert.equal(malformed.plugin.consumeTargetCookie(malformed.window), undefined)
  assert.equal(malformed.cookieWrites.length, 1, 'a malformed hint is still cleared')

  const duplicated = boot({ cookie: `dsh-session-target=${SESSION_A}; dsh-session-target=${SESSION_B}` })
  assert.equal(duplicated.plugin.consumeTargetCookie(duplicated.window), undefined)
  assert.equal(duplicated.cookieWrites.length, 1, 'an ambiguous hint is still cleared')
})

test('consumeTargetCookie survives restricted cookie storage', () => {
  const env = boot()
  const unreadable = { document: { get cookie(): string { throw new Error('denied') } } }
  assert.equal(env.plugin.consumeTargetCookie(unreadable), undefined)
  const unwritable = {
    document: {
      get cookie() { return `dsh-session-target=${SESSION_A}` },
      set cookie(_value: string) { throw new Error('denied') },
    },
  }
  assert.equal(env.plugin.consumeTargetCookie(unwritable), undefined)
  assert.equal(env.plugin.consumeTargetCookie(undefined), undefined)
  assert.equal(env.plugin.consumeTargetCookie({}), undefined)
})

test('clearRoute removes the one-shot route and login material, keeping other parameters', () => {
  const { clearRoute } = boot().plugin
  assert.equal(clearRoute(`https://harness.test/?session=${SESSION_A}`), 'https://harness.test/')
  assert.equal(clearRoute(`https://harness.test/?sessionId=${SESSION_A}`), 'https://harness.test/')
  assert.equal(clearRoute(`https://harness.test/?token=launch&session=${SESSION_A}`), 'https://harness.test/')
  assert.equal(clearRoute(`https://harness.test/?session=${SESSION_A}&tab=2`), 'https://harness.test/?tab=2')
  assert.equal(clearRoute('https://harness.test/?tab=2'), 'https://harness.test/?tab=2')
  assert.equal(clearRoute('https://harness.test/dsh/?session=' + SESSION_A), 'https://harness.test/dsh/')
  assert.equal(clearRoute('not a url'), 'not a url')
})

test('followRoute opens the target once both lists are ready and reports it once', async () => {
  const opened: string[] = []
  const outcomes: string[] = []
  const env = boot()
  const { ctx, publish, effectLabels } = fakeContext({ openSession: (id) => opened.push(id) })
  effectLabels.push('boot')
  // Subscribe through the plugin's own entry point, exactly as apply() does.
  const dispose = env.plugin.followRoute(ctx, SESSION_A, (outcome: string) => outcomes.push(outcome))
  assert.deepEqual(opened, [])
  publish({ sessions: READY_SESSIONS, workspaces: READY_WORKSPACES })
  // The open is deferred out of the store notification (re-entrancy guard).
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(opened, [SESSION_A])
  assert.deepEqual(outcomes, ['opened'])
  publish()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(opened, [SESSION_A], 'a settled route stops watching')
  dispose()
})

test('a store notification re-entered by the open does not recurse', async () => {
  const opened: string[] = []
  const outcomes: string[] = []
  const env = boot()
  const { ctx, publish } = fakeContext({ openSession: (id) => { opened.push(id); publish() } })
  env.plugin.followRoute(ctx, SESSION_A, (outcome: string) => outcomes.push(outcome))
  publish({ sessions: READY_SESSIONS, workspaces: READY_WORKSPACES })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(opened, [SESSION_A], 'opening re-publishes but opens exactly once')
  assert.deepEqual(outcomes, ['opened'])
  assert.equal(env.warnings.length, 0)
})

test('followRoute warns instead of opening a missing or archived session', () => {
  const missingOpened: string[] = []
  const missingEnv = boot()
  const missing = fakeContext({ openSession: (id) => missingOpened.push(id) })
  const missingOutcomes: string[] = []
  missingEnv.plugin.followRoute(missing.ctx, SESSION_B, (outcome: string) => missingOutcomes.push(outcome))
  missing.publish({ sessions: READY_SESSIONS, workspaces: READY_WORKSPACES })
  assert.deepEqual(missingOpened, [])
  assert.deepEqual(missingOutcomes, ['missing'])
  assert.equal(missingEnv.warnings.length, 1)
  assert.match(missingEnv.warnings[0].text, /not in this account's session list/)

  // An archived history link restores the Session, then opens it.
  const archivedOpened: string[] = []
  const restored: string[] = []
  const archivedEnv = boot()
  const archived = fakeContext({
    openSession: (id) => archivedOpened.push(id),
    unarchiveSession: (id) => { restored.push(id); return Promise.resolve() },
  })
  const archivedOutcomes: string[] = []
  archivedEnv.plugin.followRoute(archived.ctx, SESSION_A, (outcome: string) => archivedOutcomes.push(outcome))
  archived.publish({ sessions: READY_SESSIONS, workspaces: { phase: 'ready', archivedSessionIds: [SESSION_A] } })
  return new Promise((resolve) => setTimeout(resolve, 0)).then(() => {
    assert.deepEqual(restored, [SESSION_A])
    assert.deepEqual(archivedOpened, [SESSION_A])
    assert.deepEqual(archivedOutcomes, ['opened'])
    assert.equal(archivedEnv.warnings.length, 0)
  })
})

test('followRoute reports a refused open and a disposal before readiness', async () => {
  const failingEnv = boot()
  const failing = fakeContext({ openSession: () => { throw new Error('selection refused') } })
  const outcomes: string[] = []
  failingEnv.plugin.followRoute(failing.ctx, SESSION_A, (outcome: string) => outcomes.push(outcome))
  failing.publish({ sessions: READY_SESSIONS, workspaces: READY_WORKSPACES })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(outcomes, ['failed'])
  assert.equal(failingEnv.warnings.length, 1)
  assert.equal(failingEnv.warnings[0].text, `[dsh-session-links] could not open session ${SESSION_A}`)

  const opened: string[] = []
  const disposed = fakeContext({ openSession: (id) => opened.push(id) })
  const stop = boot().plugin.followRoute(disposed.ctx, SESSION_A, () => {})
  stop()
  disposed.publish({ sessions: READY_SESSIONS, workspaces: READY_WORKSPACES })
  assert.deepEqual(opened, [], 'an unloaded plugin no longer navigates')
})

test('apply takes the query over the cookie, opens it, and clears the URL', async () => {
  const opened: string[] = []
  const env = boot({ href: `https://harness.test/?session=${SESSION_B}&token=launch`, cookie: `dsh-session-target=${SESSION_A}` })
  const { ctx } = fakeContext({
    sessions: { phase: 'ready', byId: { [SESSION_A]: { id: SESSION_A }, [SESSION_B]: { id: SESSION_B } } },
    workspaces: READY_WORKSPACES,
    openSession: (id) => opened.push(id),
  })
  env.plugin.apply(ctx)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(opened, [SESSION_B], 'the explicit URL outranks the cookie')
  assert.deepEqual(env.replaced, ['https://harness.test/'])
  assert.equal(env.cookieWrites.length, 1, 'the cookie hint is consumed even when the URL wins')
  assert.deepEqual(env.warnings, [])
})

test('apply falls back to the login proxy cookie and still cleans the URL', async () => {
  const opened: string[] = []
  const env = boot({ href: 'https://harness.test/?token=launch', cookie: `dsh-session-target=${SESSION_A}` })
  const { ctx } = fakeContext({ sessions: READY_SESSIONS, workspaces: READY_WORKSPACES, openSession: (id) => opened.push(id) })
  env.plugin.apply(ctx)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(opened, [SESSION_A])
  assert.deepEqual(env.replaced, ['https://harness.test/'])
})

test('apply warns on an invalid link, clears it, and opens nothing', () => {
  const opened: string[] = []
  const env = boot({ href: 'https://harness.test/?session=session-123' })
  const { ctx } = fakeContext({ sessions: READY_SESSIONS, workspaces: READY_WORKSPACES, openSession: (id) => opened.push(id) })
  env.plugin.apply(ctx)
  assert.deepEqual(opened, [])
  assert.deepEqual(env.replaced, ['https://harness.test/'])
  assert.equal(env.warnings.length, 1)
  assert.match(env.warnings[0].text, /invalid session link/)
})

test('apply leaves an ordinary page load alone', () => {
  const env = boot()
  const { ctx, effectLabels } = fakeContext({ sessions: READY_SESSIONS, workspaces: READY_WORKSPACES })
  env.plugin.apply(ctx)
  assert.deepEqual(env.replaced, [])
  assert.deepEqual(env.warnings, [])
  assert.deepEqual(effectLabels, [])
})
