# The Rise

The Rise is a static HTML/CSS/JavaScript website with Supabase Auth, PostgreSQL and Storage, plus Vercel server functions for public submissions, private evidence links and email.

## Files and data flow

- `supabase-bridge.js` reads public records and validates Newsroom membership.
- `newsroom-store.js` holds the public browser cache and stages Newsroom changes in a separate, per-tab session cache, so public refreshes cannot overwrite private queues or paused campaigns.
- `site-bootstrap.js` loads current cloud content before running page renderers.
- `script.js` renders public pages; confirmed changes notify other tabs immediately. Public pages subscribe to a Supabase Realtime revision signal, with a five-second version check for missed events and refresh on focus/reconnection.
- `newsroom.js` submits each editing action to one database transaction. Success messages and form resets occur only after the transaction succeeds. Failed transactions keep the previous cache and form input.
- `public-forms.js` sends article, nomination, advertising, recruitment, contact and newsletter forms to `api/submit.js`. Public form submissions are not treated as saved until the server confirms them.
- `api/submission-files.js` gives authorised reviewers private image links valid for five minutes.
- `api/send-email.js` verifies sender roles, batches newsletter mail in groups of 100, rate limits requests and protects retry delivery with idempotency keys.

Public content comes from the database once a table has loaded successfully. Deleted cloud records are removed from the cache; same-ID edits replace old content. Missing article/story/author IDs show an unavailable page instead of unrelated content. A failed initial cloud read displays a warning and uses the available cache.

## Production setup / deployment order

The source changes alone do not apply SQL or configure the hosting account. This checkout does not contain a Supabase administrative credential or a verified Vercel deployment session.

1. Back up the existing Supabase database. For an existing project, run `migrations/20261205_reliable_newsroom.sql` if not already applied, then `migrations/20261206_live_content.sql` in that project's SQL editor. For a new project, first run `supabase-schema.sql`, then both migrations in date order. Both migrations are rerunnable.
2. Configure the server environment in Vercel using `.env.example`. `SUPABASE_SERVICE_ROLE_KEY` is required for public submissions, shared request limits and private image signing. Never put this credential in frontend code. `RESEND_API_KEY` and a verified `RESEND_FROM_EMAIL` are needed for email. Forms can be saved without email; the user is told if notification delivery is unavailable.
3. Deploy this full checkout to Vercel with no framework/build step and the repository root as the output directory. Server routes under `api/` must be deployed with the static files. Do not deploy only the HTML/JavaScript files.
4. Coordinate the migration and deployment in one maintenance window: the migration disables the old direct public inserts, and the updated Newsroom requires the transaction RPC. An old frontend and the new policies are not a supported combination.
5. Verify with a staging account: submit a form with a small image; open the review; publish; open the resulting URL in a fresh browser; edit; delete; restore; pause/resume a campaign; sign out. Verify actual email delivery separately with a controlled test recipient.

Creating a Team entry grants a role to an email; it does not create an Auth account or set its password. Invite the same email through Supabase Auth. There is no local password/passcode login. At least one Admin must remain.

### Database migration

The migration:

- moves the old public recycle bin into a private `newsroom_settings` table;
- restricts publishing to Admin/Editor and campaign/team changes to Admin;
- adds `newsroom_apply_changes`, an RLS-enforced transaction for related writes;
- adds a last-admin removal/demotion safeguard;
- adds private submission attachments and a storage bucket;
- adds a shared server request limiter;
- moves the existing `akif` profile into `authors` without replacing an edited profile or restoring a tombstoned profile.

Moderator accounts can review/reject submissions and manage the permitted private queues; they cannot directly publish or delete public stories. The database enforces this, not just the UI.

## Uploads and privacy

Public submissions accept up to four JPG, PNG, GIF or WebP images, with a combined limit of 2 MB. The server validates file signatures, stores evidence in a private bucket, and saves its paths with the submission. Reviewers must intentionally upload a chosen publication image to the public media bucket; private proof files are never automatically exposed on a story.

