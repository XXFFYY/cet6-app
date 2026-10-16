const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/hermes-center-browser/node_modules/playwright');
const root = path.resolve(__dirname, '../..');
const out = path.join(root, 'verification/custom-avatar');
fs.mkdirSync(out, { recursive: true });
const checks = [], errors = [];
const record = message => { checks.push(message); console.log('PASS: ' + message); };

async function login(page) {
  const modal = page.getByTestId('user-auth-modal');
  await modal.waitFor();
  await page.getByLabel('邮箱地址', { exact: true }).fill('profile@example.com');
  await page.getByLabel('密码', { exact: true }).fill('ProfileTest1!');
  await modal.getByRole('button', { name: '登录', exact: true }).click();
  await modal.waitFor({ state: 'detached' });
}

async function readUser(page) {
  return page.evaluate(async () => (await (await fetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${localStorage.getItem('cet6_auth_token')}` },
  })).json()).user);
}

async function assertAccount(page, nickname) {
  const modal = page.getByTestId('user-auth-modal');
  await modal.waitFor();
  assert.deepEqual(await modal.evaluate(el => [...el.children].filter(child => !child.matches('.user-avatar'))
    .map(child => child.textContent.trim()).filter(Boolean)), [nickname, 'profile@example.com', '退出登录']);
  assert.equal(await modal.locator('.user-avatar').count(), 1);
  assert.equal(await modal.locator('.user-avatar').evaluate(el => el.getBoundingClientRect().width), 72);
  assert.equal(await modal.locator('dl,.auth-footnote,.auth-description,.auth-emblem').count(), 0);
  assert.equal(await modal.getAttribute('aria-describedby'), null);
  assert.equal(await modal.getByRole('button').count(), 2);
  assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
}

async function inspectPreview(page) {
  return page.locator('.avatar-upload img').evaluate(async img => {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 160;
    const context = canvas.getContext('2d');
    context.drawImage(img, 0, 0);
    return { width: img.naturalWidth, height: img.naturalHeight,
      corner: Array.from(context.getImageData(4, 4, 1, 1).data), source: img.src,
      center: Array.from(context.getImageData(80, 80, 1, 1).data),
      fit: getComputedStyle(img).objectFit };
  });
}

(async () => {
  const server = spawn('python3', ['-u', 'tests/helpers/profile_server.py'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser, safari;
  try {
    const port = await Promise.race([once(server.stdout, 'data').then(([data]) => Number(data.toString().trim())),
      once(server, 'exit').then(() => { throw new Error('Fixture server exited'); })]);
    assert.ok(port > 0);
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    safari = await webkit.launch({ headless: true });
    let fixtures;
    for (const [engine, name] of [[browser, 'chromium'], [safari, 'webkit-dark']]) {
      const page = await engine.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce',
        colorScheme: name.includes('dark') ? 'dark' : 'light', serviceWorkers: 'block' });
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${port}`);
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await login(page);
      const nav = page.getByTestId('user-center'), account = page.getByTestId('user-auth-modal');
      await nav.click();
      await assertAccount(page, name === 'chromium' ? 'profile' : '图片学习者');
      await page.getByRole('button', { name: '关闭用户中心' }).click();
      await account.waitFor({ state: 'detached' });
      await page.getByRole('navigation', { name: '底部主导航' }).getByRole('button', { name: '我的', exact: true }).click();
      const editor = page.getByTestId('edit-profile-modal');
      const edit = () => page.getByRole('button', { name: '编辑个人信息' }).click();
      await edit();
      await editor.waitFor();
      // Generate wide and tall color bars: a centered square must contain only green.
      fixtures ||= await page.evaluate(() => ['png', 'jpeg', 'webp'].map((type, index) => {
        const canvas = document.createElement('canvas'), tall = index === 1;
        canvas.width = tall ? 240 : 480; canvas.height = tall ? 480 : 240;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#00ff00'; ctx.fillRect(tall ? 0 : 120, tall ? 120 : 0, 240, 240);
        ctx.fillStyle = '#0000ff'; ctx.fillRect(tall ? 0 : 360, tall ? 360 : 0, tall ? 240 : 120, tall ? 120 : 240);
        return { name: `avatar.${type}`, mimeType: `image/${type}`, data: canvas.toDataURL(`image/${type}`, 0.95).split(',')[1] };
      }));
      const files = fixtures.map(({ data, ...file }) => ({ ...file, buffer: Buffer.from(data, 'base64') }));
      const upload = editor.locator('input[type=file]');
      const cropper = page.getByTestId('avatar-cropper-modal');
      const confirmCrop = async () => {
        await cropper.getByRole('button', { name: '确认裁剪', exact: true }).waitFor();
        await cropper.getByRole('button', { name: '确认裁剪', exact: true }).click();
        await cropper.waitFor({ state: 'detached' });
      };
      await editor.getByLabel('昵称', { exact: true }).fill('图片学习者');
      for (const file of files) {
        const chooser = page.waitForEvent('filechooser');
        await editor.getByRole('button', { name: '自定义上传', exact: true }).click();
        await (await chooser).setFiles(file);
        await confirmCrop();
        await editor.getByRole('radio', { name: '自定义头像', exact: true }).waitFor();
        await editor.getByRole('button', { name: '自定义上传', exact: true }).waitFor();
        const result = await inspectPreview(page);
        assert.equal(result.width, 160); assert.equal(result.height, 160);
        assert.equal(result.fit, 'cover');
        assert.match(result.source, /^data:image\/png;base64,/);
        assert.ok(result.source.length >= 30 * 1024 && result.source.length <= 80 * 1024);
        assert.equal(result.corner[3], 0, 'outside the circle must be transparent');
        assert.ok(result.center[1] > 240 && result.center[0] < 15 && result.center[2] < 15, 'crop must be centered');
      }
      record(`${name}: PNG/JPEG/WebP uploads open the cropper and export centered 160×160 transparent circular PNGs in 30–80 KiB`);
      const selected = (await inspectPreview(page)).source;
      for (const invalid of [
        { name: 'attack.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg onload="alert(1)"/>') },
        { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') },
        { name: 'large.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) },
      ]) {
        await upload.setInputFiles(invalid);
        await editor.getByRole('alert').waitFor();
        assert.equal((await inspectPreview(page)).source, selected);
        assert.equal(await editor.getByRole('button', { name: '保存', exact: true }).isEnabled(), true);
      }
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      if (name === 'chromium') assert.equal((await readUser(page)).avatar, '');
      await edit();
      await editor.getByLabel('昵称', { exact: true }).fill('图片学习者');
      await upload.setInputFiles(files[0]);
      await confirmCrop();
      await editor.getByRole('radio', { name: '自定义头像', exact: true }).waitFor();
      await editor.getByRole('button', { name: '自定义上传', exact: true }).waitFor();
      await editor.getByRole('radio', { name: '鼠尾草 · 山丘' }).check();
      assert.equal(await editor.locator('.avatar-upload .user-avatar').getAttribute('data-avatar'), 'sage');
      await editor.getByRole('radio', { name: '自定义头像', exact: true }).check();
      const custom = (await inspectPreview(page)).source;
      await page.screenshot({ path: path.join(out, `upload-${name}.png`) });
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      assert.equal((await readUser(page)).avatar, custom);
      assert.equal(await nav.locator('img').getAttribute('src'), custom);
      await edit();
      assert.equal((await inspectPreview(page)).source, custom);
      // A nickname-only edit must preserve the uploaded image.
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      await page.reload();
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await nav.click(); await assertAccount(page, '图片学习者');
      assert.equal(await account.locator('img').getAttribute('src'), custom);
      await account.locator('img').evaluate(img => img.decode());
      await page.screenshot({ path: path.join(out, `account-${name}.png`) });
      if (name === 'chromium') {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.screenshot({ path: path.join(out, 'account-desktop.png') });
        await page.setViewportSize({ width: 320, height: 740 });
        await assertAccount(page, '图片学习者');
      }
      await account.getByRole('button', { name: '退出登录', exact: true }).focus();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '关闭用户中心');
      await account.getByRole('button', { name: '退出登录', exact: true }).click();
      await account.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => localStorage.getItem('cet6_auth_token')), null);
      await nav.click();
      // Login and registration controls remain available after signing out.
      await account.getByRole('tab', { name: '注册账号', exact: true }).click();
      assert.equal(await page.getByLabel('邮箱验证码', { exact: true }).isVisible(), true);
      assert.equal(await page.getByLabel('密码', { exact: true }).getAttribute('autocomplete'), 'new-password');
      await account.getByRole('tab', { name: '账号登录', exact: true }).click();
      await login(page);
      await nav.click(); await assertAccount(page, '图片学习者');
      assert.equal(await account.locator('img').getAttribute('src'), custom);
      record(`${name}: invalid files preserve drafts; cancellation, preset switching, save, reload, nickname edit, login and minimalist logout work`);
      await page.close();
    }
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ checks, pageErrors: errors, backend: 'isolated temporary SQLite, real HTTP API' }, null, 2) + '\n');
  } finally {
    await safari?.close(); await browser?.close();
    if (server.exitCode === null && server.signalCode === null) { server.kill(); await once(server, 'exit').catch(() => {}); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
