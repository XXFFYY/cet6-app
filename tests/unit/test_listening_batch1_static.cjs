const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// 1. 静态听力解析：命中即原样采用，题眼句取回原文；任何不一致都回退到在线路径（返回 null）。
const code = buildSync({
  stdin: { resolveDir: root, loader: 'ts', contents: "export {staticListeningExplanation} from './src/services/aiExplanation';" },
  bundle: true, write: false, platform: 'node', format: 'cjs', define: { 'import.meta.env': '{}' }
}).outputFiles[0].text;
const loaded = { exports: {} };
new Function('module', 'exports', 'localStorage', 'window', 'navigator', code)(loaded, loaded.exports, { getItem: () => null, setItem() {} }, {}, {});
const { staticListeningExplanation } = loaded.exports;
const params = {
  paperId: 'p', questionNumber: 1, audioStem: 'Why?', correctLabel: 'B',
  options: ['A', 'B', 'C', 'D'].map(label => ({ label, text: label })),
  transcript: [{ sentence_id: 3, start_ms: 0, end_ms: 1, text: 'He missed the bus.' }, { sentence_id: 4, start_ms: 1, end_ms: 2, text: 'So he walked.' }]
};
const good = { clue_sentence: 'He missed the bus.', clue_sentence_zh: '他错过了公交车。', clue_sentence_id: 3, why_correct: '原文直接说明。', why_wrong: { A: '无中生有。', C: '偷换概念。', D: '与原文相反。' } };
assert.deepEqual(staticListeningExplanation(good, params), good);
assert.equal(staticListeningExplanation(undefined, params), null, 'no static data falls back to the AI path');
assert.equal(staticListeningExplanation({ ...good, clue_sentence: 'Not in transcript.' }, params), null);
assert.equal(staticListeningExplanation({ ...good, why_wrong: { A: 'x', C: 'y' } }, params), null, 'missing distractor reason');

// 2. 组件消费：译文存在时直读，不触发在线翻译；静态解析/选项译文优先于在线路径。
const vue = ['src/components/ListeningWorkspace.vue','src/composables/useListeningAudio.ts','src/composables/useTranscriptScroll.ts','src/composables/useSentenceTranslation.ts'].map(read).join('\n');
assert.match(vue, /s\.translation_zh \|\| getSyncTranslation/, 'transcript translation_zh is read before any network translation');
assert.match(vue, /staticListeningExplanation\(q\.explanation, params\)/);
assert.match(vue, /staticZh\.get\(item\.key\) \|\| getSyncTranslation/, 'static stem/options translations win over cache and network');

// 3. 单句循环切换：设置 currentTime 后挂起边界监测，直到 seeked 落地（或兜底超时）。
const fn = name => { const m = vue.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`)); assert.ok(m, name); return m[0]; };
assert.match(fn('monitorLoopBoundary'), /!loopSeekPending/, 'monitor is suspended while a seek is in flight');
assert.match(fn('monitorLoopBoundary'), /!audio\.seeking/);
assert.match(fn('monitorLoopBoundary'), /requestAnimationFrame\(monitorLoopBoundary\)/, 'monitor keeps scheduling while suspended');
const setPos = fn('setAudioPosition');
assert.ok(setPos.indexOf('suspendLoopMonitorUntilSeeked()') > -1 && setPos.indexOf('suspendLoopMonitorUntilSeeked()') < setPos.indexOf('.currentTime = target / 1000'), 'suspend happens before assigning currentTime');
assert.match(fn('onAudioSeeked'), /^function onAudioSeeked\(\) \{\n  settleLoopSeek\(\)/, 'seeked releases the suspension first');
assert.match(fn('suspendLoopMonitorUntilSeeked'), /setTimeout\(settleLoopSeek/, 'a missing seeked event cannot wedge the loop');
assert.match(vue, /onBeforeUnmount\(\(\) => \{\n  stopLoopMonitor\(\)\n  settleLoopSeek\(\)/);

// 4. 语音/扇贝音频不再以 navigator.onLine 早退，允许 SW Cache-First 命中。
for (const file of ['src/services/speech.ts', 'src/services/shanbayAudio.ts']) assert.doesNotMatch(read(file), /navigator\.onLine/, file);
console.log('listening batch1 static consumption OK');
