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
    stdin: { resolveDir: path.dirname(componentFile), loader: 'ts', contents: componentScript + "\nexport { customSelectionState, triggerCustomSelection, dismissCustomSelection };" },
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vue'],
    plugins: [{ name: 'selection-dependencies', setup(build) {
      build.onResolve({ filter: /(?:\/dictionary|\/storage|\/stores\/paperStore)$/ }, args => ({ path: args.path, namespace: 'selection-stub' }));
      build.onLoad({ filter: /.*/, namespace: 'selection-stub' }, args => ({ contents: args.path.endsWith('/dictionary')
        ? 'export const lookupWordOrPhrase = (...args) => globalThis.selectionLookup(...args); export const getFastLocalLookup = () => null; export const currentDefinitionText = () => "definition";'
        : args.path.endsWith('/storage') ? 'export const saveWordToNotebook = async () => {};'
        : 'export const usePaperStore = () => ({});' }));
    } }]
  })).outputFiles[0].text;
  const mod = { exports: {} };
  const eventTarget = { removeEventListener() {} };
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
  let finish;
  try {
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
    console.log('PASS: selection guards, synchronous deactivation, full dismissal reset, callback order, late response and repeated dismissal');
  } finally {
    app.unmount();
    global.selectionLookup = originalLookup;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
