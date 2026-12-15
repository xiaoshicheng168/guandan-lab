#!/usr/bin/env python3
"""Compare the whole Poker-Lab tree with the immutable G1/G2 start snapshot."""
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json

PROJECT = Path(__file__).resolve().parents[1]
POKER = PROJECT.parent / 'Poker-Lab'
EVIDENCE = PROJECT / 'tests/evidence'


def digest(records):
    return hashlib.sha256(json.dumps(records, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


before = json.loads((EVIDENCE / 'poker-lab-before.json').read_text())
if before['root'] != str(POKER) or before['sha256'] != digest(before['manifest']):
    raise RuntimeError('G1/G2 baseline integrity mismatch')
records = []
for path in sorted(POKER.rglob('*')):
    relative = path.relative_to(POKER).as_posix()
    if path.is_symlink():
        records.append({'path': relative, 'kind': 'symlink', 'target': str(path.readlink())})
    elif path.is_file():
        initial = path.stat()
        sha = hashlib.sha256(path.read_bytes()).hexdigest()
        final = path.stat()
        if (initial.st_size, initial.st_mtime_ns, initial.st_ino) != (final.st_size, final.st_mtime_ns, final.st_ino):
            raise RuntimeError(f'Concurrent write: {relative}')
        records.append({'path': relative, 'kind': 'file', 'sha256': sha})
    elif path.is_dir():
        records.append({'path': relative, 'kind': 'dir'})
    else:
        raise RuntimeError(f'Unsupported entry: {relative}')
after = {**{k: v for k, v in before.items() if k != 'manifest'},
         'sha256': digest(records), 'manifest': records, 'entries': len(records),
         'files': sum(r['kind'] == 'file' for r in records)}
old = {r['path']: r for r in before['manifest']}
new = {r['path']: r for r in records}
added, removed = sorted(new.keys() - old.keys()), sorted(old.keys() - new.keys())
changed = sorted(p for p in old.keys() & new.keys() if old[p] != new[p])
report = {'task': 'GUANDAN-G1G2', 'checkedAt': datetime.now(timezone.utc).isoformat(),
          'unchanged': not (added or removed or changed),
          'filesBefore': before['files'], 'filesAfter': after['files'],
          'entriesBefore': before['entries'], 'entriesAfter': after['entries'],
          'beforeSha256': before['sha256'], 'afterSha256': after['sha256'],
          'added': added, 'removed': removed, 'changed': changed}
(EVIDENCE / 'poker-lab-after.json').write_text(json.dumps(after, ensure_ascii=False, indent=2) + '\n')
(EVIDENCE / 'poker-lab-comparison.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False, indent=2))
if not report['unchanged']:
    raise SystemExit(1)
