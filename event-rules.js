// 일정·참석 규칙. 입출력 없이 값만 다룬다.
//
//   일정: { id, date 'YYYY-MM-DD', time 'HH:MM'|'', place, kind, title, note, status }
//   답:   { s: 'yes'|'no', at, codeOk }   — 회원 한 분이 일정 하나에 하나. 다시 누르면 바뀌고, 지울 수도 있다.
//
//   시각은 전부 한국 시간이다. Render 서버는 UTC로 돌아서 오프셋을 붙여 계산한다.
const KINDS = { practice: '자체전', match: '상대팀 경기', event: '행사' };
// 고르는 칸에 보이는 이름. 훈련만 하는 날도 이 종류로 적고 투표명을 따로 쓴다.
const KIND_LABELS = { practice: '훈련·자체전', match: '상대팀 경기', event: '행사' };
const PLACE_MAX = 40, TITLE_MAX = 40, NOTE_MAX = 200;
const DAY = 86400000;

class EventError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (m, s) => { throw new EventError(m, s); };

const text = (v, max, what) => {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (s.length > max) fail(`${what}은(는) ${max}자까지 입력할 수 있습니다.`);
  return s;
};

function cleanDate(v) {
  const s = String(v || '').trim();
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + 'T00:00:00Z') : NaN;
  // 2월 30일처럼 넘어가는 날짜를 거른다
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s) fail('날짜를 선택해 주세요.');
  return s;
}
function cleanTime(v) {
  const s = String(v || '').trim();
  if (s && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) fail('시간 형식이 올바르지 않습니다.');
  return s;
}

function cleanEvent(b) {
  const kind = String(b.kind || 'practice');
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) fail('일정 종류를 선택해 주세요.');
  const title = text(b.title, TITLE_MAX, '제목');
  if (kind === 'event' && !title) fail('행사 이름을 입력해 주세요.');
  const status = b.status === 'cancelled' ? 'cancelled' : 'open';
  return {
    date: cleanDate(b.date), time: cleanTime(b.time), kind, title,
    place: text(b.place, PLACE_MAX, '장소'), note: text(b.note, NOTE_MAX, '안내'), status,
  };
}

// 화면에 쓸 이름(투표명). 상대팀 경기의 title 은 상대 이름이다. 이미 경기 이름처럼 끝나면 「경기」를 덧붙이지 않는다.
const GAME_NAME = /(경기|매치|리그|친선전|평가전|교류전|연습전)$/;
function titleOf(e) {
  if (e.kind === 'match') return !e.title ? KINDS.match : GAME_NAME.test(e.title) ? e.title : `${e.title} 경기`;
  return e.title || KINDS[e.kind];
}

// 경기 기록에 적을 상대 이름: 「○○FC 경기」 → 「○○FC」
const opponentOf = e => String(e.title || '').replace(GAME_NAME, '').trim();

// 시작 시각에 회원 답을 닫는다. 시간을 안 적은 일정은 그날이 끝날 때.
const closesAt = e => (e.time ? Date.parse(`${e.date}T${e.time}:00+09:00`)
  : Date.parse(`${e.date}T00:00:00+09:00`) + DAY);
const isOpen = (e, now = Date.now()) => e.status === 'open' && now < closesAt(e);
const todayKst = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 10);

const cleanReply = v => {
  if (v === null || v === '') return null;             // 답 지우기
  if (v !== 'yes' && v !== 'no') fail('참석이나 불참을 선택해 주세요.');
  return v;
};

