#!/usr/bin/env python3
"""Read-only full-tree SHA-256 inventory. Evidence can only be written here."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
POKER = PROJECT.parent / 'Poker-Lab'


def entries_hash(entries):
    canonical = json.dumps(entries, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
    return hashlib.sha256(canonical).hexdigest()


def capture():
    entries = []

    def visit(folder):
        paths = sorted(folder.iterdir(), key=lambda item: item.name)
        names = [p.name for p in paths]
        for path in paths:
            relative = path.relative_to(POKER).as_posix()
            if path.is_symlink():
                target = os.readlink(path)
                entries.append({'path': relative, 'kind': 'symlink', 'target': target, 'sha256': hashlib.sha256(os.fsencode(target)).hexdigest()})
            elif path.is_dir():
                entries.append({'path': relative, 'kind': 'directory'})
                visit(path)
            elif path.is_file():
                before = path.stat()
                digest = hashlib.sha256(path.read_bytes()).hexdigest()
                after = path.stat()
                if (before.st_size, before.st_mtime_ns, before.st_ino) != (after.st_size, after.st_mtime_ns, after.st_ino):
                    raise RuntimeError(f'Concurrent write detected: {relative}')
                entries.append({'path': relative, 'kind': 'file', 'size': after.st_size, 'sha256': digest})
            else:
                raise RuntimeError(f'Unsupported file type: {relative}')
        if names != sorted(p.name for p in folder.iterdir()):
            raise RuntimeError(f'Concurrent directory change detected: {folder}')

    visit(POKER)
    entries.sort(key=lambda entry: entry['path'])
    return {'schema': 1, 'root': str(POKER), 'capturedAt': datetime.now(timezone.utc).isoformat(), 'entriesSha256': entries_hash(entries), 'entries': entries}


def write_evidence(path, value):
    resolved = path.resolve()
    if not resolved.is_relative_to(PROJECT):
        raise ValueError('Evidence output must remain inside Guandan-Lab')
    resolved.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--compare', type=Path, required=True)
    parser.add_argument('--after', type=Path)
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    before = json.loads(args.compare.read_text())
    if before['root'] != str(POKER) or before['entriesSha256'] != entries_hash(before['entries']):
        raise ValueError('Baseline path or integrity mismatch')
    after = capture()
    old = {entry['path']: entry for entry in before['entries']}
    new = {entry['path']: entry for entry in after['entries']}
    added = sorted(new.keys() - old.keys())
    removed = sorted(old.keys() - new.keys())
    changed = sorted(path for path in old.keys() & new.keys() if old[path] != new[path])
    report = {
        'unchanged': not (added or removed or changed),
        'beforeCapturedAt': before['capturedAt'],
        'afterCapturedAt': after['capturedAt'],
        'fileCountBefore': sum(entry['kind'] == 'file' for entry in before['entries']),
        'fileCountAfter': sum(entry['kind'] == 'file' for entry in after['entries']),
        'directoryCount': sum(entry['kind'] == 'directory' for entry in after['entries']),
        'symlinkCount': sum(entry['kind'] == 'symlink' for entry in after['entries']),
        'beforeEntriesSha256': before['entriesSha256'],
        'afterEntriesSha256': after['entriesSha256'],
        'added': added, 'removed': removed, 'changed': changed,
    }
    if args.after:
        write_evidence(args.after, after)
    if args.report:
        write_evidence(args.report, report)
    print(json.dumps(report, ensure_ascii=False))
    if not report['unchanged']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