Admin publication images may be up to 8 MB; campaign MP4/WebM videos may be up to 20 MB. Failed media uploads do not fall back to unreliable base64 data stored in localStorage. The recycle bin and campaign history are not publicly readable. A submission retry reuses its request ID. Uploaded evidence is retained when a database response is ambiguous, so a retry cannot delete a successfully saved file; expired unreferenced uploads can be cleaned up administratively.

## Development and validation

```sh
npm ci
npm test
npm run test:database
npm run test:browser
```

`npm test` uses mocked HTTP calls and sends no emails. Database tests use an isolated in-memory PostgreSQL runtime (PGlite), including RLS policies and transaction rollback. Browser tests use isolated Playwright contexts and intercept every network request; they do not write to the live project. On macOS they use installed Google Chrome. Otherwise install Playwright Chromium or set `CHROME_PATH`.

A static HTTP server is sufficient for layout previews, but `/api` forms need Vercel or `vercel dev`. Opening a file directly is not a full application test.

The dashboard labels analytics as the latest 500 recorded events. Unique visitors and actual impressions are not measured. Browser-local ad counters are labelled as such, rather than presented as global reach.

Third-party fonts, images and advertising delivery are not exercised by the isolated tests. Production credentials, the live migration state, storage upload permissions and actual email delivery must be checked after deployment.

## December 6 update: reading experience and immediate updates

- Newspaper previews convert rich editorial HTML into plain-text excerpts, preserving readable text and entities. Mobile keeps a compact two-column paper with a slight tilt.
- Article content preserves the uploaded cover and inline photos. Rich HTML saved as one body entry is split at its actual paragraph boundaries for ad placement. Unsupported formatting is unwrapped without dropping its text; executable elements are removed.
- In **Ads → Target Placements**, choose **Article · First reading break**, **Second reading break (long reads)**, or **End of story**. Each position can have its own campaign. The first two sit around one-third and two-thirds through articles with at least four paragraphs. Shorter articles have one reading break plus the optional end placement, avoiding consecutive advertisements. No active campaign means no empty box or default third-party ad in these positions. Existing `article_inside` campaigns fill all available article positions; explicit position campaigns take precedence, then article-wide, then all-site campaigns. Start/end dates, edit, pause/resume and delete remain available.
- Admin lists now paginate to the end, including when the API response cap is lower than the requested page size. Related-article cards are cleared before rerendering, preventing duplicates on live refresh.
- The new migration creates a read-only public revision row and transactional triggers on public content tables. Only that revision row is added to the Realtime publication; no private queues or recycle-bin data are published. It follows [Supabase's Postgres Changes setup](https://supabase.com/docs/guides/realtime/postgres-changes).
- Apply `migrations/20261206_live_content.sql`, then deploy the full checkout to enable remote live notifications. Without the migration or WebSocket connectivity, public pages still refresh through polling. Network latency, hidden/suspended tabs and offline devices prevent a guarantee of instantaneous delivery; returning to a tab triggers a fresh read.

Validation commands remain `npm test`, `npm run test:database`, `npm run test:browser`. These are isolated tests; they do not apply production migrations, deploy Vercel, or send email. The browser suite covers formatted excerpts, 320/390/580px paper dimensions, inline images/ad selection and removal, 1,003 subscribers with a simulated 137-row cap, remote notifications/polling and a second tab observing admin save/pause. The database suite checks that failed transactions do not advance the public revision and anonymous clients cannot alter it.


## Homepage lead news section

The section between the hero area and The Rise Select reads `news_articles` through the existing Supabase bridge. The newest published record is the large lead; the next three are the side list. Articles → Edit/Publish/Delete controls those records; edits preserve their publication order, and deleting the lead promotes the next record. Empty databases do not display invented stories. The synopsis is plain text from the dek or article body, and each image/headline opens the corresponding article.

The sidebar opportunity card reads the first `site_settings.ambassadorCirculars` item, maintained under Recruitment → Ambassador/Volunteer calls. Its title, campus, description and perks come from that saved call. The Join link preselects the corresponding track on the ambassador application page. With no calls, the card is hidden. No additional schema change is needed for this section; it uses the live-update mechanism described above.

### Photo Collage (Newsroom)

Open **Newsroom → Photo Collage**. Admin, Editor and Moderator roles can use it.
This is separate from the existing Photo Card Studio. It supports up to 40 layers,
multiple local PNG/JPEG/WebP photos, transparent cutouts and logos, text in Bengali
or English, typography, shadows/outlines, masks, crop/zoom, rotation, image effects,
layer visibility/locking/order, Undo/Redo, and full-resolution PNG export.
Three editable starting layouts are included. Regular photos are not automatically
cut out: import transparent PNG/WebP portraits for manual cutout collages.
**Save project** downloads an editable JSON file with embedded photos; **Open
project** restores it. Drafts are not uploaded or synced to the newsroom database.
Keep a project download before leaving. Uploaded images are optimized to at most
1600 px; original full-resolution assets should be kept separately.

AI setup (deployment owner / Antigravity):

1. Set `GEMINI_API_KEY` as a **server-only** environment variable. Never add a real
   key to HTML, JavaScript, project files, Git, browser storage or chat.
2. Set `GEMINI_IMAGE_MODEL` to an image-capable Interactions API model available to
   that Google project (default `gemini-nano-banana-2.1`). Enable Google billing and
   the required model access. The implementation follows Google's image-generation
   REST guide: https://aistudio.google.com/docs/image-generation (Api-Revision
   `2026-05-20`). Model availability must be confirmed on the real account.
