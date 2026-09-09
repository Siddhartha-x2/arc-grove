export async function accountRequest(
  path: string,
  body: Record<string, unknown>,
) {
  const response = await fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as {
    message?: string;
  } | null;
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? 'A few too many attempts. Wait a minute and try again.'
        : data?.message ||
            'Could not connect to your account. Please try again.',
    );
  return data;
}
