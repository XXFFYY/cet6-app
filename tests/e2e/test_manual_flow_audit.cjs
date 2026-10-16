const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/hermes-center-browser/node_modules/playwright');

(async () => {
  const url = 'http://127.0.0.1:8080/files/cet6-app.html';
  const outDir = '/home/ubuntu/.hermes-personal/briefing-site/public/files';
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: 'Asia/Shanghai'
  });
  const page = await context.newPage();

  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));

  console.log('1. 打开线上发布页面:', url);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('#splash-screen').waitFor({ state: 'detached', timeout: 15000 });

  // 切换到词汇 Tab
  console.log('2. 切换到词汇学习模块...');
  await page.locator('.bottom-tab-bar').getByRole('button', { name: /词汇/ }).click();
  await page.waitForTimeout(1000);

  // 注入数据：构造一个剩余 3 个残词（passCount=2，差最后一遍通关）的尾部轮换阶段
  console.log('3. 注入尾部轮换测试现场（剩余 3 个残词待最后一轮通关）...');
  const initInfo = await page.evaluate(async () => {
    const shanbay = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
    const book = shanbay.book;
    const now = Date.now();
    const words = book.words.slice(0, 10);
    const wordIds = words.map(w => w.vocabulary_id);
    const tailIds = wordIds.slice(7); // 3 个残词

    const s = {
      id: `session_tail_${now}`,
      date: shanbay.daily.date,
      bookId: shanbay.activeBookId,
      wordIds: wordIds,
      queueIds: [...tailIds],
      completedIds: wordIds.slice(0, 7),
      repeatedIds: [],
      revealed: false,
      rating: null,
      attempts: 7,
      revision: 0,
      wordKinds: Object.fromEntries(wordIds.map(id => [id, 'new'])),
      recallVersion: 2,
      threePassTracker: {
        [tailIds[0]]: { passCount: 2, targetBatch: 1 },
        [tailIds[1]]: { passCount: 2, targetBatch: 1 },
        [tailIds[2]]: { passCount: 2, targetBatch: 1 }
      },
      introducedIds: [...wordIds],
      firstPassComplete: true,
      checkpointReview: false,
      checkpointBatchIndex: 1,
      checkpointAdvanceCount: 0,
      planMode: 'daily'
    };

    // 写入 IndexedDB cet6_master_db
    const req = indexedDB.open('cet6_master_db_guest', 2);
    await new Promise((resolve, reject) => {
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('settings', 'readwrite');
        tx.objectStore('settings').put(s, `shanbay:${shanbay.activeBookId}:session`);
        tx.oncomplete = resolve;
        tx.onerror = reject;
      };
      req.onerror = reject;
    });

    shanbay.session = s;
    await shanbay.hydrate();
    shanbay.showStudy = true;
    return { tailIds, total: wordIds.length };
  });
  console.log('   测试现场注入完成:', initInfo);

  const dialog = page.getByTestId('study-dialog');
  await dialog.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(600);

  // 验证 1：正在出卡，没有阶段小结打断（尾部免小结平滑轮换）
  const dialogPhase = await dialog.getAttribute('data-phase');
  console.log(`4. 尾部轮换出卡状态: phase = ${dialogPhase}（非 review 阶段小结）`);
  assert.equal(dialogPhase, 'hidden');
  await page.screenshot({ path: path.join(outDir, 'check_01_tail_flow.png') });

  // 验证 2：逐个对 3 个词通过 store 调用打 good 并 advance，驱动至终态
  console.log('5. 逐个识别这 3 个残词，完成最后一遍通关...');
  for (let step = 0; step < 3; step++) {
    const res = await page.evaluate(async () => {
      const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
      const curId = s.session.queueIds[0];
      const r1 = await s.rate('good');
      if (!r1.ok) throw new Error('rate failed: ' + r1.message);
      const r2 = await s.advance();
      if (!r2.ok) throw new Error('advance failed: ' + r2.message);
      return { curId, remaining: s.session.queueIds.length, completed: s.session.completedIds.length, checkpoint: s.session.checkpointReview };
    });
    console.log(`   [Pass ${step + 1}] 已处理词 ID: ${res.curId}, 剩余队列: ${res.remaining}, 已完成: ${res.completed}, 小结状态: ${res.checkpoint}`);
    await page.waitForTimeout(500);
  }

  // 验证 3：通关后收口小结主按钮变更为「完成今日单词学习」
  console.log('6. 检查通关收尾小结界面及主按钮...');
  await page.waitForTimeout(800);
  const finishBtn = dialog.locator('button:has-text("完成今日单词学习")');
  await finishBtn.waitFor({ state: 'visible', timeout: 8000 });
  const finishBtnText = await finishBtn.innerText();
  console.log(`   ✓ 成功出现收口主按钮: "${finishBtnText.trim()}"`);
  await page.screenshot({ path: path.join(outDir, 'check_02_complete_button.png') });

  // 验证 4：点击主按钮，呼出 CheckInModal 打卡弹窗
  console.log('7. 点击「完成今日单词学习」，呼出打卡弹窗...');
  const finishClickState = await page.evaluate(async () => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
    const d = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('dashboard');
    return {
      sessionComplete: s.session ? s.session.completedIds.length : 0,
      queueLen: s.session ? s.session.queueIds.length : 0,
      todayCheckedIn: d.todayCheckedIn,
      checkInEligible: d.checkInEligible,
      checkInOpen: d.checkInOpen,
      handoffPending: d.vocabularyHandoffPending
    };
  });
  console.log('   点击前状态:', JSON.stringify(finishClickState));

  await finishBtn.click();
  await page.waitForTimeout(1500);

  const finishPostState = await page.evaluate(async () => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
    const d = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('dashboard');
    return {
      showStudy: s.showStudy,
      todayCheckedIn: d.todayCheckedIn,
      checkInEligible: d.checkInEligible,
      checkInOpen: d.checkInOpen,
      checkInError: d.checkInError,
      handoffPending: d.vocabularyHandoffPending
    };
  });
  console.log('   点击后状态:', JSON.stringify(finishPostState));

  const checkinModal = page.locator('[data-testid="check-in-dialog"], .check-in-dialog');
  await checkinModal.waitFor({ state: 'visible', timeout: 5000 });
  console.log('   ✓ 成功呼出 CheckInModal 打卡弹窗！');

  const modalText = await checkinModal.innerText();
  console.log('   打卡弹窗内容摘要:\n   ' + modalText.split('\n').filter(Boolean).slice(0, 6).join(' | '));
  assert.ok(!modalText.includes('完成今日词汇计划，或阅读'), '已成功移除机制说教文案');
  assert.ok(modalText.includes('已背') || modalText.includes('累计'), '正确呈现单词学习指标');
  await page.screenshot({ path: path.join(outDir, 'check_03_checkin_modal.png') });

  // 验证 5：提交打卡并返回首页
  console.log('8. 提交打卡...');
  const submitBtn = checkinModal.locator('[data-testid="check-in-confirm"], button:has-text("完成今日打卡")').first();
  await page.waitForTimeout(400); // 等待 cooldown
  await submitBtn.click();
  await page.waitForTimeout(1000);

  // 验证 6：检查首页行动流去重与 Hero 卡片完成态
  console.log('9. 检查返回首页后的行动流与完成态...');
  await page.locator('.bottom-tab-bar').getByRole('button', { name: /首页|今日/ }).first().click().catch(() => {});
  await page.waitForTimeout(1000);

  // 点击「单词」药丸切换查看单词模块的 Hero 卡片状态
  const vocabPill = page.locator('.dashboard-hero-pills button:has-text("单词"), .hero-pill:has-text("单词"), button:has-text("单词")').first();
  await vocabPill.click().catch(() => {});
  await page.waitForTimeout(500);

  const actionTasks = await page.locator('.action-stream-item, .task-card, .plan-task').allInnerTexts().catch(() => []);
  console.log(`   行动流任务总数: ${actionTasks.length}`);
  const vocabTasks = actionTasks.filter(t => t.includes('词') || t.includes('核心'));
  console.log(`   单词相关任务列表:`, vocabTasks.map(t => t.replace(/\n/g, ' ')));

  // 校验单词任务没有重复未完成的僵尸卡片
  const inProgressVocab = vocabTasks.filter(t => t.includes('接着') || t.includes('进行中'));
  assert.equal(inProgressVocab.length, 0, '没有残留未完成的单词僵尸卡片');
  console.log('   ✓ 行动流去重验证通过！');

  await page.screenshot({ path: path.join(outDir, 'check_04_dashboard_healed.png') });
  console.log('10. 全流程 E2E 检查全部通过！4 张截图已保存至 briefing-site/public/files/check_*.png');

  await browser.close();
})();