const byDate = (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id - b.id;

// 다가오는 것은 가까운 순, 지난 것은 최근 순으로 몇 개만.
function split(events, now = Date.now(), pastMax = 5) {
  const today = todayKst(now), all = events.slice().sort(byDate);
  return {
    upcoming: all.filter(e => e.date >= today),
    past: all.filter(e => e.date < today).reverse().slice(0, pastMax),
  };
}

// ---------- 매주 일요일 자동 ----------
// 총무가 매주 올리지 않아도 앞으로 4주치 일요일 일정이 올라가 있게 한다 (총무 요청 2026-12-24).
// 무엇을 올릴지는 아래 「연간 계획」이 정한다.
//   설정: { on, time, place, until }   until = 여기까지는 이미 만들었다. 총무가 지운 일요일이 되살아나지 않는다.
const WEEKLY_DAYS = 27;
const WEEKLY_DEFAULT = { on: true, time: '', place: '', until: '' };
function cleanWeekly(b) {
  return { on: b.on === true || b.on === 'on', time: cleanTime(b.time), place: text(b.place, PLACE_MAX, '장소') };
}
function sundaysToMake(w, events, now = Date.now()) {
  if (!w.on) return [];
  const today = todayKst(now), t0 = Date.parse(today + 'T00:00:00Z'), out = [];
  for (let i = 0; i <= WEEKLY_DAYS; i++) {
    const d = new Date(t0 + i * DAY);
    const s = d.toISOString().slice(0, 10);
    if (d.getUTCDay() === 0 && s > (w.until || '')) out.push(s);
  }
  // 그날 자체전이나 경기를 이미 올려 두었으면 하나 더 만들지 않는다
  const have = new Set(events.filter(e => e.kind !== 'event').map(e => e.date));
  return out.map(date => ({ date, make: !have.has(date) }));
}

// ---------- 연간 계획 ----------
// 일요일마다 무엇을 할지 미리 정한다 (단장 요청 2027-01-02). 참석 투표는 4주 앞에 열리고, 그 전에는 달력에 「예정」으로만 보인다.
//   계획: { rule: [1주차 … 5주차], days: { 'YYYY-MM-DD': 그날만 다르게 } }
//   한 칸: { kind, title }   kind 가 'off' 면 쉬는 주
//   주차는 그 달의 몇 번째 일요일인지다.
const PLAN_AHEAD = 365;
const PLAN_BLANK = { kind: 'practice', title: '' };
const sameSlot = (a, b) => a.kind === b.kind && a.title === b.title;
const weekOf = date => Math.ceil(Number(date.slice(8)) / 7);
const ruleAt = (plan, date) => plan.rule[weekOf(date) - 1] || PLAN_BLANK;
const planAt = (plan, date) => plan.days[date] || ruleAt(plan, date);

function cleanSlot(b, where) {
  const kind = String((b || {}).kind || '');
  if (kind === 'off') return { kind, title: '' };
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) fail(`${where}: 일정 종류를 선택해 주세요.`);
  const title = text(b.title, TITLE_MAX, `${where} 이름`);
  if (kind === 'event' && !title) fail(`${where}: 행사 이름을 입력해 주세요.`);
  return { kind, title };
}
function cleanRule(list) {
  if (!Array.isArray(list) || list.length !== 5) fail('1주차부터 5주차까지 모두 보내 주세요.');
  return list.map((x, i) => cleanSlot(x, `${i + 1}주차`));
}
function cleanDays(days, now = Date.now()) {
  const today = todayKst(now), out = {};
  for (const [k, v] of Object.entries(days || {})) {
    const date = cleanDate(k);
    if (new Date(date + 'T00:00:00Z').getUTCDay() !== 0) fail('연간 계획은 일요일만 정할 수 있습니다.');
    if (date < today) fail('지난 날짜의 계획은 바꿀 수 없습니다.');
    if (Number(date.slice(0, 4)) > Number(today.slice(0, 4)) + 1) fail('계획은 내년까지 세울 수 있습니다.');
    out[date] = cleanSlot(v, `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`);
  }
  return out;
}
// from 부터 to 까지의 일요일
function sundays(from, to) {
  const out = [];
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += DAY) {
    const d = new Date(t);
    if (d.getUTCDay() === 0) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
// 그 일요일의 일정. 자동으로 만든 것을 먼저 보고, 없으면 사람이 올린 경기를 본다.
const eventAt = (events, date) => events.find(e => e.date === date && e.auto === date)
  || events.find(e => e.date === date && e.kind !== 'event') || null;
// 올라간 일정이 있으면 그것이 답이다. 이미 만들 차례가 지났는데 없으면 사람이 지운 주다.
function slotAt(plan, events, date, until) {
  const e = eventAt(events, date);
  if (e) return e.status === 'cancelled' ? { kind: 'off', title: '' } : { kind: e.kind, title: e.title };
  return date <= (until || '') ? { kind: 'off', title: '' } : planAt(plan, date);
}
// 총무 화면의 표: 오늘부터 내년 말까지
function planRows(plan, events, until, now = Date.now()) {
  const today = todayKst(now);
  return sundays(today, `${Number(today.slice(0, 4)) + 1}-12-31`)
    .map(date => ({ date, week: weekOf(date), made: !!eventAt(events, date), ...slotAt(plan, events, date, until) }));
}
// 회원 달력의 「예정」: 아직 투표가 열리지 않은 일요일
function planned(plan, events, w, now = Date.now()) {
  if (!w.on) return [];
  const today = todayKst(now), end = new Date(Date.parse(today + 'T00:00:00Z') + PLAN_AHEAD * DAY).toISOString().slice(0, 10);
  return sundays(today, end).filter(d => d > (w.until || '') && !eventAt(events, d))
    .map(date => ({ date, ...planAt(plan, date) })).filter(x => x.kind !== 'off')
    .map(x => ({ date: x.date, kind: x.kind, title: titleOf(x) }));
}

// ---------- 출석 현황 ----------
// 시작한 자체전·경기 가운데 「참석」으로 남은 횟수. 행사와 취소된 일정은 세지 않는다.
function attendance(events, replies, member, now = Date.now()) {
  const today = todayKst(now), yes = new Set(replies.filter(r => r.member === member && r.s === 'yes').map(r => r.id));
  const held = events.filter(e => e.kind !== 'event' && e.status === 'open' && now >= closesAt(e));
  const cnt = pre => { const l = held.filter(e => e.date.startsWith(pre)); return { yes: l.filter(e => yes.has(e.id)).length, held: l.length }; };
  return { month: cnt(today.slice(0, 7)), year: cnt(today.slice(0, 4)) };
}

module.exports = {
  cleanRule, cleanDays, ruleAt, planAt, sameSlot, eventAt, planRows, planned, PLAN_BLANK, KIND_LABELS,
  cleanWeekly, sundaysToMake, WEEKLY_DEFAULT, attendance,
  KINDS, PLACE_MAX, TITLE_MAX, NOTE_MAX, EventError,
  cleanEvent, cleanReply, titleOf, opponentOf, closesAt, isOpen, todayKst, split,
};
