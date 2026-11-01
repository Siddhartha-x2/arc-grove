'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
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
      setMessage('Grove is installed. Startup remains optional.');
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
        install this site as an app. Availability depends on your browser. Grove
        opens DailyPilot after sign-in.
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
        Optional Windows startup: press Win+R, enter <code>shell:startup</code>,
        and place a shortcut to the installed Grove app there. If your browser
        offers “Launch at startup”, you can use that instead. Remove the
        shortcut or disable the option to undo it.
      </p>
      <p className="pilot-muted">
        Browser alternative: create a shortcut to{' '}
        <Link href="/?pilot=1">DailyPilot</Link> and place it in that folder.
        Grove needs an internet connection and a valid account session. It never
        installs startup entries or reads a briefing aloud automatically.
      </p>
    </details>
  );
}
