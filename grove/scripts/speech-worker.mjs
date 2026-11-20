// Short-lived IPC guardian, not another companion or service. If its parent
// companion crashes, IPC disconnect kills the owned native worker before exit.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../.local-speech/', import.meta.url));
const [executable, model] = process.argv.slice(2);
const within = (file) =>
  typeof file === 'string' &&
  path.isAbsolute(file) &&
  !path.isAbsolute(path.relative(root, file)) &&
  !path.relative(root, file).startsWith('..');
if (
  !process.connected ||
  !within(executable) ||
  !within(model) ||
  path.basename(executable) !== 'whisper-cli.exe' ||
  path.basename(model) !== 'ggml-base.en-q5_1.bin'
)
  process.exit(1);
// An output stem enables the live stdout callback for stdin on Windows.
// No --output-* flags: no file is created (the '-' output target uses CON).
const child = spawn(
  executable,
  [
    '-m',
    model,
    '-f',
    '-',
    '-of',
    'grove-memory-only',
    '-ng',
    '-t',
    '4',
    '-l',
    'en',
    '-np',
    '-nt',
    '-nf',
  ],
  {
    windowsHide: true,
    shell: false,
    stdio: ['pipe', 'pipe', 'ignore'],
  },
);
let stopping = false,
  finished = false,
  output = '';
const stop = () => {
  if (!finished) {
    stopping = true;
    child.kill();
  }
};
process.on('disconnect', stop);
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('uncaughtException', stop);
process.stdin.on('error', stop);
process.stdout.on('error', stop);
child.stdin.on('error', () => {});
child.stdout.on('data', (data) => {
  output += data.toString('utf8');
  if (output.length > 4000) stop();
});
child.once('error', stop);
child.once('close', (code) => {
  finished = true;
  const done = () => {
    process.exitCode = stopping || code !== 0 ? 1 : 0;
    process.stdin.destroy();
    if (process.connected) process.disconnect();
  };
  if (stopping || code !== 0) done();
  else process.stdout.write(output, done);
});
process.stdin.pipe(child.stdin);
