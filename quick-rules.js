// 간단 골·도움 기록 규칙 — 입출력 없이 값만 다룬다.
//
//   간단 기록 한 건 = 한 날짜:
//     { date:'YYYY-MM-DD', kind:'scrimmage'|'opponent', players:[{member, goals, assists}], by, at }
//
//   그날 참석 투표(「참석」)한 선수를 불러와 선수마다 골·도움 개수만 적는다.
//   투표에 없던 선수는 명부에서 추가해 같은 모양으로 적는다.
//   몇 분·쿼터·자책골은 없다. 도움이 기억나지 않으면 0으로 둔다.
//
//   이 날짜의 간단 기록이 있으면 그 날의 득점·도움은 간단 기록으로 센다 (match-rules.playerStats).
//   아직 간단 기록이 없는 날은 자세한 경기 기록(matches)의 골 기록을 쓰고, 화면은 그 값을 미리 채워 준다.
const MAX_PLAYERS = 80;
const MAX_COUNT = 20;

class QuickError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (msg, status) => { throw new QuickError(msg, status); };

const isDate = s => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};
// 한국 시간 기준 오늘 (Render 서버는 UTC로 돈다)
const todayKst = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 10);
const count = v => {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  return Number.isInteger(n) ? n : NaN;
};

// 화면·저장에 쓰는 간단 기록. roster 는 Set 또는 배열 — 명부에 없는 이름은 막는다.
function cleanDoc(b, roster) {
  const date = String((b && b.date) || '').trim();
  if (!isDate(date)) fail('날짜를 YYYY-MM-DD로 입력해 주세요.');
  if (!Array.isArray(b.players)) fail('선수 목록이 맞지 않습니다.');
  if (b.players.length > MAX_PLAYERS) fail('선수 목록이 너무 많습니다.');
  const known = roster instanceof Set ? roster : new Set(roster);
  const seen = new Set(), players = [];
  for (const p of b.players) {
    const member = String((p && p.member) || '').trim();
    if (!known.has(member)) fail(`명부에 없는 이름입니다: ${member || '(빈칸)'}`);
    if (seen.has(member)) fail(`${member}: 같은 선수가 두 번 있습니다.`);
    seen.add(member);
    const goals = count(p.goals), assists = count(p.assists);
    if (!Number.isInteger(goals) || goals < 0 || goals > MAX_COUNT) fail(`${member}: 골은 0~${MAX_COUNT} 사이의 수로 입력해 주세요.`);
    if (!Number.isInteger(assists) || assists < 0 || assists > MAX_COUNT) fail(`${member}: 도움은 0~${MAX_COUNT} 사이의 수로 입력해 주세요.`);
    players.push({ member, goals, assists });
  }
  return { date, players };
}

// 목록 순서: 등번호 오름차순, 번호가 없으면 뒤로, 같으면 이름순.
function byNumber(a, b) {
  const x = a.number == null ? Infinity : a.number, y = b.number == null ? Infinity : b.number;
  return x - y || String(a.label).localeCompare(String(b.label), 'ko');
}

module.exports = { MAX_PLAYERS, MAX_COUNT, QuickError, isDate, todayKst, cleanDoc, byNumber };
