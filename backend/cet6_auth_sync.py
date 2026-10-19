"""CET-6 authentication and lossless snapshot storage (stdlib only)."""
import base64
import binascii
import hashlib
import hmac
import json
import re
import secrets
import smtplib
import sqlite3
import ssl
import threading
import time
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from pathlib import Path

DB_PATH = Path('/home/ubuntu/.hermes-personal/briefing-site/data/cet6_user_storage.db')
MAIL_CONFIG = Path('/home/ubuntu/.hermes-personal/mail-watcher/config.json')
EMAIL = re.compile(r'[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+\Z')
MAX_BODY = 16 * 1024 * 1024
AVATAR_KEYS = frozenset(('', 'clay', 'sage', 'ocean', 'sand', 'iris', 'rose', 'slate', 'citrus'))
MAX_AVATAR_LENGTH = 200_000
AVATAR_DATA_URL = re.compile(r'data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})\Z')
USER_FIELDS = ('id', 'email', 'nickname', 'avatar', 'created_at')
_DATABASE_LOCK = threading.Lock()


def is_valid_avatar(avatar: str) -> bool:
    if not isinstance(avatar, str) or len(avatar) > MAX_AVATAR_LENGTH:
        return False
    if avatar in AVATAR_KEYS:
        return True
    match = AVATAR_DATA_URL.fullmatch(avatar)
    if not match:
        return False
    try:
        image = base64.b64decode(match[2], validate=True)
    except (ValueError, binascii.Error):
        return False
    # Only raster formats: reject SVG/HTML disguised as an allowed MIME type.
    if b'<svg' in image.lower() or b'javascript:' in image.lower():
        return False
    return {'png': image.startswith(b'\x89PNG\r\n\x1a\n'),
            'jpeg': image.startswith(b'\xff\xd8\xff'),
            'webp': image.startswith(b'RIFF') and image[8:12] == b'WEBP'}.get(match[1], False)


def public_user(user):
    return {key: (user[key] or '') if key in ('nickname', 'avatar') else user[key] for key in USER_FIELDS}


PASSWORD_RULE_MESSAGE = '密码长度需为 8–24 位，且至少包含数字、大写字母、小写字母、特殊符号中的 2 种'


def validate_password_strength(password):
    return (isinstance(password, str) and 8 <= len(password) <= 24
            and sum(bool(re.search(pattern, password)) for pattern in
                    (r'[0-9]', r'[a-z]', r'[A-Z]', r'[^a-zA-Z0-9]')) >= 2)


def database():
    # Serialize first-open WAL/schema setup across HTTP worker threads.
    with _DATABASE_LOCK:
        return _open_database()


def _open_database():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=20)
    DB_PATH.chmod(0o600)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA journal_mode=WAL')
    db.executescript('''
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password_hash TEXT,salt TEXT,created_at REAL,updated_at REAL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT,device TEXT,created_at REAL,expires_at REAL);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS verification_codes(email TEXT PRIMARY KEY,code TEXT,expire_at REAL,attempts INTEGER,created_at REAL);
    CREATE TABLE IF NOT EXISTS user_data(user_id TEXT,store_name TEXT,data_json TEXT,updated_at REAL,PRIMARY KEY(user_id,store_name));
    CREATE TABLE IF NOT EXISTS auth_rate_limits(scope TEXT,key TEXT,created_at REAL);
    CREATE INDEX IF NOT EXISTS auth_rate_key ON auth_rate_limits(scope,key,created_at);
    ''')
    for column in ('nickname', 'avatar'):
        try:
            db.execute(f'ALTER TABLE users ADD COLUMN {column} TEXT')
        except sqlite3.OperationalError as exc:
            if 'duplicate column name' not in str(exc).lower():
                db.close()
                raise
    db.commit()
    return db


