// 첫 화면 파일 묶음: 순서대로 다 들어가고, 원본과 똑같이 돌고, 못 묶어도 화면은 뜬다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const express = require('express');
const B = require('../bundle');
const PUB = path.join(__dirname, '..', 'public');

async function serve(t, dir, prod = true) {
  const app = express();
  B.mount(app, dir, { prod });
  app.use(express.static(dir));
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  t.after(() => srv.close());
  return async p => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`); return { status: r.status, cache: r.headers.get('cache-control'), type: r.headers.get('content-type'), text: await r.text() }; };
}
function tmp(t, files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  for (const [n, s] of Object.entries(files)) fs.writeFileSync(path.join(d, n), s);
  return d;
}

test('묶음: index.html 의 파일이 순서대로 모두 들어간다', () => {
  const b = B.build(PUB);
  const want = [...fs.readFileSync(path.join(PUB, 'index.html'), 'utf8').matchAll(/src="\/([\w-]+\.js)/g)].map(m => m[1]);
  assert.deepEqual(b.files, want);
  assert.equal(b.files.at(-1), 'app.js');
  let at = -1;
  for (const f of b.files) { const i = b.js.indexOf(fs.readFileSync(path.join(PUB, f), 'utf8')); assert.ok(i > at, f); at = i; }
  new vm.Script(b.js);                                    // 이어 붙인 것이 문법에 맞다
  assert.equal((b.page.match(/<script src="\//g) || []).length, 1);
  assert.match(b.page, new RegExp(`/first\\.js\\?v=${b.v}"`));
});

test('묶음: 화면이 쓰는 이름이 하나도 빠지지 않는다', () => {
  const b = B.build(PUB), run = src => {
    const w = {}; w.window = w; w.self = w; w.globalThis = w;
    vm.runInContext(src, vm.createContext(w)); return Object.keys(w).sort();
  };
  const parts = b.files.filter(f => f !== 'app.js').map(f => fs.readFileSync(path.join(PUB, f), 'utf8'));
  const head = b.js.slice(0, b.js.indexOf('// app.js\n'));
  const names = run(head);
  assert.deepEqual(names, [...new Set(parts.flatMap(run))].sort());
  for (const n of ['BoardCore', 'KitNum', 'LU', 'Schedule', 'LK', 'Frames', 'SignIn', 'MG']) assert.ok(names.includes(n), n);
});

test('묶음: 첫 화면은 늘 새로 묻고, 묶음은 오래 저장한다', async t => {
  const get = await serve(t, PUB), b = B.build(PUB);
  for (const p of ['/', '/index.html', '/?y=1']) { const r = await get(p); assert.equal(r.status, 200); assert.equal(r.cache, 'no-cache'); assert.match(r.text, /first\.js\?v=/); }
  const j = await get('/first.js?v=' + b.v);
  assert.match(j.type, /javascript/); assert.match(j.cache, /immutable/); assert.equal(j.text, b.js);
  assert.equal((await get('/first.js?v=old')).cache, 'no-cache');
  assert.equal((await get('/board.html')).status, 200);
  assert.equal((await get('/core.js')).status, 200);        // 보드 화면은 원본을 그대로 쓴다
});

test('묶음: 내용이 바뀌면 버전이 바뀌고, 못 묶으면 하나씩 보낸다', async t => {
  const page = '<script src="/a.js?v=1"></script>\n<script src="/b.js?v=1"></script>\n';
  const d = tmp(t, { 'index.html': page, 'a.js': 'globalThis.a = 1 // 끝', 'b.js': '(() => { globalThis.b = 2; })()' });
  const one = B.build(d), w = vm.createContext({});
  vm.runInContext(one.js, w); assert.equal(w.a + w.b, 3);
  fs.writeFileSync(path.join(d, 'a.js'), 'globalThis.a = 9');
  assert.notEqual(B.build(d).v, one.v);
  fs.rmSync(path.join(d, 'b.js'));
  const err = console.error; console.error = () => {}; t.after(() => { console.error = err; });
  assert.equal((await (await serve(t, d))('/')).text, page);
});
