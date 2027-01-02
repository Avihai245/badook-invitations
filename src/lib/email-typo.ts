/**
 * A mistyped mail provider ("gamil.com", "jiml.com", "gmail.con"): the confirmation email can never
 * arrive, and the visitor waits for it for good. Only a suggestion — the address they typed still works.
 */

const PROVIDERS = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'walla.co.il'];

/** Real providers a letter or two away from a popular one: never "corrected". */
const REAL = new Set([
  ...PROVIDERS,
  'mail.com',
  'email.com',
  'ymail.com',
  'gmx.com',
  'googlemail.com',
  'hotmail.co.il',
  'hotmail.co.uk',
  'hotmail.fr',
  'outlook.co.il',
  'outlook.fr',
  'outlook.de',
  'yahoo.co.il',
  'yahoo.co.uk',
  'yahoo.fr',
  'walla.com',
  'cloud.com',
]);

/** Ways Hebrew speakers spell Gmail that are more than a slip of one letter. */
const GMAIL = /^(g|j|gi|ji)(mail|mial|mil|mali|mel|meil|imail|iml|ml|amil|maill|mai|mal)$/;

/** Letters added, dropped, replaced or swapped with their neighbor between two words. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)),
  );
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      d[i]![j] = Math.min(
        d[i - 1]![j]! + 1,
        d[i]![j - 1]! + 1,
        d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
        swap ? d[i - 2]![j - 2]! + 1 : Infinity,
      );
    }
  return d[a.length]![b.length]!;
}

/** The address they most likely meant, or null when what they typed looks right. */
export function suggestEmail(email: string): string | null {
  const at = email.trim().lastIndexOf('@');
  if (at < 1) return null;
  const user = email.trim().slice(0, at);
  const domain = email
    .trim()
    .slice(at + 1)
    .toLowerCase();
  if (!domain || REAL.has(domain)) return null;
  const [name = '', ...rest] = domain.split('.');
  // "gmail.co.il" too: Gmail has one address everywhere
  if (name === 'gmail' || (GMAIL.test(name) && /^(co?m?|con|cim|cpm|co\.il)$/.test(rest.join('.'))))
    return `${user}@gmail.com`;
  const close = PROVIDERS.find((p) => distance(domain, p) === 1);
  return close ? `${user}@${close}` : null;
}
