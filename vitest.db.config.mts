import { defineConfig } from "vitest/config";

// FND-02 phase 2b (PR 3.2, M1-step3-plan §3): real-login tests against a LOCAL Supabase stack
// (Auth + PostgREST). Separate from vitest.config.mts so `npm test` stays database-free.
// Run with `npm run test:db-api` after `supabase start`, scripts/db/seed-auth-users.mjs and the
// seed (see docs/engineering/testing-strategy.md). Needs SUPABASE_API_URL, SUPABASE_ANON_KEY,
// SUPABASE_JWT_SECRET and TEST_USER_PASSWORD in the environment.
//
// The tests write to the database (a payment is inserted and deleted again), so files run one
// after the other, never in parallel.
process.env.TZ ??= "UTC";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    globals: false,
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
