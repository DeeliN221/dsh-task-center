// The shipped browser bundle's Session panel section and the untouched review tab.
//
// The task list is a static section of `conversation.session.panel.section`
// (the header panel toggle's body), not a new right-sidebar tab: the review
// tab keeps its single registration and the old board/panel client stays out.
//
// Run with: pnpm test (globs `test/*.test.ts`)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const BUNDLE_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'index.js')

/** Evaluate the shipped bundle and materialize the package row. */
function boot(options: { state?: unknown; onCreate?: (node: any) => void } = {}) {
  const registrations = new Map()
  const windowStub = {
    __ModuleLoader__: {
      load(handoff: any) {
        registrations.set(handoff.id, handoff.factory)
      },
    },
    location: { href: 'https://harness.test/' },
    document: { cookie: '' },
    history: { state: {}, replaceState() {} },
  }
  const sandbox = { window: windowStub, URL, console: { warn() {} } }
  vm.runInContext(readFileSync(BUNDLE_PATH, 'utf8'), vm.createContext(sandbox), { filename: 'client/index.js' })
  const cache = new Map<string, unknown>()
  const icon = () => null
  const reactStub: any = {
    createElement: (type: any, props: any, ...children: unknown[]) => {
      const node = { type, props: props || {}, children: children.flat() }
      options.onCreate?.(node)
      return node
    },
    useState: () => [options.state, () => {}],
    useRef: (value: unknown) => ({ current: value }),
    useEffect: () => {},
    useSyncExternalStore: () => false,
  }
  const primitives = new Proxy({}, { get: () => icon })
  const requireModule = (id: string): unknown => {
    if (id === 'react') return reactStub
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    if (cache.has(id)) return cache.get(id)
    const factory = registrations.get(id)
    assert.ok(factory !== undefined, `bundle registers ${id}`)
    const exports = factory(requireModule)
    cache.set(id, exports)
    return exports
  }
  return requireModule('dsh-task-center') as any
}