def _send_verification_email(to_email: str, code: str) -> tuple[bool, str]:
    try:
        config = json.loads(MAIL_CONFIG.read_text())
        account = next(a for a in config['accounts'] if a['email'].lower() == '32096231@qq.com')
        message = EmailMessage()
        message['From'] = f'CET-6 真题伴读 <{account["email"]}>'
        message['To'] = to_email
        message['Subject'] = '【CET-6 真题伴读】您的注册验证码'
        message['Date'] = formatdate(localtime=True)
        message['Message-ID'] = make_msgid(domain='qq.com')
        message.set_content(f'您的验证码是 {code}，10 分钟内有效。如非本人操作，请忽略。')
        message.add_alternative(f'''<div style="background:#f5f5f7;padding:32px;font-family:Arial,sans-serif"><div style="max-width:440px;margin:auto;background:white;padding:32px;border-radius:20px"><h2>CET-6 真题伴读</h2><p>使用以下验证码完成注册或登录</p><p style="font-size:36px;letter-spacing:8px;font-weight:bold;color:#a64b35">{code}</p><p>验证码 10 分钟内有效，请勿向他人透露。</p><p style="color:#777">如非本人操作，请忽略此邮件。</p></div></div>''', subtype='html')
        with smtplib.SMTP_SSL('smtp.qq.com', 465, timeout=20, context=ssl.create_default_context()) as smtp:
            smtp.login(account['email'], account['auth_code'])
            smtp.send_message(message)
        return True, ''
    except smtplib.SMTPResponseException as exc:
        return False, f'邮箱服务拒绝发信（SMTP {exc.smtp_code}）'
    except (OSError, KeyError, ValueError, StopIteration, smtplib.SMTPException) as exc:
        return False, f'邮件发送失败（{type(exc).__name__}），请稍后重试'


def timestamp(value):
    if not isinstance(value, dict):
        return 0
    return max([0] + [v for k, v in value.items() if k in ('updated_at', 'updatedAt', 'last_reviewed_at', 'added_at', 'end_time', 'start_time', 'sectionABUpdatedAt', 'timestamp', 'lastStudiedAt', 'lastRetestAt') and isinstance(v, (int, float))])


def merge_value(key, a, b, ta=0, tb=0):
    if a is None:
        return b
    if b is None:
        return a
    if key == 'dashboard:checkedInDates' or key == 'dashboard:learningDays' or key.startswith('dashboard:notebook-good:'):
        return sorted(set(a + b)) if isinstance(a, list) and isinstance(b, list) else a
    if key.startswith(('study-duration:', 'shanbay:daily-duration:')) and isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return max(a, b)
    if key.startswith('dashboard:vocabulary-qualified:'):
        return a is True or b is True
    if isinstance(a, dict) and isinstance(b, dict):
        if key in ('reviewed_questions', 'wrong_question_retests', 'studyDuration'):
            return {k: merge_value(k, a.get(k), b.get(k), timestamp(a.get(k)) or ta, timestamp(b.get(k)) or tb) if key != 'studyDuration' else max(a.get(k, 0), b.get(k, 0)) for k in a.keys() | b.keys()}
        if ':progress:' in key:
            winner = b if timestamp(b) > timestamp(a) else a
            status = max((a.get('status', 'unlearned'), b.get('status', 'unlearned')), key=lambda s: {'unlearned': 0, 'learning': 1, 'mastered': 2}.get(s, 0))
            return {**a, **b, **winner, 'status': status, 'proficiency': max(a.get('proficiency', 0), b.get('proficiency', 0)), 'reviewCount': max(a.get('reviewCount', 0), b.get('reviewCount', 0))}
        if (key.endswith(':daily') or ':daily-archive:' in key or ':day-targets:' in key) and a.get('date') == b.get('date'):
            result = {**a, **b}
            for field in ('reviewedIds', 'newLearnedIds', 'extraCompletedIds', 'wordIds'):
                if field in a or field in b:
                    result[field] = sorted(set(a.get(field, []) + b.get(field, [])))
            return result
    return b if (tb or timestamp(b)) > (ta or timestamp(a)) else a


