'use client';
import { useState } from 'react';
import type { ArcMemory } from '@/lib/arc-contract';
type Fact = ArcMemory['records'][number];
export type ArcMemorySave = (
  record: Fact | null,
  id: string,
) => Promise<boolean>;
export default function ArcMemoryEditor({
  memory,
  onSave,
  disabled,
}: {
  memory: ArcMemory;
  onSave: ArcMemorySave;
  disabled: boolean;
}) {
  const [id, setId] = useState(''),
    [text, setText] = useState(''),
    [kind, setKind] = useState<Fact['kind']>('goal'),
    [status, setStatus] = useState<Fact['status']>('confirmed'),
    [share, setShare] = useState(false),
    [source, setSource] = useState<'user' | 'chatgpt-summary'>('user'),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const reset = () => {
    setId('');
    setText('');
    setKind('goal');
    setStatus('confirmed');
    setShare(false);
    setSource('user');
  };
  const save = async () => {
    if (busy || disabled) return;
    setBusy(true);
    setMessage('');
    const at = new Date().toISOString(),
      key = id || crypto.randomUUID();
    try {
      const record: Fact = {
        id: key,
        text: text.trim(),
        kind,
        status,
        share,
        source: {
          kind: source,
          reference:
            source === 'chatgpt-summary'
              ? 'Explicitly reviewed user-provided summary'
              : 'Explicit user memory confirmation',
          importedAt: at,
        },
        updatedAt: at,
      };
      if (await onSave(record, key)) {
        setMessage('Memory saved to your Grove account.');
        reset();
      } else
        setMessage(
          'Memory was not saved. Check the connection or reload after a revision conflict.',
        );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Memory could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="arc-context">
      <summary>Saved ARC memory · {memory.records.length} records</summary>
      <p className="voice-privacy">
        Stored with your Grove account across restarts and devices. Private by
        default. Only shared, confirmed and relevant records can reach local
        ARC. Progress entered here is self-reported; verified completion comes
        from Grove’s task and study records.
      </p>
      <ul className="arc-memory-list">
        {memory.records.map((r) => (
          <li key={r.id}>
            <strong>{r.text}</strong>
            <p className="arc-source">
              {r.kind} · {r.status} ·{' '}
              {r.share ? 'share when relevant' : 'private'} · {r.source.kind} ·
              updated {new Date(r.updatedAt).toLocaleString()}
              <br />
              Source: {r.source.reference} · recorded{' '}
              {new Date(r.source.importedAt).toLocaleString()}
            </p>
            <button
              className="text-button"
              disabled={busy || disabled}
              onClick={() => {
                setId(r.id);
                setText(r.text);
                setKind(r.kind);
                setStatus(r.status);
                setShare(r.share === true);
                setSource(
                  r.source.kind === 'chatgpt-summary'
                    ? 'chatgpt-summary'
                    : 'user',
                );
              }}
            >
              Edit memory
            </button>
            <button
              className="text-button"
              disabled={busy || disabled}
              onClick={async () => {
                setBusy(true);
                try {
                  const ok = await onSave(null, r.id);
                  setMessage(
                    ok
                      ? 'Memory deleted. Prepare a fresh briefing to refresh ARC context.'
                      : 'Deletion was not saved. Reload before retrying.',
                  );
                  if (ok && id === r.id) reset();
                } catch {
                  setMessage('Deletion failed. Nothing was confirmed.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Delete memory
            </button>
          </li>
        ))}
      </ul>
      {!memory.records.length && (
        <p>No saved memories yet. Add one confirmed goal to begin.</p>
      )}
      <label>
        Memory text
        <textarea
          aria-label="ARC memory text"
          maxLength={240}
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <label>
        Category
        <select
          aria-label="ARC memory category"
          value={kind}
          onChange={(e) => setKind(e.target.value as Fact['kind'])}
        >
          {[
            'goal',
            'preference',
            'project',
            'milestone',
            'learning',
            'decision',
            'commitment',
            'context',
            'progress',
          ].map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </label>
      <label>
        Evidence status
        <select
          aria-label="ARC memory status"
          value={status}
          onChange={(e) => setStatus(e.target.value as Fact['status'])}
        >
          <option value="confirmed">Confirmed by me</option>
          <option value="inference">AI inference — unconfirmed</option>
          <option value="external">External claim — unconfirmed</option>
        </select>
      </label>
      {!id && (
        <label>
          Source
          <select
            aria-label="ARC memory source"
            value={source}
            onChange={(e) => setSource(e.target.value as typeof source)}
          >
            <option value="user">I entered this fact</option>
            <option value="chatgpt-summary">
              I reviewed and pasted a summary
            </option>
          </select>
        </label>
      )}
      <label>
        <input
          type="checkbox"
          aria-label="Share this memory with ARC"
          checked={share}
          onChange={(e) => setShare(e.target.checked)}
        />{' '}
        Allow local ARC to retrieve this record when relevant
      </label>
      <p className="voice-privacy">
        Save only a short fact or selected summary. No ChatGPT history is
        imported. An inference is never treated as verified progress.
      </p>
      <div className="voice-actions">
        <button
          className="primary"
          disabled={
            busy ||
            disabled ||
            !text.trim() ||
            (!id && memory.records.length >= 100)
          }
          onClick={() => void save()}
        >
          {id ? 'Save memory changes' : 'Save memory'}
        </button>
        {id && (
          <button className="text-button" disabled={busy} onClick={reset}>
            Cancel memory edit
          </button>
        )}
        <button
          className="text-button"
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob(
                [
                  JSON.stringify(
                    { exportedAt: new Date().toISOString(), memory },
                    null,
                    2,
                  ),
                ],
                { type: 'application/json' },
              ),
            );
            const a = document.createElement('a');
            a.href = url;
            a.download = 'arc-memory.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          Export my memory
        </button>
      </div>
      {message && <output>{message}</output>}
    </details>
  );
}
