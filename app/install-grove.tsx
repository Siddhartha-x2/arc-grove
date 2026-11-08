'use client';
import { useEffect, useState } from 'react';
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
export default function InstallGrove() {
  const [install, setInstall] = useState<InstallPrompt | null>(null),
    [message, setMessage] = useState('');
  useEffect(() => {
    const ready = (e: Event) => {
      e.preventDefault();
      setInstall(e as InstallPrompt);
    };
    const installed = () => {
      setInstall(null);
      setMessage('Grove is installed.');
    };
    window.addEventListener('beforeinstallprompt', ready);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', ready);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);
  return (
    <details className="pilot-install pilot-card">
      <summary>Keep Grove on your laptop</summary>
      <p className="pilot-muted">
        In Chrome or Edge, use the address bar’s install icon or browser menu →
        install this site as an app. Availability depends on your browser.
      </p>
      {install && (
        <button
          className="primary"
          onClick={async () => {
            try {
              await install.prompt();
              const choice = await install.userChoice;
              setMessage(
                choice.outcome === 'accepted'
                  ? 'Installation requested.'
                  : 'Installation dismissed. You can still use Grove in your browser.',
              );
            } catch {
              setMessage('Use your browser menu to install Grove.');
            }
            setInstall(null);
          }}
        >
          Install Grove
        </button>
      )}
      {message && <output>{message}</output>}
      <p className="pilot-muted">
        Grove opens when you open it; it doesn’t start with Windows. Your
        laptop assistant, ARC, reaches Grove through Settings → Connect ARC and
        doesn’t need this page open.
      </p>
    </details>
  );
}
