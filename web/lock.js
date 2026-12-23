const ROUNDS = 600000;
async function keyFor(password, salt, use) {
  if (!crypto.subtle) throw new Error('This browser cannot lock messages. Use Edge or Chrome');
  const raw = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password.normalize('NFC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS },
    raw,
    { name: 'AES-GCM', length: 256 },
    false,
    [use],
  );
}
export async function lock(data, name, password) {
  let label = new TextEncoder().encode(name);
  if (label.length > 200)
    label = new TextEncoder().encode('image.' + name.split('.').pop().slice(0, 8));
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    key = await keyFor(password, salt, 'encrypt');
  const plain = new Uint8Array(
    await new Blob([new Uint8Array([label.length]), label, data]).arrayBuffer(),
  );
  return new Blob([
    salt,
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, key, plain),
  ]);
}
export async function unlock(body, password) {
  const key = await keyFor(password, body.slice(0, 16), 'decrypt');
  const plain = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, key, body.slice(16)),
  );
  return {
    name: new TextDecoder().decode(plain.slice(1, 1 + plain[0])),
    data: plain.slice(1 + plain[0]),
  };
}
export function strength(p) {
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length,
    power = p.length + kinds * 2;
  return new Set(p).size < 5 ? 'Weak' : power >= 20 ? 'Strong' : power >= 13 ? 'Okay' : 'Weak';
}
