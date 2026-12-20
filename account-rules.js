// 구글 로그인 회원 — 활동명(실명)과 승인 규칙. 입출력 없이 값만 다룬다.
//
//   흐름 (총무 결정 2026-12-20): 구글 로그인 → 활동명(실명)을 정한다
//     명단(ROSTER)에 있는 이름   → 자동 승인 (그 회원과 계정이 묶인다)
//     명단에 없는 이름           → 관리자(총무) 승인 대기
//
//   자동 승인 조건 (총무 결정 2026-12-20 — 「이제 전화번호는 필요없어요」):
//     - 전화 뒷 4자리는 묻지 않는다. 명단 이름이면 바로 승인
//     - 사칭 대비: 명단 한 이름에는 구글 계정 **하나만** 묶인다. 이미 묶인 이름을 다른 계정이 고르면 총무 승인으로 넘어가고,
//       총무가 「연결 해제」로 풀 수 있다
//     - 동명이인(명부에 최지훈S/최지훈B처럼 둘)은 둘 중 누구인지 고른다
//
//   계정 문서: { sub, email, name, member, status, reason, created_at, decided_at, decided_by }
//     status: 'new'(활동명 전) | 'pending' | 'approved' | 'rejected'
//     member: 명부 이름(명부 회원) — 명부에 없는 새 회원은 null이고, 승인되면 활동명이 곧 회원 이름이다.

const STATUSES = ['new', 'pending', 'approved', 'rejected'];
const REASONS = {
  not_in_roster: '명단에 없는 이름이라 관리자 확인이 필요합니다.',
  taken: '이 이름은 이미 다른 구글 계정과 연결돼 있어 관리자가 확인합니다.',
  name_taken: '같은 활동명의 회원이 이미 있어 관리자가 확인합니다.',
};

class AccountError extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const fail = (msg, status, extra) => { throw new AccountError(msg, status, extra); };

// 활동명은 실명이다: 한글·영문과 띄어쓰기만, 2~20자.
function cleanName(raw) {
  const s = String(raw == null ? '' : raw).normalize('NFC').replace(/\s+/g, ' ').trim();
  if (s.length < 2 || s.length > 20) fail('활동명(실명)을 2~20자로 적어 주세요.');
  if (!/^[가-힣a-zA-Z ]+$/.test(s)) fail('활동명은 실명으로, 한글이나 영문만 적어 주세요.');
  return s;
}

// 명부 표기에서 화면 이름의 괄호 구분자를 뗀 「사람 이름」. 최지훈S=최지훈 (동생) → 최지훈
const baseName = (v, labels) => String((labels && labels[v]) || v).replace(/\s*\(.*\)\s*$/, '').trim();

// 활동명과 맞는 명부 회원들 (동명이인이면 여럿).
function rosterMatches(name, roster, labels) {
  return roster.filter(v => v === name || baseName(v, labels) === name);
}

// 활동명 제출을 판정한다. 계정 문서를 직접 바꾸고 결과를 돌려준다.
//   input: { name, member?(동명이인 중 고른 명부 이름) }
//   ctx:   { roster, labels, linkedSub(n, sub) → 그 명부 회원과 묶인 다른 승인 계정 sub | null,
//            nameTaken(name, sub) → 같은 활동명의 다른 승인 계정이 있나, now() }
// 반환: { account, auto: bool }  또는 AccountError (409 + extra.needChoice — 동명이인 고르기)
function submitName(account, input, ctx) {
  if (account.status === 'approved') fail('이미 승인된 계정입니다. 활동명을 바꾸려면 관리자에게 요청해 주세요.', 409);
  const name = cleanName(input.name);
  const matches = rosterMatches(name, ctx.roster, ctx.labels);
  const at = (ctx.now ? ctx.now() : new Date()).toISOString();
  const pend = (reason, member = null) => {
    Object.assign(account, {
      name, member, status: 'pending', reason, submitted_at: at, decided_at: null, decided_by: null,
    });
    return { account, auto: false };
  };

  if (!matches.length) return pend(ctx.nameTaken(name, account.sub) ? 'name_taken' : 'not_in_roster');
  let member = matches[0];
  if (matches.length > 1) {
    if (!input.member || !matches.includes(input.member)) {
      fail('같은 이름의 회원이 여럿입니다. 본인을 골라 주세요.', 409, {
        needChoice: matches.map(v => ({ v, label: (ctx.labels && ctx.labels[v]) || v })),
      });
    }
    member = input.member;
  }
  if (ctx.linkedSub(member, account.sub)) return pend('taken', member);
  Object.assign(account, {
    name, member, status: 'approved', reason: null, submitted_at: at, decided_at: at, decided_by: 'auto',
  });
  return { account, auto: true };
}

// 총무 결정. action: approve | reject | unlink(계정을 다시 활동명 전으로)
//   approve에 member를 주면 그 명부 회원과 묶는다 (명부에 있는데 번호가 없는 분 등).
function decide(account, action, opts, ctx) {
  const at = (ctx.now ? ctx.now() : new Date()).toISOString();
  if (action === 'approve') {
    if (!account.name) fail('활동명을 아직 정하지 않은 계정입니다.');
    let member = opts.member === undefined ? account.member : (opts.member || null);
    if (member && !ctx.roster.includes(member)) fail('명부에 없는 이름입니다.');
    if (member && ctx.linkedSub(member, account.sub)) fail('그 명부 회원은 이미 다른 계정과 연결돼 있습니다. 먼저 그 계정을 해제해 주세요.', 409);
    if (!member && ctx.roster.includes(account.name)) member = account.name;
    if (!member && ctx.nameTaken(account.name, account.sub)) fail('같은 활동명의 회원이 이미 있습니다. 활동명을 구분해 달라고 요청해 주세요.', 409);
    Object.assign(account, { member, status: 'approved', reason: null, decided_at: at, decided_by: opts.by || 'admin' });
  } else if (action === 'reject') {
    Object.assign(account, { status: 'rejected', decided_at: at, decided_by: opts.by || 'admin' });
  } else if (action === 'unlink') {
    Object.assign(account, { name: null, member: null, status: 'new', reason: null, decided_at: at, decided_by: opts.by || 'admin' });
  } else fail('알 수 없는 처리입니다.');
  return account;
}

// 이 계정이 사이트 안에서 쓰는 회원 이름 (경기 기록 등). 승인 전이면 null.
const memberOf = a => (a && a.status === 'approved' ? (a.member || a.name) : null);

module.exports = { STATUSES, REASONS, AccountError, cleanName, baseName, rosterMatches, submitName, decide, memberOf };
