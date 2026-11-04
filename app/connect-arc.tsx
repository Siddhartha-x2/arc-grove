'use client';
import { useEffect, useState } from 'react';
import { Copy, Download, KeyRound, Unplug } from 'lucide-react';
import type { ArcMemory } from '@/lib/arc-contract';

// Grove Settings: let the standalone ARC agent connect through Grove's
// connector API with permissions the owner chooses. The key is shown once.
const PERMISSIONS = [
  ['tasks:read', 'Read tasks', true],
  ['tasks:write', 'Create, change and complete tasks', true],
  ['tasks:delete', 'Delete tasks', false],
  ['schedule:read', 'Read your Grove Clock', true],
  ['schedule:write', 'Add and move Clock blocks', true],
  ['focus:read', 'Read focus sessions', true],
] as const;
type Status = { connected: boolean; scopes?: string[]; createdAt?: string };

export default function ConnectArc({
  disabled,
  memory,
}: {
  disabled: boolean;
  // Memory saved by the retired in-Grove prototype; export it into ARC.
  memory?: ArcMemory;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [chosen, setChosen] = useState<string[]>(
    PERMISSIONS.filter((p) => p[2]).map((p) => p[0]),
  );
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  useEffect(() => {
    let active = true;
    void fetch('/api/connector/token')
      .then((r) => (r.ok ? (r.json() as Promise<Status>) : null))
      .then((s) => {
        if (active && s) setStatus(s);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  async function request(method: 'POST' | 'DELETE') {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/connector/token', {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({ scopes: chosen }) } : {}),
      });
      const data = (await r.json()) as Status & { token?: string; error?: string };
      if (!r.ok) throw new Error(data.error || 'Grove could not update ARC access.');
      if (method === 'POST') setKey(data.token ?? '');
      else setKey('');
      setStatus(
        method === 'POST'
          ? { connected: true, scopes: data.scopes, createdAt: data.createdAt }
          : { connected: false },
      );
      setConfirmRevoke(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Grove could not update ARC access.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ux-setting connect-arc" aria-label="Connect ARC">
      <div>
        <span className="eyebrow">YOUR PERSONAL AGENT</span>
        <h2>Connect ARC</h2>
        <p>
          {status?.connected
            ? `ARC has ${status.scopes?.length ?? 0} Grove permission${status.scopes?.length === 1 ? '' : 's'} · key created ${status.createdAt?.slice(0, 10)}`
            : 'Let your ARC agent read and, with your confirmation, update Grove. Grove works the same without it.'}
        </p>
      </div>
      <div className="ux-setting-actions">
        <fieldset className="connect-arc-scopes" disabled={busy || disabled}>
          <legend className="sr-only">Permissions for ARC</legend>
          {PERMISSIONS.map(([scope, label]) => (
            <label key={scope}>
              <input
                type="checkbox"
                checked={chosen.includes(scope)}
                onChange={(e) =>
                  setChosen((c) =>
                    e.target.checked ? [...c, scope] : c.filter((x) => x !== scope),
                  )
                }
              />{' '}
              {label}
            </label>
          ))}
        </fieldset>
        <button
          className="secondary"
          disabled={busy || disabled || !chosen.length}
          onClick={() => void request('POST')}
        >
          <KeyRound size={15} /> {status?.connected ? 'Replace ARC key' : 'Create ARC key'}
        </button>
        {key && (
          <div className="connect-arc-key">
            <label>
              ARC key (shown once)
              <input readOnly value={key} onFocus={(e) => e.target.select()} />
            </label>
            <button
              className="text-button"
              onClick={() => void navigator.clipboard?.writeText(key)}
            >
              <Copy size={14} /> Copy
            </button>
            <small>
              In ARC run <code>node arc/cli.mjs connect-grove {typeof window !== 'undefined' ? window.location.origin : ''}</code> and paste
              the key when asked. Replacing or disconnecting stops the old key.
            </small>
          </div>
        )}
        {status?.connected &&
          (confirmRevoke ? (
            <button className="delete-button" disabled={busy} onClick={() => void request('DELETE')}>
              <Unplug size={15} /> Confirm disconnect
            </button>
          ) : (
            <button className="text-button" disabled={busy || disabled} onClick={() => setConfirmRevoke(true)}>
              <Unplug size={15} /> Disconnect ARC
            </button>
          ))}
        {!!memory?.records.length && (
          <div className="connect-arc-key">
            <button
              className="text-button"
              onClick={() => {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(
                  new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), memory }, null, 2)], {
                    type: 'application/json',
                  }),
                );
                a.download = 'arc-memory.json';
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              <Download size={14} /> Export {memory.records.length} saved ARC memor{memory.records.length === 1 ? 'y' : 'ies'}
            </button>
            <small>
              Saved by the earlier in-Grove ARC. Import it into ARC with{' '}
              <code>node arc/cli.mjs memory-import arc-memory.json</code>; you review each record. Grove keeps its copy.
            </small>
          </div>
        )}
        {error && <output className="startup-voice-error">{error}</output>}
      </div>
    </section>
  );
}
