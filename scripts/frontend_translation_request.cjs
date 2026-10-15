// Export the actual frontend headers and payload for the Python HTTP probe.
const { buildSync } = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
const compiled = buildSync({
  stdin: {
    contents: "export { CPA_HEADERS, CPA_TIMEOUT_MS, createCPAPayload } from './src/services/cpa'; export { singleSentenceRequest } from './src/services/aiTranslate';",
    resolveDir: root,
    loader: 'ts'
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs'
}).outputFiles[0].text;
const loaded = new Module(path.join(root, 'frontend-probe.cjs'));
loaded.filename = loaded.id;
loaded.paths = Module._nodeModulePaths(root);
loaded._compile(compiled, loaded.filename);
const { CPA_HEADERS, CPA_TIMEOUT_MS, createCPAPayload, singleSentenceRequest } = loaded.exports;
const sentences = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(sentences.map(text => ({
  headers: CPA_HEADERS,
  timeout_seconds: CPA_TIMEOUT_MS / 1000,
  payload: createCPAPayload(singleSentenceRequest(text))
}))));
