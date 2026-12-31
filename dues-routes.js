// 내 회비 API.  /api/dues
//
//   납부 내역은 이 서버에서 가장 조심해서 다루는 값이다. 그래서 다른 화면과 달리:
//     · **구글로 로그인해 승인된 본인 것만** 내려준다. 이름 + 전화 뒷 4자리로는 열리지 않는다
//       (그 방식은 번호가 틀려도 들어올 수 있게 해 둔 것이라 본인 확인이 되지 않는다)
//     · 전체 목록을 주는 길이 없다. 총무 열쇠로도 한 명씩만 본다
//     · 장부에서 만든 요약만 받는다: 목표·납부·남은 금액과 (날짜, 금액). 입금자명·잔액·메모는 받지 않는다
//
//   올리기: 총무 PC에서 scripts/make_dues_upload.py 가 만든 파일을 총무 화면에서 고른다 → POST /api/dues/admin/upload
//
//   연도마다 따로 둔다 (단장 요청 2026-12-31). 새해 파일을 올려도 지난해 내역은 남고, 같은 해를 다시 올리면 그 해만 바뀐다.
//     저장: { years: { '2026': {...}, '2027': {...} } }. 전에는 한 해치만 그대로 적었다 — 읽을 때 옮겨 담는다.
//
//   이체 계좌: 총무가 관리 화면에서 직접 적는다. 코드·저장소에는 적지 않는다.
//     남은 금액이 있는 본인에게만 내려간다. 돈은 회원이 자기 앱에서 보내고, 이 서버는 이체에 관여하지 않는다.
const KEY = 'dues_doc', PAY = 'dues_pay';
// 은행 코드는 카카오페이 「계좌송금 앱링크 가이드」 v1.0 의 표
const BANKS = { 카카오뱅크: '090', 토스뱅크: '092', 케이뱅크: '089', 국민은행: '004', 신한은행: '088', 우리은행: '020', 하나은행: '081', NH농협은행: '011', IBK기업은행: '003', 새마을금고: '045', 우체국: '071', 신협: '048' };
const STATES = ['완납', '부분납', '미납', '직책', '면제', '휴면', '객원', '가족'];
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const won = v => (Number.isInteger(v) && v >= 0 && v <= 100000000 ? v : null);

class DuesError extends Error {}
function cleanDoc(b, roster) {
  if (!b || !/^\d{4}$/.test(String(b.year)) || !isDate(String(b.asOf || '')) || !b.members || typeof b.members !== 'object')
    throw new DuesError('회비 파일이 아닙니다. make_dues_upload.py 가 만든 파일을 선택해 주세요.');
  const members = {};
  for (const [name, m] of Object.entries(b.members)) {
    if (!roster.includes(name)) throw new DuesError('사이트 명부에 없는 이름이 파일에 있습니다. 명부를 먼저 맞춰 주세요.');
    const row = { target: won(m.target), paid: won(m.paid), unpaid: won(m.unpaid), state: String(m.state) };
    const rows = Array.isArray(m.rows) ? m.rows.map(r => ({ date: r.date === null ? null : String(r.date), amount: won(r.amount) })) : null;
    if (Object.values(row).includes(null) || !STATES.includes(row.state) || !rows || rows.length > 100
      || rows.some(r => r.amount === null || (r.date !== null && !isDate(r.date))))
      throw new DuesError('회비 파일의 값이 맞지 않습니다. 파일을 다시 만들어 주세요.');
    // 화면의 「낸 돈」과 아래 내역의 합이 다르면 회원이 장부를 못 믿게 된다. 그런 파일은 통째로 받지 않는다.
    if (rows.reduce((a, r) => a + r.amount, 0) !== row.paid)
      throw new DuesError('납부액의 합계와 내역이 맞지 않는 회원이 있습니다. 파일을 다시 만들어 주세요.');
    members[name] = { ...row, rows };                 // 정해진 칸만 담는다. 파일에 다른 것이 있어도 저장하지 않는다
  }
  if (!Object.keys(members).length) throw new DuesError('파일에 회원이 없습니다.');
  return { year: String(b.year), asOf: String(b.asOf), members };
}

