"""Bounded, loopback-only DSH RPC; executed through an already configured SSH host.

REQUEST is prepended by remote.mjs. Credentials stay on the destination machine.
"""
from pathlib import Path
import datetime
import http.cookiejar
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

# Bumped when the request/response contract changes; `ping` reports it so the
# supervisor can tell a stale helper from an unreachable device.
HELPER_PROTOCOL = 2
# The bootstrap cookie exchange is local loopback only; keep it well inside the
# supervisor's 6-8s ping budget so a dead port surfaces as one fast failure.
AUTH_TIMEOUT_SECONDS = 6
PING_AUTH_TIMEOUT_SECONDS = 3


class BridgeError(Exception):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def observed_at():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def run(request):
    machine = request['machine']
    port = int(machine['port'])
    origin = 'http://127.0.0.1:' + str(port)
    base = Path(machine['dshHome']).expanduser().resolve()
    roots = [Path(p).expanduser().resolve() for p in machine['workspaceRoots']]
    if not roots or any(root == Path('/') for root in roots):
        raise BridgeError('configuration', 'A bounded workspace allowlist is required')
    bootstrap = base / 'bootstrap-url.txt'
    if not bootstrap.is_file():
        raise BridgeError('authentication', 'Remote DSH bootstrap file is unavailable')
    url = bootstrap.read_text().strip()
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != 'http' or parsed.hostname != '127.0.0.1' or parsed.port != port or parsed.path != '/':
        raise BridgeError('authentication', 'Remote bootstrap does not match the configured loopback endpoint')
    class LocalRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            target = urllib.parse.urlsplit(newurl)
            if target.scheme != 'http' or target.hostname != '127.0.0.1' or target.port != port:
                raise BridgeError('authentication', 'Remote DSH attempted an unexpected redirect')
            return super().redirect_request(req, fp, code, msg, headers, newurl)
    started = time.monotonic()
    jar = http.cookiejar.CookieJar()
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(jar), LocalRedirect())
    auth_timeout = PING_AUTH_TIMEOUT_SECONDS if request['action'] == 'ping' else AUTH_TIMEOUT_SECONDS
    with client.open(url, timeout=auth_timeout) as response:
        response.read(1)

    def rpc(method, args, timeout=10):
        body = {'type': 'client-request', 'rpcId': str(uuid.uuid4()), 'method': method, 'payload': {'args': args}}
        call = urllib.request.Request(origin + '/api/' + method, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
        with client.open(call, timeout=timeout) as response:
            raw = response.read(24 * 1024 * 1024 + 1)
            if len(raw) > 24 * 1024 * 1024:
                raise BridgeError('response_limit', 'Remote response exceeds the configured size limit')
            result = json.loads(raw)['result']
        if not result.get('ok'):
            error = result.get('error', {})
            raise BridgeError('remote_error', str(error.get('code', 'unknown'))[:200])
        return result.get('value')

    def permitted(item):
        cwd = item.get('cwd')
        if not isinstance(cwd, str):
            return False
        path = Path(cwd).resolve()
        return any(path == root or root in path.parents for root in roots)

    def workspace(cwd):
        if not isinstance(cwd, str) or not cwd.startswith('/') or '\x00' in cwd:
            raise BridgeError('workspace_not_allowed', 'New sessions require an allowlisted absolute workspace')
        path = Path(cwd).resolve()
        if not path.is_dir() or not any(path == root or root in path.parents for root in roots):
            raise BridgeError('workspace_not_allowed', 'Workspace must be an existing directory inside the allowlist')
        return str(path)

    action = request['action']
    # `ping` deliberately stops after the authenticated loopback exchange: probe
    # liveness must not enumerate session directories (a slow disk there used to
    # burn the whole outer budget and turn a healthy device into "offline").
    if action == 'ping':
        return {'pong': True, 'protocol': HELPER_PROTOCOL, 'port': port, 'dshHome': str(base),
                'auth': 'bootstrap-cookie', 'latencyMs': int((time.monotonic() - started) * 1000),
                'observedAt': observed_at()}
    if action not in ('list', 'create', 'status', 'wait', 'history', 'prompt', 'cancel'):
        raise BridgeError('invalid_action', 'Remote action is not permitted')

    all_items = rpc('session/list', {'_request': {}}, timeout=45)['items']
    items = [item for item in all_items if permitted(item)]
    for item in items:
        title = item.get('projections', {}).get('values', {}).get('title')
        if isinstance(title, str):
            item['title'] = title
    if action == 'list':
        return {'sessions': items, 'observedAt': observed_at(), 'protocol': HELPER_PROTOCOL, 'sessionCount': len(items)}
    session_id = request.get('sessionId')
    if action == 'create':
        if machine.get('readOnly'):
            raise BridgeError('read_only', 'This device permits observation only')
        if not isinstance(session_id, str) or not re.fullmatch(r'session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', session_id):
            raise BridgeError('invalid_session_id', 'A supervisor-created session identity is required')
        cwd = workspace(request.get('cwd'))
        existing = next((item for item in all_items if item.get('sessionId') == session_id), None)
        if existing is not None:
            if not permitted(existing) or str(Path(existing['cwd']).resolve()) != cwd:
                raise BridgeError('request_conflict', 'Session identity already belongs to another workspace')
            return {'sessionId': session_id, 'cwd': cwd, 'reused': True}
        result = rpc('session/create', {'request': {'sessionId': session_id, 'cwd': cwd}})
        if result.get('sessionId') != session_id:
            raise BridgeError('session_identity', 'Remote DSH returned a different identity; reconcile before continuing')
        return {**result, 'cwd': cwd, 'reused': False}
    selected = next((item for item in items if item.get('sessionId') == session_id), None)
    if selected is None:
        raise BridgeError('session_not_allowed', 'Session is not in this device workspace allowlist')
    if action == 'status':
        if 'expectedCwd' in request and str(Path(selected['cwd']).resolve()) != workspace(request['expectedCwd']):
            raise BridgeError('request_conflict', 'Session identity belongs to another workspace')
        # projections is shared by 0.2.1 and 0.2.2; state was added in 0.2.2.
        projections = rpc('session/projections', {'request': {'sessionId': session_id}})
        if projections:
            selected['projections'] = projections
        return {'session': selected, 'state': projections}
    if action == 'wait':
        wait_timeout = request.get('timeoutMs', 30000)
        if not isinstance(wait_timeout, int) or wait_timeout < 1000 or wait_timeout > 60000:
            raise BridgeError('invalid_timeout', 'Wait timeout must be between 1000 and 60000 milliseconds')
        params = {'sessionId': session_id, 'timeoutMs': wait_timeout}
        after_seq = request.get('afterSeq')
        if after_seq is not None:
            if not isinstance(after_seq, int) or after_seq < 0:
                raise BridgeError('invalid_cursor', 'Wait cursor must be a non-negative integer')
            params['afterSeq'] = after_seq
        if 'maxMessages' in request:
            max_messages = request['maxMessages']
            if not isinstance(max_messages, int) or max_messages < 1 or max_messages > 200:
                raise BridgeError('invalid_limit', 'Wait message limit must be between 1 and 200')
            params['maxMessages'] = max_messages
        return rpc('session/wait', {'request': params}, timeout=(wait_timeout / 1000) + 8)
    if action == 'history':
        params = {'address': {'kind': 'session', 'sessionId': session_id}, 'maxMessages': min(200, max(1, int(request.get('maxMessages', 100))))}
        projections = rpc('session/projections', {'request': {'sessionId': session_id}})
        through_seq = (projections or {}).get('asOfSeq')
        if not isinstance(through_seq, int):
            raise BridgeError('unavailable', 'Remote session has no readable sequence baseline')
        # Required by 0.2.1 and accepted by 0.2.2.
        params['throughSeq'] = through_seq
        if isinstance(request.get('beforeSeq'), int):
            params['beforeSeq'] = request['beforeSeq']
        return rpc('session/page', {'request': params})
    if machine.get('readOnly'):
        raise BridgeError('read_only', 'This device permits observation only')
    if action == 'prompt':
        text = request.get('text')
        if not isinstance(text, str) or not text.strip() or len(text) > 20000:
            raise BridgeError('invalid_prompt', 'Prompt must contain 1 to 20000 characters')
        mode = request.get('mode', 'queue')
        if mode not in ('queue', 'steer'):
            raise BridgeError('invalid_mode', 'Prompt mode must be queue or steer')
        request_id = request.get('requestId')
        if not isinstance(request_id, str) or not request_id or len(request_id) > 200:
            raise BridgeError('invalid_request_id', 'Prompt request id is required')
        result = rpc('session/prompt', {'request': {'sessionId': session_id, 'requestId': request_id, 'mode': mode, 'content': [{'type': 'text', 'text': text}]}})
        return {**result, 'requestId': request_id}
    if action == 'cancel':
        return rpc('session/cancel', {'request': {'sessionId': session_id}})
    raise BridgeError('invalid_action', 'Remote action is not permitted')


try:
    value = run(REQUEST)
    print(json.dumps({'ok': True, 'value': value}, ensure_ascii=False))
except BridgeError as error:
    print(json.dumps({'ok': False, 'error': {'code': error.code, 'message': str(error)}}))
except urllib.error.HTTPError as error:
    print(json.dumps({'ok': False, 'error': {'code': 'authentication' if error.code in (401, 403) else 'http_error', 'message': 'Remote DSH returned HTTP ' + str(error.code)}}))
except Exception as error:
    # URLs and provider exceptions can contain bootstrap credentials. Only classify.
    print(json.dumps({'ok': False, 'error': {'code': 'unavailable', 'message': type(error).__name__}}))
