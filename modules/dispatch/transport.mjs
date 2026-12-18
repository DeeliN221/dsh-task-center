import { spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
export function readToken(path) {
    if (!isAbsolute(path))
        throw new Error('Peer token file must be absolute');
    const info = statSync(path);
    if (!info.isFile() || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
        throw new Error('Peer token file must be private');
    const token = readFileSync(path, 'utf8').trim();
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(token))
        throw new Error('Peer token has an invalid format');
    return Buffer.from(token);
}
export function authenticatePeers(tokens, authorization) {
    if (typeof authorization !== 'string' || !authorization.startsWith('Bearer '))
        return undefined;
    const supplied = Buffer.from(authorization.slice(7));
    for (const [name, expected] of tokens)
        if (supplied.length === expected.length && timingSafeEqual(supplied, expected))
            return name;
    return undefined;
}
// The relay connects to the configured DSH listener on the SSH destination.
// WSL and macOS can use loopback or a private IPv4 bind address without a new public listener.
const RELAY = `import base64,http.client,json,sys
r=json.loads(base64.b64decode(REQUEST))
c=http.client.HTTPConnection(r['address'],r['port'],timeout=120)
try:
 c.request(r['method'],r['path'],body=base64.b64decode(r['body']) if r['body'] else None,headers=r['headers'])
 res=c.getresponse()
 print(json.dumps({'status':res.status,'headers':dict(res.getheaders())}),flush=True)
 while True:
  data=res.read1(16384)
  if not data: break
  sys.stdout.buffer.write(data);sys.stdout.buffer.flush()
finally:
 c.close()
`;
function checkUrl(url, origin) {
    if (url.origin !== origin.origin || url.username || url.password || url.hash || url.search
        || !['/a2a', '/.well-known/agent-card.json'].includes(url.pathname))
        throw new Error('Request is outside the configured A2A peer');
}
/** SSH may reach a DSH listener bound to an RFC 1918 IPv4 address on its destination. */
function isPrivateIPv4(address) {
    if (isIP(address) !== 4)
        return false;
    const [first, second] = address.split('.').map(Number);
    return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}
/** Create a destination-bound, authenticated fetch for the official A2A SDK. */
export function peerFetch(settings, lifetime) {
    const origin = new URL(settings.url);
    if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password)
        throw new Error('A2A peer requires an origin URL');
    const address = origin.hostname === '[::1]' ? '::1' : origin.hostname;
    const loopback = address === '127.0.0.1' || address === 'localhost' || address === '::1';
    const ssh = settings.ssh;
    if (ssh) {
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(ssh.host)
            || ssh.wslDistribution && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(ssh.wslDistribution)
            || !Number.isInteger(ssh.port) || ssh.port < 1 || ssh.port > 65535
            || origin.protocol !== 'http:' || (!loopback && !isPrivateIPv4(address))
            || Number(origin.port || 80) !== ssh.port)
            throw new Error('Invalid A2A SSH destination');
    }
    else if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback)) {
        throw new Error('A2A requires HTTPS or loopback HTTP; private HTTP requires SSH');
    }
    const token = readToken(settings.tokenFile);
    return async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        checkUrl(url, origin);
        const signal = AbortSignal.any([lifetime, request.signal]);
        const headers = new Headers(request.headers);
        headers.set('Authorization', `Bearer ${token.toString()}`);
        headers.delete('cookie');
        headers.delete('host');
        if (!ssh)
            return fetch(request, { headers, signal, redirect: 'error' });
        return sshFetch(ssh, address, url.pathname, request, headers, signal);
    };
}
async function sshFetch(ssh, address, path, request, headers, signal) {
    signal.throwIfAborted();
    const body = Buffer.from(await request.arrayBuffer());
    if (body.length > 256 * 1024)
        throw new Error('A2A request is too large');
    signal.throwIfAborted();
    const payload = Buffer.from(JSON.stringify({ address, port: ssh.port, method: request.method, path, headers: Object.fromEntries(headers), body: body.toString('base64') })).toString('base64');
    const remoteCommand = ssh.wslDistribution ? `wsl.exe -d ${ssh.wslDistribution} --exec python3 -` : 'python3 -';
    const child = spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'ConnectionAttempts=1', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2', ssh.host, remoteCommand], { stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.resume();
    let exitCode;
    const exited = new Promise(resolve => {
        child.once('error', () => { exitCode = -1; resolve(); });
        child.once('close', code => { exitCode = code; resolve(); });
    });
    let stopping = false;
    let forceKill;
    const abort = () => {
        if (stopping || exitCode !== undefined)
            return;
        stopping = true;
        child.kill('SIGTERM');
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
        forceKill = setTimeout(() => { if (exitCode === undefined)
            child.kill('SIGKILL'); }, 1000);
        forceKill.unref();
    };
    const waitForExit = async () => {
        let timeout;
        try {
            return await Promise.race([exited.then(() => true), new Promise(resolve => { timeout = setTimeout(() => resolve(false), 2000); })]);
        }
        finally {
            if (timeout)
                clearTimeout(timeout);
        }
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted)
        abort();
    exited.then(() => {
        if (forceKill)
            clearTimeout(forceKill);
        signal.removeEventListener('abort', abort);
    });
    child.stdin.on('error', () => { });
    child.stdin.end(`REQUEST=${JSON.stringify(payload)}\n${RELAY}`);
    const iterator = child.stdout[Symbol.asyncIterator]();
    let remainder = Buffer.alloc(0);
    const handshake = setTimeout(abort, 20000);
    handshake.unref();
    try {
        for (;;) {
            const item = await iterator.next();
            if (item.done)
                throw new Error('A2A SSH request returned no HTTP response');
            remainder = Buffer.concat([remainder, Buffer.from(item.value)]);
            const newline = remainder.indexOf(10);
            if (newline === -1) {
                if (remainder.length > 32768)
                    throw new Error('A2A SSH response headers exceed the limit');
                continue;
            }
            if (newline > 32768)
                throw new Error('A2A SSH response headers exceed the limit');
            const metadata = JSON.parse(remainder.subarray(0, newline).toString());
            if (!Number.isInteger(metadata.status) || metadata.status < 200 || metadata.status > 599 || typeof metadata.headers !== 'object')
                throw new Error('Invalid A2A SSH response');
            if (metadata.status >= 300 && metadata.status < 400)
                throw new Error('A2A peer attempted an unexpected redirect');
            remainder = remainder.subarray(newline + 1);
            clearTimeout(handshake);
            const responseHeaders = new Headers(metadata.headers);
            responseHeaders.delete('transfer-encoding');
            responseHeaders.delete('content-encoding');
            if (metadata.status === 204 || metadata.status === 205) {
                abort();
                await waitForExit();
                return new Response(null, { status: metadata.status, headers: responseHeaders });
            }
            const stream = new ReadableStream({
                async pull(controller) {
                    try {
                        signal.throwIfAborted();
                        if (remainder.length) {
                            controller.enqueue(remainder);
                            remainder = Buffer.alloc(0);
                            return;
                        }
                        const item = await iterator.next();
                        if (!item.done) {
                            controller.enqueue(Buffer.from(item.value));
                            return;
                        }
                        const closed = await waitForExit();
                        if (!closed)
                            abort();
                        if (!closed || exitCode !== 0 || signal.aborted)
                            controller.error(new Error('A2A SSH response was interrupted'));
                        else
                            controller.close();
                    }
                    catch (error) {
                        abort();
                        controller.error(error);
                    }
                },
                async cancel() { abort(); await waitForExit(); },
            });
            return new Response(stream, { status: metadata.status, headers: responseHeaders });
        }
    }
    catch (error) {
        abort();
        await waitForExit();
        throw error;
    }
    finally {
        clearTimeout(handshake);
    }
}
