// Host adapters use current official session/workspace APIs. Never edit workspace storage
// or relax archived-session-gate. Missing evidence fails closed without activating agents.

/**
 * Board task fields admission reads. The board owns the whole record, so every
 * field beyond the id stays optional: a fence compares only what it can see.
 */
export interface AdmissionTask {
  id: string;
  parentId?: string;
  permission?: string;
  permissionConfirmedAt?: number;
  handover?: {permission?: string};
  workspaceId?: string;
  mode?: string;
  model?: string;
  reasoningEffort?: string;
  goalRun?: boolean;
  skipVerification?: boolean;
  reuseSession?: boolean;
  executions?: AdmissionExecution[];
}

/** One ledger attempt; a queued follow-up row may not have a session yet. */
export interface AdmissionExecution {
  id?: string;
  sessionId?: string;
  startedAt?: number;
  endedAt?: number;
  result?: string;
  initiatedBy?: string;
  rework?: {instructions?: string};
}

/** The board projection the parent/default/permission binding is compared against. */
export interface AdmissionBoard {
  tasks?: AdmissionTask[];
  sessionDefaultPermission?: string;
}

/**
 * A queued follow-up row (or the notification receipt that replays it) as the
 * fence reads it back. A row is the caller's own durable shape, so every field
 * this adapter does not compare stays optional.
 */
export interface AdmissionRow {
  id: string;
  sessionId?: string;
  supervisorSessionId?: string | null;
  message?: string;
  binding?: string;
  permissionEvents?: string;
  sessionPermission?: string | null;
  restoring?: boolean;
  archivedSessionIds?: string[];
}

/** The execution a follow-up observes: native evidence is fenced on these two fields. */
export interface AdmissionExecutionRef {
  sessionId?: string;
  /** Absent on a row that predates the field: every event is then inspected. */
  startedAt?: number;
}

/** Session/lineage fields the archive gate inspects; the Host owns the record. */
interface SessionHeader {
  id?: string;
  sessionId?: string;
  origin?: string;
  parentSession?: string;
  parentSessionId?: string;
  running?: boolean;
  permissions?: string | null;
  projections?: {values?: {permissions?: string | null}};
}

/** One content part of a native message; only text is ever read. */
interface NativeMessagePart {
  type?: string;
  text?: string;
}

/** A native inbox message (queued prompt/steer) or a spliced entry. */
interface NativeMessage {
  id?: string;
  source?: {kind?: string; rpcId?: string};
  content?: NativeMessagePart[];
}

/** The native event payload fields these fences read; everything else stays opaque. */
interface NativeEventData {
  turn?: number;
  target?: string;
  start?: number;
  removedCount?: number;
  inserted?: NativeMessage[];
  outcome?: string;
  reason?: {kind?: string};
  source?: {kind?: string; rpcId?: string};
  content?: NativeMessagePart[];
}

/** A native session event: admission reads its type, its instant and its payload. */
interface NativeEvent {
  type: string;
  time: number;
  data: NativeEventData;
}

/** An attached session's header always names the session; roster rows only carry `sessionId`. */
interface AttachedHeader extends SessionHeader {
  id: string;
}

/** The attached native session this adapter inspects without activating it. */
interface NativeSession {
  id: string;
  header: AttachedHeader;
  snapshotEvents?: () => NativeEvent[];
}

/** The native agent record that owns a session and its inbox. */
interface NativeAgent {
  session?: NativeSession;
  inbox?: {nextTurn?: NativeMessage[]; nextStep?: NativeMessage[]};
}

/** A cold-read result: the durable event log of a session that is not attached. */
interface ColdSessionRead {
  events?: NativeEvent[];
}

/** The official roster entry `session/list` returns. */
interface RosterSession extends SessionHeader {
  sessionId: string;
}

/** The `session/list` envelope. */
interface SessionRoster {
  items?: RosterSession[];
}

/**
 * The cordis host surface these adapters use. Members stay optional because a
 * deployment composes only some of them, and method declarations keep the
 * host's own (narrower) signatures assignable here.
 */
