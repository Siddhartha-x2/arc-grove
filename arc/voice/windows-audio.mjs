// Windows push-to-talk capture and global shortcut for ARC's voice client.
// A small C# helper compiled by Windows PowerShell's built-in Add-Type (nothing
// installed). The microphone is open only between "start" and "stop" (max 30 s);
// audio stays in memory and is returned as 16 kHz mono 16-bit PCM. The shortcut
// mode registers exactly one combination (Ctrl+Alt+Space or a fallback) with RegisterHotKey;
// it is not a keyboard hook and sees no other keys.
import path from 'node:path';
import { spawn } from 'node:child_process';

const CSHARP = String.raw`
using System; using System.IO; using System.Threading; using System.Runtime.InteropServices;
public static class ArcAudio {
  [StructLayout(LayoutKind.Sequential)] public struct WAVEFORMATEX { public ushort wFormatTag; public ushort nChannels; public uint nSamplesPerSec; public uint nAvgBytesPerSec; public ushort nBlockAlign; public ushort wBitsPerSample; public ushort cbSize; }
  [StructLayout(LayoutKind.Sequential)] public struct WAVEHDR { public IntPtr lpData; public uint dwBufferLength; public uint dwBytesRecorded; public IntPtr dwUser; public uint dwFlags; public uint dwLoops; public IntPtr lpNext; public IntPtr reserved; }
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
  [DllImport("winmm.dll")] static extern int waveInOpen(out IntPtr h, int dev, ref WAVEFORMATEX f, IntPtr cb, IntPtr inst, int flags);
  [DllImport("winmm.dll")] static extern int waveInPrepareHeader(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInUnprepareHeader(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInAddBuffer(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInStart(IntPtr h);
  [DllImport("winmm.dll")] static extern int waveInReset(IntPtr h);
  [DllImport("winmm.dll")] static extern int waveInClose(IntPtr h);
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint msg, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  static volatile bool stop = false;
  public static string Record(int maxMs) {
    var f = new WAVEFORMATEX { wFormatTag = 1, nChannels = 1, nSamplesPerSec = 16000, nAvgBytesPerSec = 32000, nBlockAlign = 2, wBitsPerSample = 16, cbSize = 0 };
    IntPtr h;
    if (waveInOpen(out h, -1, ref f, IntPtr.Zero, IntPtr.Zero, 0) != 0) throw new Exception("No microphone is available.");
    int bytes = maxMs * 32;
    IntPtr data = Marshal.AllocHGlobal(bytes);
    var hdr = new WAVEHDR { lpData = data, dwBufferLength = (uint)bytes };
    int size = Marshal.SizeOf(typeof(WAVEHDR));
    IntPtr p = Marshal.AllocHGlobal(size);
    try {
      Marshal.StructureToPtr(hdr, p, false);
      waveInPrepareHeader(h, p, size); waveInAddBuffer(h, p, size);
      new Thread(() => { try { while (Console.In.ReadLine() != null) { stop = true; return; } stop = true; } catch { stop = true; } }) { IsBackground = true }.Start();
      waveInStart(h);
      Console.Out.WriteLine("recording"); Console.Out.Flush();
      var watch = System.Diagnostics.Stopwatch.StartNew();
      while (!stop && watch.ElapsedMilliseconds < maxMs) {
        if ((((WAVEHDR)Marshal.PtrToStructure(p, typeof(WAVEHDR))).dwFlags & 1) != 0) break;
        Thread.Sleep(20);
      }
      waveInReset(h);
      var done = (WAVEHDR)Marshal.PtrToStructure(p, typeof(WAVEHDR));
      var pcm = new byte[done.dwBytesRecorded];
      Marshal.Copy(data, pcm, 0, pcm.Length);
      waveInUnprepareHeader(h, p, size);
      return Convert.ToBase64String(pcm);
    } finally { waveInClose(h); Marshal.FreeHGlobal(p); Marshal.FreeHGlobal(data); }
  }
  public static void Hotkey(uint mods, uint vk) {
    if (!RegisterHotKey(IntPtr.Zero, 1, mods | 0x4000, vk)) throw new Exception("taken");
    uint thread = GetCurrentThreadId();
    new Thread(() => { try { while (Console.In.ReadLine() != null) { } } catch { } PostThreadMessage(thread, 0x0012, IntPtr.Zero, IntPtr.Zero); }) { IsBackground = true }.Start();
    Console.Out.WriteLine("ready"); Console.Out.Flush();
    MSG m;
    try { while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) if (m.message == 0x0312) { Console.Out.WriteLine("hotkey"); Console.Out.Flush(); } }
    finally { UnregisterHotKey(IntPtr.Zero, 1); }
  }
}`;
// Shortcuts tried in order; the first one free on this PC is used.
export const SHORTCUTS = {
  'ctrl+alt+space': [0x0001 | 0x0002, 0x20],
  'ctrl+alt+a': [0x0001 | 0x0002, 0x41],
  'ctrl+shift+space': [0x0002 | 0x0004, 0x20],
  'ctrl+alt+j': [0x0001 | 0x0002, 0x4a],
};
const script = (mode, maxMs, shortcut = 'ctrl+alt+space') => `
$ErrorActionPreference='Stop'
try {
Add-Type -TypeDefinition @'
${CSHARP}
'@
${mode === 'check' ? "[Console]::Out.WriteLine('ok')" : mode === 'record' ? `[Console]::Out.WriteLine('pcm:' + [ArcAudio]::Record(${maxMs}))` : `[ArcAudio]::Hotkey(${SHORTCUTS[shortcut][0]}, ${SHORTCUTS[shortcut][1]})`}
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
`;
const powershell = (mode, maxMs = 30000, shortcut) =>
  spawn(
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script(mode, maxMs, shortcut)],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
export function wavFromPcm(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
const collect = (child) =>
  new Promise((resolve, reject) => {
    let out = '',
      err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim() || 'Windows audio helper failed.'))));
  });
