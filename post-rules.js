// 게시판 규칙. 입출력 없이 값만 다룬다.
//   글: { id, kind: 'notice'|'event', title, body, pin, author, at, edited }
//   회비 규칙은 글이 아니라 따로 둔 한 장이다 — 메인에 늘 보이고, 고칠 수는 있어도 지워지지 않는다.
const KINDS = { notice: '공지', event: '행사' };
const TITLE_MAX = 60, BODY_MAX = 3000, RULES_MAX = 1200;

class PostError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (m, s) => { throw new PostError(m, s); };

// 줄바꿈은 살리고, 줄 끝 공백과 셋 넘게 이어진 빈 줄만 정리한다.
const lines = v => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '')
  .replace(/\n{3,}/g, '\n\n').trim();

function cleanPost(b) {
  const kind = String(b.kind || 'notice');
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) fail('글 종류를 골라주세요.');
  const title = String(b.title == null ? '' : b.title).replace(/\s+/g, ' ').trim();
  if (!title) fail('제목을 적어주세요.');
  if (title.length > TITLE_MAX) fail(`제목은 ${TITLE_MAX}자까지 적을 수 있습니다.`);
  const body = lines(b.body);
  if (body.length > BODY_MAX) fail(`내용은 ${BODY_MAX}자까지 적을 수 있습니다.`);
  return { kind, title, body, pin: b.pin === true || b.pin === 'on' };
}

// 사진 한 장(JPEG). 화면이 올리기 전에 줄여 보낸다. undefined = 그대로 둔다, '' = 뗀다, 그 밖에는 base64만 돌려준다.
const IMAGE_MAX = 230000;                  // 글자 수. 서버가 받는 한 번의 크기(256kb) 안에 들어야 한다
function cleanImage(v) {
  if (v === undefined) return undefined;
  if (v === '' || v === null) return '';
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(v));
  if (!m || !m[1].startsWith('/9j/')) fail('사진을 읽지 못했습니다. 다른 사진으로 해주세요.');
  if (m[1].length > IMAGE_MAX) fail('사진이 너무 큽니다. 다른 사진으로 해주세요.');
  return m[1];
}

// 고정한 글이 먼저, 그다음 최근 글.
const order = list => list.slice().sort((a, b) => (b.pin - a.pin) || b.at.localeCompare(a.at) || b.id - a.id);

// 회비 규칙. 한 줄에 하나씩. 총무가 화면에서 고치면 그 글이 이긴다.
const RULES_DEFAULT = [
  '연회비 360,000원 (운동비 240,000원 + 상조비 120,000원)',
  '3월 말까지 한 번에 내면 320,000원',
  '나눠 내기: 매달 30,000원 · 분기 90,000원 · 반기 180,000원',
  '연중에 가입하면 가입한 달부터 매달 30,000원',
  '유니폼비 20,000원은 회비와 따로 냅니다',
];
function cleanRules(v) {
  const s = lines(v);
  if (s.length > RULES_MAX) fail(`회비 규칙은 ${RULES_MAX}자까지 적을 수 있습니다.`);
  const out = s.split('\n').map(x => x.trim()).filter(Boolean);
  if (!out.length) fail('회비 규칙을 한 줄 이상 적어주세요.');
  return out;
}

module.exports = { KINDS, TITLE_MAX, BODY_MAX, PostError, cleanPost, cleanImage, IMAGE_MAX, cleanRules, order, RULES_DEFAULT };
