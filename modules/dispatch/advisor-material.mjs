import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
const FILE_LIMIT = 64 * 1024;
const SCAN_LIMIT = 512 * 1024;
const OUTPUT_LIMIT = 32 * 1024;
const ENTRY_LIMIT = 500;
const DEPTH_LIMIT = 5;
function terms(text) {
    const words = text.toLowerCase().match(/[a-z0-9]{2,}|[\u3400-\u9fff]+/g) ?? [];
    return [...new Set(words.flatMap(word => /^[\u3400-\u9fff]+$/.test(word) && word.length > 2
            ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2)) : [word]))];
}
/** Read a bounded, current selection from one advisor's directory.
 * @param folder Absolute canonical directory without symbolic links.
 * @param question Question used to select relevant documents.
 * @param signal Cancellation signal.
 * @returns The required AGENTS.md followed by relevant excerpts.
 */
export async function advisorMaterial(folder, question, signal) {
    signal.throwIfAborted();
    if (!path.isAbsolute(folder) || path.normalize(folder) !== folder || await realpath(folder) !== folder) {
        throw new Error('Invalid advisor directory');
    }
    const root = await lstat(folder);
    if (!root.isDirectory() || root.isSymbolicLink())
        throw new Error('Invalid advisor directory');
    const checkRoot = async () => {
        signal.throwIfAborted();
        const current = await lstat(folder);
        if (!current.isDirectory() || current.dev !== root.dev || current.ino !== root.ino || await realpath(folder) !== folder) {
            throw new Error('Advisor directory changed');
        }
    };
    const readDocument = async (file) => {
        signal.throwIfAborted();
        if (await realpath(file) !== file)
            throw new Error('Invalid advisor document');
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
            const stat = await handle.stat();
            if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > FILE_LIMIT)
                throw new Error('Invalid advisor document');
            const bytes = Buffer.alloc(stat.size);
            let offset = 0;
            while (offset < bytes.length) {
                signal.throwIfAborted();
                const result = await handle.read(bytes, offset, bytes.length - offset, offset);
                if (!result.bytesRead)
                    throw new Error('Incomplete advisor document');
                offset += result.bytesRead;
            }
            const current = await lstat(file);
            if (current.dev !== stat.dev || current.ino !== stat.ino || current.nlink !== 1 || await realpath(file) !== file)
                throw new Error('Advisor document changed');
            await checkRoot();
            return bytes.toString('utf8');
        }
        finally {
            await handle.close();
        }
    };
    const instructions = await readDocument(path.join(folder, 'AGENTS.md'));
    if (Buffer.byteLength(instructions) > OUTPUT_LIMIT)
        throw new Error('Advisor instructions exceed output limit');
    const query = terms(question);
    let entries = 0, scanned = 0;
    const matches = [];
    const visit = async (dir, depth) => {
        signal.throwIfAborted();
        if (await realpath(dir) !== dir)
            return;
        const directory = await opendir(dir);
        for await (const child of directory) {
            signal.throwIfAborted();
            if (++entries > ENTRY_LIMIT || scanned >= SCAN_LIMIT)
                return;
            const name = child.name;
            if (name.startsWith('.') || /(?:secret|credential|password|token|private|config|私密|密码|凭据|配置)/i.test(name))
                continue;
            const file = path.join(dir, name);
            if (child.isDirectory()) {
                if (depth < DEPTH_LIMIT && (depth > 0 || ['artifacts', 'materials', '资料'].includes(name)))
                    await visit(file, depth + 1);
            }
            else if (child.isFile() && /\.(?:md|txt)$/i.test(name) && !(depth === 0 && name === 'AGENTS.md')) {
                try {
                    const stat = await lstat(file);
                    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > FILE_LIMIT || scanned + stat.size > SCAN_LIMIT)
                        continue;
                    scanned += stat.size;
                    const text = await readDocument(file);
                    const lower = `${name}\n${text}`.toLowerCase();
                    const found = query.filter(term => lower.includes(term));
                    if (!found.length)
                        continue;
                    const index = Math.max(0, ...found.map(term => lower.indexOf(term) - name.length - 1).filter(i => i >= 0));
                    matches.push({ file: path.relative(folder, file), score: found.length, text: text.slice(Math.max(0, index - 300), index + 1700) });
                }
                catch (error) {
                    signal.throwIfAborted();
                    // Optional material may disappear or become inaccessible while scanning.
                }
            }
        }
    };
    if (query.length)
        await visit(folder, 0);
    matches.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
    let result = instructions;
    for (const match of matches) {
        const part = `\n\n--- ${match.file} ---\n${match.text}`;
        if (Buffer.byteLength(result + part) > OUTPUT_LIMIT)
            break;
        result += part;
    }
    signal.throwIfAborted();
    await checkRoot();
    return result;
}
