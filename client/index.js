/* dsh-task-center — browser half: session deep links (the only client behaviour since 0.3.1).
 *
 * 0.3.0 shipped host-only, so the installed page had nothing that read
 * `?session=<id>` and every TaskNotes/Obsidian session link was inert. This file
 * restores that navigation and nothing else: no panel, no task-board client, no
 * vendor client, no session-row schedule mark. Presentation stays in Obsidian.
 *
 * Two registrations live in one classic script: the boot graph asks a package's
 * own script to register the *package* id (`dsh-task-center`), while the module
 * keeps the id it had in 0.2.x (`dsh-session-links-navigation`) so entry names
 * and diagnostics stay continuous. There is no client build chain: this file is
 * the shipped artifact.
 *
 * Startup target resolution: the URL query (`?session=` / `?sessionId=`) first,
 * then the one-time `dsh-session-target` cookie the login proxy sets while its
 * token redirect drops the query. The cookie is consumed either way, and the URL
 * is cleared with `replaceState` once the route settles, so a refresh never
 * navigates twice.
 *
 * A missing, archived or unopenable target writes one console warning and leaves
 * the page on its current session — this module renders no status surface.
 */
if (typeof window !== 'undefined') {
	window.__ModuleLoader__.load({
		id: 'dsh-session-links-navigation',
		factory: () => {
			'use strict'

			/** Opaque session identity; the Host, the login proxy and TaskNotes all use this fixed shape. */
			const SESSION_ID = /^session-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
			/** One-time navigation hint the login proxy plants beside its token redirect. */
			const TARGET_COOKIE = 'dsh-session-target'
			/** Login material never belongs in a shareable or persisted page URL. */
			const SECRET_PARAM = /(token|secret|password|passwd|authorization|credential|api[-_]?key|access[-_]?key|signature)/i
			const SECRET_NAME = /^(auth|key|code|sig|sessioncookie|session_cookie)$/i
			const LOG_PREFIX = '[dsh-session-links]'

			/**
			 * Read the deep-link target out of a page URL.
			 * @param href - absolute page URL.
			 * @returns `{kind: 'none'}`, `{kind: 'invalid'}`, or `{kind: 'session', sessionId}`.
			 */
			function readRoute(href) {
				let url
				try {
					url = new URL(href)
				} catch (_) {
					return { kind: 'invalid' }
				}
				const canonical = url.searchParams.getAll('session')
				const alias = url.searchParams.getAll('sessionId')
				if (canonical.length === 0 && alias.length === 0) return { kind: 'none' }
				if (canonical.length > 1 || alias.length > 1) return { kind: 'invalid' }
				// Both spellings may appear, but only when they name the same Session.
				if (canonical.length !== 0 && alias.length !== 0 && canonical[0] !== alias[0]) return { kind: 'invalid' }
				const value = canonical.length === 0 ? alias[0] : canonical[0]
				if (!SESSION_ID.test(value ?? '')) return { kind: 'invalid' }
				return { kind: 'session', sessionId: value.toLowerCase() }
			}

			/**
			 * Read and immediately clear the proxy's one-time navigation cookie.
			 * Never an authentication cookie: it carries one session identity for one page load.
			 * @param browser - window-like object owning `document`.
			 * @returns the target session id, or undefined when absent or unusable.
			 */
			function consumeTargetCookie(browser) {
				const document = browser?.document
				let raw
				try {
					raw = document?.cookie
				} catch (_) {
					return undefined
				}
				if (typeof raw !== 'string') return undefined
				const prefix = `${TARGET_COOKIE}=`
				const matches = raw
					.split(';')
					.map((part) => part.trim())
					.filter((part) => part.startsWith(prefix))
				if (matches.length === 0) return undefined
				try {
					// Match the proxy's exact root path and drop the hint before reading it.
					document.cookie = `${TARGET_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; Secure`
				} catch (_) {
					// Restricted cookie storage must not break ordinary URL navigation.
					return undefined
				}
				// Exactly one same-name cookie, byte-for-byte a session identity: no decoding, no URL parsing.
				const value = matches[0].slice(prefix.length)
				return matches.length === 1 && SESSION_ID.test(value) ? value.toLowerCase() : undefined
			}

			/**
			 * The page URL without the one-shot route and without login material.
			 * On the ordinary root deployment this serializes to `<origin>/`.
			 * @param href - absolute page URL.
			 * @returns the cleaned URL, or the input when there is nothing to remove.
			 */
			function clearRoute(href) {
				let url
				try {
					url = new URL(href)
				} catch (_) {
					return href
				}
				let changed = false
				for (const name of [...url.searchParams.keys()]) {
					if (name === 'session' || name === 'sessionId' || SECRET_PARAM.test(name) || SECRET_NAME.test(name)) {
						url.searchParams.delete(name)
						changed = true
					}
				}
				return changed ? url.href : href
			}

			/** One console warning; this module owns no status surface to show instead. */
			function warn(message, detail) {
				if (typeof console === 'undefined' || typeof console.warn !== 'function') return
				if (detail === undefined) console.warn(`${LOG_PREFIX} ${message}`)
				else console.warn(`${LOG_PREFIX} ${message}`, detail)
			}

			/** Replace the page URL without adding a history entry; a refusing page keeps its URL. */
			function replaceLocation(browser, href) {
				try {
					if (href !== browser.location.href) browser.history.replaceState(browser.history.state, '', href)
				} catch (_) {
					// Navigation already happened; a refused history write is not worth surfacing.
				}
			}

			/**
			 * Open one session as soon as both list services are ready, then stop watching.
			 * `openSession` is one navigation action: it aborts any pending saved-session
			 * restoration through the layout's navigation signal, so the deep link wins.
			 * @param ctx - client plugin context.
			 * @param sessionId - target session identity.
			 * @param settled - called once with the outcome (`opened` / `missing` / `archived` / `failed`).
			 * @returns disposer that stops watching before the open settles.
			 */
			function followRoute(ctx, sessionId, settled) {
				let done = false
				// Both list subscriptions fire for one publish; a restore in flight must
				// not be started twice (it would open the Session twice).
				let restoring = false
				// Opening a Session writes the session store, whose notification re-enters
				// this listener; without this guard that becomes unbounded recursion
				// ("Maximum call stack size exceeded"). The open is therefore scheduled
				// outside the notification instead of run inside it.
				let settling = false
				let stop = () => {}
				const finish = (outcome) => {
					done = true
					stop()
					if (typeof settled === 'function') settled(outcome)
				}
				const attempt = () => {
					if (done || restoring || settling) return
					const sessions = ctx.get('sessions')?.list?.getSnapshot()
					const workspaces = ctx.get('workspaces')?.list?.getSnapshot()
					if (!sessions || !workspaces) return
					if (sessions.phase !== 'ready' || workspaces.phase !== 'ready') return
					// Archived-first: the registry knows a hidden Session even when the
					// list snapshot filters it out. A history link is meant to be read,
					// so restore the row and open it instead of asking the user to hunt
					// for the archive filter; it stays archived again with one click.
					if (workspaces.archivedSessionIds.includes(sessionId)) {
						if (restoring) return
						restoring = true
						const unarchive = ctx.get('uiWorkspace')?.unarchiveSession
						if (typeof unarchive !== 'function') {
							warn(`session ${sessionId} is archived and this host cannot restore it; staying on the current session`)
							finish('archived')
							return
						}
						Promise.resolve(unarchive.call(ctx.get('uiWorkspace'), sessionId)).then(() => {
							if (done) return
							settling = true
							try {
								ctx.get('uiWorkspace').openSession(sessionId)
								finish('opened')
							} catch (error) {
								warn(`could not open session ${sessionId} after restoring it`, error)
								finish('failed')
							}
						}).catch((error) => {
							if (done) return
							warn(`could not restore session ${sessionId}`, error)
							finish('archived')
						})
						return
					}
					if (sessions.byId[sessionId] === undefined) {
						warn(`session ${sessionId} is not in this account's session list; staying on the current session`)
						finish('missing')
						return
					}
					settling = true
					// Promise 微任务即可脱离通知栈；不依赖 queueMicrotask（沙箱里可能没有）。
					Promise.resolve().then(() => {
						try {
							ctx.get('uiWorkspace').openSession(sessionId)
						} catch (error) {
							warn(`could not open session ${sessionId}`, error)
							finish('failed')
							return
						}
						finish('opened')
					})
				}
				// `get` names the service the plugin injected; a missing one would have parked it earlier.
				const offSessions = ctx.get('sessions').list.subscribe(attempt)
				const offWorkspaces = ctx.get('workspaces').list.subscribe(attempt)
				stop = () => {
					offSessions()
					offWorkspaces()
				}
				attempt()
				return () => {
					if (done) return
					done = true
					stop()
				}
			}

			/** Browser-half entry: read the one-shot target, open it, clear the URL, get out of the way. */
			function apply(ctx) {
				const browser = window
				const documented = readRoute(browser.location.href)
				// A stale one-time hint must never survive a load, even when the URL wins.
				const pinned = consumeTargetCookie(browser)
				const route = documented.kind === 'none' && pinned !== undefined
					? { kind: 'session', sessionId: pinned }
					: documented
				const clearUrl = () => replaceLocation(browser, clearRoute(browser.location.href))
				if (route.kind === 'invalid') {
					warn('ignoring an invalid session link on this page')
					clearUrl()
					return
				}
				if (route.kind !== 'session') return
				const clearOnOpen = (outcome) => { if (outcome === 'opened') clearUrl() }
				ctx.effect(
					() => followRoute(ctx, route.sessionId, clearOnOpen),
					'dsh-session-links: deep-link navigation',
				)
			}

			return {
				name: 'dsh-session-links-navigation',
				// The catalog and archive set come from the two controllers; uiWorkspace owns the
				// single navigation action. No slots, no locale, no UI of this module's own.
				inject: ['sessions', 'workspaces', 'uiWorkspace'],
				apply,
				// Pure helpers and the navigation driver, exported so unit tests exercise this shipped file.
				readRoute, consumeTargetCookie, clearRoute, followRoute,
			}
		},
	})

	// The boot graph asks the package's own script for the package id; it resolves to the
	// module above, so one classic script satisfies both registrations without a build chain.
	// The boot graph creates one plugin per graph row, so the package row is the
	// single activation point: it materializes both behaviours and applies them
	// under one merged inject list. A module the row never requires stays inert.
	window.__ModuleLoader__.load({
		id: 'dsh-task-center',
		factory: (require) => require('dsh-session-links-navigation'),
	})
}
