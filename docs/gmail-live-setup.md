# Live Gmail setup

CareerOS uses read-only Gmail OAuth, encrypted refresh tokens, Pub/Sub push notifications,
and a DB-backed worker. Local secrets are already generated in `.env`; the Google-side values
still have to be supplied.

## Environment variables

Already generated locally (do not commit or share):

| Key | Purpose |
| --- | --- |
| `TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte AES key for OAuth tokens |
| `PUBSUB_VERIFICATION_TOKEN` | Shared secret appended to the push endpoint as `?token=` |
| `CRON_SECRET` | Bearer secret for `POST /api/cron/process-jobs` |

Still required in `.env`:

| Key | Example |
| --- | --- |
| `GOOGLE_CLIENT_ID` | `...apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret |
| `GOOGLE_REDIRECT_URI` | `http://localhost:3000/api/gmail/callback` locally, or `https://<host>/api/gmail/callback` in production |
| `GMAIL_PUBSUB_TOPIC` | `projects/<PROJECT_ID>/topics/<TOPIC_ID>` |
| `GMAIL_PUBSUB_AUDIENCE` | `https://<public-host>/api/gmail/webhook` (must match the subscription audience) |
| `GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL` | `<push-auth-sa>@<PROJECT_ID>.iam.gserviceaccount.com` |

`DATABASE_URL` and `AUTH_SECRET` are already configured. Also set `GMAIL_STATE_SECRET` to a value different from `AUTH_SECRET`; the OAuth state token is rejected as a session token.

The connect flow uses PKCE S256. The verifier is stored in the same httpOnly state cookie as the signed state token; in-flight OAuth flows started before this change must be restarted. Gmail detections are always pending manual review — sender-controlled email content never marks an application as `APPLIED` automatically.


## Google Cloud console

1. Select the **same** project for OAuth, Pub/Sub, and the Gmail watch request.
2. Enable the **Gmail API** and **Pub/Sub API**.
3. Configure the OAuth consent screen. If the app is in *Testing*, add the Gmail address you
   will connect as a test user.
4. Create an **OAuth client ID** of type *Web application*. Add the exact redirect URI from
   `GOOGLE_REDIRECT_URI` to *Authorized redirect URIs*.
5. Create a Pub/Sub **topic**. Grant `gmail-api-push@system.gserviceaccount.com` the role
   *Pub/Sub Publisher* on that topic; otherwise Gmail watch registration fails.
6. Create a **service account** for push authentication. Grant the Pub/Sub service agent
   `service-<PROJECT_NUMBER>@gcp-sa-pubsub.iam.gserviceaccount.com` the role
   *Service Account Token Creator* on that service account.
7. Create a Pub/Sub **push subscription** on the topic:
   - Endpoint URL: `https://<public-host>/api/gmail/webhook?token=<PUBSUB_VERIFICATION_TOKEN>`
   - Authentication: enabled, using the service account from step 6
   - Audience: exactly the value of `GMAIL_PUBSUB_AUDIENCE`
8. Pub/Sub push endpoints must be publicly reachable over HTTPS. For local testing, expose
   port 3000 with a trusted HTTPS tunnel (for example `ngrok http 3000`) and use that URL as
   the endpoint/audience host. The OAuth redirect can remain `localhost` when testing locally.

Equivalent `gcloud` commands (replace placeholders):

```bash
gcloud services enable gmail.googleapis.com pubsub.googleapis.com
gcloud pubsub topics create gmail-confirmations
gcloud pubsub topics add-iam-policy-binding gmail-confirmations \
  --member=serviceAccount:gmail-api-push@system.gserviceaccount.com \
  --role=roles/pubsub.publisher
gcloud iam service-accounts create careeros-push-auth
gcloud projects add-iam-policy-binding <PROJECT_ID> \
  --member=serviceAccount:service-<PROJECT_NUMBER>@gcp-sa-pubsub.iam.gserviceaccount.com \
  --role=roles/iam.serviceAccountTokenCreator
gcloud pubsub subscriptions create careeros-gmail-push \
  --topic=gmail-confirmations \
  --push-endpoint="https://<public-host>/api/gmail/webhook?token=<PUBSUB_VERIFICATION_TOKEN>" \
  --push-auth-service-account="careeros-push-auth@<PROJECT_ID>.iam.gserviceaccount.com" \
  --push-auth-token-audience="https://<public-host>/api/gmail/webhook"
```

## Worker scheduling

Gmail jobs are stored in the database and processed by an authenticated endpoint. Call it
every 1–5 minutes (watch renewal is re-queued automatically every 6 days):

```bash
curl -X POST https://<public-host>/api/cron/process-jobs \
  -H "Authorization: Bearer <CRON_SECRET>"
```

`GET` is also accepted with the same bearer header for providers such as Vercel Cron.
Use your scheduler of choice (system cron, Windows Task Scheduler, Vercel Cron, etc.).

## Build and verify

Prisma migrations now live in `prisma/migrations/`. Review
`audit-report/DATABASE-MIGRATION-GUIDE.md` and apply them with `prisma migrate deploy`
against a backed-up database. Do not use `db push --force-reset`.

Next.js bakes server environment values into the production bundle, so after changing `.env`:

```bash
npm run build
npm run start
```

Then:

1. Open `/settings` — all three config indicators must be enabled before **Connect** is usable.
2. Connect the Gmail account; the callback queues a watch registration and full sync.
3. Run the cron endpoint once and confirm both jobs complete without errors.
4. Send yourself a confirmation-shaped email and verify it appears under
   *Email confirmations to review* and stays pending until you explicitly confirm it.
5. Deliver the same signed Pub/Sub message twice and confirm only one sync job is queued.
6. Disconnect Gmail and confirm Google revocation is attempted and raw email metadata is redacted.

## Token encryption and retention

New Gmail tokens are encrypted with AES-256-GCM v2 and bound to the user context with AAD.
During key rotation set `TOKEN_ENCRYPTION_KEY_PREVIOUS` to the old key, deploy, then rewrite
stored tokens on reconnect; remove the previous key only after all tokens use v2. Disconnect
revokes Google tokens and clears detection `metadata`/`notes` while preserving application
records and user-visible detection history.
