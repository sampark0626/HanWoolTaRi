// 첫 화면이 부르는 프로그램 파일을 하나로 묶어 보낸다.
//
// 까닭: 파일이 9개라 화면 한 번에 요청이 몰린다. Render 앞단은 같은 인터넷 주소에서 요청이 몰리면
//       잠시 막는다(429). 여러 명이 같은 와이파이로 열 때 버튼이 안 뜨는 일을 줄인다.
//
// 원본은 public/*.js 그대로다. index.html 의 <script src="/x.js?v=N"> 줄을 순서대로 읽어 묶으므로
// 파일을 더하거나 뺄 때 고칠 곳은 index.html 하나다. 버전은 내용에서 나와서 따로 올리지 않아도 된다.
// 묶지 못하면 null 을 돌려주고, 그때는 예전처럼 파일을 하나씩 받는다.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TAG = /<script src="\/([\w-]+\.js)(?:\?v=\w+)?"><\/script>\r?\n?/g;

function build(dir) {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const files = [...html.matchAll(TAG)].map(m => m[1]);
  if (files.length < 2) return null;
  // 앞 파일이 세미콜론이나 줄바꿈 없이 끝나도 다음 파일과 붙지 않게 한다
  const js = files.map(f => `// ${f}\n${fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\ufeff/, '')}\n;\n`).join('');
  const v = crypto.createHash('sha256').update(js).digest('hex').slice(0, 12);
  let first = true;
  const page = html.replace(TAG, () => { if (!first) return ''; first = false; return `<script src="/first.js?v=${v}"></script>\n`; });
  return { files, js, v, page };
}

function mount(app, dir, { prod = true } = {}) {
  let made = null;
  const get = () => {
    if (made && prod) return made;                       // 내 PC에서는 고친 것이 바로 보이게 매번 다시 묶는다
    try { made = build(dir); } catch (e) { made = null; console.error('[묶음] 실패 — 파일을 하나씩 보냅니다:', e.message); }
    return made;
  };
  get();
  app.get(['/', '/index.html'], (req, res, next) => {
    const b = get(); if (!b) return next();
    res.set('Cache-Control', 'no-cache').type('html').send(b.page);
  });
  app.get('/first.js', (req, res, next) => {
    const b = get(); if (!b) return next();
    // 배포가 바뀌는 순간 다른 버전을 달라고 하면, 지금 것을 주되 저장하지 않게 한다
    res.set('Cache-Control', prod && req.query.v === b.v ? 'public, max-age=31536000, immutable' : 'no-cache').type('js').send(b.js);
  });
}
module.exports = { build, mount };
