const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { parse, compileScript } = require('@vue/compiler-sfc');
const vue = require('vue');
const root = path.resolve(__dirname, '../..');
const componentFile = path.join(root, 'src/components/InteractiveText.vue');
const descriptor = parse(fs.readFileSync(componentFile, 'utf8')).descriptor;
const componentScript = compileScript(descriptor, { id: 'selection-regression', inlineTemplate: false }).content;
(async () => {
  const compiled = (await build({
    stdin: { resolveDir: path.dirname(componentFile), loader: 'ts', contents: componentScript + "\nexport { customSelectionState, triggerCustomSelection, dismissCustomSelection }; export { saveCurrentSelectionToNotebook } from '../services/customSelection';" },
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vue'],
    plugins: [{ name: 'selection-dependencies', setup(build) {
      build.onResolve({ filter: /(?:\/dictionary|\/storage|\/stores\/(?:paperStore|vocabularyNotebookStore))$/ }, args => ({ path: args.path, namespace: 'selection-stub' }));
      build.onLoad({ filter: /.*/, namespace: 'selection-stub' }, args => ({ contents: args.path.endsWith('/dictionary')
        ? 'export const lookupWordOrPhrase = (...args) => globalThis.selectionLookup(...args); export const getFastLocalLookup = () => null; export const currentDefinitionText = () => "definition";'
        : args.path.endsWith('/storage') ? 'export const saveWordToNotebook = (...args) => globalThis.selectionSave(...args);'
        : args.path.endsWith('/vocabularyNotebookStore') ? 'export const useVocabularyNotebookStore = () => globalThis.selectionNotebook;'
        : 'export const usePaperStore = () => ({ vocabularySourceContext: () => undefined });' }));
    } }]
  })).outputFiles[0].text;
  const mod = { exports: {} };
  let nativeClears = 0;
  const eventTarget = { removeEventListener() {}, getSelection: () => ({ removeAllRanges() { nativeClears++; } }) };
  new Function('module', 'exports', 'require', 'window', 'document', compiled)(mod, mod.exports, require, eventTarget, eventTarget);
  const api = mod.exports, state = api.customSelectionState;
  // Mount the actual SFC setup with Vue's renderer so watchers and lifecycle hooks run.
  const renderer = vue.createRenderer({
    createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
    createElement: () => ({}), createText: () => ({}), setText() {}, setElementText() {}, patchProp() {}
  });
  const app = renderer.createApp({ ...api.default, render: () => null }, { text: 'one two three' });
  app.mount({});
  const selection = app._instance.setupState;
  const initial = { ...state, definitions: [] };

  const originalLookup = global.selectionLookup;
  const originalNotebook = global.selectionNotebook, originalSave = global.selectionSave;
  let finish;
  try {
    let savedWords = [], writes = 0;
    global.selectionNotebook = { hasWord: text => savedWords.includes(text.trim().toLowerCase()) };
    global.selectionSave = async entry => { writes++; savedWords.push(entry.word); };
    global.selectionLookup = () => new Promise(resolve => { finish = resolve; });
    const params = {
      instanceId: selection.instanceId, text: 'two', contextSentence: 'one two three',
      rect: { top: 10, bottom: 20, left: 10, right: 30, width: 20, height: 10 },
      canExpandLeft: true, canExpandRight: true, canShrinkLeft: false, canShrinkRight: false,
      onExpandLeft() {}, onExpandRight() {}, onShrinkLeft() {}, onShrinkRight() {},
      onClear: () => { selection.selectedRange = null; }
    };
    selection.selectedRange = { start: 1, end: 1 };
    const pending = api.triggerCustomSelection(params);
    assert.deepEqual(selection.selectedRange, { start: 1, end: 1 }, 'Activation must preserve the range created before opening the popover');
    assert.equal(selection.isRangeStart(1), true);
    assert.equal(selection.isRangeEnd(1), true);
    // External deactivation leaves the ID in place and skips the clear callback.
    state.active = false;
    assert.equal(selection.selectedRange, null, 'The active watcher must clear synchronously');
    assert.equal(selection.isRangeStart(1), false);
    assert.equal(selection.isRangeEnd(1), false);
    selection.selectedRange = { start: 1, end: 1 };
    assert.equal(selection.isRangeStart(1), false, 'Inactive state must also hide a stale range');
    assert.equal(selection.isRangeEnd(1), false);
    assert.equal(selection.isWordSelected(1), false);
    state.active = true;
    let clears = 0;
    state.clearSelection = () => {
      assert.equal(state.active, true, 'Clear runs before the global state resets');
      clears++;
      selection.selectedRange = null;
    };
    state.error = true; state.errorMessage = 'old error'; state.isSaved = true; state.saveToast = 'old toast';
    api.dismissCustomSelection();
    assert.equal(clears, 1);
    assert.equal(selection.selectedRange, null);
    for (const key of Object.keys(state)) assert.deepEqual(state[key], initial[key], `Reset ${key}`);
    finish({ source: 'local', translation: 'late translation', definitions: [{ meaning: 'late' }], selectionSource: 'default' });
    await pending;
    assert.equal(state.translation, '');
    assert.deepEqual(state.definitions, []);
    api.dismissCustomSelection();
    assert.equal(clears, 1, 'Repeated dismissal must not retain the old callback');
    state.active = true; state.activeInstanceId = selection.instanceId;
    selection.selectedRange = { start: 1, end: 1 };
    state.activeInstanceId = 'another-instance';
    assert.equal(selection.selectedRange, null, 'Ownership transfer must clear synchronously');
    api.dismissCustomSelection();
    const emptyPending = api.triggerCustomSelection({ ...params, contextSentence: '' });
    assert.equal(state.contextSentence, '', 'An explicit empty context must remain empty');
    api.dismissCustomSelection();
    finish({ source: 'local', translation: 'late', definitions: [], selectionSource: 'default' });
    await emptyPending;
    state.active = true;
    state.clearSelection = () => { throw new Error('detached component'); };
    api.dismissCustomSelection();
    for (const key of Object.keys(state)) assert.deepEqual(state[key], initial[key], `Reset after callback failure: ${key}`);
    assert.ok(nativeClears > 0, 'Dismissal must also remove native selection ranges');

    global.selectionLookup = async () => ({ source: 'local', translation: 'definition', definitions: [], selectionSource: 'default' });
    savedWords = ['two'];
    const savedPending = api.triggerCustomSelection({ ...params, text: '  TWO  ' });
    assert.equal(state.isSaved, true, 'A saved word must be recognized before the dictionary response');
    await savedPending;
    await api.saveCurrentSelectionToNotebook();
    assert.equal(state.saveToast, '已在生词本中');
    assert.equal(writes, 0, 'Clicking an already saved word must not rewrite its notebook entry');
    await api.triggerCustomSelection({ ...params, text: 'two three' });
    assert.equal(state.isSaved, false, 'Expanding a saved word into a new phrase resets membership');
    await api.saveCurrentSelectionToNotebook();
    assert.equal(writes, 1); assert.equal(state.isSaved, true);
    api.dismissCustomSelection();
    await api.triggerCustomSelection({ ...params, text: 'two three' });
    assert.equal(state.isSaved, true, 'Reopening a saved phrase restores saved state');
    await api.triggerCustomSelection({ ...params, text: 'three' });
    assert.equal(state.isSaved, false, 'An unrelated selection must not inherit saved state');
    api.dismissCustomSelection();

    selection.wrapperEl = {
      closest: () => null,
      querySelectorAll: () => [0, 1, 2].map(index => ({
        getAttribute: () => String(index),
        getBoundingClientRect: () => ({ top: 10, bottom: 20, left: index * 20, right: index * 20 + 20, width: 20, height: 10 })
      }))
    };
    selection.applySelection(1, 1);
    assert.equal(state.active, true, 'Selection must claim ownership before its queued geometry update');
    api.dismissCustomSelection();
    await vue.nextTick();
    assert.equal(state.active, false, 'A pending layout update must not reopen a dismissed popover');
    assert.equal(state.rect, null); assert.equal(selection.selectedRange, null);

    selection.applySelection(1, 1);
    selection.startHandleDrag('right', { touches: [{ clientX: 50 }], stopPropagation() {} });
    api.dismissCustomSelection();
    selection.handleHandleTouchEnd();
    await vue.nextTick();
    assert.equal(state.active, false, 'Touch end after dismissal must not resurrect the handles');
    assert.equal(selection.activeHandle, null); assert.equal(selection.initialRange, null);

    selection.applySelection(1, 1);
    await api.triggerCustomSelection({ ...params, instanceId: 'replacement', rect: { ...params.rect, top: 99 } });
    await vue.nextTick();
    assert.equal(selection.selectedRange, null);
    assert.equal(state.rect.top, 99, 'Stale layout updates must not move a replacement popover');
    api.dismissCustomSelection();

    selection.applySelection(1, 1);
    selection.cancelHandleDrag();
    assert.equal(selection.selectedRange, null); assert.equal(state.active, false);
    selection.applySelection(1, 1);
    selection.handleWrapperClick({ target: { classList: { contains: () => false } } });
    assert.equal(state.active, false); assert.equal(selection.selectedRange, null);
    selection.applySelection(1, 1);
    app._instance.props.text = 'changed sentence';
    assert.equal(state.active, false, 'Reusing a component for new text clears selection synchronously');
    assert.equal(selection.selectedRange, null);
    selection.applySelection(0, 0);
    app.unmount();
    await vue.nextTick();
    assert.equal(state.active, false, 'Unmounting with a pending layout update leaves no active selection');
    console.log('PASS: saved word/phrase membership, repeat-save feedback, native cleanup, ownership transfer, pending layout dismissal, drag cancellation, text changes and unmount');
  } finally {
    if (app._instance) app.unmount();
    global.selectionLookup = originalLookup;
    global.selectionNotebook = originalNotebook;
    global.selectionSave = originalSave;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
