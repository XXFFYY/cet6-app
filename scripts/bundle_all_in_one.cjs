const fs = require("fs");
const path = require("path");

const PAPERS_DIR = "/home/ubuntu/cet6-app/public/data/papers";
const OUTPUT_FILE = "/home/ubuntu/cet6-app/src/assets/all_papers_bundle.json";

const files = fs.readdirSync(PAPERS_DIR).filter(f => f.endsWith(".json"));
console.log(`Bundling ${files.length} papers into JS bundle...`);

const bundle = {};
for (const f of files) {
  const paperId = f.replace(".json", "");
  bundle[paperId] = JSON.parse(fs.readFileSync(path.join(PAPERS_DIR, f), "utf8"));
}

fs.writeFileSync(OUTPUT_FILE, JSON.stringify(bundle), "utf8");
console.log(`Bundle generated at ${OUTPUT_FILE} (${(fs.statSync(OUTPUT_FILE).size / 1024).toFixed(1)} KB)`);
