/**
 * The emails of send-auth-email, as plain functions (no Deno here: tests/unit/auth-email.test.ts reads
 * them too). Signing up and resetting a password get one button that signs the person in; the other
 * actions, which the site doesn't use today, keep the 6-digit code.
 */

export const SITE = 'https://rsvp.badooks.com';
const LOGO = 'https://event.badooks.com/badook-logo.png';

type Copy = { title: string; intro: string; subject: string };
type LinkCopy = Copy & { button: string; ignore: string };

const LINKS: Record<string, LinkCopy> = {
  signup: {
    title: 'עוד לחיצה אחת ואתם בפנים',
    intro: 'תודה שנרשמתם ל-Badook! לחצו על הכפתור כדי לאשר את כתובת המייל ולהיכנס ישר למערכת.',
    subject: 'אישור ההרשמה ל-Badook',
    button: 'אישור וכניסה למערכת',
    ignore: 'לא נרשמתם? אפשר להתעלם מהמייל הזה.',
  },
  recovery: {
    title: 'איפוס סיסמה',
    intro: 'קיבלנו בקשה לאיפוס הסיסמה. לחצו על הכפתור כדי להיכנס ולבחור סיסמה חדשה.',
    subject: 'איפוס הסיסמה ב-Badook',
    button: 'לבחירת סיסמה חדשה',
    ignore: 'לא ביקשתם לאפס סיסמה? אפשר להתעלם מהמייל הזה.',
  },
};

const CODES: Record<string, Copy> = {
  magiclink: {
    title: 'כניסה למערכת',
    intro: 'הזינו את הקוד הבא כדי להיכנס למערכת.',
    subject: 'קוד הכניסה שלך',
  },
  email_change: {
    title: 'אימות שינוי מייל',
    intro: 'הזינו את הקוד הבא כדי לאשר את שינוי כתובת המייל בחשבון.',
    subject: 'קוד לאימות שינוי מייל',
  },
  reauthentication: {
    title: 'אימות זהות',
    intro: 'הזינו את הקוד הבא כדי לאשר את הפעולה.',
    subject: 'קוד אימות',
  },
};

export type HookPayload = {
  user?: {
    email?: string;
    new_email?: string;
    user_metadata?: { full_name?: string | null; name?: string | null };
  };
  email_data?: {
    email_action_type?: string;
    token?: string;
    token_new?: string;
    token_hash?: string;
    redirect_to?: string;
    new_email?: string;
  };
};

export type Email = { to: string; subject: string; html: string; text: string };

