import type { TemplateManifest } from '../contracts/types';

const TEXT = {
  he: { same: 'יוצרים הזמנה כזאת בחינם', any: 'יוצרים הזמנה בחינם' },
  en: { same: 'Create one like this, free', any: 'Create an invitation, free' },
} as const;

/**
 * On the site's own demo invitations (never on a host's): the way from "how nice" to making one. It comes in
 * once the cover is open (ui/invitation.css `.demo-cta`), and not inside the site's phone or the gallery's
 * preview, which have buttons of their own. A free design leads to itself in the gallery, signing up on the
 * way; a premium one to the start, so nobody is promised it for free. Both languages are here and the page's
 * own shows: the language control switches in place.
 */
export function DemoCta({ template }: { template: Pick<TemplateManifest, 'id' | 'tier' | 'listed'> }) {
  const free = template.tier !== 'premium' && template.listed;
  const href = free
    ? `/signup?next=${encodeURIComponent(`/app/invitations/new?template=${template.id}`)}`
    : '/signup';
  return (
    <a className="demo-cta" href={href} data-testid="demo-cta">
      {(['he', 'en'] as const).map((l) => (
        <span key={l} data-l={l} lang={l}>
          {TEXT[l][free ? 'same' : 'any']}
        </span>
      ))}
    </a>
  );
}
