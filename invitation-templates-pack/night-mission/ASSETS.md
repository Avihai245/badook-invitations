# Night Mission (משימת לילה) — the film's pictures

A scroll scene (renderer/scene): the invitation is one film over a pinned backdrop, and these five
pictures are that backdrop, one drive through an invented neon city. Each belongs to the section that
brings it (`sectionDefaults.presentation` in `manifest.json`); a section without a picture of its own keeps
the one before it.

| Key | File | Section | What it shows |
| --- | --- | --- | --- |
| `scene-boulevard` | `scene-boulevard.webp` | the first screen (the names) | The boulevard |
| `scene-tunnel` | `scene-tunnel.webp` | the mission's briefing (and the parents after it) | A tunnel of light rings |
| `scene-bridge` | `scene-bridge.webp` | the date and the countdown | The bridge over the bay |
| `scene-seafront` | `scene-seafront.webp` | the venue (and the evening's stages after it) | The seafront and its big wheel |
| `scene-party` | `scene-party.webp` | the RSVP, the gifts, the end and the finale | The street of the party |

**Shape:** 9:16 portrait, at least 1080×1920. **One camera:** every picture is seen from the middle of the
same road, its horizon 44% down and its vanishing point in the centre, so the car the app draws sits right
in all five. Keep the middle lane empty from the bottom of the picture to the horizon.

**The prop.** The app draws the car and, at the end, the party's gate (its feet 57% down): no picture
shows either.

**Original art only.** The design's mood is "a night in a neon city". Never use the name, logo, lettering,
characters, map, screens or cover art of any video game or film, nor real car makers, brands or signs — not
in the pictures, not in the texts, not in marketing.

## The pictures

`node scripts/scene-art/night-mission.mjs` paints the five (seeded: every run gives the same files) into
`public/templates/night-mission/` and lists them in
`src/features/invitations/templates/placeholder-media.json`. `preview.webp`, the gallery's poster, is
rendered from the invitation itself by `scripts/scene-art/night-mission-preview.mjs`.

To replace them: upload files with these names to the Supabase bucket `template-media`, folder
`night-mission/` (docs/template-media.md), run `npm run media:sync`, commit, deploy.
