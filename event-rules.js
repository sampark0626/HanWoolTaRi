// 일정·참석 규칙. 입출력 없이 값만 다룬다.
//
//   일정: { id, date 'YYYY-MM-DD', time 'HH:MM'|'', place, kind, title, note, status }
//   답:   { s: 'yes'|'no', at, codeOk }   — 회원 한 분이 일정 하나에 하나. 다시 누르면 바뀌고, 지울 수도 있다.
//
//   시각은 전부 한국 시간이다. Render 서버는 UTC로 돌아서 오프셋을 붙여 계산한다.
const KINDS = { practice: '자체전', match: '상대팀 경기', event: '행사' };
const PLACE_MAX = 40, TITLE_MAX = 40, NOTE_MAX = 200;
const DAY = 86400000;

class EventError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (m, s) => { throw new EventError(m, s); };

const text = (v, max, what) => {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (s.length > max) fail(`${what}은(는) ${max}자까지 적을 수 있습니다.`);
  return s;
};

function cleanDate(v) {
  const s = String(v || '').trim();
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + 'T00:00:00Z') : NaN;
  // 2월 30일처럼 넘어가는 날짜를 거른다
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s) fail('날짜를 골라주세요.');
  return s;
}
function cleanTime(v) {
  const s = String(v || '').trim();
  if (s && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) fail('시간 형식이 올바르지 않습니다.');
  return s;
}

function cleanEvent(b) {
  const kind = String(b.kind || 'practice');
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) fail('일정 종류를 골라주세요.');
  const title = text(b.title, TITLE_MAX, '제목');
  if (kind === 'event' && !title) fail('행사 이름을 적어주세요.');
  const status = b.status === 'cancelled' ? 'cancelled' : 'open';
  return {
    date: cleanDate(b.date), time: cleanTime(b.time), kind, title,
    place: text(b.place, PLACE_MAX, '장소'), note: text(b.note, NOTE_MAX, '안내'), status,
  };
}

// 화면에 쓸 이름. 상대팀 경기의 title 은 상대 이름이다.
function titleOf(e) {
  if (e.kind === 'match') return e.title ? `${e.title} 경기` : KINDS.match;
  return e.title || KINDS[e.kind];
}

// 시작 시각에 회원 답을 닫는다. 시간을 안 적은 일정은 그날이 끝날 때.
const closesAt = e => (e.time ? Date.parse(`${e.date}T${e.time}:00+09:00`)
  : Date.parse(`${e.date}T00:00:00+09:00`) + DAY);
const isOpen = (e, now = Date.now()) => e.status === 'open' && now < closesAt(e);
const todayKst = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 10);

const cleanReply = v => {
  if (v === null || v === '') return null;             // 답 지우기
  if (v !== 'yes' && v !== 'no') fail('참석이나 불참을 골라주세요.');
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

module.exports = {
  KINDS, PLACE_MAX, TITLE_MAX, NOTE_MAX, EventError,
  cleanEvent, cleanReply, titleOf, closesAt, isOpen, todayKst, split,
};
