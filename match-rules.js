// 경기 기록 규칙 — 입출력 없이 값만 다룬다 (draft.js와 같은 방식).
//
//   경기(match) 한 건 = 한 문서:
//     { id, date:'YYYY-MM-DD', label:1, kind:'scrimmage'|'opponent', opponent, names:[A,B],
//       duration:25, lineup:[...], events:[...], video:{url,title,at}|null, note, score:null|[a,b] }
//
//   kind
//     scrimmage  청백전 — 팀 0·1 모두 한울타리 회원. 두 팀 다 라인업·득점자가 있다.
//     opponent   다른 팀과 경기 — 팀 0이 한울타리, 팀 1은 상대. 라인업·득점자는 팀 0만.
//
//   lineup 한 줄 = 한 번 들어가 뛴 구간 (교체로 두 번 들어가면 두 줄)
//     { member, team, pos, in:0, out:null }   in/out은 경기 시작부터의 분. out이 null이면 끝까지.
//
//   events 한 줄 = 골 하나
//     { id, team, scorer|null, assist|null, minute|null, og:false }
//     team은 **점수를 얻은 팀**. og(자책골)이면 scorer는 상대 팀 선수이고 득점 기록에 넣지 않는다.
//
//   점수는 골 기록을 세서 낸다. 골을 다 적지 못한 날을 위해 score를 직접 넣을 수도 있다 — 넣으면 그게 이긴다.
//
//   **출전시간**: 라인업에 있는데 교체 기록이 없으면 경기 시간 전체를 뛴 것으로 친다 (총무 확인 2026-12-19 설계안).

const KINDS = ['scrimmage', 'opponent'];
const KIND_LABEL = { scrimmage: '청백전', opponent: '상대팀 경기' };
const POS_IDS = ['GK', 'LB', 'CB', 'RB', 'DM', 'CM', 'AM', 'LW', 'ST', 'RW', 'SB', 'WG'];   // 끝의 둘은 좌우를 안 나누던 때의 기록
const DURATION_DEFAULT = 25;
const DURATION_MAX = 120;
const LINEUP_MAX = 80;
const EVENTS_MAX = 60;
const OPP_MAX = 30;

class MatchError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (msg, status) => { throw new MatchError(msg, status); };

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);
const intOrNull = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : NaN;
};

// 경기 문서의 기본값.
function blank(meta = {}) {
  return {
    date: meta.date || null,
    label: meta.label || 1,
    kind: meta.kind || 'scrimmage',
    opponent: '',
    names: ['A팀', 'B팀'],
    duration: DURATION_DEFAULT,
    lineup: [],
    events: [],
    video: null,
    note: '',
    score: null,
  };
}

// 경기 정보(날짜·번호·종류·상대·시간·팀 이름·메모·직접 넣은 점수)를 고친다. m을 직접 바꾼다.
function setMeta(m, f) {
  if ('date' in f) { if (!isDate(f.date)) fail('날짜를 YYYY-MM-DD로 입력해 주세요.'); m.date = f.date; }
  if ('label' in f) {
    const n = intOrNull(f.label);
    if (!Number.isInteger(n) || n < 1 || n > 20) fail('경기 번호는 1~20 사이로 입력해 주세요.');
    m.label = n;
  }
  if ('kind' in f) {
    if (!KINDS.includes(f.kind)) fail('경기 종류는 청백전이나 상대팀 경기 중에서 선택해 주세요.');
    m.kind = f.kind;
  }
  if ('opponent' in f) m.opponent = clean(f.opponent, OPP_MAX);
  if ('names' in f) {
    if (!Array.isArray(f.names) || f.names.length !== 2) fail('팀 이름은 두 개입니다.');
    m.names = f.names.map((s, i) => clean(s, 12) || (i ? 'B팀' : 'A팀'));
  }
  if ('duration' in f) {
    const n = intOrNull(f.duration);
    if (!Number.isInteger(n) || n < 1 || n > DURATION_MAX) fail(`경기 시간은 1~${DURATION_MAX}분으로 입력해 주세요.`);
    m.duration = n;
  }
  if ('note' in f) m.note = clean(f.note, 300);
  if ('score' in f) {
    if (f.score === null) m.score = null;
    else {
      if (!Array.isArray(f.score) || f.score.length !== 2) fail('점수는 두 숫자입니다.');
      const s = f.score.map(intOrNull);
      if (s.some(x => !Number.isInteger(x) || x < 0 || x > 50)) fail('점수가 맞지 않습니다.');
      m.score = s;
    }
  }
  if (m.kind === 'opponent' && 'kind' in f) {
    // 상대팀 경기로 바꾸면 팀 1(상대) 라인업은 뜻이 없다.
    m.lineup = m.lineup.filter(r => r.team === 0);
    m.events.forEach(e => { if (e.team === 1 && !e.og) { e.scorer = null; e.assist = null; } });
  }
  return m;
}

