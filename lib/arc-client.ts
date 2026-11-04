import { localRequest } from './local-ai';
import { localToken } from './local-connection';
import { voiceHeaders } from './voice-audio';
export type ArcPath =
  | '/arc/challenge'
  | '/arc/status'
  | '/arc/run'
  | '/arc/draft'
  | '/arc/propose'
  | '/arc/review'
  | '/arc/cancel'
  | '/arc/calendar/connect'
  | '/arc/calendar/disconnect';
export async function arcRequest<T = unknown>(
  path: ArcPath,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const token = localToken();
  if (!token)
    throw new Error(
      'Connect ARC through Advice & connection first. Grove still works.',
    );
  const response = await localRequest(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: voiceHeaders(token),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: signal ?? AbortSignal.timeout(10000),
  });
  return response.json() as Promise<T>;
}
export async function arcProof(signal?: AbortSignal, includeMemory = false) {
  const { nonce } = (await arcRequest('/arc/challenge', undefined, signal)) as {
    nonce: string;
  };
  if (!/^[\w-]{43}$/.test(nonce))
    throw new Error('Invalid ARC connection challenge.');
  const response = await fetch(
    '/api/arc/context?nonce=' +
      encodeURIComponent(nonce) +
      (includeMemory ? '&memory=1' : ''),
    { cache: 'no-store', signal },
  );
  const data = (await response.json()) as { proof?: string; error?: string };
  if (!response.ok || typeof data.proof !== 'string')
    throw new Error(data.error ?? 'Your Grove snapshot could not load.');
  return data.proof;
}
