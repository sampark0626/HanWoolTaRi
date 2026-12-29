// 하이라이트 처리 상태와 밴드에 붙일 글.  GET·POST /api/matches/flow (match-routes.js)
//
//   보내는 쪽은 둘이다. 둘 다 연동 키(x-hl-key)로 온다.
//     · 자동 시작 스크립트(Apps Script): state = 지금 단계. 단계가 바뀔 때와 한 시간마다
//     · 영상 처리기(HLEditor): notes = 확인할 일. 처리가 끝날 때마다
//   보는 쪽은 **단장 본인 한 분**이다 (환경변수 HL_OWNER 의 이름 + 번호까지 확인된 계정). 직책으로는 열리지 않는다.
//   밴드 글은 따로 받지 않고 경기 기록에서 만든다. 상대 이름을 고치면 글에도 바로 반영된다.
const R = require('./match-rules');
const STAGES = ['idle', 'upload', 'queued', 'working', 'error'];
const time = v => { const t = Date.parse(String(v || '')); return Number.isNaN(t) ? null : new Date(t).toISOString(); };
const count = v => (Number.isInteger(v) && v >= 0 && v <= 999 ? v : 0);

class FlowError extends Error { constructor(m) { super(m); this.status = 400; } }

// 앞에 저장한 것(prev)에 이번에 온 칸만 덮는다. 정해진 칸만 담는다.
function merge(prev, b, now) {
  const out = { ...(prev || {}) };
  if (!b || (b.state === undefined && b.notes === undefined)) throw new FlowError('보낸 내용이 없습니다.');
  if (b.state !== undefined) {
    const s = b.state || {};
    if (!STAGES.includes(s.stage)) throw new FlowError('처리 단계가 맞지 않습니다.');
    out.state = { stage: s.stage, videos: count(s.videos), startAt: time(s.startAt), at: now };
  }
  if (b.notes !== undefined) {
    if (!Array.isArray(b.notes) || b.notes.length > 30) throw new FlowError('확인할 일이 맞지 않습니다.');
    out.notes = { items: b.notes.map(x => String(x).trim().slice(0, 500)).filter(Boolean), at: now };
  }
  return out;
}

// 점수와 득점자. 골로 보이는 장면을 다 고르거나 게시 3일이 지난 뒤에 적는다. 아무도 못 고른 장면은 「확인 중」으로 남긴다.
function resultLines(m, labelOf) {
  const j = R.judgeOf(m);
  if (!j.closed || (!Array.isArray(m.score) && !(m.events || []).length)) return [];
  const s = R.scoreOf(m);
  const out = [`${R.teamName(m, 0)} ${s[0]} : ${s[1]} ${R.teamName(m, 1)}${j.open ? ` (확인 중 ${j.open}장면)` : ''}`];
  const who = (m.events || []).filter(e => e.scorer && !e.og).map(e => labelOf(e.scorer) + (e.assist ? `(도움 ${labelOf(e.assist)})` : ''));
  if (who.length) out.push('득점: ' + who.join(', '));
  return out;
}

// 그날 밴드 글. HLEditor 의 band_text 와 같은 모양에, 판독이 끝난 경기는 점수와 득점자를 더한다.
function bandText(matches, site, labelOf = n => n) {
  const withVideo = matches.filter(m => m.video && m.video.url);
  if (!withVideo.length) return null;
  const date = withVideo.reduce((a, m) => (m.date > a ? m.date : a), '');
  const list = withVideo.filter(m => m.date === date).sort((a, b) => a.label - b.label);
  const [, mo, d] = date.split('-').map(Number);
  const lines = [`${mo}월 ${d}일 경기 하이라이트입니다.`, ''];
  for (const m of list) {
    const side = m.kind === 'opponent' ? m.opponent : '청백전';
    lines.push(`${m.label}경기${side ? ` (${side})` : ''}`, ...resultLines(m, labelOf), m.video.url, '');
  }
  if (list.some(m => m.video.drive)) lines.push('원본 영상은 한울타리 사이트에 로그인하면 볼 수 있습니다.', site + '/#video');
  const left = list.reduce((n, m) => n + R.judgeOf(m).left, 0);
  if (left) lines.push('', '골 장면의 득점자와 도움을 입력해 주세요. 사이트의 하이라이트에서 모든 회원이 입력할 수 있습니다.', ...(list.some(m => m.video.drive) ? [] : [site + '/#video']));
  return { date, count: list.length, left, text: lines.join('\n').trim() };
}
module.exports = { STAGES, FlowError, merge, bandText };
