# Rehoteq Stores

Vendor storefront app for Nigerian small businesses: custom store links, product uploads, WhatsApp ordering, reviews, and "Pay Small-Small" (Ajo) installment groups.

- Live site: https://shop.rehoteq.com
- Stack: vanilla JavaScript (single-page, inline app code), Firebase compat SDKs v10.12.0 (Auth + Firestore), Flutterwave Checkout v3, Firebase Hosting, Cloudflare in front.
- Firebase project: `rehoteq-store` (Web API config is client-side, as served publicly).
- This copy was recovered from the live site on Dec 24, 2026 (index.html, sw.js, manifest.json); the original hosting project lives under an older Google account.

## Structure
- `index.html` - the entire app (HTML, CSS, and inline JavaScript)
- `sw.js` - service worker (app-shell cache)
- `manifest.json` - PWA manifest (inline SVG icons)