// 팀 이름 (상대팀 경기의 팀 1은 상대 이름).
const teamName = (m, t) => (m.kind === 'opponent'
  ? (t ? (m.opponent || '상대팀') : '한울타리')
  : (m.names && m.names[t]) || (t ? 'B팀' : 'A팀'));

// 회원 이름이 들어갈 수 있는 팀인가 (상대팀 경기의 팀 1에는 회원이 없다).
const memberTeam = (m, t) => t === 0 || (t === 1 && m.kind === 'scrimmage');

// 라인업 통째로 바꾸기. roster는 Set 또는 배열.
function setLineup(m, rows, roster) {
  if (!Array.isArray(rows)) fail('라인업 형식이 맞지 않습니다.');
  if (rows.length > LINEUP_MAX) fail('라인업 줄이 너무 많습니다.');
  const known = roster instanceof Set ? roster : new Set(roster);
  const out = [];
  for (const r of rows) {
    const member = String((r && r.member) || '');
    if (!known.has(member)) fail(`명부에 없는 이름입니다: ${member || '(빈칸)'}`);
    const team = r.team === 1 ? 1 : 0;
    if (!memberTeam(m, team)) fail('상대팀 경기에는 한울타리 선수만 라인업에 추가합니다.');
    const pos = r.pos ? String(r.pos) : null;
    if (pos && !POS_IDS.includes(pos)) fail(`포지션이 맞지 않습니다: ${pos}`);
    const tin = intOrNull(r.in), tout = intOrNull(r.out);
    const a = tin === null ? 0 : tin;
    if (!Number.isInteger(a) || a < 0 || a > DURATION_MAX) fail(`${member}: 들어간 시간이 맞지 않습니다.`);
    if (tout !== null && (!Number.isInteger(tout) || tout < 0 || tout > DURATION_MAX)) fail(`${member}: 나온 시간이 맞지 않습니다.`);
    if (tout !== null && tout <= a) fail(`${member}: 나온 시간이 들어간 시간보다 뒤여야 합니다.`);
    out.push({ member, team, pos, in: a, out: tout });
  }
  // 한 사람이 같은 시간에 두 번 뛸 수는 없다 (두 팀에 동시에 있는 것도 막는다).
  const by = new Map();
  for (const r of out) {
    const list = by.get(r.member) || [];
    for (const o of list) {
      const e1 = r.out === null ? Infinity : r.out, e2 = o.out === null ? Infinity : o.out;
      if (r.in < e2 && o.in < e1) fail(`${r.member}: 출전 시간이 겹칩니다. 교체로 다시 들어갔다면 나온 시간을 입력해 주세요.`);
    }
    list.push(r); by.set(r.member, list);
  }
  m.lineup = out;
  return m;
}

