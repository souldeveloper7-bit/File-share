# Cloudflare migration — staging only

Source: the production Neon-storage commit 5224bd61f5349e6ec0a49319959b17039d2a2e6f.
Do not deploy publicly until end-to-end storage, authentication and download tests pass.

## Hard prerequisites

- Use a Cloudflare-owned workers.dev hostname or an independently owned custom domain. The existing flashdrop-pro.vercel.app hostname cannot be transferred to Cloudflare.
- Supply existing production secrets privately via the Cloudflare dashboard. Vercel sensitive values cannot be retrieved after saving. Preserve the exact FLASHDROP_KEY_WRAP_V1 value; never rotate it as part of this migration, since it protects existing transfer keys and Box OAuth tokens.
- Copy the production MongoDB connection, existing Vercel Blob token, Supabase gateway URL/bucket/token, Box client credentials/folder/user IDs, both Neon endpoint/region/bucket/access credentials, admin password and cron secret, and matching enabled flags from the owner's secure originals. Do not commit or print values. R2 is not activated; do not enable billing automatically.
- Preserve original MongoDB collections and storage object paths. Do not delete or migrate files by copying plaintext.
- Verify Box OAuth callback allow-list for the new hostname. Update Telegram navigation and webhook URL only after the new site passes verification.

## Remaining engineering gates

The adapter in cloudflare/adapter.js is a tested foundation, not a complete deployment.
1. Bundle all existing API routes for Workers Node.js compatibility; serve only the generated public directory as static assets. Preserve CSP and other security headers.
2. Make MongoDB connections and provider request state invocation-scoped (Workers sockets cannot be reused across unrelated request contexts). Verify MongoDB Atlas driver compatibility, CPU, subrequest budgets, and existing network access without broadening access unnecessarily.
3. Verify private Blob, Supabase, Box and both Neon pools individually with synthetic encrypted objects and confirmed cleanup. Retain legacy read paths. Keep disabled providers disabled.
4. Confirm upload/download integrity, code lookup limits, admin authentication/TOTP, cancellation, expiry, cleanup, Telegram webhook and Box callback on the new origin.
5. Only after those gates pass, deploy production and provide the new URL. Do not label the preview as working file transfer before tests.

Official references: https://developers.cloudflare.com/workers/tutorials/connect-to-mongodb-atlas/ and https://vercel.com/docs/environment-variables/sensitive-environment-variables.
