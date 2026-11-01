'use client';
import { useState } from 'react';
import { LogOut, KeyRound, ArrowRight, LoaderCircle } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { accountRequest } from '@/lib/account-client';
import { THEMES, type Theme } from '@/lib/theme';

export default function AccountMenu({
  name,
  email,
  disabled,
  theme,
  onThemeChange,
  triggerLabel,
}: {
  name: string;
  email: string;
  disabled: boolean;
  theme: Theme;
  triggerLabel?: string;
  onThemeChange: (theme: Theme) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false),
    [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => Array.from(s)[0])
    .join('')
    .toUpperCase();
  async function signOut() {
    setBusy(true);
    setError('');
    try {
      await accountRequest('sign-out', {});
      window.location.assign('/welcome');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign out.');
      setBusy(false);
    }
  }
  async function changePassword(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    setError('');
    setMessage('');
    if (values.get('newPassword') !== values.get('confirmPassword')) {
      setError('Your new passwords don’t match.');
      return;
    }
    setBusy(true);
    try {
      await accountRequest('change-password', {
        currentPassword: values.get('currentPassword'),
        newPassword: values.get('newPassword'),
        revokeOtherSessions: true,
      });
      form.reset();
      setChanging(false);
      setMessage('Password updated. Other sessions have been signed out.');
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not update your password.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className={
          triggerLabel
            ? 'secondary ux-account-trigger'
            : 'avatar small account-avatar'
        }
        title="Your account"
        aria-label={`Open account for ${name}`}
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          setError('');
          setMessage('');
        }}
      >
        {triggerLabel || initials || 'G'}
      </button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) {
            setOpen(value);
            setChanging(false);
          }
        }}
      >
        <DialogContent className="editor-dialog account-dialog">
          <DialogHeader>
            <DialogTitle>Your little corner.</DialogTitle>
            <DialogDescription>Manage your Grove account.</DialogDescription>
          </DialogHeader>
          <div className="account-identity">
            <span className="account-monogram">
              {triggerLabel || initials || 'G'}
            </span>
            <div>
              <strong>{name}</strong>
              <p>{email}</p>
            </div>
          </div>
          <p className="account-help">
            Change your greeting name in Settings → Profile.
          </p>
          <fieldset className="theme-picker" aria-disabled={disabled || busy}>
            <legend>Appearance</legend>
            <p>Choose the mood of your space.</p>
            <div className="theme-options">
              {THEMES.map((option) => (
                <label key={option} data-palette={option}>
                  <input
                    type="radio"
                    name="theme"
                    value={option}
                    checked={theme === option}
                    onChange={() => {
                      if (disabled || busy) return;
                      setError('');
                      void onThemeChange(option).then((ok) => {
                        if (!ok)
                          setError(
                            'Your theme could not be saved. Please try again.',
                          );
                      });
                    }}
                  />
                  <span className="theme-swatch" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>
                    {option.charAt(0).toUpperCase() + option.slice(1)}
                  </span>
                  {option === 'grove' && <small>Original</small>}
                </label>
              ))}
            </div>
          </fieldset>
          {error && (
            <p className="account-error" role="alert">
              {error}
            </p>
          )}
          {message && <output className="account-success">{message}</output>}
          {changing ? (
            <form className="account-form" onSubmit={changePassword}>
              <label>
                Current password
                <input
                  type="password"
                  name="currentPassword"
                  autoComplete="current-password"
                  maxLength={128}
                  required
                  disabled={busy}
                />
              </label>
              <label>
                New password
                <input
                  type="password"
                  name="newPassword"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  placeholder="At least 12 characters"
                  required
                  disabled={busy}
                />
              </label>
              <label>
                Confirm new password
                <input
                  type="password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                  disabled={busy}
                />
              </label>
              <button className="account-submit" disabled={busy}>
                {busy ? (
                  <LoaderCircle size={16} className="spinning" />
                ) : (
                  'Update password'
                )}
                <ArrowRight size={16} />
              </button>
              <button
                type="button"
                className="account-cancel"
                disabled={busy}
                onClick={() => setChanging(false)}
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="account-actions">
              <button
                disabled={busy}
                onClick={() => {
                  setChanging(true);
                  setMessage('');
                }}
              >
                <KeyRound size={17} />
                Change password
                <ArrowRight size={16} />
              </button>
              <button disabled={busy || disabled} onClick={signOut}>
                <LogOut size={17} />
                {busy ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
