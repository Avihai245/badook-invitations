# Committee record, round 2: the chat does the work

Three independent reviewers read the change behind [ANALYSIS-2.md](ANALYSIS-2.md) against the code,
each from one angle and without seeing the others' conclusions. Each ran the agent's tests. After
round one, every finding was fixed. Each reviewer then checked their own findings again in round two.

| Seat | Looks at | Round 1 | Round 2 |
| --- | --- | --- | --- |
| Conversation quality | How the chat talks to a host: does it act, offer, explain, and stay in the chat | Changes needed (3 blocking) | **Sign** |
| Editor coverage | Is every editor action backed at chat level, and does each path really work | Changes needed | **Sign with changes**, the one remaining item fixed |
| Safety | Taint, ownership, undo, uploads, links, what the server reveals | Changes needed (1 blocking) | **Sign with changes**, both remaining items fixed |

## Conversation quality

Round-one findings and fixes:

| # | Finding | Fix |
| --- | --- | --- |
| Q1 (blocking) | `set_invitation_colors` on a design whose background is fixed did nothing, silently | Returns `not_editable` with a message, and offers the presets, the section bands and `change_template`; a partial change reports `notEditableInThisDesign`, and the prompt tells the agent to say so in a few words |
| Q2 (blocking) | The prompt contradicted itself about photos (go to the editor, or attach) | One rule: photos come through the paperclip; videos and cropping stay in the editor |
| Q3 (blocking) | The chat still sent hosts to the editor for colour | The prompt says the chat is the place and the editor link is an extra ("לכוונון ידני בעורך") |
| Q4 | Fonts were only ids | `get_template` returns font pairs with Hebrew and English names; the prompt says to name them |
| Q5 | A photo sent with no words had no text | It sends "צירפתי תמונה" |
| Q6 | No undo by asking | `undo_last_change` |
| Q7 | The host's bubble showed the button's long reply | It shows the button's label; the agent gets the reply |
| Q8 | Endless rounds of variations | At most one round, for colours or fonts |
| Q9 | Sections named by type | Name them in Hebrew |
| Q10 | The scroll scene hides section colours with no word | `get_colors` gives a `scrollScene` note and `set_section_colors` returns `scene_on` with a message |
| Q11 | Greeting and placeholder spoke of guidance | New texts: the chat does the work, gives an example and asks for approval before anything large |

Round 2: **sign**. Its one optional line (the `notEditableInThisDesign` wording) was added.

## Editor coverage

| # | Finding | Fix |
| --- | --- | --- |
| E1 | Links from the old agent pages and `?chat=open` did not open the chat on in-app navigation | The old agent pages redirect to the editor or list with `?chat=open`; the chat reads it with `useSearchParams`, so it opens on the same pathname too, then drops it |
| E2 | Photo shapes differ by place (hero has no `alt`, sections and gallery do) | The prompt gives each shape; the context line gives the attached photo as ready-made media JSON |
| E3 | Section colours were repaired against every key | Only keys the host did not set are repaired (`readableWith`), and the surface follows a new background |
| E4 | Low contrast went unreported | Every colour result lists `lowContrast` pairs under 4.5:1 |
| E5 | iPhone photos (HEIC) could not be picked | The picker accepts `image/heic` and `image/heif`. A browser that can decode them (Safari on an iPhone) turns them into WebP before upload; any other browser gets the plain upload error, since the server takes only JPEG, PNG, WebP and AVIF |
| E6 | Reopening the chat after the editor reload used a flag that never expired | A timestamp, honoured for 10 seconds |
| E7 | `edit_invitation` failed on a path whose parent was missing | Parents are created; a bad path returns `no_such_path`; new validation problems are returned |

Round 2: **sign with changes**. The remaining item was E1 on the same pathname, fixed with
`useSearchParams` and covered by a test.

## Safety

| # | Finding | Fix |
| --- | --- | --- |
| S1 (blocking) | A tapped button cleared the taint, though the model wrote its text, perhaps after reading a guest's note | A message that is a button's reply is not a fresh word: the turn that offered it decides. Round two found that only the latest card was checked; now every card in the thread is, and an older card from a tainted turn keeps the taint |
| S2 | An upload ref could escape its folder (`..`) | The ref must be exactly `upload:<uuid>/<uuid>/<uuid>.<ext>`, start with the caller's id, and (when an event is given) sit in that event's folder |
| S3 | `Rich` links accepted `/\` and `//` | Only a single leading `/` with no backslash |
| S4 | `/api/version` revealed the agent's mode | It returns a boolean |
| S5 | The photo's file name went raw into the model's context | Sanitised to letters, digits, space, `._-`, at most 80 characters |
| S6 (round 2) | `undo_last_change` ignored the taint, so an injection could roll back the host's recent changes | The taint is passed in; after other people's text, the undo waits for the card's button (`needs_card`) |

Checked and fine in round 2: ownership (actions are scoped by owner and thread, and every call
re-checks the event); undos of level R2 or higher stay on the card; the atomic `finishAction` prevents
a double undo; `draftMovedOn` refuses to undo past a newer change to the same draft.

