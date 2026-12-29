// 회원 연락처·생년월일.  /api/contacts/*
//
// 이 서버에서 가장 조심해서 다루는 값이다 (총무 결정 2026-12-24: 회장·운영단·임원만 본다).
//
//   누가        회장·운영단·임원 직책 + 본인 번호 확인 + **회장이나 총무가 「이 계정이 본인」이라고 확인해 준 구글 계정**.
//               셋이 다 맞아야 한다. 감독과 일반 회원, 총무 비밀번호로는 열리지 않는다.
//   얼마나      한 번에 한 명. 목록으로 받는 길이 없다. 한 분이 한 시간에 40명까지.
//   기록        누가 언제 누구의 연락처를 봤는지 남긴다 (회장·운영단이 본다)
//   보관        CONTACT_KEY 로 회원마다 따로 암호화해 둔다. DB만 새어 나가서는 읽을 수 없다.
//               열쇠가 없으면 이 기능은 꺼져 있다. 열쇠는 Render 와 총무 PC 에만 둔다.
//   로그        오류 로그에 값을 남기지 않는다.
//
//   올리기: 총무 PC에서 scripts/make_contacts_upload.py 가 만든 파일을 회원 명부 화면에서 고른다.
const crypto = require('crypto');
const DOC = 'contacts_v1', LOG = 'contacts_log', LOG_MAX = 1000;
const HOUR = 3600 * 1000, PER_HOUR = 40, FRESH_DAYS = 30;

class ContactError extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const fail = (m, s) => { throw new ContactError(m, s); };