// 같은 날 다음 경기: 앞 경기의 종류·상대·팀 이름·시간과 선발 명단만 물려받는다. 골·점수·영상은 비운다.
function follow(m, prev) {
  m.kind = prev.kind; m.opponent = prev.opponent; m.names = [...prev.names]; m.duration = prev.duration;
  m.lineup = prev.lineup.filter(r => r.in === 0).map(r => ({ member: r.member, team: r.team, pos: r.pos, in: 0, out: null }));
  return m;
}

// 골 하나를 검사해 정리한다. 새 골이면 id를 붙인다.
function cleanEvent(m, e, roster, id) {
  const known = roster instanceof Set ? roster : new Set(roster);
  const team = e.team === 1 ? 1 : 0;
  const og = !!e.og;
  const minute = intOrNull(e.minute);
  if (minute !== null && (!Number.isInteger(minute) || minute < 0 || minute > DURATION_MAX)) fail('득점 시간(분)이 맞지 않습니다.');
  // 득점자가 속한 팀: 보통은 점수를 얻은 팀, 자책골이면 반대 팀.
  const scorerTeam = og ? 1 - team : team;
  let scorer = e.scorer ? String(e.scorer) : null;
  let assist = e.assist ? String(e.assist) : null;
  if (!memberTeam(m, scorerTeam)) scorer = null;          // 상대팀 선수 이름은 적지 않는다
  if (!memberTeam(m, team) || og) assist = null;          // 자책골·상대 골에는 도움이 없다
  if (scorer && !known.has(scorer)) fail(`명부에 없는 이름입니다: ${scorer}`);
  if (assist && !known.has(assist)) fail(`명부에 없는 이름입니다: ${assist}`);
  if (scorer && assist && scorer === assist) fail('득점자와 도움이 같은 사람입니다.');
  return { id, team, scorer, assist, minute, og };
}

function addEvent(m, e, roster) {
  if (m.events.length >= EVENTS_MAX) fail('골 기록이 너무 많습니다.');
  const id = (m.events.reduce((a, x) => Math.max(a, x.id || 0), 0)) + 1;
  // 적은 시각(서버 시계)을 남긴다
  m.events.push({ ...cleanEvent(m, e, roster, id), at: new Date().toISOString() });
  sortEvents(m);
  return m;
}
function editEvent(m, id, e, roster) {
  const i = m.events.findIndex(x => x.id === id);
  if (i < 0) fail('해당 골 기록이 없습니다.', 404);
  // 고쳐도 처음 적은 시각과, 영상의 어느 장면인지·누가 적었는지는 그대로 둔다
  const old = m.events[i], next = cleanEvent(m, e, roster, id);
  for (const k of ['at', 'scene', 'by', 'linked']) if (old[k] !== undefined) next[k] = old[k];
  if (old.noAssist && next.scorer === old.scorer && !next.assist) next.noAssist = true;
  m.events[i] = next;
  sortEvents(m);
  return m;
}
function delEvent(m, id) {
  const n = m.events.length;
  m.events = m.events.filter(x => x.id !== id);
  if (m.events.length === n) fail('해당 골 기록이 없습니다.', 404);
  return m;
}
// 분이 있는 골은 분 순서, 없는 골은 적은 순서대로 뒤에.
function sortEvents(m) {
  m.events.sort((a, b) => (a.minute ?? Infinity) - (b.minute ?? Infinity) || a.id - b.id);
}

