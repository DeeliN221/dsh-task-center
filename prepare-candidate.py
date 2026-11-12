"""Build a reviewed unified-task-center archive and current-code rollback only."""
from pathlib import Path
from datetime import datetime, timezone
import subprocess, hashlib, io, tarfile, json
repo = Path(__file__).resolve().parent
live = Path('/data/dsh/plugins/dsh-task-center')
out = Path('/data/workspace/state/dsh-scheduling/gui-evidence/unified-deployment')
out.mkdir(parents=True, exist_ok=True)
def git(*args):
    return subprocess.check_output(['git', '-C', str(repo), *args])
if git('status', '--porcelain').strip():
    raise SystemExit('Candidate source must be committed and clean')
revision = git('rev-parse', 'HEAD').decode().strip()
pkg = json.loads(git('show', revision + ':package.json'))
manifest_path = out / ('manifest-' + revision[:12] + '.json')
candidate = out / ('dsh-task-center-' + pkg['version'] + '-' + revision[:12] + '.tar.gz')
rollback = out / ('rollback-unified-' + revision[:12] + '.tar.gz')
if any(p.exists() for p in [manifest_path, candidate, rollback]):
    raise SystemExit('Existing candidate must be inspected, not overwritten')
files = []
release = {'version': pkg['version'], 'sourceRevision': revision, 'preparedAt': datetime.now(timezone.utc).isoformat(), 'owner': 'dsh-task-center'}
with tarfile.open(fileobj=io.BytesIO(git('archive', revision)), mode='r:') as source, tarfile.open(candidate, 'w:gz') as target:
    for member in source:
        if member.name == 'node_modules' or member.name.startswith(('node_modules/', '.git/')):
            continue
        if member.issym() or member.islnk() or member.name.startswith('/') or '..' in Path(member.name).parts:
            raise SystemExit('Unsafe member: ' + member.name)
        payload = source.extractfile(member).read() if member.isfile() else None
        if payload is not None:
            files.append({'path': member.name, 'sha256': hashlib.sha256(payload).hexdigest(), 'bytes': len(payload)})
        target.addfile(member, io.BytesIO(payload) if payload is not None else None)
    payload = (json.dumps(release, indent=2) + '\n').encode()
    member = tarfile.TarInfo('release.json'); member.mode = 0o644; member.size = len(payload)
    target.addfile(member, io.BytesIO(payload))
    files.append({'path': 'release.json', 'sha256': hashlib.sha256(payload).hexdigest(), 'bytes': len(payload)})
# Walk only fixed code roots from this package, never settings/credentials/runtime ledgers.
rollback_files = []
with tarfile.open(rollback, 'w:gz') as target:
    for name in ['package.json', 'cordis.patch.yml', 'lib', 'modules', 'client']:
        root = live / name
        candidates = [root] if root.is_file() else sorted(root.rglob('*'))
        for path in candidates:
            if path.is_symlink() or not path.is_file() or any(part in ['node_modules', '__pycache__', '.git'] for part in path.relative_to(live).parts) or path.suffix == '.pyc':
                continue
            payload = path.read_bytes(); relative = str(path.relative_to(live))
            target.add(path, arcname=relative, recursive=False)
            rollback_files.append({'path': relative, 'sha256': hashlib.sha256(payload).hexdigest(), 'bytes': len(payload)})
record = {'release': release, 'candidate': str(candidate), 'candidateSha256': hashlib.sha256(candidate.read_bytes()).hexdigest(),
          'rollback': str(rollback), 'rollbackSha256': hashlib.sha256(rollback.read_bytes()).hexdigest(),
          'productionRoot': str(live), 'files': files, 'productionFilesAtPreparation': rollback_files,
          'liveProfileModified': False, 'restoreRuntimeLedgers': False,
          'oldSupervisorMustRemainExcluded': True}
manifest_path.write_text(json.dumps(record, indent=2) + '\n')
print(json.dumps({k:record[k] for k in ['release', 'candidate', 'candidateSha256', 'rollback', 'rollbackSha256', 'liveProfileModified']}))
