/* Session links and owner review tab.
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
		factory: (require) => {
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
			const {createElement:h, useState, useRef, useEffect} = require('react')
			const labels = {inbox:'收件箱', delivery:'交付清单', watch:'巡检建议', decide:'待我决定', waiting:'等外部结果', review:'待复查', all:'全部'}
			const line = '1px solid var(--dsw-alias-border-l2, GrayText)'
			const accent = 'var(--dsw-alias-state-business-primary, LinkText)'
			const field = {border:line, borderRadius:6, padding:'6px 9px', font:'inherit', color:'inherit', background:'transparent', maxWidth:'100%', boxSizing:'border-box'}
			const group = {display:'flex', gap:8, alignItems:'center', flexWrap:'wrap'}
			const section = {display:'grid', gridTemplateColumns:'minmax(0,1fr)', gap:12, padding:'16px 0', borderTop:line}
			const muted = {color:'var(--dsw-alias-label-secondary, GrayText)'}
			function button(label,onClick,selected=false,disabled=false) {
				return h('button',{type:'button',key:label,onClick,disabled,style:{...field, cursor:disabled?'default':'pointer', opacity:disabled?0.55:1,
					...(selected && {color:accent,borderColor:accent,background:`color-mix(in srgb, ${accent} 9%, transparent)`})}},label)
			}
			function Question({item,run,open}) {
				const [choice,choose]=useState(''), [note,write]=useState('')
				const answer=item.kind==='decide' && !item.stale
				return h('article',{style:section},h('strong',null,item.text),
					h('span',{style:muted},`${labels[item.kind]} · ${item.title} / ${item.taskId} · ${new Date(item.at).toLocaleString()}`),
					answer && item.options.map((option,index)=>h('label',{key:index,style:{...group,...field,color:choice===option?accent:'inherit'}},
						h('input',{type:'radio',name:item.id,checked:choice===option,onChange:()=>choose(option)}),option)),
					answer && h('textarea',{style:{...field,width:'100%',resize:'vertical'},placeholder:'补充说明，仅回复本任务','aria-label':'答复内容',rows:3,value:note,maxLength:1200,onChange:e=>write(e.target.value)}),
					h('div',{style:group},answer ? button('答复并继续',()=>run({op:'answer',id:item.id,choice,note}),true,item.options.length?!choice:!note.trim()) : button('完成处理',()=>run({op:'dismiss',id:item.id})),
						button('查看原对话',()=>open(item.session)), !item.read && button('标为已读',()=>run({op:'read',id:item.id}))),
					h('span',{style:muted},item.stale?'原执行已变化，请核对原对话':item.read&&answer?'已读 · 仍在等待你的答复':item.read?'已读':''))
			}
			function Delivery({data,run,open}) {
				const n=data.rows.filter(r=>r.ok).length
				return h('article',{style:section}, h('strong',null,`${data.title} · ${n} / ${data.rows.length} 通过`),
					data.rows.map(r=>h('section',{key:r.id,style:{...section,padding:'10px 0'}},
						h('div',{style:{...group,justifyContent:'space-between'}},h('b',null,r.project),h('span',null,`目标设备 ${r.device}`)),
						h('div',null,`检查${r.passed?'通过':'失败'} · 使用 ${r.actual||'未知'} · 目标 ${r.target} · ${r.ok?'已生效':'未通过'}`),
						r.error && h('span',{style:{color:'var(--dsw-alias-state-error-primary, MarkText)'}},r.error),
						h('details',null,h('summary',{style:{cursor:'pointer'}},'查看记录'),h('p',null,new Date(r.at).toLocaleString(),' · ',r.evidence),button('查看原对话',()=>open(r.session))),
						!r.ok && (data.requested.includes(r.id)?'已请求复查':button(`只复查 ${r.project}`,()=>run({op:'recheck',taskId:data.taskId,id:r.id}))))),
					data.accepted?'已整体验收':button(n===data.rows.length?'整体验收':'整体验收不可用',()=>run({op:'accept',taskId:data.taskId,revision:data.rows.map(r=>r.id).join(',')}),false,n!==data.rows.length))
			}
			function Inspection({data,run}) {
				const w=data.watch, rows=data.deliveries.flatMap(d=>d.rows)
				const scope=r=>JSON.stringify([r.device,r.project])
				const [id,setId]=useState(rows.find(r=>scope(r)===w?.scope)?.id||rows[0]?.id), [time,setTime]=useState(w?.time||'09:00')
				const row=rows.find(r=>r.id===id), latest=w?.history.at(-1)
				return h('section',{style:section},h('strong',null,'只读 · 自动派发关闭'),
					w && h('div',null,JSON.parse(w.scope).join(' / '),w.paused?' · 已暂停':` · 下次 ${new Date(w.due).toLocaleString()}`),
					latest && h('div',{style:{display:'flex',gap:3}},w.history.map(r=>h('span',{key:r.id,title:new Date(r.at).toLocaleString()+' '+r.evidence,style:{flex:1,textAlign:'center',padding:'6px 0',borderRadius:4,background:'var(--dsw-alias-bg-layer-2, ButtonFace)',color:r.ok?'var(--dsw-alias-state-success-primary, CanvasText)':'var(--dsw-alias-state-error-primary, CanvasText)'}},r.ok?'✓':'×'))),
					h('span',{style:muted},`最近 ${w?.history.length||0} 次检查 · ${w?.suggestion?1:0} 条建议`),
					w?.suggestion && h('div',{style:section},h('b',null,`${latest.project} · ${latest.actual||'版本未知'} → ${latest.target} 连续失败`),latest.error,h('div',{style:group},w.followUpId ? h('span',{style:muted},'已创建跟进任务，检查仍未通过') : button('创建跟进任务',()=>run({op:'create',id:w.suggestion}),true),button('仅忽略此错误',()=>run({op:'ignoreError',id:w.suggestion})),button('忽略此版本',()=>run({op:'ignore',id:w.suggestion})))),
					h('label',{style:group},'检查范围',h('select',{style:field,value:id,onChange:e=>setId(e.target.value)},rows.map(r=>h('option',{key:r.id,value:r.id},`${r.device} / ${r.project}`)))),
					h('label',{style:group},`每日检查 (${data.zone})`,h('input',{type:'time',style:field,value:time,onChange:e=>setTime(e.target.value)})),
					h('div',{style:group},button(w?.paused?'恢复巡检':w?'保存设置':'启用巡检',()=>run({op:'enable',id,taskId:row.taskId,time}),true,!row||!time),w&&!w.paused&&button('暂停巡检',()=>run({op:'pause',scope:w.scope}))),
					h('span',{style:muted},rows.length?'按时检查所选设备和项目的新报告。切换范围会清空检查历史。':'请先在看板执行中用 supervisor_review 登记项目检查。'))
			}
			function Reviews({open}) {
				const [page,show]=useState('inbox'), [filter,select]=useState('all'), [data,update]=useState(), [message,notice]=useState(''), [busy,wait]=useState(false)
				const current=useRef()
				async function run(args) {
					if (current.current) return
					const ctl=new AbortController()
					current.current=ctl
					wait(true); notice('')
					try {
						const response=await window.fetch('/plugins/dsh-task-center/action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'review',args}),signal:ctl.signal})
						const result=await response.json()
						if (!response.ok||!result.ok) throw new Error(result.error||'无法访问任务审阅')
						if (current.current===ctl) {update(result);notice(({answer:'答复已入队',create:'已创建待办，尚未运行',ignoreError:'已忽略当前版本和目标版本下的此错误',ignore:'已忽略此版本'})[args.op]||'')}
					} catch (error) {if (!ctl.signal.aborted) notice(`${error.message}，请刷新核对。`)}
					finally {if (current.current===ctl) {wait(false);current.current=null}}
				}
				useEffect(()=>{void run({op:'list'});return ()=>{current.current?.abort();current.current=null}},[])
				const items=data?.items.filter(i=>filter==='all'||i.kind===filter)||[]
				return h('div',{style:{height:'100%',overflow:'auto',padding:16,boxSizing:'border-box',overflowWrap:'anywhere',font:'var(--dsw-font-xs-13, inherit)',color:'var(--dsw-alias-label-primary, CanvasText)'}},
					h('div',{style:group},...['inbox','delivery','watch'].map(k=>button(labels[k],()=>show(k),page===k)),button('刷新',()=>run({op:'list'}),false,busy)),
					h('div',{role:'status',style:{paddingBlock:6}},busy?'正在读取…':message),
					data && page==='inbox' && h('div',null,h('div',{style:{...group,paddingBottom:12}},...['decide','waiting','review','all'].map(k=>button(`${labels[k]} ${data.items.filter(i=>k==='all'||i.kind===k).length}`,()=>select(k),filter===k))),
						items.length?items.map(item=>h(Question,{key:item.id,item,run,open})):'暂无待处理事项'),
					data && page==='delivery' && (data.deliveries.length?data.deliveries.map(d=>h(Delivery,{key:d.taskId,data:d,run,open})):'暂无交付记录'),
					data && page==='watch' && h(Inspection,{key:data.deliveries.flatMap(d=>d.rows.map(r=>r.id)).join(','),data,run}))
			}
			function apply(ctx) {
				ctx.inject?.(['slots','sidebarRightTabs'], scope=>{
					const id='dsh-task-center.review', name='sidebar.right.pane.tab', title=()=>'任务审阅'
					scope.effect(()=>scope.sidebarRightTabs.register({id,kind:'task-review',title,guide:[{id:'review',order:75,title,description:()=>'收件箱、交付清单和巡检建议'}]}),'task-review.type')
					scope.effect(()=>scope.slots.inject(name,()=>scope.slots.register({name,key:id,inject:()=>({open:session=>scope.get('uiWorkspace').openSession(session)})},Reviews)),'task-review.body')
				})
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
				// single navigation action. Review dependencies attach when the right sidebar loads.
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
