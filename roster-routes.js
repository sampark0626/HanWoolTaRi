// 회원 명부 보기·고치기 (운영단·회장·총무).  /api/roster
//
//   서버가 이미 가진 값만 다룬다: 이름·등번호·사이즈·연령대·활동/휴면.
//   **연락처와 생년월일은 여기로 나가지 않는다** — 따로 잠가 둔 contacts.js 만 다룬다.
//
//   바탕은 환경변수(총무 PC의 명부에서 만든 값)이고, 화면에서 고친 것만 DB(settings 의 roster_edit)에 덧댄다.
//   덧댄 값은 투표·등번호·보드·일정이 함께 쓰는 ROSTER·BASE·SIZE·AGE·DORMANT 에 바로 반영한다(그 객체를 그 자리에서 고친다).
//   총무 PC의 명부(members.csv)는 저절로 바뀌지 않는다. 화면의 「보정 줄 복사」로 adjustments.csv 에 옮긴다.
const K = require('./public/kitnum');
const AGES = ['10대', '20대', '30대', '40대', '50대', '60대', '70대'];
const KEY = 'roster_edit';
const LOG_MAX = 60;

class RosterError extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const fail = (m, s) => { throw new RosterError(m, s); };

module.exports = function mountRoster(app, deps) {
  const {
    settings, kitStore, boardStore, accounts, guard,
    ROSTER, ROSTER_VIEW, LABELS, DORMANT, AGE, BASE, BASE_SIZE, AUTH = {}, roles = null,
  } = deps;
  const labelOf = n => LABELS[n] || n;
  const env = {
    roster: [...ROSTER], number: { ...BASE }, size: { ...BASE_SIZE }, age: { ...AGE }, dormant: new Set(DORMANT),
  };
  // 명부(환경변수)에 적힌 그 회원의 값. 화면에서 더한 회원은 빈 값에서 시작한다.
  const baseOf = n => ({
    number: K.parseBase(env.number[n]), size: env.size[n] || null, age: env.age[n] || null, active: !env.dormant.has(n),
  });

  const load = async () => {
    const raw = await settings.get(KEY);
    let d = null;
    try { d = raw ? JSON.parse(raw) : null; } catch (e) { d = null; }
    return { added: (d && d.added) || [], edits: (d && d.edits) || {}, log: (d && d.log) || [] };
  };
  const now = (doc, n) => ({ ...baseOf(n), ...(doc.edits[n] || {}) });

  function apply(doc) {
    const names = [...env.roster, ...doc.added.filter(n => !env.roster.includes(n))];
    ROSTER.splice(0, ROSTER.length, ...names);
    ROSTER_VIEW.splice(0, ROSTER_VIEW.length, ...names.map(v => ({ v, label: labelOf(v) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ko')));
    DORMANT.clear();
    for (const n of env.dormant) if (!names.includes(n)) DORMANT.add(n);
    for (const n of names) {
      const v = now(doc, n);
      const put = (obj, x) => { if (x == null) delete obj[n]; else obj[n] = String(x); };
      put(BASE, v.number); put(BASE_SIZE, v.size); put(AGE, v.age);
      if (!v.active) DORMANT.add(n);
    }
  }

  // 켤 때 한 번 덧댄다. 그 전에 온 요청은 잠깐 기다렸다 처리한다(DB가 늦어도 3초를 넘기지 않는다).
  const first = load().then(apply).catch(e => console.error('[명부] 수정한 값을 읽지 못했습니다:', e.message));
  const ready = Promise.race([first, new Promise(r => setTimeout(r, 3000).unref())]);

  // 한 번에 하나씩 고친다. 두 분이 동시에 눌러도 앞사람 것을 덮지 않게.
  let chain = Promise.resolve();
  const change = fn => {
    const p = chain.then(async () => {
      const doc = await load();
      const out = await fn(doc);
      doc.log = doc.log.slice(0, LOG_MAX);
      await settings.set(KEY, JSON.stringify(doc));
      apply(doc);
      return out;
    });
    chain = p.catch(() => {});
    return p;
  };

  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!guard(req, res)) return;
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof RosterError) return res.status(e.status).json({ error: e.message });
      console.error('[명부]', e);
      res.status(503).json({ error: '명부를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  const byOf = req => (req.role && req.role.name ? labelOf(req.role.name) : '총무');
  const ordersNow = async () => Object.fromEntries((await kitStore.all()).map(r => [r.member, r.payload]));

  function readFields(b) {
    let number = null, size = null;
    try {
      if (String(b.number == null ? '' : b.number).trim() !== '') number = K.cleanNumber(b.number);
      if (b.size) size = K.cleanSize(b.size);
    } catch (e) { fail(e.message); }
    const age = b.age ? String(b.age) : null;
    if (age && !AGES.includes(age)) fail('연령대를 선택해 주세요.');
    return { number, size, age, active: b.active !== false && b.active !== 'false' };
  }
  const say = v => [v.number == null ? '번호 없음' : v.number + '번', v.size ? K.SIZES.find(s => s.id === v.size).name : '사이즈 없음', v.age || '연령대 없음', v.active ? '활동' : '휴면'];

  // 이 회원이 그 번호를 쓸 수 있나. 신청해 둔 번호가 명부 번호보다 먼저다.
  function checkNumber(orders, member, v, roster) {
    if (v.number == null || !v.active) return;
    const c = K.claimsOf({ roster, base: BASE, orders, isActive: n => !DORMANT.has(n) });
    if (!K.canTake(c, v.number, member))
      fail(`${v.number}번은 ${c.get(v.number).hard.filter(n => n !== member).map(labelOf).join(', ')} 님이 사용하고 있습니다.`, 409);
  }

  async function list() {
    const on = accounts && accounts.enabled;
    const [doc, orders, extra, st, rl] = await Promise.all([load(), ordersNow(), on ? accounts.extraMembers() : [], on ? accounts.states() : {}, roles ? roles.load() : {}]);
    const kinds = roles ? roles.KINDS : [];
    return {
      ages: AGES, sizes: K.SIZES.map(s => ({ id: s.id, name: s.name })),
      members: ROSTER_VIEW.map(({ v, label }) => {
        const x = now(doc, v), o = orders[v];
        const b = baseOf(v);
        const cur = { ...x, number: o && Number.isInteger(o.number) ? o.number : x.number, size: (o && o.size) || x.size };
        return {
          v, label, ...cur,
          join: (st[v] || {}).join || 'no',
          // 번호: ok 확인됨 | diff 명부와 다름 | no 아직 | none 명부에 번호가 없어 견줄 수 없음
          phone: st[v] && st[v].phone !== 'no' ? st[v].phone : Object.prototype.hasOwnProperty.call(AUTH, v) ? 'no' : 'none',
          roles: kinds.filter(k => (rl[k.id] || []).includes(v)).map(k => k.name),
          added: !env.roster.includes(v),
          // 명부에서 온 값과 달라진 항목 — 총무 PC 명부에 옮길 것
          diff: ['number', 'size', 'age', 'active'].filter(k => cur[k] !== b[k]),
        };
      }),
      newcomers: extra.filter(n => !ROSTER.includes(n)),
      log: doc.log,
    };
  }

  app.get('/api/roster', wrap(async (req, res) => res.json(await list())));

  app.post('/api/roster/save', wrap(async (req, res) => {
    const b = req.body || {}, member = String(b.member || ''), v = readFields(b), by = byOf(req);
    await change(async doc => {
      if (!ROSTER.includes(member)) fail('명부에 없는 이름입니다.');
      const orders = await ordersNow(), o = orders[member];
      const before = now(doc, member);
      if (o) { if (Number.isInteger(o.number)) before.number = o.number; before.size = o.size || before.size; }
      if (v.number !== before.number || v.active !== before.active) checkNumber(orders, member, v, ROSTER);
      // 이미 신청한 회원이면 신청 내역이 명부보다 먼저 쓰이므로 그것도 같이 고친다
      if (o && (v.number !== before.number || v.size !== before.size)) {
        await kitStore.save(member, all => {
          checkNumber(all, member, v, ROSTER);
          return { ...all[member], number: v.number, size: v.size, by };
        });
      }
      const env0 = baseOf(member), e = {};
      for (const k of Object.keys(v)) if (v[k] !== env0[k]) e[k] = v[k];
      if (Object.keys(e).length) doc.edits[member] = e; else delete doc.edits[member];
      if (v.active !== before.active && boardStore)       // 보드에서 따로 표시해 둔 활동/휴면이 이것을 가리지 않게
        await boardStore.update(s => { if (s.active) delete s.active[member]; return s; });
      const was = say(before), is = say(v), text = is.map((x, i) => (x === was[i] ? null : `${was[i]} → ${x}`)).filter(Boolean);
      if (text.length) doc.log.unshift({ at: new Date().toISOString(), by, text: `${labelOf(member)}: ${text.join(', ')}` });
    });
    res.json(await list());
  }));

  // 여러 명을 한 번에 활동/휴면으로. 한 명이라도 번호가 겹치면 아무것도 바꾸지 않는다.
  app.post('/api/roster/bulk', wrap(async (req, res) => {
    const b = req.body || {}, active = b.active === true, by = byOf(req);
    const names = [...new Set(Array.isArray(b.members) ? b.members.map(String) : [])];
    if (!names.length) fail('회원을 선택해 주세요.');
    await change(async doc => {
      if (names.some(n => !ROSTER.includes(n))) fail('명부에 없는 이름이 있습니다.');
      const orders = await ordersNow(), list = names.filter(n => now(doc, n).active !== active);
      const on = n => !DORMANT.has(n) || (active && list.includes(n));
      if (active) {
        const c = K.claimsOf({ roster: ROSTER, base: BASE, orders, isActive: on });
        const hit = [...c].filter(([, x]) => x.hard.length > 1 && x.hard.some(n => list.includes(n)));
        if (hit.length) fail(hit.map(([n, x]) => `${n}번이 겹칩니다: ${x.hard.map(labelOf).join(', ')}`).join(' / ') + '. 번호를 먼저 수정해 주세요.', 409);
      }
      for (const n of list) {
        const e = { ...(doc.edits[n] || {}), active };
        if (baseOf(n).active === active) delete e.active;
        if (Object.keys(e).length) doc.edits[n] = e; else delete doc.edits[n];
        doc.log.unshift({ at: new Date().toISOString(), by, text: `${labelOf(n)}: ${active ? '휴면 → 활동' : '활동 → 휴면'}` });
      }
      if (list.length && boardStore) await boardStore.update(s => { if (s.active) for (const n of list) delete s.active[n]; return s; });
    });
    res.json(await list());
  }));

  app.post('/api/roster/add', wrap(async (req, res) => {
    const b = req.body || {}, name = String(b.name || '').normalize('NFC').trim().replace(/\s+/g, ' '), v = readFields(b), by = byOf(req);
    if (!/^[가-힣A-Za-z][가-힣A-Za-z ]{1,19}$/.test(name)) fail('이름을 한글이나 영문 2~20자로 입력해 주세요.');
    await change(async doc => {
      if (ROSTER.includes(name) || ROSTER.some(n => labelOf(n) === name)) fail('이미 명부에 있는 이름입니다. 동명이인이면 이름 뒤에 A·B처럼 붙여 주세요.', 409);
      checkNumber(await ordersNow(), name, v, [...ROSTER, name]);
      doc.added.push(name);
      const e = {};
      for (const [k, x] of Object.entries(v)) if (x !== baseOf(name)[k]) e[k] = x;
      if (Object.keys(e).length) doc.edits[name] = e;
      doc.log.unshift({ at: new Date().toISOString(), by, text: `${name}: 명부에 추가` });
    });
    // 이미 새 회원으로 가입한 분이면 그 계정과 묶는다. 안 그러면 같은 이름으로 또 가입할 수 있다.
    if (accounts && accounts.enabled) await accounts.linkByName(name);
    res.json(await list());
  }));

  return { ready };
};
module.exports.AGES = AGES;
