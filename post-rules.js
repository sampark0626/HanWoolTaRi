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
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) fail('글 종류를 선택해 주세요.');
  const title = String(b.title == null ? '' : b.title).replace(/\s+/g, ' ').trim();
  if (!title) fail('제목을 입력해 주세요.');
  if (title.length > TITLE_MAX) fail(`제목은 ${TITLE_MAX}자까지 입력할 수 있습니다.`);
  const body = lines(b.body);
  if (body.length > BODY_MAX) fail(`내용은 ${BODY_MAX}자까지 입력할 수 있습니다.`);
  return { kind, title, body, pin: b.pin === true || b.pin === 'on' };
}

// 사진 한 장(JPEG). 화면이 올리기 전에 줄여 보낸다. undefined = 그대로 둔다, '' = 뗀다, 그 밖에는 base64만 돌려준다.
const IMAGE_MAX = 230000;                  // 글자 수. 서버가 받는 한 번의 크기(256kb) 안에 들어야 한다
function cleanImage(v) {
  if (v === undefined) return undefined;
  if (v === '' || v === null) return '';
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(v));
  if (!m || !m[1].startsWith('/9j/')) fail('사진을 읽지 못했습니다. 다른 사진을 선택해 주세요.');
  if (m[1].length > IMAGE_MAX) fail('사진이 너무 큽니다. 다른 사진을 선택해 주세요.');
  return m[1];
}

// 첨부 파일. 글마다 셋까지, 하나에 3MB. 이름의 확장자와 파일 첫머리가 맞는 문서·사진만 받는다.
const FILE_MAX = 3 * 1024 * 1024, FILES_MAX = 3;
const FILE_HEAD = { pdf: ['25504446'], docx: ['504b0304'], xlsx: ['504b0304'], pptx: ['504b0304'], hwpx: ['504b0304'], hwp: ['d0cf11e0'], jpg: ['ffd8ff'], jpeg: ['ffd8ff'], png: ['89504e47'] };
function cleanFile(b) {
  // 경로와 제어 문자는 이름에서 뺀다. 내려받는 사람의 화면에 그대로 뜬다.
  const name = String(b.name == null ? '' : b.name).normalize('NFC').replace(/^.*[\\/]/, '')
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069"<>|:*?]/g, '').trim();
  const ext = (/\.([a-z]+)$/i.exec(name) || [])[1];
  const heads = ext && Object.prototype.hasOwnProperty.call(FILE_HEAD, ext.toLowerCase()) ? FILE_HEAD[ext.toLowerCase()] : null;
  if (!heads) fail('PDF·워드·엑셀·파워포인트·한글 파일과 사진만 첨부할 수 있습니다.');
  if (name.length > 100) fail('파일 이름이 너무 깁니다. 100자 안으로 줄여 주세요.');
  const data = String(b.data || '');
  if (data.length > Math.ceil(FILE_MAX / 3) * 4) fail('파일이 너무 큽니다. 3MB까지 첨부할 수 있습니다.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail('파일을 읽지 못했습니다. 다시 선택해 주세요.');
  const buf = Buffer.from(data, 'base64');
  if (!heads.some(h => buf.toString('hex', 0, 8).startsWith(h))) fail('파일 내용이 이름과 다릅니다. 다른 파일을 선택해 주세요.');
  return { name, size: buf.length, data };
}

// 고정한 글이 먼저, 그다음 최근 글.
const order = list => list.slice().sort((a, b) => (b.pin - a.pin) || b.at.localeCompare(a.at) || b.id - a.id);

// 회비 규칙. 한 줄에 하나씩. 총무가 화면에서 고치면 그 글이 이긴다.
const RULES_DEFAULT = [
  '연회비 36만원 (운동비 24만 + 상조비 12만)',
  '3월 말까지 일시 납부 시 32만원',
  '분할 납부: 월 3만 · 분기 9만 · 반기 18만원',
  '연중 가입은 가입한 달부터 월 3만원',
  '유니폼비 2만원은 회비와 별도 납부',
];
function cleanRules(v) {
  const s = lines(v);
  if (s.length > RULES_MAX) fail(`회비 규칙은 ${RULES_MAX}자까지 입력할 수 있습니다.`);
  const out = s.split('\n').map(x => x.trim()).filter(Boolean);
  if (!out.length) fail('회비 규칙을 한 줄 이상 입력해 주세요.');
  return out;
}

module.exports = { KINDS, TITLE_MAX, BODY_MAX, PostError, cleanPost, cleanImage, IMAGE_MAX, cleanFile, FILE_MAX, FILES_MAX, cleanRules, order, RULES_DEFAULT };
