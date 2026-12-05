/**
 * Wiring for the TaskNotes bridge: config resolution, the board extension that
 * publishes the three tools, and the subscriber that writes execution state back
 * into the notes.
 *
 * The bridge is opt-in (`enabled: false` by default): an empty or unreachable
 * vault path only logs a warning, so a row that has not configured TaskNotes
 * keeps running exactly as before.
 *
 * @module tasknotes/index
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { join } from 'node:path';
import { createBridge } from './bridge.mjs';
import { openLinks } from './links.mjs';
import { readVaultLayout, scanVault } from './scan.mjs';
import { createTaskNotesTools } from './tools.mjs';
const DEFAULT_CANDIDATE_DAYS = 7;
/**
 * Fill in every config default from one DSH home directory.
 * @param input - the row config (may be absent).
 * @param home - the resolved DSH home.
 */
export function resolveTaskNotesConfig(input, home) {
    const config = input ?? {};
    const linksPath = typeof config.linksPath === 'string' && config.linksPath.length > 0
        ? config.linksPath
        : join(home, 'tasknotes', 'links.json');
    return {
        enabled: config.enabled === true,
        vaultPath: typeof config.vaultPath === 'string' ? config.vaultPath : '',
        tasksFolder: typeof config.tasksFolder === 'string' ? config.tasksFolder : '',
        archiveFolder: typeof config.archiveFolder === 'string' ? config.archiveFolder : '',
        taskTag: typeof config.taskTag === 'string' ? config.taskTag : '',
        linksPath,
        writeBack: config.writeBack !== false,
        candidateDays: typeof config.candidateDays === 'number' && Number.isFinite(config.candidateDays) && config.candidateDays > 0
            ? config.candidateDays
            : DEFAULT_CANDIDATE_DAYS,
    };
}
function warn(ctx, message) {
    try {
        ctx.logger?.('dsh-task-center')?.warn(`tasknotes: ${message}`);
    }
    catch { /* logging never breaks the plugin */ }
}
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }];
/**
 * One bridge tool as a `defineTool` definition.
 *
 * The parameter spec is a plain JSON-schema fragment, so the runtime conversion
 * is erased at this boundary; behaviour is otherwise the tool's own.
 */
function toolDefinition(spec) {
    return defineTool({
        name: spec.name,
        description: spec.description,
        parameters: spec.parameters,
        output: { schema: { type: 'json' }, render },
        async execute(args) {
            try {
                const value = await spec.execute((args ?? {}));
                return JSON.parse(JSON.stringify(value));
            }
            catch (error) {
                return { ok: false, error: String(error.message ?? error) };
            }
        },
    });
}
/**
 * Start the bridge and register its tools on the board's extension surface.
 *
 * Registration mirrors how the supervisor publishes its tools: the board calls
 * `start(host)` and every tool is installed there, so the bridge never depends on
 * a private service of its own.
 * @param ctx - the plugin context (its `taskBoard` is the mounted board service).
 * @param config - the resolved TaskNotes config.
 * @returns a disposer that releases the tools and the subscription.
 */
export async function applyTaskNotes(ctx, config) {
    if (!config.enabled)
        return () => { };
    if (config.vaultPath.trim().length === 0) {
        warn(ctx, 'enabled without vaultPath; bridge stays off');
        return () => { };
    }
    const board = ctx.taskBoard;
    if (board === undefined || typeof board.snapshot !== 'function' || typeof board.apply !== 'function' || typeof board.subscribe !== 'function') {
        warn(ctx, 'the mounted board does not expose apply/subscribe; bridge stays off');
        return () => { };
    }
    const folders = { tasksFolder: config.tasksFolder, archiveFolder: config.archiveFolder, taskTag: config.taskTag };
    let taskTag = config.taskTag;
    try {
        const layout = await readVaultLayout(config.vaultPath, folders);
        taskTag = layout.taskTag;
        await scanVault({ vaultPath: config.vaultPath, tasksFolder: layout.tasksFolder, archiveFolder: layout.archiveFolder, taskTag: layout.taskTag, candidateDays: config.candidateDays });
    }
    catch (error) {
        warn(ctx, `vault unusable (${String(error.message ?? error)}); bridge stays off`);
        return () => { };
    }
    const scoped = { tasksFolder: config.tasksFolder, archiveFolder: config.archiveFolder, taskTag };
    const links = await openLinks(config.linksPath, message => warn(ctx, message));
    const bridge = createBridge({ board, links, vaultPath: config.vaultPath, folders: scoped, writeBack: config.writeBack, logger: message => warn(ctx, message) });
    const tools = createTaskNotesTools({ bridge, vaultPath: config.vaultPath, folders: scoped, candidateDays: config.candidateDays });
    const disposers = [];
    if (typeof board.registerExtension === 'function') {
        // Called on the service itself: a board extension registration is a method
        // of the live board object, not a free function.
        const disposeExtension = board.registerExtension({
            id: 'tasknotes',
            apiVersion: 1,
            start(host) {
                for (const spec of tools)
                    disposers.push(host.registerTool(toolDefinition(spec)));
            },
        });
        if (typeof disposeExtension === 'function')
            disposers.push(disposeExtension);
    }
    else {
        warn(ctx, 'the mounted board does not accept extensions; tools stay off');
    }
    bridge.start();
    void bridge.reconcile().catch(error => warn(ctx, `initial write-back failed: ${String(error.message ?? error)}`));
    return () => {
        for (const dispose of disposers.reverse()) {
            try {
                dispose();
            }
            catch { /* the host may already have released it */ }
        }
        bridge.dispose();
    };
}
