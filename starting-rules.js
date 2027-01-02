// 상대팀 경기 스타팅 라인업 규칙. 입출력 없이 값만 다룬다 (단장 요청 2027-01-02).
//
//   자체전 보드(draft.js)와 따로 둔다. 이쪽은 한 팀, 자리마다 한 명이다.
//   경기 하루 전 0시(한국 시간)부터 선수단(감독 직책)이 작성하고, 게시하면 회원에게 보인다.
//   문서: { form, slots:[이름|null ×11], open, rev, by, at }   slots 순서는 core.js 포메이션의 자리 순서
const C = require('./public/core');
const ER = require('./event-rules');

const KEEP = 12;                                   // 지난 라인업은 이만큼만 남긴다
class StartError extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const fail = (m, s) => { throw new StartError(m, s); };

const openFrom = e => new Date(Date.parse(e.date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
// 가장 가까운 상대팀 경기. 취소된 것과 지난 것은 뺀다.
const nextMatch = (events, now = Date.now()) => events
  .filter(e => e.kind === 'match' && e.status === 'open' && e.date >= ER.todayKst(now))
  .sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)) || a.id - b.id)[0] || null;
// 이번 주(오늘부터 6일 뒤까지) 경기인가. 이때부터 참석을 누른 순서대로 회원 모두에게 보인다 (단장 요청 2027-01-02)
const isSoon = (e, now = Date.now()) => !!e && Date.parse(e.date) - Date.parse(ER.todayKst(now)) <= 6 * 86400000;
const isActive = (e, now = Date.now()) => !!e && ER.todayKst(now) >= openFrom(e);

function clean(b, known) {
  const form = C.FORMATION_BY_ID[String(b.form || '')];
  if (!form) fail('포메이션을 선택해 주세요.');
  if (!Array.isArray(b.slots) || b.slots.length !== form.slots.length) fail('라인업 형식이 올바르지 않습니다.');
  const slots = b.slots.map(v => (v ? String(v) : null)), put = slots.filter(Boolean);
  if (put.some(n => !known.has(n))) fail('명부에 없는 선수가 있습니다.');
  if (new Set(put).size !== put.length) fail('같은 선수를 두 자리에 배치할 수 없습니다.');
  const open = b.open === true;
  if (open && !put.length) fail('선수를 배치한 뒤 게시해 주세요.');
  return { form: form.id, slots, open };
}
const parse = raw => { try { return JSON.parse(raw || '{}') || {}; } catch (e) { return {}; } };
// 최근에 만든 일정 순으로 남긴다
const trim = all => Object.fromEntries(Object.entries(all).sort((a, b) => b[0] - a[0]).slice(0, KEEP));
// 경기 기록의 라인업 줄로 바꾼다
const toRows = (d, known) => d.slots.map((n, i) => ({ member: n, team: 0, pos: C.FORMATION_BY_ID[d.form].slots[i].role, in: 0, out: null }))
  .filter(r => r.member && known.has(r.member));
// 경기 기록이 가져다 쓰는 것은 게시한 라인업뿐이다
async function published(settings, id) {
  const d = parse(await settings.get('starting'))[id];
  return d && d.open ? d : null;
}

module.exports = { StartError, openFrom, nextMatch, isSoon, isActive, clean, parse, trim, toRows, published };
