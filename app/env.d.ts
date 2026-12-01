import type { D1Migration } from "@cloudflare/vitest-pool-workers";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      SCRIPTS: R2Bucket;
      UPLOAD_SIGNING_KEY: string;
      UPLOAD_TOKEN?: string;
      ANTHROPIC_API_KEY: string;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