// Compiles the helper without opening the microphone or registering a shortcut.
export async function checkAudioHelper() {
  return (await collect(powershell('check'))).trim() === 'ok';
}
// Starts recording now; call stop() to finish. Resolves to a WAV buffer.
export function startRecording({ maxMs = 30000, onStarted = () => {} } = {}) {
  const child = powershell('record', Math.min(30000, Math.max(1000, maxMs)));
  child.stdout.on('data', (d) => String(d).includes('recording') && onStarted());
  const done = collect(child).then((out) => {
    const line = out.split(/\r?\n/).find((l) => l.startsWith('pcm:'));
    if (!line) throw new Error('No audio was captured.');
    return wavFromPcm(Buffer.from(line.slice(4), 'base64'));
  });
  return { stop: () => child.stdin.end('stop\n'), result: done, cancel: () => child.kill() };
}
// Registers one shortcut and emits onPress for each press until close().
export function listenHotkey(onPress, onError = () => {}, shortcut = 'ctrl+alt+space') {
  if (!SHORTCUTS[shortcut]) throw new Error('Unknown shortcut.');
  const child = powershell('hotkey', 30000, shortcut);
  let ready;
  const readyPromise = new Promise((r) => (ready = r));
  child.stdout.on('data', (d) => {
    for (const line of String(d).split(/\r?\n/)) {
      if (line === 'ready') ready(true);
      if (line === 'hotkey') onPress();
    }
  });
  let err = '';
  child.stderr.on('data', (d) => (err += d));
  child.once('exit', (code) => {
    ready(false);
    if (code) onError(new Error(err.trim() || 'Shortcut unavailable.'));
  });
  return { ready: readyPromise, close: () => child.stdin.end() };
}
// Tries the preferred shortcut, then the others; resolves the one in use or null.
export async function listenFirstFreeHotkey(onPress, preferred = 'ctrl+alt+space') {
  for (const name of [preferred, ...Object.keys(SHORTCUTS).filter((s) => s !== preferred)]) {
    const h = listenHotkey(onPress, () => {}, name);
    if (await h.ready) return { name, close: h.close };
  }
  return null;
}
