// Grove's external connector interface (v1). External agents such as the
// standalone ARC service authenticate with a scoped, revocable token instead of
// a browser session. Only a SHA-256 hash of the token secret is stored, inside
// the owner's planner row (no schema migration), and the planner API never
// returns or accepts it from the browser.
import type { PlannerState } from './planner';
import { arcObject, type ArcTask } from './arc-contract';
import { arcTask } from './arc-state';
import {
  validConnectorReceipts,
  type ConnectorReceipt,
} from './grove-connector-ops';

export const CONNECTOR_SCOPES = [
  'tasks:read',
  'tasks:write',
  'tasks:delete',
  'schedule:read',
  'schedule:write',
  'focus:read',
] as const;
export type ConnectorScope = (typeof CONNECTOR_SCOPES)[number];
export type ConnectorGrant = {
  id: string;
  hash: string;
  scopes: ConnectorScope[];
  createdAt: string;
};
export type GroveConnectors = {
  version: 1;
  arc?: ConnectorGrant;
  receipts?: ConnectorReceipt[];
};

const utf8 = new TextEncoder();
const b64url = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};
const fromB64url = (s: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
      c.charCodeAt(0),
    ),
  );
const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (secret: string) =>
  hex(await crypto.subtle.digest('SHA-256', utf8.encode(secret)));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export function validScopes(v: unknown): v is ConnectorScope[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= CONNECTOR_SCOPES.length &&
    new Set(v).size === v.length &&
    v.every((s) => (CONNECTOR_SCOPES as readonly string[]).includes(s))
  );
}
export function validConnectors(v: unknown): v is GroveConnectors {
  if (!arcObject(v) || v.version !== 1) return false;
  const keys = Object.keys(v);
  if (!keys.every((k) => ['version', 'arc', 'receipts'].includes(k))) return false;
  if (v.receipts !== undefined && !validConnectorReceipts(v.receipts))
    return false;
  if (v.arc === undefined) return true;
  const g = v.arc;
  return (
    arcObject(g) &&
    Object.keys(g).length === 4 &&
    typeof g.id === 'string' &&
    /^[a-f\d]{16}$/.test(g.id) &&
    typeof g.hash === 'string' &&
    /^[a-f\d]{64}$/.test(g.hash) &&
    validScopes(g.scopes) &&
    typeof g.createdAt === 'string' &&
    Number.isFinite(Date.parse(g.createdAt))
  );
}
// Token: gv1.<base64url(planner user id)>.<grant id>.<secret>. Shown once.
export async function issueConnectorToken(
  userId: string,
  scopes: ConnectorScope[],
  now = Date.now(),
) {
  const id = hex(random(8).buffer as ArrayBuffer);
  const secret = b64url(random(32));
  const grant: ConnectorGrant = {
    id,
    hash: await digest(secret),
    scopes: [...scopes],
    createdAt: new Date(now).toISOString(),
  };
  return {
    token: `gv1.${b64url(utf8.encode(userId))}.${id}.${secret}`,
    grant,
  };
}
export function parseConnectorToken(header: string | null) {
  const m = /^Bearer (gv1\.([\w-]{1,300})\.([a-f\d]{16})\.([\w-]{43}))$/.exec(
    header ?? '',
  );
  if (!m) return null;
  try {
    const userId = fromB64url(m[2]);
    if (!userId || userId.length > 160) return null;
    return { userId, id: m[3], secret: m[4] };
  } catch {
    return null;
  }
}
export async function grantAllows(
  grant: ConnectorGrant | undefined,
  id: string,
  secret: string,
  scope: ConnectorScope,
): Promise<'ok' | 'invalid' | 'forbidden'> {
  if (!grant || grant.id !== id) return 'invalid';
  const actual = await digest(secret);
  let diff = actual.length ^ grant.hash.length;
  for (let i = 0; i < actual.length; i++)
    diff |= actual.charCodeAt(i) ^ grant.hash.charCodeAt(i);
  if (diff !== 0) return 'invalid';
  return grant.scopes.includes(scope) ? 'ok' : 'forbidden';
}
// The browser never sees or writes connector grants; the server re-attaches the
// stored value on every planner save.
export function withoutConnectors<T extends object>(state: T) {
  const copy = { ...state } as T & { connectors?: unknown };
  delete copy.connectors;
  return copy as Omit<T, 'connectors'>;
}
export function publicGrant(grant: ConnectorGrant | undefined) {
  return grant
    ? {
        connected: true,
        id: grant.id,
        scopes: grant.scopes,
        createdAt: grant.createdAt,
      }
    : { connected: false };
}
export function connectorTasks(state: PlannerState): ArcTask[] {
  return state.tasks.slice(0, 200).map(arcTask);
}
