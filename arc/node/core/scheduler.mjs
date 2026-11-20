// Proactive daily briefing while ARC is running. Off unless you set a time.
// A run is claimed in a receipt before it starts, so restarts never repeat it;
// days missed while ARC was off are not replayed, and a run interrupted by a
// crash is marked uncertain instead of retried. Results go to a short local
// notification list that clients (the voice window, the CLI) can show.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { zoned } from './time.mjs';

export function createScheduler({ dataDir, settings, run, now = Date.now }) {
  const receiptsFile = path.join(dataDir, 'schedule.json');
  const notesFile = path.join(dataDir, 'notifications.json');
  const read = (f, fallback) => {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      return fallback;
    }
  };
  const write = (f, v) => {
    fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 2), { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
  };
  // A claim left from a crashed run is reported, never re-run.
  const startup = read(receiptsFile, {});
  if (startup.briefing?.status === 'claimed') write(receiptsFile, { ...startup, briefing: { ...startup.briefing, status: 'uncertain' } });
  let running = false;
  async function tick() {
    const s = settings();
    if (s.briefingTime == null || running) return null;
    const local = zoned(now(), s.timeZone);
    if (local.minute < s.briefingTime) return null;
    const receipts = read(receiptsFile, {});
    if (receipts.briefing?.date === local.date) return null; // once per day, whatever happened
    running = true;
    write(receiptsFile, { ...receipts, briefing: { date: local.date, status: 'claimed', at: new Date(now()).toISOString() } });
    try {
      const text = await run();
      const notes = read(notesFile, []);
      notes.push({ id: randomUUID(), at: new Date(now()).toISOString(), kind: 'briefing', text: String(text).slice(0, 4000) });
      write(notesFile, notes.slice(-20));
      write(receiptsFile, { ...read(receiptsFile, {}), briefing: { date: local.date, status: 'done', at: new Date(now()).toISOString() } });
      return 'done';
    } catch {
      write(receiptsFile, { ...read(receiptsFile, {}), briefing: { date: local.date, status: 'failed', at: new Date(now()).toISOString() } });
      return 'failed';
    } finally {
      running = false;
    }
  }
  let timer = null;
  return {
    tick,
    start(everyMs = 30000) {
      timer ??= setInterval(() => void tick(), everyMs);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    receipt: () => read(receiptsFile, {}).briefing ?? null,
    // Notifications newer than `after` (an id), oldest first.
    notifications(after) {
      const notes = read(notesFile, []);
      const i = after ? notes.findIndex((n) => n.id === after) : -1;
      return notes.slice(i + 1);
    },
  };
}
