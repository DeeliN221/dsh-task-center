import { NativeInputError, receiptOf, stableId, type NativeEvent, type NativeExecutor, type NativeObservation } from './execution.mjs';
import { hasNewUserInput, hasQueuedWebInput, inboxSize, inspectTurn, latestTurnRequestId, requestContent, sessionWaiting } from './continuation.mjs';
import type { DispatchRecord, ExecutionRecord } from './types.mjs';

interface NativeSession {
  id: string;
  header: { id: string; cwd?: string; origin?: string; parentSession?: string; isSeeded?: boolean };
  inheritedEventCount?: number;
  readEvents?(): Promise<readonly NativeEvent[]>;
  snapshotEvents?(): readonly NativeEvent[];
  append(type: 'recovery/revoked', data: { reason: 'user' }): unknown;
}
interface NativeAgent {
  id: string;
  session: NativeSession;
  status: string;
  model: { select(selection: { provider: string; model: string; reasoningEffort?: string }): void };
  followup(message: { role: 'user'; id: string; source: Record<string, unknown>; content: Array<{ type: 'text'; text: string }> }): void;
  resumePending?(): void;
  cancel(cause: { kind: string }, options?: { keepInbox?: boolean }): void;
}
export interface NativeHost {
  sessions: { get(id: string): NativeSession | undefined; flush(session: NativeSession): Promise<boolean> };
  agents: { get(id: string): NativeAgent | undefined };
  sessionQuery: { readSession(id: string): Promise<{ session: NativeSession['header']; events: NativeEvent[]; inheritedEventCount?: number }> };
  workspaceRegistry: {
    archivedSessionIds: readonly string[];
    resolveByPath(path: string): Promise<{ id: string; path: string } | undefined>;
  };
  llm: { resolveCallConfig(selection: { provider: string; model: string; reasoningEffort?: string }): Promise<unknown> };
  get(name: string): unknown;
}
export type InvokeSession = (method: string, request: Record<string, unknown>, namespace?: string) => Promise<unknown>;

export class CallbackDeferred extends Error {}

