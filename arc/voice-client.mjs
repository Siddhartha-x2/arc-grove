// ARC voice client: a foreground console you start yourself (npm run arc:voice).
//   Enter or Space, or the global shortcut (Ctrl+Alt+Space, else the first free
//   fallback; choose with --shortcut ctrl+alt+a): start / stop talking, or interrupt ARC
//   y / n: confirm or reject a proposed change      m: microphone on/off      q: quit
// No startup entry, no tray and no always-on listening: the microphone opens
// only while you are talking, and closing this window releases the shortcut.
import fs from 'node:fs';
import path from 'node:path';
import { defaultDataDir } from './service.mjs';
import { createVoiceSession, arcApi } from './voice/session.mjs';
import { startRecording, listenFirstFreeHotkey, SHORTCUTS } from './voice/windows-audio.mjs';

const at = process.argv.indexOf('--data-dir');
const dataDir = at >= 0 ? path.resolve(process.argv[at + 1]) : defaultDataDir();
let control;
try {
  control = JSON.parse(fs.readFileSync(path.join(dataDir, 'control.json'), 'utf8'));
} catch {
  console.error('ARC is not running. Start it with: npm run arc:start');
  process.exit(1);
}
const speak = !process.argv.includes('--no-speech');
const session = createVoiceSession({
  api: arcApi(control),
  recorder: { start: (o) => startRecording(o) },
  speak,
  io: {
    show: (line) => console.log(line),
    status: (s) => process.stdout.write(`\u001b]0;ARC voice — ${s}\u0007`),
  },
});
let hotkey = null;
if (!process.argv.includes('--no-hotkey')) {
  const s = process.argv.indexOf('--shortcut');
  const preferred = s >= 0 && SHORTCUTS[process.argv[s + 1]] ? process.argv[s + 1] : 'ctrl+alt+space';
  void listenFirstFreeHotkey(() => session.press(), preferred).then((h) => {
    hotkey = h;
    console.log(
      h
        ? `Shortcut ${h.name} works from any app while this window is open.`
        : 'Every ARC shortcut is taken by another app. Use Enter in this window.',
    );
  });
}
console.log(`ARC voice. Enter/Space: talk or stop · y/n: confirm/reject · m: mic on/off · q: quit${speak ? '' : ' · speech output off'}`);
const quit = () => {
  session.close();
  hotkey?.close();
  process.exit(0);
};
// Show (and speak, when idle) briefings the scheduler produced while this window is open.
let lastNote;
const notes = async (first) => {
  try {
    const r = await fetch(`http://127.0.0.1:${control.port}/v1/notifications${lastNote ? `?after=${lastNote}` : ''}`, { headers: { Authorization: `Bearer ${control.token}` } });
    const { notifications } = await r.json();
    for (const n of notifications) {
      lastNote = n.id;
      if (first) continue; // don't replay older ones at startup
      console.log(`ARC (${n.kind}): ${n.text}`);
      if (speak && session.state === 'idle') void arcApi(control).speak(n.text);
    }
  } catch {}
};
void notes(true);
setInterval(() => void notes(false), 30000).unref();
process.stdin.setRawMode?.(true);
process.stdin.resume();
process.stdin.setEncoding('utf8');
process.stdin.on('data', (k) => {
  if (k === '\u0003' || k === 'q') return quit();
  if (k === '\r' || k === '\n' || k === ' ') return void session.press();
  void session.key(k.toLowerCase());
});