export interface AdmissionContext {
  typertGateway: {
    invoke(request: {namespace: string; method: string; args: unknown; peer?: unknown; signal?: AbortSignal}): Promise<unknown>;
  };
  taskBoard: {snapshot(): AdmissionBoard};
  sessions?: {get?(sessionId: string | null | undefined): NativeSession | undefined};
  agents?: {get?(sessionId: string | null | undefined): NativeAgent | undefined};
  workspaceRegistry?: {archivedSessionIds?: unknown};
  sessionQuery?: {readSession?(sessionId: string | null | undefined): Promise<unknown>};
}

/** Native session RPC the supervisor invokes; the Host owns the response shape. */
export type AdmissionInvoke = (method: string, request: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;

/** Construction input for one admission owner. */
export interface SessionAdmissionOptions {
  ctx: AdmissionContext;
  invoke: AdmissionInvoke;
  peer?: unknown;
  timeoutMs?: number;
}

/** One session preflight verdict, or the fence that refused it. */
export interface SessionInspection {
  status: string;
  reason?: string;
  action?: string;
  sessionId?: string;
  archivedSessionIds?: string[];
  descendants?: string[];
  restoreAllowed?: boolean;
  target?: SessionHeader;
  binding?: string;
  sessionPermission?: string | null;
  permissionEvents?: string;
}

/** What native evidence proves about one follow-up execution. */
export interface ObservedExecution {
  status?: string;
  reason?: string;
  started?: boolean;
  blocked?: boolean;
  cancelled?: boolean;
  turnEnded?: boolean;
  terminationConfirmed?: boolean;
}

/** A delivery error carries the outbox's retry verdict and archive refusal. */
interface DeliveryError extends Error {
  deliveryStatus?: string;
  retrySafe?: boolean;
  action?: string;
}

/**
 * The source a session restoration must be authorized by: a native
 * user-turn message only, never an automatic completion or a scheduler run.
 */
export interface RestorationSource {
  directUserAction?: boolean;
  callId?: unknown;
  agent?: {session?: {snapshotEvents?: () => unknown}};
}

/** The authorization an explicit continuation carries into the follow-up queue. */
export type RestorationAuthorization =
  | {kind: 'authenticated-user-action'; requestId?: unknown}
  | {kind: 'user-message'; seq?: number; requestId?: string};

/** One native snapshot event read by the restoration fence. */
interface RestorationEvent {
  type?: string;
  seq?: number;
  data?: {source?: {kind?: string; rpcId?: string}; content?: NativeMessagePart[]};
}

/** The admission surface the supervisor, follow-up queue and outbox share. */
export interface SessionAdmission {
  close(): void;
  inspectSession(sessionId: string): Promise<SessionInspection>;
  guard(task: AdmissionTask | undefined, row: AdmissionRow): string | undefined;
  inspect(task: AdmissionTask | undefined, row: AdmissionRow): Promise<SessionInspection>;
  restore(sessionId: string): Promise<unknown>;
  verifyChat(row: AdmissionRow, options?: {signal?: AbortSignal}): Promise<true | null>;
  deliverChat(row: AdmissionRow, options?: {signal?: AbortSignal}): Promise<{accepted: true; receipt: string}>;
  observeExecution(execution: AdmissionExecutionRef, row: AdmissionRow): Promise<ObservedExecution>;
}

const rank = new Map([['read-only',0],['workspace-write',1],['danger-full-access',2]]);
const text = (error: unknown): string => String((error && typeof error === 'object' ? (error as {message?: unknown}).message : undefined) ?? error).slice(0,500);

function lineage(sessionId: string | null | undefined, sessions: ReadonlyMap<string, SessionHeader>, archived: ReadonlySet<string>): {blockers: string[]; unknown?: string} {
  const visited = new Set<string>(), blockers: string[] = [];
  let id: string | null | undefined = sessionId;
  while(id) {
    if(visited.has(id)) return {blockers,unknown:'cyclic subagent lineage'};
    visited.add(id);
    if(archived.has(id)) blockers.push(id);
    const header=sessions.get(id);
    if(!header) return {blockers,unknown:`lineage session ${id} is unavailable`};
    if(header.origin!=='subagent' || !header.parentSessionId) return {blockers};
    id=header.parentSessionId;
  }
  return {blockers};
}

/** A binding fence reports either the refusal or the digested binding, never both. */
interface BindingFence {
  error?: string;
  binding?: string;
}

/** Match board parent binding semantics; preserve the entire chain for TOCTOU checks. */
function bindingFor(task: AdmissionTask | undefined, board: AdmissionBoard, session: SessionHeader): BindingFence {
  const chain: AdmissionTask[]=[],seen=new Set<string>();
  let current: AdmissionTask | undefined=task;
  while(current) {
    if(seen.has(current.id)) return {error:'cyclic task parent binding'};
    seen.add(current.id);chain.push(current);
    const parentId: string | undefined=current.parentId;
    if(!parentId) break;
    current=board.tasks?.find(t=>t.id===parentId);
    if(!current) return {error:'parent task binding unavailable'};
  }
  const owner=chain.find(t=>t.handover?.permission!==undefined || t.permission!==undefined);
  const permission=owner?.handover?.permission ?? owner?.permission;
  const baseline=board.sessionDefaultPermission;
  const baselineRank=baseline===undefined ? undefined : rank.get(baseline);
  if(baselineRank===undefined) return {error:'session default permission unavailable'};
  const permissionRank=permission===undefined ? undefined : rank.get(permission);
  if(permission!==undefined && permissionRank===undefined) return {error:'unknown task permission'};
  if(permission!==undefined && permissionRank!==undefined && owner!==undefined && permissionRank>baselineRank && owner.permissionConfirmedAt===undefined) return {error:'permission confirmation required in task board'};
  // Session-list permissions are a projection; record whenever exposed. The native
  // board still performs the authoritative permission check at admission.
  const sessionPermission=session.projections?.values?.permissions ?? session.permissions ?? null;
  return {binding:JSON.stringify({baseline,chain:chain.map(t=>({id:t.id,parentId:t.parentId,permission:t.permission,
    permissionConfirmedAt:t.permissionConfirmedAt,handover:t.handover,workspaceId:t.workspaceId,mode:t.mode,model:t.model,reasoningEffort:t.reasoningEffort,goalRun:t.goalRun,skipVerification:t.skipVerification,reuseSession:t.reuseSession})),sessionPermission})};
}

/** A model flag alone cannot turn an automatic completion/schedule into restoration authority. */
export function restorationAuthorization(exec: RestorationSource | undefined, explicit: boolean): RestorationAuthorization {
  if (explicit !== true) throw new Error('explicit user continuation authorization required');
  if (exec?.directUserAction === true) return {kind:'authenticated-user-action', requestId:exec.callId};
  const events=exec?.agent?.session?.snapshotEvents?.();
  if (!Array.isArray(events)) throw new Error('current user source unavailable; restore manually in workspace');
  // The snapshot is the Host's own event log; only the fields this fence reads are named.
  const snapshot=events as RestorationEvent[];
  // `findLastIndex`/`findLast` are ES2023 library members; the projected runs below
  // select exactly the same element from the ES2022 library the build uses.
  const start=snapshot.map(e=>e.type==='turn/start').lastIndexOf(true);
  const message=snapshot.slice(start+1).filter(e=>e.type==='user/message').at(-1);
  const source=message?.data?.source;
  const content=(message?.data?.content ?? []).filter(p=>p.type==='text').map(p=>p.text).join('\n').trim();
  if (!message || start<0 || source?.kind!=='user' || !(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(source?.rpcId || ''))
    || /^(?:\[任务自动回报|\[scheduled message|\[scheduled task)/i.test(content))
    throw new Error('automatic or unknown message source cannot authorize unarchive');
  return {kind:'user-message',seq:message.seq,requestId:source.rpcId};
}

export function createSessionAdmission({ctx, invoke, peer, timeoutMs=12000}: SessionAdmissionOptions): SessionAdmission {
  const rpc = (namespace: string, method: string, request: Record<string, unknown>, signal?: AbortSignal) => ctx.typertGateway.invoke({namespace,method,
    args: method==='list' ? {_request:request} : {request},peer,signal});
  async function bounded<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller=new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {return await Promise.race([operation(controller.signal),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(new Error('native API outcome unknown after timeout'));},timeoutMs);
    })]);} finally {clearTimeout(timer);}
  }
  let rosterFlight: {pending: Promise<SessionRoster>; controller: AbortController} | undefined;
  const roster = () => {
    if (!rosterFlight) {
      const controller=new AbortController();
      // `session/list` is the Host's roster RPC; its envelope is narrowed to what this adapter reads.
      const pending: Promise<SessionRoster> = Promise.resolve().then(()=>invoke('list',{},controller.signal) as Promise<SessionRoster>);
      rosterFlight={pending,controller};
      pending.finally(()=>{if(rosterFlight?.pending===pending)rosterFlight=undefined;}).catch(()=>{});
    }
    const flight=rosterFlight;
    return bounded(signal=>{signal.addEventListener('abort',()=>flight.controller.abort(),{once:true});return flight.pending;});
  };
  const archiveSet = async (): Promise<Set<string>> => {
    // Registry is synchronous and authoritative (already a task-center dependency).
    const archived=ctx.workspaceRegistry?.archivedSessionIds;
    if(Array.isArray(archived)) return new Set(archived.map(String));
    throw new Error('workspace archive registry unavailable');
  };
  async function inspectSession(sessionId: string): Promise<SessionInspection> {
    const [{items}, archived]=await Promise.all([roster(),archiveSet()]);
    if(!Array.isArray(items)) return {status:'unknown',reason:'session roster unavailable'};
    const sessions=new Map(items.map(s=>[s.sessionId,s] as const));
    const target=sessions.get(sessionId);
    if(!target) return {status:'missing',sessionId,reason:'original session is not in the authoritative host roster',action:`核对原 session ${sessionId} 的保存和可见性；不会新建替代会话。`};
    const ancestry=lineage(sessionId,sessions,archived);
    if(ancestry.blockers.length) {
      // Restoring a parent would admit its descendants too. Require manual scope
      // review instead of silently waking an entire subagent lineage.
      const descendants=items.filter(s=>s.sessionId!==sessionId && s.origin==='subagent' && (()=>{
        let h: SessionHeader | undefined=s;const visited=new Set<string | undefined>();
        while(h?.origin==='subagent' && h.parentSessionId && !visited.has(h.sessionId)) {
          visited.add(h.sessionId);if(h.parentSessionId===sessionId)return true;h=sessions.get(h.parentSessionId);
        }return false;
      })()).map(s=>s.sessionId);
      return {status:'archived',sessionId,archivedSessionIds:ancestry.blockers,descendants,
        restoreAllowed:!ancestry.unknown && ancestry.blockers.length===1 && ancestry.blockers[0]===sessionId && descendants.length===0,
        reason:ancestry.blockers.includes(sessionId)?'original session is archived':'subagent ancestor is archived',
        action:`归档阻断：${ancestry.blockers.join(', ')}。${descendants.length?'原会话有子会话，须在工作区人工核对恢复范围。':'仅明确继续原任务时可指定原会话恢复；祖先必须单独人工核对。'}`,target};
    }
    if(ancestry.unknown) return {status:'unknown',sessionId,reason:ancestry.unknown};
    return {status:target.running?'running':'ready',sessionId,target,reason:target.running?'original session is running; wait for idle':undefined};
  }
  const currentSession = (id: string | null | undefined) => ctx.sessions?.get?.(id) ?? ctx.agents?.get?.(id)?.session;
  const coldReads=new Map<string | null | undefined, Promise<unknown>>();
  async function eventsOf(sessionId: string | null | undefined): Promise<NativeEvent[] | null> {
    const session=currentSession(sessionId);
    if(session?.snapshotEvents) return session.snapshotEvents();
    if(!ctx.sessionQuery?.readSession) return null;
    if(!coldReads.has(sessionId)) {
      const pending=Promise.resolve().then(()=>ctx.sessionQuery?.readSession?.(sessionId));
      coldReads.set(sessionId,pending);
      pending.finally(()=>{if(coldReads.get(sessionId)===pending)coldReads.delete(sessionId);}).catch(()=>{});
    }
    // The cold read is a Host payload; only its event list is ever consumed here.
    try {return ((await bounded(()=>coldReads.get(sessionId) as Promise<unknown>)) as ColdSessionRead | undefined)?.events ?? null;} catch {return null;}
  }
  async function receipt(sessionId: string | null | undefined, requestId: string): Promise<true | null> {
    // Read only: unlike prompt replay this cannot wake a cold or archived session.
    const agent=ctx.agents?.get?.(sessionId);
    const matches=(msg: NativeMessage | undefined)=>msg?.source?.kind==='user' && msg.source.rpcId===requestId;
    if(agent?.inbox?.nextTurn?.some(matches) || agent?.inbox?.nextStep?.some(matches)) return true;
    const events=await eventsOf(sessionId);
    if(events?.some(e=>e.type==='user/message' && matches(e.data))) return true;
    // Inbox splices are also durable acceptance receipts, including blocked turns.
    if(events?.some(e=>e.type==='agent/inbox/spliced' && e.data.inserted?.some(matches))) return true;
    // A negative in-memory snapshot does not rule out an unobserved in-flight RPC.
    return null;
  }
  return {
    close() {rosterFlight?.controller.abort();},
    inspectSession,
    guard(task: AdmissionTask | undefined, row: AdmissionRow): string | undefined {
      const board=ctx.taskBoard.snapshot();
      const live=currentSession(row.sessionId);
      const binding=bindingFor(task,board,{permissions:row.sessionPermission});
      if(binding.error || (row.binding && binding.binding!==row.binding)) return 'parent/default/permission binding changed before admission';
      const events=live?.snapshotEvents?.();
      const knobs=events?.filter(e=>['permission/preset','sandbox/mode','approval/policy'].includes(e.type));
      if(row.permissionEvents && JSON.stringify(knobs ?? null)!==row.permissionEvents) return 'session permission changed before admission';
      const archived=ctx.workspaceRegistry?.archivedSessionIds;
      if(!Array.isArray(archived)) return 'archive state unavailable before admission';
      const old=row.restoring ? row.archivedSessionIds || [] : [];
      if(old.some(id=>!archived.includes(id))) return 'archive binding changed before admission';
      let header=live?.header;const seen=new Set<string | undefined>();
      while(header && !seen.has(header.id)) {
        seen.add(header.id);
        if(archived.includes(header.id) && !old.includes(header.id)) return 'session or ancestor archived before admission';
        if(header.origin==='subagent' && header.parentSession) {
          if(archived.includes(header.parentSession)) return 'subagent ancestor archived before admission';
          const parent=currentSession(header.parentSession)?.header;
          if(!parent) return 'cold ancestor unavailable for final admission fence';
          header=parent;
        } else header=undefined;
      }
      if(!live) return 'attached original session unavailable for final admission fence';
      return undefined;
    },
    async inspect(task: AdmissionTask | undefined, row: AdmissionRow): Promise<SessionInspection> {
      const original=[...(task?.executions || [])].reverse().find(e=>e.sessionId);
      const sessionId=row.sessionId || original?.sessionId;
      if(!sessionId) return {status:task?.executions?.some(e=>e.endedAt===undefined)?'running':'missing',reason:'execution has no original session yet'};
      if(original?.sessionId!==sessionId) return {status:'denied',reason:'latest execution uses a different original session',sessionId};
      const result=await inspectSession(sessionId);
      if(!result.target) return result;
      const binding=bindingFor(task,ctx.taskBoard.snapshot(),result.target);
      if(binding.error) return {status:'denied',reason:binding.error,sessionId};
      return {...result,binding:binding.binding,sessionPermission:result.target.projections?.values?.permissions ?? result.target.permissions ?? null,
        permissionEvents:JSON.stringify(currentSession(sessionId)?.snapshotEvents?.().filter(e=>['permission/preset','sandbox/mode','approval/policy'].includes(e.type)) ?? null),target:undefined};
    },
    restore: sessionId=>bounded(signal=>rpc('workspace','unarchiveSession',{sessionId},signal)),
    verifyChat: row=>receipt(row.supervisorSessionId,row.id),
    async deliverChat(row: AdmissionRow,{signal}: {signal?: AbortSignal}={}) {
      if(await receipt(row.supervisorSessionId,row.id)===true) return {accepted:true,receipt:row.id};
      // Notifications inspect attached native state synchronously: no full-roster poll
      // and no cold activation merely to deliver a late completion.
      const archived=await archiveSet();
      const headers=new Map<string, SessionHeader>();
      let session=currentSession(row.supervisorSessionId);
      while(session && !headers.has(session.id)) {
        headers.set(session.id,{...session.header,parentSessionId:session.header.parentSession});
        session=session.header.origin==='subagent' ? currentSession(session.header.parentSession) : undefined;
      }
      const ancestry=lineage(row.supervisorSessionId,headers,archived);
      const check: {status: string; reason?: string; action?: string} = ancestry.blockers.length ? {status:'archived',reason:`notification target/ancestor archived: ${ancestry.blockers.join(', ')}`,action:'在工作区人工核对归档范围；需要投递时显式重试通知，不自动恢复。'}
        : ancestry.unknown ? {status:'unknown',reason:ancestry.unknown} : {status:'ready'};
      if(!['ready','running'].includes(check.status)) {
        // The outbox recognises a delivery verdict on the thrown error object.
        const error=new Error(check.reason) as DeliveryError;error.deliveryStatus=check.status==='archived'?'archived':'not_delivered';error.retrySafe=true;error.action=check.action;throw error;
      }
      const result=await invoke('prompt',{sessionId:row.supervisorSessionId,requestId:row.id,mode:'queue',content:[{type:'text',text:row.message}]},signal);
      if((result as {accepted?: unknown} | undefined)?.accepted!==true) throw new Error('DSH did not acknowledge the supervisor message');
      return {accepted:true,receipt:row.id};
    },
    async observeExecution(execution: AdmissionExecutionRef, row: AdmissionRow): Promise<ObservedExecution> {
      const events=await eventsOf(execution.sessionId || row.sessionId);
      if(!events) return {status:'unknown',reason:'native execution evidence unavailable'};
      const queues=new Map<string | undefined, NativeMessage[]>(),marker=`[dsh-supervisor-follow-up:${row.id}]`;
      const matches=(m: NativeMessage | undefined)=>JSON.stringify(m?.content ?? '').includes(marker);
      let turn: number | undefined,claimedTurn: number | undefined,started=false,blocked=false,turnEnded=false,cancelled=false,observed=false;
      for(const e of events) {
        if(e.type==='turn/start') turn=e.data.turn;
        if(e.type==='agent/inbox/spliced') {
          const {target,start=0,removedCount=0,inserted=[],outcome}=e.data;
          const queue=queues.get(target) ?? [];queues.set(target,queue);
          const removed=queue.splice(start,removedCount,...inserted);
          if(execution.startedAt!==undefined && e.time<execution.startedAt)continue;
          if(inserted.some(matches))observed=true;
          if(removed.some(matches)) {
            if(outcome==='canceled' || inserted.length) {cancelled=true;claimedTurn=undefined;}
            else if(turn!==undefined) {claimedTurn=turn;observed=true;}
          }
        }
        if(execution.startedAt!==undefined && e.time<execution.startedAt)continue;
        if(e.type==='user/message' && matches(e.data)) {observed=true;claimedTurn=turn;cancelled=false;}
        if(e.type==='step/start' && turn!==undefined && claimedTurn===turn) started=true;
        if(e.type==='turn/end') {
          if(claimedTurn===e.data.turn) {turnEnded=true;blocked=e.data.reason?.kind==='blocked';}
          if(turn===e.data.turn)turn=undefined;
        }
      }
      return {started,blocked,cancelled,turnEnded,terminationConfirmed:false,
        reason:cancelled?'native queued request was cancelled or edited before execution':blocked&&!started?'native turn blocked before model step':!observed?'native request marker not observed':undefined};
    },
  };
}
