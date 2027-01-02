// 라커룸 그림: 걸린 유니폼, 메인의 내 라커, 참석 명단의 라커 줄. HTML 문자열만 만든다. (총무 확인 2026-12-24)
// 무늬와 옷 모양은 DEFS 에 한 번만 두고 나머지는 <use> 로 가져다 쓴다. 클래스는 전부 lk 로 시작한다.
(() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TEAM = 'HANULTHARI';                       // 유니폼 앞뒤에 적힌 영문 (cover.jpg 와 같다)
  const BODY = 'M70 10C58 16 46 20 34 26 22 34 14 58 6 82l32 13 10-18c3 32 2 68-1 104 36 9 70 9 106 0-3-36-4-72-1-104l10 18 32-13c-8-24-16-48-28-56-12-6-24-10-36-16-14 9-46 9-60 0Z';
  const DEFS = `<svg class="lkdefs" width="0" height="0" aria-hidden="true" focusable="false"><defs>
    <pattern id="lkStripe" width="56" height="40" patternUnits="userSpaceOnUse"><rect width="56" height="40" fill="#2446c4"/>
      <path d="M2 20 22 0M9 20 29 0M16 20 36 0M23 20 43 0M-26 40-6 20M-19 40 1 20M-12 40 8 20M30 40 50 20M37 40 57 20M44 40 64 20M51 40 71 20M-5 40 15 20" stroke="#10183a" stroke-width="2.4" opacity=".85"/></pattern>
    <linearGradient id="lkShade" x1="0" x2="1"><stop offset="0" stop-color="#060a18" stop-opacity=".55"/><stop offset=".3" stop-color="#fff" stop-opacity=".1"/><stop offset=".62" stop-color="#060a18" stop-opacity="0"/><stop offset="1" stop-color="#060a18" stop-opacity=".5"/></linearGradient>
    <linearGradient id="lkBack" x2="0" y2="1"><stop stop-color="#46536b"/><stop offset=".55" stop-color="#283143"/><stop offset="1" stop-color="#181e2a"/></linearGradient>
    <linearGradient id="lkDim" x2="0" y2="1"><stop stop-color="#273044"/><stop offset="1" stop-color="#121722"/></linearGradient>
    <g id="lkShirt"><path d="${BODY}" fill="url(#lkStripe)"/><path d="${BODY}" fill="url(#lkShade)"/>
      <path d="m6 82 32 13 4-8L9 74ZM194 82l-32 13-4-8 33-13Z" fill="#0b0f1a"/>
      <path d="M68 11c4-6 10-9 15-9h34c5 0 11 3 15 9-10 12-54 12-64 0Z" fill="#171d2c"/>
      <path d="M60 96c-4 28-5 54-3 84M141 92c5 30 4 58 1 88" fill="none" stroke="#0a1030" stroke-opacity=".35" stroke-width="5" stroke-linecap="round"/></g>
    </defs></svg>`;
  const text = (s, y, size, w) => `<text x="100" y="${y}" font-size="${size}" stroke-width="${w}">${esc(s)}</text>`;
  const HANG = '<path class="lkhang" d="M94-21c0-9 13-9 13-1 0 6-7 6-7 12V0M100 0 62 16M100 0l38 16"/>';
  // big: 영문까지. 작게 그릴 때는 번호만 크게
  const shirt = (n, big) => `<use href="#lkShirt"/>${big ? text(TEAM, 58, 20, 2.6) : ''}${n == null ? ''
    : text(n, big ? 136 : 138, String(n).length > 2 ? (big ? 62 : 72) : (big ? 84 : 100), 5)}`;

  function jersey(n) {
    return `<svg class="lkjersey lknum" viewBox="0 0 200 190" role="img" aria-label="${n == null ? '등번호 없음' : `등번호 ${esc(n)}번 유니폼`}">${shirt(n, true)}</svg>`;
  }

  const bay = (x, w, f) => `<rect x="${x}" y="34" width="${w}" height="244" fill="url(#${f})"/><path d="M${x} 34h${w}l-10 14H${x + 10}Z" fill="#0008"/>
    <path d="M${x} 34v244l10-10V48ZM${x + w} 34v244l-10-10V48Z" fill="#0005"/><path d="M${x + 10} 82h${w - 20}" stroke="#0a0e16" stroke-width="7"/><path d="M${x + 10} 78h${w - 20}" stroke="#5b6880" stroke-width="1.6"/>`;
  // 메인의 내 라커. 참석이면 유니폼이 걸리고, 아직 답 전이면 걸릴 자리를 점선으로 보여주고(단장 요청 2026-12-29), 불참이면 빈 옷걸이다.
  // 상태는 바깥 요소의 data-s (yes·ask·no) 로만 바꾼다 — 다시 그리지 않아야 걸리는 움직임이 보인다.
  function hero(name, n) {
    const nm = String(name), fs = nm.length > 10 ? 11 : nm.length > 7 ? 13 : 16;
    return `<svg class="lknum" viewBox="0 16 390 302" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect x="-400" width="1200" height="318" fill="#0d1118"/>
      ${bay(-340, 200, 'lkDim')}${bay(530, 200, 'lkDim')}${bay(-122, 200, 'lkDim')}${bay(312, 200, 'lkDim')}${bay(86, 218, 'lkBack')}
      <path d="M108 48h174" stroke="#f4f7ff" stroke-width="3"/><rect x="132" y="55" width="126" height="22" fill="#f5f5f4"/>
      <text class="lkname" x="195" y="${66 + fs * .36}" font-size="${fs}">${esc(nm)}</text>
      <path d="M195 84v20" stroke="#8a95a8" stroke-width="3"/><g transform="translate(103 108) scale(.92)">${HANG}</g>
      <ellipse class="lkon" cx="195" cy="272" rx="80" ry="7" fill="#0006"/>
      <g class="lkon"><g transform="translate(103 108) scale(.92)">${shirt(n, true)}</g></g>
      <path d="M-400 278H800v14H-400Z" fill="#c9a57c"/><path d="M-400 292H800v9H-400Z" fill="#8d6c4a"/><path d="M-400 301H800v17H-400Z" fill="#080b11"/>
      <path d="M46 301h12v17H46ZM332 301h12v17h-12Z" fill="#2a3345"/>
      <g class="lkslot" transform="translate(103 108) scale(.92)"><path d="${BODY}"/><path d="M68 11c10 12 54 12 64 0"/>
        ${n == null ? '' : text(n, 124, String(n).length > 2 ? 56 : 76, 2)}<text class="lkhint" x="100" y="${n == null ? 112 : 156}" font-size="14">참석 시 표시</text></g></svg>`;
  }

  // 참석 명단. 나오는 분만 이름이 보인다 — 불참·답 전인 분의 이름은 서버가 주지 않는다 (event-routes.js).
  const cell = (label, n, me, on) => `<li class="${me ? 'me' : ''}${on ? '' : ' off'}"><svg class="lknum" viewBox="0 0 70 92" aria-hidden="true">
      <rect x="1" width="68" height="92" fill="url(#lkBack)"/><path d="M1 0h68l-5 6H6Z" fill="#0007"/>
      ${on ? `<g transform="translate(6 17) scale(.29)">${HANG}${shirt(n, false)}</g>` : '<path d="M35 6v7c0 4 5 4 5 0" fill="none" stroke="#8a95a8" stroke-width="2"/>'}
      <path d="M1 88h68v4H1Z" fill="#c9a57c"/></svg><b>${esc(label)}</b></li>`;
  function room(e, myLabel) {
    const mine = e.going.some(g => g.me);
    const list = e.going.slice().sort((a, b) => (b.me ? 1 : 0) - (a.me ? 1 : 0));
    return `<ul class="lkroom">${mine || !myLabel ? '' : cell(myLabel, null, true, false)}${list.map(g => cell(g.label, g.num, g.me, true)).join('')}</ul>`;
  }

  // 사진용 라커 한 칸. 번호와 이름은 lineup.js renderRoom 이 덧그린다
  const stamp = () => `<svg xmlns="http://www.w3.org/2000/svg" width="350" height="460" viewBox="0 0 70 92">${DEFS.replace(/^<svg[^>]*>|<\/svg>$/g, '')}
      <rect x="1" width="68" height="92" fill="url(#lkBack)"/><path d="M1 0h68l-5 6H6Z" fill="#0007"/><g transform="translate(6 17) scale(.29)">${HANG.replace('class="lkhang"', 'fill="none" stroke="#b8c0cd" stroke-width="3.4" stroke-linecap="round"')}<use href="#lkShirt"/></g><path d="M1 88h68v4H1Z" fill="#c9a57c"/></svg>`;

  if (typeof document !== 'undefined') document.body.insertAdjacentHTML('afterbegin', DEFS);
  const api = { DEFS, TEAM, jersey, hero, room, stamp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.LK = api;
})();