def merge_data(a, b):
    result = {}
    tombstones = {}
    for source in (a.get('tombstones'), b.get('tombstones')):
        for tombstone_id, deleted_at in (source or {}).items():
            if isinstance(deleted_at, (int, float)) and not isinstance(deleted_at, bool) and deleted_at > 0:
                tombstones[tombstone_id] = max(tombstones.get(tombstone_id, 0), deleted_at)
    for store, key in [('vocabulary', 'word'), ('attempts', 'attempt_id')]:
        def normalize(v):
            return {**v, 'stage': v.get('stage', 0), 'review_count': v.get('review_count', 0)} if store == 'vocabulary' else {**v, 'answers': v.get('answers', {})}
        # Records not updated after their tombstone are deleted, from either side, before they can contribute fields.
        def alive(v):
            deleted_at = tombstones.get(f'{store}:{v[key]}', 0)
            return not deleted_at or timestamp(v) > deleted_at
        records = {v[key]: normalize(v) for v in a.get(store, []) if alive(v)}
        for value in b.get(store, []):
            if not alive(value):
                continue
            old = records.get(value[key])
            if not old:
                records[value[key]] = normalize(value)
                continue
            winner = value if timestamp(value) > timestamp(old) else old
            merged = {**old, **value, **winner}
            if store == 'vocabulary':
                for field in ('stage', 'review_count'):
                    merged[field] = max(old.get(field, 0), value.get(field, 0))
                for field in ('contextSources', 'bookContexts'):
                    if field in old or field in value:
                        merged[field] = list({json.dumps(x, sort_keys=True): x for x in old.get(field, []) + value.get(field, [])}.values())
            else:
                merged['answers'] = {k: merge_value(k, old.get('answers', {}).get(k), value.get('answers', {}).get(k)) for k in old.get('answers', {}).keys() | value.get('answers', {}).keys()}
            records[value[key]] = merged
        result[store] = sorted(records.values(), key=lambda v: v[key])
    sa, sb = a.get('settings', {}), b.get('settings', {})
    ma, mb = a.get('settings_updated_at', {}), b.get('settings_updated_at', {})
    result['settings'] = {k: merge_value(k, sa.get(k), sb.get(k), ma.get(k, 0), mb.get(k, 0)) for k in sa.keys() | sb.keys()}
    result['settings_updated_at'] = {k: max(ma.get(k, 0), mb.get(k, 0)) for k in result['settings']}
    result['tombstones'] = tombstones
    return result


def valid_data(data):
    if not isinstance(data, dict) or set(data) - {'vocabulary', 'attempts', 'settings', 'settings_updated_at', 'tombstones'}:
        return False
    for store, key in [('vocabulary', 'word'), ('attempts', 'attempt_id')]:
        values = data.get(store, [])
        if not isinstance(values, list) or len(values) > 100000:
            return False
        for v in values:
            if not isinstance(v, dict) or not isinstance(v.get(key), str) or not 0 < len(v[key]) <= 500:
                return False
            if any(field in v and (not isinstance(v[field], (int, float)) or isinstance(v[field], bool) or v[field] < 0) for field in ('stage', 'review_count')):
                return False
            if store == 'attempts' and (not isinstance(v.get('answers', {}), dict) or any(not isinstance(x, dict) for x in v.get('answers', {}).values())):
                return False
            if any(field in v and not isinstance(v[field], list) for field in ('contextSources', 'bookContexts')):
                return False
    if not isinstance(data.get('settings', {}), dict) or not isinstance(data.get('settings_updated_at', {}), dict):
        return False
    if any(not isinstance(v, (int, float)) or isinstance(v, bool) or not 0 <= v <= time.time()*1000+300000 for v in data.get('settings_updated_at', {}).values()):
        return False
    tombstones = data.get('tombstones', {})
    if not isinstance(tombstones, dict) or len(tombstones) > 100000:
        return False
    for tombstone_id, deleted_at in tombstones.items():
        if not isinstance(tombstone_id, str) or not tombstone_id.startswith(('vocabulary:', 'attempts:')) or len(tombstone_id) > 520:
            return False
        if not isinstance(deleted_at, (int, float)) or isinstance(deleted_at, bool) or not 0 < deleted_at <= time.time()*1000+300000:
            return False
    # Validate shape-sensitive merge fields before entering a write transaction.
    for key, value in data.get('settings', {}).items():
        if key.startswith('_sync:') or re.search(r'token|password|secret|api.?key', key, re.I):
            return False
        if key in ('dashboard:checkedInDates', 'dashboard:learningDays') or key.startswith('dashboard:notebook-good:'):
            if not isinstance(value, list) or any(not isinstance(x, str) for x in value):
                return False
        if key.startswith(('study-duration:', 'shanbay:daily-duration:')) and (not isinstance(value, (int, float)) or value < 0):
            return False
        if key in ('reviewed_questions', 'wrong_question_retests', 'studyDuration') and not isinstance(value, dict):
            return False
        if isinstance(value, dict):
            for field in ('reviewedIds', 'newLearnedIds', 'extraCompletedIds', 'wordIds'):
                if field in value and (not isinstance(value[field], list) or any(not isinstance(x, str) for x in value[field])):
                    return False
    return True


def rate_limit(db, scope, key, limit, now):
    count = db.execute('SELECT COUNT(*) FROM auth_rate_limits WHERE scope=? AND key=? AND created_at>?', (scope, key, now-60)).fetchone()[0]
    if count >= limit:
        return False
    db.execute('INSERT INTO auth_rate_limits VALUES(?,?,?)', (scope, key, now))
    return True


