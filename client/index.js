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
			const labels = {inbox:'收件箱', delivery:'交付清单', watch:'巡检建议', dispatch:'派发', decide:'待我决定', waiting:'等外部结果', review:'待复查', all:'全部'}
			const taskStatusLabels = {running:'进行中', failed:'失败', todo:'待办', backlog:'待规划', done:'已完成', cancelled:'已取消'}
			const group = {display:'flex', gap:8, alignItems:'center', flexWrap:'wrap'}
			const muted = {color:'var(--dsw-alias-label-secondary, GrayText)'}
			const reviewStyles = `
				.dsh-reviews { --line:1px solid var(--dsw-alias-border-l2); --accent:var(--dsw-alias-state-business-primary); --soft:var(--dsw-alias-button-ghost-active-fill); --target:34px;
					height:100%; overflow:auto; padding:8px 16px 16px; box-sizing:border-box; overflow-wrap:anywhere; font:var(--dsw-font-xs-13); color:var(--dsw-alias-label-primary); font-variant-numeric:tabular-nums }
				.dsh-reviews :is(button,textarea,select,input,summary) { box-sizing:border-box; color:inherit; font:inherit; max-width:100%; min-height:var(--target) }
				.dsh-reviews :is(button,summary) { cursor:pointer; color:var(--dsw-alias-label-secondary) }
				.dsh-reviews button { border:0; background:transparent; border-radius:var(--dsw-radius-sm); padding:5px 10px; overflow-wrap:anywhere }
				.dsh-reviews button:disabled { opacity:.55; cursor:default }
				.dsh-reviews button.primary { background:var(--dsw-alias-button-primary-fill); color:var(--dsw-alias-label-primary-foreground); padding-inline:14px; font-weight:600 }
				.dsh-reviews :focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--accent); outline-offset:2px }
				.dsh-reviews nav { display:flex; flex-wrap:wrap; gap:0 clamp(6px,3%,24px); align-items:center; border-bottom:var(--line); margin-bottom:12px }
				.dsh-reviews nav button { white-space:nowrap; font:var(--dsw-font-s-14); padding:9px 0; border-bottom:2px solid transparent; border-radius:0 }
				.dsh-reviews nav [aria-current] { color:inherit; border-color:currentColor; font-weight:600 }
				.dsh-reviews nav .refresh { margin-inline-start:auto; width:var(--target); padding:0; border:0; border-radius:var(--dsw-radius-sm); display:grid; place-items:center; flex:none }
				.dsh-reviews .filters { display:flex; flex-wrap:wrap; gap:4px; margin-bottom:4px }
				.dsh-reviews .filters button { padding-inline:8px }
				.dsh-reviews [aria-pressed=true] { background:var(--soft); color:inherit; font-weight:600 }
				.dsh-reviews article { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; padding-block:12px }
				.dsh-reviews article + article, .dsh-reviews section { border-top:var(--line); padding-top:14px }
				.dsh-reviews strong { display:block; font:var(--dsw-font-base-16); font-weight:600; margin-bottom:3px }
				.dsh-reviews :is(textarea,select,input[type=time]) { min-width:0; padding:7px 10px; background:var(--dsw-alias-bg-base); border:1px solid var(--dsw-alias-border-l3); border-radius:var(--dsw-radius-sm) }
				.dsh-reviews textarea { resize:vertical; width:100%; font:var(--dsw-font-s-14) }
				.dsh-reviews textarea::placeholder { color:var(--dsw-alias-label-secondary) }
				.dsh-reviews .choice { display:flex; gap:10px; align-items:flex-start; padding:9px 10px; font:var(--dsw-font-s-14); cursor:pointer; border-radius:var(--dsw-radius-sm); border:1px solid transparent }
				.dsh-reviews .choice:has(:checked) { border-color:var(--accent); background:color-mix(in srgb,var(--accent) 7%,transparent) }
				.dsh-reviews input[type=radio] { flex:none; min-height:0; width:16px; height:16px; margin:3px 0; accent-color:var(--accent) }
				.dsh-reviews .failure { color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 77%,var(--dsw-alias-label-primary)); font-weight:600 }
				.dsh-reviews .success { color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 53%,var(--dsw-alias-label-primary)) }
				.dsh-reviews .history { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(var(--target),100%),1fr)); gap:4px }
				.dsh-reviews .history button { display:grid; place-items:center; background:color-mix(in srgb,currentColor 9%,transparent) }
				.dsh-reviews summary { align-content:center }
				.dsh-reviews [role=status]:not(:empty) { margin-bottom:8px }
				@media (hover:hover) {
					.dsh-reviews :is(button:not(:disabled),.choice):hover { background-color:var(--soft) }
					.dsh-reviews button.primary:enabled:hover { background-color:var(--dsw-alias-button-primary-hover) }
					.dsh-reviews nav button:not(.refresh):hover, .dsh-reviews summary:hover { color:var(--dsw-alias-label-primary); background:transparent }
				}
				@media (pointer:coarse) {
					.dsh-reviews { --target:44px }
					.dsh-reviews .choice { box-sizing:border-box; min-height:var(--target) }
					.dsh-reviews :is(textarea,select,input[type=time]) { font:var(--dsw-font-base-16) }
				}`
			function button(label,onClick,primary=false,disabled=false) {
				return h('button',{type:'button',onClick,disabled,className:primary?'primary':undefined},label)
			}
			function Question({item,run,open,showKind}) {
				const [choice,choose]=useState(''), [note,write]=useState('')
				const answer=item.kind==='decide' && !item.stale
				return h('article',null,
					h('header',null,h('strong',null,item.text),h('span',{style:muted},showKind && `${labels[item.kind]} · `,`${item.title} / ${item.taskId} · ${new Date(item.at).toLocaleString()}`,item.read && ' · 已读')),
					item.stale && h('span',{className:'failure'},'原执行已变化，请核对原对话'),
					answer && !!item.options.length && h('div',null,item.options.map((option,index)=>h('label',{key:index,className:'choice'},
						h('input',{type:'radio',name:item.id,checked:choice===option,onChange:()=>choose(option)}),option))),
					answer && h('textarea',{placeholder:item.options.length?'补充说明（选填，仅回复本任务）':'输入答复，仅回复本任务','aria-label':'答复内容',rows:3,value:note,maxLength:1200,onChange:e=>write(e.target.value)}),
					h('div',{style:group},answer ? button('答复并继续',()=>run({op:'answer',id:item.id,choice,note}),true,item.options.length?!choice:!note.trim()) : button('完成处理',()=>run({op:'dismiss',id:item.id}),!item.stale),
						button('查看原对话',()=>open(item.session),item.stale), !item.read && button('标为已读',()=>run({op:'read',id:item.id}))))
			}
			function versions(row) {
				return row.actual===row.target ? `版本 ${row.actual}` : `实际 ${row.actual||'未知'} · 目标 ${row.target}`
			}
			function Delivery({data,run,open}) {
				const n=data.rows.filter(r=>r.ok).length, ready=n===data.rows.length
				return h('article',null,
					h('header',{style:{...group,justifyContent:'space-between'}},h('strong',null,data.title),h('b',null,`${n} / ${data.rows.length} 通过`)),
					[...data.rows].sort((a,b)=>a.ok-b.ok).map(r=>h('section',{key:r.id},
						h('div',{style:group},h('b',null,r.project),h('span',{style:muted},r.device),
							h('b',{style:{marginInlineStart:'auto'},className:r.ok?'success':'failure'},r.ok?'已生效':r.passed?'检查通过，验收未通过':'检查失败')),
						h('div',{style:{...muted,marginBlock:4}},versions(r)),
						r.error && h('div',{className:'failure'},r.error),
						h('details',null,h('summary',null,'查看记录'),h('p',null,new Date(r.at).toLocaleString(),' · ',r.evidence),button('查看原对话',()=>open(r.session))),
						!r.ok && (data.requested.includes(r.id)?'已请求复查':button(`只复查 ${r.project}`,()=>run({op:'recheck',taskId:data.taskId,id:r.id}),true)))),
					data.accepted?'已整体验收':ready?button('整体验收',()=>run({op:'accept',taskId:data.taskId,revision:data.rows.map(r=>r.id).join(',')}),true):h('span',{style:muted},'全部通过后可整体验收'))
			}
			function Inspection({data,run}) {
				const {Tooltip,IconCheckOutlineMedium,IconCloseOutlineMedium}=require('@deepseek-ai/dsh-client-ui-primitives')
				const w=data.watch, scopes=new Map(data.deliveries.flatMap(d=>d.rows.map(r=>[JSON.stringify([r.device,r.project]),r])))
				const [scope,setScope]=useState(w?.scope??scopes.keys().next().value??''), [time,setTime]=useState(w?.time||'09:00')
				const row=scopes.get(scope), latest=w?.history.at(-1)
				return h('article',null,
					h('header',null,w && h('strong',null,JSON.parse(w.scope).join(' / ')),
						h('span',{style:muted},'只读 · 自动派发关闭',w && (w.paused?' · 已暂停':` · 下次 ${new Date(w.due).toLocaleString()}`))),
					w?.suggestion && h('section',null,
						h('div',{style:group},h('b',{className:'failure'},'连续失败'),versions(latest)),
						h('p',null,latest.error),
						h('div',{style:group},w.followUpId ? h('span',{style:muted},'已创建跟进任务，检查仍未通过') : button('创建跟进任务',()=>run({op:'create',id:w.suggestion}),true),
							button('仅忽略此错误',()=>run({op:'ignoreError',id:w.suggestion})),button(`忽略版本 ${latest.actual}`,()=>run({op:'ignore',id:w.suggestion})))),
					w && h('section',null,h('div',{style:{...muted,marginBottom:6}},`最近 ${w.history.length} 次检查`,!w.suggestion && ' · 暂无建议'),
						latest && h('div',{className:'history'},w.history.map(r=>{
							const label=`${new Date(r.at).toLocaleString()} · ${r.ok?'通过':'失败'} · ${r.evidence}`
							return h(Tooltip,{key:r.id,label,portal:true,openOnClick:true,side:'top'},
								h('button',{type:'button','aria-label':label,className:r.ok?'success':'failure'},h(r.ok?IconCheckOutlineMedium:IconCloseOutlineMedium,{size:16})))
						}))),
					h('details',{open:!w||w.paused},h('summary',null,'巡检设置'),h('article',null,
						h('label',{style:group},'检查范围',h('select',{value:row?scope:'',disabled:!scopes.size,onChange:e=>setScope(e.target.value)},
							!row && h('option',{value:'',disabled:true},'请选择检查范围'),
							Array.from(scopes,([key,r])=>h('option',{key,value:key},`${r.device} / ${r.project}`)))),
						h('label',{style:group},`每日检查 (${data.zone})`,h('input',{type:'time',value:time,onChange:e=>setTime(e.target.value)})),
						!scopes.size ? h('span',{style:muted},'请先在看板执行中用 supervisor_review 登记项目检查。') : w && h('span',{className:row&&scope!==w.scope?'failure':undefined},'切换范围会清空检查历史和忽略记录。'),
						h('div',{style:group},button(w?.paused?'恢复巡检':w?'保存设置':'启用巡检',()=>run({op:'enable',id:row.id,taskId:row.taskId,time}),true,!row||!time),w&&!w.paused&&button('暂停巡检',()=>run({op:'pause',scope:w.scope}))))))
			}
			const dispatchLabels = {submitted:'待接收',working:'执行中',completed:'执行结束 · 待验收',failed:'执行失败',canceled:'已取消',input_required:'需要输入',rejected:'未接收'}
			function StewardBindings({refresh}) {
				const {Tooltip,IconCopyOutlineRegular}=require('@deepseek-ai/dsh-client-ui-primitives')
				const [expanded,expand]=useState(false), [data,update]=useState(), [endpoint,select]=useState(''), [dispatch,allow]=useState(false)
				const [busy,wait]=useState(false), [error,fail]=useState(''), [message,notice]=useState(''), [issued,show]=useState()
				const current=useRef()
				const channels={weixin:'微信',feishu:'飞书',wecom:'企微机器人',wecomApp:'企微应用'}
				const key=e=>JSON.stringify([e.channel,e.botId,e.account])
				const identify=e=>`${channels[e.channel]} · ${e.botId} · ${e.account.slice(0,8)}`
				const permission=r=>r.dispatch&&data.dispatchEnabled?'可派发':'仅查询'
				const selected=data?.endpoints.find(e=>key(e)===endpoint)
				async function run(action,fields={}) {
					if(current.current) return
					const ctl=current.current=new AbortController()
					wait(true);fail('');notice('')
					try {
						const response=await window.fetch('/plugins/dsh-agent-dispatch/steward',{method:'POST',cache:'no-store',signal:ctl.signal,headers:{'content-type':'application/json'},body:JSON.stringify({action,...fields})})
						if(!response.ok) throw new Error()
						const {code,...result}=await response.json()
						if(!result.ok) throw new Error()
						if(current.current!==ctl) return
						if(action==='revoke') result.endpoints=data.endpoints
						update(result)
						const first=result.endpoints[0]
						if(!result.endpoints.some(e=>key(e)===endpoint)) select(first?key(first):'')
						const pending=result.pending.find(r=>!r.claimed&&(code?key(r)===key(fields):r.id===issued?.id))
						show(pending?{id:pending.id,text:code?`绑定管家 ${code}`:issued.text,expires:pending.expires}:undefined)
						allow(false)
						notice(({confirm:'已绑定私聊',revoke:'已撤销'})[action]||'')
					} catch(cause) {if(!ctl.signal.aborted) fail('无法确认绑定状态，请刷新后核对。')}
					finally {if(current.current===ctl) {current.current=null;wait(false)}}
				}
				useEffect(()=>{
					if(expanded) void run('list')
					else {show();update();notice('');fail('');allow(false)}
					return ()=>{current.current?.abort();current.current=null}
				},[expanded,refresh])
				useEffect(()=>{
					if(!issued) return
					const timer=setTimeout(()=>{show();notice('绑定码已过期，请重新生成。')},Math.max(0,issued.expires-Date.now()))
					return ()=>clearTimeout(timer)
				},[issued])
				async function copy() {
					try {await navigator.clipboard.writeText(issued.text);notice('已复制绑定指令')}
					catch(cause) {notice('请手动复制绑定指令')}
				}
				return h('details',{onToggle:e=>expand(e.currentTarget.open),style:{marginBottom:8}},h('summary',null,'私聊管家'),
					h('div',{role:'status',className:error?'failure':undefined},busy?'正在更新…':error||message),
					data&&h('div',{'aria-busy':busy},
						data.crossRead&&h('p',{style:muted},data.crossWrite?'绑定后可查看其他已绑定私聊的任务。双方允许派发时，也能跨端补充。':'绑定后可查看其他已绑定私聊的任务。'),
						data.notify&&h('p',{style:muted},'会话链接、待答问题和结果将发回原私聊。'),
						data.pending.map(r=>h('article',{key:r.id},h('header',null,h('strong',null,r.claimed?'核对私聊中的确认码':'等待私聊验证'),identify(r),' · ',permission(r)),
							r.claimed?h('div',null,h('strong',null,r.match),`发送人 ${r.claimed.senderId}`,h('div',{style:muted},`会话 ${r.claimed.chatId}`)):
								issued?.id!==r.id?h('div',{style:muted},'已隐藏绑定码。若尚未发送，请重新生成。'):h('div',null,'仅发给上面的机器人，收到确认码后刷新本页。',h('div',{style:group},h('code',{style:{userSelect:'all'}},issued.text),
									h(Tooltip,{label:'复制绑定指令',side:'bottom',portal:true},h('button',{type:'button','aria-label':'复制绑定指令',onClick:copy},h(IconCopyOutlineRegular,{size:16}))))),
							h('div',{style:group},h('span',{style:muted},`${new Date(r.expires).toLocaleTimeString()} 失效`),
								r.claimed&&button('确认绑定',()=>run('confirm',{id:r.id,match:r.match}),true,busy),button('取消绑定',()=>run('revoke',{id:r.id}),false,busy)))),
						data.bindings.map(r=>h('article',{key:r.id},h('header',null,h('strong',null,identify(r)),`发送人 ${r.senderId}`),
							h('div',{style:group},h('span',{style:muted},permission(r)),button('解绑',()=>run('revoke',{id:r.id}),false,busy)))),
						data.endpoints.length?h('article',null,h('select',{'aria-label':'选择私聊机器人',value:endpoint,disabled:busy,onChange:e=>{select(e.target.value);allow(false)}},data.endpoints.map(e=>h('option',{key:key(e),value:key(e)},identify(e)))),
							data.dispatchEnabled?h('label',{style:group},h('input',{type:'checkbox',checked:dispatch,disabled:busy,onChange:e=>allow(e.target.checked)}),'允许此私聊派发和补充任务'):h('span',{style:muted},'仅可查询，站点未开启派发。'),
							h('div',{style:group},button('生成绑定码',()=>run('issue',{...selected,dispatch}),!data.pending.length,busy||!selected),h('span',{style:muted},'同一机器人的旧码将失效。'))):h('p',{style:muted},'暂无可绑定的机器人。')))
			}
			function DispatchRecords({open,refresh}) {
				const [state,setState]=useState(), [error,setError]=useState('')
				useEffect(()=>{
					const abort=new AbortController(), events=new EventSource('/plugins/dsh-agent-dispatch/events')
					let reading=false, dirty=false
					async function load() {
						if (abort.signal.aborted) return
						if (reading) {dirty=true;return}
						reading=true
						try {
							const response=await window.fetch('/plugins/dsh-agent-dispatch/state',{signal:abort.signal,cache:'no-store'})
							if (!response.ok) throw new Error('无法读取派发记录')
							const snapshot=await response.json()
							if (!abort.signal.aborted) {setState(snapshot);setError('')}
						} catch (cause) {if (!abort.signal.aborted) setError(cause.message)}
						finally {reading=false;if (dirty) {dirty=false;void load()}}
					}
					events.onmessage=load
					events.onerror=()=>{if (!abort.signal.aborted) setError('状态订阅中断，正在重连')}
					void load()
					return ()=>{abort.abort();events.close()}
				},[refresh])
				const rows=state?[...state.tasks.map(row=>({...row,received:false})),...state.received.map(row=>({...row,received:true}))].sort((a,b)=>b.updatedAt-a.updatedAt):[]
				return h('div',null,
					error && h('div',{role:'status',className:'failure'},error),
					!state&&!error&&h('div',{role:'status'},'正在读取…'),
					state?.steward&&h(StewardBindings,{refresh}),
					state&&h('div',{style:muted},`派出 ${state.totalTasks} · 接收 ${state.totalReceived}`),
					state&&rows.length===0&&h('p',{style:muted},'暂无派发记录'),
					rows.map(row=>h('article',{key:(row.received?'in:':'out:')+row.id},
						h('header',null,h('div',{style:{...group,justifyContent:'space-between'}},h('span',{style:muted},`${row.received?'来自':'派往'} ${row.received?row.peer:row.device} · ${row.worker}`),h('span',{className:['failed','rejected','input_required'].includes(row.state)?'failure':undefined},dispatchLabels[row.state]||row.state)),h('strong',null,row.title||row.id)),
						row.noticeWarning&&h('div',{className:'failure'},row.noticeWarning,` 回到发起任务的私聊，发送「查询 #${row.id.slice(0,8)}」查看进度。`),
						row.observationError&&h('span',{className:'failure'},'状态待确认 · ',row.observationError),
						row.callback&&h('div',{style:row.callback==='deferred'?undefined:muted,className:row.callback==='deferred'?'failure':undefined},({pending:'回报待送达',delivered:'原会话已接收',deferred:'回报待恢复'})[row.callback]),
						h('details',null,h('summary',null,'查看执行记录'),h('p',null,row.id),h('p',{style:muted},row.cwd),row.summary&&h('p',null,row.summary),row.reason&&h('p',null,row.reason),row.callbackError&&h('p',null,row.callbackError),row.artifacts?.map((artifact,index)=>h('p',{key:index},artifact.path,' · ',({'sha256-verified':'摘要已复验','remote-digest-only':'设备摘要','digest-mismatch':'摘要不一致'})[artifact.result]||artifact.result)),row.received&&row.sessionId&&button('查看执行会话',()=>open(row.sessionId)),h('p',{style:muted},new Date(row.updatedAt).toLocaleString())))))
			}
			function TaskListSection({sessionId,open,dismissOverlay}) {
				const [data,setData]=useState()
				const io=useRef({aborted:false,running:false,queued:false,controller:null,sessionId:''})
				const run=useRef(async()=>{})
				run.current=async()=>{
					const state=io.current
					if(state.aborted||!state.sessionId) return
					if(state.running){state.queued=true;return}
					state.running=true
					const controller=new AbortController()
					state.controller=controller
					const target=state.sessionId
					try {
						const response=await window.fetch(`/plugins/dsh-task-center/session-tasks?sessionId=${encodeURIComponent(target)}`,{signal:controller.signal,cache:'no-store'})
						const result=await response.json().catch(()=>({}))
						if(!response.ok||result?.ok!==true) throw new Error('session-tasks unavailable')
						if(state.aborted||state.sessionId!==target) return
						setData(result)
					} catch(cause) {
						// Keep the last rendered list on a failed refresh; an initial
						// failure leaves the section hidden instead of inert.
					} finally {
						state.running=false
						if(state.controller===controller) state.controller=null
						if(!state.aborted&&state.queued){state.queued=false;void run.current()}
					}
				}
				useEffect(()=>{
					const state=io.current
					state.aborted=false
					state.sessionId=sessionId||''
					state.queued=false
					state.controller?.abort()
					setData(undefined)
					if(!sessionId) return ()=>{state.aborted=true;state.controller?.abort();state.controller=null}
					let timer, events
					const schedule=delay=>{
						clearTimeout(timer)
						timer=setTimeout(()=>{timer=undefined;if(typeof document!=='undefined'&&document.visibilityState==='hidden')return;void run.current()},delay)
					}
					if(typeof EventSource==='function'){
						events=new EventSource('/plugins/dsh-task-center/board-events')
						events.onmessage=()=>schedule(800)
						events.onerror=()=>{}
					}
					const interval=setInterval(()=>{if(typeof document!=='undefined'&&document.visibilityState==='hidden')return;void run.current()},20000)
					const onVisible=()=>{if(typeof document!=='undefined'&&document.visibilityState==='visible')void run.current()}
					if(typeof document!=='undefined'&&document.addEventListener) document.addEventListener('visibilitychange',onVisible)
					void run.current()
					return ()=>{
						state.aborted=true
						clearTimeout(timer);clearInterval(interval)
						state.controller?.abort();state.controller=null
						events?.close()
						if(typeof document!=='undefined'&&document.removeEventListener) document.removeEventListener('visibilitychange',onVisible)
					}
				},[sessionId])
				const tasks=data?.tasks
				if(!sessionId||!tasks||tasks.length===0) return null
				return h('div',{className:'dsh-session-tasks'},tasks.map(task=>{
					const label=taskStatusLabels[task.status]||task.status
					const canOpen=typeof task.sessionId==='string'&&task.sessionId!==''
					const indent=6+Math.max(0,Math.min(task.depth||0,4))*14
					const body=canOpen
						? h('button',{type:'button','data-row-part':'body','aria-label':`打开执行会话：${task.title}（${label}）`,onClick:()=>{open(task.sessionId);dismissOverlay?.()}},h('span',{'data-row-part':'content'},task.title))
						: h('span',{'data-row-part':'body'},h('span',{'data-row-part':'content'},task.title))
					return h('div',{key:task.id,'data-session-panel-row':'','data-task-status':task.status,style:{paddingInlineStart:`${indent}px`}},
						body,
						h('span',{'data-row-part':'trailing',style:{pointerEvents:'none'}},label))
				}))
			}
			function Reviews({open}) {
				const [page,show]=useState('inbox'), [filter,select]=useState('all'), [data,update]=useState(), [message,notice]=useState(''), [busy,wait]=useState(false)
				const [dispatchAvailable,setDispatchAvailable]=useState(false), [dispatchRefresh,setDispatchRefresh]=useState(0)
				const [reviewMissing,setReviewMissing]=useState(false)
				const dispatchOnly=reviewMissing && dispatchAvailable
				const current=useRef()
				async function run(args) {
					if (current.current) return
					const ctl=new AbortController()
					current.current=ctl
					wait(true); notice('')
					try {
						const response=await window.fetch('/plugins/dsh-task-center/action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'review',args}),signal:ctl.signal})
						if (current.current!==ctl) return
						if (args.op==='list' && [404,405].includes(response.status)) {
							setReviewMissing(true)
							notice('无法访问任务审阅')
							return
						}
						const result=await response.json()
						if (!response.ok||!result.ok) throw new Error(result.error||'无法访问任务审阅')
						if (current.current===ctl) {setReviewMissing(false);update(result);notice(({answer:'答复已入队',create:'已创建待办，尚未运行',ignoreError:'已忽略当前版本和目标版本下的此错误',ignore:'已忽略此版本'})[args.op]||'')}
					} catch (error) {if (!ctl.signal.aborted) notice(`${error.message}，请刷新核对。`)}
					finally {if (current.current===ctl) {wait(false);current.current=null}}
				}
				useEffect(()=>{void run({op:'list'});return ()=>{current.current?.abort();current.current=null}},[])
				useEffect(()=>{const ctl=new AbortController();void window.fetch('/plugins/dsh-agent-dispatch/state',{signal:ctl.signal,cache:'no-store'}).then(response=>{if(!ctl.signal.aborted)setDispatchAvailable(response.ok)}).catch(()=>{});return ()=>ctl.abort()},[])
				const selectedPage=dispatchOnly?'dispatch':page
				const items=data?.items.filter(i=>filter==='all'||i.kind===filter)||[]
				const {Tooltip,IconRefreshOutlineRegular}=require('@deepseek-ai/dsh-client-ui-primitives')
				return h('div',{className:'dsh-reviews'},h('style',null,reviewStyles),
					h('nav',{'aria-label':'任务审阅'},(dispatchOnly?['dispatch']:dispatchAvailable?['inbox','delivery','watch','dispatch']:['inbox','delivery','watch']).map(k=>h('button',{key:k,type:'button',onClick:()=>show(k),'aria-current':selectedPage===k?'page':undefined},labels[k])),
						h(Tooltip,{label:'刷新',side:'bottom',align:'end',portal:true},h('button',{type:'button',className:'refresh','aria-label':'刷新',disabled:busy&&selectedPage!=='dispatch',onClick:()=>selectedPage==='dispatch'?setDispatchRefresh(value=>value+1):run({op:'list'})},h(IconRefreshOutlineRegular,{size:16})))),
					selectedPage!=='dispatch'&&h('div',{role:'status'},busy?'正在读取…':message),
					selectedPage==='dispatch'&&h(DispatchRecords,{open,refresh:dispatchRefresh}),
					data && selectedPage==='inbox' && h('div',null,h('div',{className:'filters',role:'group','aria-label':'筛选事项'},['decide','waiting','review','all'].map(k=>
						h('button',{key:k,type:'button','aria-pressed':filter===k,onClick:()=>select(k)},`${labels[k]} ${data.items.filter(i=>k==='all'||i.kind===k).length}`))),
						items.length?items.map(item=>h(Question,{key:item.id,item,run,open,showKind:filter==='all'})):'暂无待处理事项'),
					data && selectedPage==='delivery' && (data.deliveries.length?data.deliveries.map(d=>h(Delivery,{key:d.taskId,data:d,run,open})):'暂无交付记录'),
					data && selectedPage==='watch' && h(Inspection,{key:data.watch?.scope,data,run}))
			}
			function apply(ctx) {
				ctx.inject?.(['slots','sidebarRightTabs'], scope=>{
					const id='dsh-task-center.review', name='sidebar.right.pane.tab', title=()=>'任务审阅'
					scope.effect(()=>scope.sidebarRightTabs.register({id,kind:'task-review',title,guide:[{id:'review',order:75,title,description:()=>'查看派发进度、私聊管家和待审阅事项'}]}),'task-review.type')
					scope.effect(()=>scope.slots.inject(name,()=>scope.slots.register({name,key:id,inject:()=>({open:session=>scope.get('uiWorkspace').openSession(session)})},Reviews)),'task-review.body')
				})
				// Static section of the Session panel (the header toggle's panel):
				// the tasks this Conversation dispatched, hidden while it has none.
				ctx.inject?.(['slots'], scope=>{
					scope.effect(()=>scope.slots.inject('conversation.session.panel.section',()=>scope.slots.register({
						name:'conversation.session.panel.section', id:'dsh-task-center.tasks', order:20,
						label:()=>'任务清单', inject:()=>({open:session=>scope.get('uiWorkspace').openSession(session)}),
					},TaskListSection)),'task-list.section')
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
