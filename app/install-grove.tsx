'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BriefingPreferences } from './briefing-voice';
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
export default function InstallGrove({ accountId }: { accountId: string }) {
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
        opens your Home briefing after sign-in.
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
        Optional Windows setup from your Grove project terminal: review
        WINDOWS_STARTUP.md, then run the command below. It asks for
        confirmation; this website cannot change your startup settings.
      </p>
      <code className="startup-command">
        .\scripts\windows-startup.ps1 -Action Enable -AutoConnect
      </code>
      <p className="pilot-muted">
        Add <code>-StartModel</code> only if you want the launcher to start LM
        Studio’s local server and load Qwen when needed. No administrator access
        is required.
      </p>
      <p className="pilot-muted">
        Use <code>-Action Diagnose</code>, <code>-Action Disable</code>,{' '}
        <code>-Action Stop</code> or <code>-Action Uninstall</code> with the
        same script. Disable other Grove/PWA startup entries before enabling
        this launcher.
      </p>
      <BriefingPreferences scope={accountId} />
      <p className="pilot-muted">
        A browser-only alternative is a shortcut to{' '}
        <Link href="/">Grove Home</Link> in your Windows Startup folder. Choose
        one startup method to avoid duplicate windows. Grove needs an internet
        connection and a valid account session. Startup and automatic voice are
        off until you explicitly enable them. The optional reconnect page stores
        no private planner data.
      </p>
    </details>
  );
}
