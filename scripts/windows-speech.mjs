// One bounded native Windows TTS child, no shell, listener, microphone or text logs.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export function createWindowsSpeech({ silentTest = false } = {}) {
  let child = null;
  return {
    supported: process.platform === 'win32',
    get busy() {
      return !!child;
    },
    get workerPid() {
      return child?.pid;
    },
    close() {
      child?.kill();
    },
    async speak(text, volume, signal, onEvent) {
      if (process.platform !== 'win32')
        throw new Error('Windows voice requires your Windows companion.');
      if (child)
        throw new Error('Windows voice is already speaking. Stop it first.');
      signal.throwIfAborted();
      await new Promise((resolve, reject) => {
        const env = {
          SystemRoot: process.env.SystemRoot,
          WINDIR: process.env.WINDIR,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          USERPROFILE: process.env.USERPROFILE,
        };
        const worker = spawn(
          path.join(
            process.env.SystemRoot,
            'System32/WindowsPowerShell/v1.0/powershell.exe',
          ),
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-WindowStyle',
            'Hidden',
            '-File',
            fileURLToPath(new URL('./windows-speech.ps1', import.meta.url)),
            '-OwnerPid',
            String(process.pid),
            ...(silentTest ? ['-SilentTest'] : []),
          ],
          {
            windowsHide: true,
            shell: false,
            stdio: ['pipe', 'pipe', 'ignore'],
            env,
          },
        );
        child = worker;
        let pending = '',
          started = false,
          completed = false,
          failure;
        const cancel = () => {
          failure = new Error('Windows speech cancelled.');
          worker.kill();
        };
        const timer = setTimeout(cancel, 120000);
        signal.addEventListener('abort', cancel, { once: true });
        worker.stdout.setEncoding('utf8');
        worker.stdout.on('data', (chunk) => {
          pending += chunk;
          if (pending.length > 4000) return cancel();
          let split;
          while ((split = pending.indexOf('\n')) >= 0) {
            const line = pending.slice(0, split).trim();
            pending = pending.slice(split + 1);
            if (line === '{"event":"started"}' && !started) {
              started = true;
              onEvent('started');
            } else if (line === '{"event":"completed"}' && started)
              completed = true;
            else {
              failure = new Error(
                'Windows speech failed. Check installed voices and speakers.',
              );
              worker.kill();
            }
          }
        });
        worker.once('error', () => {
          failure = new Error(
            'Could not start Windows voice. Use Browser voice or text.',
          );
        });
        worker.stdin.on('error', () => {});
        worker.once('close', (code) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          if (child === worker) child = null;
          if (failure || code !== 0 || !completed || signal.aborted)
            reject(
              failure || new Error('Windows voice ended without completion.'),
            );
          else {
            onEvent('completed');
            resolve();
          }
        });
        worker.stdin.end(
          JSON.stringify({ text, volume: Math.round(volume * 100) }),
        );
        if (signal.aborted) cancel();
      });
    },
  };
}