// HLEditor가 보낸 영상 링크. YouTube 주소만 받는다.
function cleanVideo(v) {
  const url = String((v && v.url) || '').trim();
  if (!/^https:\/\/(youtu\.be\/|(www\.|m\.)?youtube\.com\/)[\w\-?=&/.%]+$/.test(url)) fail('YouTube 주소가 아닙니다.');
  // 원본 영상(구글 드라이브). 없어도 된다.
  // 30분을 넘긴 경기는 원본이 두세 개로 나뉜다. drives 에 전부, drive 에는 첫 파일을 둔다.
  const given = Array.isArray(v && v.drives) && v.drives.length ? v.drives : [v && v.drive];
  const drives = [...new Set(given.map(x => String(x || '').trim()).filter(Boolean))];
  if (drives.length > 6) fail('원본 영상은 6개까지 첨부할 수 있습니다.');
  if (drives.some(x => !/^https:\/\/(drive|docs)\.google\.com\/[\w\-?=&/.%]+$/.test(x))) fail('구글 드라이브 주소가 아닙니다.');
  return { url, title: clean(v.title, 80) || null, drive: drives[0] || null, ...(drives.length > 1 ? { drives } : {}), at: new Date().toISOString() };
}

// ---------- 골 장면 ----------
// 영상 처리기가 하이라이트 속 슈팅 장면을 보내면(video.scenes) 회원들이 함께 채운다. 회원이면 누구나 적고 고친다.
//   장면   { id, t, ai }   id = 원본 영상에서의 초(다시 올려도 같다), t = 하이라이트에서 틀기 시작할 초, ai = 처리기의 판정
//   골     events 한 줄에 scene(장면 id)·by(적은 사람)를 붙인다. 점수와 개인 기록은 events 만 본다
//   골 아님 m.notGoal[장면 id] = { by, at }
const SCENE_AI = ['goal', 'shot', 'save'];
const SCENES_MAX = 120;
function cleanScenes(list) {
  if (!Array.isArray(list) || list.length > SCENES_MAX) fail('장면 목록이 맞지 않습니다.');
  const by = new Map();
  for (const s of list) {
    const id = intOrNull(s && s.id), t = intOrNull(s && s.t);
    if (!Number.isInteger(id) || !Number.isInteger(t) || id < 0 || t < 0 || id > 36000 || t > 36000 || !SCENE_AI.includes(s.ai)) fail('장면 목록이 맞지 않습니다.');
    if (!by.has(id)) by.set(id, { id, t, ai: s.ai });
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}
// 장면마다 지금 상태. done = 더 채울 것이 없다. rev 는 그 사이에 다른 분이 고쳤는지 알아보는 표시다.
//   dunno = 지금 묻는 것(골 여부·득점자·도움)에 「모르겠음」이라고 한 사람 수. 답이 바뀌면 묻는 것도 바뀌므로 rev 마다 따로 센다
function scenesOf(m) {
  return sceneStates(m).map(s => { const n = (((m.dunno || {})[s.id] || {})[s.rev] || []).length; return n && !s.done ? { ...s, dunno: n } : s; });
}
function sceneStates(m) {
  return ((m.video && m.video.scenes) || []).map(s0 => {
    const s = (m.clipIds || []).includes(s0.id) ? { ...s0, clip: true } : s0;      // 판독용 짧은 영상이 있는 장면
    const e = m.events.find(x => x.scene === s.id), no = (m.notGoal || {})[s.id];
    if (e) {
      const names = memberTeam(m, e.og ? 1 - e.team : e.team);
      return { ...s, state: 'goal', team: e.team, og: e.og, scorer: e.scorer, assist: e.assist, noAssist: !!e.noAssist, by: e.by || null,
        done: !names || (!!e.scorer && (e.og || !!e.assist || !!e.noAssist)), rev: ['g', e.team, e.og ? 1 : 0, e.scorer || '', e.assist || '', e.noAssist ? 1 : 0].join('|') };
    }
    if (no) return { ...s, state: 'no', by: no.by, done: true, rev: 'n' };
    return { ...s, state: 'open', by: null, done: false, rev: '' };
  });
}
// 장면 하나를 채운다. b = { result:'goal'|'no'|'open'|'dunno', rev, team, scorer, assist, noAssist, og, dunno }
//   result:'dunno' 는 기록을 그대로 두고 「모르겠음」만 센다(off 면 뺀다). dunno:true 는 골이라고 적으면서 그다음 칸은 모른다는 뜻
function markScene(m, id, b, by, roster) {
  if (b.result !== 'dunno') setScene(m, id, b, by, roster);
  const cur = scenesOf(m).find(s => s.id === id);
  if (!cur) fail('해당 장면이 없습니다. 화면을 새로 열어 주세요.', 404);
  if (b.result === 'dunno' ? String(b.rev || '') !== cur.rev : !b.dunno) {
    if (b.result === 'dunno') fail('다른 회원이 먼저 입력했습니다. 바뀐 내용을 확인해 주세요.', 409);
    return m;
  }
  const box = ((m.dunno = m.dunno || {})[id] = m.dunno[id] || {}), rest = (box[cur.rev] || []).filter(n => n !== by);
  box[cur.rev] = b.off ? rest : [...rest, by];
  return m;
}
function setScene(m, id, b, by, roster) {
  const cur = scenesOf(m).find(s => s.id === id);
  if (!cur) fail('해당 장면이 없습니다. 화면을 새로 열어 주세요.', 404);
  if (!['goal', 'no', 'open'].includes(b.result)) fail('골 여부를 선택해 주세요.');
  if (String(b.rev || '') !== cur.rev) fail('다른 회원이 먼저 입력했습니다. 바뀐 내용을 확인해 주세요.', 409);
  const i = m.events.findIndex(e => e.scene === id), at = new Date().toISOString();
  if (b.result === 'goal') {
    const id0 = i >= 0 ? m.events[i].id : m.events.reduce((a, x) => Math.max(a, x.id || 0), 0) + 1;
    const e = cleanEvent(m, { ...b, minute: i >= 0 ? m.events[i].minute : null }, roster, id0);
    const extra = { scene: id, by, at, ...(b.noAssist && e.scorer && !e.assist && !e.og ? { noAssist: true } : {}) };
    if (i >= 0) m.events[i] = { ...e, ...extra, ...(m.events[i].linked ? { linked: true } : {}) };
    else {
      // 기록원이 이미 적어 둔 같은 골이면 새로 더하지 않고 그 줄에 장면을 잇는다 (점수가 두 번 올라가지 않게)
      const same = m.events.find(x => x.scene === undefined && x.team === e.team && x.og === e.og && x.scorer === e.scorer
        && (!x.assist || !e.assist || x.assist === e.assist));
      if (same) {
        Object.assign(same, extra, { at: same.at || at, linked: true });
        if (e.assist) same.assist = e.assist;
        if (same.assist) delete same.noAssist;
      } else {
        if (m.events.length >= EVENTS_MAX) fail('골 기록이 너무 많습니다.');
        m.events.push({ ...e, ...extra });
      }
    }
    if (m.notGoal) delete m.notGoal[id];
    sortEvents(m);
    return m;
  }
  if (i >= 0) {
    // 기록원이 적은 골은 지우지 않고 장면만 뗀다
    if (m.events[i].linked) { delete m.events[i].scene; delete m.events[i].linked; } else m.events.splice(i, 1);
  }
  m.notGoal = m.notGoal || {};
  if (b.result === 'no') m.notGoal[id] = { by, at }; else delete m.notGoal[id];
  return m;
}

// ---------- 판독 결과 쓰기 ----------
// 골로 보이는 장면을 모두 「골이다·아니다」 골랐는지, 그 결과가 무엇인지. 이름은 비어 있어도 된다.
//   closed  결과를 내보내도 되나. 모두 골랐거나 게시하고 3일이 지났다 — 아무도 모르는 장면 하나가 경기 전체를 막지 않게.
//           마감 뒤에도 답은 계속 받고, 바뀌면 다시 내보낸다
//   sig  유튜브 구간 정보에 적을 내용(골 장면과 넣은 팀). 전에 적은 것(m.ytSig)과 다르면 다시 적는다
const CLOSE_MS = 3 * 86400000;
const closeAt = m => (m.video && m.video.at ? Date.parse(m.video.at) + CLOSE_MS : 0);
const JUDGE_DAYS = 28;                       // 판독은 최근 4주 경기만 묻는다. 짧은 영상도 그때까지만 둔다
const dayAgo = (now, n) => new Date(now - n * 86400000).toISOString().slice(0, 10);
function judgeOf(m, now = Date.now()) {
  const all = scenesOf(m), ask = all.filter(s => s.ai === 'goal' || s.state === 'goal'), goals = all.filter(s => s.state === 'goal');
  const at = [...(m.events || []).filter(e => e.scene !== undefined).map(e => e.at), ...Object.values(m.notGoal || {}).map(x => x.at)].filter(Boolean).sort().pop() || null;
  const open = ask.filter(s => s.state === 'open').length;
  return { ask: ask.length, open, closed: !open || now >= closeAt(m), left: ask.filter(s => !s.done).length, goals, at, sig: goals.map(s => s.id + ':' + s.team).join('|') };
}
// 유튜브 구간 정보를 새로 적어야 하나
const youtubeDue = (m, now) => { const j = judgeOf(m, now); return !!m.video && j.ask > 0 && j.closed && j.sig !== (m.ytSig || ''); };
// 짧은 영상을 지워도 되나: 판독이 다 끝났고 마감(게시 3일)과 마지막 판독 하루가 지났거나, 4주가 지났다
function clipsOver(m, now) {
  if (!(m.clipIds || []).length) return false;
  const j = judgeOf(m);
  return m.date < dayAgo(now, JUDGE_DAYS) || (!j.left && now >= closeAt(m) && (!j.at || now - Date.parse(j.at) > 86400000));
}
// 짧은 영상이 필요한 장면
const clipsWanted = (m, now) => (m.date < dayAgo(now, JUDGE_DAYS) ? [] : scenesOf(m).filter(s => s.ai === 'goal' && !s.done && !s.clip).map(s => s.id));

// ---------- 계산 ----------

const scoreFromEvents = m => {
  const s = [0, 0];
  for (const e of m.events) s[e.team] += 1;
  return s;
};
const scoreOf = m => (Array.isArray(m.score) ? m.score.slice() : scoreFromEvents(m));

// 라인업 한 줄의 출전시간(분).
function stintMinutes(m, r) {
  const end = r.out === null || r.out === undefined ? m.duration : Math.min(r.out, m.duration);
  return Math.max(0, end - Math.min(r.in || 0, m.duration));
}

// 경기 결과(회원 쪽에서 본): 'W'|'D'|'L'. 상대팀 경기는 팀 0 기준, 청백전은 그 회원 팀 기준.
function resultFor(m, team) {
  const s = scoreOf(m);
  if (s[team] > s[1 - team]) return 'W';
  if (s[team] < s[1 - team]) return 'L';
  return 'D';
}

// 경기 목록을 걸러 낸다. f: {year, month:'YYYY-MM', kind}
function filterMatches(matches, f = {}) {
  return matches.filter(m => {
    if (!m.date) return false;
    if (f.year && m.date.slice(0, 4) !== String(f.year)) return false;
    if (f.month && m.date.slice(0, 7) !== f.month) return false;
    if (f.kind && m.kind !== f.kind) return false;
    return true;
  });
}

// 간단 골·도움 기록(quick-rules 의 doc)을 f: {year, month, kind} 로 거른다.
function filterQuick(quick, f = {}) {
  return (quick || []).filter(q => {
    if (!q || !q.date) return false;
    if (f.year && q.date.slice(0, 4) !== String(f.year)) return false;
    if (f.month && q.date.slice(0, 7) !== f.month) return false;
    if (f.kind && (q.kind || 'scrimmage') !== f.kind) return false;
    return true;
  });
}
const quickTitle = date => {
  const d = date ? `${+date.slice(5, 7)}/${+date.slice(8, 10)}` : '날짜 미정';
  return `${d} · 간단 기록`;
};

// 회원별 기록. 출전(경기 수)·출전시간·골·도움·자책골·승무패.
// quick 을 주면: 간단 기록이 있는 날은 그 날의 득점·도움을 간단 기록으로 센다 (자세한 경기 기록의 그 날 골·도움은 세지 않는다).
// 간단 기록에 오른 선수는 그날 출전 1경기. 출전시간·승무패는 라인업이 있는 자세한 경기 기록에서만 안다.
function playerStats(matches, f = {}, quick = []) {
  const rows = new Map();
  const row = n => {
    if (!rows.has(n)) rows.set(n, { member: n, apps: 0, minutes: 0, goals: 0, assists: 0, og: 0, w: 0, d: 0, l: 0, pos: {} });
    return rows.get(n);
  };
  const qs = filterQuick(quick, f);
  const qDates = new Set(qs.map(q => q.date));
  for (const m of filterMatches(matches, f)) {
    if (qDates.has(m.date)) continue;            // 간단 기록이 있는 날은 간단 기록이 그 날의 기록이다
    const seen = new Map();                      // 이 경기에서 회원 → 팀
    for (const r of m.lineup) {
      const x = row(r.member);
      x.minutes += stintMinutes(m, r);
      if (r.pos) x.pos[r.pos] = (x.pos[r.pos] || 0) + 1;
      if (!seen.has(r.member)) seen.set(r.member, r.team);
    }
    for (const [n, team] of seen) {
      const x = row(n);
      x.apps += 1;
      x[resultFor(m, team).toLowerCase()] += 1;
    }
    for (const e of m.events) {
      if (e.scorer) { if (e.og) row(e.scorer).og += 1; else row(e.scorer).goals += 1; }
      if (e.assist) row(e.assist).assists += 1;
    }
  }
  for (const q of qs) {
    for (const p of q.players || []) {
      if (!p || !p.member) continue;
      const x = row(p.member);
      x.apps += 1;
      x.goals += p.goals || 0;
      x.assists += p.assists || 0;
    }
  }
  return [...rows.values()].map(x => ({
    ...x,
    points: x.goals + x.assists,
    mainPos: Object.entries(x.pos).sort((a, b) => b[1] - a[1])[0]?.[0] || null,
  })).sort((a, b) => b.points - a.points || b.goals - a.goals || b.minutes - a.minutes
    || a.member.localeCompare(b.member, 'ko'));
}

// 한 회원이 뛴 경기 목록 (개인 기록 화면).
// quick 을 주면 간단 기록에 오른 날도 한 줄로 넣고, 그 날과 같은 날 자세한 경기 기록은 건너뛴다.
function playerGames(matches, member, quick = []) {
  const out = [];
  const qDates = new Set((quick || []).map(q => q && q.date).filter(Boolean));
  for (const m of matches) {
    if (qDates.has(m.date)) continue;
    const stints = m.lineup.filter(r => r.member === member);
    const goals = m.events.filter(e => e.scorer === member && !e.og).length;
    const assists = m.events.filter(e => e.assist === member).length;
    if (!stints.length && !goals && !assists) continue;
    const team = stints.length ? stints[0].team : 0;
    out.push({
      id: m.id, date: m.date, label: m.label, kind: m.kind,
      title: matchTitle(m), score: scoreOf(m), team,
      result: stints.length ? resultFor(m, team) : null,
      minutes: stints.reduce((a, r) => a + stintMinutes(m, r), 0),
      pos: stints.map(r => r.pos).filter(Boolean),
      goals, assists, video: m.video ? m.video.url : null,
    });
  }
  for (const q of quick || []) {
    const p = (q.players || []).find(x => x && x.member === member);
    if (!p) continue;
    out.push({
      id: null, quick: true, date: q.date, label: null, kind: q.kind || null,
      title: quickTitle(q.date), score: null, team: null, result: null,
      minutes: 0, pos: [], goals: p.goals || 0, assists: p.assists || 0, video: null,
    });
  }
  return out.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.label || 0) - (a.label || 0));
}

