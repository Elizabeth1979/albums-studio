# Albums Studio documentation

Use this file to find durable project decisions without duplicating the documents themselves.

**Keywords:** roadmap, sessions, React, authentication, AI Story Studio, albums, captions,
story notes, alt text, sharing, private Storage, signed URLs, Supabase, RLS, accessibility,
AI cost.

## Current state

- The React and TypeScript application has email/password authentication, an album library
  (create, open, rename, describe, delete), and photo upload.
- Photos are resized to 2000px with a 400px thumbnail, hashed (pHash) and scored for
  sharpness in a Web Worker, then uploaded four at a time with retry. The hash is what
  Phase 7 duplicate grouping runs on. Near-duplicate groups name no sharpest frame: the
  whole-frame ranking read the background, not the people (see the 2026-11-18 session). Focus
  is read for every photograph, including ones uploaded years earlier, when an album opens,
  which is what catches a blurred photograph taken only once.
- Owners sign their own image URLs from the browser; Storage checks its policy against
  the caller's token first. Shared viewers have no token, so Phase 6 signs on their behalf
  from an Edge Function.
- Every upload is stored three times: the 2000px image, a 1080px display copy and a 400px
  thumbnail. The album grid draws the display copy — a square tile crops the thumbnail to 300
  pixels across, so phones and retina screens otherwise took the 2000px image for every tile,
  about 340 KB each against roughly a quarter of that. Photographs uploaded before
  2026-11-14 get their display copy the first time their album is opened, from the bytes the
  focus check already downloads; until then they draw from the stored image as before. The
  visitor's view still offers only the thumbnail and the stored image; giving it the display
  copy needs `get_shared_album` and the `shared-album` Edge Function to return the path.
  The focus check downloads two photographs at a time rather than four, so it no longer
  takes the bandwidth the tiles on screen need.
- Since 2026-11-14 an upload also keeps the file exactly as it was chosen, so the owner can
  download a photograph at full quality from the photo editor. Photographs uploaded earlier
  have no original and the editor says so. Visitors with the share link can download the
  original too, with where it was taken removed by the Edge Function before it leaves the
  server; the owner's own download keeps the location.
- Addresses are real routes: `/` for the library, `/albums/:slug` for one album. History-API
  routing, because Supabase delivers auth tokens in the URL hash.
- Accessibility is checked by axe-core in CI across ten screens, at WCAG 2.0/2.1 A and AA.
  On trial alongside it: the Accessibility Evidence Engine checks every page the end-to-end
  tests load, each test importing `test` from `@aee/cli/test` rather than `@playwright/test`,
  and keeps one comment on each pull request. It only reports; a failing test is still the
  only thing that fails CI. Keep `@axe-core/playwright` on the version the engine pins
  (engine 0.9.0 pins 4.14.0), so both checks apply the same rules. axe 4.14 turned on
  WCAG 2.5.3 Label in Name: a control's `aria-label` must contain its visible text, or a
  voice-control user who says what they see cannot reach it.
- A secondary action written as text — Rename album, Edit description, Sign out, Cancel — is
  brown and underlined, never bold ink alone. Colour and underline together, because colour
  by itself fails WCAG 1.4.1 and because the album header sets these inline beside the words
  they act on, where "Usa  Rename album" otherwise scans as one phrase. An end-to-end check
  asserts both against the rendered page: the fault it replaces was a second `.text-button`
  rule further down the stylesheet quietly overriding the first, which reading either rule
  alone did not reveal.
- Phone layout is covered by an end-to-end suite at a 412x915 viewport, including a guard on
  field height, a check that no page scrolls sideways, and a budget on how much of the first
  screen an album page may spend before its photographs start (520px of 915), the same for
  the library before its album cards start (400px of 915), and a check that the library's
  New album button sits beside the heading on a wide screen rather than below it. The album
  header is one block — back link, title with Rename beside it, description as a subtitle —
  rather than four separately spaced sections, and the Add photos heading is visually hidden
  once an album holds photographs, since the button below it says the same words.
- Supabase is healthy and its complete migration history is committed.
- The minimal schema is `profiles`, `albums`, `photos`, `photo_stories`, and `ai_usage`,
  all protected by RLS and explicit Data API grants.
