import { realpathSync } from 'node:fs';
import { StewardMedia, selectMedia } from './steward-media.mjs';
import { artifactEvidence } from './artifacts.mjs';
import { inspectTurn, inputRequestId } from './continuation.mjs';
import { stableId } from './execution.mjs';
import { consult } from './steward-advice.mjs';
import { plan, segments } from './steward-plan.mjs';
import { digest, isRoute, routeId, StewardStore } from './steward-store.mjs';
const labels = { registered: '已登记', working: '进行中', question: '等你决定', ready: '待你验收', accepted: '已验收', incomplete: '交付尚未核实', failed: '执行中止', web: '网页有新输入', unavailable: '暂时无法核实' };
const denied = '未找到可操作的任务，请核对账号与项目权限。';
const disabled = '异步派发未开启，本次未派发。';
const conflict = '补充尚未写入。网页有新输入，请核对后回复「仍然追加 #编号」或「放弃补充 #编号」。';
const receipt = (t) => `#${t.id.slice(0, 8)} ${t.title}`;
const status = (t) => t.failure && !t.inputs.length ? labels.unavailable : t.conflict ? conflict.replaceAll('编号', t.id.slice(0, 8)) : t.inputs.length ? t.inputs[0].unknown ? '补充接纳情况待核对' : '补充已排队' : labels[t.phase];
const display = (t) => [receipt(t), status(t), !t.failure && !t.inputs.length && t.summary, !t.failure && ['ready', 'accepted'].includes(t.phase) && !t.inputs.length && t.artifacts.join('、'), t.url ?? '原会话链接暂不可用'].filter(Boolean).join('\n');
const codeOf = (err) => typeof err === 'object' && err && 'code' in err && typeof err.code === 'string' ? err.code : 'unknown';
const validId = (id) => /^session-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
function latestUser(snapshot) {
    let last;
    for (const event of snapshot.events) {
        for (const input of event.type === 'user/message' ? [event.data] : event.type === 'agent/inbox/spliced' ? event.data.inserted ?? [] : []) {
            if (input.source?.kind === 'user')
                last = input.source.rpcId;
        }
    }
    return last;
}
/** Serialized journal mutations, with one independently cancellable outbound attempt per task. */
export class ImSteward {
    opts;
    db;
    settings;
    tail = Promise.resolve();
    dirty = new Set();
    inputEpoch = new Map();
    sending = new Map();
    active = new Map();
    incoming = new Map();
    operations = new Set();
    media;
    retry = new Map();
    sessions = new Map();
    clock;
    due = Infinity;
    closing = false;
    constructor(opts) {
        this.opts = opts;
        this.db = opts.db;
        this.settings = opts.db.settings;
        this.media = new StewardMedia(this.db);
        this.sweepMedia();
        for (const t of this.db.list('task'))
            if (t.sid)
                this.sessions.set(t.sid, t.id);
    }
    serial(work) {
        const result = this.tail.then(work);
        this.tail = result.then(() => { }, err => this.opts.log(`IM steward operation failed (${codeOf(err)})`));
        return result;
    }
    get stopped() { return this.closing || this.opts.signal.aborted; }
    async close() {
        this.closing = true;
        if (this.clock)
            clearTimeout(this.clock);
        for (const op of this.sending.values())
            op.abort.abort();
        for (const op of this.active.keys())
            op.abort();
        await Promise.allSettled(this.operations);
        await Promise.allSettled([...this.sending.values()].map(s => s.done));
        await this.tail;
        this.db.close();
    }
    valid(id, strict = false) {
        const b = !this.stopped && this.db.active(id);
        if (!b || !b.target || routeId(b.target) !== routeId(b))
            return;
        try {
            const im = this.opts.im();
            if (!im && strict)
                throw Object.assign(new Error('IM unavailable'), { code: 'capability-unavailable' });
            if (im?.canSteward(b.target, { strict }) === true)
                return b;
        }
        catch (error) {
            if (strict)
                throw error;
            this.opts.log(`IM steward authorization unavailable (${codeOf(error)})`);
        }
    }
    project(task) {
        const p = this.settings.projects.find(p => p.name === task.project && p.cwd === task.cwd);
        if (!p || task.worker !== this.settings.worker.id || JSON.stringify(p.artifacts) !== JSON.stringify(task.artifacts))
            return;
        try {
            if (realpathSync(task.cwd) === task.cwd)
                return p;
        }
        catch (error) {
            this.opts.log(`IM project unavailable (${codeOf(error)})`);
        }
    }
    access(task, from, write = false, strict = false) {
        const binding = this.valid(from, strict);
        if (!binding || !this.project(task))
            return false;
        if (task.from !== from && (!this.settings.crossRead || write && !this.settings.crossWrite))
            return false;
        if (task.from !== from && task.source === routeId(binding))
            return false;
        return !write || binding.dispatch && this.settings.dispatch && !!this.valid(task.from, strict)?.dispatch;
    }
    /** The owner sees only a verified session id, never the provisional execution id or route. */
    records() {
        if (this.stopped)
            return [];
        return this.db.list('task').filter(t => this.project(t)).map(t => {
            const visible = t.sid && t.url && !t.failure && this.opts.visible(t.sid);
            return { id: t.id, title: t.title, peer: '私聊管家', worker: t.worker, cwd: t.cwd, state: status(t), updatedAt: t.updated,
                noticeWarning: this.noticeWarning(t),
                ...(visible && { sessionId: t.sid, summary: t.inputs.length ? undefined : t.summary }) };
        });
    }
    canAdmit(row) {
        if (this.stopped || !this.opts.im())
            throw new Error('Private chat authorization is not available yet');
        const t = this.db.get('task', row.id);
        return !!t && row.principal === this.db.principal && row.messageId === t.key && row.work.cwd === t.cwd && row.work.worker === t.worker && this.access(t, t.from, true, true);
    }
    async manage(input) {
        if (this.stopped)
            return;
        const available = input.action === 'list' || input.action === 'issue' || input.action === 'confirm'
            ? await this.opts.im()?.stewardEndpoints() ?? [] : [];
        if (this.stopped)
            return;
        const endpoints = available.filter(e => this.db.allowed(e));
        if (input.action === 'issue' && !endpoints.some(e => e.account === input.account && e.botId === input.botId && e.channel === input.channel))
            return;
        if (input.action === 'confirm') {
            const pending = this.db.list('challenge').find(c => c.id === input.id);
            if (!pending?.target || !this.opts.im()?.canSteward(pending.target))
                return;
        }
        const result = this.db.manage(input, id => {
            for (const [op, owner] of this.active)
                if (id === owner)
                    op.abort();
            for (const attempt of this.sending.values())
                if (attempt.from === id)
                    attempt.abort.abort();
            this.sweepMedia();
            try {
                for (const t of this.db.list('task')) {
                    if (t.from === id || t.inputs.some(i => i.from === id))
                        this.changed(t.id);
                }
            }
            catch (error) {
                this.opts.log(`Could not refresh revoked tasks (${codeOf(error)})`);
            }
        });
        return result && { ...result, endpoints: endpoints.map(({ botId, channel, account }) => ({ botId, channel, account })) };
    }
    receive(message) {
        if (this.stopped)
            return Promise.resolve({ handled: true });
        const op = this.process(message).catch(error => {
            this.opts.log(`IM intake unavailable (${codeOf(error)})`);
            return { handled: true, reply: '暂时无法核实接收结果，请查看任务记录。' };
        }).finally(() => this.operations.delete(op));
        this.operations.add(op);
        return op;
    }
    async process(message) {
        const claim = /^\s*绑定管家(?:\s|$)/u.test(message.text);
        if (!isRoute(message) || !this.db.allowed(message) || !message.messageId?.trim() || typeof message.text !== 'string' || this.stopped)
            return { handled: claim };
        const im = this.opts.im();
        if (!im)
            return { handled: true, reply: '私聊身份暂时无法核验，请稍后再试。' };
        const target = await im.stewardRoute(message.channel, message.botId, message.account, message.senderId, message.chatId);
        if (this.stopped || !isRoute(target) || target.chatType !== 'direct' || routeId(target) !== routeId(message) || !im.canSteward(target))
            return { handled: true };
        if (claim) {
            const code = /^\s*绑定管家\s+([0-9a-f]{24})\s*$/u.exec(message.text)?.[1];
            return { handled: true, reply: code ? this.db.claim(target, code) : '请从网页获取一次性绑定码。' };
        }
        const binding = this.db.binding(message);
        if (!binding || binding.target.digest !== target.digest || !this.valid(binding.id)) {
            if (/任务|进度|追加|#[\da-f]{8}|绑定管家/i.test(message.text))
                return { handled: true, reply: '请在登录后的网页绑定当前私聊。' };
            return { handled: false };
        }
        if (Buffer.byteLength(message.text) > 32000 || message.messageId.length > 1024)
            return { handled: true, reply: '消息过长，请拆开发送。' };
        const key = digest(routeId(message), message.messageId);
        const prior = this.incoming.get(binding.id);
        const intake = (prior ?? Promise.resolve()).catch(() => undefined).then(() => this.intake(key, message, binding));
        this.incoming.set(binding.id, intake);
        let result;
        try {
            result = await intake;
        }
        finally {
            if (this.incoming.get(binding.id) === intake)
                this.incoming.delete(binding.id);
        }
        const isAuthorized = () => !!this.valid(binding.id) && (!result.isAuthorized || result.isAuthorized());
        if (!isAuthorized())
            return { handled: true };
        if (result.consult) {
            const abort = new AbortController();
            this.active.set(abort, binding.id);
            try {
                const signal = AbortSignal.any([abort.signal, this.opts.signal, AbortSignal.timeout(this.settings.ttlMs)]);
                const reply = await consult(this.opts.model(), this.settings, result.consult.projects, result.consult.prompt, signal, this.opts.defaults?.());
                return isAuthorized() ? { handled: true, reply, isAuthorized } : { handled: true };
            }
            catch (error) {
                return isAuthorized() ? { handled: true, reply: '顾问意见暂时无法核实。', isAuthorized } : { handled: true };
            }
            finally {
                this.active.delete(abort);
            }
        }
        return { ...result, isAuthorized };
    }
    remember(b, ids, ref) {
        if (this.stopped || !ref.ids.length || !this.valid(b.id))
            return;
        for (const id of ids)
            if (id && id.length <= 1024)
                this.db.put('reply', digest(routeId(b), id), ref);
    }
    /** Serialize messages from this binding, but keep other chats and delivery independent of its downloads. */
    async intake(key, message, b) {
        const initial = await this.serial(() => this.admit(key, message, b));
        if (!initial.download || !message.attachments || !this.valid(b.id))
            return initial;
        const abort = new AbortController();
        this.active.set(abort, b.id);
        let ids;
        try {
            const signal = AbortSignal.any([abort.signal, this.opts.signal, AbortSignal.timeout(this.settings.ttlMs)]);
            ids = await this.media.load(b.id, message.attachments, signal);
            this.sweepMedia();
        }
        catch (error) {
            return { handled: true, reply: '附件不可用或超出大小限制，请重新发送。' };
        }
        finally {
            this.active.delete(abort);
        }
        const selection = initial.download;
        return this.serial(() => this.admit(key, message, b, { ids, selection }));
    }
    async admit(key, message, b, loaded) {
        if (!this.valid(b.id))
            return { handled: true };
        const files = message.attachments ?? [];
        const signature = digest(message.text, message.replyTo?.messageId ?? '', JSON.stringify(files.map(({ kind, name, size, mime }) => [kind, name, size, mime])));
        const recorded = this.db.get('message', key);
        if (recorded)
            return recorded.signature === signature ? { handled: true } : { handled: true, reply: '这条消息编号已使用，内容有变化，请核对原消息。' };
        const texts = segments(message.text);
        if (!texts.length && !files.length)
            return { handled: false };
        if (texts.length > 10)
            return { handled: true, reply: '一条消息最多交办十项，请分开发送。' };
        const tasks = this.db.list('task').reverse().filter(t => this.access(t, b.id));
        const source = routeId(b);
        if (message.replyTo && !message.replyTo.messageId?.trim())
            return { handled: true, reply: '无法核实引用，请注明任务编号或单独发送新要求。' };
        const quoted = message.replyTo?.messageId && digest(source, message.replyTo.messageId);
        const inbox = this.media.pending(b.id);
        const quotedMedia = quoted && inbox.some(f => f.key === quoted);
        const prior = quoted && !quotedMedia ? this.db.get('reply', quoted) ?? this.db.get('message', quoted) : undefined;
        const replies = prior && prior.from === b.id ? prior.ids : undefined;
        if (quoted && !replies?.length && !quotedMedia)
            return { handled: true, reply: '无法核实引用，请注明任务编号或单独发送新要求。' };
        const selected = selectMedia(inbox, message.text, quoted, files);
        if (!selected)
            return { handled: true, reply: '附件数量与要求不符，请和要求一起重发。' };
        const pairing = selected.length > 0;
        if (selected.some(f => f.expires <= Date.now()))
            return { handled: true, reply: '附件已过期，请和要求一起重发。' };
        if (quoted && !texts.length)
            return { handled: true, reply: '请把附件和对应要求一起发送。' };
        const selection = this.db.get('choice', b.id);
        const actions = texts.map(t => plan(t, this.settings.projects, tasks, selection, replies));
        if (prior?.questions && actions.some(a => a?.kind === 'add' && prior.questions?.[a.id] && prior.questions[a.id] !== a.question)) {
            return { handled: true, reply: '原问题已变化，请查看原会话。' };
        }
        const writable = b.dispatch && this.settings.dispatch && message.asyncDispatch !== false;
        if (!actions.some(Boolean) && !files.length && !pairing)
            return { handled: false };
        if ((files.length || pairing) && !writable)
            return { handled: true, reply: disabled };
        if (actions.some(a => !a) || actions.length > 1 && actions.some(a => a?.kind === 'consult' || a?.kind === 'choose' || a?.kind === 'add' && a.choice))
            return { handled: true, reply: '请分开发送需要确认的要求，本次尚未派发。' };
        if (files.length || pairing) {
            const item = actions[0];
            if (texts.length && (actions.length !== 1 || !item || item.kind !== 'start' && item.kind !== 'add' ||
                item.kind === 'add' && !tasks.some(t => t.id === item.id && this.access(t, b.id, true)))) {
                return { handled: true, reply: '请把附件和对应的一项目标一起发送，并注明项目或任务编号。' };
            }
        }
        const selectionKey = digest(JSON.stringify(actions), ...selected.map(p => p.key));
        if (files.length && !loaded)
            return { handled: true, download: selectionKey };
        if (loaded && loaded.selection !== selectionKey)
            return { handled: true, reply: '任务已变化，请核对编号后重新发送附件。' };
        const media = selected.flatMap(p => p.ids).concat(loaded?.ids ?? []);
        if (!this.valid(b.id))
            return { handled: true };
        if (!texts.length) {
            this.db.commit(() => {
                this.db.put('message', key, { signature, ids: [], from: b.id, session: message.sessionId || source, parts: 0 });
                this.media.setPending(b.id, [{ key, ids: media, images: files.every(f => f.kind === 'image'), expires: Date.now() + this.settings.ttlMs }, ...inbox]);
            });
            return { handled: true, reply: '已收到附件。请在要求中注明「这张图」或「附件」，并写明项目。' };
        }
        let suffix = '';
        try {
            if (media.length)
                suffix = this.media.describe(b.id, media);
        }
        catch (error) {
            return { handled: true, reply: '附件已失效或超出限制，请和要求一起重发。' };
        }
        const ids = [], repliesFor = [], answers = [];
        let advice;
        const changes = new Map();
        // A web edit can arrive while this serial operation is reading a session or hashing files.
        const epochs = new Map();
        const track = (id) => { if (!epochs.has(id))
            epochs.set(id, this.inputEpoch.get(id) ?? 0); };
        const fresh = () => [...epochs].every(([id, epoch]) => epoch === (this.inputEpoch.get(id) ?? 0));
        let next;
        for (const [index, item] of actions.entries()) {
            if (!item)
                continue;
            const input = digest(key, String(index));
            if (item.kind === 'answer') {
                answers.push(item.text);
                continue;
            }
            if (item.kind === 'consult') {
                advice = item;
                continue;
            }
            if (item.kind === 'query') {
                for (const id of item.ids.slice(0, 8)) {
                    track(id);
                    const task = tasks.find(t => t.id === id);
                    if (!changes.has(id))
                        await this.refresh(task, false);
                    if (this.access(task, b.id)) {
                        answers.push(display(task));
                        const warning = task.from === b.id && this.noticeWarning(task);
                        if (warning)
                            answers.push(warning);
                        repliesFor.push(id);
                    }
                    this.changed(id);
                }
                if (!item.ids.length)
                    answers.push(denied);
                continue;
            }
            if (item.kind === 'choose') {
                next = { ids: item.ids.slice(0, 9), questions: Object.fromEntries(tasks.filter(t => item.ids.includes(t.id)).map(t => [t.id, t.question])), prompt: item.prompt, expires: Date.now() + this.settings.ttlMs };
                answers.push(`要补充哪一项？\n${next.ids.map((id, i) => `${i + 1}. ${receipt(tasks.find(t => t.id === id))}`).join('\n')}`);
                continue;
            }
            if (item.kind === 'start') {
                if (!writable) {
                    answers.push(disabled);
                    continue;
                }
                const first = { cwd: item.project.cwd, prompt: item.prompt + suffix, artifacts: item.project.artifacts, worker: this.settings.worker.id };
                try {
                    await this.opts.service.validate(first);
                }
                catch (error) {
                    answers.push('项目或模型不可用，本次未派发。');
                    continue;
                }
                const id = stableId('execution', this.db.principal, input);
                const task = { id, title: item.title, key: input, from: b.id, source, project: item.project.name, phase: 'registered',
                    first, files: media, cwd: first.cwd, worker: first.worker, artifacts: first.artifacts, inputs: [], updated: Date.now(), version: 1 };
                ids.push(id);
                changes.set(id, task);
                answers.push(`${receipt(task)} 已登记`);
                continue;
            }
            const task = tasks.find(t => t.id === item.id);
            if (!task || !this.access(task, b.id, true) || message.asyncDispatch === false) {
                answers.push(denied);
                continue;
            }
            track(task.id);
            const evidence = task.evidence;
            if (!changes.has(task.id))
                await this.refresh(task, false);
            if (!this.access(task, b.id, true)) {
                answers.push(denied);
                continue;
            }
            if (item.kind === 'accept') {
                if (task.failure || task.phase !== 'ready' || task.inputs.length || evidence !== task.evidence) {
                    answers.push('请先查看最新交付结果。');
                    continue;
                }
                task.phase = 'accepted';
                answers.push(`${receipt(task)} 已验收`);
            }
            else if (item.kind === 'resume' || item.kind === 'discard') {
                if (!task.conflict || task.failure && item.kind === 'resume' || task.inputs[0]?.unknown || task.inputs[0]?.from !== b.id || !task.request || task.inputs[0].question) {
                    answers.push(denied);
                    continue;
                }
                if (item.kind === 'discard')
                    task.inputs.shift();
                task.conflict = item.kind === 'discard' && task.inputs.length > 0;
                answers.push(item.kind === 'discard' ? '已放弃该条补充。' : '已重新排队。');
            }
            else if (item.kind === 'add') {
                if (item.choice)
                    next = null;
                if (task.question !== item.question || item.question && task.inputs.length || task.phase === 'failed') {
                    answers.push('原问题已变化，请查看原会话。');
                    continue;
                }
                task.files = (task.files ?? []).concat(media);
                task.inputs.push({ id: input, from: b.id, prompt: item.prompt + suffix, question: item.question, version: task.version });
                task.conflict ||= !!task.webInput && !item.question;
                task.summary = undefined;
                answers.push(`${receipt(task)} ${status(task)}${task.conflict && task.url ? `\n${task.url}` : ''}`);
            }
            changes.set(task.id, task);
            ids.push(task.id);
        }
        if (!this.valid(b.id) || [...changes.values()].some(task => !this.access(task, b.id, true)))
            return { handled: true };
        if (!fresh())
            return { handled: true, reply: '原会话有新输入，请重新核对。本次未派发或验收。' };
        const ref = { from: b.id, ids: [...new Set([...ids, ...repliesFor])], questions: {} };
        for (const id of ref.ids)
            ref.questions[id] = tasks.find(t => t.id === id)?.question;
        this.db.commit(() => {
            this.db.put('message', key, { signature, ...ref, session: message.sessionId || source, parts: texts.length });
            if (media.length && ids.length) {
                this.media.retain(media);
                if (pairing) {
                    this.media.setPending(b.id, inbox.filter(p => !selected.includes(p)));
                    for (const p of selected) {
                        const original = this.db.get('message', p.key);
                        if (original)
                            this.db.put('message', p.key, { ...original, ...ref });
                    }
                }
            }
            if (next)
                this.db.put('choice', b.id, next);
            else if (next === null || selection && selection.expires <= Date.now())
                this.db.remove('choice', b.id);
            for (const task of changes.values())
                this.db.put('task', task.id, task);
        });
        if (changes.size)
            this.opts.publish?.();
        for (const id of ids) {
            this.sending.get(id)?.abort.abort();
            this.changed(id);
        }
        if (advice)
            return { handled: true, consult: advice };
        const isAuthorized = () => fresh() && ref.ids.every(id => {
            const task = this.db.get('task', id);
            return !!task && this.access(task, b.id) && (!repliesFor.includes(id) || !task.sid || this.opts.visible(task.sid));
        });
        return { handled: true, reply: answers.join('\n').slice(0, 3500), isAuthorized, onSent: ids => this.remember(b, ids, ref) };
    }
    /** Scope recovery to work introduced through the steward. */
    recover() {
        if (this.stopped || !this.opts.im())
            return;
        void this.serial(async () => {
            try {
                await this.opts.im()?.stewardEndpoints();
            }
            catch (error) {
                this.opts.log(`Could not refresh private endpoints (${codeOf(error)})`);
            }
            if (!this.stopped)
                for (const task of this.db.list('task'))
                    this.changed(task.id);
        });
    }
    sessionChanged(session, input = false) {
        const id = this.sessions.get(session);
        if (!id)
            return;
        if (input) {
            this.inputEpoch.set(id, (this.inputEpoch.get(id) ?? 0) + 1);
            this.sending.get(id)?.abort.abort();
        }
        this.changed(id);
    }
    changed(id) {
        if (this.stopped || this.dirty.has(id))
            return;
        this.dirty.add(id);
        void this.serial(async () => {
            this.dirty.delete(id);
            if (this.stopped || !this.opts.im())
                return;
            const task = this.db.get('task', id);
            if (!task)
                return;
            try {
                await this.refresh(task);
                if (this.stopped)
                    return;
                this.save(task);
                this.deliver(task);
            }
            catch (error) {
                this.opts.log(`Could not verify private task (${codeOf(error)})`);
                this.later(id);
            }
        });
    }
    async refresh(task, advance = true) {
        const { native, service } = this.opts;
        task.url = undefined;
        if (!this.project(task)) {
            task.failure = 'DISPATCH_PROJECT_DENIED';
            return;
        }
        let row = service.get(this.db.principal, task.id);
        if (!row && task.first) {
            if (!advance)
                return;
            if (!this.access(task, task.from, true, true)) {
                task.failure = 'TASK_ACCESS_DENIED';
                return;
            }
            try {
                row = await service.submit(this.db.principal, task.key, '', task.first);
            }
            catch (error) {
                this.opts.log(`Private task receipt unavailable (${codeOf(error)})`);
                task.failure = 'DISPATCH_RECEIPT_UNKNOWN';
                return;
            }
        }
        if (!row || row.work.cwd !== task.cwd || row.messageId !== task.key || row.work.worker !== task.worker) {
            task.failure = 'TASK_ACCESS_DENIED';
            return;
        }
        delete task.first;
        if (row.cancelRequested || !row.admitted && ['failed', 'rejected', 'canceled'].includes(row.state)) {
            task.phase = 'failed';
            task.inputs = [];
            task.summary = undefined;
            task.question = undefined;
            task.failure = undefined;
            task.conflict = false;
            return;
        }
        const sid = row.executionSessionId;
        if (!row.admitted || !sid || !validId(sid)) {
            task.failure = row.observationError ? 'TASK_LINK_PENDING' : undefined;
            return;
        }
        const visible = () => !this.stopped && this.opts.visible(sid) && (!task.sid || task.sid === sid) && !!this.project(task);
        if (task.sid && task.sid !== sid) {
            task.failure = 'TASK_ACCESS_DENIED';
            task.summary = undefined;
            return;
        }
        if (!visible()) {
            task.failure = 'TASK_LINK_PENDING';
            task.summary = undefined;
            return;
        }
        this.sessions.set(sid, task.id);
        const epoch = this.inputEpoch.get(task.id);
        const current = () => epoch === this.inputEpoch.get(task.id);
        let snapshot;
        try {
            snapshot = await native.observe(sid);
        }
        catch (error) {
            task.failure = 'TASK_LINK_PENDING';
            return;
        }
        if (!snapshot || !visible() || !current()) {
            task.failure = 'TASK_LINK_PENDING';
            return;
        }
        if (snapshot.cwd !== task.cwd) {
            task.failure = 'TASK_ACCESS_DENIED';
            task.summary = undefined;
            return;
        }
        task.sid = sid;
        task.request ??= row.requestId;
        const pending = task.inputs[0];
        const next = pending && inputRequestId(task.id, pending.id);
        const recover = next && inspectTurn(snapshot, next).accepted;
        const view = inspectTurn(snapshot, task.request);
        if (!view.accepted) {
            task.failure = 'TASK_INPUT_UNKNOWN';
            return;
        }
        task.url = `${this.settings.site}/?session=${encodeURIComponent(sid)}`;
        task.failure = undefined;
        if (view.stale && !recover) {
            const request = latestUser(snapshot);
            task.phase = 'web';
            task.webInput = true;
            task.summary = undefined;
            task.question = undefined;
            if (request && request !== task.request) {
                task.request = request;
                task.version++;
                task.evidence = undefined;
                if (pending?.question)
                    task.inputs.shift();
                if (task.inputs.length)
                    task.conflict = true;
            }
            else {
                if (pending)
                    task.conflict = true;
                task.failure = 'TASK_INPUT_UNKNOWN';
                return;
            }
            if (advance)
                this.changed(task.id);
            return;
        }
        if (pending) {
            if (!advance)
                return;
            const authorized = () => current() && visible() && this.access(task, pending.from, true, true);
            if (!recover && !authorized()) {
                task.inputs.shift();
                task.conflict = false;
                task.failure = 'TASK_ACCESS_DENIED';
                this.changed(task.id);
                return;
            }
            if (!recover && pending.unknown) {
                task.failure = 'TASK_INPUT_UNKNOWN';
                return;
            }
            if (!recover && (task.conflict || snapshot.running || view.queued))
                return;
            if (pending.question && task.question !== pending.question && !recover) {
                task.inputs.shift();
                this.changed(task.id);
                return;
            }
            // The native call may succeed even if the host exits before its receipt is stored.
            pending.unknown = true;
            this.db.put('task', task.id, task);
            const outcome = await service.append(this.db.principal, task.id, { inputId: pending.id, prompt: pending.prompt,
                expectedRevision: row.revision, questionId: pending.question, previousRequestId: task.request, isAuthorized: authorized, retry: false });
            pending.unknown = outcome.status === 'unknown';
            if (outcome.status === 'admitted') {
                this.db.put('input', pending.id, { task: task.id, request: outcome.requestId, version: task.version + 1,
                    question: pending.question, turn: outcome.turn, from: pending.from, previousVersion: pending.version });
                task.inputs.shift();
                task.version++;
                task.request = outcome.requestId;
                task.phase = 'working';
                task.question = undefined;
                task.evidence = undefined;
                task.summary = undefined;
                task.webInput = false;
                task.conflict = false;
                this.changed(task.id);
            }
            else if (outcome.status === 'unknown') {
                pending.unknown = true;
                task.failure = 'TASK_INPUT_UNKNOWN';
            }
            else if (outcome.status === 'conflict') {
                if (outcome.reason === 'revision' || !current()) {
                    this.changed(task.id);
                    return;
                }
                if (outcome.reason === 'unauthorized' || pending.question)
                    task.inputs.shift();
                else
                    task.conflict = true;
                task.failure = 'TASK_INPUT_CONFLICT';
            }
            return;
        }
        task.question = undefined;
        if (task.webInput && view.state !== 'input_required') {
            task.phase = 'web';
            task.summary = undefined;
            return;
        }
        if (snapshot.running || view.queued || !view.state || ['working', 'submitted'].includes(view.state)) {
            task.phase = 'working';
            task.summary = undefined;
            return;
        }
        const summary = view.summary?.trim().slice(0, 600);
        task.summary = summary;
        if (view.state === 'input_required') {
            task.question = digest(task.id, task.request, String(task.version));
            if (task.webInput)
                task.summary = '网页有新的待答问题，请先查看原会话。';
            task.phase = 'question';
        }
        else if (view.state === 'completed') {
            const artifacts = await artifactEvidence(task.cwd, task.artifacts);
            if (!current() || !visible()) {
                task.failure = 'TASK_LINK_PENDING';
                task.summary = undefined;
                task.url = undefined;
                return;
            }
            const fingerprint = digest(...artifacts.map(a => `${a.path}:${a.sha256}`), summary ?? '');
            if (!summary || artifacts.some(a => a.error || !a.bytes || !a.sha256)) {
                task.phase = 'incomplete';
                task.summary = '请在原会话核实交付内容及约定文件。';
                return;
            }
            if (task.evidence && task.evidence !== fingerprint)
                task.version++;
            if (task.phase !== 'accepted' || task.evidence !== fingerprint)
                task.phase = 'ready';
            task.evidence = fingerprint;
        }
        else
            task.phase = 'failed';
    }
    notice(task) {
        if (!task.url || !this.settings.notify || !this.db.active(task.from) || task.inputs.length || task.failure || task.conflict || task.phase === 'web')
            return;
        const kind = task.phase === 'ready' || task.phase === 'question' ? task.phase : task.linked || task.phase === 'accepted' ? undefined : 'link';
        if (!kind)
            return;
        const id = digest(task.id, kind, String(task.version), task.question ?? '', task.from);
        return this.db.get('notice', id) ?? { id, task: task.id, from: task.from, version: task.version, kind, attempts: 0, state: 'pending', next: Date.now() };
    }
    noticeWarning(task) {
        const notice = this.notice(task);
        if (notice?.state === 'unknown' && !this.sending.has(task.id))
            return '私聊通知送达情况不明，未自动重发。';
        if (notice?.state === 'stopped')
            return '私聊通知未发出，请核对账号与权限。';
    }
    save(task) {
        const n = this.notice(task);
        task.updated = Date.now();
        this.db.commit(() => {
            this.db.put('task', task.id, task);
            if (n)
                this.db.put('notice', n.id, n);
        });
        this.opts.publish?.();
        const waiting = task.failure ? ['TASK_LINK_PENDING', 'DISPATCH_RECEIPT_UNKNOWN'].includes(task.failure)
            : task.phase === 'registered' || task.inputs.length && !task.conflict && !task.inputs[0].unknown;
        if (waiting)
            this.later(task.id);
        else
            this.retry.delete(task.id);
        if (n?.state === 'pending' && n.next > Date.now())
            this.wakeAt(n.next);
    }
    later(id) {
        const at = Date.now() + this.settings.retryMs;
        this.retry.set(id, at);
        this.wakeAt(at);
    }
    sweepMedia() {
        try {
            this.wakeAt(this.media.sweep());
        }
        catch (error) {
            this.opts.log(`Private attachment cleanup failed (${codeOf(error)})`);
            this.wakeAt(Date.now() + this.settings.retryMs);
        }
    }
    wakeAt(at) {
        if (this.stopped || this.due <= at)
            return;
        if (this.clock)
            clearTimeout(this.clock);
        this.due = at;
        this.clock = setTimeout(() => {
            this.clock = undefined;
            this.due = Infinity;
            if (this.stopped)
                return;
            this.sweepMedia();
            for (const [id, when] of this.retry) {
                if (when > Date.now())
                    this.wakeAt(when);
                else {
                    this.retry.delete(id);
                    this.changed(id);
                }
            }
            for (const item of this.db.list('notice')) {
                if (item.state !== 'pending' || !item.attempts)
                    continue;
                const task = this.db.get('task', item.task);
                if (!task || this.notice(task)?.id !== item.id)
                    continue;
                if (item.next <= Date.now())
                    this.changed(item.task);
                else
                    this.wakeAt(item.next);
            }
        }, Math.max(0, at - Date.now()));
        this.clock.unref();
    }
    deliver(t) {
        const n = this.notice(t);
        if (!n || n.state !== 'pending' || n.next > Date.now() || this.sending.has(t.id) || this.dirty.has(t.id))
            return;
        const im = this.opts.im();
        if (!t.sid || !this.opts.visible(t.sid) || !this.project(t))
            return;
        const abort = new AbortController();
        const signal = AbortSignal.any([abort.signal, this.opts.signal]);
        const body = n.kind === 'link' ? `${receipt(t)}\n${t.url}` : display(t);
        n.state = 'unknown';
        n.code = 'IM_SEND_UNKNOWN';
        n.attempts++;
        this.db.put('notice', n.id, n);
        const done = (async () => {
            try {
                if (!im)
                    throw Object.assign(new Error('IM is not available'), { code: 'capability-unavailable' });
                const b = this.valid(n.from, true);
                if (!b)
                    throw Object.assign(new Error('Binding is not available'), { code: 'access-denied' });
                const result = await im.sendSteward(b.target, body, { signal });
                if (result.status === 'sent') {
                    n.state = 'sent';
                    n.code = undefined;
                    if (result.messageIds)
                        this.remember(b, result.messageIds, { from: b.id, ids: [t.id], questions: { [t.id]: t.question } });
                }
            }
            catch (error) {
                const code = codeOf(error);
                if (code === 'aborted') {
                    // The IM service only reports aborted before the first platform call.
                    n.code = 'IM_SEND_ABORTED';
                    if (this.stopped)
                        n.attempts--;
                    n.state = this.db.active(n.from) && n.attempts < this.settings.attempts ? 'pending' : 'stopped';
                    n.next = this.stopped ? Date.now() : Date.now() + this.settings.retryMs;
                }
                else if (['unknown-bot', 'access-denied', 'account-changed', 'route-changed', 'bad-request', 'not-private'].includes(code)) {
                    n.state = 'stopped';
                    n.code = 'IM_ROUTE_CHANGED';
                }
                else if (code === 'bot-not-connected' || code === 'capability-unavailable') {
                    n.code = 'IM_SEND_NOT_STARTED';
                    n.state = n.attempts < this.settings.attempts && this.db.active(n.from) ? 'pending' : 'stopped';
                    n.next = Date.now() + this.settings.retryMs * n.attempts;
                }
            }
            await this.serial(async () => {
                this.sending.delete(t.id);
                const current = this.db.get('task', t.id);
                this.db.commit(() => {
                    this.db.put('notice', n.id, n);
                    if (current && n.state === 'sent') {
                        current.linked = true;
                        this.db.put('task', t.id, current);
                    }
                });
                if (!this.stopped)
                    this.opts.publish?.();
                if (n.state === 'pending')
                    this.wakeAt(n.next);
                if (current && this.notice(current)?.id !== n.id && !this.stopped)
                    this.changed(t.id);
            });
        })().catch(error => this.opts.log(`IM delivery receipt unavailable (${codeOf(error)})`));
        this.sending.set(t.id, { from: n.from, abort, done });
    }
}