3. The existing `SUPABASE_SERVICE_ROLE_KEY` and `consume_public_request` RPC from
   the reliability migration are required for persistent rate limiting. The new
   route verifies the user's Supabase session and newsroom role; no new database
   migration is needed for this editor. Keep existing Supabase authentication and
   team-role RLS configured. The key is used only on the server.
4. Deploy local files with the existing Vercel workflow. `vercel.json` allows 120
   seconds for `/api/collage-image`. Ensure the hosting plan supports this timeout.
5. Sign in, open Photo Collage, click **Check AI connection**, then generate one
   test image. The status check reports configuration presence, not model/billing
   validation. Confirm generation and download before treating live AI as verified.

AI sends only the entered art direction, two palette colors and the explicitly
chosen references (up to 4) to Google. Requests use `store:false`. Images are
normalized before upload; requests are capped at 3.5 MB and limited to 10 per hour
per member/IP using the existing server rate limiter. Generation has no automatic
retry. Cancelling stops the browser waiting; Google may still process and charge
for an in-flight request. AI output is previewed and only added on user action,
as one image layer; editable text and logos remain separate. This feature does not
automatically publish an article or post to Facebook.

Local verification: `npm test` covers server validation/auth/rate limits with mocked
Google calls. `npm run test:collage` runs isolated browser checks with mock content
and AI responses. Neither test spends credits or writes to the live database.

### Publication refresh — December 2026

All site mastheads, compact menus, footers and Newsroom marks use the supplied
`logo-lockup.png` / `logo-mark.png` identity, with versioned references for cached
browsers. The third-party vignette loader and verification tags were removed from
all 15 public entry pages. Direct Newsroom ad campaigns, scheduling, targeting,
media and tracking remain in place. Empty rental invitations use a separate style
and link to the advertising enquiry form with their size prefilled.

`publication.js` and `publication.css` implement the rental invitations and
`epaper.html`. The homepage retains its original newspaper hero and the rental
cards use the original mint/teal palette. E-Newspaper is linked from navigation and reads the same published
articles, editorials and spotlights as the main website. It is a live two-page
reading edition, not a stored historical issue: the date uses Asia/Dhaka and
refreshes at midnight; content follows the existing public refresh pipeline.
Page one prioritizes news; page two prioritizes profiles and editorials. Original
story dates are shown, including older stories when that is the latest content.
Space-limited excerpts link to complete articles. Empty editions show an honest
empty state, without demo or invented stories. The reader supports page turning,
25–250% manual zoom, fit-to-width, scrolling/panning and A4 two-page printing.

No database migration or new server service is required for this refresh. Deploy
the changed static assets and scripts through the existing hosting workflow.
`npm run test:publication` verifies local pages with mocked content, including
logo consistency, removed third-party tags, responsive layouts, newspaper updates,
PNG screenshots, PDF output and retained admin campaign behavior. `npm test`
continues to cover server and social-preview behavior. These tests do not modify
production content.
