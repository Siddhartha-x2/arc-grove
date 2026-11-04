import {
  arcKeys,
  arcString,
  validArcReceipts,
  validArcMemory,
  arcObject,
  type ArcSnapshot,
} from './arc-contract';
import { validCoachRequest } from './local-ai-contract';
const utf8 = new TextEncoder();
const encode = (bytes: Uint8Array) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
};
const decode = (s: string) =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
    c.charCodeAt(0),
  );
async function key(secret: string) {
  if (secret.length < 32) throw new Error('ARC bridge is not configured.');
  return crypto.subtle.importKey(
    'raw',
    utf8.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}
export function validArcSnapshot(v: unknown): v is ArcSnapshot {
  return (
    arcKeys(v, [
      'version',
      'accountId',
      'revision',
      'capturedAt',
      'nonce',
      'context',
      'actions',
      ...(arcObject(v) && Object.hasOwn(v, 'memory') ? ['memory'] : []),
    ]) &&
    v.version === 1 &&
    arcString(v.accountId, 160) &&
    !!v.accountId &&
    Number.isSafeInteger(v.revision) &&
    Number(v.revision) >= 0 &&
    Number.isSafeInteger(v.capturedAt) &&
    arcString(v.nonce, 43) &&
    /^[\w-]{43}$/.test(v.nonce) &&
    validArcReceipts(v.actions) &&
    (v.memory === undefined || validArcMemory(v.memory)) &&
    validCoachRequest({
      intent: 'next',
      minutes: 25,
      question: 'Snapshot validation',
      context: v.context,
    })
  );
}
export async function signArcSnapshot(snapshot: ArcSnapshot, secret: string) {
  if (!validArcSnapshot(snapshot)) throw new Error('Invalid ARC snapshot.');
  const payload = encode(utf8.encode(JSON.stringify(snapshot)));
  const signature = await crypto.subtle.sign(
    'HMAC',
    await key(secret),
    utf8.encode('grove.arc.context.v1.' + payload),
  );
  return payload + '.' + encode(new Uint8Array(signature));
}
export async function verifyArcSnapshot(
  proof: unknown,
  secret: string,
  now = Date.now(),
): Promise<ArcSnapshot> {
  if (!arcString(proof, 120000) || !/^[\w-]+\.[\w-]{43}$/.test(proof))
    throw new Error('Invalid bridge proof.');
  const [payload, mac] = proof.split('.');
  if (
    !(await crypto.subtle.verify(
      'HMAC',
      await key(secret),
      decode(mac),
      utf8.encode('grove.arc.context.v1.' + payload),
    ))
  )
    throw new Error('Invalid bridge proof.');
  const snapshot: unknown = JSON.parse(
    new TextDecoder().decode(decode(payload)),
  );
  if (
    !validArcSnapshot(snapshot) ||
    snapshot.capturedAt > now + 5000 ||
    now - snapshot.capturedAt > 90000
  )
    throw new Error('ARC snapshot expired. Prepare it again.');
  return snapshot;
}
