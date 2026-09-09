import { env } from 'cloudflare:workers';
export function plannerDb() {
  if (!env.DB) throw new Error('Planner storage is unavailable.');
  return env.DB;
}
