// 구글 로그인 ID 토큰 확인과 로그인 쿠키. 새 패키지 없이 Node 내장 crypto만 쓴다.
//
//   브라우저(구글 로그인 버튼)가 받은 ID 토큰(JWT, RS256)을 서버가 확인한다:
//     서명(구글 공개키 https://www.googleapis.com/oauth2/v3/certs), 발급자, 대상(GOOGLE_CLIENT_ID), 만료, 이메일 확인 여부.
//   확인되면 sub(구글 계정 고유 번호)로 로그인 쿠키를 만든다. 쿠키는 HMAC 서명이라 서버만 만들 수 있다.
//   쿠키에는 sub와 만료 시각만 들어 있다 — 이름·이메일은 DB에서 그때그때 읽는다(승인 상태가 바로 반영되게).
const crypto = require('crypto');

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const SKEW_SEC = 300;                    // 서버 시계 오차 허용
const COOKIE = 'hl_sess';
const SESSION_DAYS = 180;                // 폰에서 계속 로그인 상태로 남게 길게

class AuthError extends Error {
  constructor(message, status = 401) { super(message); this.status = status; }
}

const b64url = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// 공개키는 구글이 알려 주는 시간(Cache-Control max-age)만큼 담아 둔다.
function keyCache(fetchImpl = globalThis.fetch) {
  let keys = null, until = 0;
  return async function getKey(kid) {
    if (!keys || Date.now() > until || !keys[kid]) {
      const r = await fetchImpl(CERTS_URL);
      if (!r.ok) throw new AuthError('구글 공개키를 받지 못했습니다. 잠시 후 다시 시도해 주세요.', 503);
      const j = await r.json();
      const m = /max-age=(\d+)/.exec((r.headers && r.headers.get && r.headers.get('cache-control')) || '');
      until = Date.now() + (m ? Number(m[1]) : 3600) * 1000;
      keys = Object.fromEntries((j.keys || []).map(k => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })]));
    }
    const k = keys[kid];
    if (!k) throw new AuthError('구글 로그인 확인에 실패했습니다 (알 수 없는 키).');
    return k;
  };
}

// ID 토큰을 확인하고 내용(claims)을 돌려준다. 틀리면 AuthError.
async function verifyIdToken(token, { clientId, getKey, now = () => Date.now() }) {
  if (!clientId) throw new AuthError('구글 로그인이 설정되지 않았습니다 (GOOGLE_CLIENT_ID).', 503);
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new AuthError('구글 로그인 정보가 맞지 않습니다.');
  let header, claims;
  try {
    header = JSON.parse(b64url(parts[0]).toString('utf8'));
    claims = JSON.parse(b64url(parts[1]).toString('utf8'));
  } catch (e) { throw new AuthError('구글 로그인 정보가 맞지 않습니다.'); }
  if (header.alg !== 'RS256' || !header.kid) throw new AuthError('구글 로그인 정보가 맞지 않습니다.');
  const key = await getKey(header.kid);
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, b64url(parts[2]));
  if (!ok) throw new AuthError('구글 로그인 서명이 맞지 않습니다.');
  const t = Math.floor(now() / 1000);
  if (!ISSUERS.has(claims.iss)) throw new AuthError('구글 로그인 발급자가 맞지 않습니다.');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(clientId)) throw new AuthError('이 사이트용 구글 로그인이 아닙니다.');
  if (!(claims.exp > t - SKEW_SEC)) throw new AuthError('구글 로그인이 만료되었습니다. 다시 로그인해 주세요.');
  if (claims.iat && claims.iat > t + SKEW_SEC) throw new AuthError('구글 로그인 시각이 맞지 않습니다.');
  if (!claims.sub) throw new AuthError('구글 계정 정보가 없습니다.');
  if (claims.email && claims.email_verified === false) throw new AuthError('구글 계정 이메일 확인이 완료되지 않은 계정입니다.');
  return claims;
}

// ---------- 로그인 쿠키 ----------
function sessions(secret, { now = () => Date.now() } = {}) {
  const sign = s => crypto.createHmac('sha256', secret).update(s).digest('base64url');
  return {
    make(sub) {
      const exp = Math.floor(now() / 1000) + SESSION_DAYS * 86400;
      const body = Buffer.from(sub).toString('base64url') + '.' + exp;
      return body + '.' + sign(body);
    },
    // 맞으면 sub, 아니면 null
    read(value) {
      const p = String(value || '').split('.');
      if (p.length !== 3) return null;
      const body = p[0] + '.' + p[1];
      const want = Buffer.from(sign(body)), got = Buffer.from(p[2]);
      if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
      if (!(Number(p[1]) > Math.floor(now() / 1000))) return null;
      return Buffer.from(p[0], 'base64url').toString('utf8') || null;
    },
    // 언제 로그인한 쿠키인지 (ms). read 로 맞는 쿠키인지 먼저 본 뒤에 쓴다
    at(value) { return (Number(String(value || '').split('.')[1]) - SESSION_DAYS * 86400) * 1000; },
  };
}

function readCookie(req, name = COOKIE) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function cookieHeader(value, { secure, clear = false } = {}) {
  const attrs = [`${COOKIE}=${clear ? '' : encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax',
    `Max-Age=${clear ? 0 : SESSION_DAYS * 86400}`];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

module.exports = { AuthError, keyCache, verifyIdToken, sessions, readCookie, cookieHeader, COOKIE };
