# Public website

Four static pages. No build step, no dependencies, no framework — open
`index.html` in a browser and it works.

```
index.html      Service description, pricing, coverage, contact
terms.html      Terms & Conditions
refunds.html    Cancellation & Refund Policy
privacy.html    Privacy Policy
assets/
  company.js    ← the only file you edit
  logo.svg      the mark, also the favicon
  site.css
  site.js
```

This exists because **a payment gateway will not activate a merchant account
without it.** Their activation team opens your site and looks for a specific
list of things; if any are missing the application bounces back and you lose a
review cycle, which is measured in days.

---

## What a gateway checks, and where it is

| What they look for | Where |
|---|---|
| Clear description of the service | [`index.html`](index.html) — hero and "How it works" |
| Clear pricing in the settlement currency | Services section, all in JOD, tax shown |
| Terms & Conditions | [`terms.html`](terms.html) |
| Refund / cancellation policy | [`refunds.html`](refunds.html) |
| Service delivery timeframe | Callout at the end of "How it works" |
| Privacy policy | [`privacy.html`](privacy.html) |
| Customer service email **on your own domain** | `company.js` → `email` |
| Customer service phone | `company.js` → `phone` |
| Corporate address | `company.js` → `address` |
| Legal name + commercial registration number | `company.js`, shown in every footer |
| Card scheme marks | Hero and footer |
| HTTPS | Comes free from any host below |

A free Gmail address in the contact field is one of the most common reasons an
otherwise fine application is rejected. Use `support@yourdomain.jo`.

---

## Before you deploy

Edit **`assets/company.js`** and nothing else. Every value there currently reads
`[[like this]]`, and while any of them still does, every page shows a red banner
across the top saying the site is not ready to submit. That banner is
deliberate — it is far cheaper than a reviewer finding the placeholder.

Fill the legal name, registration number and address **from the documents
themselves**, not from memory. The gateway checks them character by character
against your commercial registration and your bank certificate, and a mismatch
is a rejection.

---

## Deploy

Any static host works. All three of these are free and give you HTTPS and a
custom domain:

```bash
# Cloudflare Pages
npx wrangler pages deploy apps/website --project-name washy-washy

# Vercel
npx vercel deploy apps/website --prod

# GitHub Pages — push apps/website to a gh-pages branch, or point
# Settings → Pages at this folder
```

Then point your domain at it and confirm `https://` works before you submit
anything. Preview locally with:

```bash
npx serve apps/website
```

---

## Keeping it honest

The prices, the cancellation ladder, the 6-hour subscription freeze and the
retention periods on these pages are not boilerplate — they were written from
the actual constants in
[`apps/api/src/common/business-rules.ts`](../api/src/common/business-rules.ts)
and [`prisma/seed.ts`](../api/prisma/seed.ts).

**If you change a price or a cancellation rule in the code, change it here too.**
A refund policy that does not match what the software does is worse than not
having one: it is the document a customer will quote at you in a chargeback, and
the gateway will side with them.

---

## One thing this cannot do for you

These pages are drafted to describe this business accurately and to satisfy a
merchant review. They are **not legal advice**, and nobody with a Jordanian
practising certificate has read them. Before you take a single real payment,
have a local lawyer review all three — particularly the liability limits in
§8 of the Terms and the data-retention claims in the Privacy Policy, which
have to match what you actually do in practice.
