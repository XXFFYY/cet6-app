"""Serve the built UI and real profile API against a disposable SQLite database."""
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import signal
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
import cet6_auth_sync as auth


def stop_server(*_):
    raise SystemExit(0)


signal.signal(signal.SIGTERM, stop_server)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / 'dist'), **kwargs)

    def _send_json(self, status, payload):
        import json
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if not auth.handle(self, 'POST'):
            self.send_error(404)

    def do_GET(self):
        if not auth.handle(self, 'GET'):
            super().do_GET()

    def log_message(self, *_):
        pass


with tempfile.TemporaryDirectory(prefix='cet6-profile-e2e-') as directory:
    auth.DB_PATH = Path(directory) / 'users.db'
    salt = bytes(16)
    digest = hashlib.pbkdf2_hmac('sha256', b'ProfileTest1!', salt, 100000).hex()
    with auth.database() as db:
        db.execute('INSERT INTO users(id,email,password_hash,salt,created_at,updated_at) VALUES(?,?,?,?,?,?)',
                   ('profile-test', 'profile@example.com', digest, salt.hex(), time.time(), time.time()))
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    print(server.server_port, flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
