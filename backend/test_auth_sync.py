"""Isolated HTTP tests; email is captured in memory, production data is never touched."""
import concurrent.futures
import base64
import hashlib
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import sqlite3
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))
import cet6_auth_sync as auth

PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=')


def avatar_url(image=PNG, subtype='png'):
    return f'data:image/{subtype};base64,' + base64.b64encode(image).decode('ascii')


class AvatarValidationTest(unittest.TestCase):
    def test_presets_and_raster_data_urls(self):
        for avatar in (*auth.AVATAR_KEYS, avatar_url(), avatar_url(b'\xff\xd8\xff\xe0image', 'jpeg'),
                       avatar_url(b'RIFF\x04\x00\x00\x00WEBPimage', 'webp')):
            with self.subTest(avatar=avatar[:60]):
                self.assertTrue(auth.is_valid_avatar(avatar))

    def test_size_boundary(self):
        near_limit = avatar_url(PNG + bytes((auth.MAX_AVATAR_LENGTH - 22) // 4 * 3 - len(PNG)))
        self.assertLessEqual(len(near_limit), 200_000)
        self.assertGreater(len(near_limit), 199_990)
        self.assertTrue(auth.is_valid_avatar(near_limit))
        self.assertFalse(auth.is_valid_avatar(near_limit + 'AAAA'))

    def test_invalid_and_malicious_data_urls(self):
        invalid = (None, 123, [], {}, 'unknown', 'javascript:alert(1)', '<svg onload=alert(1)>',
                   'https://example.com/a.png', 'data:image/png;base64,', 'data:image/png;base64,!!!!',
                   'data:image/png;base64,AAAAA', 'data:image/png;base64,' + base64.b64encode(PNG).decode().rstrip('='),
                   'data:image/png;base64,' + 'a' * 200_000, avatar_url(b'<svg onload=alert(1)>'),
                   avatar_url(b'javascript:alert(1)'), avatar_url(PNG + b'<svg onload=alert(1)>'),
                   avatar_url(PNG + b'JAVASCRIPT:alert(1)'), avatar_url(PNG, 'svg+xml'), avatar_url(PNG, 'gif'),
                   avatar_url(PNG, 'jpeg'), avatar_url(PNG) + '\n',
                   'data:image/png;charset=utf-8;base64,' + base64.b64encode(PNG).decode(),
                   'data:image/svg+xml,%3Csvg%20onload=alert(1)%3E')
        for avatar in invalid:
            with self.subTest(avatar=str(avatar)[:80]):
                self.assertFalse(auth.is_valid_avatar(avatar))


class AuthSyncTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path('/home/ubuntu/.hermes-personal/briefing-site/server.py')
        if path.is_file():
            sys.path.insert(0, str(path.parent))
            spec = importlib.util.spec_from_file_location('cet6_test_site', path)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            # On the host, also exercise the actual deployed route integration.
            module._cet6_handle = auth.handle
            cls.server = module.make_server(path.parent / 'public', host='127.0.0.1', port=0)
        else:
            class Handler(BaseHTTPRequestHandler):
                def _send_json(self, status, payload):
                    body = json.dumps(payload).encode()
                    self.send_response(status)
                    self.send_header('Content-Type', 'application/json')
                    self.send_header('Content-Length', str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)

                def do_GET(self):
                    auth.handle(self, 'GET')

                def do_POST(self):
                    auth.handle(self, 'POST')

                def log_message(self, *_):
                    pass
            cls.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old_path = auth.DB_PATH
        auth.DB_PATH = Path(self.temp.name)/'data/users.db'
        self.codes = {}
        self.mail = patch.object(auth, '_send_verification_email', side_effect=self.capture)
        self.mail.start()

    def tearDown(self):
        self.mail.stop()
        auth.DB_PATH = self.old_path
        self.temp.cleanup()

    def capture(self, email, code):
        self.codes[email] = code
        return True, ''

    def request(self, path, data=None, token='', raw=None, schema='2'):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=15)
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['Authorization'] = 'Bearer '+token
        if schema is not None:
            headers['X-Sync-Schema'] = schema
        body = raw if raw is not None else (json.dumps(data) if data is not None else None)
        conn.request('POST' if body is not None else 'GET', path, body, headers)
        response = conn.getresponse()
        result = response.status, json.loads(response.read())
        conn.close()
        return result

    def register(self, email='a@example.com'):
        self.assertEqual(self.request('/api/auth/send-code', {'email': email})[0], 200)
        code = self.codes[email]
        self.assertRegex(code, r'^\d{6}$')
        status, result = self.request('/api/auth/register', {'email': email, 'code': code, 'password': 'test-password'})
        self.assertEqual(status, 200, result)
        self.assertEqual(len(result['token']), 64)
        return result

    def test_register_password_login_logout_and_isolation(self):
        a = self.register()
        self.assertEqual(self.request('/api/auth/me', token=a['token'])[1]['user']['email'], 'a@example.com')
        db = auth.database()
        row = db.execute('SELECT * FROM users').fetchone()
        self.assertEqual(row['password_hash'], hashlib.pbkdf2_hmac('sha256', b'test-password', bytes.fromhex(row['salt']), 100000).hex())
        self.assertNotEqual(row['password_hash'], 'test-password')
        self.assertEqual(db.execute('PRAGMA journal_mode').fetchone()[0], 'wal')
        db.close()
        self.assertEqual(self.request('/api/auth/login', {'email': 'a@example.com', 'password': 'bad-password'})[0], 401)
        b = self.register('b@example.com')
        data = {'vocabulary': [{'word': 'persist', 'stage': 3}], 'attempts': [], 'settings': {}}
        self.assertEqual(self.request('/api/sync/push', {'data': data}, a['token'])[0], 200)
        self.assertEqual(self.request('/api/sync/pull', token=b['token'])[1]['data']['vocabulary'], [])
        status, logged = self.request('/api/auth/login', {'email': 'A@example.com', 'password': 'test-password'})
        self.assertEqual(status, 200)
        self.assertEqual(self.request('/api/auth/logout', {}, logged['token'])[0], 200)
        self.assertEqual(self.request('/api/auth/me', token=logged['token'])[0], 401)
        self.assertEqual(self.request('/api/sync/pull')[0], 401)

    def test_password_strength_boundaries(self):
        valid = ('abcdefg1', 'ABCDEFG1', 'abcdefgA', 'abcdefg!', '1234567!', 'ABCDEFG!', 'a' * 23 + '1', '😀' * 7 + 'a')
        invalid = ('', 'abcde1!', 'a' * 25, 'a' * 24 + '1', '12345678', 'abcdefgh', 'ABCDEFGH', '!!!!!!!!', None, 12345678)
        for password in valid:
            with self.subTest(password=password):
                self.assertTrue(auth.validate_password_strength(password))
        for password in invalid:
            with self.subTest(password=password):
                self.assertFalse(auth.validate_password_strength(password))
                status, result = self.request('/api/auth/register', {'email': 'strength@example.com', 'password': password, 'code': '123456'})
                self.assertEqual(status, 400)
                self.assertEqual(result['error'], auth.PASSWORD_RULE_MESSAGE)

    def test_profile_persistence_partial_updates_and_isolation(self):
        a = self.register()
        self.assertEqual(a['user']['nickname'], '')
        self.assertEqual(a['user']['avatar'], '')
        b = self.register('b@example.com')
        token = a['token']
        status, result = self.request('/api/auth/profile', {'nickname': '  学习者 😀  ', 'avatar': 'sage'}, token)
        self.assertEqual(status, 200)
        expected = {**a['user'], 'nickname': '学习者 😀', 'avatar': 'sage'}
        self.assertEqual(result, {'ok': True, 'user': expected})
        self.assertEqual(self.request('/api/auth/me', token=token)[1]['user'], expected)
        self.assertEqual(self.request('/api/auth/me', token=b['token'])[1]['user'], b['user'])
        with auth.database() as db:
            row = db.execute('SELECT * FROM users WHERE id=?', (a['user']['id'],)).fetchone()
            self.assertEqual((row['nickname'], row['avatar']), ('学习者 😀', 'sage'))
            self.assertGreater(row['updated_at'], row['created_at'])
        status, login = self.request('/api/auth/login', {'email': 'a@example.com', 'password': 'test-password'})
        self.assertEqual(status, 200)
        self.assertEqual(login['user'], expected)
        for avatar in auth.AVATAR_KEYS:
            status, result = self.request('/api/auth/profile', {'avatar': avatar}, token)
            self.assertEqual(status, 200)
            self.assertEqual(result['user']['nickname'], expected['nickname'])
            self.assertEqual(result['user']['avatar'], avatar)
        for nickname in ('字' * 30, '😀' * 30):
            status, result = self.request('/api/auth/profile', {'nickname': nickname}, token)
            self.assertEqual(status, 200)
            self.assertEqual(result['user']['nickname'], nickname)

    def test_profile_validation_is_atomic_and_requires_valid_session(self):
        a = self.register()
        token = a['token']
        before = self.request('/api/auth/me', token=token)[1]['user']
        for payload in ({'nickname': ''}, {'nickname': '   '}, {'nickname': '字' * 31}, {'nickname': None}, {'nickname': 123},
                        {'nickname': 'Valid', 'avatar': '../image.svg'}, {'avatar': 'javascript:alert(1)'},
                        {'avatar': 'https://example.com/image.png'}, {'avatar': '<svg onload=alert(1)>'},
                        {'avatar': None}, {'avatar': []}, {'avatar': 'unknown'}, {'email': 'other@example.com'}, {'id': 'other'}):
            with self.subTest(payload=payload):
                self.assertEqual(self.request('/api/auth/profile', payload, token)[0], 400)
                self.assertEqual(self.request('/api/auth/me', token=token)[1]['user'], before)
        for invalid_token in ('', 'invalid-session'):
            self.assertEqual(self.request('/api/auth/profile', {'nickname': 'Valid'}, invalid_token)[0], 401)
        with auth.database() as db:
            db.execute('UPDATE sessions SET expires_at=0 WHERE token=?', (token,))
        self.assertEqual(self.request('/api/auth/profile', {'nickname': 'Valid'}, token)[0], 401)

    def test_custom_avatar_persists_and_invalid_updates_are_atomic(self):
        a = self.register()
        b = self.register('b@example.com')
        custom = avatar_url()
        expected = {**a['user'], 'avatar': custom, 'nickname': '自定义头像'}
        status, result = self.request('/api/auth/profile', {'nickname': expected['nickname'], 'avatar': custom}, a['token'])
        self.assertEqual((status, result), (200, {'ok': True, 'user': expected}))
        self.assertEqual(self.request('/api/auth/me', token=a['token'])[1]['user'], expected)
        self.assertEqual(self.request('/api/auth/me', token=b['token'])[1]['user'], b['user'])
        with auth.database() as db:
            self.assertEqual(db.execute('SELECT avatar FROM users WHERE id=?', (a['user']['id'],)).fetchone()['avatar'], custom)
        self.assertEqual(self.request('/api/auth/login', {'email': a['user']['email'], 'password': 'test-password'})[1]['user'], expected)
        for invalid in (custom + 'a' * 200_000, avatar_url(b'<svg onload=alert(1)>'), 'data:image/png;base64,broken'):
            self.assertEqual(self.request('/api/auth/profile', {'nickname': '不能保存', 'avatar': invalid}, a['token'])[0], 400)
            self.assertEqual(self.request('/api/auth/me', token=a['token'])[1]['user'], expected)
        self.assertEqual(self.request('/api/auth/profile', {'nickname': '仅修改昵称'}, a['token'])[1]['user']['avatar'], custom)
        near_limit = avatar_url(PNG + bytes((auth.MAX_AVATAR_LENGTH - 22) // 4 * 3 - len(PNG)))
        self.assertEqual(self.request('/api/auth/profile', {'avatar': near_limit}, a['token'])[1]['user']['avatar'], near_limit)
        self.assertEqual(self.request('/api/auth/profile', {'avatar': custom + 'a' * 210_000}, a['token'])[0], 413)
        self.assertEqual(self.request('/api/auth/me', token=a['token'])[1]['user']['avatar'], near_limit)
        self.assertEqual(self.request('/api/auth/login', {'email': a['user']['email'], 'password': 'a' * 5000})[0], 413)
        self.assertEqual(self.request('/api/auth/profile', {'avatar': ''}, a['token'])[1]['user']['avatar'], '')

    def test_profile_migration_preserves_legacy_users_and_is_repeatable(self):
        auth.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(auth.DB_PATH) as db:
            db.execute('CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password_hash TEXT,salt TEXT,created_at REAL,updated_at REAL)')
            salt = bytes(16)
            digest = hashlib.pbkdf2_hmac('sha256', b'test-password', salt, 100000).hex()
            db.execute('INSERT INTO users VALUES(?,?,?,?,?,?)', ('legacy', 'legacy@example.com', digest, salt.hex(), 1, 1))
        for _ in range(3):
            db = auth.database()
            columns = [row['name'] for row in db.execute('PRAGMA table_info(users)')]
            self.assertEqual(columns.count('nickname'), 1)
            self.assertEqual(columns.count('avatar'), 1)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM users').fetchone()[0], 1)
            db.close()
        status, login = self.request('/api/auth/login', {'email': 'legacy@example.com', 'password': 'test-password'})
        self.assertEqual(status, 200)
        self.assertEqual(login['user'], {'id': 'legacy', 'email': 'legacy@example.com', 'nickname': '', 'avatar': '', 'created_at': 1})
        self.assertEqual(self.request('/api/auth/profile', {'nickname': '迁移成功', 'avatar': 'clay'}, login['token'])[0], 200)
        self.register()

    def test_password_rejection_preserves_code_and_boundary_passwords_login(self):
        for index, password in enumerate(('abcdefg1', 'a' * 23 + '1')):
            email = f'boundary{index}@example.com'
            self.assertEqual(self.request('/api/auth/send-code', {'email': email})[0], 200)
            code = self.codes[email]
            self.assertEqual(self.request('/api/auth/register', {'email': email, 'password': 'weakweak', 'code': code})[0], 400)
            self.assertEqual(self.request('/api/auth/register', {'email': email, 'password': password, 'code': code})[0], 200)
            self.assertEqual(self.request('/api/auth/login', {'email': email, 'password': password})[0], 200)

    def test_code_attempt_limit_expiry_and_single_use(self):
        self.request('/api/auth/send-code', {'email': 'a@example.com'})
        code = self.codes['a@example.com']
        wrong = '000001' if code != '000001' else '000002'
        for _ in range(5):
            self.assertEqual(self.request('/api/auth/register', {'email':'a@example.com','code':wrong,'password':'test-password'})[0], 400)
        self.assertIn('失效', self.request('/api/auth/register', {'email':'a@example.com','code':code,'password':'test-password'})[1]['error'])
        db = auth.database()
        with db:
            db.execute('UPDATE verification_codes SET attempts=0,expire_at=?', (time.time()-1,))
        db.close()
        self.assertEqual(self.request('/api/auth/register', {'email':'a@example.com','code':code,'password':'test-password'})[0], 400)
        b = self.register('b@example.com')
        self.assertEqual(self.request('/api/auth/login', {'email':'b@example.com','code':self.codes['b@example.com']})[0], 400)
        db = auth.database()
        with db:
            db.execute('DELETE FROM auth_rate_limits')
        db.close()
        self.request('/api/auth/send-code', {'email':'b@example.com'})
        self.assertEqual(self.request('/api/auth/login', {'email':'b@example.com','code':self.codes['b@example.com']})[0], 200)
        db = auth.database()
        with db:
            db.execute('UPDATE sessions SET expires_at=0 WHERE token=?', (b['token'],))
        db.close()
        self.assertEqual(self.request('/api/auth/me', token=b['token'])[0], 401)

    def test_send_limits_validation_and_mail_failure(self):
        self.assertEqual(self.request('/api/auth/send-code', {'email':'bad\nBcc:x@y.com'})[0], 400)
        self.assertEqual(self.request('/api/auth/send-code', {'email':33})[0], 400)
        for email in ('a@example.com','b@example.com','c@example.com'):
            self.assertEqual(self.request('/api/auth/send-code', {'email':email})[0], 200)
        self.assertEqual(self.request('/api/auth/send-code', {'email':'d@example.com'})[0], 429)
        self.assertEqual(self.request('/api/auth/send-code', {'email':'a@example.com'})[0], 429)
        db = auth.database()
        with db:
            db.execute('DELETE FROM auth_rate_limits')
        db.close()
        with patch.object(auth, '_send_verification_email', return_value=(False, 'SMTP 测试失败')):
            self.assertEqual(self.request('/api/auth/send-code', {'email':'d@example.com'})[0], 500)
        db = auth.database()
        self.assertIsNone(db.execute('SELECT * FROM verification_codes WHERE email=?', ('d@example.com',)).fetchone())
        db.close()

    def test_concurrent_send_reservation(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
            statuses = list(executor.map(lambda _: self.request('/api/auth/send-code', {'email':'a@example.com'})[0], range(2)))
        self.assertEqual(sorted(statuses), [200, 429])
        self.assertEqual(len(self.codes), 1)

    def test_sync_merges_empty_and_stale_snapshots(self):
        token = self.register()['token']
        a = {'vocabulary':[{'word':'merge','stage':5,'review_count':8,'updated_at':100,'sense_zh':'old'}], 'attempts':[{'attempt_id':'same','answers':{'a':{'timestamp':100,'selected_option_id':'A'}}}], 'settings':{'dashboard:checkedInDates':['2026-10-15'],'study-duration:practice:2026-10-16':1200,'shanbay:x:progress:1':{'status':'mastered','proficiency':5,'reviewCount':8,'lastStudiedAt':100}}}
        b = {'vocabulary':[{'word':'merge','stage':1,'review_count':2,'updated_at':200,'sense_zh':'new'}], 'attempts':[{'attempt_id':'same','answers':{'b':{'timestamp':200,'selected_option_id':'B'}}}], 'settings':{'dashboard:checkedInDates':['2026-10-16'],'study-duration:practice:2026-10-16':300}}
        self.assertEqual(self.request('/api/sync/push', {'data':a}, token)[0], 200)
        self.assertEqual(self.request('/api/sync/push', {'data':b}, token)[0], 200)
        self.request('/api/sync/push', {'data':{}}, token)
        data = self.request('/api/sync/pull', token=token)[1]['data']
        self.assertEqual(data['vocabulary'][0]['stage'], 5)
        self.assertEqual(data['vocabulary'][0]['sense_zh'], 'new')
        self.assertEqual(set(data['attempts'][0]['answers']), {'a','b'})
        self.assertEqual(data['settings']['dashboard:checkedInDates'], ['2026-10-15','2026-10-16'])
        self.assertEqual(data['settings']['study-duration:practice:2026-10-16'], 1200)
        for invalid in ({'vocabulary':'bad'}, {'vocabulary':[{'word':'x','stage':'oops'}]}, {'settings':{'dashboard:checkedInDates':{}}}, {'settings':{'apiKey':'secret'}}, {'settings_updated_at':{'x':1e20}}):
            self.assertEqual(self.request('/api/sync/push', {'data':invalid}, token)[0], 400)
        self.assertEqual(self.request('/api/sync/push', token=token, raw='{"data":NaN}')[0], 400)
        self.assertEqual(self.request('/api/sync/pull', token=token)[1]['data'], data)

    def test_push_requires_sync_schema_2(self):
        token = self.register()['token']
        data = {'vocabulary':[{'word':'gate','stage':1,'updated_at':100}]}
        for schema in (None, '1', '0', '', 'abc', '-2', '1.9'):
            status, body = self.request('/api/sync/push', {'data':data}, token, schema=schema)
            self.assertEqual(status, 426, schema)
            self.assertEqual(body, {'ok': False, 'error': '客户端版本过低，请刷新应用重试', 'code': 'SCHEMA_UPGRADE_REQUIRED', 'required_schema': 2})
        # Rejected pushes wrote nothing.
        self.assertEqual(self.request('/api/sync/pull', token=token, schema=None)[1]['data'].get('vocabulary', []), [])
        self.assertEqual(self.request('/api/sync/push', {'data':data}, token, schema='2')[0], 200)
        self.assertEqual(self.request('/api/sync/push', {'data':data}, token, schema='3')[0], 200)
        self.assertEqual(self.request('/api/sync/pull', token=token, schema=None)[1]['data']['vocabulary'][0]['word'], 'gate')

    def test_sync_tombstones_delete_and_recreate(self):
        token = self.register()['token']
        now = int(time.time()*1000)
        push = lambda data: self.assertEqual(self.request('/api/sync/push', {'data': data}, token)[0], 200)
        pull = lambda: self.request('/api/sync/pull', token=token)[1]['data']
        push({'vocabulary':[{'word':'abandon','stage':2,'updated_at':now-5000},{'word':'keep','updated_at':now-5000}], 'attempts':[{'attempt_id':'ab_x','start_time':now-5000,'answers':{}}]})
        # Deleting on one device removes the cloud copies and is persisted/pulled as a tombstone.
        push({'tombstones':{'vocabulary:abandon':now-1000,'attempts:ab_x':now-1000}})
        data = pull()
        self.assertEqual([v['word'] for v in data['vocabulary']], ['keep'])
        self.assertEqual(data['attempts'], [])
        self.assertEqual(data['tombstones'], {'vocabulary:abandon':now-1000,'attempts:ab_x':now-1000})
        # A stale device cannot resurrect them, and older tombstones never lower a newer one.
        push({'vocabulary':[{'word':'abandon','stage':9,'updated_at':now-5000}], 'attempts':[{'attempt_id':'ab_x','start_time':now-5000,'answers':{}}], 'tombstones':{'vocabulary:abandon':now-4000}})
        data = pull()
        self.assertEqual([v['word'] for v in data['vocabulary']], ['keep'])
        self.assertEqual(data['attempts'], [])
        self.assertEqual(data['tombstones']['vocabulary:abandon'], now-1000)
        # Re-creating after the deletion keeps the new record without inheriting stale fields.
        push({'vocabulary':[{'word':'abandon','stage':0,'updated_at':now}], 'attempts':[{'attempt_id':'ab_x','start_time':now,'answers':{}}]})
        data = pull()
        self.assertEqual({v['word']: v['stage'] for v in data['vocabulary']}, {'abandon':0, 'keep':0})
        self.assertEqual([a['attempt_id'] for a in data['attempts']], ['ab_x'])
        self.assertEqual(pull(), data)
        # Malformed tombstones are rejected atomically.
        for invalid in ({'tombstones':[]}, {'tombstones':{'vocabulary:x':'1'}}, {'tombstones':{'vocabulary:x':0}}, {'tombstones':{'vocabulary:x':True}}, {'tombstones':{'vocabulary:x':now*10}}, {'tombstones':{'other:x':1}}, {'tombstones':{'vocabulary:'+'x'*600:1}}):
            with self.subTest(invalid=invalid):
                self.assertEqual(self.request('/api/sync/push', {'data':invalid}, token)[0], 400)
        self.assertEqual(pull(), data)

if __name__ == '__main__':
    unittest.main()