def dispatch(method, path, payload, token, ip, device):
    now = time.time()
    def error(status, message):
        return status, {'ok': False, 'error': message}
    db = database()
    try:
        with db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('DELETE FROM auth_rate_limits WHERE created_at<?', (now-60,))
            db.execute('DELETE FROM sessions WHERE expires_at<?', (now,))
            if path == '/api/auth/send-code' and method == 'POST':
                email = payload.get('email', '')
                if not isinstance(email, str) or len(email) > 254 or not EMAIL.fullmatch(email.strip()):
                    return error(400, '邮箱格式不正确')
                email = email.strip().lower()
                if not rate_limit(db, 'send-ip', ip, 3, now) or not rate_limit(db, 'send-email', email, 1, now):
                    return error(429, '发送过于频繁，请 60 秒后重试')
                code = f'{secrets.randbelow(1000000):06d}'
                db.execute('INSERT OR REPLACE INTO verification_codes VALUES(?,?,?,?,?)', (email, hashlib.sha256((email+code).encode()).hexdigest(), now+600, 0, now))
                # Persist reservation before SMTP so concurrent requests cannot double-send.
                db.commit()
                ok, reason = _send_verification_email(email, code)
                if not ok:
                    db.execute('DELETE FROM verification_codes WHERE email=? AND created_at=?', (email, now))
                    return error(500, reason)
                return 200, {'ok': True}
            if path in ('/api/auth/register', '/api/auth/login') and method == 'POST':
                email = payload.get('email', '')
                if not isinstance(email, str) or len(email) > 254 or not EMAIL.fullmatch(email.strip()):
                    return error(400, '邮箱格式不正确')
                email = email.strip().lower()
                if not rate_limit(db, 'login-ip', ip, 30, now) or not rate_limit(db, 'login-email', email, 10, now):
                    return error(429, '尝试过于频繁，请稍后重试')
                user = db.execute('SELECT * FROM users WHERE email=?', (email,)).fetchone()
                register = path.endswith('/register')
                password = payload.get('password', '')
                if register and not validate_password_strength(password):
                    return error(400, PASSWORD_RULE_MESSAGE)
                if register or 'code' in payload:
                    code = payload.get('code', '')
                    saved = db.execute('SELECT * FROM verification_codes WHERE email=?', (email,)).fetchone()
                    if not saved or saved['expire_at'] <= now or saved['attempts'] >= 5:
                        return error(400, '验证码已失效，请重新获取')
                    if not isinstance(code, str) or not re.fullmatch(r'[0-9]{6}', code) or not hmac.compare_digest(saved['code'], hashlib.sha256((email+code).encode()).hexdigest()):
                        db.execute('UPDATE verification_codes SET attempts=attempts+1 WHERE email=?', (email,))
                        return error(400, '验证码错误，连续输错 5 次后失效')
                    if register and user:
                        return error(409, '该邮箱已注册，请直接登录')
                    if not register and not user:
                        return error(404, '该邮箱尚未注册，请先注册账号')
                    db.execute('DELETE FROM verification_codes WHERE email=?', (email,))
                else:
                    if not isinstance(password, str) or not 8 <= len(password) <= 128:
                        return error(401, '邮箱或密码错误')
                    salt = bytes.fromhex(user['salt']) if user else bytes(16)
                    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 100000).hex()
                    if not user or not hmac.compare_digest(digest, user['password_hash']):
                        return error(401, '邮箱或密码错误')
                if register:
                    salt = secrets.token_bytes(16)
                    uid = secrets.token_hex(16)
                    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 100000).hex()
                    db.execute('INSERT INTO users(id,email,password_hash,salt,created_at,updated_at) VALUES(?,?,?,?,?,?)', (uid, email, digest, salt.hex(), now, now))
                    user = db.execute('SELECT * FROM users WHERE id=?', (uid,)).fetchone()
                token = secrets.token_hex(32)
                db.execute('INSERT INTO sessions VALUES(?,?,?,?,?)', (token, user['id'], device[:300], now, now+30*86400))
                return 200, {'ok': True, 'token': token, 'user': public_user(user)}
            user = db.execute('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires_at>?', (token, now)).fetchone()
            if not user:
                return error(401, '登录已失效，请重新登录')
            if method == 'GET' and path == '/api/auth/me':
                return 200, {'ok': True, 'user': public_user(user)}
            if method == 'POST' and path == '/api/auth/profile':
                if set(payload) - {'nickname', 'avatar'}:
                    return error(400, '仅支持修改昵称和头像')
                nickname = payload.get('nickname', user['nickname'] or '')
                avatar = payload.get('avatar', user['avatar'] or '')
                if not isinstance(nickname, str) or ('nickname' in payload and not 1 <= len(nickname.strip()) <= 30):
                    return error(400, '昵称需为 1–30 个字符')
                if not is_valid_avatar(avatar):
                    return error(400, '请选择有效头像或上传 PNG、JPEG、WebP 图片（不超过 200,000 字符）')
                db.execute('UPDATE users SET nickname=?,avatar=?,updated_at=? WHERE id=?', (nickname.strip(), avatar, now, user['id']))
                updated = db.execute('SELECT * FROM users WHERE id=?', (user['id'],)).fetchone()
                return 200, {'ok': True, 'user': public_user(updated)}
            if method == 'POST' and path == '/api/auth/logout':
                db.execute('DELETE FROM sessions WHERE token=?', (token,))
                return 200, {'ok': True}
            if path in ('/api/sync/pull', '/api/sync/push'):
                data = {row['store_name']: json.loads(row['data_json']) for row in db.execute('SELECT * FROM user_data WHERE user_id=?', (user['id'],))}
                if method == 'GET' and path.endswith('/pull'):
                    return 200, {'ok': True, 'server_time': now, 'data': merge_data(data, {})}
                if method == 'POST' and path.endswith('/push'):
                    incoming = payload.get('data')
                    if not valid_data(incoming):
                        return error(400, '同步数据格式不正确')
                    merged = merge_data(data, incoming)
                    for name, value in merged.items():
                        db.execute('INSERT INTO user_data VALUES(?,?,?,?) ON CONFLICT(user_id,store_name) DO UPDATE SET data_json=excluded.data_json,updated_at=excluded.updated_at', (user['id'], name, json.dumps(value, ensure_ascii=False, allow_nan=False), now))
                    return 200, {'ok': True, 'server_time': now}
            return error(405, '请求方法不支持')
    finally:
        db.close()


