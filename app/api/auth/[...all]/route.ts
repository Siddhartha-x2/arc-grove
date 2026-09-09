import { groveAuth } from '@/lib/auth';

export const dynamic = 'force-dynamic';
const postPaths = new Set([
  '/sign-up/email',
  '/sign-in/email',
  '/sign-out',
  '/change-password',
]);
const json = (message: string, status: number) =>
  Response.json(
    { message },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
async function handler(request: Request) {
  const url = new URL(request.url);
  const path = url.pathname.slice('/api/auth'.length);
  if (
    !(request.method === 'GET' && path === '/get-session') &&
    !(request.method === 'POST' && postPaths.has(path))
  )
    return json('Not found.', 404);
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin)
      return json('Request origin is not allowed.', 403);
    if (!request.headers.get('content-type')?.includes('application/json'))
      return json('Use JSON for account requests.', 415);
    const text = await request.text();
    if (text.length > 8192) return json('This request is too large.', 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json('Invalid request.', 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return json('Invalid request.', 400);
    if (
      path === '/sign-up/email' &&
      (typeof body.name !== 'string' ||
        !body.name.trim() ||
        body.name.trim().length > 60)
    )
      return json('Enter a name of up to 60 characters.', 400);
    if (path === '/sign-up/email') body.name = body.name.trim();
    request = new Request(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(body),
    });
  }
  const response = await groveAuth().handler(request);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
export const GET = handler;
export const POST = handler;
