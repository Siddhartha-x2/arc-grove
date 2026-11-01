import { redirect } from 'next/navigation';
import { getGroveSession } from '@/app/grove-auth';
import Welcome from './welcome';

export const dynamic = 'force-dynamic';
export default async function WelcomePage() {
  const session = await getGroveSession();
  if (session) redirect('/?pilot=1');
  return <Welcome canLinkPlanner={false} />;
}
