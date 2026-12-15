import React, { useRef, useState, useEffect } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useLanguage } from '../context/LanguageContext';

export function ConceptAccount({ client, signedIn, open, setOpen, unavailable, retry, onSignOut }: {
  client: SupabaseClient | null; signedIn: boolean; open: boolean; setOpen: (open: boolean) => void;
  unavailable: boolean; retry: () => void; onSignOut: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const email = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { setMessage(''); if (open && !signedIn) email.current?.focus(); }, [open, signedIn]);
  useEffect(() => {
    if (message && !signedIn) email.current?.focus();
  }, [message, signedIn]);
  return <section id="concept-account" aria-label={t.conceptAccount} className="mx-auto max-w-4xl px-4 py-4">
    <div className="rounded-xl border border-slate-700 p-4 space-y-3 text-sm">
      <p>{signedIn ? t.conceptSignedIn : t.conceptAccountNotice}</p>
      <span role="status" className="sr-only">{loading ? (open ? t.authSigningIn : t.authSigningOut) : ''}</span>
      {unavailable ? <><p role="alert">{t.auth_unavailable}</p><button type="button" onClick={retry}>{t.authRetry}</button></> :
        !client ? <p role="status">{t.authLoading}</p> : signedIn ?
        <button type="button" disabled={loading} className="rounded-lg border border-slate-600 px-4 py-2 focus-visible:outline-sky-400" onClick={async () => {
          if (busy.current) return; busy.current = true; setLoading(true); setMessage('');
          try { await onSignOut(); } catch { setMessage(t.auth_unavailable); }
          finally { busy.current = false; setLoading(false); }
        }}>{t.authSignOut}</button> :
        <button type="button" disabled={loading} aria-expanded={open} aria-controls="concept-sign-in" className="rounded-lg border border-slate-600 px-4 py-2 focus-visible:outline-sky-400" onClick={() => setOpen(!open)}>{t.authSignIn}</button>}
      {open && !signedIn && client && <form id="concept-sign-in" className="flex flex-col gap-3" onSubmit={async event => {
        event.preventDefault(); if (busy.current) return;
        const form: HTMLFormElement = event.currentTarget;
        const fields = new FormData(form);
        busy.current = true; setLoading(true); setMessage('');
        try {
          const { error } = await client.auth.signInWithPassword({ email: String(fields.get('email') || '').trim(), password: String(fields.get('password') || '') });
          if (error) setMessage(error.status && error.status < 500 ? t.authSignInFailed : t.auth_unavailable);
          else setOpen(false);
        } catch { setMessage(t.auth_unavailable); }
        finally {
          const password = form.querySelector<HTMLInputElement>('input[type=password]');
          if (password) password.value = '';
          busy.current = false; setLoading(false);
        }
      }}>
        <label>{t.authEmail}<input ref={email} name="email" type="email" autoComplete="username" required maxLength={254} className="block w-full rounded bg-slate-950 p-3" /></label>
        <label>{t.authPassword}<input name="password" type="password" autoComplete="current-password" required maxLength={1024} className="block w-full rounded bg-slate-950 p-3" /></label>
        <button type="submit" disabled={loading} className="rounded-lg bg-rose-600 px-4 py-2 disabled:opacity-50">{loading ? t.authSigningIn : t.authSignIn}</button>
        <p className="text-xs text-slate-400">{t.authExistingAccount}</p>
      </form>}
      {message && <p role="alert">{message}</p>}
    </div>
  </section>;
}
