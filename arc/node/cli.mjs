// Text client for the running ARC service.
//   node arc/cli.mjs "what are my grove tasks?"
//   node arc/cli.mjs /today | confirm <id> | reject <id> | undo <receiptId> | status | memory
//   node arc/cli.mjs connect-grove https://grove.example   (token read from stdin)
//   node arc/cli.mjs disconnect-grove
import fs from 'node:fs';
import path from 'node:path';
import { defaultDataDir } from './service.mjs';

const at = process.argv.indexOf('--data-dir');
const dataDir = at >= 0 ? path.resolve(process.argv[at + 1]) : defaultDataDir();
const args = process.argv.slice(2).filter((_, i, a) => a[i - 1] !== '--data-dir' && a[i] !== '--data-dir');
let control;
try {
  control = JSON.parse(fs.readFileSync(path.join(dataDir, 'control.json'), 'utf8'));
} catch {
  console.error('ARC is not running. Start it with: node arc/service.mjs');
  process.exit(1);
}
const call = async (method, route, body) => {
  const r = await fetch(`http://127.0.0.1:${control.port}${route}`, {
    method,
    headers: { Authorization: `Bearer ${control.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return r.json();
};
const [command, value] = args;
function describeImport(b) {
  const lines = [`Import ${b.id} (${b.source}, ${b.status}): ${b.counts.accepted} accepted, ${b.counts.pending} pending, ${b.counts.skipped} skipped.`];
  for (const i of b.items) lines.push(`  ${i.n}. [${i.decision}] (${i.kind}${i.share ? '' : ', private'}) ${i.text}`);
  for (const s of b.skipped) lines.push(`  - skipped: ${s.text} (${s.reason})`);
  lines.push(`Review: import-accept ${b.id} <numbers|all> · import-skip ${b.id} <numbers> · import-edit ${b.id} <n> "text" · import-commit ${b.id}`);
  return lines.join('\n');
}
let out;
if (command === 'confirm' || command === 'reject') out = await call('POST', `/v1/proposals/${value}/${command}`);
else if (command === 'undo') out = await call('POST', `/v1/undo/${value}`);
else if (command === 'status') out = await call('GET', '/v1/status');
else if (command === 'memory') out = await call('GET', '/v1/memory');
else if (command === 'connect-grove') {
  const token = fs.readFileSync(0, 'utf8').trim(); // stdin: never on the command line
  out = await call('POST', '/v1/connectors/grove', { baseUrl: value, token });
} else if (command === 'disconnect-grove') out = await call('DELETE', '/v1/connectors/grove');
else if (command === 'memory-import') {
  // Stage a Grove memory export (or {records:[...]}) for review; nothing is saved yet.
  out = await call('POST', '/v1/memory/import', { file: fs.readFileSync(path.resolve(value), 'utf8') });
  if (out.items) out.reply = describeImport(out);
} else if (command === 'import-review') {
  out = await call('GET', `/v1/memory/import/${value}`);
  if (out.items) out.reply = describeImport(out);
} else if (command === 'import-accept' || command === 'import-skip') {
  const decision = command === 'import-accept' ? 'accept' : 'skip';
  let batch = await call('GET', `/v1/memory/import/${value}`);
  const picks = args[2] === 'all' ? (batch.items ?? []).map((i) => i.n) : args.slice(2).map(Number);
  for (const n of picks) batch = await call('POST', `/v1/memory/import/${value}/items/${n}`, { decision });
  out = batch;
  if (out.items) out.reply = describeImport(out);
} else if (command === 'import-edit') {
  // import-edit <batch> <n> "new text": edit then accept one record.
  out = await call('POST', `/v1/memory/import/${value}/items/${args[2]}`, { decision: 'accept', text: args.slice(3).join(' ') });
  if (out.items) out.reply = describeImport(out);
} else if (command === 'import-commit') {
  out = await call('POST', `/v1/memory/import/${value}/commit`);
  if (out.saved !== undefined) out.reply = `Saved ${out.saved} record(s) to ARC memory. Undo: node arc/cli.mjs import-undo ${value}`;
} else if (command === 'import-undo') {
  out = await call('POST', `/v1/memory/import/${value}/undo`);
  if (out.removed !== undefined) out.reply = `Removed ${out.removed} imported record(s); kept ${out.kept} you edited since.`;
}
else if (command === 'connect-calendar') {
  // Prints Google's consent link; open it yourself. Read-only scope only.
  out = await call('POST', '/v1/connectors/google-calendar/connect');
  if (out.authorizationUrl) out.reply = `Open this link to allow read-only Calendar access (${out.scope}):
${out.authorizationUrl}`;
} else if (command === 'disconnect-calendar') out = await call('DELETE', '/v1/connectors/google-calendar');
// Lists only you manage: apps ARC may open, folders it may read, repos it may read.
else if (command === 'notifications') {
  const n = await call('GET', '/v1/notifications');
  out = { reply: n.notifications.map((x) => `${x.at.slice(0, 16)} ${x.kind}: ${x.text}`).join('\n') || 'No notifications.' };
} else if (command === 'apps') out = { reply: (await call('GET', '/v1/apps')).map((a) => `${a.name}: ${a.path}`).join('\n') || 'No apps available.' };
else if (command === 'app-add') out = await call('POST', '/v1/apps', { name: value, path: args[2] });
else if (command === 'app-remove') out = await call('DELETE', '/v1/apps', { name: value });
else if (command === 'folders') out = { reply: (await call('GET', '/v1/folders')).join('\n') || 'No folders shared.' };
else if (command === 'files-allow') out = await call('POST', '/v1/folders', { path: path.resolve(value) });
else if (command === 'files-deny') out = await call('DELETE', '/v1/folders', { path: path.resolve(value) });
else if (command === 'github-add') out = await call('POST', '/v1/github/repos', { repo: value });
else if (command === 'github-remove') out = await call('DELETE', '/v1/github/repos', { repo: value });
else if (command === 'github-token') out = await call('POST', '/v1/github/token', { token: fs.readFileSync(0, 'utf8').trim() }); // stdin only
else if (command === 'github-token-remove') out = await call('DELETE', '/v1/github/token');
else {
  // Keep one conversation per CLI profile so follow-ups have context.
  const convFile = path.join(dataDir, 'cli-conversation.json');
  let conversationId;
  try {
    conversationId = JSON.parse(fs.readFileSync(convFile, 'utf8')).id;
  } catch {}
  out = await call('POST', '/v1/message', { text: args.join(' '), conversationId });
  if (out.conversationId) fs.writeFileSync(convFile, JSON.stringify({ id: out.conversationId }), { mode: 0o600 });
}
console.log(out.reply ?? JSON.stringify(out, null, 2));
if (out.proposal) console.log(`Proposal ${out.proposal.id}: node arc/cli.mjs confirm ${out.proposal.id}  (or reject)`);
if (out.receiptId) console.log(`Undo: node arc/cli.mjs undo ${out.receiptId}`);