function esc(s: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return s.replace(/[&<>"']/g, (c) => map[c]!);
}

/** The page the visitor was on the way to: only `next` is taken from the address Supabase was given. */
function nextOf(redirectTo: string | undefined): string | null {
  try {
    const next = new URL(redirectTo ?? '').searchParams.get('next');
    return next && /^\/(?![/\\])[^\s]*$/.test(next) ? next : null;
  } catch {
    return null;
  }
}

/** The button's address: always our own site, and nothing in it depends on the browser that asked. */
export function linkFor(type: string, tokenHash: string, redirectTo?: string): string {
  const query = new URLSearchParams({ token_hash: tokenHash, type });
  const next = type === 'signup' ? nextOf(redirectTo) : null;
  if (next) query.set('next', next);
  return `${SITE}/auth/confirm?${query}`;
}

/** What to send for one call of the hook; nothing for an action we don't know. */
export function emailsFor({ user, email_data: data }: HookPayload): Email[] {
  const action = data?.email_action_type ?? '';
  const name = user?.user_metadata?.full_name ?? user?.user_metadata?.name ?? null;
  const link = LINKS[action];
  if (link) {
    if (!user?.email) return [];
    // never "sent" without a way in: Supabase hears of the failure, and so does the visitor
    if (!data?.token_hash) throw new Error(`no token_hash for ${action}`);
    const href = linkFor(action, data.token_hash, data.redirect_to);
    return [
      {
        to: user.email,
        subject: link.subject,
        html: page(link, name, buttonHtml(link, href), esc(link.ignore)),
        text: `${link.intro}\n\n${link.button}:\n${href}\n\n${link.ignore}`,
      },
    ];
  }
  const copy = CODES[action];
  if (!copy) return [];
  const withCode = (to: string | undefined, code: string | undefined): Email[] =>
    to && code
      ? [
          {
            to,
            subject: `${copy.subject}: ${code} | Badook`,
            html: page(
              copy,
              name,
              codeHtml(code),
              'לא ביקשתם את הקוד? <strong>התעלמו ממייל זה.</strong><br/>אל תשתפו את הקוד עם אף אחד, גם לא עם צוות Badook.',
            ),
            text: `${copy.intro}\n\n${code}`,
          },
        ]
      : [];
  // secure email change: one code to the current address, one to the new one
  if (action === 'email_change')
    return [
      ...withCode(user?.email, data?.token),
      ...withCode(user?.new_email ?? data?.new_email, data?.token_new),
    ];
  return withCode(user?.email, data?.token);
}

function buttonHtml(copy: LinkCopy, href: string): string {
  return `<a href="${esc(href)}" style="display:inline-block;background:#c94a22;color:#ffffff;text-decoration:none;font-size:18px;font-weight:800;line-height:1.3;padding:16px 32px;border-radius:14px;">${copy.button}</a>
      <p style="margin:16px 0 0;font-size:12px;color:#6b7280;line-height:1.6;">הקישור עובד פעם אחת ולזמן קצר.<br/>הכפתור לא נפתח? <a href="${esc(href)}" style="color:#c94a22;">לחצו כאן</a></p>`;
}

function codeHtml(code: string): string {
  const digits = code
    .split('')
    .map(
      (d) =>
        `<span style="display:inline-block;width:40px;height:52px;line-height:52px;margin:0 3px;font-size:28px;font-weight:900;color:#111827;background:#ffffff;border:2px solid #E65D33;border-radius:10px;text-align:center;">${esc(d)}</span>`,
    )
    .join('');
  return `<div style="display:inline-block;background:#f9fafb;border:2px solid #e5e7eb;border-radius:16px;padding:18px 20px;"><div dir="ltr">${digits}</div></div>`;
}

function page(copy: Copy, name: string | null, action: string, note: string): string {
  const hello = name
    ? `<p style="margin:0 0 4px;font-size:15px;color:#111827;font-weight:700;">שלום ${esc(name)} 👋</p>`
    : '';
  return `<!DOCTYPE html>
<html dir="rtl" lang="he"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0f0f0;font-family:Arial,Helvetica,sans-serif;direction:rtl;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0f0f0;padding:32px 0;"><tr><td align="center">
  <table role="presentation" width="440" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.10);max-width:440px;width:100%;">
    <tr><td style="background:#ffffff;padding:24px 32px 16px;text-align:center;">
      <img src="${LOGO}" alt="Badook" width="130" style="display:block;margin:0 auto;" />
    </td></tr>
    <tr><td style="background:#c94a22;padding:22px 32px;text-align:center;">
      <h1 style="margin:0;color:#ffffff;font-size:22px;font-weight:800;">${copy.title}</h1>
    </td></tr>
    <tr><td style="padding:24px 32px 8px;text-align:center;">
      ${hello}
      <p style="margin:0;font-size:15px;color:#4b5563;line-height:1.6;">${copy.intro}</p>
    </td></tr>
    <tr><td style="padding:20px 32px 24px;text-align:center;">
      ${action}
    </td></tr>
    <tr><td style="padding:0 32px 24px;text-align:center;">
      <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.6;">${note}</p>
    </td></tr>
    <tr><td style="padding:14px 32px 18px;background:#f9fafb;border-top:1px solid #e5e7eb;text-align:center;">
      <p style="margin:0 0 3px;font-size:12px;color:#6b7280;">שאלות? <a href="mailto:office@badooks.com" style="color:#c94a22;text-decoration:none;">office@badooks.com</a></p>
      <p style="margin:0;font-size:11px;color:#6b7280;">&copy; Badook &nbsp;|&nbsp; <a href="${SITE}" style="color:#6b7280;text-decoration:none;">rsvp.badooks.com</a></p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}
