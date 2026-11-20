// Short conversation history so follow-ups have context. Kept in memory only
// (cleared when ARC restarts), bounded per conversation and in total; durable
// facts belong in confirmed memory, not here.
import { randomUUID } from 'node:crypto';

export function createConversations({ maxConversations = 20, maxTurns = 6, ttlMs = 30 * 60000, now = Date.now } = {}) {
  const store = new Map();
  const prune = () => {
    for (const [id, c] of store) if (now() - c.updatedAt > ttlMs) store.delete(id);
    while (store.size > maxConversations) store.delete(store.keys().next().value);
  };
  return {
    // Returns a usable id: the given one if still live, otherwise a new one.
    open(id) {
      prune();
      if (typeof id === 'string' && store.has(id)) return id;
      const fresh = randomUUID();
      store.set(fresh, { turns: [], updatedAt: now() });
      return fresh;
    },
    recent(id) {
      return store.get(id)?.turns.slice() ?? [];
    },
    add(id, turn) {
      const c = store.get(id);
      if (!c) return;
      c.turns.push({ user: String(turn.user).slice(0, 200), tool: turn.tool ?? null, reply: String(turn.reply ?? '').slice(0, 200) });
      c.turns = c.turns.slice(-maxTurns);
      c.updatedAt = now();
      store.delete(id);
      store.set(id, c);
    },
    size: () => store.size,
  };
}
