# Session recordings (Microsoft Clarity)

Recordings and heatmaps of how the site, the host's app and guests' pages are used. Code:
`src/features/recording`. Clarity project: **Badook RSVP** (`100wkbw1qjt`).

## How it works

- Nothing loads until the visitor allows it: in the cookie notice (public site, sign-in, the app), or in the
  short notice on guests' pages, in the page's language, once the cover is open. Off under Global Privacy
  Control or Do Not Track. Taking the permission back reloads the page without it.
- Everything else is recorded: the public site, the app, invitations, the way and table pages, the gallery,
  the album and the entrance station. Never recorded (`privacy.ts`): the admin console, gift and draft-review
  links, `/auth/*`, the venue's screen, previews on their own.
- Every recording carries the tags `area` (`site`, `app`, `invitation`, `event`) and `language`, for filters.

## What is hidden

- `data-clarity-mask="true"` is on every `<body>`, so texts and pictures never leave the browser. Only parts
  with no one's details carry `data-clarity-unmask="true"`: the public pages, sign-in, the menus, the plans.
  **Never put it around anything that can show a name, a phone number, an email or a host's content.** What is
  typed into a field is always hidden.
- Addresses aren't covered by masking. `privacy.ts` lists the parameters that are removed (`?g=`, `?t=`, `?a=`…),
  and the same list is set in Clarity (Settings › Masking › Mask query parameters). `recorder.ts` also cleans the
  previous page's address and clicked links (phones, WhatsApp, personal links). A new secret parameter goes in both.
- Not hidden: the page's title and path, which can carry the hosts' names. The cookie policy says so.

## Settings in Clarity

Masking: Strict. Mask query parameters: the list of `privacy.ts`. Cookies: on. Bot detection: on.

## Turning it on and off

It needs `INVITES_CLARITY_ID` and `INVITES_CLARITY_EFFECTIVE` (`YYYY-MM-DD`, the day the policies that
disclose it take effect). `amplify.yml` sets them for the production branch, so **merging to `main` turns it
on there**. From then on the cookie notice asks (also those who already chose), and `/cookies` and `/privacy`
say what is recorded (`features/legal/recording.ts`). To turn it off, set `INVITES_CLARITY_ID=off` in the
Amplify console and redeploy.
