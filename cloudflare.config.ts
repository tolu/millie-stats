import { bindings, defineConfig } from "cf/config";

/**
 * What `.dev.vars` may hand the local worker.
 *
 * The Vite plugin passes a `.dev.vars` key to the worker only if it is a
 * declared binding; anything else is dropped without a word, so login bypass
 * and the API keys silently vanish locally.
 *
 * Never declared for `production` (what `cf build` and `cf deploy` use): a
 * declared secret becomes a required one, and deploy refuses to run while any
 * is unset on the Worker. The API keys are optional by design — the app says
 * what is missing — and DEV_BYPASS_AUTH must never exist there at all. Left
 * undeclared, a deploy keeps the secrets already set on the Worker.
 */
const localSecrets = {
  APP_PASSPHRASE: bindings.secret(),
  COOKIE_SECRET: bindings.secret(),
  ANTHROPIC_API_KEY: bindings.secret(),
  GEMINI_API_KEY: bindings.secret(),
  DEV_BYPASS_AUTH: bindings.secret(),
};

export default defineConfig(({ mode }) => ({
  // An identifier, not a credential (see ACCOUNT in src/Footer.tsx). Without it
  // cf takes the account from whoever is logged in, and asks if there are several.
  accountId: "25b5c1e5fa76ec2926c5e103e9662f5d",
  worker: {
    name: "millie-stats",
    compatibilityDate: "2026-11-23",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./src/worker.ts",
    observability: {
      enabled: true,
    },
    assets: {
      notFoundHandling: "single-page-application",
    },
    env: {
      DB: bindings.d1({
        name: "millie",
        id: "d6f1686c-afce-49c9-8faf-e693579de54f",
      }),
      // Photo bytes only. D1 indexes them; the bucket never answers a request
      // directly — every read goes through the worker so it stays behind the
      // same login as the rest of the journal.
      PHOTOS: bindings.r2({
        name: "millie-photos",
      }),
      ...(mode === "production" ? {} : localSecrets),
    },
  },
}));