- Owners write three separate kinds of text about a photo: a caption (private by default,
  publishable per photo), alt text (always delivered, since it exists to be read out), and
  story notes (several per photo, each with its own visibility). Writing alt text records
  `alt_source = 'human'` so a Phase 5 AI draft can never quietly overwrite it.
- Hidden text is hidden in the database, not only in the interface. `get_shared_album`
  returns a caption only when it is marked visible, and `anon` holds a named column list on
  `photos` that excludes `caption`. Story notes have no anon grant at all.
- Album cards in the library show a cover photo. The first photo into an album with no cover
  becomes one, and the owner can choose a different photo from its editor. An album that
  already has a cover keeps it, so an upload never overrules a choice.
- A photo can be removed on its own, after a confirmation, and its bytes go with it. If it
  was the album's cover, the next photo takes over: the foreign key nulls the cover when its
  photo goes, which would otherwise leave a full album showing an empty card.
- Photos can be reordered with Move earlier / Move later rather than dragging, which works
  the same for touch, keyboard and screen readers. A move swaps one pair, so the cost does
  not grow with the album; `listPhotos` breaks ties on id so a half-applied swap cannot make
  the album reshuffle itself.
- Deleting an album removes its stored objects as well as its rows. Storage holds no foreign
  keys, so nothing does this by itself: paths are collected while the rows exist, the rows go
  next, and the bytes last, so a failed delete can never strand an album full of broken
  images. `supabase/checks/orphaned_objects.sql` finds anything that still slips through.
- The `photos` bucket is private and owner-namespaced. Shared delivery will use short-lived
  signed URLs from trusted server code.
- Authentication covers password sign-in, magic links, and password reset. Password inputs
  carry a reveal toggle, and a recovery link must reach the set-a-new-password step before
  the library opens.
- **Albums have one arrangement, and it is not a choice.** Equal tiles in three columns,
  two on a phone, reading across the rows — the same in the studio and for a visitor. The
  masonry/grid switch was withdrawn on 2026-08-22: for a phone album of uniformly 4:3 frames
  the two were indistinguishable, and masonry's CSS `columns` read the owner's ordering down
  the columns while Move earlier / Move later promise it runs across the rows. Deferred to
  **Phase 7.5** in the roadmap, which says what a version worth having would need.
- `albums.layout` is still `masonry` or `grid`, checked in the database, with its column
  grants intact. Nothing was migrated away and no album lost its value; the client simply
  stopped writing and reading the column. `createAlbum` sends no `layout`, so the column
  default stands. Phase 7.5 starts by widening the constraint.
- Renaming an album leaves its slug untouched, because the slug is the stable half of a
  future share URL.
