const fs = require("fs");
const path = require("path");

const LISTENING_DIR = "/home/ubuntu/cet6-app/public/data/listening";
const ALIGNMENT_DIR = "/home/ubuntu/cet6-data/alignment_cache";
const OUTPUT_BUNDLE = "/home/ubuntu/cet6-app/src/assets/all_listening_bundle.json";
const OUTPUT_MANIFEST = "/home/ubuntu/cet6-app/src/assets/listening_manifest.json";

const files = fs.readdirSync(LISTENING_DIR).filter(f => f.startsWith("cet6_") && f.endsWith(".json"));
console.log(`Found ${files.length} listening papers. Enriching with alignment cache audio question markers...`);

let enrichedCount = 0;
let stemCount = 0;

for (const f of files) {
  const paperPath = path.join(LISTENING_DIR, f);
  const paper = JSON.parse(fs.readFileSync(paperPath, "utf8"));
  const paperId = paper.paper_id || f.replace(".json", "");
  
  const alignPath = path.join(ALIGNMENT_DIR, `${paperId}.json`);
  if (fs.existsSync(alignPath)) {
    try {
      const align = JSON.parse(fs.readFileSync(alignPath, "utf8"));
      const markers = align.question_markers || [];
      const markerMap = {};
      for (const m of markers) {
        if (m.number && m.recognized_text) {
          // 清理 ASR 前缀，例如提取 Question N. 后面的真正问题句子
          let cleanText = m.recognized_text.trim();
          const match = cleanText.match(/Question\s+\d+[\.:\s]+(.*)$/i);
          if (match && match[1]) {
            cleanText = match[1].trim();
          }
          markerMap[m.number] = cleanText;
        }
      }

      let paperModified = false;
      if (paper.sections && Array.isArray(paper.sections)) {
        for (const s of paper.sections) {
          if (s.units && Array.isArray(s.units)) {
            for (const u of s.units) {
              if (u.questions && Array.isArray(u.questions)) {
                for (const q of u.questions) {
                  if (markerMap[q.number]) {
                    q.audio_stem = markerMap[q.number];
                    paperModified = true;
                    stemCount++;
                  }
                }
              }
            }
          }
        }
      }

      if (paperModified) {
        fs.writeFileSync(paperPath, JSON.stringify(paper, null, 2), "utf8");
        enrichedCount++;
      }
    } catch (e) {
      console.warn(`Error enriching ${paperId}:`, e.message);
    }
  }
}

console.log(`Enriched ${enrichedCount} listening papers with ${stemCount} ASR question stems.`);

// Rebundle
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