// 한 회원의 골·도움 장면. 골 판독에서 장면에 이어 둔 것만 있다. 유튜브 하이라이트의 t 초부터 튼다 (단장 요청 2027-01-02)
// 짧은 판독 영상은 지워지므로 쓰지 않는다. 자책골은 넣지 않는다.
function playsOf(matches, member) {
  return matches.filter(m => m.video).flatMap(m => scenesOf(m)
    .filter(s => s.state === 'goal' && !s.og && (s.scorer === member || s.assist === member))
    .map(s => ({ date: m.date, label: m.label, title: matchTitle(m), url: m.video.url, t: s.t,
      what: s.scorer === member ? 'goal' : 'assist', mate: (s.scorer === member ? s.assist : s.scorer) || null })))
    .sort((a, b) => b.date.localeCompare(a.date) || b.label - a.label || a.t - b.t);
}

// 화면 제목: "12/14 1경기 · 청백전" / "12/14 2경기 · vs 성수FC"
function matchTitle(m) {
  const d = m.date ? `${+m.date.slice(5, 7)}/${+m.date.slice(8, 10)}` : '날짜 미정';
  const what = m.kind === 'opponent' ? `vs ${m.opponent || '상대팀'}` : '청백전';
  return `${d} ${m.label}경기 · ${what}`;
}

