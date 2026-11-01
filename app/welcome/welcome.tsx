'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Eye,
  EyeOff,
  Sprout,
  LockKeyhole,
  LoaderCircle,
} from 'lucide-react';
import { accountRequest } from '@/lib/account-client';

export default function Welcome({
  canLinkPlanner,
}: {
  canLinkPlanner: boolean;
}) {
  const [mode, setMode] = useState<'signin' | 'signup'>(
    canLinkPlanner ? 'signup' : 'signin',
  );
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [linkPlanner, setLinkPlanner] = useState(canLinkPlanner);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setHydrated(true));
  }, []);
  const signup = mode === 'signup';

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (key: string) => {
      const value = form.get(key);
      return typeof value === 'string' ? value : '';
    };
    setError('');
    setBusy(true);
    try {
      await accountRequest(signup ? 'sign-up/email' : 'sign-in/email', {
        email: field('email').trim(),
        password: field('password'),
        ...(signup ? { name: field('name').trim() } : {}),
      });
      setSignedIn(true);
      if (canLinkPlanner && linkPlanner) {
        const response = await fetch('/api/account/link', { method: 'POST' });
        const data = (await response.json()) as { error?: string };
        if (!response.ok)
          throw new Error(
            data.error ||
              'Your account is ready, but your existing planner could not be linked.',
          );
      }
      window.location.assign('/?pilot=1');
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Something went wrong. Please try again.',
      );
      setBusy(false);
    }
  }
  return (
    <main className="welcome-shell">
      <header className="welcome-header">
        <Link href="/" className="welcome-brand" aria-label="Grove home">
          <Sprout size={24} />
          <span>
            grove<span>.</span>
          </span>
        </Link>
        <span className="welcome-edition">A SPACE TO GROW</span>
      </header>
      <div className="welcome-layout">
        <section className="welcome-story" aria-label="Your study space">
          <span className="welcome-kicker">
            <span /> YOUR TIME. YOUR PACE.
          </span>
          <h1>
            A little focus.
            <br />A little{' '}
            <em>
              room
              <br className="welcome-break" /> to grow.
            </em>
          </h1>
          <p>
            Your day, your plans, your small wins.
            <br />
            Come in. Make this space yours.
          </p>
          <div className="welcome-orbit" aria-hidden="true">
            <div className="orbit-dial">
              <div className="orbit-inner" />
              <span className="orbit-hand one" />
              <span className="orbit-hand two" />
              <i />
            </div>
            <span className="orbit-caption">EVERY LITTLE MOMENT COUNTS</span>
          </div>
        </section>
        <section className="welcome-card" aria-labelledby="account-heading">
          <div className="welcome-card-top">
            <span>YOUR PERSONAL STUDY SPACE</span>
            <Sprout size={20} />
          </div>
          <h2 id="account-heading">
            {signup ? 'Hello, you.' : 'Welcome back.'}
          </h2>
          <p>
            {signup
              ? 'Let’s put a name to your next chapter.'
              : 'Pick up where you left off.'}
          </p>
          <fieldset className="account-tabs" aria-label="Account action">
            <button
              type="button"
              aria-pressed={!signup}
              disabled={busy || signedIn}
              onClick={() => {
                setMode('signin');
                setError('');
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              aria-pressed={signup}
              disabled={busy || signedIn}
              onClick={() => {
                setMode('signup');
                setError('');
              }}
            >
              Create account
            </button>
          </fieldset>
          <form
            method="post"
            className="account-form"
            onSubmit={submit}
            key={mode}
          >
            {signup && (
              <label>
                What should we call you?
                <input
                  name="name"
                  type="text"
                  autoComplete="name"
                  placeholder="Your name"
                  maxLength={60}
                  required
                  disabled={busy || signedIn}
                />
              </label>
            )}
            <label>
              Email address
              <input
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                maxLength={254}
                required
                disabled={busy || signedIn}
              />
            </label>
            <label>
              Password
              <span className="password-field">
                <input
                  name="password"
                  type={visible ? 'text' : 'password'}
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  placeholder={
                    signup ? 'At least 12 characters' : 'Your password'
                  }
                  minLength={signup ? 12 : 1}
                  maxLength={128}
                  required
                  disabled={busy || signedIn}
                />
                <button
                  type="button"
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  aria-pressed={visible}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>
            {canLinkPlanner && (
              <label className="account-link-choice">
                <input
                  type="checkbox"
                  checked={linkPlanner}
                  onChange={(e) => setLinkPlanner(e.target.checked)}
                  disabled={busy || signedIn}
                />
                <span>
                  Bring my existing Grove planner
                  <br />
                  <small>Keep your tasks, study records and clock plans.</small>
                </span>
              </label>
            )}
            {error && (
              <p className="account-error" role="alert">
                {error}
              </p>
            )}
            {signedIn && error ? (
              <button
                type="button"
                className="account-submit"
                onClick={() => window.location.assign('/')}
              >
                Continue to my account
                <ArrowUpRight size={18} />
              </button>
            ) : (
              <button
                className="account-submit"
                type="submit"
                disabled={busy || !hydrated}
              >
                {busy ? (
                  <>
                    <LoaderCircle size={18} className="spinning" />
                    Opening your space…
                  </>
                ) : (
                  <>
                    {signup ? 'Make it mine' : 'Step into your space'}
                    <ArrowUpRight size={18} />
                  </>
                )}
              </button>
            )}
            {signup && (
              <p className="account-help">
                Save your password somewhere safe. Email password recovery isn’t
                available yet.
              </p>
            )}
          </form>
          <div className="account-private">
            <LockKeyhole size={13} />
            <span>Your planner belongs to your account.</span>
          </div>
        </section>
      </div>
      <footer className="welcome-footer">
        <span>A little structure. More space.</span>
        <span>GROVE / STUDY AT YOUR OWN PACE</span>
      </footer>
    </main>
  );
}
