const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/hermes-center-browser/node_modules/playwright');
const root = path.resolve(__dirname, '../..'), out = path.join(root, 'verification/avatar-cropper');
fs.mkdirSync(out, { recursive: true });
const checks = [], errors = [];
const record = message => { checks.push(message); console.log('PASS: ' + message); };

async function imagePixels(page, src) {
  return page.evaluate(async source => {
    const img = new Image(); img.src = source; await img.decode();
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 160;
    const context = canvas.getContext('2d'); context.drawImage(img, 0, 0);
    const pixel = (x, y) => Array.from(context.getImageData(x, y, 1, 1).data);
    return { width: img.naturalWidth, height: img.naturalHeight, center: pixel(80, 80), corner: pixel(0, 0), edge: pixel(80, 5) };
  }, src);
}

async function assertCovered(stage) {
  const rect = await stage.evaluate(el => {
    const image = el.querySelector('img').getBoundingClientRect(), crop = el.getBoundingClientRect();
    return { left: image.left - crop.left, top: image.top - crop.top, right: image.right - crop.right, bottom: image.bottom - crop.bottom };
  });
  assert.ok(rect.left <= .1 && rect.top <= .1 && rect.right >= -.1 && rect.bottom >= -.1, JSON.stringify(rect));
}

(async () => {
  const server = spawn('python3', ['-u', 'tests/helpers/profile_server.py'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser, safari, currentPage;
  try {
    const port = await Promise.race([once(server.stdout, 'data').then(([data]) => Number(data.toString().trim())), once(server, 'exit').then(() => { throw new Error('Fixture server exited'); })]);
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    safari = await webkit.launch({ headless: true });
    for (const [engine, name] of [[browser, 'chromium-light'], [safari, 'webkit-dark']]) {
      if (process.env.TEST_ENGINE && !name.startsWith(process.env.TEST_ENGINE)) continue;
      const page = await engine.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true,
        colorScheme: name.includes('dark') ? 'dark' : 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
      currentPage = page;
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${port}`);
      await page.locator('#splash-screen').waitFor({ state: 'detached' });
      await page.getByLabel('邮箱地址', { exact: true }).fill('profile@example.com');
      await page.getByLabel('密码', { exact: true }).fill('ProfileTest1!');
      await page.getByTestId('user-auth-modal').getByRole('button', { name: '登录', exact: true }).click();
      await page.getByTestId('user-auth-modal').waitFor({ state: 'detached' });
      await page.locator('.workspace-layout[data-transition-locked="false"]').waitFor();
      await page.getByRole('navigation', { name: '底部主导航' }).getByRole('button', { name: '我的', exact: true }).click();
      await page.getByRole('button', { name: '编辑个人信息' }).click();
      const editor = page.getByTestId('edit-profile-modal'), modal = page.getByTestId('avatar-cropper-modal');
      const stage = page.getByTestId('avatar-crop-stage'), slider = modal.getByRole('slider', { name: '头像缩放' });
      const upload = editor.locator('input[type=file]');
      await editor.getByLabel('昵称', { exact: true }).fill('圆形头像');
      await editor.getByRole('radio', { name: '鼠尾草 · 山丘' }).check();
      const generated = await page.evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = 720; canvas.height = 240;
        const ctx = canvas.getContext('2d');
        ['#ff0000', '#00ff00', '#0000ff'].forEach((color, index) => { ctx.fillStyle = color; ctx.fillRect(index * 240, 0, 240, 240); });
        return canvas.toDataURL('image/png').split(',')[1];
      });
      const file = { name: 'stripes.png', mimeType: 'image/png', buffer: Buffer.from(generated, 'base64') };
      const open = async () => { await upload.setInputFiles(file); await modal.waitFor();
        await page.waitForFunction(() => !document.querySelector('[data-testid=avatar-cropper-modal] .crop-confirm')?.disabled); };
      await open();
      assert.equal(await editor.evaluate(el => el.inert), true);
      assert.equal(await page.locator('#app').evaluate(el => el.inert), true);
      assert.equal(await editor.locator('.avatar-upload .user-avatar').getAttribute('data-avatar'), 'sage');
      assert.equal(await stage.locator('.crop-circle').evaluate(el => getComputedStyle(el).borderRadius), '50%');
      await page.keyboard.press('Escape'); await modal.waitFor({ state: 'detached' });
      assert.equal(await editor.isVisible(), true);
      assert.equal(await editor.evaluate(el => el.inert), false);
      assert.equal(await editor.locator('.avatar-upload .user-avatar').getAttribute('data-avatar'), 'sage');
      assert.equal(await editor.locator('.upload-avatar').evaluate(el => el === document.activeElement), true);
      await open();
      await modal.getByRole('button', { name: '取消', exact: true }).click(); await modal.waitFor({ state: 'detached' });
      assert.equal(await editor.locator('.avatar-upload .user-avatar').getAttribute('data-avatar'), 'sage');
      record(`${name}: circular mask, nested inert/focus and Escape/button cancellation preserve the preset; the same file can be selected again`);

      await open();
      await slider.fill('2.237'); assert.equal(await slider.inputValue(), '2.237');
      await modal.getByRole('button', { name: '放大头像' }).click(); assert.ok(Number(await slider.inputValue()) > 2.3);
      await modal.getByRole('button', { name: '缩小头像' }).click(); assert.ok(Number(await slider.inputValue()) < 2.3);
      await stage.focus(); await page.keyboard.press('+'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowUp');
      await assertCovered(stage);
      await page.keyboard.press('Home'); assert.equal(await slider.inputValue(), '1');
      assert.equal(await modal.getByRole('button', { name: '缩小头像' }).isDisabled(), true);
      await slider.fill('3'); assert.equal(await modal.getByRole('button', { name: '放大头像' }).isDisabled(), true);
      const bounds = await stage.boundingBox();
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.wheel(0, 200);
      await page.waitForFunction(() => Number(document.querySelector('[aria-label="头像缩放"]').value) < 3);
      assert.ok(Number(await slider.inputValue()) >= 1);
      await assertCovered(stage);
      // Resizing changes CSS pixels, while normalized image coordinates persist.
      const position = await stage.locator('img').evaluate(el => [el.style.left, el.style.top, el.style.width, el.style.height]);
      for (const viewport of [{ width: 320, height: 740 }, { width: 1280, height: 900 }, { width: 740, height: 390 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport); await assertCovered(stage);
        assert.deepEqual(await stage.locator('img').evaluate(el => [el.style.left, el.style.top, el.style.width, el.style.height]), position);
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
      }
      await modal.getByRole('button', { name: '重置裁剪' }).click();
      if (name.startsWith('chromium')) {
        const cdp = await page.context().newCDPSession(page), b = await stage.boundingBox();
        const cy = b.y + b.height * .5, cx = b.x + b.width * .5;
        const touches = (radius, shift = 0) => [{ x: cx - radius + shift, y: cy, id: 1 }, { x: cx + radius + shift, y: cy, id: 2 }];
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touches(b.width * .12) });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touches(b.width * .25, b.width * .05) });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.ok(Number(await slider.inputValue()) > 1.5, 'real two-finger pinch must zoom');
        await assertCovered(stage);
        // A new single touch starts with a fresh origin after the pinch ends.
        const before = await stage.locator('img').evaluate(el => el.style.left);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 3 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 30, y: cy + 10, id: 3 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.notEqual(await stage.locator('img').evaluate(el => el.style.left), before);
        await assertCovered(stage); await cdp.detach();
        record('chromium-light: real touch events support two-finger pinch, midpoint motion and subsequent single-finger panning');
      }
      await modal.getByRole('button', { name: '重置裁剪' }).click();
      const b = await stage.boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
      await page.mouse.move(b.x + b.width * 3, b.y - b.height * 2, { steps: 8 }); await page.mouse.up();
      await assertCovered(stage);
      await page.screenshot({ path: path.join(out, `crop-${name}.png`) });
      // The crop is red after panning to the left end, whereas the default is green.
      await modal.getByRole('button', { name: '确认裁剪', exact: true }).click(); await modal.waitFor({ state: 'detached' });
      const custom = await editor.locator('.avatar-upload img').getAttribute('src'), pixels = await imagePixels(page, custom);
      assert.equal(pixels.width, 160); assert.equal(pixels.height, 160); assert.equal(pixels.corner[3], 0);
      assert.ok(pixels.center[0] > 240 && pixels.center[1] < 15 && pixels.center[2] < 15, JSON.stringify(pixels));
      assert.ok(pixels.edge[3] > 250); assert.ok(custom.length >= 30 * 1024 && custom.length <= 80 * 1024);
      await open(); await modal.getByRole('button', { name: '取消', exact: true }).click(); await modal.waitFor({ state: 'detached' });
      assert.equal(await editor.locator('.avatar-upload img').getAttribute('src'), custom);
      await open(); await slider.fill('2');
      // Tab wraps within the cropper while the underlying editor stays inert.
      await modal.getByRole('button', { name: '确认裁剪', exact: true }).focus(); await page.keyboard.press('Tab');
      assert.equal(await modal.getByRole('button', { name: '重置裁剪' }).evaluate(el => el === document.activeElement), true);
      await page.keyboard.press('Shift+Tab');
      assert.equal(await modal.getByRole('button', { name: '确认裁剪', exact: true }).evaluate(el => el === document.activeElement), true);
      await page.keyboard.press('Escape'); await modal.waitFor({ state: 'detached' });
      await editor.getByRole('button', { name: '保存', exact: true }).click(); await editor.waitFor({ state: 'detached' });
      await page.reload(); await page.locator('#splash-screen').waitFor({ state: 'detached' });
      assert.equal(await page.getByTestId('user-center').locator('img').getAttribute('src'), custom);
      record(`${name}: slider/buttons/keyboard/wheel, extreme drag boundary, 320px/desktop/landscape resize, pixel-correct transparent export, focus trap and saved crop after reload`);

      // Import the actual source module into the page via an esbuild IIFE to
      // exercise high-entropy PNG output and Blob URL loading with real Canvas.
      const { build } = require('esbuild');
      const bundle = await build({ entryPoints: [path.join(root, 'src/services/avatarCrop.ts')], bundle: true, write: false, format: 'iife', globalName: 'AvatarCropTest' });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const noise = await page.evaluate(async () => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 160;
        const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(160, 160);
        let seed = 123456;
        for (let i = 0; i < pixels.data.length; i += 4) {
          for (let c = 0; c < 3; c++) { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; pixels.data[i + c] = seed >>> 24; }
          pixels.data[i + 3] = 255;
        }
        ctx.putImageData(pixels, 0, 0);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const source = URL.createObjectURL(blob), image = new Image(); image.src = source; await image.decode();
        const url = AvatarCropTest.renderCroppedAvatar(image, AvatarCropTest.INITIAL_CROP);
        URL.revokeObjectURL(source); return url;
      });
      const noisyPixels = await imagePixels(page, noise);
      assert.ok(noise.length >= 30 * 1024 && noise.length <= 80 * 1024, `noise: ${noise.length}`);
      assert.equal(noisyPixels.width, 160); assert.equal(noisyPixels.corner[3], 0); assert.equal(noisyPixels.center[3], 255);
      record(`${name}: Blob source and high-entropy image export decode correctly within 30–80 KiB (${noise.length} bytes)`);
      await page.close();
    }
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ checks, pageErrors: errors, backend: 'isolated SQLite and real authenticated HTTP API' }, null, 2) + '\n');
  } catch (error) {
    await currentPage?.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await safari?.close(); await browser?.close();
    if (server.exitCode === null && server.signalCode === null) { server.kill(); await once(server, 'exit').catch(() => {}); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
