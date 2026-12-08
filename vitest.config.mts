import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// FND-02 phase 1 (ADR-0008, M1-step2-plan §3.2): pure unit tests for src/lib.
// Node environment, no globals (tests import describe/it/expect from "vitest"
// so `tsc --noEmit` stays happy), `@/` alias mirrors tsconfig "paths".
//
// Time zone: CI runs `TZ=UTC npm test`. Date logic in src/lib still uses the
// process's local zone (known issue #13 / TIME-01), so default to UTC locally
// too, otherwise results differ between a laptop in Prishtina and CI. An
// explicit TZ (e.g. TZ=Europe/Belgrade) is respected for deliberate runs.
process.env.TZ ??= "UTC";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // tests/db needs a running local Supabase: only vitest.db.config.mts (`npm run test:db-api`).
    exclude: ["**/node_modules/**", "**/.git/**", "tests/db/**"],
    globals: false,
    // QA PR 3.3: some tests start a child node process (the CI guard scripts) or
    // import a whole page inside the test body. Under load on a cold Windows run
    // they took up to ~2.4 s (stress run, 3 suites at once) against the 5 s
    // default — the likely cause of the one-off first-run failure the PRC-00
    // implementer saw (not reproduced in 15 runs). 20 s still catches real hangs.
    testTimeout: 20_000,
  },
});
