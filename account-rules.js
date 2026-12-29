// 구글 로그인 회원 — 활동명(실명)과 승인 규칙. 입출력 없이 값만 다룬다.
//
//   흐름 (총무 결정 2026-12-20): 구글 로그인 → 활동명(실명)을 정한다
//     명단(ROSTER)에 있는 이름   → 자동 승인 (그 회원과 계정이 묶인다)
//     명단에 없는 이름           → 관리자(총무) 승인 대기
//
//   자동 승인 조건 (총무 결정 2026-12-24 — 「이름만 있으면 되며 전화번호는 명부와 다를 경우 명부를 업데이트」):
//     - 이름과 전화번호를 함께 받지만 **승인은 이름만** 본다. 명단에 있으면 바로 승인, 없으면 신규 회원으로 보고 임원진이 승인한다
//     - 번호가 명부와 다르거나 명부에 없으면 가입은 시키고, 적은 번호를 「명부에 옮길 번호」로 받아 둔다
//       (서버에는 명부 번호가 없고 뒷 4자리 해시(AUTH)만 있어 그것으로 견준다)
//     - 이름은 누구나 적을 수 있으므로 회비와 가입 관리 권한은 번호가 맞거나 총무가 명부에 옮긴 뒤(phone_ok)에 열린다
//     - 사칭 대비: 명단 한 이름에는 구글 계정 **하나만** 묶인다. 이미 묶인 이름을 다른 계정이 고르면 총무 승인으로 넘어가고,
//       총무가 「연결 해제」로 풀 수 있다
//     - 동명이인은 **활동 회원이 한 명뿐이면 그분으로** 바로 승인한다 (총무 결정 2026-12-24). 휴면인 분은 보기에 내지 않는다.
//       그 이름이 이미 묶였으면 다음 분은 총무가 확인한다. 활동 회원이 둘 이상일 때만 누구인지 고른다
//
//   계정 문서: { sub, email, name, member, status, reason, created_at, decided_at, decided_by }
//     phone_ok: 번호까지 확인된 계정인가 (회비·가입 관리 권한은 이것이 있어야 한다)
//     phone: 총무가 명부에 옮길 때까지만 두는 새 번호. 맞은 번호는 저장하지 않는다.  tries: 번호가 틀린 횟수
//     status: 'new'(활동명 전) | 'pending' | 'approved' | 'rejected'
//     member: 명부 이름(명부 회원) — 명부에 없는 새 회원은 null이고, 승인되면 활동명이 곧 회원 이름이다.

const STATUSES = ['new', 'pending', 'approved', 'rejected'];
const REASONS = {
  // 아래 둘은 번호까지 맞아야 했던 때(2026-12-24)의 신청에만 남아 있다
  phone_differs: '입력하신 전화번호가 명부와 달라 총무가 확인합니다. 확인되면 새 번호로 바뀝니다.',
  phone_missing: '명부에 전화번호가 없어 총무가 확인합니다.',
  not_in_roster: '명부에 없는 이름이라 신규 회원으로 신청되었습니다. 임원진이 승인하면 가입됩니다.',
  taken: '이 이름은 이미 다른 구글 계정과 연결되어 있어 관리자가 확인합니다.',
  homonym: '이름이 같은 회원이 있어 관리자가 확인합니다.',
  name_taken: '같은 활동명의 회원이 이미 있어 관리자가 확인합니다.',
};

class AccountError extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const fail = (msg, status, extra) => { throw new AccountError(msg, status, extra); };

// 활동명은 실명이다: 한글·영문과 띄어쓰기만, 2~20자.
function cleanName(raw) {
  const s = String(raw == null ? '' : raw).normalize('NFC').replace(/\s+/g, ' ').trim();
  if (s.length < 2 || s.length > 20) fail('활동명(실명)을 2~20자로 입력해 주세요.');
  if (!/^[가-힣a-zA-Z ]+$/.test(s)) fail('활동명은 실명으로, 한글이나 영문만 입력해 주세요.');
  return s;
}

