import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { within, MAX_ARTIFACTS } from './artifacts.mjs';
const channels = ['weixin', 'wecom', 'wecomApp', 'feishu'];
function text(value) {
    return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 512 && !/[\x00-\x1f]/.test(value);
}
function object(value) { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function strings(value) {
    if (!Array.isArray(value) || !value.every(text))
        throw new Error('Expected a list of non-empty steward settings');
    return [...new Set(value)];
}
function endpoint(value) {
    return object(value) && channels.some(c => c === value.channel) && text(value.botId) && text(value.account) && /^[a-f0-9]{64}$/.test(value.account);
}
export function isRoute(value) {
    return object(value) && text(value.senderId) && text(value.chatId) && endpoint(value);
}
export function sameBot(a, b) { return a.channel === b.channel && a.botId === b.botId && a.account === b.account; }
export function digest(...parts) { return createHash('sha256').update(JSON.stringify(parts)).digest('hex'); }
export function routeId(a) { return digest(a.channel, a.botId, a.account, a.senderId, a.chatId); }
function briefs(value) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value) || value.length > 8)
        throw new Error('Invalid advisor list');
    return value.map(item => {
        if (!object(item) || !text(item.name) || ('folder' in item) === ('brief' in item))
            throw new Error('Choose one advisor folder or brief');
        const source = 'folder' in item ? item.folder : item.brief;
        if (!text(source) || !isAbsolute(source) || resolve(source) !== source)
            throw new Error('Use an absolute advisor path');
        return 'folder' in item ? { name: item.name, folder: source } : { name: item.name, brief: source };
    });
}
/** Only configured local projects and a single worker are selectable from IM. */
export function stewardSettings(value, roots, workers, defaultWorker) {
    if (value === undefined || object(value) && value.enabled === false)
        return;
    if (!object(value) || value.enabled !== true || !text(value.site))
        throw new Error('Invalid steward settings');
    const site = new URL(value.site);
    if (site.protocol !== 'https:' || ![site.origin, `${site.origin}/`].includes(value.site))
        throw new Error('Use a bare HTTPS origin for steward.site');
    const worker = workers.find(item => item.id === (value.worker ?? defaultWorker));
    if (!worker)
        throw new Error('Choose a local steward worker');
    const endpoints = value.endpoints ?? [];
    if (!Array.isArray(endpoints) || !endpoints.every(endpoint))
        throw new Error('Configure steward.endpoints');
    const names = new Set();
    if (!Array.isArray(value.projects) || !value.projects.length)
        throw new Error('Configure steward.projects');
    const projects = value.projects.map(p => {
        if (!object(p) || !text(p.name) || !text(p.cwd) || !isAbsolute(p.cwd) || names.has(p.name))
            throw new Error('Invalid steward project');
        names.add(p.name);
        const cwd = realpathSync(p.cwd);
        if (!roots.some(root => within(realpathSync(root), cwd)) || !statSync(cwd).isDirectory())
            throw new Error('Steward project outside dispatch roots');
        const artifacts = strings(p.artifacts ?? []);
        if (artifacts.length > MAX_ARTIFACTS || artifacts.some(path => isAbsolute(path) || !within(cwd, resolve(cwd, path))))
            throw new Error('Expected project-relative artifacts');
        return { name: p.name, cwd, artifacts, keywords: strings(p.keywords ?? []), advisors: briefs(p.advisors) };
    });
    const sources = new Map();
    for (const advisor of projects.flatMap(p => p.advisors)) {
        const source = 'folder' in advisor ? `folder:${advisor.folder}` : `brief:${advisor.brief}`;
        if (sources.has(advisor.name) && sources.get(advisor.name) !== source)
            throw new Error('Conflicting sources for one advisor');
        sources.set(advisor.name, source);
    }
    function flag(v) {
        if (v !== undefined && typeof v !== 'boolean')
            throw new Error('Expected a boolean steward switch');
        return v === true;
    }
    function number(v, fallback, max) {
        if (v === undefined)
            return fallback;
        if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0 || v > max)
            throw new Error('Invalid steward limit');
        return v;
    }
    return { site: site.origin, worker, endpoints, projects, dispatch: flag(value.dispatch), crossRead: flag(value.crossRead),
        crossWrite: flag(value.crossWrite), notify: flag(value.notify), ttlMs: number(value.ttlMs, 300000, 900000),
        mediaBytes: number(value.mediaBytes, 8388608, 33554432), retryMs: number(value.retryMs, 15000, 3600000), attempts: number(value.attempts, 3, 10) };
}
/** Private journal. Transactions never span asynchronous calls or a delivery attempt. */
export class StewardStore {
    settings;
    db;
    principal;
    folder;
    constructor(dir, settings) {
        this.settings = settings;
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const folder = this.folder = join(realpathSync(dir), 'steward');
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        if (realpathSync(folder) !== folder)
            throw new Error('Invalid steward storage directory');
        const sqlite = createRequire(import.meta.url)('node:sqlite');
        this.db = new sqlite.DatabaseSync(join(folder, 'inbox.sqlite'));
        this.db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS entries (category TEXT, key TEXT, value TEXT NOT NULL CHECK(json_valid(value)), PRIMARY KEY(category, key))');
        const owner = this.get('owner', 'instance') ?? randomUUID();
        if (!text(owner))
            throw new Error('Invalid steward instance');
        this.put('owner', 'instance', owner);
        this.principal = `steward:${owner}`;
    }
    get(category, key) {
        const row = this.db.prepare('SELECT value FROM entries WHERE category=? AND key=?').get(category, key);
        return row && JSON.parse(String(row.value));
    }
    list(category) {
        return this.db.prepare('SELECT value FROM entries WHERE category=? ORDER BY rowid').all(category).map(row => JSON.parse(String(row.value)));
    }
    put(category, key, value) {
        this.db.prepare('INSERT INTO entries VALUES(?,?,?) ON CONFLICT(category,key) DO UPDATE SET value=excluded.value').run(category, key, JSON.stringify(value));
    }
    remove(category, key) { this.db.prepare('DELETE FROM entries WHERE category=? AND key=?').run(category, key); }
    commit(write) {
        this.db.exec('BEGIN IMMEDIATE');
        try {
            write();
            this.db.exec('COMMIT');
        }
        catch (error) {
            this.db.exec('ROLLBACK');
            throw error;
        }
    }
    close() { this.db.close(); }
    allowed(route) { return !this.settings.endpoints.length || this.settings.endpoints.some(item => sameBot(item, route)); }
    active(id) {
        const entry = this.get('binding', id);
        if (entry && isRoute(entry) && entry.id === id && this.allowed(entry))
            return entry;
    }
    binding(route) {
        return this.list('binding').find(x => isRoute(x) && routeId(x) === routeId(route) && this.allowed(x));
    }
    pending() {
        return this.list('challenge').filter(c => {
            if (c.expires > Date.now() && this.allowed(c))
                return true;
            this.remove('challenge', c.id);
            return false;
        });
    }
    /** A private chat can claim once. Only the signed-in owner can activate that claim. */
    claim(route, code) {
        const c = this.pending().find(x => sameBot(x, route) && x.digest === digest(code) && !x.claimed);
        if (!c)
            return '验证码无效或已过期，请在网页重新申请。';
        c.claimed = { channel: route.channel, account: route.account, botId: route.botId, senderId: route.senderId, chatId: route.chatId };
        c.target = route;
        delete c.digest;
        c.match = randomBytes(4).toString('hex');
        this.put('challenge', c.id, c);
        return `请在已登录的网页核对 ${c.match} 后确认绑定。`;
    }
    removeBinding(id) {
        this.remove('binding', id);
        this.remove('pair', id);
        this.remove('choice', id);
    }
    /** The route handler checks web authentication and origin before calling this method. */
    manage(input, revoke) {
        const { action, id } = input;
        const pending = this.pending();
        let code;
        if (action === 'issue' && endpoint(input) && typeof input.dispatch === 'boolean' && this.allowed(input)) {
            if (input.dispatch && !this.settings.dispatch)
                return;
            const { channel, botId, account, dispatch } = input;
            code = randomBytes(12).toString('hex');
            const c = { id: randomUUID(), channel, account, botId, dispatch, digest: digest(code), expires: Date.now() + this.settings.ttlMs };
            this.commit(() => {
                for (const old of pending)
                    if (sameBot(old, input))
                        this.remove('challenge', old.id);
                this.put('challenge', c.id, c);
            });
        }
        else if (action === 'confirm') {
            const c = pending.find(x => x.id === id && x.match === input.match);
            if (!c?.claimed || !c.match || c.dispatch && !this.settings.dispatch || !c.target || !isRoute(c.target) || routeId(c.claimed) !== routeId(c.target) || !isRoute(c.claimed) || !sameBot(c, c.claimed))
                return;
            const b = { ...c.claimed, target: c.target, id: randomUUID(), dispatch: c.dispatch === true, created: Date.now() };
            const previous = this.binding(b);
            this.commit(() => {
                if (previous)
                    this.removeBinding(previous.id);
                this.put('binding', b.id, b);
                this.remove('challenge', c.id);
            });
            if (previous)
                revoke(previous.id);
        }
        else if (action === 'revoke' && text(id)) {
            this.commit(() => {
                this.removeBinding(id);
                this.remove('challenge', id);
            });
            revoke(id);
        }
        else if (action !== 'list')
            return;
        return { endpoints: this.settings.endpoints.map(({ channel, account, botId }) => ({ channel, account, botId })), code,
            bindings: this.list('binding').map(({ target, ...rest }) => rest), pending: this.pending().map(({ digest, target, ...rest }) => rest) };
    }
}
