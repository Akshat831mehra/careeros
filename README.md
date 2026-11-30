This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
# careeros

## Configuration

Copy the required variable names into your own environment/secret manager; do not commit `.env`. See [`audit-report/ENVIRONMENT-CHANGES.md`](./audit-report/ENVIRONMENT-CHANGES.md) for the full list and rollout order.

- Required: `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`, `TOKEN_ENCRYPTION_KEY`, `PUBSUB_VERIFICATION_TOKEN`.
- Gmail: also set `GMAIL_STATE_SECRET` plus the Google OAuth/Pub/Sub variables documented in `docs/gmail-live-setup.md`.
- Local PostgreSQL: set `POSTGRES_PASSWORD` before running `docker compose up`; the host port is bound to loopback by default.
- `npm run setup` applies migrations and loads the curated job-title vocabulary used by role autocomplete. `npm run db:seed-job-titles` refreshes only that vocabulary without creating demo data.
- Demo access is disabled unless `ENABLE_DEMO_LOGIN=true` and `DEMO_EMAIL` are set. The demo seed requires `CAREEROS_SEED_DEMO=true`, `DEMO_EMAIL`, and a bcrypt `DEMO_PASSWORD_HASH`; it never deletes existing records.
- Rate limiting is shared through Postgres. If the app is behind a trusted proxy, set `TRUST_PROXY=true`, `TRUSTED_PROXY_CIDRS`, the correct `TRUST_PROXY_HOPS`, and preferably `RATE_LIMIT_KEY_SECRET`; alternatively set `TRUSTED_IP_HEADER` for an edge that overwrites it. See [`docs/rate-limiting.md`](./docs/rate-limiting.md).

## Database

Prisma migrations live in `prisma/migrations/`. Review [`audit-report/DATABASE-MIGRATION-GUIDE.md`](./audit-report/DATABASE-MIGRATION-GUIDE.md) before applying them. Do not use `prisma db push --force-reset` or run the demo seed against a populated database.

