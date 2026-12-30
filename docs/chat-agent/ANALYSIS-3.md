# Analysis 3: one studio for doing, a bubble for asking

The owner used the new agent chat on the live site (20.12.2026) and called the experience very bad. This
note records what he saw, why, and what we build instead.

## What he saw

1. **Two ways in that did two different things.** The bubble ("עוזר חכם", bottom corner) opened a small
   window over the page; "סוכן חכם" in the event menu first took him into the invitation editor (round 4),
   then opened the same small window over the page (round 5). On a phone the window covers the page, so he
   could not see what the chat changed.
2. **The best moment was the older screen:** a page that is a chat, with the invitation beside it, where
   every change shows as you write. That screen's brain only guided; the new brain acts but lives in a
   small window.
3. **Templates were not shown.** Asked to change the design, the chat listed names in text. He expects a
   row of the designs, as pictures, to pick one and have his content dressed on it.
4. **An action failed.** He picked "עדינה" (gentle motion); the chat wrote the section motion in a shape
   the invitation does not have (`scroll: "slow_zoom"`, `text: "fade"`; the allowed values are
   `none | parallax | ken_burns` and `none | letters | words | lines`). The save refused it, and the error
   the chat got back named only the paths, not the allowed values, so it could not correct itself.
   (production `agent_actions`, 20.12.2026 03:03, `edit_invitation`, `invalid`)
5. **It should be smarter**: change designs, colours, backgrounds, dates; schedule the sends after
   building; seat named guests at named tables — everything, through the chat.

## Why

- The agent's tools are many but low-level: free-form `edit_invitation` paths for motion, with no
  catalogue of the allowed values in the error. The model guesses.
- The chat runs on `gpt-5-mini` at low effort (the site's OpenAI default), which is fast but weak at
  multi-step plans over 60+ tools.
- The chat was built as a floating panel; the page that shows the invitation live belonged to the older
  assistant.

## What we build

### 1. The studio: the page for getting things done

`/app/invitations/<id>/agent` (an event) and `/app/agent` (before there is one) become the **agent studio**:

- **Desktop:** the chat on the start side (wide, a ChatGPT-like column with starter suggestions), and on
  the other side the invitation as a guest's phone shows it — the editor's own preview frame
  (`/app/preview-frame/<template>`, `usePreviewChannel`), reloaded from the saved draft after every change
  the chat makes (the chat's `changed` events). A template change swaps the frame's design.
- **Phone:** the chat fills the screen; a switch at the top ("צ׳אט" / "ההזמנה") shows the invitation; after
  a change to the invitation a "ראו את השינוי" button appears under the card.
- **Before there is an event:** the chat alone, wide; once the chat creates the invitation, the studio moves
  to that event's studio, same conversation.
- The floating bubble is not shown on the studio (the page is the chat).
- Every "סוכן חכם" entry (event sidebar, phone top bar, events list, start wizard, the event home's question
  box) goes to the studio — one way, always the same.

### 2. The bubble: for asking

The bubble stays on every other screen, for questions. When the host asks it to make or change something,
the agent calls `open_studio` with the request: the chat moves to the studio with the same conversation,
and the request goes on there, where the host sees it happen. The bubble refuses other writes (the turn
answers a tool call with "open the studio first"), so it never edits out of sight.

### 3. Templates as pictures

`list_templates` returns each design's poster (the gallery's own image) and its card offers the designs
as choices with pictures: a horizontal row of 9:16 posters in the chat. A tap sends the choice, and the
agent calls `change_template`, which keeps the host's content and dresses it on the new design.

### 4. Tools that do not guess

- `set_motion`: a section's (or every section's) motion by style — `none`, `gentle`, `lively`,
  `dramatic`, `zoom` — each a complete, valid `SectionAnimation`.
- `edit_invitation` checks the new draft against the invitation schema before saving and returns each
  problem with its message (Zod names the allowed values), so the model fixes its own call.
- The prompt names the tools for dates and times (`edit_invitation` `event.*`), seating by names
  (`edit_seating` `seat_guests`) and scheduling after the build (`schedule_message`, the sequence tools).

### 5. A stronger model

On OpenAI's key the agent defaults to `gpt-6-luna` (since 2026-12-29; it was `gpt-5`) (env `INVITES_AGENT_EXEC_MODEL_OPENAI` still wins), and
falls back to the site's OpenAI model once if the account refuses the model.

## Not in this round

- Guests and tables beside the chat (the older screen's other tabs): the chat's cards and links show
  them; the canvas shows the invitation.
- The privacy policy update before opening the chat to every host (an owner decision, as before).
