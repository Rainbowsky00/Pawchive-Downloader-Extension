// 校验 popup 页面元素 id 与脚本引用是否一致（防止改 HTML 后 JS 拿到 null）
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'popup');
let fail = 0;

for (const lang of ['zh', 'en']) {
  const html = fs.readFileSync(path.join(dir, `popup.${lang}.html`), 'utf8');
  const js = fs.readFileSync(path.join(dir, `popup.${lang}.js`), 'utf8');

  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...js.matchAll(/(?:\$|getElementById)\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]));
  const required = (js.match(/const REQUIRED_IDS = \[([\s\S]*?)\];/) || [, ''])[1]
    .match(/'[^']+'/g)?.map((s) => s.slice(1, -1)) || [];

  const missing = [...used].filter((id) => !htmlIds.has(id));
  if (missing.length) { fail++; console.log(`FAIL ${lang}: JS 引用了 HTML 里没有的 id: ${missing.join(', ')}`); }
  else console.log(`ok   ${lang}: JS 引用的 ${used.size} 个 id 都存在`);

  const badReq = required.filter((id) => !htmlIds.has(id));
  if (badReq.length) { fail++; console.log(`FAIL ${lang}: REQUIRED_IDS 里有不存在的 id: ${badReq.join(', ')}`); }
  else console.log(`ok   ${lang}: REQUIRED_IDS 全部存在`);

  // 反向检查：HTML 里有 id 但 JS 完全没用到（提示可能的死代码，不算失败）
  const unused = [...htmlIds].filter((id) => !used.has(id) && !js.includes(`'${id}'`));
  if (unused.length) console.log(`note ${lang}: HTML 中未被脚本引用的 id: ${unused.join(', ')}`);
}

process.exitCode = fail ? 1 : 0;
