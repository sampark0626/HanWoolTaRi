// 2027 한울타리 FC 유니폼 투표
//
// 방식: 17종 중 마음에 드는 것을 PICKS개 고른다. 고른 순서가 곧 순위다.
//       대진표(이상형 월드컵)는 걷어냈다 — 붙는 상대에 따라 결과가 흔들려
//       디자인끼리 공정하게 비교가 안 됐다 (총무 확인 2026-10-09).
//
// 2차 투표: SHORTLIST에 후보 id를 넣고 PICKS=1로 두면 같은 앱이 결선이 된다.
//
// 저장: Postgres (DATABASE_URL). 없으면 메모리에 담고 경고한다 — 로컬 확인용이다.
// 명부: ROSTER 환경변수. 코드에 회원 이름을 넣지 않는다.
const crypto = require('crypto');
const express = require('express');
const path = require('path');
const { KITS, pointsFor } = require('./kits');

const ROLES = require('./roles');

const SEC = require('./security');
const PHONE = require('./phone-box');
const IS_PROD = !!(process.env.RENDER || process.env.NODE_ENV === 'production');

const app = express();
app.disable('x-powered-by');
app.use(SEC.headers({ prod: IS_PROD }));
app.use('/api', SEC.sameOrigin);
// 게시판 첨부 파일만 크기가 커서, 회원인지 확인한 뒤 post-routes 가 따로 읽는다.
const smallJson = express.json({ limit: '256kb' });
app.use((req, res, next) => (/^\/api\/posts\/file\/add\/?$/i.test(req.path) ? next() : smallJson(req, res, next)));
require('./bundle').mount(app, path.join(__dirname, 'public'), { prod: IS_PROD });
app.use(express.static(path.join(__dirname, 'public'),
  { maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
    // 페이지(HTML)는 열 때마다 새 것이 있는지 묻는다. 그러지 않으면 배포한 뒤에도 한 시간 동안 예전 화면이 나온다.
    setHeaders: (res, file) => { if (file.endsWith('.html')) res.set('Cache-Control', 'no-cache'); } }));

const ADMIN_KEY = process.env.ADMIN_KEY || '';
// 총무가 폰에서 바로 열 수 있는 짧은 비밀번호. 짧은 만큼 횟수를 막는다.
const ADMIN_PIN = process.env.ADMIN_PIN || '';
const VOTE_OPEN = process.env.VOTE_OPEN !== 'false';
// 마감 시각. 관리자 화면에서 바꾸면 DB에 저장되고, 없으면 이 값을 쓴다.
// 한국 시간으로 적는다 — Render 서버는 UTC로 돈다.
const DEADLINE_DEFAULT = process.env.DEADLINE || '2026-10-25T00:00:00+09:00';
const PICKS = Math.max(1, Math.min(8, parseInt(process.env.PICKS, 10) || 3));
const SHORTLIST = (process.env.SHORTLIST || '').split(',').map(s => s.trim()).filter(Boolean);
const ROUND_NAME = process.env.ROUND_NAME || (SHORTLIST.length ? '결선 투표' : '');

const BY_ID = Object.fromEntries(KITS.map(k => [k.id, k]));
const BALLOT = SHORTLIST.length ? SHORTLIST.filter(id => BY_ID[id]).map(id => BY_ID[id]) : KITS;
const BALLOT_IDS = new Set(BALLOT.map(k => k.id));
const POINTS = pointsFor(Math.min(PICKS, BALLOT.length));

