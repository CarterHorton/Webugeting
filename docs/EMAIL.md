# Email setup (Resend free plan + carterbhorton.com)

The app sends three kinds of email: password reset links, "sign in with Google" notes for Google-only accounts, and the Sunday leaderboard email (to people who opted in). It sends through [Resend](https://resend.com) from **`noreply@mail.carterbhorton.com`**.

Until `RESEND_API_KEY` is set, nothing is sent: emails are only logged (the subject only, in production).

## Why a subdomain

Sending from `mail.carterbhorton.com` instead of `carterbhorton.com` keeps app email separate:
- Its DNS records don't touch any email you use on the main domain (e.g. a personal inbox).
- If app email ever gets marked as spam, your main domain's reputation isn't affected.

## One-time setup (about 15 minutes, free)

1. **Create a Resend account** at resend.com (the free plan needs no card).
2. **Add the domain:** Resend dashboard → Domains → Add domain → enter `mail.carterbhorton.com`.
3. **Add the DNS records Resend shows you** wherever carterbhorton.com's DNS is hosted. Copy the exact names and values from Resend, since they're specific to your account. Typically:
   - a **TXT** record for DKIM (name like `resend._domainkey.mail`)
   - an **MX** and a **TXT (SPF)** record on a `send.mail` name (for bounce handling)

   If the DNS is on Cloudflare: dashboard → carterbhorton.com → DNS → Records → Add record. Set each record to **DNS only** (grey cloud); mail records can't be proxied anyway. If Resend offers to add the records to Cloudflare automatically, that works too.
4. **Recommended, add DMARC:** if carterbhorton.com doesn't have one yet, add a TXT record named `_dmarc` with value `v=DMARC1; p=none;`. Gmail and Yahoo increasingly expect a DMARC record. `p=none` only monitors; it never blocks your mail.
5. **Wait for "Verified"** in Resend (usually minutes, sometimes up to a few hours while DNS spreads).
6. **Create an API key:** Resend → API Keys → Create. Give it **Sending access** only, restricted to `mail.carterbhorton.com`.
7. **Give the key to the Worker** (it's stored encrypted by Cloudflare, never in the repo). Paste the key when prompted:
   ```
   npx wrangler secret put RESEND_API_KEY --config worker/wrangler.toml
   ```
   `EMAIL_FROM` is already set in `worker/wrangler.toml`.
8. **Test it:** on the live site, use "Forgot password?" with your own account's email. The email should arrive within a minute. If it doesn't, check the Worker logs (Cloudflare dashboard → Workers → webugeting-api → Logs) for `password reset email failed`, and check Resend → Emails for the delivery status.

## Limits

The free plan allows 100 emails a day (per Resend's docs; check resend.com/pricing for current limits). The app caps reset emails at 3 per account per hour. If the Sunday email list ever approaches 100 people, the leaderboard emails will need batching across days or a paid plan.

## Local development

With `ENVIRONMENT=development` in `worker/.dev.vars` and no `RESEND_API_KEY`, the full email text is printed to the `wrangler dev` console, so you can copy reset links from there. Never set `ENVIRONMENT=development` in production.
