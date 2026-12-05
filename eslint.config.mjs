// ESLint 9 flat config (FND-05). Replaces .eslintrc.json ("extends": "next/core-web-vitals").
import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextCoreWebVitals,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "node_modules/**",
    "next-env.d.ts",
    // Archive of earlier AI deliverables: stale code copies, not part of the app.
    "Claude outputs/**",
  ]),
]);