// 휴대전화 번호 → 숫자만. +82 로 적어도 받는다.
function cleanPhone(raw) {
  const d = String(raw == null ? '' : raw).replace(/\D/g, '').replace(/^82(?=1)/, '0');
  if (!/^01\d{8,9}$/.test(d)) fail('휴대전화 번호를 010부터 모두 입력해 주세요.');
  return d;
}
const MAX_TRIES = 5;                       // 이만큼 틀리면 맞는 번호를 적어도 번호는 총무가 확인한다

// 명부 표기에서 화면 이름의 괄호 구분자를 뗀 「사람 이름」. 홍길동A=홍길동 (동생) → 홍길동
const baseName = (v, labels) => String((labels && labels[v]) || v).replace(/\s*\(.*\)\s*$/, '').trim();

// 활동명과 맞는 명부 회원들 (동명이인이면 여럿).
// 「홍 길동」처럼 띄어 적어도 같은 이름으로 본다.
function rosterMatches(name, roster, labels) {
  const flat = s => s.replace(/\s/g, '');
  return roster.filter(v => flat(v) === flat(name) || flat(baseName(v, labels)) === flat(name));
}

// 활동명 제출을 판정한다. 계정 문서를 직접 바꾸고 결과를 돌려준다.
//   input: { name, phone, member?(동명이인 중 고른 명부 이름) }
//   ctx.phoneOk(명부 이름, 뒷 4자리) → true | false | null(명부에 번호가 없다)
//   ctx:   { roster, labels, dormant(휴면 회원 Set), linkedSub(n, sub) → 그 명부 회원과 묶인 다른 승인 계정 sub | null,
//            nameTaken(name, sub) → 같은 활동명의 다른 승인 계정이 있나, now() }
// 반환: { account, auto: bool }  또는 AccountError (409 + extra.needChoice — 동명이인 고르기)
function submitName(account, input, ctx) {
  if (account.status === 'approved') fail('이미 승인된 계정입니다. 활동명을 바꾸려면 관리자에게 요청해 주세요.', 409);
  const name = cleanName(input.name);
  const phone = cleanPhone(input.phone);
  const matches = rosterMatches(name, ctx.roster, ctx.labels);
  const at = (ctx.now ? ctx.now() : new Date()).toISOString();
  const pend = (reason, member = null) => {
    Object.assign(account, {
      name, member, phone, phone_ok: false, status: 'pending', reason, submitted_at: at, decided_at: null, decided_by: null,
    });
    return { account, auto: false };
  };

  if (!matches.length) return pend(ctx.nameTaken(name, account.sub) ? 'name_taken' : 'not_in_roster');
  const active = matches.filter(v => !(ctx.dormant && ctx.dormant.has(v)));
  // 이름이 같아도 번호가 맞는 분이 한 명이면 그분이다
  const byPhone = matches.filter(v => ctx.phoneOk(v, phone.slice(-4)) === true);
  let member = byPhone.length === 1 ? byPhone[0] : active.length === 1 ? active[0] : matches[0];
  if (byPhone.length !== 1 && matches.length > 1 && active.length !== 1) {
    const choices = active.length ? active : matches;
    if (!input.member || !choices.includes(input.member)) {
      fail('같은 이름의 회원이 여럿입니다. 본인을 선택해 주세요.', 409, {
        needChoice: choices.map(v => ({ v, label: (ctx.labels && ctx.labels[v]) || v })),
      });
    }
    member = input.member;
  }
  if (ctx.linkedSub(member, account.sub)) {
    // 이름이 같은 다른 회원일 수 있다. 아직 안 묶인 분이 한 명이면 총무 화면에 그분을 미리 골라 둔다.
    const rest = matches.filter(v => v !== member && !ctx.linkedSub(v, account.sub));
    return rest.length ? pend('homonym', rest.length === 1 ? rest[0] : null) : pend('taken', member);
  }
  const known = ctx.phoneOk(member, phone.slice(-4));
  const phoneOk = known === true && (account.tries || 0) < MAX_TRIES;
  if (known === false) account.tries = (account.tries || 0) + 1;
  if (phoneOk) delete account.phone; else account.phone = phone;      // 명부에 옮길 새 번호
  Object.assign(account, {
    name, member, phone_ok: phoneOk, status: 'approved', reason: null, submitted_at: at, decided_at: at, decided_by: 'auto',
  });
  return { account, auto: true };
}

