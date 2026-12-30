'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { privacySignal } from '@/features/insights/client/beacon';
import { dirOf } from '@/features/invitations/contracts/types';
import { isLocale } from '@/features/invitations/lib/locales';
import { mediaAllowed, readConsent, saveConsent, useConsent } from '@/features/site/consent';
import { GUEST_TEXT } from './guest-text';

// its own colors and sizes: it sits on invitations of every design, and on pages with other stylesheets
const BOX: CSSProperties = {
  position: 'fixed',
  insetInline: 12,
  bottom: 'calc(12px + env(safe-area-inset-bottom))',
  zIndex: 2000,
  maxWidth: 520,
  marginInline: 'auto',
  padding: '14px 16px',
  borderRadius: 16,
  background: '#fff',
  color: '#1c1917',
  border: '1px solid #e7e5e4',
  boxShadow: '0 20px 50px -12px rgba(28,25,23,.4)',
  font: '400 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif',
  textAlign: 'start',
};
const BUTTON: CSSProperties = {
  minHeight: 44,
  padding: '0 18px',
  borderRadius: 10,
  font: 'inherit',
  fontWeight: 600,
  cursor: 'pointer',
  border: '1px solid #1c1917',
};

/** Asks a guest once whether the page may be recorded; records after a yes (GuestRecording.client.tsx). */
export function GuestNotice({ projectId }: { projectId: string }) {
  const allowed = useConsent()?.recording;
  const [lang, setLang] = useState(() => document.documentElement.lang);
  const quiet = privacySignal();

  // an invitation in several languages switches in place
  useEffect(() => {
    const watch = new MutationObserver(() => setLang(document.documentElement.lang));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (!quiet && allowed) void import('./recorder').then((r) => r.record(projectId));
  }, [allowed, quiet, projectId]);

  if (quiet || allowed !== undefined) return null;
  const locale = isLocale(lang) ? lang : 'he';
  const t = GUEST_TEXT[locale];
  const choose = (recording: boolean) => saveConsent({ media: mediaAllowed(readConsent()), recording });
  return (
    <section role="region" aria-label={t.label} dir={dirOf(locale)} data-testid="guest-recording" style={BOX}>
      <p style={{ margin: 0 }}>
        {t.body}{' '}
        <a href="/cookies" target="_blank" rel="noopener" style={{ color: '#7a5230', fontWeight: 600 }}>
          {t.more}
        </a>
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
        <button
          type="button"
          onClick={() => choose(true)}
          style={{ ...BUTTON, background: '#1c1917', color: '#fff' }}
        >
          {t.allow}
        </button>
        <button
          type="button"
          onClick={() => choose(false)}
          style={{ ...BUTTON, background: '#fff', color: '#1c1917' }}
        >
          {t.refuse}
        </button>
      </div>
    </section>
  );
}
