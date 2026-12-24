# Noriu tango: Cloudflare setup

The site is one Cloudflare Worker:

- `public/` is the static site, served as is.
- The pages are `public/lt.html` (noriutango.lt/lt) and `public/en.html` (noriutango.lt/en). They share `styles.css` and `site.js`.
- `public/lt/seminar.html` and `public/en/seminar.html` are the March 2027 seminar pages (noriutango.lt/lt/seminar and /en/seminar). To share one link for everyone, use noriutango.lt/seminar: it opens in the visitor's language.
- `worker/index.js` sends visitors of noriutango.lt to `/lt` or `/en`: first by what they chose in the language picker, then by their browser's language. It also handles `POST /api/signup`. It checks the honeypot and the Turnstile token, validates the fields and emails you the answers.
- `wrangler.jsonc` is the config.

You only do this once. The steps that need your accounts are yours; everything else is already in the code.

## 1. Put your domain on Cloudflare

1. Create a free account at <https://dash.cloudflare.com> and choose **Add a domain**.
2. Cloudflare copies your existing DNS records. Check them, especially any MX records if you already receive email on this domain.
3. At your registrar, replace the nameservers with the two Cloudflare gives you. This can take from minutes to a few hours.

## 2. Set up email sending

1. In the dashboard: **Email Service → Sending**, and add your domain. Cloudflare adds the DNS records it needs.
2. **Email Service → Email Routing → Destination addresses**: add the inbox where you want signups, then click the link in the confirmation email. On the free plan, Workers can only send to verified addresses.
3. `MAIL_FROM` in `wrangler.jsonc` is already `labas@noriutango.lt`. It doesn't need to be a real mailbox.
4. The inbox (`MAIL_TO`) is **not** in `wrangler.jsonc`, because this repo is public. You set it as a secret in step 4.

## 3. Create the Turnstile widget (anti-bot)

1. Dashboard: **Turnstile → Add widget**. Add your domain as hostname (and `localhost` if you want to test with real keys). Mode: **Managed**.
2. The **site key** is already in `public/lt.html` and `public/en.html` (the `cf-turnstile` element). It's public by design.
3. Keep the **secret key** for step 4. Don't put it in any file.

## 4. Deploy

```bash
npx wrangler login
```

```bash
npx wrangler secret put TURNSTILE_SECRET
```
(paste the Turnstile secret key when it asks)

```bash
npx wrangler secret put MAIL_TO
```
(type your verified inbox address when it asks)

```bash
npm run deploy
```

The site is now on `noriutango.<your-subdomain>.workers.dev`. Submit the form once and check that the email arrives.

## 5. Connect your domain

Dashboard: **Workers & Pages → noriutango → Settings → Domains & Routes → Add → Custom domain**. Add `noriutango.lt`, and `www.noriutango.lt` if you want it too. Cloudflare creates the DNS records and the HTTPS certificate.

The old GitHub Pages copy has been retired: its workflow is deleted and Pages is unpublished.

## Everyday use

- **Change the site:** edit files in `public/` (text changes go in both `lt.html` and `en.html`), then run `npm run deploy`.
- **Prices, teachers, dates or times:** these appear in the page text, the FAQ and the `application/ld+json` block at the top of `lt.html` and `en.html`, which search engines and AI assistants read. Change them in all of those places. The seminar pages have the same kind of block, and their form shows prices too: the early price in the text and the price from 1 February in `data-later`.
- **New page:** add it to `public/sitemap.xml`. `public/robots.txt` tells crawlers where the sitemap is.
- **Seminar topics and times:** topics appear in the programme, the registration form and the `application/ld+json` description in both seminar pages, and in the `SEMINAR` list in `worker/index.js` (used in the emails). Times are in the programme, the schedule under "When & where" and the same `ld+json` block. Change them in all of those places.
- **After the seminar:** delete the block marked `SEMINAR BANNER` in `lt.html` and `en.html`, and the two seminar pages from `public/sitemap.xml`.
- **Test locally:**

  ```bash
  npm run dev
  ```

  This uses `.dev.vars` (copy it from `.dev.vars.example` if it's missing). The page now has the real site key, so to submit the form locally either add `localhost` to the widget's hostnames and put the real secret in `.dev.vars`, or temporarily swap in the test site key `1x00000000000000000000AA`. Emails aren't sent locally; Wrangler prints them in the terminal instead.
- **Logs:** dashboard → Workers → noriutango → **Logs** shows failed sends and rejected Turnstile checks.

## Spam protection

- **Turnstile:** an invisible check for most visitors that stops automated submissions. The server verifies every token with Cloudflare.
- **Honeypot field:** bots that fill in the hidden "website" field get a fake "thanks", and nothing is sent.
- **Field limits:** the server checks lengths and the email format, and strips line breaks from the subject.
- **More if needed:** if spam still gets through, add a Cloudflare rate-limiting rule for `/api/signup` (Security → WAF → Rate limiting rules).
