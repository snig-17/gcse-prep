import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";

// Two projects: workerd cannot run node:child_process, so tests that shell out to
// pdftotext (*.node.test.ts) run under plain Node; everything else runs in workerd.
export default defineConfig(async () => {
  const migrations = await readD1Migrations(fileURLToPath(new URL("./migrations", import.meta.url)));
  return {
    test: {
      projects: [
        {
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: { bindings: { TEST_MIGRATIONS: migrations, UPLOAD_SIGNING_KEY: "test-signing-key", ANTHROPIC_API_KEY: "test-key" } },
            }),
          ],
          test: {
            name: "workers",
            include: ["test/**/*.test.ts"],
            exclude: ["test/**/*.node.test.ts"],
            setupFiles: ["./test/apply-migrations.ts"],
          },
        },
        {
          test: { name: "node", environment: "node", include: ["test/**/*.node.test.ts"] },
        },
      ],
    },
  };
});
