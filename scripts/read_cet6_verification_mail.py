#!/usr/bin/env python3
"""E2E helper: read only a CET-6 code sent to the configured primary mailbox.
Only the code is written to stdout, for consumption by the test process.
"""
import email
import email.header
import email.utils
import hashlib
import imaplib
import json
from pathlib import Path
import re
import sqlite3
import sys
import time

config = json.loads(Path('/home/ubuntu/.hermes-personal/mail-watcher/config.json').read_text())
account = next(a for a in config['accounts'] if a['email'] == '32096231@qq.com')
since = float(sys.argv[1])
deadline = time.time() + 70
with imaplib.IMAP4_SSL(account['server'], account['port'], timeout=20) as mailbox:
    mailbox.login(account['email'], account['auth_code'])
    while time.time() < deadline:
        mailbox.select('INBOX', readonly=True)
        _, ids = mailbox.uid('search', None, 'ALL')
        for uid in ids[0].split()[-15:][::-1]:
            _, data = mailbox.uid('fetch', uid, '(BODY.PEEK[])')
            raw = next((entry[1] for entry in data if isinstance(entry, tuple)), None)
            if not raw:
                continue
            message = email.message_from_bytes(raw)
            date = email.utils.parsedate_to_datetime(message['Date']).timestamp() if message.get('Date') else time.time()
            if date < since - 5:
                continue
            subject = str(email.header.make_header(email.header.decode_header(message.get('Subject', ''))))
            if 'CET-6' not in subject:
                continue
            for part in message.walk():
                if part.get_content_type() != 'text/plain':
                    continue
                body = (part.get_payload(decode=True) or b'').decode(part.get_content_charset() or 'utf-8', errors='replace')
                match = re.search(r'(?<!\d)(\d{6})(?!\d)', body)
                if match:
                    code = match[1]
                    # Match the active send reservation; old mail never satisfies a new run.
                    with sqlite3.connect('/home/ubuntu/.hermes-personal/briefing-site/data/cet6_user_storage.db') as db:
                        saved = db.execute('SELECT code FROM verification_codes WHERE email=?', (account['email'],)).fetchone()
                    if saved and saved[0] == hashlib.sha256((account['email']+code).encode()).hexdigest():
                        print(code)
                        sys.exit(0)
        time.sleep(2)
raise SystemExit('No matching CET-6 verification email received before timeout')
