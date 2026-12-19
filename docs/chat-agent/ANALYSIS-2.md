# The chat agent, round 2: the chat does the work

The owner's live check on 2026-12-19, in his own words: he asked the "smart chat" to change the
background colour of one area. It answered with a link to the editor. That is not the goal: the chat
is meant to be a personal assistant that edits everything end to end, suggests colours right in the
chat, and offers manual editing only as an extra. Every editor action and edge case should be backed
at the chat level.

This document is the analysis behind the fix. The committee's review and sign-off are in
[COUNCIL-2.md](COUNCIL-2.md).

## 1. What actually happened

| Evidence (production, 2026-12-19) | Meaning |
| --- | --- |
| `agent_threads`, `agent_messages`, `agent_actions`: 0 rows | The new agent (features/agent-exec) never ran a turn. |
| `gallery_rate_events` hit at 20:29 UTC | The conversation went to the **old** smart agent (features/agent, the "סוכן חכם" page). Its rate counter is the gallery's. |
| The owner's screenshot: a bubble reading "צריכים עזרה?" | That is the **support assistant** (SupportChat). The new chat's bubble reads "עוזר חכם". |
| `admin_whoami` returns `owner` for both owner accounts | The database side of the access check is right. |
| Production runs 58b26a1, which includes 144ca84 | The access fix for console owners is deployed. |

So there were two problems, and both are fixed here:

1. **Two assistants, and the wrong one in front.** The old smart agent still had its own pages and
   links (the event sidebar, the event home, the invitations list, the start wizard). It was built to
   guide, so a design request ends with "open the editor". The new agent was not shown to the owner at
   all: production rendered SupportChat in its place.
2. **The new agent's design ability was thin.** Even when it is reached, it knew colours only as raw
   paths under `theme.palette`. It had no notion of a single section's colours, no readable
   combinations, no way to offer options in the chat, no photos, and a nested `set` under a missing
   object crashed into `server_error`.

### Why production still shows SupportChat

`agentAllowed` needs three things: invitations on, a model key, and the mode `INVITES_AGENT_EXEC` set
to `admins` or `all`. A first guess was the mode. After the deploy, `/api/version` said
`agentChat: true`, and the Amplify console holds no `INVITES_AGENT_EXEC`, so the build's `admins`
applies. The real cause is the key: production has **no `ANTHROPIC_API_KEY`**, only `OPENAI_API_KEY`.
(`agent: true` comes from the old assistant, which already falls back to OpenAI.) Without the
Anthropic key, `agentAllowed` was false for everyone, and the layout showed SupportChat.

The owner asked for the OpenAI key that is already there, not a new key. So the chat now runs on
either provider (`server/model.ts`, `agentModel()`):

- Anthropic when `ANTHROPIC_API_KEY` is set, since the prompts are written for it.
- Otherwise OpenAI's Chat Completions on `OPENAI_API_KEY` (`server/openai-model.ts`). The model is
  `INVITES_AGENT_EXEC_MODEL_OPENAI`, else `INVITES_AGENT_AI_MODEL_OPENAI`, else the site's
  `INVITES_AI_MODEL_OPENAI` (default `gpt-5-mini`).

The adapter translates one step's request and answer at the `ModelCall` seam. The turn loop, the
tools, the levels, the taint and the stored conversation are unchanged. The stored conversation keeps
the Messages shape, so a deployment can switch provider between turns. A tool description longer
than 1,000 characters keeps its start on the tool and goes whole into the system message.

## 2. Coverage: everything the editor does, from the chat

