import Planner from './planner';
import { getGroveSession } from './grove-auth';
import { redirect } from 'next/navigation';
export const dynamic = 'force-dynamic';
export default async function Page() {
  const session = await getGroveSession();
  if (!session) redirect('/welcome');
  return (
    <Planner
      account={{
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
      }}
    />
  );
}
