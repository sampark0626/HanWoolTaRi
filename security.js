// 바깥 문 지키기. 모든 기능보다 먼저 돈다.
//
//   1. 보안 머리글      — 다른 사이트에 끼워 넣기, 엉뚱한 스크립트 실행, 검색 노출을 막는다
//   2. 다른 사이트에서 보낸 저장 요청 막기 (Origin 확인)
//   3. 회원 관문        — **막는 것이 기본이다.** 아래 OPEN 에 적은 주소만 로그인 없이 열린다.
//                         새 기능을 더할 때 잊어도 저절로 막힌 채로 시작한다.
//   회원 이름·팀·참석자는 화면에서만 가리면 주소를 아는 사람이 서버에 직접 물어 가져갈 수 있다. 그래서 여기서 막는다.
const crypto = require('crypto');

// 로그인하기 전에 필요한 것. config 는 로그인 전이면 회원 명단을 비우고 준다.
const OPEN = /^\/(auth\/(google|config|me|logout|name|phone)|config|status)$/;
const PASS = 'hl_adm', PASS_SEC = 2 * 3600;

const CSP = [
  "default-src 'self'", "base-uri 'none'", "object-src 'none'", "form-action 'self'", "frame-ancestors 'self'",
  "script-src 'self' https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://i.ytimg.com https://img.youtube.com https://*.googleusercontent.com",
  "media-src 'self' blob:",                                             // 골 판독용 짧은 영상
  "connect-src 'self' https://accounts.google.com/gsi/",
  "frame-src 'self' https://accounts.google.com/gsi/ https://www.youtube-nocookie.com https://www.youtube.com",
];

function headers({ prod }) {
  const csp = CSP.join('; ');
  // 투표 결과 화면(results.html)만 스크립트가 문서 안에 들어 있다
  const loose = csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
  return (req, res, next) => {
    res.set({
      'Content-Security-Policy': req.path === '/results.html' ? loose : csp,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',       // 구글 로그인 창
      'X-Robots-Tag': 'noindex, nofollow',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      ...(prod ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    });
    next();
  };
}

function sameOrigin(req, res, next) {
  const o = req.headers.origin;
  if (req.method === 'GET' || req.method === 'HEAD' || !o) return next();
  let host = '';
  try { host = new URL(o).host; } catch (e) { /* null 등 */ }
  if (host && host === req.headers.host) return next();
  res.status(403).json({ error: '이 사이트에서 보낸 요청이 아닙니다.' });
}

const same = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};
const cookie = (req, name) => {
  for (const p of String(req.headers.cookie || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i).trim() === name) return p.slice(i + 1).trim();
  }
  return '';
};

// login: login-gate, guard: 총무 비밀번호·직책 확인
// joinOk: 단장 PC의 접속 열쇠 확인 (phone-box.js)
function gate({ login, guard, prod, secret, HL_KEY, joinOk = () => false }) {
  const sign = s => crypto.createHmac('sha256', 'pass:' + secret).update(s).digest('base64url');
  const passOk = req => {
    if (!secret) return false;
    const [exp, sig] = cookie(req, PASS).split('.');
    return !!sig && same(sig, sign(exp)) && Number(exp) > Date.now() / 1000;
  };
  return async (req, res, next) => {
    if (OPEN.test(req.path)) { req.passOk = passOk(req); return next(); }
    if (!login().on) {
      // 로컬에서 로그인 설정 없이 볼 때만 연다. 운영에서 로그인이 꺼졌으면 여는 대신 멈춘다.
      if (!prod) return next();
      return res.status(503).json({ error: '로그인을 준비하고 있습니다. 잠시 후 다시 시도해 주세요.' });
    }
    // HLEditor: 경기 기록만
    const hl = req.headers['x-hl-key'];
    if (hl !== undefined && /^\/matches(\/|$)/.test(req.path)) {
      if (same(hl, HL_KEY)) return next();
      return res.status(403).json({ error: '열쇠가 맞지 않습니다.' });
    }
    // 단장 PC: 전화번호 가져가기만
    const pc = req.headers['x-join-key'];
    if (pc !== undefined && /^\/join\//.test(req.path)) {
      if (joinOk(pc)) return next();
      return res.status(403).json({ error: '열쇠가 맞지 않습니다.' });
    }
    const key = req.query.key;
    if (key && key !== 'me') {
      if (!guard(req, res)) return;
      // 총무 화면은 열쇠를 붙이지 않는 주소(팀 보기 등)도 함께 부른다. 읽을 수 있다는 표시만 두 시간 준다 — 고치기는 여전히 열쇠로 한다.
      if (secret) {
        const exp = String(Math.floor(Date.now() / 1000) + PASS_SEC);
        res.append('Set-Cookie', `${PASS}=${exp}.${sign(exp)}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${PASS_SEC}${prod ? '; Secure' : ''}`);
      }
      return next();
    }
    if (await login().member(req)) return next();
    if (req.method === 'GET' && passOk(req)) return next();
    res.set('Cache-Control', 'no-store');
    res.status(401).json({ error: '구글로 로그인하고 가입 승인을 받은 뒤 이용할 수 있습니다.', login: true });
  };
}

module.exports = { headers, sameOrigin, gate, OPEN };
