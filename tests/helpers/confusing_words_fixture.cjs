// Keep unrelated browser regressions deterministic and avoid bulk live model generations.
exports.mockConfusingWords=async context=>context.route('**/v1/chat/completions',async route=>{
 const payload=route.request().postDataJSON();if(!payload?.messages?.[0]?.content?.includes('易混词辨析'))return route.fallback();
 const targets=JSON.parse(payload.messages[1].content.split('：')[1]);await route.fulfill({json:{choices:[{message:{content:JSON.stringify({results:Object.fromEntries(targets.map(word=>[word,[]]))})}}]}});
});
