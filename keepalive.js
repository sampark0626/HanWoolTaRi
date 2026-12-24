// 첫 접속이 느린 까닭: Render 무료 서버는 15분 동안 아무도 안 들어오면 잠들고, 깨는 데 1분쯤 걸린다.
// 그래서 사람들이 쓰는 시간에는 스스로 10분마다 바깥 주소로 한 번 들어와 깨어 있는다.
//
//   밤에는 재운다. 무료 시간은 계정 전체가 한 달 750시간을 나눠 쓰고, 다 쓰면 **무료 서비스가 모두 월말까지 멈춘다.**
//   06:30~24:00 만 깨어 있으면 한 달 543시간이라 같은 계정의 다른 서비스 몫이 남는다.
//   아침에 깨우는 것은 .github/workflows/wake.yml 이 한다. (그게 늦으면 첫 회원이 깨운다)
const EVERY = 10 * 60 * 1000;
function awake(now = Date.now()) {
  const k = new Date(now + 9 * 3600000), m = k.getUTCHours() * 60 + k.getUTCMinutes();
  return m >= 6 * 60 + 30;
}
function start({ url, get = fetch, now = Date.now, every = EVERY }) {
  if (!url) return null;                                  // Render 밖(내 PC)에서는 돌지 않는다
  const t = setInterval(() => {
    if (awake(now())) get(url + '/api/auth/config', { signal: AbortSignal.timeout(20000) }).then(r => r.arrayBuffer()).catch(() => {});
  }, every);
  t.unref();
  return t;
}
module.exports = { awake, start, EVERY };