// ---------- 암호화 ----------
function sealer(raw) {
  const key = /^[0-9a-f]{64}$/i.test(String(raw || '')) ? Buffer.from(raw, 'hex') : null;
  if (raw && !key) console.error('[연락처] CONTACT_KEY 는 16진수 64자여야 합니다. 연락처 기능을 끕니다.');
  if (!key) return null;
  return {
    // aad(회원 이름 등)를 함께 묶어, 암호문을 다른 사람 자리에 옮겨 붙이면 풀리지 않는다
    seal(text, aad) {
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
      c.setAAD(Buffer.from(aad));
      const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
    },
    open(box, aad) {
      const b = Buffer.from(String(box), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAAD(Buffer.from(aad)); d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

// 가입하며 적은 번호도 DB에는 암호문으로만 둔다. 계정 저장소를 감싸서 나머지 코드는 그대로 쓴다.
function sealedAccounts(store, box) {
  if (!box) return store;
  const out = a => {
    if (!a || !a.phone_box) return a;
    const { phone_box, ...r } = a;
    try { r.phone = box.open(phone_box, 'acc:' + a.sub); }
    catch (e) { console.error('[연락처] 가입 번호를 풀지 못했습니다. CONTACT_KEY 가 바뀌었는지 확인해 주세요.'); return a; }
    return r;
  };
  const into = a => {
    if (!a || !a.phone) return a;
    const { phone, ...r } = a;
    return { ...r, phone_box: box.seal(phone, 'acc:' + a.sub) };
  };
  return {
    kind: store.kind,
    // 잠금을 넣기 전에 받은 번호를 켤 때 한 번 잠근다
    async migrate() { for (const a of await store.all()) if (a.phone) await store.update(a.sub, into); },
    all: async () => (await store.all()).map(out),
    get: async sub => out(await store.get(sub)),
    upsert: async (sub, fn) => out(await store.upsert(sub, (c, o) => into(fn(out(c), o.map(out))))),
    update: async (sub, fn) => out(await store.update(sub, (c, o) => { const x = out(c); return into(fn(x, o.map(out)) || x); })),
  };
}

// ---------- 값 확인 ----------
function cleanDoc(b, roster) {
  if (!b || b.kind !== 'hanultari-contacts' || !b.members || typeof b.members !== 'object')
    fail('연락처 파일이 아닙니다. make_contacts_upload.py 가 만든 파일을 선택해 주세요.');
  const out = {};
  for (const [n, m] of Object.entries(b.members)) {
    if (!roster.includes(n)) fail('사이트 명부에 없는 이름이 파일에 있습니다. 명부를 먼저 맞춰 주세요.');
    const phone = String((m && m.phone) || '').replace(/\D/g, ''), birth = String((m && m.birth) || '').trim();
    if (phone && !/^0\d{8,10}$/.test(phone)) fail('전화번호 형식이 맞지 않는 회원이 있습니다.');
    if (birth && !/^\d{4}([-.]\d{1,2}([-.]\d{1,2})?)?$|^\d{2}$|^\d{6}$|^\d{8}$/.test(birth)) fail('생년월일 형식이 맞지 않는 회원이 있습니다.');
    if (phone || birth) out[n] = { phone, birth };
  }
  if (!Object.keys(out).length) fail('파일에 연락처가 없습니다.');
  return out;
}

function mount(app, { settings, box, ROSTER, LABELS, accounts, roles }) {
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof ContactError) return res.status(e.status).json({ error: e.message });
      console.error('[연락처] 처리하지 못했습니다:', e.code || e.name);
      res.status(503).json({ error: '연락처를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  // 지금 이 사람이 연락처를 볼 수 있나. 아니면 까닭을 돌려준다.
  async function viewer(req) {
    const w = await roles.who(req);
    if (!w.caps.includes('contact')) return { why: '회장·운영단·임원만 볼 수 있습니다.' };
    const s = await accounts.session(req);
    if (!s || !s.trusted) return { why: '회장이나 총무가 「직책」 화면에서 이 구글 계정을 본인으로 확인하면 볼 수 있습니다.' };
    if (Date.now() - s.at > FRESH_DAYS * 24 * HOUR) return { why: '로그인한 지 30일이 지났습니다. 로그아웃하고 다시 로그인하면 볼 수 있습니다.' };
    return { ok: true, name: w.name, edit: w.caps.includes('roster') || w.caps.includes('all') };
  }
  const access = async req => (box ? viewer(req) : { why: '연락처 보관 열쇠(CONTACT_KEY)가 아직 설정되지 않았습니다.' });
  const need = async (req, edit) => {
    const a = await access(req);
    if (!a.ok || (edit && !a.edit)) fail(a.ok ? '회장과 운영단만 할 수 있습니다.' : a.why, 403);
    return a;
  };
  const json = async (k, d) => { const raw = await settings.get(k); return raw ? JSON.parse(raw) : d; };
  // 기록은 한 줄로 세운다. 기록하지 못하면 보여 주지도 않는다.
  let chain = Promise.resolve();
  const note = row => {
    const p = chain.then(async () => {
      const l = await json(LOG, []), at = Date.now();
      if (row.member && l.filter(x => x.by === row.by && x.member && at - Date.parse(x.at) < HOUR).length >= PER_HOUR)
        fail('한 시간에 볼 수 있는 인원을 넘었습니다. 잠시 후 다시 시도해 주세요.', 429);
      l.unshift({ at: new Date(at).toISOString(), ...row });
      await settings.set(LOG, JSON.stringify(l.slice(0, LOG_MAX)));
    });
    chain = p.catch(() => {});
    return p;
  };

  app.get('/api/contacts/status', wrap(async (req, res) => {
    const a = await access(req);
    if (!a.ok) return res.json({ can: false, why: a.why });
    const d = await json(DOC, null);
    // 값이 있는지 여부만. 값은 한 명씩 눌러서 본다.
    res.json({ can: true, edit: a.edit, at: d ? d.at : null, has: d ? Object.fromEntries(Object.entries(d.members).map(([n, m]) => [n, m.f])) : {} });
  }));
  app.post('/api/contacts/view', wrap(async (req, res) => {
    const a = await need(req), member = String((req.body || {}).member || '');
    if (!ROSTER.includes(member)) fail('명부에 없는 이름입니다.');
    const d = await json(DOC, null), m = d && Object.prototype.hasOwnProperty.call(d.members, member) ? d.members[member] : null;
    if (!m) return res.json({ phone: '', birth: '' });
    await note({ by: a.name, member });
    res.json(JSON.parse(box.open(m.box, 'mem:' + member)));
  }));
  app.post('/api/contacts/upload', wrap(async (req, res) => {
    const a = await need(req, true), clean = cleanDoc(req.body, ROSTER), members = {};
    for (const [n, v] of Object.entries(clean)) members[n] = { f: (v.phone ? 'p' : '') + (v.birth ? 'b' : ''), box: box.seal(JSON.stringify(v), 'mem:' + n) };
    await note({ by: a.name, what: `연락처 ${Object.keys(members).length}명 등록` });
    await settings.set(DOC, JSON.stringify({ at: new Date().toISOString(), members }));
    res.json({ ok: true, count: Object.keys(members).length });
  }));
  app.post('/api/contacts/clear', wrap(async (req, res) => {
    const a = await need(req, true);
    await note({ by: a.name, what: '등록한 연락처 모두 삭제' });
    await settings.set(DOC, '');
    res.json({ ok: true });
  }));
  app.get('/api/contacts/log', wrap(async (req, res) => {
    await need(req, true);
    const lab = n => LABELS[n] || n;
    res.json({ log: (await json(LOG, [])).slice(0, 100).map(x => ({ at: x.at, by: lab(x.by), text: x.what || `${lab(x.member)} 연락처 열람` })) });
  }));
  return { viewer };
}

module.exports = { sealer, sealedAccounts, cleanDoc, mount };
