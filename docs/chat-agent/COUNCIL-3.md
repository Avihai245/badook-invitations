# Committee record, round 3: the studio

The committee reviewed the change behind [ANALYSIS-3.md](ANALYSIS-3.md) against the code:
- the bubble that only asks;
- the studio page, where the chat sits beside the live invitation;
- designs as posters;
- motion styles;
- the stronger model.

Round one read the first commit. Every finding was fixed or answered. Round two then checked the fixes and looked for new bugs.

## Round one: changes needed

| # | Finding | Fix |
| --- | --- | --- |
| 1 (blocking) | The bubble handed its request to the studio as text the model wrote, sent as if the host had typed it. That skipped the tainted-input rule, and the host never saw the text. | `open_studio` takes only the event. The studio asks the server to go on with a `handoff` turn input that carries no text. The server acts only if the last thing in the thread, after the host's own message, is the model's `open_studio` call. It then adds an app note, which taint skips, so taint still reaches back to the host's words. A second hand-off does nothing. |
| 2 (blocking) | `open_studio` ignored the event in view | It defaults to the event in view, returns `not_found` for another account's event, and returns `archived` for an archived one |
| 3 (blocking) | The hand-off in session storage was not tied to its page | It holds the page and the thread, and runs only on that page, for that thread, within a minute |
| 4 | Archived events opened in the studio | The page sends them to the event; `open_studio` refuses them |
| 5 | A turn that both went on and moved lost the going-on | The move carries it (`continue` on the new page) |
| 6 | Confirming a new event from a card did not move to its studio | The confirm result carries `open` |
| 7 | The model fallback ignored an explicit model, could fall back to itself, and kept a refusal forever | Fallback only when no model is set, never to the same model, a refused model is asked for again after an hour, and a warning is logged |
| 8 | The studio could run a hand-off twice | It is removed when read. The server ignores a second one. |
| 9 | The preview changed only when the turn ended | Each `changed` event refreshes the preview at once |
| 10 | Weak tests | New server tests: the event in view, another account, archived, the taint across the hand-off, a forged hand-off, and the fallback cases. New UI tests: stale, other-page and other-thread hand-offs, and continue with a move. |
| Nits | Toggle state, focus after "see the change", premium by label, a StrictMode save that wiped the conversation | `aria-expanded` and `aria-controls`; focus moves to the preview; a `premium` field; nothing is saved before the conversation loads |

Left as is:
- "Ask the agent" buttons on other screens still open the bubble. A request for a change there now moves to the studio safely.
- An overflow in the acting-as bar (an admin-only view) is not part of this change.

## Round two: signed

The review checked each round-one finding against the code:
- Findings 1 to 9 and the nits are fixed.
- Finding 10 is partly fixed: the confirmed new event's move and the fallback's one-hour expiry have no test of their own.

It also checked the security of the hand-off:
- A forged `handoff` request does nothing unless the model's own `open_studio` call stands since the host's last message. Even then it only adds a fixed note, so it gives no more than the host typing.
- The note is never shown, and it runs once.
- Another account's event is refused.

New findings, none blocking. These were fixed before the merge:

| # | Finding | Fix |
| --- | --- | --- |
| N1 | A failed `open_studio` (an archived or unknown event) still counted as a hand-off | `handedOff` requires a call whose result is not an error, with a test |
| N2 | The bubble's refusal text still told the model to pass the host's request | It says to pass the event and stop |
| N4 | The hand-off could miss a new conversation's thread if React had not rendered yet | It takes the thread from the run's own stream |

Left as is:
- **N3:** the event in view can be the thread's last one on screens with no event. That predates this change.
- **N5:** a `continue` on the new page binds the new event only with the host's next message.

**Verdict: SIGN-OFF: yes.**

## Checks

- Types, lint, and the full unit suite: 286 files, 6855 tests.
- Production build.
- The browser test on phone and desktop:
  - entry to the studio;
  - a color change and undo;
  - posters and a tap that changes the preview;
  - adding a guest, and a deletion that waits for confirmation;
  - the bubble on the guests screen asking for motion, which moves to the studio and does it there.

## Round three: more designs (a report from production)

**The report.** In production, the host asked for more designs and was shown the same six posters again.

**The cause.** `list_templates` had no paging, so every call started from the top. The model also listed design names in an offer_choices card beside the posters.

**The fix.**
- **Paging:**
  - a page holds up to 24 designs, which is every fitting design for most event types;
  - `offset` and `nextOffset` move through the list;
  - the row ends with a "+ N more designs" tile, whose reply carries the next offset;
  - an offset past the end starts again, and the model is told it did.
- **Rules:**
  - an out-of-range page size is clamped to 6–24, not refused;
  - an event's own type wins over a type the model asks for, since change_template takes no other;
  - the prompt never lists designs with offer_choices and never shows the same page twice.

**Tests.**
- A unit test pages through every wedding design, six at a time, and none comes twice.
- The browser test taps the tile on phone and desktop, and the second row shares no design with the first.

**Verdict: SIGN-OFF: yes.** One finding was left open: if the host types "more" instead of tapping the tile, the model must carry `nextOffset` from the last result itself. The tool result and the prompt say so. A server-side guard would need the thread's history in the tool context.
