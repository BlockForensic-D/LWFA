#!/usr/bin/env python3
"""Verify the prepared repository file inventory."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / 'reproducibility/file-manifest.json').read_text())
errors = []
for name, digest in manifest['files'].items():
    target = root / name
    if root not in target.resolve().parents or target.is_symlink() or not target.is_file():
        errors.append(name + ': MISSING_OR_INVALID')
    elif hashlib.sha256(target.read_bytes()).hexdigest() != digest:
        errors.append(name + ': HASH_MISMATCH')
if errors:
    raise SystemExit('\n'.join(errors))
print('REPOSITORY_FILES_MATCH:', len(manifest['files']))
