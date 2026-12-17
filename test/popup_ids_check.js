// Verify that popup element ids match script references (catches null lookups after HTML edits)
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'popup');
let fail = 0;

for (const lang of ['en', 'zh']) {
  const html = fs.readFileSync(path.join(dir, `popup.${lang}.html`), 'utf8');
  const js = fs.readFileSync(path.join(dir, `popup.${lang}.js`), 'utf8');
  console.log(`-- popup.${lang}`);

  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...js.matchAll(/(?:\$|getElementById)\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]));
  const required = (js.match(/const REQUIRED_IDS = \[([\s\S]*?)\];/) || [, ''])[1]
    .match(/'[^']+'/g)?.map((s) => s.slice(1, -1)) || [];

  const missing = [...used].filter((id) => !htmlIds.has(id));
  if (missing.length) { fail++; console.log(`FAIL: JS references ids missing from HTML: ${missing.join(', ')}`); }
  else console.log(`ok   JS uses ${used.size} ids and all exist`);

  const badReq = required.filter((id) => !htmlIds.has(id));
  if (badReq.length) { fail++; console.log(`FAIL: REQUIRED_IDS contains missing ids: ${badReq.join(', ')}`); }
  else console.log('ok   all REQUIRED_IDS exist');

  // Reverse check: ids present in HTML but never referenced by JS (possible dead markup, not a failure)
  const unused = [...htmlIds].filter((id) => !used.has(id) && !js.includes(`'${id}'`));
  if (unused.length) console.log(`note HTML ids not referenced by the script: ${unused.join(', ')}`);
}

process.exitCode = fail ? 1 : 0;