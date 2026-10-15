const fs = require("fs");
const path = require("path");

const LISTENING_DIR = "/home/ubuntu/cet6-app/public/data/listening";
const OUTPUT_BUNDLE = "/home/ubuntu/cet6-app/src/assets/all_listening_bundle.json";
const OUTPUT_MANIFEST = "/home/ubuntu/cet6-app/src/assets/listening_manifest.json";

const files = fs.readdirSync(LISTENING_DIR).filter(f => f.startsWith("cet6_") && f.endsWith(".json"));
console.log(`Bundling ${files.length} listening papers into JS bundle...`);

const bundle = {};
for (const f of files) {
  const paperId = f.replace(".json", "");
  bundle[paperId] = JSON.parse(fs.readFileSync(path.join(LISTENING_DIR, f), "utf8"));
}

fs.writeFileSync(OUTPUT_BUNDLE, JSON.stringify(bundle), "utf8");
console.log(`Bundle generated at ${OUTPUT_BUNDLE} (${(fs.statSync(OUTPUT_BUNDLE).size / 1024).toFixed(1)} KB)`);

const manifestSrc = path.join(LISTENING_DIR, "listening_manifest.json");
if (fs.existsSync(manifestSrc)) {
  fs.copyFileSync(manifestSrc, OUTPUT_MANIFEST);
  console.log(`Manifest synced to ${OUTPUT_MANIFEST}`);
}