SYNC_SCHEMA_REQUIRED = 2


def client_sync_schema(value):
    """Parse X-Sync-Schema; anything missing or malformed counts as schema 0."""
    value = (value or '').strip()
    return int(value) if re.fullmatch(r'[0-9]{1,6}', value) else 0


def handle(handler, method):
    """Return True for owned routes; preserve all existing site routes."""
    from urllib.parse import urlsplit
    path = urlsplit(handler.path).path
    if not path.startswith(('/api/auth/', '/api/sync/')):
        return False
    try:
        # Version gate: pre-tombstone clients (or stale service-worker shells) must never merge into the cloud.
        if path == '/api/sync/push' and client_sync_schema(handler.headers.get('X-Sync-Schema')) < SYNC_SCHEMA_REQUIRED:
            handler.close_connection = True
            handler._send_json(426, {'ok': False, 'error': '客户端版本过低，请刷新应用重试', 'code': 'SCHEMA_UPGRADE_REQUIRED', 'required_schema': SYNC_SCHEMA_REQUIRED})
            return True
        payload = {}
        if method == 'POST':
            lengths = handler.headers.get_all('Content-Length', [])
            if handler.headers.get('Transfer-Encoding') or len(lengths) != 1 or not lengths[0].isdigit():
                handler._send_json(400, {'ok': False, 'error': '请求正文格式不正确'})
                return True
            size = int(lengths[0])
            body_limit = MAX_BODY if path == '/api/sync/push' else MAX_AVATAR_LENGTH + 4096 if path == '/api/auth/profile' else 4096
            if size > body_limit:
                handler.close_connection = True
                handler._send_json(413, {'ok': False, 'error': '请求数据过大'})
                return True
            payload = json.loads(handler.rfile.read(size).decode(), parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
            if not isinstance(payload, dict):
                raise ValueError()
        auth = handler.headers.get('Authorization', '')
        token = auth[7:] if auth.startswith('Bearer ') else ''
        status, body = dispatch(method, path, payload, token, handler.client_address[0], handler.headers.get('User-Agent', ''))
        handler._send_json(status, body)
    except (ValueError, UnicodeError, TypeError):
        handler._send_json(400, {'ok': False, 'error': '请求数据格式不正确'})
    except Exception:
        handler._send_json(500, {'ok': False, 'error': '服务暂时不可用，请稍后重试'})
    return True