- Phases 1 and 2 pass type checks, component tests, `App` state-machine tests, an
  end-to-end Chromium suite, a production build, and a dependency audit. They are deployed
  to [albums-studio.vercel.app](https://albums-studio.vercel.app), where sign-in and
  password reset have been confirmed by hand.
- Magic-link delivery has never succeeded in production. The one real attempt was refused
  with `over_email_send_rate_limit` because it followed a reset email by five seconds.
- Auth mail still comes from Supabase's built-in sender, which delivers only to addresses
  on the project organization's team. Owner email arrives for that reason; nobody else's
  would. Custom SMTP is a prerequisite for opening signup — see roadmap open question 12b.
- An album can be shared with a link, from its own page: a visibility switch, the link with a
  copy button, and a "replace this link" action that retires every copy already handed out.
  `public` stays in the enum and is offered nowhere — a link is unguessable and revocable,
  which `public` is not.
- `/shared/:token` renders before the sign-in gate, so a visitor never meets a login form.
  Images reach them through the `shared-album` Edge Function, the only place holding a key
  that can sign a private object for someone with no session. It accepts a token and nothing
  else, and answers identically for a wrong token, a rotated one, and a withdrawn album.
- Share links are token-gated in the database: `get_shared_album` and
  `get_shared_album_stories` serve an album only for its own token and only while its
  visibility is `link` or `public`, and hidden captions and unpublished stories never leave.
  The owner reads or rotates the token through `album_share_token` /
  `rotate_album_share_token`; rotation retires every link handed out.
- Checks run on every push and pull request via `.github/workflows/ci.yml`.
- `.github/workflows/keep-alive.yml` asks the database one question a day. Supabase pauses a
  free project after a week with too few requests, and a paused project fails every sign-in.
  A failed run is GitHub's emailed warning that the database has stopped answering.
- Every automated test fakes the database: the unit suite mocks the Supabase client and the
  end-to-end suite intercepts the network. `supabase/checks/client_paths.sql` is the
  counterweight — it runs the client's real writes against the real schema as `authenticated`
  and `anon`, then rolls back. Run it after any migration. It reproduces all four faults that
  reached the deployed app past a green suite.
- An album can carry a story, drafted by AI from its photographs and the owner's words, edited
  by the owner, and shown at the top of the shared album only once used. Drafts go through
  the `story-draft` Edge Function, which alone holds the AI key; five free drafts per person
  per month, each recorded in `ai_drafts` with its token count. The owner chooses which
  photographs it reads, and can speak instead of type wherever she writes a memory.
- The studio asks about photographs with nothing written about them: up to five questions,
  answered (typed or spoken) into a private note on the photograph, or set aside. Through the
  `album-questions` Edge Function, five requests a month; open questions live in
  `ai_suggestions`. Nothing is ever sent to another person.
- An album plays as a slideshow, for the owner from her album page and for a visitor from
  the share link: the story first, then each photograph in album order, five seconds each,
  in the photo viewer rather than a second one. Play/pause, Previous/Next, swipe, arrow keys,
  Space and Escape. Starts paused when the device asks for reduced motion. Only published
  captions appear, the owner's included, because a slideshow is shown to other people; story
  notes under a photograph are left out. Draws the stored image and fetches one photograph
  ahead, never the album. The owner chooses which photographs play, under "Slideshow" below
  her photos; every photograph plays until she leaves it out, and a visitor's slideshow
  follows her choice while the album itself still shows everything. No music or export yet
  (Phase 9's later slices).
- The library has a search box (Phase 10, first slice). It finds photographs by what the
  owner has written: album titles, descriptions and stories, captions and story notes,
  hidden ones included, and alt text. Every word typed must appear in the same piece of text;
  case is ignored and Hebrew works, because matching is plain text with no English stemming.
  A result opens the photograph in its album (`/albums/:slug?photo=:id`). It runs as one
  database function, `search_library`, under the owner's own permissions, and visitors cannot
  call it. No AI and no cost. See the 2026-11-20 session.
- A photograph's alt text can be suggested by AI from the photo and the text visitors can
  already read, through the `alt-draft` Edge Function. The suggestion is a draft until the
  owner saves it; 50 a month free. Built 2026-11-18, not yet tried on a real photograph.
- Review of 2026-11-24: each AI use is now taken from the month's allowance in one database
  statement before the model is called (`claim_ai_use`), so requests sent together can no
  longer all pass the check and all be paid for; a call that gets no reply gives its use
  back. Location removal for visitors' original downloads now finds EXIF in PNG and WebP
  files, which store it without the `Exif` label the search used to look for.
- Review follow-up, 2026-12-23: turning sharing on now asks first, because arrow keys move a
  radio choice and the album's old links come back with it. Photos chosen while an album is
  still loading wait for it, because counted from the empty list they took positions already
  taken; one such pair existed in the live data, and `swapPlacements` renumbers an album
  when the pair being moved share a position. Photo links are signed again before their
  hour runs out, on the owner's album and the visitor's page alike (`useResign`). Leaving
  an album stops the focus check and releases its close-ups. A cover chosen during an upload
  is kept. Saved answers and stories are no longer reported as failures when only the
  bookkeeping after them fails. The service worker no longer caches a page under an asset's
  name.
- Next: confirming Phase 5's checkpoint on the owner's own album and phone, and trying alt
  suggestions on real photographs before whole-album alt text (slice 2 of
  [the alt drafts plan](plans/2026-11-18-ai-alt-drafts.md)). Phases 1 to 4, 6 and 7 are done
  and deployed.

## Plans

- [Albums Studio roadmap](plans/2026-08-15-albums-studio-roadmap.md) — active phased build
  plan and open product decisions, including the recorded evaluation of free and local
  models for alt text, semantic search, and faces.
- [AI alt text drafts](plans/2026-11-18-ai-alt-drafts.md) — Phase 11 built on the story
  studio: suggested descriptions the owner reviews before saving, made only from text that
  is already public, in two slices (one photo, then a whole album).

## Research

- [Best-photo picking and competing products](research/2026-11-14-best-photo-and-competitors.md)
  — what culling tools and photo apps do, what their users complain about, why closed eyes
  are compared only within a moment, and the storage cost of keeping originals.

## Architecture

- [Project structure](project-structure.md) — visual frontend/backend map, the model and
  library registry with licences and status, planned services, the live schema, and the
  album lifecycle state machine.

## Session logs

- [Roadmap reorder](sessions/2026-08-15-roadmap-reorder.md) — established the AI-led,
  human-approved product direction.
- [Security and repository cleanup](sessions/2026-08-15-security-cleanup.md) — restored
  migration history, reduced the schema, tightened authorization, and adopted `AGENTS.md`.
- [Phase 1 authentication](sessions/2026-08-15-phase-1-auth.md) — scaffolded the frontend,
  connected Supabase Auth, and added the protected empty library.
- [Password recovery, tests, and Phase 2 albums](sessions/2026-08-16-phase-2-albums.md) —
  added the password reveal toggle and reset flow, the recovery-session guard, the
  end-to-end suite and CI, album shells with masonry and grid layouts, and a pre-Phase-3
  review that added routing, album descriptions, and enforced accessibility.
- [Phase 3 upload spine](sessions/2026-08-17-phase-3-upload.md) — browser-side resize,
  thumbnail, perceptual hash and sharpness in a worker, with a throttled upload queue.
- [Phase 4 captions, story notes, and alt text](sessions/2026-08-17-phase-4-text.md) — the
  photo editor, per-photo visibility choices, and the grant and share-function fixes that
  had to land before any text could be called hidden.
- [Ask the photograph about itself](sessions/2026-09-01-ask-the-photograph-about-itself.md) —
  edge width saturates at the spacing between neighbouring edges, so every busy photograph read
  the same. Replaced by a ratio of the frame against a re-blurred copy of itself, which moves
  two hundredths with the subject and four tenths with the blur.
- [The crispest quarter measures the subject, not the focus](sessions/2026-08-31-the-crispest-quarter-measures-the-subject.md) —
  the owner's tack-sharp selfie read higher than her blurred photograph, because every real
  photograph has crisp edges somewhere and what moves the reading above that floor is how much
  smooth content the frame holds. A median pooling is now reported beside it, without acting on
  it.
- [The album was measuring the wrong copy of every photograph](sessions/2026-08-31-measured-the-wrong-copy.md) —
  the focus check read the 400px thumbnail while the tiles were drawn from the 2000px stored
  image already in the browser; a whole album landed within a pixel of itself. It now measures
  the stored image at 800px, and each photograph shows its own reading on its tile.
- [The camera's own noise read as sharpness](sessions/2026-08-31-noise-read-as-sharpness.md) —
  a trace of sensor noise made a badly blurred frame measure *sharper* than a sharp one,
  because noise spikes became the only edges left to find; the picture is now smoothed before
  its edges are measured and the edge threshold anchored to its own contrast, and the
  calibration scenes carry noise.
- [The blurriest photographs were the ones it could not judge](sessions/2026-08-31-the-blurriest-photographs-said-nothing.md) —
  heavy blur destroys the edges the measure looks for, so the worst photographs produced no
  reading at all and were reported as impossible to judge; a frame with real tone and no
  measurable edge is now read as blurred.
- [Measuring blur properly, and a home for the old measure](sessions/2026-08-30-edge-width-and-a-home-for-the-old-measure.md) —
  blur advice rebuilt on edge width, which moves by two tenths of a pixel with subject matter
  where the old reading moved five-fold; the old reading now ranks frames inside a
  near-duplicate group, where counting detail is sound.
- [The measure was reading texture, not focus](sessions/2026-08-30-texture-is-not-focus.md) —
  the album comparison offered a sharp portrait as blurred, because fine detail is a property
  of the subject rather than of the focus; the suggestion is off until the reading measures
  edge width instead.
- [The number that ended four rounds of guessing](sessions/2026-08-30-focus-judged-against-its-album.md) —
  a real album read 2 to 15 where synthetic scenes read about 1, so every absolute threshold
  was five times too low; photographs are now judged against their own album's median.
- ["Sharpest" read the lawn](sessions/2026-11-18-sharpest-read-the-lawn.md) — in a night
  burst of children the burst ranking counted the grass and paving, called a frame with a
  child smeared by movement the sharpest, and named a different frame on a phone than on a
  laptop. The verdicts are off the screen; measuring blur inside each person's box, child
  against the same child, ranked the burst correctly and is the next step.
- [The first slideshow](sessions/2026-11-18-the-first-slideshow.md) — Phase 9's first
  slice: a timed slideshow in the existing photo viewer, published captions only even for the
  owner, one photograph fetched ahead to stay within a phone's memory.
- [What each AI feature costs](sessions/2026-11-18-what-each-ai-feature-costs.md) — every
  paid AI call is logged with its feature, tokens and cost at that day's prices, declined
  ones included, and a testing-mode panel shows the totals and averages feature by feature.
- [The first AI draft](sessions/2026-11-18-the-first-ai-draft.md) — album stories drafted
  by Claude from photographs and the owner's words, kept as drafts until used, five free a
  month on the platform's key, with the real cost per draft still to be measured.
- [Eyes read against themselves](sessions/2026-11-15-eyes-read-against-themselves.md) — the
  eye model finds no face on its own in a frame where a person is small, so it reads cut-outs
  of faces the tiled detector found; a laughing face with open eyes already scores 0.26, so a
  blink is judged against the same person in other frames, never against a fixed line. Shown,
  not acted on, until a real blink has been seen.
- [Find the people first](sessions/2026-09-02-find-the-people-first.md) — the first round of
  judging the subject rather than the frame: BlazeFace, self-hosted, reporting on screen and
  acting on nothing, plus five things the plan got wrong that only running it revealed (the
  model is not in the package, the runtime is 11.8 MB, it cannot start in this app's worker,
  the library's default confidence finds faces in noise, and the model sees a 128×128 frame).
- [Calibrated at a size we do not use](sessions/2026-09-01-calibrated-at-a-size-we-do-not-use.md) —
  the blur threshold, the denoise width and the re-blur span were all fitted against 400px
  frames while the app measured at 800px, because the harness restated the size instead of
  importing it; the harness now models the real chain, the constants are re-derived, and the
  line moved to 0.46 with margin against the owner's own sharp selfie.
- [Making the focus check state its own result](sessions/2026-08-29-focus-check-says-what-it-did.md) —
  per-photograph failures were reported but a failure of the whole pass was not, so three
  different states still looked identical; the album now names what the check read and the
  softest reading it found.
- [Silence that could not be told apart from success](sessions/2026-08-29-focus-failure-made-visible.md) —
  the focus check reported "nothing to say" whether it had measured a photograph or failed to
  read it at all, which made three rounds of debugging blind; failures are now named on
  screen and the bytes come through the Supabase client rather than a hand-fetched URL.
- [The blur advice that shipped green and saw nothing](sessions/2026-08-29-focus-measured-wrong.md) —
  why the first version flagged nothing in a real album: blur measured after the photograph
  had been shrunk twice, and 8-bit rounding read as detail. Both faults are now guarded by
  tests that go through the real reduction.
- [Blurred photographs the cleanup could not see](sessions/2026-08-28-blurred-photos.md) —
  judged the sharpest part of each frame against its own contrast rather than averaging the
  whole picture, so a single out-of-focus photograph is offered for removal while fog and
  blurred backgrounds are left alone; measured when an album opens, so albums that were
  already full are covered.
- [Album first fold and image sharpness](sessions/2026-08-22-album-first-fold.md) — served
  full-size images to studio tiles, collapsed the drop zone for albums that already hold
  photos, and withdrew the masonry/grid choice after finding the two indistinguishable and
  masonry's reading order wrong.
- [Search her own words](sessions/2026-11-20-search-her-own-words.md) — Phase 10's first
  slice: one search box over everything the owner has written, hidden text included, as an
  owner-only database function; why plain matching over English text search, and why the
  phone budget moved.
- [Accessibility advisories, real and not](sessions/2026-11-21-accessibility-advisories.md) —
  seven real faults fixed from AEE's report (silent photo stepping, silent story notes, focus
  lost after choosing a cover or opening the story form, an unheard upload count, a missing
  heading and landmark), and why the rest were left as false positives.

When adding or materially changing a document under `docs/`, update its entry here.
