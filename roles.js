// 직책별 권한 (총무 요청 2026-12-24).  /api/roles
//
//   회장     모든 권한
//   운영단   가입 승인 · 회원 명부 보기와 고치기 · 일정·유니폼 신청·회비 올리기 · 글쓰기 · 건의함 처리
//   감독     가입 승인 · 한울/타리 두 팀의 선수 명단·포메이션·자리 고치기 · 상대팀 경기 스타팅 라인업 · 글쓰기
//            (조직도의 「선수단」이 이 직책이다. 라인업은 운영단이 고치지 못한다 — 단장 요청 2027-01-02)
//   임원     가입 승인 · 회원 명부 보기 · 글쓰기 (부회장·고문·상조회장처럼 위 셋에 없는 임원)
//   연락처(전화번호·생년월일)는 사이트에 두지 않는다 (단장 결정 2027-01-01). PC 명부에만 있다.
//   한 분이 여러 직책을 가질 수 있다. 총무 비밀번호(?key=)는 전처럼 모든 것을 연다.
//
//   누가 어느 직책인지는 총무나 회장이 화면에서 정하고 DB(settings 의 roles)에 둔다. 저장소가 공개라 코드에 이름을 적지 않는다.
//   아직 정한 적이 없으면 환경변수 ROLES(회장:이름;운영단:이름,이름;감독:이름;임원:이름)를 쓰고,
//   그것도 없으면 전에 쓰던 게시판 임원진 명단(post_staff)을 임원으로 본다.
//
//   **권한은 번호까지 확인된 계정에만 연다.** 가입할 때 이름은 본인이 적는 것이라 이름만으로는 열지 않는다.
//
//   화면은 총무 비밀번호 자리에 key=me 를 보낸다. 그러면 여기서 로그인한 분의 직책을 보고,
//   그 직책이 쓸 수 있는 주소일 때만 guard 가 통과시킨다. 어느 직책이 무엇을 여는지는 아래 두 표가 전부다.
const KINDS = [
  { id: 'president', name: '회장', caps: ['all', 'approve', 'members', 'roster', 'teams', 'lineup', 'events', 'kit', 'dues', 'post', 'idea'] },
  { id: 'ops', name: '운영단', caps: ['approve', 'members', 'roster', 'events', 'kit', 'dues', 'post', 'idea'] },
  { id: 'coach', name: '감독', caps: ['approve', 'teams', 'lineup', 'post'] },
  { id: 'officer', name: '임원', caps: ['approve', 'members', 'post'] },
];
const PATHS = [
  ['approve', /^\/api\/auth\/admin\//],
  ['members', /^\/api\/roster$/],
  ['roster', /^\/api\/roster(\/|$)/],
  ['events', /^\/api\/events\/(admin\/|reply$)/],
  ['kit', /^\/api\/kit\/admin\//],
  ['dues', /^\/api\/dues\/admin\//],
  ['idea', /^\/api\/ideas\/admin\//],
  ['lineup', /^\/api\/starting\/save$/],
  ['teams', /^\/api\/board\/(mine|formation|publish|name|admin\/check|admin\/move)$/],
];
const ME = 'me';
const MAX = 30;

const blank = () => Object.fromEntries(KINDS.map(k => [k.id, []]));
// 모르는 직책·이름 아닌 값은 버리고, 명단에 없는 이름도 뺀다(known 을 줄 때만)
function clean(doc, known) {
  const out = blank();
  for (const k of KINDS) {
    const l = doc && doc[k.id];
    if (!Array.isArray(l)) continue;
    out[k.id] = [...new Set(l.map(x => String(x).trim()).filter(Boolean))].filter(n => !known || known.has(n)).slice(0, MAX);
  }
  return out;
}
// 「회장:홍길동;운영단:김철수,이영희」
function parseEnv(v) {
  const out = blank();
  let any = false;
  for (const part of String(v || '').split(';')) {
    const i = part.indexOf(':');
    const k = i > 0 && KINDS.find(x => x.name === part.slice(0, i).trim());
    if (!k) continue;
    out[k.id] = part.slice(i + 1).split(',').map(s => s.trim()).filter(Boolean);
    any = any || out[k.id].length > 0;
  }
  return any ? clean(out) : null;
}
const kindsOf = (doc, name) => (name ? KINDS.filter(k => doc[k.id].includes(name)) : []);
const capsOf = (doc, name) => [...new Set(kindsOf(doc, name).flatMap(k => k.caps))];
const capAllows = (caps, path) => caps.includes('all') || PATHS.some(([c, re]) => caps.includes(c) && re.test(path));

function create({ settings, accounts, env = '' }) {
  const acc = () => (typeof accounts === 'function' ? accounts() : accounts);
  const parse = raw => { try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; } };
  const fromEnv = parseEnv(env);
  async function load() {
    const saved = parse(await settings.get('roles'));
    if (saved) return clean(saved);
    if (fromEnv) return fromEnv;
    return clean({ officer: parse(await settings.get('post_staff')) });
  }
  // 이름과 번호 확인 여부로 직책을 읽는다. caps 는 번호까지 확인됐을 때만 찬다.
  // 구글 로그인 응답처럼 쿠키가 아직 없는 자리(account-routes 의 /api/auth/google)에서도 이것으로 바로 알려준다.
  async function of(name, phoneOk) {
    if (!name) return { name: null, kinds: [], caps: [] };
    const doc = await load();
    return { name, kinds: kindsOf(doc, name).map(k => k.name), caps: phoneOk ? capsOf(doc, name) : [] };
  }
  // 로그인한 분의 이름과 직책
  async function who(req) {
    const a = acc();
    const p = a && a.enabled ? await a.principal(req) : null;
    return p ? of(p.name, p.phoneOk) : of(null, false);
  }
  return {
    KINDS, load, who, of,
    save: doc => settings.set('roles', JSON.stringify(doc)),
    async can(req, cap) { return (await who(req)).caps.includes(cap); },
    // 게시판이 쓰는 임원 전체 (구글 로그인이 꺼져 있을 때도 쓴다)
    async names() { const d = await load(); return [...new Set(KINDS.flatMap(k => d[k.id]))]; },
    // key=me 로 온 요청에 로그인한 분의 권한을 붙인다. guard 보다 먼저 돈다.
    middleware: async (req, res, next) => {
      if (req.query.key !== ME) return next();
      try {
        const w = await who(req);
        req.role = { ...w, ok: capAllows(w.caps, req.path) };
        next();
      } catch (e) {
        console.error('[직책]', e);
        res.status(503).json({ error: '권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
      }
    },
  };
}
// guard 가 부른다. key=me 가 아니면 null(비밀번호로 확인), 맞으면 통과 여부.
function check(req, res) {
  if (req.query.key !== ME) return null;
  if (req.role && req.role.ok) return true;
  res.status(403).json({ error: '이 기능을 사용할 권한이 없습니다. 직책과 전화번호 확인 상태를 확인해 주세요.' });
  return false;
}

// 직책 보기·정하기 — 총무와 회장만. (PATHS 에 없으니 key=me 는 all 만 통과한다)
function mount(app, { roles, guard, ROSTER, LABELS, accounts, strongKey = () => false }) {
  const known = async () => new Set([...ROSTER, ...(accounts && accounts.enabled ? await accounts.extraMembers() : [])]);
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!guard(req, res)) return;
    try { await fn(req, res); }
    catch (e) { console.error('[직책]', e); res.status(503).json({ error: '직책을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' }); }
  };
  app.get('/api/roles', wrap(async (req, res) => {
    const names = [...(await known())].map(v => ({ v, label: LABELS[v] || v })).sort((a, b) => a.label.localeCompare(b.label, 'ko'));
    res.json({ kinds: KINDS.map(({ id, name }) => ({ id, name })), roles: await roles.load(), members: names });
  }));
  app.post('/api/roles', wrap(async (req, res) => {
    // 직책은 연락처까지 여는 열쇠다. 폰으로 여는 짧은 비밀번호로는 바꾸지 못한다.
    if (!req.role && !strongKey(req)) return res.status(403).json({ error: '직책은 회장이나 총무 열쇠(긴 비밀번호)로만 변경할 수 있습니다.' });
    const doc = clean((req.body || {}).roles, await known());
    // 회장이 실수로 본인을 빼면 다시 들어올 길이 없다
    if (req.role && !doc.president.includes(req.role.name))
      return res.status(409).json({ error: '본인은 회장에서 제외할 수 없습니다. 총무에게 문의해 주세요.' });
    await roles.save(doc);
    res.json({ ok: true, roles: doc });
  }));
}

module.exports = { KINDS, ME, create, mount, check, clean, parseEnv, capsOf, capAllows };
