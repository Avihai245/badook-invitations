'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { privacySignal } from '@/features/insights/client/beacon';
import { dirOf } from '@/features/invitations/contracts/types';
import { isLocale } from '@/features/invitations/lib/locales';
import { mediaAllowed, measureAllowed, readConsent, saveConsent, useConsent } from '@/features/site/consent';
import { asksFirst } from '@/features/site/region';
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

/**
 * Records a guest's page and says once that it uses cookies; where a permission is needed first
 * (site/region.ts), asks for it and records after a yes (GuestRecording.client.tsx).
 */
export function GuestNotice({ projectId, opened }: { projectId: string; opened: boolean }) {
  const consent = useConsent();
  const ask = asksFirst();
  const allowed = measureAllowed(consent, 'recording');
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

  if (quiet || !opened || (ask ? consent?.recording !== undefined : consent?.seen)) return null;
  const locale = isLocale(lang) ? lang : 'he';
  const t = GUEST_TEXT[locale];
  const media = () => mediaAllowed(readConsent());
  const choose = (recording: boolean) => saveConsent({ media: media(), recording });
  if (!ask)
    return (
      <section
        role="region"
        aria-label={t.label}
        dir={dirOf(locale)}
        data-testid="guest-recording"
        style={{ ...BOX, display: 'flex', alignItems: 'center', gap: 12, padding: '6px 14px', maxWidth: 420 }}
      >
        <p style={{ margin: 0, flex: 1, fontSize: 13 }}>
          {t.notice}{' '}
          <a href="/cookies" target="_blank" rel="noopener" style={{ color: '#7a5230', fontWeight: 600 }}>
            {t.more}
          </a>
        </p>
        <button
          type="button"
          onClick={() => saveConsent({ media: media(), seen: true })}
          style={{ ...BUTTON, padding: '0 10px', border: 0, background: 'transparent', color: '#1c1917' }}
        >
          {t.close}
        </button>
      </section>
    );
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
