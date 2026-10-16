#!/usr/bin/env python3
"""Publish the validated single-file SPA to all three authorized destinations."""
import datetime, hashlib, json, os, shutil
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
DATA = Path('/home/ubuntu/cet6-data')
SITE = Path('/home/ubuntu/.hermes-personal/briefing-site/public/files')
NAMES = ['cet6-app.html', 'cet6-master-workspace.html', 'cet6-master-demo.html']
ICON_NAMES = ['cet6-icon.svg', 'apple-touch-icon.png', 'cet6-icon-192.png', 'cet6-icon-512.png', 'sw.js', 'cet6-manifest.json']
DATA_NAMES = ['shanbay_cet6_core_1854.json', 'book_cet6_lianlian_6731.json', 'book_cet6_xdf_luanxu_4264.json', 'book_cet6_shanguo_5422.json']

def main():
    payload = (APP / 'dist/index.html').read_bytes()
    assert b'<script type="module"' in payload and len(payload) > 1_000_000
    digest = hashlib.sha256(payload).hexdigest()
    now = datetime.datetime.now(datetime.timezone.utc)
    backup = DATA / 'ground_truth/backups' / now.strftime('%Y%m%d-%H%M%S-web')
    backup.mkdir(parents=True)
    assets = []
    # Publish static resources before the HTML that references them.
    for name in ICON_NAMES:
        content = (APP / 'dist' / name).read_bytes()
        target = SITE / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            (backup / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(target, backup / name)
        temporary = target.with_name(target.name + '.tmp')
        temporary.write_bytes(content)
        temporary.chmod(0o644)
        os.replace(temporary, target)
        if name in ('sw.js', 'cet6-manifest.json'):
            root_target = SITE.parent / name
            shutil.copy2(target, root_target)
        asset_digest = hashlib.sha256(content).hexdigest()
        assert hashlib.sha256(target.read_bytes()).hexdigest() == asset_digest
        assets.append({'path': str(target), 'sha256': asset_digest, 'bytes': len(content)})
    # The site serves application data at /data/, while /files/ accepts flat attachment names only.
    for name in DATA_NAMES:
        content = (APP / 'dist/data' / name).read_bytes()
        assert content == (APP / 'public/data' / name).read_bytes(), 'Rebuild after changing book data'
        target = SITE.parent / 'data' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists() or target.read_bytes() != content:
            if target.exists():
                (backup / 'data').mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, backup / 'data' / name)
            temporary = target.with_name(target.name + '.tmp')
            temporary.write_bytes(content)
            temporary.chmod(0o644)
            os.replace(temporary, target)
        asset_digest = hashlib.sha256(content).hexdigest()
        assert hashlib.sha256(target.read_bytes()).hexdigest() == asset_digest
        assets.append({'path': str(target), 'url': '/data/' + name, 'sha256': asset_digest, 'bytes': len(content)})
    published = []
    for name in NAMES:
        target = SITE / name
        if target.exists():
            shutil.copy2(target, backup / name)
        temporary = target.with_suffix('.html.tmp')
        temporary.write_bytes(payload)
        temporary.chmod(0o644)
        os.replace(temporary, target)
        assert hashlib.sha256(target.read_bytes()).hexdigest() == digest
        published.append({'path': str(target), 'sha256': digest, 'bytes': len(payload)})
    report = {'published_at': now.isoformat(), 'backup_directory': str(backup), 'files': published, 'assets': assets}
    (APP / 'verification/github-ground-truth-deployment.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