| Editor capability | Before | Now |
| --- | --- | --- |
| One section's colours (the editor's colours card: ready bands dark/soft/accent, any colour) | Only as raw `sections.N.themeOverrides` paths. Not described anywhere, and a nested set crashed. | `set_section_colors`: a ready band, exact colours (the ones named are kept, text and buttons follow to stay readable at WCAG AA), or reset. `get_colors` gives the section's colours and its three ready bands. Undo on the card. |
| The invitation's colours (presets, custom, reset) | Raw `theme.palette` object, editable keys not enforced (an error only at publish) | `set_invitation_colors`: a preset id, colours limited to the design's editable keys and repaired for readability, or reset. |
| Suggesting options ("תציע צבעים", wordings, layouts) | Text only: the host had to type back | `offer_choices`: 2-6 buttons in the chat, with colour swatches. A tap sends the reply as the host's message and the agent applies it. |
| "This section" | Unknown | In the editor the chat sends the open section (`#section=<id>` on the page context). |
| Photos (cover, a section's background, the gallery) | Not possible: the chat took spreadsheets only | The chat uploads a photo exactly as the editor does (ready for phones, WebP, in the event's own folder). The agent gets a ready media object and places it. Refs from another folder are refused. |
| Texts, dates, venues, timeline, FAQ, RSVP, cover, fonts, type scale, spacing, motion, scroll scene, layouts, share card, music | Possible by path, but most paths were never named to the model | `edit_invitation` names them all. Objects missing along a `set` path are created, as the editor does. A bad path returns `no_such_path`, not a crash. |
| Rules the change broke (caps, palette keys, seal colours, deadlines…) | Found only at publish | `edit_invitation` returns the rules the draft now breaks that it did not break before, so the agent fixes them in the same conversation. |
| Seeing the result | In the editor the page reloaded and the chat closed | The chat reopens after the editor reloads with the new draft. Cards show the applied colours as swatches. |
| The old smart agent's pages | A second assistant that guides | When the new chat is on for the host, `/app/agent` and `/app/invitations/:id/agent` send them to the new chat, opened (`?chat=open`): on the event, beside the editor's live preview. |

What still needs the editor, and why. The agent says so in one line and does everything around it:

- **Video upload.** The editor makes the poster frame and the phone-ready encode in the browser.
- **Cropping and the focal point by eye.** It needs a picture on screen. The agent can set the focal
  point by numbers.
- **Palette from a photo, the design studio (art direction), machine translation review, and version
  history.** These are separate tools with their own screens. The agent can write translations
  itself.
- **Payments, legal approvals.** By design (R4: human only).
- **Smaller gaps:**
  - the music panel's own audio upload: the chat takes photos only, and library tracks work by path;
  - duplicating a section or a list item with fresh ids: the agent can insert a copy, but builds the
    ids itself;
  - adding or removing a language with the seeded copy: a raw `locales` change leaves every text to
    fill by hand;
  - colours from a section's own photo;
  - after a whole-invitation colour change, a section with its own colours is not re-checked for
    contrast. The editor has the same gap.

## 3. How the conversation should feel

These are the scenarios the committee read the prompt, tools and UI against.

1. "תשנה את הרקע של האזור הזה לוורוד", sent from the editor. The agent uses the open section, picks a
   hex for the colour name, calls `set_section_colors` with `colors.bg`, and answers in one line. The
   preview reloads and the chat stays open. The card shows swatches, an undo, and "לכוונון ידני
   בעורך" as an option.
2. "תציע לי צבעים יותר חגיגיים". `get_colors`, then `offer_choices` with 3-4 options with swatches
   (the ready bands, or a preset). A tap applies the option.
3. "רקע כהה לכל ההזמנה". `set_invitation_colors` with a preset or colours. If a key is not editable
   in this design, the agent says so plainly.
4. A photo attached: "שימו בכריכה". `edit_invitation` sets the hero's `data.media`. With no
   instruction, `offer_choices` asks where it should go.
5. The invitation plays as one scroll scene. Sections don't take their own colours there, so the
   agent says so and offers to turn the scene off or change the whole invitation.
6. A name or date the host didn't give: the agent asks one short question. It never invents.
7. A risky step (send, publish, delete) is still a confirmation card (R2/R3). That is unchanged.

## 4. Safety (unchanged rules, checked again)

- Every new tool is R0 (reads, options) or R1 (draft change with undo). None sends, publishes or
  pays.
- Colours are validated as `#rrggbb`, and the section id must exist. Saves go through `saveDraft`,
  with the same schema, feature (`cinematic`) and ownership checks as the editor.
- A photo ref must be exactly what `createUpload` makes, `upload:<this user>/<this event>/<uuid>.<jpg|png|webp|avif>`.
  It is checked in the turn route, so there is no `..` and no other folder. Only photos are accepted.
  The file name reaches the model as letters, digits and a few signs only.
- `offer_choices` changes nothing. A tapped reply is **not** treated as a fresh word from the host:
  the model wrote it, maybe after reading a guest's note. When the turn that offered it had read other
  people's text, the next turn's writes still wait for confirmation (`tainted()` in server/turn.ts).
  The bubble shows the button's words, and the button's tooltip shows the exact reply.
- `undo_last_change` and the card's undo never put back an earlier whole draft once the draft has
  moved on (`draftMovedOn`), so a later change in the chat or the editor is never wiped.
- Links in the chat are this site's own paths only: no `//host`, no `/\host`, no backslash.
