'use strict';
// 로그인 관문 — 구글 로그인(account-routes)이 켜져 있으면 투표·보드·등번호·경기 기록에서
// 「이름 + 전화 뒷 4자리」 대신 로그인해 승인된 회원으로 본인을 정한다 (총무 결정 2026-12-20, 「2번요」).
// 로그인이 꺼져 있으면(GOOGLE_CLIENT_ID 없음) 예전 방식이 그대로 돈다 — 설정 전에 사이트가 멈추지 않게.
//
//   gate.on                   로그인이 켜져 있나
//   await gate.member(req)    로그인한 승인 회원 이름(명부 이름 또는 새 회원 활동명) | null
//   await gate.need(req, res) 위와 같되 없으면 401 {login:true}로 답하고 null
module.exports = function makeGate(getAccounts) {
  const acc = () => (typeof getAccounts === 'function' ? getAccounts() : getAccounts);
  const gate = {
    get on() { const a = acc(); return !!(a && a.enabled); },
    async member(req) {
      const a = acc();
      if (!a || !a.enabled) return null;
      try { return await a.memberOf(req); } catch { return null; }
    },
    // 'ok' 번호까지 확인됨 | 'wait' 총무 확인 대기 | 'no' 아직
    async phone(req) {
      const a = acc();
      if (!a || !a.enabled || !a.phoneState) return 'no';
      try { return await a.phoneState(req); } catch { return 'no'; }
    },
    async need(req, res) {
      const m = await gate.member(req);
      if (!m) {
        res.status(401).json({ error: '구글로 로그인하고 가입 승인을 받은 뒤 이용할 수 있습니다.', login: true });
        return null;
      }
      return m;
    },
  };
  return gate;
};
module.exports.OFF = module.exports(null);