function cleanPay(b) {
  const bank = String((b && b.bank) || ''), raw = String((b && b.account) || '').trim(), account = raw.replace(/[\s-]/g, '');
  const holder = String((b && b.holder) || '').trim();
  if (!Object.prototype.hasOwnProperty.call(BANKS, bank)) throw new DuesError('은행을 선택해 주세요.');
  if (!/^\d{10,16}$/.test(account)) throw new DuesError('계좌번호를 숫자로 입력해 주세요. 보통 10~16자리입니다.');
  if (!holder || holder.length > 20 || /[<>\u0000-\u001f]/.test(holder)) throw new DuesError('예금주를 20자 안으로 입력해 주세요.');
  return { bank, account, show: /^[\d-]+$/.test(raw) ? raw : account, holder };
}

module.exports = function mountDues(app, deps) {
  const { settings, ROSTER, guard, login = require('./login-gate').OFF } = deps;
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof DuesError) return res.status(400).json({ error: e.message });
      console.error('[회비]', e.message);              // 내용이 로그에 남지 않게 메시지만
      res.status(503).json({ error: '회비를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  // 새 해가 먼저
  const read = async () => {
    const raw = await settings.get(KEY), j = raw ? JSON.parse(raw) : null;
    const years = !j ? {} : j.years || { [j.year]: j };
    return Object.values(years).sort((a, b) => b.year.localeCompare(a.year));
  };
  const write = list => settings.set(KEY, list.length ? JSON.stringify({ years: Object.fromEntries(list.map(d => [d.year, d])) }) : '');

  const readPay = async () => { const raw = await settings.get(PAY); return raw ? JSON.parse(raw) : null; };

  app.get('/api/dues', wrap(async (req, res) => {
    let who;
    if (req.query.key) { if (!guard(req, res)) return; who = String(req.query.member || ''); }
    else if (!login.on) return res.json({ state: 'login-off' });
    else {
      who = await login.need(req, res); if (!who) return;
      // 이름만 확인된 계정에는 주지 않는다 (번호를 묻기 전에 가입한 회원)
      const p = await login.phone(req);
      if (p !== 'ok') return res.json({ state: p === 'wait' ? 'phone-wait' : 'phone' });
    }
    const list = await read();
    if (!list.length) return res.json({ state: 'empty' });
    const [d, ...past] = list.map(x => ({ year: x.year, asOf: x.asOf, me: Object.prototype.hasOwnProperty.call(x.members, who) ? x.members[who] : null }));
    const p = !req.query.key && [d, ...past].some(x => x.me && x.me.unpaid) ? await readPay() : null;
    res.json({ state: d.me ? 'ok' : 'none', ...d, past: past.filter(x => x.me),
      ...(p ? { pay: { bank: p.bank, code: BANKS[p.bank], account: p.account, show: p.show, holder: p.holder } } : {}) });
  }));

  // 총무: 올려 둔 것이 언제 것인지만 본다.
  app.get('/api/dues/admin/info', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    res.json({ loginOn: login.on, years: (await read()).map(d => ({ year: d.year, asOf: d.asOf, count: Object.keys(d.members).length })),
      pay: await readPay(), banks: Object.keys(BANKS) });
  }));
  app.post('/api/dues/admin/pay', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    if ((req.body || {}).remove === true) { await settings.set(PAY, ''); return res.json({ ok: true }); }
    // 계좌가 바뀌면 회원 돈이 다른 곳으로 간다. 누가 언제 정했는지 남긴다
    const p = { ...cleanPay(req.body), by: (req.role && req.role.name) || '총무', at: new Date().toISOString() };
    await settings.set(PAY, JSON.stringify(p));
    res.json({ ok: true, pay: p });
  }));
  app.post('/api/dues/admin/upload', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const d = cleanDoc(req.body, ROSTER);
    await write([...(await read()).filter(x => x.year !== d.year), d]);
    res.json({ ok: true, year: d.year, asOf: d.asOf, count: Object.keys(d.members).length });
  }));
  app.post('/api/dues/admin/clear', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const year = String((req.body || {}).year || ''), list = await read();
    if (!list.some(d => d.year === year)) throw new DuesError('삭제할 연도를 선택해 주세요.');
    await write(list.filter(d => d.year !== year));
    res.json({ ok: true });
  }));
};
module.exports.cleanDoc = cleanDoc;
module.exports.cleanPay = cleanPay;
