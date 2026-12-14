import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The packages resolve to their TypeScript sources in tests.
  resolve: { conditions: ["tibum-source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["tibum-source", ...defaultServerConditions] } },
  test: {
    include: ["test/**/*.test.ts"],
    globals: true,
    testTimeout: 30_000,
    expect: { poll: { timeout: 10_000 } },
  },
});
