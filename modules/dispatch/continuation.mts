import { createHash } from 'node:crypto';
import type { NativeEvent, NativeMessage, NativeObservation } from './execution.mjs';

/** A follow-up stored in the stable request envelope. */
export interface TaskInputEnvelope {
  inputId: string;
  questionId?: string;
  artifacts?: string[];
  prompt: string;
}

/** The observed native state of one appended input. */
export interface TurnView {
  accepted: boolean;
  stale: boolean;
  queued: boolean;
  canceled: boolean;
  consumed: boolean;
  turn?: number;
  state?: 'working' | 'input_required' | 'completed' | 'failed' | 'canceled';
  ending?: string;
  goalPhase?: string;
  summary?: string;
}

/** One input recovered from the durable native log. */
export interface KnownTaskInput extends TaskInputEnvelope {
  rpcId: string;
  accepted: boolean;
  consumed: boolean;
  queued: boolean;
  canceled: boolean;
  stale: boolean;
  turn?: number;
  state?: TurnView['state'];
  ending?: string;
  summary?: string;
}

const CONTROL = /[\u0000-\u001f\u007f]/u;

/** Stable rpc identity for one authorized follow-up. */
export function inputRequestId(taskId: string, inputId: string): string {
  const hash = createHash('sha256').update(JSON.stringify(['execution-input', taskId, inputId])).digest('hex');
  return `steward-input-${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/** Authorized follow-ups share the user source kind with web input; this prefix separates them. */
export function isStewardInputRpc(rpcId: string | undefined): boolean {
  return typeof rpcId === 'string' && rpcId.startsWith('steward-input-');
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 && !CONTROL.test(value);
}

function validArtifacts(value: unknown): value is string[] | undefined {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > 16) return false;
  return value.every(path => typeof path === 'string' && path.length > 0 && path.length <= 4096 && !CONTROL.test(path));
}

/** Serialize the stable input envelope followed by its prompt. */
export function encodeTaskInput(input: TaskInputEnvelope): string {
  return `[task-input] ${JSON.stringify({ inputId: input.inputId, ...(input.questionId === undefined ? {} : { questionId: input.questionId }), ...(input.artifacts === undefined ? {} : { artifacts: input.artifacts }) })}\n${input.prompt}`;
}

/** Parse the first line of a prompt; malformed envelopes are ignored. */
export function parseTaskInput(text: string): TaskInputEnvelope | null {
  if (typeof text !== 'string' || !text.startsWith('[task-input] ')) return null;
  const end = text.indexOf('\n');
  if (end < 0) return null;
  let raw: unknown;
  try { raw = JSON.parse(text.slice('[task-input] '.length, end)); }
  catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (Object.keys(record).some(key => !['inputId', 'questionId', 'artifacts'].includes(key))) return null;
  if (!validId(record.inputId)) return null;
  if (record.questionId !== undefined && !validId(record.questionId)) return null;
  if (!validArtifacts(record.artifacts)) return null;
  const prompt = text.slice(end + 1);
  if (!prompt.trim()) return null;
  return { inputId: record.inputId, ...(record.questionId === undefined ? {} : { questionId: record.questionId as string }), ...(record.artifacts === undefined ? {} : { artifacts: record.artifacts as string[] }), prompt };
}

function messageText(message: { content?: Array<{ type: string; text?: string }> } | undefined): string {
  return (message?.content ?? []).filter(part => part.type === 'text').map(part => part.text ?? '').join('\n').trim();
}

/** Even an invalid envelope can occupy an RPC id. Never send that id twice. */
export function requestContent(events: readonly NativeEvent[], requestId: string, content: string): 'absent' | 'same' | 'conflict' {
  let found = false;
  for (const event of events) {
    const messages = event.type === 'user/message' ? [event.data] : event.type === 'agent/inbox/spliced' ? event.data.inserted ?? [] : [];
    for (const message of messages) {
      if (message.source?.rpcId !== requestId) continue;
      if (message.source.kind !== 'user' || messageText(message) !== content.trim()) return 'conflict';
      found = true;
    }
  }
  return found ? 'same' : 'absent';
}

/** A follow-up is authorized only when its envelope derives its own rpc identity. */
export function isAuthorizedTaskInput(message: NativeMessage | undefined, taskId: string): boolean {
  if (!message || !isStewardInputRpc(message.source?.rpcId)) return false;
  const envelope = parseTaskInput(messageText(message));
  return !!envelope && inputRequestId(taskId, envelope.inputId) === message.source?.rpcId;
}

function isIndependentWeb(message: NativeMessage, requestId?: string): boolean {
  return message.source?.kind === 'user' && (requestId === undefined || message.source.rpcId !== requestId);
}

/** Observe one stable request identity, including its turn and whether newer web input supersedes it. */
export function inspectTurn(snapshot: NativeObservation, requestId: string): TurnView {
  const queues = new Map<string, NativeMessage[]>();
  const matches = (message: { source?: { rpcId?: string } }) => message.source?.rpcId === requestId;
  let accepted = false;
  let consumed = false;
  let canceled = false;
  let stale = false;
  let turn: number | undefined;
  let ownedTurn: number | undefined;
  let goalPhase: string | undefined;
  let ending: string | undefined;
  let humanSeq: number | undefined;
  let summary: string | undefined;
  for (const event of snapshot.events) {
    const data = event.data;
    if (event.type === 'agent/inbox/spliced') {
      const target = data.target ?? '';
      const queue = queues.get(target) ?? [];
      const inserted = data.inserted ?? [];
      const removed = queue.splice(data.start ?? 0, data.removedCount ?? 0, ...inserted);
      if (data.outcome === 'canceled' && removed.some(matches)) { canceled = true; accepted = true; }
      queues.set(target, queue);
      if (inserted.some(matches)) accepted = true;
      if (accepted && !matches(data) && inserted.some(message => isIndependentWeb(message, requestId))) stale = true;
    }
    if (event.type === 'turn/start') turn = data.turn;
    if (event.type === 'user/message') {
      if (matches(data)) {
        accepted = true;
        consumed = true;
        ownedTurn = turn;
        humanSeq = event.seq;
        ending = undefined;
        goalPhase = undefined;
      } else if (isIndependentWeb(data, requestId)) {
        if (accepted) stale = true;
      } else if (consumed && ((goalPhase === 'active' && data.source?.kind === 'goal') || (data.source?.kind === 'boot-recovery' && data.source.humanSeq === humanSeq) || (data.source?.kind === 'retry' && !stale))) {
        ownedTurn = turn;
        ending = undefined;
      }
    }
    if (event.type === 'goal/change' && consumed) goalPhase = data.goal?.phase;
    if (event.type === 'assistant/message' && ownedTurn !== undefined && data.turn === ownedTurn) {
      const text = messageText(data.message);
      if (text) summary = text.slice(0, 16000);
    }
    if (event.type === 'turn/end') {
      if (ownedTurn !== undefined && data.turn === ownedTurn) {
        ending = data.reason?.kind === 'aborted' && data.reason.reason?.kind === 'disposed' ? 'interrupted' : data.reason?.kind ?? 'unknown';
      }
      if (data.turn === turn) turn = undefined;
    }
  }
  const queued = [...queues.values()].some(queue => queue.some(matches));
  if (queued) stale = stale || [...queues.values()].some(queue => queue.some(message => isIndependentWeb(message, requestId)));
  let state: TurnView['state'] | undefined;
  if (queued) state = 'working';
  else if (canceled && !consumed) state = 'canceled';
  else if (accepted && consumed) {
    if (ending === 'completed') {
      if (goalPhase === 'active') state = 'working';
      else if (goalPhase === 'paused' || goalPhase === 'blocked') state = 'input_required';
      else state = 'completed';
    } else if (ending === 'blocked' || ending === 'max-tokens') state = 'input_required';
    else if (ending === 'aborted' || ending === 'canceled') state = 'canceled';
    else if (ending === 'failed' || ending === 'interrupted' || ending === 'error') state = 'failed';
    else if (ending === undefined && snapshot.running) state = 'working';
  } else if (accepted && snapshot.running) state = 'working';
  return {
    accepted: accepted || consumed || queued || canceled,
    stale,
    queued,
    canceled,
    consumed,
    ...(ownedTurn === undefined ? {} : { turn: ownedTurn }),
    ...(state === undefined ? {} : { state }),
    ...(ending === undefined ? {} : { ending }),
    ...(goalPhase === undefined ? {} : { goalPhase }),
    ...(summary === undefined ? {} : { summary }),
  };
}

function queuedMessages(events: readonly NativeEvent[]): import('./execution.mjs').NativeMessage[] {
  const queues = new Map<string, NativeMessage[]>();
  for (const event of events) {
    if (event.type !== 'agent/inbox/spliced') continue;
    const target = event.data.target ?? '';
    const queue = queues.get(target) ?? [];
    queue.splice(event.data.start ?? 0, event.data.removedCount ?? 0, ...(event.data.inserted ?? []));
    queues.set(target, queue);
  }
  return [...queues.values()].flat();
}

/** Any authoritative web input still waiting in an inbox must be preserved before a steward write. */
export function hasQueuedWebInput(events: readonly NativeEvent[], taskId: string): boolean {
  return queuedMessages(events).some(message => isIndependentWeb(message) && !isAuthorizedTaskInput(message, taskId));
}

/** Whether current events gained a user message after the observed event sequence. */
export function hasNewUserInput(observed: readonly NativeEvent[], current: readonly NativeEvent[], requestId: string): boolean {
  let seen = -1;
  for (const event of observed) seen = Math.max(seen, event.seq);
  return current.some(event => event.seq > seen && event.type === 'user/message' &&
    event.data.source?.kind === 'user' && event.data.source.rpcId !== requestId);
}

/** True when an inbox still holds any message, including internal continuations. */
export function inboxSize(events: readonly NativeEvent[]): number {
  return queuedMessages(events).length;
}

/** The request identity of the most recent human turn consumed by the session. */
export function latestTurnRequestId(events: readonly NativeEvent[]): string | undefined {
  let latest: string | undefined;
  for (const event of events) {
    if (event.type !== 'user/message') continue;
    const source = event.data.source;
    if (source?.kind === 'user') latest = source.rpcId;
  }
  return latest;
}

/** The session is idle at an input-required question and accepts one valid answer. */
export function sessionWaiting(snapshot: NativeObservation): boolean {
  if (snapshot.running || inboxSize(snapshot.events) > 0) return false;
  const latest = latestTurnRequestId(snapshot.events);
  if (!latest) return false;
  return inspectTurn(snapshot, latest).state === 'input_required';
}

/** Recover only the matching receipt and question answers on the append path. */
export function knownTaskInputs(events: readonly NativeEvent[], filter?: {taskId: string; requestId: string; questionId?: string}): KnownTaskInput[] {
  const messages = new Map<string, NativeMessage>();
  const collect = (message: NativeMessage) => {
    const id = message.source?.rpcId;
    if (!id || !isStewardInputRpc(id) || messages.has(id)) return;
    if (filter && filter.questionId === undefined && id !== filter.requestId) return;
    messages.set(id, message);
  };
  for (const event of events) {
    if (event.type === 'user/message') collect(event.data);
    if (event.type === 'agent/inbox/spliced') for (const message of event.data.inserted ?? []) collect(message);
  }
  const result: KnownTaskInput[] = [];
  for (const [rpcId, message] of messages) {
    const parsed = parseTaskInput(messageText(message));
    if (!parsed || filter && (inputRequestId(filter.taskId, parsed.inputId) !== rpcId ||
      rpcId !== filter.requestId && parsed.questionId !== filter.questionId)) continue;
    const view = inspectTurn({ cwd: '', events, running: false }, rpcId);
    result.push({ ...parsed, rpcId, accepted: view.accepted, consumed: view.consumed, queued: view.queued, canceled: view.canceled, stale: view.stale,
      ...(view.turn === undefined ? {} : { turn: view.turn }), ...(view.state === undefined ? {} : { state: view.state }),
      ...(view.ending === undefined ? {} : { ending: view.ending }), ...(view.summary === undefined ? {} : { summary: view.summary }) });
  }
  return result;
}
