// 회원이 적은 전화번호를 단장 PC만 풀 수 있게 잠근다 (단장 결정 2027-01-01: 번호는 사이트에 남기지 않는다).
//
//   서버에는 **잠그는 열쇠**(공개키)만 있다. 그래서 서버와 DB가 통째로 새어도 번호를 읽을 수 없다.
//   푸는 열쇠와 접속 열쇠는 PC의 members/phone_key.json 에만 둔다. 서버는 접속 열쇠의 해시만 안다.
//   환경변수 JOIN_PC = 공개키.접속열쇠해시  — scripts/phone_sync.mjs --keys 가 만든다.
//
//   X25519 로 한 번 쓰는 열쇠를 만들고 AES-256-GCM 으로 잠근다. 계정 번호를 함께 묶어 다른 계정 자리로 옮기면 풀리지 않는다.
const crypto = require('crypto');
const INFO = Buffer.from('hanultari-phone-v1');
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const pubDer = k => k.export({ type: 'spki', format: 'der' });
const secret = (privateKey, publicKey, salt) =>
  Buffer.from(crypto.hkdfSync('sha256', crypto.diffieHellman({ privateKey, publicKey }), salt, INFO, 32));

function makeKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const token = crypto.randomBytes(32).toString('base64url');
  return {
    env: pubDer(publicKey).toString('base64url') + '.' + sha(token),
    priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url'), token,
  };
}

// 서버 쪽. 값이 없거나 틀리면 null — 그때는 번호를 아예 저장하지 않는다.
function sealer(env) {
  const [pub, hash] = String(env || '').trim().split('.');
  if (!pub) return null;
  let key;
  try {
    key = crypto.createPublicKey({ key: Buffer.from(pub, 'base64url'), type: 'spki', format: 'der' });
    if (key.asymmetricKeyType !== 'x25519' || !/^[0-9a-f]{64}$/.test(hash || '')) throw new Error('꼴이 다릅니다');
  } catch (e) { console.error('[전화번호] JOIN_PC 값이 올바르지 않습니다. 번호를 받지 않습니다.'); return null; }
  return {
    seal(text, aad) {
      const one = crypto.generateKeyPairSync('x25519'), eph = pubDer(one.publicKey), iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', secret(one.privateKey, key, eph), iv);
      c.setAAD(Buffer.from(String(aad)));
      const body = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
      return Buffer.concat([eph, iv, c.getAuthTag(), body]).toString('base64url');
    },
    tokenOk: t => typeof t === 'string' && crypto.timingSafeEqual(Buffer.from(sha(t)), Buffer.from(hash)),
  };
}

// PC 쪽
function open(priv, box, aad) {
  const b = Buffer.from(String(box), 'base64url'), n = 44;            // X25519 공개키(spki)는 44바이트
  const eph = b.subarray(0, n);
  const key = secret(crypto.createPrivateKey({ key: Buffer.from(priv, 'base64url'), type: 'pkcs8', format: 'der' }),
    crypto.createPublicKey({ key: eph, type: 'spki', format: 'der' }), eph);
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(n, n + 12));
  d.setAAD(Buffer.from(String(aad))); d.setAuthTag(b.subarray(n + 12, n + 28));
  return Buffer.concat([d.update(b.subarray(n + 28)), d.final()]).toString('utf8');
}

module.exports = { makeKeys, sealer, open };
