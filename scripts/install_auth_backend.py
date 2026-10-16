#!/usr/bin/env python3
"""Install the tracked CET-6 module and idempotently wire the existing site handler."""
from pathlib import Path
import shutil
import py_compile
import datetime

ROOT = Path(__file__).resolve().parents[1]
SITE = Path('/home/ubuntu/.hermes-personal/briefing-site')
server = SITE / 'server.py'
source = server.read_text()
if 'from cet6_auth_sync import handle as _cet6_handle' not in source:
    backup = SITE / ('server.py.before-cet6-auth-' + datetime.datetime.now().strftime('%Y%m%d%H%M%S'))
    shutil.copy2(server, backup)
    source = source.replace('import mimetypes\n', 'import mimetypes\nfrom cet6_auth_sync import handle as _cet6_handle\n')
    for method in ('GET', 'POST'):
        marker = f'    def do_{method}(self):'
        start = source.index(marker)
        newline = source.index('\n', start)
        source = source[:newline+1] + f'        if _cet6_handle(self, "{method}"):\n            return\n' + source[newline+1:]
    server.write_text(source)
shutil.copy2(ROOT / 'backend/cet6_auth_sync.py', SITE / 'cet6_auth_sync.py')
py_compile.compile(str(server), doraise=True)
py_compile.compile(str(SITE / 'cet6_auth_sync.py'), doraise=True)
print('CET-6 backend installed; restart briefing-site using the services runbook.')
