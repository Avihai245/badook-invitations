# Marketing measurement (Google Tag Manager, the Meta pixel and Google Analytics)

Off by default. When it is on, the public site tells Google Tag Manager which steps a visitor took, so that
campaigns can be measured. Code: `src/features/marketing`.

## How it works

- The site only loads the container and pushes events to the data layer. **The Meta pixel is a tag in Tag
  Manager and is never called from this code**; adding it here too would count everything twice.
- It runs from the first moment, whatever is done with the cookie notice, which only says that the site uses
  cookies (decided by the owner, 2026-12-30). Off under Global Privacy Control or Do Not Track.
- Visitors in the EEA, the United Kingdom and Switzerland are asked first, and nothing loads before a yes:
  Google requires a permission there. `features/site/region.ts` tells them by the device's time zone.
- It starts only on the pages of `paths.ts`: the public site, sign-up, sign-in, the events list, the design
  gallery and billing. Guests' pages and an event's own pages never start it. A page opened directly (an
  editor, say) keeps its events in memory and sends them if the visitor goes on to one of those pages.
- Events say what happened, never who: no names, emails, phones or guests.

## Events

Each push carries `inv_event_id` and `inv_params` (always `content_category: 'invitations'`).

| Data layer event         | When                                        | Parameters                          |
| ------------------------ | ------------------------------------------- | ----------------------------------- |
| `inv_page_view`          | a measured page is seen                     |                                     |
| `inv_view_pricing`       | the home page's prices come into view       | `content_name`                      |
| `inv_contact`            | the contact form is sent                    |                                     |
| `inv_sign_up`            | an account is opened                        | `method` (`email`, `google`)        |
| `inv_create_invitation`  | an invitation is made                       |                                     |
| `inv_publish_invitation` | an invitation is published, the first time  |                                     |
| `inv_begin_checkout`     | the payment page opens                      | `value`, `currency`, `content_name` |
| `inv_purchase`           | our record says the payment went through    | `value`, `currency`, `content_name` |

The container and the pixel are shared with the Badook portal, whose running campaigns optimize for the pixel's
`Lead` event. So Meta receives the site's events under names of their own (`InvPageView`, `InvSignUp`,
`InvPurchase` …), never a standard event, and the site must never push `generate_lead`, which the portal's
tags listen for.

## Google Analytics

`src/features/marketing/analytics.ts`, for the same visitors, when `INVITES_GA_ID` (`G-…`) is set too. The
production stream is `G-GX30JS6KTB`, in the property "Badook RSVP" (571976026) of its own Google Analytics account "Badook RSVP" (422247718), which holds nothing else.

- It is loaded directly, with a queue of its own (`gaLayer`), **not through the container**: that one is shared
  with the portal. Don't add a tag for it there, or everything is counted twice.
- It counts pages of the public site and the host's app, not guests' pages nor those `recording/privacy.ts` never
  records. Event ids become `:id`, only campaign parameters are kept of the query, and the page's path stands
  in for its title.
- The events above arrive without the `inv_` prefix: `view_pricing`, `contact`, `sign_up`,
  `create_invitation`, `publish_invitation`, `begin_checkout`, `purchase` (with `transaction_id` and `items`).
- **Keep off in Google's settings** (they scan pages or send raw addresses): enhanced measurement, automatic
  event detection and, above all, user-provided data, which looks for emails and phone numbers on the page.

## Turning it on

It needs both `INVITES_GTM_ID` (`GTM-…`) and `INVITES_MARKETING_EFFECTIVE` (`YYYY-MM-DD`, the day the policies
that disclose it take effect), and stays off unless both are valid. `amplify.yml` sets them for the production
branch, so **merging this to `main` turns it on there**; every other branch and local run stays off. Publish the
site's tags in the container first, limited to this site's hostname.

From then on the cookie notice says so, and `/cookies` and
`/privacy` say what is used (`features/legal/marketing.ts`). The policies' versioned texts say there are no
advertising cookies, which is why the two always go together. Have the wording approved first.

To turn it off, set `INVITES_GTM_ID=off` in the Amplify console and redeploy.

Never add session recording through the container: recordings have a setup of their own that hides guests'
details ([session-recording.md](session-recording.md)).
