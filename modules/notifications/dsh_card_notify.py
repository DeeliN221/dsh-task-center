#!/usr/bin/env python3
"""Deterministic task-board -> ntfy notification exit for the migrated cards.

The Hermes ntfy dispatchers were retired with the Hermes cron runtime. This
script is the DSH replacement for their user-visible channels:

  * business brief cards  -> topic brief-zzl, short status + session URL
  * failure / recovery    -> topic system, short status + session URL if present
  * [SILENT] / NO_REPLY   -> suppressed using the persisted execution final
  * every completion      -> execution watermark + confirmed ntfy receipts

webUrl overrides the public GUI base URL. Links carry only the session query;
credentials, base queries and fragments are never copied into notifications.
Legacy pending bodies are replaced before publishing. An ambiguous legacy send
is reconciled against its ORIGINAL payload hash before the new status can send.

It reads the DSH task board state through the authenticated loopback API, never
runs an LLM and never asks the content prompts to send notifications themselves
(the daily-content common rules stay untouched).

Modes are configured in `$DSH_CRON_DIR/notify-routes.json` (or `$DSH_HOME/cron/notify-routes.json`):
  brief    success goes to brief-zzl, failures/recovery to system
  ops      success silent, failures/recovery to system
  disabled paused/deferred cards: ignored
  silent (default for unknown cards)

First run (or --baseline) records the current executions without sending
anything, so old history is never replayed.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import subprocess
import hashlib
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from email.header import Header
from pathlib import Path

def default_dsh_home() -> Path:
    configured = os.environ.get('DSH_HOME', '').strip()
    return Path(configured) if configured else Path.home() / '.dsh'


def default_cron_dir() -> Path:
    configured = os.environ.get('DSH_CRON_DIR', '').strip()
    return Path(configured) if configured else default_dsh_home() / 'cron'


DEFAULT_DIR = default_cron_dir()
DEFAULT_ROUTES = DEFAULT_DIR / 'notify-routes.json'
DEFAULT_STATE = DEFAULT_DIR / 'state' / 'card-notify.json'
SILENT_MARKERS = {'[SILENT]', 'NO_REPLY', 'NO REPLY'}
FAILURE_TITLE_PREFIX = '异常 · '
RECOVERY_TITLE_PREFIX = '已恢复 · '
MESSAGE_BYTE_CAP = 3800
SESSION_ROOT = Path(os.environ.get('DSH_SESSION_ROOT', str(default_dsh_home() / 'sessions')))
PENDING_FAIL_AFTER_S = 1_800
DEFAULT_WEB_URL = os.environ.get('DSH_WEB_URL', '').strip()
SESSION_ID_RE = re.compile(
    r'session-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-'
    r'[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
)
NOTICE_FORMAT = 'session-status-link-v1'
LEGACY_FLIGHT_FORMAT = 'legacy-body-v1'
STATUS_TEXT = {
    'brief': '任务已完成。',
    'fail': '任务执行失败。',
    'recover': '任务执行已恢复正常。',
}


def session_url(cfg, session_id):
    # Never invent a session link for launch failures or malformed session IDs.
    if not isinstance(session_id, str) or not SESSION_ID_RE.fullmatch(session_id):
        return None
    base = (cfg or {}).get('webUrl') or DEFAULT_WEB_URL
    if not base:
        return None
    if not isinstance(base, str) or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in base):
        raise ValueError('webUrl must be an HTTP(S) URL without whitespace')
    parsed = urllib.parse.urlsplit(base)
    if (parsed.scheme not in ('http', 'https') or not parsed.hostname
            or parsed.username is not None or parsed.password is not None
            or '\\' in parsed.netloc):
        raise ValueError('webUrl must be an HTTP(S) URL without credentials')
    # Discard ALL base queries and fragments, including auth/token parameters.
    return urllib.parse.urlunsplit((
        parsed.scheme, parsed.netloc, parsed.path.rstrip('/') + '/',
        urllib.parse.urlencode({'session': session_id}), '',
    ))


def format_notice(notice, cfg, session_id):
    kind = notice['id'].split(':', 1)[0]
    message = STATUS_TEXT[kind]
    url = session_url(cfg, session_id)
    notice.pop('sessionUrl', None)
    notice.pop('sessionId', None)
    if url:
        notice['sessionId'] = session_id
        notice['sessionUrl'] = url
        message += '\n' + url
    notice['message'] = message
    notice['bodySource'] = NOTICE_FORMAT
    return notice


def log(message):
    print(message, file=sys.stderr, flush=True)


def load_env_file(path):
    values = {}
    try:
        lines = Path(path).read_text(encoding='utf-8').splitlines()
    except OSError:
        return values
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        values[key.strip()] = value.strip().strip("\"'")
    return values


def read_secret(secret_file, key):
    path = Path(secret_file)
    if not path.is_absolute():
        path = Path('/opt/data') / path
    values = load_env_file(path)
    token = os.environ.get(key) or values.get(key, '')
    if not token:
        # Fall back to scanning the usual env files if the configured path moved.
        for candidate in ('/opt/data/.env', '/opt/data/.hermes.env'):
            token = load_env_file(candidate).get(key, '')
            if token:
                break
    if not token:
        raise RuntimeError('missing %s in %s' % (key, secret_file))
    return token


def atomic_json(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + '.tmp-%d' % os.getpid())
    with open(tmp, 'w', encoding='utf-8') as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=1, sort_keys=True)
        handle.write('\n')
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)
    directory = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def dsh_cookie(authority):
    secret_b64 = None
    for line in Path('/data/dsh/.credentials.yaml').read_text(encoding='utf-8').splitlines():
        if 'secret:' in line:
            secret_b64 = line.split('secret:', 1)[1].strip()
            break
    if not secret_b64:
        raise RuntimeError('no dashboard secret')
    import base64
    import hashlib
    import hmac
    def b64u(value):
        return base64.urlsafe_b64encode(value).decode().rstrip('=')
    secret = base64.urlsafe_b64decode(secret_b64 + '=' * (-len(secret_b64) % 4))
    now = int(time.time() * 1000)
    body = b64u(json.dumps({
        'version': 1, 'authority': authority, 'issuedAt': now,
        'expiresAt': now + 3_600_000,
    }, separators=(',', ':')).encode())
    signature = b64u(hmac.new(secret, body.encode(), hashlib.sha256).digest())
    name = 'dsh-auth-' + b64u(hashlib.sha256(authority.encode()).digest())
    return '%s=v1.%s.%s' % (name, body, signature)


def fetch_board():
    sys.path.insert(0, '/app/service')
    try:
        from netbind import local_bind_address
        bind = local_bind_address()
    except Exception:
        bind = '192.168.32.13'
    authority = os.environ.get('DSH_API_AUTHORITY', '127.0.0.1:3085')
    request = urllib.request.Request(
        'http://%s:3085/api/task-board/state' % bind,
        headers={
            'Host': authority,
            'Origin': 'http://' + authority,
            'sec-fetch-site': 'same-origin',
            'Cookie': dsh_cookie(authority),
        },
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.loads(response.read())


def prepare_publish(cfg, topic, title, message, markdown=False, url=None):
    base = os.environ.get('NTFY_URL', cfg['ntfy']['url']).rstrip('/')
    topic_cfg = cfg['topics'][topic]
    token = read_secret(cfg['ntfy']['secretFile'], cfg['tokens'][topic])
    headers = {
        'Authorization': 'Bearer ' + token,
        'Title': Header(title, 'utf-8').encode(),
        'Content-Type': 'text/plain; charset=utf-8',
    }
    if topic == 'brief':
        headers['Tags'] = 'bulb'
        headers['Priority'] = '3'
    elif '恢复' in title:
        headers['Tags'] = 'white_check_mark'
        headers['Priority'] = '4'
    else:
        headers['Tags'] = 'rotating_light'
        headers['Priority'] = '5'
    if markdown:
        headers['Markdown'] = 'yes'
    if url:
        headers['Click'] = url
    payload = message.encode('utf-8')
    return urllib.request.Request(base + '/' + topic_cfg, data=payload, headers=headers, method='POST')


def ntfy_publish(cfg, topic, title, message, markdown=False, url=None, prepared=None):
    request = prepared or prepare_publish(cfg, topic, title, message, markdown, url)
    with urllib.request.urlopen(request, timeout=30) as response:
        if response.status >= 300:
            raise RuntimeError('ntfy HTTP %s' % response.status)
        receipt = json.load(response)
        if not receipt.get('id') or receipt.get('message') != message:
            raise RuntimeError('ntfy receipt does not confirm the complete message')
        return receipt['id']


def payload_hash(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def reconcile_publish(cfg, notice, title=None, message=None):
    flight = notice['inFlight']
    base = os.environ.get('NTFY_URL', cfg['ntfy']['url']).rstrip('/')
    token = read_secret(cfg['ntfy']['secretFile'], cfg['ntfy']['receiptTokenKey'])
    request = urllib.request.Request(
        '%s/%s/json?poll=1&since=%d' % (base, cfg['topics'][notice['topic']], flight['since']),
        headers={'Authorization': 'Bearer ' + token})
    with urllib.request.urlopen(request, timeout=30) as response:
        rows = [json.loads(line) for line in response.read().decode().splitlines() if line]
    # During upgrade, compare hashes of the old exact wire payload. The new
    # message is already sanitized, so comparing it with old receipts would hold
    # the queue forever. No old body needs to remain in the state file.
    title_hash = flight.get('titleSha256') or payload_hash(title)
    message_hash = flight.get('messageSha256') or payload_hash(message)
    matches = [r for r in rows if r.get('event') == 'message' and r.get('id')
               and payload_hash(r.get('title', '')) == title_hash
               and payload_hash(r.get('message', '')) == message_hash
               and r.get('time', 0) >= flight['since']]
    if len(matches) != 1:
        raise RuntimeError('uncertain delivery; no unique cached receipt, automatic resend held')
    return matches[0]['id']


def suppressed(text):
    normalized = (text or '').strip()
    if not normalized:
        return True
    upper = normalized.upper()
    if upper in SILENT_MARKERS:
        return True
    if upper.startswith('[SILENT]'):
        return True
    return False


def read_session_events(session_id):
    if not isinstance(session_id, str) or not SESSION_ID_RE.fullmatch(session_id):
        raise RuntimeError('invalid or missing execution sessionId')
    paths = list(SESSION_ROOT.glob('*/%s/session.v4.jsonl*' % session_id))
    if len(paths) != 1:
        raise RuntimeError('expected one session log for %s, found %d' % (session_id, len(paths)))
    path = paths[0]
    if path.suffix == '.zstd':
        # Node's sync decoder stops after ONE frame. DSH appends many frames.
        script = '''const fs=require('fs'),z=require('zlib');
let b=fs.readFileSync(process.argv[1]);
while(b.length){const r=z.zstdDecompressSync(b,{info:true});
if(!r.engine.bytesWritten)throw Error('no frame progress');
process.stdout.write(r.buffer); b=b.subarray(r.engine.bytesWritten);}
'''
        result = subprocess.run(['node', '-e', script, str(path)], capture_output=True, timeout=60)
        if result.returncode:
            raise RuntimeError('session decompression failed for ' + session_id)
        raw = result.stdout.decode('utf-8')
    else:
        raw = path.read_text(encoding='utf-8')
    return [json.loads(line) for line in raw.splitlines() if line.strip()]


def execution_final(execution):
    events = read_session_events(execution.get('sessionId'))
    start, end = execution['startedAt'], execution['endedAt']
    # Bound by this execution, so a reused session's later answer cannot leak in.
    eligible = [e for e in events if start <= e.get('time', 0) <= end]
    endings = [e for e in eligible if e.get('type') == 'turn/end']
    if not endings:
        raise RuntimeError('execution has no persisted completed turn')
    last_end = endings[-1]
    turn = last_end.get('data', {}).get('turn')
    messages = [e for e in eligible if e.get('type') == 'assistant/message'
                and e.get('seq', 0) < last_end['seq']
                and e.get('data', {}).get('turn') == turn]
    if not messages:
        raise RuntimeError('execution has no final assistant message')
    blocks = messages[-1]['data']['message'].get('content', [])
    if any(b.get('type') == 'tool-call' for b in blocks):
        raise RuntimeError('execution ended on tool calls, no final answer')
    text = ''.join(b.get('text', '') for b in blocks if b.get('type') == 'text')
    if not text.strip():
        raise RuntimeError('execution final answer is empty')
    return text


def split_body(text):
    # Legacy wire reconstruction only; new status notices are single messages.
    # Preserve every character and the original 3800-byte splitting boundary.
    parts, part, size = [], [], 0
    for char in text:
        width = len(char.encode('utf-8'))
        if size + width > MESSAGE_BYTE_CAP:
            parts.append(''.join(part)); part, size = [], 0
        part.append(char); size += width
    if part:
        parts.append(''.join(part))
    return parts


def hydrate_pending(board, state, cfg=None):
    executions = {str(e['id']): e for t in board.get('tasks', [])
                  for e in t.get('executions', [])}
    for notice in state.get('pending', []):
        if notice.get('bodySource') == NOTICE_FORMAT:
            continue
        old_message = notice.get('message') or ''
        old_source = notice.get('bodySource')
        old_next_part = notice.get('nextPart', 0)
        flight = notice.get('inFlight')
        if flight and flight.get('format') != LEGACY_FLIGHT_FORMAT:
            parts = split_body(old_message)
            part_index = flight.get('part', old_next_part)
            if not isinstance(part_index, int) or not 0 <= part_index < len(parts):
                raise RuntimeError('legacy inFlight has no matching original part')
            title = notice['title']
            if len(parts) > 1:
                title += ' (%d/%d)' % (part_index + 1, len(parts))
            flight.update({
                'format': LEGACY_FLIGHT_FORMAT,
                'titleSha256': payload_hash(title),
                'messageSha256': payload_hash('\u2060' + parts[part_index] + '\u2060'),
            })
        execution = executions.get(str(notice.get('executionId')))
        if notice['topic'] == 'brief':
            if execution:
                final = execution_final(execution)
            elif old_source == 'session-final-v1':
                # The board retains limited execution history. This is the
                # persisted execution_final result from the previous version,
                # never a board summary/truncated legacy message.
                final = old_message
            else:
                raise RuntimeError('pending execution no longer present on board')
            notice['suppressed'] = suppressed(final)
        session_id = (execution or {}).get('sessionId') or notice.get('sessionId')
        format_notice(notice, cfg, session_id)
        # Keep historical receipts, but never resume unsent old body parts.
        notice['legacyNextPart'] = old_next_part
        notice['nextPart'] = 0


def build_notices(board, routes, state, dry_run=False, cfg=None):
    seen = set(state.get('seen', []))
    task_states = state.setdefault('tasks', {})
    new_rows = []
    for task in board.get('tasks') or []:
        task_id = str(task.get('id') or '')
        route = routes.get(task_id)
        if not route or route.get('mode') in (None, 'silent', 'disabled'):
            continue
        mode = route['mode']
        name = route.get('name') or task.get('title') or task_id
        executions = [e for e in (task.get('executions') or [])
                      if e.get('id') and e.get('endedAt')
                      and e.get('result') in ('succeeded', 'failed')]
        executions.sort(key=lambda e: e.get('endedAt') or 0)
        for execution in executions:
            execution_id = str(execution['id'])
            if execution_id in seen:
                continue
            new_rows.append((execution.get('endedAt') or 0, task_id, name, mode, execution))
    new_rows.sort(key=lambda row: row[0])

    notices = []
    for _ended, task_id, name, mode, execution in new_rows:
        execution_id = str(execution['id'])
        outcome = execution.get('result')
        text = execution_final(execution) if outcome == 'succeeded' and mode == 'brief' else ''
        last = task_states.get(task_id, {}).get('lastOutcome')
        if outcome == 'failed':
            notices.append(format_notice({
                'id': 'fail:' + execution_id,
                'topic': 'system',
                'title': FAILURE_TITLE_PREFIX + name,
                'executionId': execution_id,
                'taskId': task_id,
            }, cfg, execution.get('sessionId')))
        elif outcome == 'succeeded':
            if last == 'failed':
                notices.append(format_notice({
                    'id': 'recover:' + execution_id,
                    'topic': 'system',
                    'title': RECOVERY_TITLE_PREFIX + name,
                    'executionId': execution_id,
                    'taskId': task_id,
                }, cfg, execution.get('sessionId')))
            if mode == 'brief' and not suppressed(text):
                notices.append(format_notice({
                    'id': 'brief:' + execution_id,
                    'topic': 'brief',
                    'title': name,
                    'executionId': execution_id,
                    'taskId': task_id,
                }, cfg, execution.get('sessionId')))
        task_states.setdefault(task_id, {})['lastOutcome'] = outcome
    return notices, [str(row[4]['id']) for row in new_rows]


def load_state(path):
    try:
        state = json.loads(Path(path).read_text(encoding='utf-8'))
        if not isinstance(state, dict):
            raise ValueError('notification state is not an object')
    except FileNotFoundError:
        state = {}
    state.setdefault('version', 1)
    state.setdefault('seen', [])
    state.setdefault('tasks', {})
    state.setdefault('pending', [])
    return state


def baseline(board, routes, state):
    seen = set(state.get('seen', []))
    task_states = state.setdefault('tasks', {})
    added = 0
    for task in board.get('tasks') or []:
        task_id = str(task.get('id') or '')
        executions = [e for e in (task.get('executions') or [])
                      if e.get('id') and e.get('endedAt')
                      and e.get('result') in ('succeeded', 'failed')]
        executions.sort(key=lambda e: e.get('endedAt') or 0)
        for execution in executions:
            execution_id = str(execution['id'])
            if execution_id not in seen:
                seen.add(execution_id)
                added += 1
        if executions:
            task_states.setdefault(task_id, {})['lastOutcome'] = executions[-1].get('result')
    state['seen'] = list(seen)[-5000:]
    return added


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--board-json', help='read board state from a file (tests/dry-run)')
    parser.add_argument('--board-stdin', action='store_true', help='read the host taskBoard snapshot on stdin')
    parser.add_argument('--session-root', default=str(SESSION_ROOT))
    parser.add_argument('--routes', default=str(DEFAULT_ROUTES))
    parser.add_argument('--state-file', default=str(DEFAULT_STATE))
    parser.add_argument('--secret-file', help='override ntfy env file')
    parser.add_argument('--ntfy-url', help='override ntfy base URL')
    parser.add_argument('--baseline', action='store_true', help='record current executions, send nothing')
    parser.add_argument('--dry-run', action='store_true', help='print notices, do not persist/publish')
    args = parser.parse_args(argv)

    state_path = Path(args.state_file)
    state_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = Path(str(state_path) + '.lock')
    lock_handle = open(lock_path, 'a+', encoding='utf-8')
    try:
        fcntl.flock(lock_handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        lock_handle.close()
        return 0
    try:
        return run_locked(args)
    finally:
        lock_handle.close()


def run_locked(args):
    global SESSION_ROOT
    SESSION_ROOT = Path(args.session_root)
    routes_cfg = json.loads(Path(args.routes).read_text(encoding='utf-8'))
    if args.secret_file:
        routes_cfg['ntfy']['secretFile'] = args.secret_file
    if args.ntfy_url:
        routes_cfg['ntfy']['url'] = args.ntfy_url
    routes = routes_cfg.get('routes') or {}

    board = json.load(sys.stdin) if args.board_stdin else (json.loads(Path(args.board_json).read_text(encoding='utf-8')) if args.board_json else fetch_board())
    state = load_state(args.state_file)

    if args.baseline or (not Path(args.state_file).exists() and not args.dry_run):
        if state.get('pending'):
            raise RuntimeError('baseline refused while notifications are pending')
        added = baseline(board, routes, state)
        atomic_json(args.state_file, state)
        log('[card-notify] baseline: %d execution(s) recorded, nothing sent' % added)
        return 0

    notices, new_ids = build_notices(board, routes, state, dry_run=args.dry_run, cfg=routes_cfg)
    state['seen'] = (list(state.get('seen', [])) + new_ids)[-5000:]
    if notices:
        state['pending'] = list(state.get('pending') or []) + notices
        state.setdefault('pendingSince', int(time.time()))
    hydrate_pending(board, state, routes_cfg)
    if args.dry_run:
        for notice in state.get('pending', []):
            print(json.dumps({k: notice[k] for k in ('topic', 'title', 'message')}, ensure_ascii=False))
        return 0
    atomic_json(args.state_file, state)

    pending = state.get('pending') or []
    index = 0
    failure = None
    while index < len(pending):
        notice = pending[index]
        try:
            if notice.get('inFlight', {}).get('format') == LEGACY_FLIGHT_FORMAT:
                # Confirm the original ambiguous old part before allowing any
                # status publish (including when the final is now suppressed).
                receipt_id = reconcile_publish(routes_cfg, notice)
                notice.setdefault('receipts', []).append(receipt_id)
                notice.pop('inFlight')
                atomic_json(args.state_file, state)
            parts = [] if notice.get('suppressed') else [notice['message']]
            for part_index in range(notice.get('nextPart', 0), len(parts)):
                title = notice['title']
                message = parts[part_index]
                if notice.get('inFlight'):
                    receipt_id = reconcile_publish(routes_cfg, notice, title, message)
                else:
                    # Resolve secrets/URL before recording an ambiguous wire send.
                    prepared = prepare_publish(routes_cfg, notice['topic'], title, message, url=notice.get('sessionUrl'))
                    notice['inFlight'] = {'since': int(time.time()), 'part': part_index}
                    atomic_json(args.state_file, state)
                    try:
                        receipt_id = ntfy_publish(routes_cfg, notice['topic'], title, message,
                                                  url=notice.get('sessionUrl'), prepared=prepared)
                    except urllib.error.HTTPError as error:
                        if 400 <= error.code < 500:
                            notice.pop('inFlight', None)
                            atomic_json(args.state_file, state)
                        raise
                    except urllib.error.URLError as error:
                        # A refused connection never reached ntfy; safe to retry.
                        if isinstance(error.reason, ConnectionRefusedError):
                            notice.pop('inFlight', None)
                            atomic_json(args.state_file, state)
                        raise
                notice.setdefault('receipts', []).append(receipt_id)
                notice['nextPart'] = part_index + 1
                notice.pop('inFlight', None)
                atomic_json(args.state_file, state)
            state.setdefault('delivered', {})[notice['id']] = {
                'receipts': notice.get('receipts', []),
                'sha256': hashlib.sha256(notice['message'].encode()).hexdigest(),
                'chars': len(notice['message']), 'parts': len(parts),
            }
        except Exception as error:  # deferred delivery is expected on outage
            failure = error
            notice['lastError'] = str(error)[:500]
            notice['lastAttemptAt'] = int(time.time())
            notice['attempts'] = notice.get('attempts', 0) + 1
            break
        del pending[index]
        atomic_json(args.state_file, state)
    if pending:
        since = int(state.get('pendingSince') or time.time())
        state['pendingSince'] = since
        atomic_json(args.state_file, state)
        log('[card-notify] deferred: %d pending; first error: %s' % (len(pending), failure))
        if time.time() - since >= PENDING_FAIL_AFTER_S:
            return 1
        return 0
    state.pop('pendingSince', None)
    atomic_json(args.state_file, state)
    if notices:
        log('[card-notify] delivered %d notification(s)' % len(notices))
    return 0


if __name__ == '__main__':
    sys.exit(main())
