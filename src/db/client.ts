import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

// Next dev HMR이 이 모듈을 재평가할 때마다 새 풀이 생겨 커넥션이 누적된다
// (07-15 실측: idle 79개로 max_connections 포화 — psql 접속 불능). dev에선 globalThis에
// 풀을 고정하고, idle_timeout으로 유휴 커넥션을 자동 반환한다.
const g = globalThis as unknown as { __pwSql?: ReturnType<typeof postgres> };
const client = g.__pwSql ?? postgres(process.env.DATABASE_URL!, { max: 8, idle_timeout: 30 });
if (process.env.NODE_ENV !== "production") g.__pwSql = client;

export const db = drizzle(client, { schema });
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
