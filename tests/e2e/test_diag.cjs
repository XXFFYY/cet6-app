const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/hermes-center-browser/node_modules/playwright');
(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  await page.goto('http://127.0.0.1:8080/files/cet6-app.html');
  await page.locator('#splash-screen').waitFor({ state: 'detached' });
  await page.locator('.bottom-tab-bar').getByRole('button', { name: /词汇/ }).click();
  await page.waitForTimeout(1000);
  
  await page.evaluate(async () => {
    const shanbay = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
    const book = shanbay.book;
    const now = Date.now();
    const words = book.words.slice(0, 10);
    const wordIds = words.map(w => w.vocabulary_id);
    const s = {
      id: `diag_session_${now}`,
      date: shanbay.daily.date,
      bookId: shanbay.activeBookId,
      wordIds: wordIds,
      queueIds: [wordIds[9]],
      completedIds: wordIds.slice(0, 9),
      repeatedIds: [],
      revealed: false,
      rating: null,
      attempts: 9,
      revision: 0,
      wordKinds: Object.fromEntries(wordIds.map(id => [id, 'new'])),
      recallVersion: 2,
      threePassTracker: { [wordIds[9]]: { passCount: 2, targetBatch: 1 } },
      introducedIds: [...wordIds],
      firstPassComplete: true,
      checkpointReview: false,
      checkpointBatchIndex: 1,
      checkpointAdvanceCount: 0,
      planMode: 'daily'
    };
    
    // 打开并同步写入 indexedDB
    const req = indexedDB.open('cet6_database');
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
    shanbay.showStudy = true;
  });
  await page.waitForTimeout(500);
  
  // 模拟点击
  const res = await page.evaluate(async () => {
    const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shanbay');
    const r1 = await s.rate('good');
    const r2 = await s.advance();
    return { r1, r2, session: s.session, error: s.error };
  });
  console.log('Advance result:', JSON.stringify(res, null, 2));
  
  console.log('Dialog buttons:', await page.locator('[data-testid="study-dialog"] button').allInnerTexts());
  
  await browser.close();
})();
