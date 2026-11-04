import { validArcMemory, type ArcMemory } from './arc-contract';
import type { CoachContext } from './local-ai-contract';
export const emptyArcMemory = (): ArcMemory => ({ version: 1, records: [] });
// Durable storage is account-owned planner JSON; never a global companion file.
export function reviseArcMemory(
  memory: ArcMemory,
  record: ArcMemory['records'][number] | null,
  id: string,
): ArcMemory {
  if (!validArcMemory(memory, 100)) throw new Error('Invalid saved memory.');
  const existing = memory.records.find((r) => r.id === id);
  const records = memory.records.filter((r) => r.id !== id);
  if (record) {
    if (record.id !== id) throw new Error('Memory identity changed.');
    records.push({ ...record, source: existing?.source ?? record.source });
  }
  const next: ArcMemory = { version: 1, records };
  if (!validArcMemory(next, 100))
    throw new Error('Memory must contain at most 100 short, valid records.');
  return next;
}
export function relevantArcMemory(
  memory: ArcMemory | undefined,
  context: CoachContext,
): ArcMemory {
  if (!memory || !validArcMemory(memory, 100)) return emptyArcMemory();
  const terms = new Set(
    [
      ...context.tasks.map((t) => `${t.title} ${t.subject}`),
      ...context.goals.map((g) => `${g.title} ${g.subject}`),
      ...context.learningGoals.map((g) => `${g.title} ${g.subject}`),
    ]
      .join(' ')
      .toLowerCase()
      .match(/[\p{L}\p{N}]{3,}/gu) ?? [],
  );
  const ranked = memory.records
    .filter((r) => r.status === 'confirmed' && r.share === true)
    .map((r) => ({
      r,
      score:
        (r.kind === 'preference' ? 2 : 0) +
        [
          ...new Set(r.text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []),
        ].filter((t) => terms.has(t)).length,
    }))
    .filter((x) => x.score > 0)
    .sort(
      (a, b) => b.score - a.score || b.r.updatedAt.localeCompare(a.r.updatedAt),
    );
  return { version: 1, records: ranked.slice(0, 12).map((x) => x.r) };
}
