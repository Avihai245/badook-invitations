'use client';

import { useTransition } from 'react';
import { Segmented } from '@/components/app/Segmented';
import { otherLanguagePath } from '@/features/guide/paths';
import type { UiLocale } from '@/lib/i18n/app';
import { useUi } from '@/lib/i18n/client';
import { setUiLocale } from './ui-locale';

/** עב | EN — switches the host-app UI language (not an invitation's languages). */
export function UiLanguageToggle({ className }: { className?: string }) {
  const { locale, t } = useUi();
  const [pending, start] = useTransition();
  return (
    <Segmented<UiLocale>
      className={className}
      label={t.shell.uiLanguage}
      value={locale}
      disabled={pending}
      options={[
        // each language's name in that language, said by a screen reader in its own voice
        { value: 'he', label: 'עב', ariaLabel: t.common.hebrew, lang: 'he' },
        { value: 'en', label: 'EN', ariaLabel: t.common.english, lang: 'en' },
      ]}
      onValueChange={(value) =>
        start(async () => {
          await setUiLocale(value);
          // a full load: the other language's dictionary is its own chunk (lib/i18n/provider-lazy),
          // and the page turns around (rtl ↔ ltr) — a soft refresh would blank it while that loads
          // (the home page and the guides are one static page per language: the other language is their
          // other address)
          const other = otherLanguagePath(window.location.pathname, value);
          if (other) window.location.assign(other + window.location.hash);
          else window.location.reload();
        })
      }
    />
  );
}
