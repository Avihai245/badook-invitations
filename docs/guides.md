# The guides (/guides, /en/guides)

Public, static pages (`src/features/guide`), read by three things at once: the guides' pages, the help
panel inside the app, and the support assistant. One edit updates all three.

- **Text**: `content/core.ts`, `content/design.ts`, `content/more.ts` (the guides) and `content/faq.ts` (30
  questions). Every button name is quoted exactly as the app shows it, in Hebrew and English:
  `tests/unit/guide.test.ts` fails when a label changes in the app and the guide still has the old one.
- **A new guide**: its slug in `catalog.ts`, its article in one of the `content` files.
- **Links**: `go` on a step opens a screen of the app (`go.ts`); the reader's own event is found in
  `/app/go/<screen>`. `see` links to another guide.
- **Screenshots**: `npm run build && npm run guide-shots` takes all of them on a made-up wedding
  (`tests/guide-shots`), or only some: `SHOTS=guests,budget npm run guide-shots`. Delete
  `tests/.artifacts/guide-shots` to start from a new made-up wedding. Files go to `public/guides-media`, named by
  their content, so they are cached for good; `shots.json` lists them. Build again to see them.
- **Search**: runs in the browser over `/guides-data/<language>`, downloaded only when someone searches.
- **The assistant**: gets the list of all guides, and the full text of the three closest to each question
  (`src/features/support/chat.ts`). The closest one is shown as a card with a direct link under its answer.

## The build's size

A guide is made on its first visit and then kept (`generateStaticParams` returns nothing). Made in the build,
the 116 pages add about 50 MB to it and Amplify refuses the deployment (220 MB limit): PR 94 was merged and never
went live because of it. After a merge, open the live page before calling it done.