Round 2: **sign with changes**; both items (S1's remaining gap and S6) are fixed and covered by tests.
The reviewer's suggestion to show each button's reply was also done: it shows in small text under
the label, since a phone shows no tooltip.

## Round 3: the chat on the OpenAI key

The first live check found the real reason the old bubble still showed: production has no Anthropic
key, only OpenAI's ([ANALYSIS-2.md](ANALYSIS-2.md), section 1). The owner asked for the OpenAI key
that is already there. So the chat now runs on either provider, through an adapter at the model seam
(`server/openai-model.ts`). Two seats reviewed it: correctness against the Chat Completions API, and
safety.

| # | Seat | Finding | Fix |
| --- | --- | --- | --- |
| O1 | Correctness | A card's button can add the app's note between a step's calls and their results; the API refuses that order, and the thread would fail from then on | Each result is sent right after its call, wherever it is stored |
| O2 | Correctness | An empty answer was stored as an empty message and the host saw nothing | An empty answer is an error the host hears; the turn never stores empty content (both providers) |
| O3 | Both | A missing or repeated call id could return an earlier action's result or card | Ids are made unique per answer; a reused id with another tool or input does nothing and says so (`duplicate_call_id`, both providers) |
| O4 | Correctness | Medium reasoning effort on 60 tools could pass the step's 24 s | OpenAI runs at `low` (`INVITES_AGENT_EXEC_EFFORT_OPENAI`), as every other OpenAI call here |
| O5 | Safety | An answer cut off at the token cap still ran its whole calls | It stops the turn, as on Anthropic |
| O6 | Safety | The one shortened description lost its risk tag | The tag is kept |
| O7 | Safety | An auth error's text, which quotes part of the key, went to the log | Not logged on 401/403 |
| O8 | Safety (older) | After the host confirmed a card, the app's note counted as the host typing and cleared the taint; a window that started mid-turn counted as clean | The app's note is skipped by the taint check; a window with no host message in it counts as tainted |
| O9 | Correctness | An empty tools list and a refusal said twice | Left out; said once |

Checked and sound by both seats: every schema of the 60 tools is valid for the API; ownership,
levels, cards and taint stay in the turn loop and read the stored conversation, which is the same
for both providers; the key goes only in the request's header and never to the browser; the chat is
on only for the modes it was on for before.

Round 3: both seats **sign with changes**; every finding is fixed and covered by a test. Production
already has `OPENAI_API_KEY`, and `INVITES_AGENT_EXEC` is unset there, so the build sets `admins`: the
chat goes on for the platform's owners and admins on deploy, not for every host.

## Round 4: one smart agent, the new one

The owner asked to keep both ways in (the event menu's "הסוכן החכם" and the "עוזר חכם" bubble) with
only the new agent behind them. Every entry now shows only where the agent chat is on for the host
(`agentOnHere()`), and links straight to it: the menu item opens the editor with the chat open, the
list's button and the start wizard open the events with the chat open, and the event home's box sends
its question into the chat. The older assistant's two pages only redirect, to the chat or to the
ordinary screens; its screen is not rendered anywhere. One seat reviewed it (entry points, behaviour,
safety).

| # | Finding | Fix |
| --- | --- | --- |
| A1 | The older screen's loading skeleton still flashed on every entry | Both skeletons removed; entries link straight to the chat |
| A2 | The support assistant still offered the older pages, to the hosts who can't use them | Removed from its pages; its knowledge (section 26) now describes the new chat |
| A3 | The event home box's hint promised "every change is shown for approval" | Reworded: sending and publishing are shown first |
| A4 | An archived event's sidebar showed an entry that went nowhere | Hidden, as on phones |
| A5 | A question from the box overwrote words the host was typing in the chat | It fills the box only when it is empty |
| A6 | The box pulled the whole chat's code into the event home | The event's name lives in a small module |
| A7 | No test of the redirect pages | Added: on, off, archived, unknown event |

Left for the owner: the older assistant's API (`/api/agent`) still answers a direct request from a
signed-in host. Setting `INVITES_AGENT=false` in Amplify turns it off (the new chat does not depend on
it); `/api/version` then reports `agent: false`. The end-to-end spec of the older screen was removed with
it.

Round 4: **sign with changes**; every "should" finding is fixed and covered by a test.

## Round 5: the agent opens where the host is

The owner, on an iPhone on the live site: tapping "סוכן חכם" took him into the invitation's editor,
which felt strange and unclear. Round 4 had pointed every entry at the editor with the chat open. Now
every entry (the event sidebar's first item, the phone top bar's icon, the events list's button, the
start wizard's card, the event home's question box) is a button that opens the chat over the screen the
host is on; nothing navigates. Older links to the agent's pages land on the event's home (or the events)
with the chat open, never the editor. One seat reviewed it.

| # | Finding | Fix |
| --- | --- | --- |
| B1 | The end-to-end spec tapped the phone top bar's icon on the event's home, which has no top bar | On phones it taps it on the guest list, and checks the address stays there |
| B2 | A comment left above nothing, describing the old behaviour; the start link's address written twice | Removed; the old start page uses the shared constant |
| B3 | Opening the chat left the focus behind it (on phones the chat covers the screen); no Escape | The focus goes into the chat (not the box, so the phone keyboard stays down), back to the button on close; Escape closes |
| B4 | A tap before the chat was listening (still loading) did nothing, where a link never failed | The chat takes the event and says so; a tap nobody took is kept for 10 seconds and opens the chat as it starts, its words in the box, not sent |

Checked end to end on the local stack (phone and desktop) and in a phone screenshot: the chat opens over
the guest list and the address stays on the guest list.

Round 5: **sign with changes**, then **sign** on the fixes.

## Sign-off

All seats signed, in every round. Every finding marked "blocking" or "should" is fixed and covered by a test.
The change may be merged to production. The live check in [LIVE-CHECK.md](LIVE-CHECK.md) follows the
deploy.
