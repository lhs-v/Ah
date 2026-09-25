import { defineConfig } from "drizzle-kit";
import { withPgConnectionUrl } from "./src/db/pg-options";

// 세션 tz UTC 고정(audit A25) — drizzle-kit migrate 세션의 defaultNow()도 앱과 같은 시계를 쓴다.
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: withPgConnectionUrl(process.env.DATABASE_URL ?? "postgres://paperwiki:paperwiki@localhost:5432/paperwiki") },
});
