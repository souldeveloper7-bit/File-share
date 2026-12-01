# FlashDrop Pro V6.6

Phone-friendly private cloud file exchange. Normal upload limit 100 MB; authenticated admin 500 MB. Transfers expire after 1–7 days. Six-digit codes are bearer credentials; encryption is server-managed (not true E2EE). Do not use short codes for confidential material.

## Setup

1. Node.js 22+; run `npm ci`, then `npm test` and `npm run build`.
2. Create a Vercel project with framework Other, build command `npm run build`, output directory `public`, install command `npm ci`.
3. Use a private Vercel Blob store and a MongoDB Atlas database named flashdrop. Set the environment variables in .env.example via Vercel settings. Keep all real values out of Git.
4. Optional Supabase private gateway: use a restricted token and the private flashdrop-private bucket. B2/R2/Drive remain disabled until verified credentials and configuration exist. The application caps are reservations, not a guarantee of free cloud usage.
5. Configure a strong admin password and a unique 32-byte hex wrapping key. Keep a secure backup of the master key; changing or losing it prevents existing managed files and authenticator seeds from being decrypted. Never expose it in client code.
6. Open /admin.html, log in, enter the current password in Two-factor authentication, select Set up authenticator, enter the setup key in a time-based authenticator, save all eight one-time recovery codes offline, then confirm the six-digit authenticator code. Enrollment is optional until confirmed. Use a fresh OTP or unused recovery code at subsequent login. Disabling 2FA requires the password and a fresh factor, and invalidates old sessions.
7. Check storage health from the admin panel. Never delete MongoDB metadata manually to hide failed cloud deletion. B2 authentication must be restored for old B2 cleanup.

## Transfers

Client-side AES-256-GCM format FDV5 is backward compatible. The browser streams encrypted chunks instead of accumulating a second complete ciphertext file. With sufficient IndexedDB quota it stages encrypted transport chunks locally and can recover a fully staged interrupted upload after reload; incomplete encryption needs cancellation/restart. Direct streaming uses bounded memory and same-page resume. Local staging retains only ciphertext and upload-scoped credentials, not the plaintext or file key. On success or cancellation it attempts to clear the staging data. Private browsing, browser eviction or another tab can affect recovery. On browsers without streaming file save, decrypted output still needs a Blob and may exceed device memory at 500 MB.

Upload requests use client-generated random tokens, per-chunk receipts, idempotent allocation/finalization, write leases and token-authenticated cancellation. Pending uploads idle for two hours become eligible for cleanup; the Hobby daily cron means physical cleanup can be delayed. Failed deletion retains metadata and reservations for retry. Storage health checks use small synthetic private objects and may consume free-tier requests. They do not automatically migrate a partially written transfer to a different provider.

## Test and release

`npm ci` installs locked dependencies; `npm test` runs all tracked tests. `npm audit --omit=dev` checks current advisories. Use synthetic test files only for live smoke tests. Do not print credentials or user transfer codes in logs. QR and PWA work without external QR services; platform-specific installation and share sheets require actual device testing.

YASH BUILD