// 포메이션 보드의 팀·자리를 청백전 라인업으로 옮긴다.
//   board: draft.js 상태, core: public/core.js (FORMATION_BY_ID)
//   필드에 놓인 말은 가장 가까운 슬롯(0.1 안)의 포지션으로 선발, 벤치 선수는 bench로 따로 돌려준다
//   (뛰었는지 모르니 라인업에 바로 넣지 않는다). 감독이 말을 하나도 안 놓았으면 팀원 전부를 선발로 본다.
const NEAR = 0.1;
function lineupFromBoard(board, roster, core) {
  const known = roster instanceof Set ? roster : new Set(roster);
  const rows = [], bench = [];
  [0, 1].forEach(t => {
    const fm = (board.formation || [])[t] || {};
    const pieces = fm.pieces || {};
    const slots = ((core.FORMATION_BY_ID || {})[fm.id] || { slots: [] }).slots;
    const anyPlaced = Object.keys(pieces).length > 0;
    for (const n of (board.teams || [])[t] || []) {
      if (!known.has(n)) continue;
      const pc = pieces[n];
      if (!pc) {
        if (anyPlaced) bench.push({ member: n, team: t });
        else rows.push({ member: n, team: t, pos: null, in: 0, out: null });
        continue;
      }
      let best = null, bd = NEAR;
      for (const s of slots) {
        const d = Math.hypot(s.x - pc.x, s.y - pc.y);
        if (d < bd) { bd = d; best = s; }
      }
      const pos = best ? best.role : null;
      rows.push({ member: n, team: t, pos, in: 0, out: null });
    }
  });
  return { rows, bench, names: (board.names || ['A팀', 'B팀']).slice(0, 2) };
}

module.exports = {
  KINDS, KIND_LABEL, POS_IDS, DURATION_DEFAULT, MatchError,
  isDate, blank, setMeta, setLineup, follow, addEvent, cleanScenes, scenesOf, markScene, judgeOf, playsOf, closeAt, youtubeDue, clipsOver, clipsWanted, editEvent, delEvent, cleanVideo,
  teamName, memberTeam, scoreOf, scoreFromEvents, stintMinutes, resultFor,
  filterMatches, filterQuick, quickTitle, playerStats, playerGames, matchTitle, lineupFromBoard,
};
