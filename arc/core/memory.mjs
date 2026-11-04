// ARC-owned memory. Belongs to the local ARC profile, not to any connector
// account, so it survives disconnecting Grove or Calendar. Only the user can
// confirm a record; model output never becomes memory without that step.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const MEMORY_KINDS = [
  'goal',
  'project',
  'preference',
  'routine',
  'commitment',
  'learning',
  'decision',
  'context',
];
const stamp = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));
export function validRecord(r) {
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.id === 'string' &&
    /^[\w-]{1,80}$/.test(r.id) &&
    MEMORY_KINDS.includes(r.kind) &&
    typeof r.text === 'string' &&
    !!r.text.trim() &&
    r.text.length <= 240 &&
    ![...r.text].some((c) => c < ' ' && !'\t\n\r'.includes(c)) &&
    r.status === 'confirmed' &&
    typeof r.share === 'boolean' &&
    !!r.source &&
    typeof r.source.kind === 'string' &&
    ['user', 'import'].includes(r.source.kind) &&
    typeof r.source.reference === 'string' &&
    r.source.reference.length <= 120 &&
    stamp(r.createdAt) &&
    stamp(r.updatedAt)
  );
}
const words = (s) =>
  new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

export function createMemoryStore(dir, { limit = 200, now = Date.now } = {}) {
  const file = path.join(dir, 'memory.json');
  let chain = Promise.resolve();
  // Writes are serialized and atomic (temp file + rename), so a crash leaves
  // either the old or the new file, never a partial one.
  const serialize = (op) => {
    const next = chain.catch(() => {}).then(op);
    chain = next;
    return next;
  };
  async function read() {
    let raw;
    try {
      raw = await fs.readFile(file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return { version: 1, records: [] };
      throw e;
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
    const records = Array.isArray(data?.records) ? data.records : [];
    const seen = new Set();
    const valid = records.filter(
      (r) => validRecord(r) && !seen.has(r.id) && seen.add(r.id),
    );
    if (data?.version !== 1 || valid.length !== records.length) {
      // Controlled recovery: keep valid records, set the damaged original aside.
      await fs.copyFile(file, `${file}.damaged-${now()}`).catch(() => {});
      await write({ version: 1, records: valid });
    }
    return { version: 1, records: valid };
  }
  async function write(data) {
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await fs.rename(tmp, file);
  }
  const at = () => new Date(now()).toISOString();
  return {
    file,
    list: () => serialize(read).then((d) => d.records),
    add: ({ kind, text, share = true, reference = 'told ARC', sourceKind = 'user' }) =>
      serialize(async () => {
        const d = await read();
        const record = {
          id: randomUUID(),
          kind,
          text: String(text).trim(),
          status: 'confirmed',
          share,
          source: { kind: sourceKind, reference },
          createdAt: at(),
          updatedAt: at(),
        };
        if (!validRecord(record)) throw new Error('That memory is not valid.');
        if (d.records.length >= limit)
          throw new Error(`Memory is full (${limit}). Delete something first.`);
        d.records.push(record);
        await write(d);
        return record;
      }),
    update: (id, changes) =>
      serialize(async () => {
        const d = await read();
        const i = d.records.findIndex((r) => r.id === id);
        if (i < 0) throw new Error('That memory no longer exists.');
        const next = {
          ...d.records[i],
          ...(changes.text !== undefined ? { text: String(changes.text).trim() } : {}),
          ...(changes.share !== undefined ? { share: !!changes.share } : {}),
          ...(changes.kind !== undefined ? { kind: changes.kind } : {}),
          updatedAt: at(),
        };
        if (!validRecord(next)) throw new Error('That edit is not valid.');
        d.records[i] = next;
        await write(d);
        return next;
      }),
    remove: (id) =>
      serialize(async () => {
        const d = await read();
        const before = d.records.length;
        d.records = d.records.filter((r) => r.id !== id);
        if (d.records.length === before)
          throw new Error('That memory no longer exists.');
        await write(d);
        return true;
      }),
    // Only shared records, ranked by keyword overlap; never the whole store.
    relevant: (query, max = 8) =>
      serialize(read).then((d) => {
        const q = words(query);
        return d.records
          .filter((r) => r.share)
          .map((r) => ({
            r,
            score: [...words(r.text)].filter((w) => q.has(w)).length,
          }))
          .filter((x) => x.score > 0)
          .sort((a, b) => b.score - a.score || b.r.updatedAt.localeCompare(a.r.updatedAt))
          .slice(0, max)
          .map((x) => x.r);
      }),
    export: () => serialize(read),
  };
}