/** Use the Session's actual log, including the inbox receipt, for cold or live recovery. */
export function createNativeExecutor(ctx: NativeHost, invoke: InvokeSession): NativeExecutor & { deliverCallback(row: DispatchRecord, text: string): Promise<void> } {
  const read = async (id: string) => {
    const session = ctx.sessions.get(id);
    if (session) {
      const events = session.readEvents ? await session.readEvents() : session.snapshotEvents?.();
      if (!events) throw new Error('Native event reader is unavailable');
      return { header: session.header, events: events.slice(session.inheritedEventCount ?? 0) };
    }
    try {
      const loaded = await ctx.sessionQuery.readSession(id);
      return { header: loaded.session, events: loaded.events.slice(loaded.inheritedEventCount ?? 0) };
    } catch (error) {
      if ((error as { code?: string } | null)?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') return null;
      throw error;
    }
  };
  const observe = async (id: string): Promise<NativeObservation | null> => {
    const result = await read(id);
    if (!result) return null;
    const agent = ctx.agents.get(id);
    const running = agent !== undefined && agent.status !== 'idle';
    // A terminal observation must survive restart, even if the last turn or
    // inbox receipt has only just been published in memory.
    const current = ctx.sessions.get(id);
    if (current && !await ctx.sessions.flush(current)) throw new Error('Session persistence did not confirm durability');
    if (result.header.id !== id) throw new Error('Worker session identity does not match');
    return { cwd: result.header.cwd ?? '', events: result.events, running };
  };
  async function resolveAgent(id: string): Promise<NativeAgent> {
    const live = ctx.agents.get(id);
    if (live) return live;
    const controller = ctx.get('sessionController') as { resolveAgent(id: string): Promise<{ agent?: NativeAgent; error?: Error }> } | undefined;
    if (!controller?.resolveAgent) throw new Error('Native Session activation is unavailable');
    const result = await controller.resolveAgent(id);
    if (!result.agent || result.agent.id !== id) throw result.error ?? new Error('Original session is unavailable');
    return result.agent;
  }
  const assertUnarchived = async (id: string) => {
    if (!Array.isArray(ctx.workspaceRegistry.archivedSessionIds)) throw new Error('Session archive state unavailable');
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current) {
      if (seen.has(current) || ctx.workspaceRegistry.archivedSessionIds.includes(current)) throw new CallbackDeferred('Original session or its owning ancestor is archived');
      seen.add(current);
      const stored = await read(current);
      if (!stored) throw new CallbackDeferred('Original session is unavailable');
      // Ordinary task/fork lineage is presentation metadata, not a prerequisite
      // for delivering to that session. Only actual subagent ownership matters.
      current = stored.header.origin === 'subagent' ? stored.header.parentSession : undefined;
    }
  };
  return {
    observe,
    async prepare(row) {
      let snapshot = await observe(row.sessionId);
      if (!snapshot) {
        const cwd = row.work.cwd;
        const workspace = await ctx.workspaceRegistry.resolveByPath(cwd);
        if (workspace && workspace.path !== cwd) throw new Error('Dispatch directory changed before session creation');
        const target = workspace ? { workspaceId: workspace.id } : { cwd };
        const created = await invoke('create', { sessionId: row.sessionId, ...target, ...(row.route.agentPreset ? { agentPreset: row.route.agentPreset } : {}) }) as { sessionId?: string };
        if (created.sessionId !== row.sessionId) throw new Error('Native create did not preserve the requested session identity');
        snapshot = await observe(row.sessionId);
      }
      if (!snapshot || snapshot.cwd !== row.work.cwd || snapshot.running || receiptOf(snapshot.events, row.requestId).otherInput) throw new Error('Staging session is not available for this execution');
      await assertUnarchived(row.sessionId);
      // Select the configured worker, including an eagerly bound official ACP
      // engine when the installation advertises it. No prompt is sent here.
      const selection = { provider: row.route.provider, model: row.route.model, ...(row.route.reasoningEffort ? { reasoningEffort: row.route.reasoningEffort } : {}) };
      const agent = await resolveAgent(row.sessionId);
      const external = ctx.get('externalAgents') as { handlesSelection(agent: NativeAgent, selection: object): boolean } | undefined;
      if (!external?.handlesSelection(agent, selection) && !selection.provider.startsWith('acp:')) {
        await ctx.llm.resolveCallConfig(selection);
        if (agent.status !== 'idle') throw new Error('Worker selection is busy');
        agent.model.select(selection);
        if (!await ctx.sessions.flush(agent.session)) throw new Error('Model selection is not durable');
        return row.sessionId;
      }
      const selected = await invoke('selectModel', { sessionId: row.sessionId, ...selection, defer: false }) as {
          sessionId?: string; selected?: { provider?: string; model?: string };
        };
      if (selected.selected?.provider !== row.route.provider || selected.selected?.model !== row.route.model) throw new Error('Native model selection did not confirm the requested worker');
      const id = selected.sessionId ?? row.sessionId;
      const target = await observe(id);
      if (!target || target.cwd !== row.work.cwd || target.running) throw new Error('Selected worker session is unavailable');
      return id;
    },
    async prompt(row: ExecutionRecord, isAuthorized?: () => boolean) {
      const id = row.executionSessionId;
      if (!id) throw new Error('Execution session is not bound');
      await assertUnarchived(id);
      const snapshot = await observe(id);
      if (!snapshot || snapshot.cwd !== row.work.cwd) throw new Error('Execution session directory changed');
      const prior = receiptOf(snapshot.events, row.requestId);
      if (prior.accepted) return;
      if (snapshot.running || prior.otherInput) throw new Error('An unrelated turn owns the execution session');
      let allowed = true;
      if (isAuthorized) {
        try {
          allowed = isAuthorized() === true;
        } catch (error) {
          void error;
          allowed = false;
        }
      }
      if (!allowed) throw new Error('Admission is no longer authorized');
      const result = await invoke('prompt', { sessionId: id, requestId: row.requestId, mode: 'queue', asyncDispatch: false,
        content: [{ type: 'text', text: `执行以下已派发任务。直接完成目标并回报可核验产物、测试结果及未完成事项。任务 ID ${row.id}。\n${row.work.prompt}${row.work.artifacts.length ? `\n要求交付文件：${JSON.stringify(row.work.artifacts)}` : ''}` }] }) as { accepted?: boolean; sessionId?: string };
      if (result.accepted !== true || result.sessionId && result.sessionId !== id) throw new Error('Native prompt identity or admission is unconfirmed');
    },
    /** Append one authorized follow-up, idempotently by request identity and authorized synchronously before writing. */
    async append(row, input) {
      const id = row.executionSessionId;
      if (!id) throw new Error('Execution session is not bound');
      await assertUnarchived(id);
      const snapshot = await observe(id);
      if (!snapshot) throw new Error('Execution session is unavailable');
      if (snapshot.cwd !== row.work.cwd) throw new Error('Execution session directory changed');
      const stored = await read(id);
      if (!stored) throw new Error('Execution session is unavailable');
      if (stored.header.id !== id) throw new Error('Worker session identity does not match');
      if (stored.header.origin === 'subagent') throw new Error('Worker session origin is not supported');
      const existing = requestContent(stored.events, input.requestId, input.content);
      if (existing === 'conflict') throw new NativeInputError('content', 'Request id already belongs to another message');
      if (existing === 'same') return;
      if (hasQueuedWebInput(stored.events, row.id)) throw new Error('An unrelated input owns the execution session');
      if (hasNewUserInput(snapshot.events, stored.events, input.requestId)) throw new Error('An unrelated input owns the execution session');
      if (input.observedThrough !== undefined && stored.events.some(event => event.seq > input.observedThrough! && event.type === 'user/message' && event.data.source?.kind === 'user' && event.data.source.rpcId !== input.requestId)) {
        throw new NativeInputError('question', 'An unrelated input owns the execution session');
      }
      const storedObservation: NativeObservation = { cwd: snapshot.cwd, events: stored.events, running: snapshot.running };
      if (input.previousRequestId !== undefined) {
        const prior = inspectTurn(storedObservation, input.previousRequestId);
        if (prior.canceled || prior.state === 'canceled' || !prior.accepted || !prior.consumed) throw new NativeInputError('previous', 'Previous turn is no longer available');
      }
      const waiting = sessionWaiting(storedObservation);
      if (input.questionId !== undefined) {
        const latest = latestTurnRequestId(stored.events);
        if (latest !== input.previousRequestId) throw new NativeInputError('question', 'An unrelated input owns the execution session');
        if (!waiting) throw new NativeInputError('previous', 'Previous turn is no longer available');
      } else if (waiting) {
        throw new NativeInputError('question', 'Execution session is waiting for a question input');
      }
      if (snapshot.running || inboxSize(stored.events) > 0) throw new Error('Execution session is busy');
      let allowed = true;
      if (input.isAuthorized) {
        try {
          allowed = input.isAuthorized() === true;
        } catch (error) {
          void error; // A throwing authorization callback denies the write.
          allowed = false;
        }
      }
      if (!allowed) throw new Error('Task input is no longer authorized');
      const result = await invoke('prompt', { sessionId: id, requestId: input.requestId, mode: 'queue', asyncDispatch: false, content: [{ type: 'text', text: input.content }] }) as { accepted?: boolean; sessionId?: string };
      if (result.accepted !== true || result.sessionId && result.sessionId !== id) throw new Error('Native prompt identity or admission is unconfirmed');
    },
    async cancel(id) {
      const agent = ctx.agents.get(id) ?? await resolveAgent(id);
      agent.session.append('recovery/revoked', { reason: 'user' });
      agent.cancel({ kind: 'user' }, { keepInbox: false });
      if (!await ctx.sessions.flush(agent.session)) throw new Error('Cancellation receipt is not durable');
    },
    async resumePending(id) {
      await assertUnarchived(id);
      const agent = await resolveAgent(id);
      if (agent.status === 'idle' && agent.resumePending) agent.resumePending();
    },
    /** Flush the callback's actual inbox receipt rather than trusting a transport ACK. */
    async deliverCallback(row: DispatchRecord, text: string): Promise<void> {
      const id = row.ownerSessionId;
      const messageId = stableId('dispatch-callback', row.id);
      const matches = (message: { id?: string; source?: { rpcId?: string } }) => message.id === messageId || message.source?.rpcId === messageId;
      const hasReceipt = (events: readonly NativeEvent[]) => events.some(event => event.type === 'user/message' && matches(event.data)
        || event.type === 'agent/inbox/spliced' && event.data.inserted?.some(matches));
      const prior = await read(id);
      if (!prior) throw new CallbackDeferred('Originating session does not exist; result remains available in dispatch status');
      if (hasReceipt(prior.events)) {
        const session = ctx.sessions.get(id);
        if (session && !await ctx.sessions.flush(session)) throw new Error('Callback receipt could not be flushed');
        return;
      }
      await assertUnarchived(id);
      const botIdentity = ctx.get('botTeamIdentity') as { describe(id: string): { knownBot?: boolean; current?: boolean; disabled?: boolean; ready?: boolean } } | undefined;
      const identity = botIdentity?.describe(id);
      if (identity?.knownBot && (!identity.current || identity.disabled)) throw new CallbackDeferred('Original Bot conversation is no longer current');
      let agent = ctx.agents.get(id);
      if (!agent && prior.header.origin === 'subagent') {
        if (!prior.header.parentSession) throw new CallbackDeferred('Original Bot is not active; callback retained for its next activation');
        // Native child delivery restores only that original child through its
        // verified live tree root. Never activate a different ancestor as the receiver.
        await invoke('prompt', { childSessionId: id, requestId: messageId, delivery: 'queue',
          content: [{ type: 'text', text }] }, 'subagents');
        const accepted = await read(id);
        const restored = ctx.sessions.get(id);
        if (!accepted || !hasReceipt(accepted.events) || restored && !await ctx.sessions.flush(restored)) throw new Error('Subagent callback receipt is unconfirmed');
        return;
      }
      agent ??= await resolveAgent(id);
      if (ctx.agents.get(id) !== agent || ctx.workspaceRegistry.archivedSessionIds.includes(id)) throw new Error('Original session is no longer active');
      const current = await read(id);
      if (!current || ctx.agents.get(id) !== agent) throw new Error('Original session changed while preparing callback');
      if (!hasReceipt(current.events)) {
        agent.followup({ role: 'user', id: messageId, source: { kind: 'dispatch-result', form: 'notice', summary: `任务 ${row.id} 已结算`, taskId: row.id },
          content: [{ type: 'text', text }] });
      }
      if (!await ctx.sessions.flush(agent.session)) throw new Error('Callback persistence did not acknowledge the inbox');
      const saved = await read(id);
      if (!saved || !hasReceipt(saved.events)) throw new Error('Callback receipt is unknown');
    },
  } satisfies NativeExecutor & { deliverCallback(row: DispatchRecord, text: string): Promise<void> };
}
