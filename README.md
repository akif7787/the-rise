# The Rise

The Rise is a static HTML/CSS/JavaScript website with Supabase Auth, PostgreSQL and Storage, plus Vercel server functions for public submissions, private evidence links and email.

## Files and data flow

- `supabase-bridge.js` reads public records and validates Newsroom membership.
- `newsroom-store.js` holds the browser cache and stages Newsroom changes.
- `site-bootstrap.js` loads current cloud content before running page renderers.
- `script.js` renders public pages; changed content refreshes on return to the tab, reconnection and every 60 seconds while visible.
- `newsroom.js` submits each editing action to one database transaction. Success messages and form resets occur only after the transaction succeeds. Failed transactions keep the previous cache and form input.
- `public-forms.js` sends article, nomination, advertising, recruitment, contact and newsletter forms to `api/submit.js`. Public form submissions are not treated as saved until the server confirms them.
- `api/submission-files.js` gives authorised reviewers private image links valid for five minutes.
- `api/send-email.js` verifies sender roles, batches newsletter mail in groups of 100, rate limits requests and protects retry delivery with idempotency keys.

Public content comes from the database once a table has loaded successfully. Deleted cloud records are removed from the cache; same-ID edits replace old content. Missing article/story/author IDs show an unavailable page instead of unrelated content. A failed initial cloud read displays a warning and uses the available cache.

## Production setup / deployment order

The source changes alone do not apply SQL or configure the hosting account. This checkout does not contain a Supabase administrative credential or a verified Vercel deployment session.

1. Back up the existing Supabase database. For an existing project, run **only** `migrations/20261205_reliable_newsroom.sql` in that project's SQL editor. For a new project, first run `supabase-schema.sql`, then the migration. The migration is rerunnable.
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
