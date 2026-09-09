import { headers } from 'next/headers';
import { groveAuth } from '@/lib/auth';
import { plannerDb } from '@/db/raw';

export async function getGroveSession() {
  return groveAuth().api.getSession({ headers: await headers() });
}

export async function getGroveUser() {
  const session = await getGroveSession();
  if (!session) return null;
  const link = await plannerDb()
    .prepare('SELECT legacy_id FROM planner_links WHERE user_id=?')
    .bind(session.user.id)
    .first<{ legacy_id: string }>();
  return {
    ...session.user,
    userId: link?.legacy_id ?? `grove:${session.user.id}`,
  };
}
