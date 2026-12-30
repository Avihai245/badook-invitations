/**
 * Google refuses to sign people in inside an Android WebView ("Error 403: disallowed_useragent"), which
 * is what Facebook's and Instagram's own browser is on Android: "Continue with Google" is a dead end
 * there. On iPhone the same apps do get through (docs/google-sign-in.md), so the button stays.
 */
export function googleBlockedIn(userAgent: string | null | undefined): boolean {
  const ua = userAgent ?? '';
  return /Android/i.test(ua) && /FBAN|FBAV|FB_IAB|Instagram/i.test(ua);
}