// 번호를 묻기 전에 가입한 회원이 나중에 번호만 확인한다. 다르면 명부에 옮길 새 번호로 받아 둔다(가입은 그대로).
function submitPhone(account, input, ctx) {
  if (account.status !== 'approved') fail('가입을 먼저 마쳐 주세요.', 409);
  if (account.phone_ok) fail('이미 확인된 전화번호입니다.', 409);
  const phone = cleanPhone(input.phone);
  const known = account.member ? ctx.phoneOk(account.member, phone.slice(-4)) : null;
  if (known === true && (account.tries || 0) < MAX_TRIES) {
    account.phone_ok = true; delete account.phone;
  } else {
    if (known === false) account.tries = (account.tries || 0) + 1;
    account.phone = phone;
  }
  return account;
}

// 총무 결정. action: approve | reject | unlink(계정을 다시 활동명 전으로)
//                    filed(본인 번호를 명부에 옮겼다 → 번호 확인으로 치고 서버에서 지운다)
//   approve에 member를 주면 그 명부 회원과 묶는다 (명부에 있는데 번호가 없는 분 등).
function decide(account, action, opts, ctx) {
  const at = (ctx.now ? ctx.now() : new Date()).toISOString();
  if (action === 'approve') {
    if (!account.name) fail('활동명을 아직 정하지 않은 계정입니다.');
    let member = opts.member === undefined ? account.member : (opts.member || null);
    if (member && !ctx.roster.includes(member)) fail('명부에 없는 이름입니다.');
    if (member && ctx.linkedSub(member, account.sub)) fail('그 명부 회원은 이미 다른 계정과 연결되어 있습니다. 먼저 그 계정을 해제해 주세요.', 409);
    if (!member && ctx.roster.includes(account.name)) member = account.name;
    if (!member && ctx.nameTaken(account.name, account.sub)) fail('같은 활동명의 회원이 이미 있습니다. 활동명을 구분하도록 요청해 주세요.', 409);
    delete account.trusted;                 // 다른 이름으로 다시 승인되면 본인 확인도 다시 받는다
    Object.assign(account, { member, status: 'approved', reason: null, phone_ok: !!account.phone, decided_at: at, decided_by: opts.by || 'admin' });
  } else if (action === 'reject') {
    delete account.phone; delete account.trusted;
    Object.assign(account, { status: 'rejected', decided_at: at, decided_by: opts.by || 'admin' });
  } else if (action === 'unlink') {
    delete account.phone; delete account.tries; delete account.trusted;
    Object.assign(account, { phone_ok: false, name: null, member: null, status: 'new', reason: null, decided_at: at, decided_by: opts.by || 'admin' });
  } else if (action === 'filed') {
    if (account.status !== 'approved' || !account.phone) fail('명부에 옮길 전화번호가 없습니다.', 409);
    account.phone_ok = true; delete account.phone; delete account.tries;
  } else if (action === 'trust') {
    if (account.status !== 'approved' || !account.phone_ok) fail('가입과 전화번호 확인이 끝난 계정만 할 수 있습니다.', 409);
    if (opts.on) account.trusted = { at, by: opts.by || 'admin' }; else delete account.trusted;
  } else fail('알 수 없는 처리입니다.');
  return account;
}

// 이 계정이 사이트 안에서 쓰는 회원 이름 (경기 기록 등). 승인 전이면 null.
const memberOf = a => (a && a.status === 'approved' ? (a.member || a.name) : null);

// 구글 계정 이름이 한글 실명 꼴이면 이름 칸에 미리 채워 준다. 승인에는 쓰지 않는다 — 본인이 보고 누른다.
function nameHint(claims) {
  const flat = s => String(s || '').normalize('NFC').replace(/\s/g, '');
  const ok = s => /^[가-힣]{2,5}$/.test(s);
  const full = flat(claims.family_name) + flat(claims.given_name);
  if (claims.family_name && claims.given_name && ok(full)) return full;
  return ok(flat(claims.name)) ? flat(claims.name) : '';
}

module.exports = { nameHint, STATUSES, REASONS, AccountError, cleanName, cleanPhone, submitPhone, MAX_TRIES, baseName, rosterMatches, submitName, decide, memberOf };