/** Walk a createElement tree (children may nest). */
function walk(node: any, visit: (node: any) => void): void {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (Array.isArray(node)) { for (const child of node) walk(child, visit); return }
  if (typeof node.type === 'function') return
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

function text(node: any): string {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return (node.children ?? []).map(text).join('')
}

test('the task list registers as a Session panel section without changing task review', () => {
  const plugin = boot()
  const tabs: any[] = []
  const reviewBodies: any[] = []
  const sections: any[] = []
  const effects: string[] = []
  const opened: string[] = []
  const services = new Map<string, unknown>([
    ['uiWorkspace', { openSession(id: string) { opened.push(id) } }],
  ])
  const scope = {
    effect(factory: () => unknown, label?: string) {
      effects.push(String(label))
      const dispose = factory()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    slots: {
      inject(name: string, factory: () => unknown) {
        assert.ok(name === 'sidebar.right.pane.tab' || name === 'conversation.session.panel.section', name)
        return factory()
      },
      register(registration: any, component: unknown) {
        if (registration.name === 'sidebar.right.pane.tab') reviewBodies.push({ registration, component })
        else sections.push({ registration, component })
        return () => {}
      },
    },
    sidebarRightTabs: {
      register(definition: any) {
        tabs.push(definition)
        return () => {}
      },
    },
    get(name: string) { return services.get(name) },
  }
  const injectedWith: string[][] = []
  plugin.apply({
    inject(names: string[], callback: (inner: unknown) => void) {
      injectedWith.push([...names])
      callback(scope)
    },
    effect() {},
    get(name: string) { return services.get(name) },
  })

  assert.deepEqual(injectedWith, [['slots', 'sidebarRightTabs'], ['slots']])
  // Task review stays the only right-sidebar tab; no task-overview tab returns.
  assert.deepEqual(tabs.map(tab => tab.id), ['dsh-task-center.review'])
  assert.deepEqual(tabs.map(tab => tab.kind), ['task-review'])
  assert.deepEqual(reviewBodies.map(body => body.registration.key), ['dsh-task-center.review'])

  assert.equal(sections.length, 1)
  const { registration, component } = sections[0]
  assert.equal(registration.name, 'conversation.session.panel.section')
  assert.equal(registration.id, 'dsh-task-center.tasks')
  assert.equal(registration.order, 20)
  assert.equal(registration.label(), '任务清单')
  assert.equal(typeof component, 'function')
  const inject = registration.inject()
  inject.open('session-a')
  assert.deepEqual(opened, ['session-a'])
  assert.deepEqual(effects, ['task-review.type', 'task-review.body', 'task-list.section'])

  const source = readFileSync(BUNDLE_PATH, 'utf8')
  for (const forbidden of ['/plugins/dsh-task-center/panel', 'dsh-scheduled-mark', '@linxin666/dsh-client-ui-task-board', 'task-overview']) {
    assert.equal(source.includes(forbidden), false, forbidden)
  }
})

test('each row shows only the task name and status, and clicking it opens the execution Session', () => {
  const fixture = {
    ok: true,
    tasks: [
      { id: 'parent', title: '修复登录', status: 'failed', depth: 0, sessionId: 'session-exec-1' },
      { id: 'child', title: '子任务', status: 'running', depth: 1, parentId: 'parent', sessionId: 'session-exec-2' },
      { id: 'cancel', title: '已取消的任务', status: 'cancelled', depth: 0 },
      { id: 'done', title: '完成的任务', status: 'done', depth: 0, sessionId: 'session-exec-3' },
    ],
  }
  const opened: string[] = []
  let dismissed = 0
  let component: any
  const plugin = boot({ state: fixture })
  const scope = {
    effect(factory: () => unknown) { return factory() },
    slots: {
      inject(_name: string, factory: () => unknown) { return factory() },
      register(registration: any, registered: unknown) {
        if (registration.name === 'conversation.session.panel.section') component = registered
        return () => {}
      },
    },
    sidebarRightTabs: { register() { return () => {} } },
    get() { return { openSession() {} } },
  }
  plugin.apply({
    inject(_names: string[], callback: (inner: unknown) => void) { callback(scope) },
    effect() {},
    get() { return { openSession() {} } },
  })
  assert.equal(typeof component, 'function')

  const tree = component({ sessionId: 'session-x', open: (id: string) => opened.push(id), dismissOverlay: () => { dismissed += 1 } })
  assert.equal(tree.type, 'div')
  assert.equal(tree.props.className, 'dsh-session-tasks')
  // No private style block: rows reuse the Session panel's own row styles.
  assert.equal(tree.children.some((node: any) => node.type === 'style'), false)
  const rows: any[] = []
  walk(tree, node => { if (node.props['data-session-panel-row'] === '') rows.push(node) })
  assert.equal(rows.length, 4)
  for (const row of rows) {
    // One body (name) and one trailing (status); nothing else.
    assert.equal(row.children.length, 2)
    assert.deepEqual(row.children.map((child: any) => child.props['data-row-part']), ['body', 'trailing'])
  }
  const failed = rows.find(row => row.props['data-task-status'] === 'failed')
  assert.equal(text(failed), '修复登录失败')
  const button = failed.children.find((child: any) => child.type === 'button')
  assert.equal(button.props['data-row-part'], 'body')
  assert.equal(button.props['aria-label'], '打开执行会话：修复登录（失败）')
  assert.equal(button.props.title, undefined)
  button.props.onClick()
  assert.deepEqual(opened, ['session-exec-1'])
  assert.equal(dismissed, 1)
  // A subtask is indented with the base row's own padding.
  const child = rows.find(row => row.props['data-task-status'] === 'running')
  assert.equal(child.props.style.paddingInlineStart, '20px')
  assert.equal(text(child), '子任务进行中')
  assert.equal(child.children[0].type, 'button')
  // No Session means a non-button row; cancelled shows its own status.
  const cancelled = rows.find(row => row.props['data-task-status'] === 'cancelled')
  assert.equal(cancelled.children.some((node: any) => node.type === 'button'), false)
  assert.equal(text(cancelled), '已取消的任务已取消')
  const done = rows.find(row => row.props['data-task-status'] === 'done')
  assert.equal(text(done), '完成的任务已完成')
  assert.equal(done.children[0].props['aria-label'], '打开执行会话：完成的任务（已完成）')
  // No execution summary, error excerpt or timestamp appears anywhere.
  const rendered = text(tree)
  for (const forbidden of ['上次执行', '失败：', '成功：', '刚刚', '分钟前', '天前']) {
    assert.equal(rendered.includes(forbidden), false, forbidden)
  }
})

test('a section with no tasks renders nothing so the panel hides it', () => {
  const empty = { ok: true, tasks: [] }
  for (const state of [undefined, empty]) {
    let component: any
    const plugin = boot({ state })
    const scope = {
      effect(factory: () => unknown) { return factory() },
      slots: {
        inject(_name: string, factory: () => unknown) { return factory() },
        register(registration: any, registered: unknown) {
          if (registration.name === 'conversation.session.panel.section') component = registered
          return () => {}
        },
      },
      sidebarRightTabs: { register() { return () => {} } },
      get() { return { openSession() {} } },
    }
    plugin.apply({
      inject(_names: string[], callback: (inner: unknown) => void) { callback(scope) },
      effect() {},
      get() { return { openSession() {} } },
    })
    assert.equal(component({ sessionId: 'session-x', open() {}, dismissOverlay() {} }), null)
  }
})
