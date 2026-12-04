/*
 * dsh-scheduled-mark — browser half (appended to this bundle on purpose: the
 * web client already loads it, so the mark ships without a new client package).
 *
 * Scheduled-task Sessions get a small red calendar in the row's leading 16px
 * cell. The set comes from the host route `/plugins/dsh-scheduled-mark/ids`,
 * which projects the task board's execution history; nothing is inferred from
 * titles, so prefixes can stay out of Session names.
 *
 * The host half lives in lib/index.ts; this file was previously appended to the
 * shipped asset by hand and is now a compiled source of `client/index.js`.
 */

/** The host's module loader facade (declared locally so this file stays standalone). */
interface LoaderFacade {
  load(entry: {id: string; factory(require: ModuleRequire): unknown}): void;
}

/** The loader's `require`: a runtime module factory by package name. */
type ModuleRequire = (specifier: string) => any;

// The host's facade is not part of this file's global scope (client.ts owns the
// ambient Window declaration), so the call reaches it through one cast.
(window as unknown as {__ModuleLoader__: LoaderFacade}).__ModuleLoader__.load({
  id: 'dsh-scheduled-mark',
  factory(require: ModuleRequire) {
    'use strict'
    const React = require('react')
    const listeners = new Set<() => void>()
    let ids = new Set<string>()
    const publish = (next: Set<string>) => { ids = next; for (const listener of listeners) listener() }
    const load = (): void => {
      fetch('/plugins/dsh-scheduled-mark/ids', { cache: 'no-store', credentials: 'same-origin' })
        .then((response) => (response.ok ? response.json() as Promise<{ids?: unknown[]}> : { ids: [] }))
        .then((data: {ids?: unknown[]}) => publish(new Set(Array.isArray(data.ids) ? data.ids as string[] : [])))
        .catch(() => {})
    }
    const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
    function ScheduledMark({ sessionId }: {sessionId: string}) {
      const marked = React.useSyncExternalStore(subscribe, () => ids.has(sessionId), () => ids.has(sessionId))
      if (!marked) return null
      return React.createElement(
        'span',
        { title: '定时任务', 'data-scheduled-mark': '', style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }, onClick: (event: {stopPropagation(): void}) => event.stopPropagation() },
        React.createElement(
          'svg',
          { width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
          React.createElement('rect', { x: 1.5, y: 3, width: 13, height: 11.5, rx: 2, fill: '#e5484d' }),
          React.createElement('rect', { x: 1.5, y: 3, width: 13, height: 3.2, rx: 2, fill: '#b3262b' }),
          React.createElement('rect', { x: 4.6, y: 1.4, width: 1.6, height: 3, rx: 0.8, fill: '#b3262b' }),
          React.createElement('rect', { x: 9.8, y: 1.4, width: 1.6, height: 3, rx: 0.8, fill: '#b3262b' }),
          React.createElement('rect', { x: 6.4, y: 8.4, width: 3.2, height: 1.6, rx: 0.8, fill: '#fff' }),
        ),
      )
    }
    return {
      name: 'scheduled-mark',
      apply(ctx: {effect(callback: () => unknown, name: string): void; slots: {inject(slot: string, setup: () => unknown): void; register(seat: {name: string; id: string; order: number}, component: unknown): unknown}}) {
        load()
        setInterval(load, 300000)
        ctx.effect(
          () => ctx.slots.inject('sidebar.session.row.leading', () => ctx.slots.register(
            { name: 'sidebar.session.row.leading', id: 'scheduled-mark', order: 100 },
            ScheduledMark,
          )),
          'dsh-scheduled-mark: scheduled row mark',
        )
      },
    }
  },
})
