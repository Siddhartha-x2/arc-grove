// Reviewed, reversible memory import into ARC. Sources: Grove's memory export
// file ({exportedAt, memory: {version, records}}) or a plain {records: [{kind,
// text}]} list the user prepared. Nothing is saved until the user reviews each
// record and commits; Grove's copy is never touched. Imported text is data.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MEMORY_KINDS } from './memory.mjs';

const MAX_BYTES = 256 * 1024;
// Grove kinds → ARC kinds. Progress is self-reported, so it stays context.
const KIND_MAP = {
  goal: 'goal',
  project: 'project',
  preference: 'preference',
  decision: 'decision',
  learning: 'learning',
  commitment: 'commitment',
  context: 'context',
  routine: 'routine',
  milestone: 'project',
  progress: 'context',
};
const norm = (t) => t.toLowerCase().replace(/\s+/g, ' ').trim();
const cleanText = (t) =>
  typeof t === 'string' && t.trim() && t.length <= 240 && !t.split('').some((c) => c.charCodeAt(0) < 32 && !'\t\n\r'.includes(c))
    ? t.trim()
    : null;

export function parseMemoryFile(text, existingTexts = []) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES)
    throw new Error('Choose a memory file under 256 KB.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const grove = data?.memory?.version === 1 && Array.isArray(data.memory.records);
  const records = grove ? data.memory.records : Array.isArray(data?.records) ? data.records : null;
  if (!records) throw new Error('Use a Grove memory export or a {"records": [...]} list.');
  if (records.length > 500) throw new Error('That file has more than 500 records.');
  const seen = new Set(existingTexts.map(norm));
  const items = [],
    skipped = [];
  for (const r of records) {
    const text = cleanText(r?.text);
    const preview = typeof r?.text === 'string' ? r.text.slice(0, 80) : '';
    if (!text) {
      skipped.push({ text: preview, reason: 'empty, too long (over 240 characters) or contains control characters' });
      continue;
    }
    if (grove && r.status !== 'confirmed') {
      skipped.push({ text, reason: `not confirmed in Grove (${String(r.status)})` });
      continue;
    }
    if (grove && r.source?.kind === 'synthetic') {
      skipped.push({ text, reason: 'synthetic example, not your memory' });
      continue;
    }
    const kind = KIND_MAP[r.kind] ?? (MEMORY_KINDS.includes(r.kind) ? r.kind : null);
    if (!kind) {
      skipped.push({ text, reason: `unknown kind “${String(r.kind).slice(0, 20)}”` });
      continue;
    }
    if (seen.has(norm(text))) {
      skipped.push({ text, reason: 'already in ARC memory or repeated in the file' });
      continue;
    }
    seen.add(norm(text));
    items.push({
      n: items.length + 1,
      kind,
      text,
      // Grove saved records are private unless shared; keep that choice.
      share: grove ? r.share === true : r.share !== false,
      originalKind: grove ? r.kind : undefined,
      decision: 'pending',
    });
  }
  return { source: grove ? 'grove-export' : 'list', exportedAt: grove ? String(data.exportedAt ?? '') : '', items, skipped };
}

export function createMemoryImports(dir, memory, { now = Date.now } = {}) {
  const folder = path.join(dir, 'imports');
  const file = (id) => {
    if (!/^[\w-]{36}$/.test(id)) throw new Error('Unknown import.');
    return path.join(folder, id + '.json');
  };
  const load = async (id) => {
    try {
      return JSON.parse(await fs.readFile(file(id), 'utf8'));
    } catch {
      throw new Error('That import no longer exists.');
    }
  };
  const save = async (batch) => {
    await fs.mkdir(folder, { recursive: true });
    const tmp = file(batch.id) + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(batch, null, 2), { mode: 0o600 });
    await fs.rename(tmp, file(batch.id));
    return batch;
  };
  const view = (b) => ({
    id: b.id,
    status: b.status,
    source: b.source,
    items: b.items,
    skipped: b.skipped,
    counts: {
      pending: b.items.filter((i) => i.decision === 'pending').length,
      accepted: b.items.filter((i) => i.decision === 'accept').length,
      skipped: b.items.filter((i) => i.decision === 'skip').length + b.skipped.length,
    },
  });
  return {
    async stage(text) {
      const existing = (await memory.list()).map((r) => r.text);
      const parsed = parseMemoryFile(text, existing);
      return view(await save({ id: randomUUID(), createdAt: new Date(now()).toISOString(), status: 'reviewing', ...parsed, created: [] }));
    },
    get: async (id) => view(await load(id)),
    // decision: accept | skip | pending; accept may edit text, kind or share first.
    async decide(id, n, { decision, text, kind, share } = {}) {
      const b = await load(id);
      if (b.status !== 'reviewing') throw new Error('This import was already committed.');
      const item = b.items.find((i) => i.n === Number(n));
      if (!item) throw new Error('No record with that number.');
      if (!['accept', 'skip', 'pending'].includes(decision)) throw new Error('Choose accept or skip.');
      if (text !== undefined) {
        const t = cleanText(text);
        if (!t) throw new Error('Edited text must be 1–240 characters.');
        item.text = t;
      }
      if (kind !== undefined) {
        if (!MEMORY_KINDS.includes(kind)) throw new Error('Unknown memory kind.');
        item.kind = kind;
      }
      if (share !== undefined) item.share = !!share;
      item.decision = decision;
      return view(await save(b));
    },
    // Only accepted records are saved; pending ones are left out.
    async commit(id) {
      const b = await load(id);
      if (b.status !== 'reviewing') throw new Error('This import was already committed.');
      const existing = new Set((await memory.list()).map((r) => norm(r.text)));
      for (const item of b.items.filter((i) => i.decision === 'accept')) {
        if (existing.has(norm(item.text))) {
          item.result = 'duplicate';
          continue;
        }
        const r = await memory.add({ kind: item.kind, text: item.text, share: item.share, reference: `import:${b.id}`, sourceKind: 'import' });
        b.created.push({ id: r.id, text: r.text, kind: r.kind, share: r.share });
        existing.add(norm(item.text));
        item.result = 'saved';
      }
      b.status = 'committed';
      b.committedAt = new Date(now()).toISOString();
      await save(b);
      return { ...view(b), saved: b.created.length };
    },
    // Removes this import's records unless they were edited afterwards.
    async undo(id) {
      const b = await load(id);
      if (b.status !== 'committed') throw new Error('Only a committed import can be undone.');
      const current = new Map((await memory.list()).map((r) => [r.id, r]));
      const removed = [],
        kept = [];
      for (const c of b.created) {
        const r = current.get(c.id);
        if (!r) continue;
        if (r.text === c.text && r.kind === c.kind && r.share === c.share) {
          await memory.remove(c.id);
          removed.push(c.id);
        } else kept.push(c.id);
      }
      b.status = 'undone';
      await save(b);
      return { removed: removed.length, kept: kept.length };
    },
  };
}