const ROSTER = (process.env.ROSTER || '').split(',').map(s => s.trim()).filter(Boolean);
// 동명이인은 명부에 홍길동A / 홍길동B처럼 들어 있다. 그대로 보여주면 본인도 헷갈린다.
// ROSTER_LABELS로 화면에 쓸 이름을 따로 준다:  홍길동A=홍길동 (동생),홍길동B=홍길동 (형님)
const LABELS = Object.fromEntries(
  (process.env.ROSTER_LABELS || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(s => { const i = s.indexOf('='); return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; })
    .filter(([k, v]) => k && v));
const ROSTER_VIEW = ROSTER.map(n => ({ v: n, label: LABELS[n] || n }))
  .sort((a, b) => a.label.localeCompare(b.label, 'ko'));

// 본인 확인 — 전화번호 뒷 4자리. 번호 원본은 서버에 없다.
// 소금과 함께 해시한 값만 들고 대조한다 (scripts/make_auth.py가 만든다).
const AUTH_SALT = process.env.AUTH_SALT || '';
const AUTH = Object.fromEntries(
  (process.env.AUTH || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(s => { const i = s.lastIndexOf(':'); return [s.slice(0, i), s.slice(i + 1)]; }));
const NEED_CODE = Object.keys(AUTH).length > 0;

// 휴면 회원 (포메이션 보드에서 어두운 아이콘, 지명 대상 아님). 명부와 같은 이유로 코드에 넣지 않는다.
// 상대팀 경기의 골키퍼. 앞에 적은 분부터 본다. 참석한 첫 분이 GK 에 선다 (단장 결정 2027-01-02)
const KEEPERS = (process.env.KEEPERS || '').split(',').map(s => s.trim()).filter(Boolean);
const DORMANT = new Set((process.env.DORMANT || '').split(',').map(s => s.trim()).filter(Boolean));

// 연령대 (팀을 연령대 비율로 나누는 데 쓴다): 이름:30대,이름:40대 ...
// 생년·연락처가 아니라 구간 라벨만 들어 있고, 공개 응답에는 나가지 않는다(감독·총무에게만).
const AGE = Object.fromEntries(
  (process.env.AGE || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(s => { const i = s.lastIndexOf(':'); return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; })
    .filter(([k, v]) => k && v));

// 등번호와 사이즈 — 명부에 있는 기존 값.  이름:번호 / 이름:사이즈
// 기존 번호를 그대로 쓰게 하고(활동 회원은 유지), 활동 회원이 쓰는 번호는 다른 분이
// 고르지 못하게 하는 데 쓴다. 휴면 회원 번호는 비워 둘 이유가 없어 고를 수 있다.
// 연락처·생년과 달리 등번호는 등에 붙어 다니는 값이고 사이즈는 주문에 필요하다 —
// 그래도 명부 원본을 올리지는 않는다. 이 두 줄만 scripts/make_kit_env.py 가 만든다.
const pairs = v => Object.fromEntries(
  (v || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(s => { const i = s.lastIndexOf(':'); return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; })
    .filter(([k, x]) => k && x));
const BASE_NUMBER = pairs(process.env.NUMBERS);
const BASE_SIZE = pairs(process.env.SIZES);

function codeOk(name, code) {
  const want = AUTH[name];
  if (!want) return true;          // 연락처가 없는 회원은 확인할 방법이 없다
  const got = crypto.createHash('sha256')
    .update(`${name}:${code}:${AUTH_SALT}`).digest('hex').slice(0, 20);
  return got.length === want.length &&
    crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const sameKey = (a, b) => {
  const h = x => crypto.createHash('sha256').update(String(x)).digest();
  return !!b && crypto.timingSafeEqual(h(a), h(b));
};
// 짧은 비밀번호는 주소를 바꿔 가며 넣어 볼 수 있다. 하루에 모두 합쳐 이만큼 틀리면 그날은 긴 열쇠만 받는다.
const PIN_DAY_MAX = 30;
let pinFails = { n: 0, at: Date.now() };
const pinClosed = () => {
  if (Date.now() - pinFails.at > 24 * 3600 * 1000) pinFails = { n: 0, at: Date.now() };
  return pinFails.n >= PIN_DAY_MAX;
};
const strongKey = req => sameKey(req.query.key || '', ADMIN_KEY);
function isAdmin(key) {
  const k = String(key || '');
  if (sameKey(k, ADMIN_KEY)) return true;
  if (!pinClosed() && sameKey(k, ADMIN_PIN)) return true;
  pinFails.n += 1;
  return false;
}

// 관리자 비밀번호도 짧다. IP마다 틀린 횟수를 세서 막는다.
const adminFails = new Map();
function adminBlocked(ip) {
  const f = adminFails.get(ip);
  if (!f) return false;
  if (Date.now() - f.at > 15 * 60 * 1000) { adminFails.delete(ip); return false; }
  return f.n >= 7;
}
// key=me 는 비밀번호가 아니라 「로그인한 내 직책으로」라는 뜻이다 (roles.js 가 먼저 확인해 둔다)
function guard(req, res) {
  const byRole = ROLES.check(req, res);
  if (byRole !== null) return byRole;
  const ip = req.ip || '';
  if (adminBlocked(ip)) {
    res.status(429).json({ error: '입력 가능 횟수를 초과했습니다. 15분 후 다시 시도해 주세요.' });
    return false;
  }
  if (!isAdmin(req.query.key)) {
    const f = adminFails.get(ip);
    if (f && Date.now() - f.at <= 15 * 60 * 1000) { f.n += 1; f.at = Date.now(); }
    else adminFails.set(ip, { n: 1, at: Date.now() });
    res.status(403).json({ error: '비밀번호가 맞지 않습니다.' });
    return false;
  }
  adminFails.delete(ip);
  return true;
}

// 4자리는 1만 가지뿐이다. 무작정 넣어보는 걸 막는다.
const fails = new Map();
const tooMany = k => {
  const f = fails.get(k);
  if (!f) return false;
  if (Date.now() - f.at > 10 * 60 * 1000) { fails.delete(k); return false; }
  return f.n >= 5;
};
const noteFail = k => {
  const f = fails.get(k);
  if (f && Date.now() - f.at <= 10 * 60 * 1000) { f.n += 1; f.at = Date.now(); }
  else fails.set(k, { n: 1, at: Date.now() });
};

// ---------- 저장소 ----------
let store;
let pgPool = null;                 // 포메이션 보드가 같은 DB를 쓴다
if (process.env.DATABASE_URL) {
  const { Pool } = require('pg');
  // Render는 내부 주소(dpg-xxxx-a)와 외부 주소(*.render.com)를 둘 다 준다.
  // 내부 연결은 SSL을 쓰지 않는다 — 켜면 "server does not support SSL"로 죽는다.
  const external = /\.render\.com|\.rds\.|sslmode=require/.test(process.env.DATABASE_URL);
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: external ? { rejectUnauthorized: false } : false,
  });
  pgPool = pool;
  pool.on('error', e => console.error('[DB] 연결 오류:', e.message));
  const ready = pool.query(`
    create table if not exists votes (
      voter      text primary key,
      payload    jsonb       not null,
      updated_at timestamptz not null default now()
    );
    create table if not exists settings (
      key        text primary key,
      value      text        not null,
      updated_at timestamptz not null default now()
    )`).then(
      () => console.log('[DB] 연결 완료 (%s)', external ? '외부 주소·SSL' : '내부 주소'),
      e => { console.error('[DB] 준비 실패:', e.message); throw e; });
  store = {
    kind: 'postgres',
    async put(voter, payload) {
      await ready;
      await pool.query(
        `insert into votes (voter, payload, updated_at) values ($1, $2, now())
         on conflict (voter) do update set payload = $2, updated_at = now()`,
        [voter, payload]);
    },
    async all() {
      await ready;
      const r = await pool.query('select voter, payload, updated_at from votes order by updated_at');
      return r.rows;
    },
    async clear() { await ready; await pool.query('delete from votes'); },
    async del(voter) {
      await ready;
      const r = await pool.query('delete from votes where voter = $1', [voter]);
      return r.rowCount;
    },
    async dropCodes() { await ready; await pool.query("update votes set payload = payload - 'code' where payload ? 'code'"); },
    async get(key) {
      await ready;
      const r = await pool.query('select value from settings where key = $1', [key]);
      return r.rows[0] ? r.rows[0].value : null;
    },
    async set(key, value) {
      await ready;
      await pool.query(
        `insert into settings (key, value, updated_at) values ($1, $2, now())
         on conflict (key) do update set value = $2, updated_at = now()`, [key, value]);
    },
  };
} else {
  console.warn('[경고] DATABASE_URL이 없습니다. 투표가 메모리에만 남고 재시작하면 사라집니다.');
  const mem = new Map(), cfg = new Map();
  store = {
    kind: 'memory',
    async put(voter, payload) { mem.set(voter, { voter, payload, updated_at: new Date() }); },
    async all() { return [...mem.values()]; },
    async clear() { mem.clear(); },
    async del(voter) { return mem.delete(voter) ? 1 : 0; },
    async dropCodes() { for (const r of mem.values()) delete r.payload.code; },
    async get(key) { return cfg.get(key) ?? null; },
    async set(key, value) { cfg.set(key, value); },
  };
}

const settings = { get: k => store.get(k), set: (k, v) => store.set(k, v) };

// ---------- 직책별 권한 ----------
// 아래 모든 주소보다 먼저 붙인다. 계정은 뒤에서 만들어지므로 그때그때 읽는다.
let accounts = null;
const roles = ROLES.create({ settings, accounts: () => accounts, env: process.env.ROLES || '' });
app.use(roles.middleware);

// ---------- 회원 명부 ----------
// 화면에서 고친 등번호·사이즈·연령대·활동/휴면을 아래 기능들이 함께 쓰는 값에 덧댄다.
const kitStore = require('./kit-store')(pgPool);
let boardStore = null;
try { boardStore = require('./board-store')(pgPool); }
catch (e) { console.error('[보드] 저장소 준비 실패:', e); }
let rosterReady = Promise.resolve();
app.use('/api', (req, res, next) => { rosterReady.then(() => next()); });
// 여기부터 아래의 모든 /api 는 가입한 회원이나 총무만 지나간다 (security.js 의 OPEN 만 빼고)
const joinBox = PHONE.sealer(process.env.JOIN_PC);
app.use('/api', SEC.gate({
  joinOk: t => !!joinBox && joinBox.tokenOk(t),
  login: () => login, guard, prod: IS_PROD, HL_KEY: process.env.HL_KEY || '',
  secret: require('./account-routes').secretFrom(process.env),
}));

// ---------- 마감 ----------
async function deadline() {
  const saved = await store.get('deadline').catch(() => null);
  return saved || DEADLINE_DEFAULT;
}
const expired = d => { const t = Date.parse(d); return Number.isFinite(t) && Date.now() >= t; };

// ---------- 집계 ----------
function tally(rows) {
  const score = {}, first = {}, picked = {};
  for (const k of BALLOT) { score[k.id] = 0; first[k.id] = 0; picked[k.id] = 0; }
  for (const r of rows) {
    const picks = (r.payload && r.payload.picks) || [];
    if (!Array.isArray(picks)) continue;
    picks.forEach((id, i) => {
      if (!(id in score)) return;         // 옛 방식(대진표)으로 남은 행은 무시한다
      score[id] += POINTS[i] || 0;
      picked[id] += 1;
      if (i === 0) first[id] += 1;
    });
  }
  return BALLOT.map(k => ({
    id: k.id, name: k.name, vendor: k.vendor, price: k.price, family: k.family,
    score: score[k.id], first: first[k.id], picked: picked[k.id],
  })).sort((a, b) => b.score - a.score || b.first - a.first || a.name.localeCompare(b.name));
}

// 1등 디자인. **투표가 끝난 뒤에만** 내려준다 — 투표 중에 순위가 보이면 뒤에 투표하는
// 분이 끌려간다(그래서 /api/results 는 총무만 본다).
// 어디 적어 두지 않고 그때그때 집계한다. 표가 더 들어오거나 지워져도 저절로 맞는다.
async function winnerKit() {
  const d = await deadline();
  if (VOTE_OPEN && !expired(d)) return null;
  const rows = await store.all();
  const rank = tally(rows);
  if (!rank.length || !rank[0].score) return null;
  const top = rank[0];
  return {
    id: top.id, name: top.name, family: top.family,     // 가격·업체명은 싣지 않는다
    score: top.score, first: top.first, picked: top.picked,
    voters: rows.length,
    tie: rank.length > 1 && rank[1].score === top.score,
  };
}

// ---------- API ----------
app.get('/api/config', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  // 로그인 전에는 회원 이름을 한 명도 내려주지 않는다
  const inside = !login.on ? !IS_PROD : !!(req.passOk || await login.member(req));
  const d = await deadline();
  res.json({
    open: VOTE_OPEN && !expired(d),
    deadline: d,
    picks: Math.min(PICKS, BALLOT.length),
    round: ROUND_NAME,
    kits: BALLOT.map(({ price, vendor, ...rest }) => rest),  // 가격·업체명은 선택에 영향을 준다
    roster: inside ? ROSTER_VIEW : [],
    needCode: NEED_CODE && !login.on,
    login: login.on,
  });
});

app.get('/api/status', async (req, res) => {
  const rows = await store.all();
  const ready = !(process.env.RENDER && store.kind === 'memory');
  const d = await deadline();
  res.json({
    voters: rows.length, ready, deadline: d,
    closed: expired(d),
    open: VOTE_OPEN && ready && !expired(d),
  });
});

app.post('/api/vote', async (req, res) => {
  if (!VOTE_OPEN) return res.status(403).json({ error: '투표가 마감되었습니다.' });
  if (expired(await deadline()))
    return res.status(403).json({ error: '마감 시각이 지났습니다.' });
  if (process.env.RENDER && store.kind === 'memory')
    return res.status(503).json({ error: '아직 준비 중입니다. 총무에게 알려 주세요. (DB 미연결)' });

  // 구글 로그인이 켜져 있으면 로그인한 승인 회원이 곧 투표자다(번호 확인 없음).
  const viaLogin = login.on;
  let voter = String((req.body && req.body.voter) || '').trim().replace(/\s+/g, ' ');
  if (viaLogin) { voter = await login.need(req, res); if (!voter) return; }
  const picks = (req.body && req.body.picks) || [];
  const want = Math.min(PICKS, BALLOT.length);

  if (voter.length < 2 || voter.length > 20)
    return res.status(400).json({ error: '이름을 2~20자로 입력해 주세요.' });
  if (!viaLogin && ROSTER.length && !ROSTER.includes(voter))
    return res.status(400).json({ error: '명부에 없는 이름입니다. 총무에게 문의해 주세요.' });

  if (!Array.isArray(picks) || picks.length !== want)
    return res.status(400).json({ error: `${want}개를 선택해 주세요.` });
  if (new Set(picks).size !== picks.length)
    return res.status(400).json({ error: '같은 디자인을 두 번 선택하셨습니다.' });
  if (picks.some(id => !BALLOT_IDS.has(id)))
    return res.status(400).json({ error: '투표 내용이 올바르지 않습니다.' });

  // 본인 확인 — 틀렸다고 막지는 않는다 (총무 확인 2026-10-09).
  // 한 번 되물어 오타를 잡아주고, 그래도 다르면 그대로 받고 번호만 남긴다.
  let codeState = null;
  if (viaLogin) codeState = true;
  else if (NEED_CODE) {
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
    const known = Object.prototype.hasOwnProperty.call(AUTH, voter);
    const ok = code.length === 4 && codeOk(voter, code);
    const bucket = voter + '|' + (req.ip || '');

    // 되묻는 것 자체가 「맞다/틀리다」를 알려주는 창구다. 5번이면 그만 되묻는다 —
    // 안 그러면 1만 번 넣어보고 남의 번호 뒷자리를 알아낼 수 있다.
    if (!ok && req.body.confirm !== true && !tooMany(bucket)) {
      noteFail(bucket);
      return res.json({ saved: false, mismatch: true });
    }
    // 맞혔을 때만 센 횟수를 지운다. 틀린 채로 통과해도 지우면
    // 6번마다 5번씩 다시 물어볼 수 있어 제한이 없는 것과 같아진다.
    if (ok) fails.delete(bucket);
    codeState = known ? ok : null;
    // 입력한 번호는 맞든 틀리든 남기지 않는다 (단장 결정 2027-01-01)
  }

  await store.put(voter, {
    picks, at: new Date().toISOString(),
    codeOk: codeState,
  });
  const rows = await store.all();
  res.json({ ok: true, saved: true, voters: rows.length });
});

// 내 투표 확인 — 이름 + 뒷 4자리로 **자기 선택만** 돌려준다.
// /api/vote 와 달리 번호가 틀리면 아예 내려주지 않는다. 남의 선택을 들여다보는
// 창구가 되면 안 된다. 틀린 횟수는 /api/vote 와 같은 방식으로 센다(10분 5회).
// 마감 뒤에도 확인은 되게 둔다 — 수정만 막히면 된다.
app.post('/api/mine', async (req, res) => {
  if (process.env.RENDER && store.kind === 'memory')
    return res.status(503).json({ error: '아직 준비 중입니다. 총무에게 알려 주세요. (DB 미연결)' });

  let voter = String((req.body && req.body.voter) || '').trim().replace(/\s+/g, ' ');
  // 구글 로그인이 켜져 있으면 로그인한 본인 것만 돌려준다(총무 열쇠로 대신 볼 때는 고른 이름).
  if (login.on && !req.query.key) { voter = await login.need(req, res); if (!voter) return; }
  else if (ROSTER.length && !ROSTER.includes(voter))
    return res.status(400).json({ error: '명부에 없는 이름입니다. 총무에게 문의해 주세요.' });

  // 총무는 번호 없이 볼 수 있다 — 관리자 화면에서 회원 페이지를 대신 열어 볼 때 쓴다.
  // 열쇠가 틀리면 guard 가 403/429 로 막는다 (틀린 횟수도 센다).
  if (req.query.key) {
    if (!guard(req, res)) return;
  } else if (NEED_CODE && !login.on) {
    const bucket = 'mine|' + voter + '|' + (req.ip || '');
    if (tooMany(bucket))
      return res.status(429).json({ error: '입력 가능 횟수를 초과했습니다. 10분 후 다시 시도해 주세요.' });
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
    if (code.length !== 4 || !codeOk(voter, code)) {
      noteFail(bucket);
      return res.status(403).json({ error: '전화번호 뒷 4자리가 맞지 않습니다.' });
    }
    fails.delete(bucket);
  }

  const row = (await store.all()).find(r => r.voter === voter);
  const saved = (row && row.payload && Array.isArray(row.payload.picks)) ? row.payload.picks : [];
  // 후보가 바뀌었거나(2차 투표) 지워진 디자인은 보여주지 않는다
  const picks = saved.filter(id => BALLOT_IDS.has(id));
  res.json({
    ok: true,
    voted: picks.length > 0,
    picks,
    at: (row && row.payload && row.payload.at) || null,
    canEdit: VOTE_OPEN && !expired(await deadline()),
  });
});

// 결과는 총무만 본다. 중간 순위가 보이면 뒤에 투표하는 사람이 끌려간다.
app.get('/api/results', async (req, res) => {
  if (!guard(req, res)) return;
  const rows = await store.all();
  res.json({
    picks: Math.min(PICKS, BALLOT.length),
    points: POINTS,
    round: ROUND_NAME,
    deadline: await deadline(),
    voters: rows.map(r => ({
      voter: r.voter, at: r.updated_at,
      picks: (r.payload && r.payload.picks) || [],
      codeOk: r.payload && r.payload.codeOk,
    })),
    ranking: tally(rows),
  });
});

// 라운드를 새로 시작할 때 비운다. 되돌릴 수 없어서 키와 확인을 둘 다 받는다.
app.post('/api/reset', async (req, res) => {
  if (!guard(req, res)) return;
  if (req.query.confirm !== 'yes')
    return res.status(400).json({ error: 'confirm=yes 가 필요합니다.' });
  const before = (await store.all()).length;
  await store.clear();
  res.json({ ok: true, deleted: before });
});

// 마감 시각 바꾸기. 환경변수를 고치면 재배포가 걸리니 DB에 둔다.
app.post('/api/admin/deadline', async (req, res) => {
  if (!guard(req, res)) return;
  const v = String((req.body && req.body.deadline) || '').trim();
  if (!Number.isFinite(Date.parse(v)))
    return res.status(400).json({ error: '날짜 형식이 올바르지 않습니다.' });
  await store.set('deadline', v);
  res.json({ ok: true, deadline: v, closed: expired(v) });
});

// 잘못 들어간 한 건만 지운다. 전체를 비우는 것보다 이쪽을 먼저 쓴다.
app.post('/api/admin/delete', async (req, res) => {
  if (!guard(req, res)) return;
  const voter = String((req.body && req.body.voter) || '').trim();
  if (!voter) return res.status(400).json({ error: '삭제할 대상을 선택해 주세요.' });
  const n = await store.del(voter);
  res.json({ ok: true, deleted: n });
});

// ---------- 구글 로그인 · 활동명 · 승인 (/account.html) ----------
// 로그인 → 이름·전화번호 → 이름이 명부에 있으면 바로 승인, 없으면 임원진 승인. 따로 돈다.
// 켜져 있으면 투표·보드·등번호·경기 기록도 이 로그인으로 본인을 정한다(login-gate.js). 그래서 그것들보다 먼저 붙인다.
// 전화번호는 잠가서 받고, 단장 PC가 가져가면 지운다 (join-routes.js).
try {
  const accountStore = require('./account-store')(pgPool);
  accounts = require('./account-routes')(app, {
    store: accountStore, box: joinBox,
    ROSTER, LABELS, DORMANT, guard, tooMany, noteFail,
    ADMINS: process.env.ACCOUNT_ADMINS || '', roles,
    CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
    SECRET: require('./account-routes').secretFrom(process.env),
    IS_PROD: !!(process.env.RENDER || process.env.NODE_ENV === 'production'),
  });
  require('./join-routes')(app, { store: accountStore, box: joinBox, votes: store });
} catch (e) {
  console.error('[계정] 시작 실패 — 나머지는 그대로 동작합니다:', e);
}

const login = require('./login-gate')(() => accounts);

try {
  ROLES.mount(app, { roles, guard, ROSTER, LABELS, accounts, strongKey });
  rosterReady = require('./roster-routes')(app, {
    settings, kitStore, boardStore, accounts, guard,
    ROSTER, ROSTER_VIEW, LABELS, DORMANT, AGE, BASE: BASE_NUMBER, BASE_SIZE, roles,
  }).ready;
} catch (e) {
  console.error('[명부] 시작 실패 — 나머지는 그대로 동작합니다:', e);
}

// 지금 등번호: 명부의 번호 위에 신청한 번호를 겹쳐 본다. 참석 명단과 팀 전술판이 쓴다.
async function numbersNow() {
  const K = require('./public/kitnum'), out = {};
  for (const n of ROSTER) { const v = K.parseBase(BASE_NUMBER[n]); if (v != null) out[n] = v; }
  for (const r of await kitStore.all()) if (r.payload && Number.isInteger(r.payload.number)) out[r.member] = r.payload.number;
  return out;
}

// ---------- 등번호·사이즈 신청 (로그인하면 첫 화면) ----------
// 투표와 한 서버에 있지만 따로 돈다. 여기서 터져도 투표와 보드는 그대로 돈다.
try {
  require('./kit-routes')(app, {
    store: kitStore, settings,
    ROSTER, ROSTER_VIEW, LABELS, DORMANT, AUTH, NEED_CODE,
    BASE: BASE_NUMBER, BASE_SIZE,
    codeOk, guard, tooMany, noteFail, fails, login,
    winner: winnerKit,
  });
} catch (e) {
  console.error('[등번호] 시작 실패 — 투표와 보드는 그대로 동작합니다:', e);
}

// ---------- 자체전 포메이션 보드 (/board.html) ----------
// 투표와 한 서버에 있지만 따로 돈다. 보드가 시작에 실패해도 투표는 계속 받는다.
// 보드 저장소는 경기 기록도 읽는다(감독 = 기록원, 보드 팀을 라인업으로 가져오기). 한 번만 만든다.
try {
  require('./board-routes')(app, {
    store: boardStore, numbers: numbersNow,
    ROSTER, ROSTER_VIEW, LABELS, DORMANT, AGE, AUTH, NEED_CODE,
    codeOk, guard, tooMany, noteFail, fails, login,
    IS_PROD: !!(process.env.RENDER || process.env.NODE_ENV === 'production'),
  });
} catch (e) {
  console.error('[보드] 시작 실패 — 투표는 그대로 동작합니다:', e);
}

// ---------- 경기 기록 (/matches.html) ----------
// 경기마다 라인업·골·도움을 적고, 모아서 출전시간·개인 기록을 본다. HLEditor가 하이라이트 링크를 붙인다.
// 간단 골·도움 기록(/api/match-goals)은 그날 참석 투표한 선수만 불러와 골·도움 개수만 적는다.
// 따로 돈다. 여기서 시작에 실패해도 투표·보드·등번호는 그대로 돈다.
const eventStore = require('./event-store')(pgPool);
try {
  require('./match-routes')(app, {
    store: require('./match-store')(pgPool), clipStore: require('./clip-store')(pgPool),
    quickStore: require('./quick-store')(pgPool),
    eventStore, numbers: numbersNow,
    settings: { get: k => store.get(k), set: (k, v) => store.set(k, v) },
    boardStore,
    ROSTER, ROSTER_VIEW, LABELS, AUTH, NEED_CODE,
    codeOk, guard, tooMany, noteFail, fails, login,
    IS_PROD: !!(process.env.RENDER || process.env.NODE_ENV === 'production'),
    HL_KEY: process.env.HL_KEY || '',
    HL_OWNER: (process.env.HL_OWNER || '').trim(),       // 하이라이트 처리 상태를 보는 한 분 (명부 이름)
    SITE: process.env.RENDER_EXTERNAL_URL || '',
    accounts, roles,
  });
} catch (e) {
  console.error('[경기] 시작 실패 — 투표·보드·등번호는 그대로 동작합니다:', e);
}

// ---------- 일정 · 참석 ----------
// 따로 돈다. 여기서 시작에 실패해도 투표·보드·등번호·경기 기록은 그대로 돈다.
try {
  require('./event-routes')(app, {
    store: eventStore, numbers: numbersNow,
    settings: { get: k => store.get(k), set: (k, v) => store.set(k, v) },
    ROSTER, ROSTER_VIEW, LABELS, DORMANT, AUTH, NEED_CODE,
    codeOk, guard, tooMany, noteFail, fails, login, accounts,
  });
} catch (e) {
  console.error('[일정] 시작 실패 — 나머지는 그대로 동작합니다:', e);
}

// ---------- 상대팀 경기 스타팅 라인업 ----------
try {
  require('./starting-routes')(app, {
    settings: { get: k => store.get(k), set: (k, v) => store.set(k, v) }, eventStore, numbers: numbersNow,
    ROSTER, LABELS, DORMANT, KEEPERS, guard, roles, accounts, login, HL_OWNER: (process.env.HL_OWNER || '').trim(),
  });
} catch (e) {
  console.error('[라인업] 시작 실패 — 나머지는 그대로 동작합니다:', e);
}

// ---------- 게시판 (공지·행사·회비 규칙) ----------
try {
  require('./post-routes')(app, {
    store: require('./post-store')(pgPool), settings,
    ROSTER, LABELS, AUTH, NEED_CODE, codeOk, guard, tooMany, noteFail, fails, login, roles,
    IS_PROD: !!(process.env.RENDER || process.env.NODE_ENV === 'production'),
  });
} catch (e) {
  console.error('[게시판] 시작 실패 — 나머지는 그대로 동작합니다:', e);
}

// ---------- 내 회비 (구글 로그인한 본인만) ----------
try {
  require('./dues-routes')(app, { settings, ROSTER, guard, login });
} catch (e) {
  console.error('[회비] 시작 실패 — 나머지는 그대로 동작합니다:', e);
}

// ---------- 건의함 ----------
try {
  require('./idea-routes')(app, { store: require('./idea-store')(pgPool), settings, ROSTER, LABELS, guard, login, accounts, IS_PROD });
} catch (e) {
  console.error('[건의함] 시작 실패 — 나머지는 그대로 동작합니다:', e);
}

const PORT = process.env.PORT || 3000;
require('./keepalive').start({ url: process.env.RENDER_EXTERNAL_URL });
app.listen(PORT, () => console.log(
  `유니폼 투표 서버 :${PORT}  (저장소: ${store.kind} · 후보 ${BALLOT.length} · ${PICKS}개 선택)`));
