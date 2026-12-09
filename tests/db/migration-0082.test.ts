/**
 * 0082 호출 종류(2026-12-06 · 호출 종류 설계 §5 · §5.1): ① 종류 칸 표 llm_kind_policy ② job_policy의 폴백 묶음 칸 셋 ③ 수기 백필.
 * 백필은 **추천표(src/jobs/model-recommendations.json)와 같은 덮어쓰기만** model · effort를 비운다 — 그 칸은 이 마이그레이션 뒤 추천표를 읽는다. 그렇게 비운 행의 공급자가
 * 전역(llm_policy)과 같으면 공급자도 함께 비운다(남겨도 실효값이 같다). 그 밖의 행은 공급자 한 칸도 건드리지 않는다 — 공급자만 둔 행은 사람이 그 잡을 그 공급자에 묶어 둔 것일 수 있다
 * (전역을 바꾸면 달라진다 — 최종 검토 2026-12-06 M-2).
 * 사람이 다르게 둔 값(다른 모델 · 다른 effort · 목록 밖의 잡)은 그대로 남는다. 운영의 2026-12-05 덮어쓰기 일곱 행(사용자 "잡 추천대로 바꿔주고")은
 * 모두 추천표와 같아 묶음이 통째로 빈다 — 비운 칸이 같은 값을 추천표에서 읽으므로 이것만으로 실효 모델은 바뀌지 않는다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { llmKindPolicy } from "@/db/schema";
import { CALL_KIND_IDS } from "@/jobs/call-kind-ids";
import { CALL_KINDS } from "@/jobs/call-kinds";
import { JOB_IDS } from "@/jobs/ids";
import { RECOMMENDATIONS, recommendationFor } from "@/jobs/model-recommendations";

/** 0082 때 전역 칸이 고를 수 있던 공급자 — agy는 2026-12-09(0083)에 붙었고 전역 칸에는 0084부터 온다. */
const PROVIDERS_AT_0082 = ["claude", "codex"] as const;
const dir = path.join(process.cwd(), "drizzle");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const run = async (pg: PGlite, f: string) => {
  for (const stmt of fs.readFileSync(path.join(dir, f), "utf8").split("--> statement-breakpoint")) await pg.exec(stmt);
};

type Bundle = readonly [provider: string | null, model: string | null, effort: string | null];
const q = (v: string | null) => (v === null ? "null" : `'${v}'`);
const globalPolicy = (provider: string) => `insert into llm_policy (id, provider) values ('default', '${provider}');`;
const jobRows = (rows: Record<string, Bundle>) =>
  `insert into job_policy (job_id, provider, model, effort) values ${Object.entries(rows).map(([job, [p, m, e]]) => `('${job}', ${q(p)}, ${q(m)}, ${q(e)})`).join(", ")};`;

/** 0082 앞까지 적용 → 심기 → 0082부터 적용. before = 심은 직후 job_policy에서 백필이 건드리면 안 되는 칸(켜짐 · 상한 · 주기 · 수동 표지 · 저장 시각). */
async function migrateWith(seed: string) {
  const pg = new PGlite();
  for (const f of files.filter((f) => f < "0082")) await run(pg, f);
  if (seed) await pg.exec(seed);
  const before = await untouched(pg);
  for (const f of files.filter((f) => f >= "0082")) await run(pg, f);
  return { pg, before };
}
const untouched = async (pg: PGlite) => (await pg.query(
  "select job_id, enabled, per_hour, interval_days, manual_requested_at, updated_at from job_policy order by job_id",
)).rows;
const bundle = async (pg: PGlite, job: string) => (await pg.query<{ provider: string | null; model: string | null; effort: string | null }>(
  "select provider, model, effort from job_policy where job_id = $1", [job],
)).rows[0];
const EMPTY = { provider: null, model: null, effort: null };

/** 백필 첫 문장의 VALUES — 네 칸이 모두 따옴표 글자인 묶음을 [잡, 공급자, 모델, effort]로 읽는다. */
function listed(): string[][] {
  const file = files.find((f) => f.startsWith("0082_"));
  if (!file) throw new Error("drizzle/0082_*.sql이 없다");
  const text = fs.readFileSync(path.join(dir, file), "utf8");
  return [...text.matchAll(/\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/g)].map((m) => m.slice(1, 5));
}

/** 운영 job_policy 덮어쓰기 일곱 행(2026-12-05 07:03Z). 전역은 codex · 폴백 켜짐 · 모델 칸 비움. */
const PROD: Record<string, Bundle> = {
  "verify.venue": ["codex", "gpt-6.1-terra", "low"], "verify.author": ["codex", "gpt-6.1-terra", "low"],
  affiliations: ["codex", "gpt-6.1-terra", "low"], enrich: ["codex", "gpt-6.2-sol", "low"], note: ["codex", "gpt-6.2-sol", "low"],
  suggest: ["codex", "gpt-6.2-sol", "low"], "verify.benchmark": ["codex", "gpt-6.2-sol", "low"],
};

describe("0082 새 표 · 새 칸", () => {
  it("종류 칸 표 — 종류 하나에 한 행 · 칸은 전부 비어 시작 · kind_id 어휘는 CALL_KIND_IDS", async () => {
    expect([...llmKindPolicy.kindId.enumValues]).toEqual([...CALL_KIND_IDS]);
    const { pg } = await migrateWith("");
    await pg.exec("insert into llm_kind_policy (kind_id) values ('suggest')");
    const [row] = (await pg.query<Record<string, unknown>>("select * from llm_kind_policy")).rows;
    expect(row).toMatchObject({
      kind_id: "suggest", provider: null, model: null, effort: null,
      fallback_provider: null, fallback_model: null, fallback_effort: null,
    });
    expect(row.updated_at).toBeInstanceOf(Date);
    await expect(pg.exec("insert into llm_kind_policy (kind_id) values ('suggest')")).rejects.toThrow();
  });
});

describe("0082 수기 백필 — 추천표와 같은 덮어쓰기만 지운다", () => {
  it("전역 codex — 추천표와 같은 일곱 행은 묶음이 통째로 비고, 다른 값은 남는다", async () => {
    const { pg } = await migrateWith(globalPolicy("codex") + jobRows({
      ...PROD,
      "verify.citation": ["codex", "gpt-6.2-sol", "low"], // 추천은 astra — 모델이 다르다
      "verify.institution": ["codex", "gpt-6.1-terra", "low"], // 기관 프로필 쓰기에는 추천이 없어 잡이 목록 밖이다
      curate: ["codex", "gpt-6.2-astra", "medium"], // 추천은 low — effort가 다르다
    }));
    for (const job of Object.keys(PROD)) expect(await bundle(pg, job)).toEqual(EMPTY);
    expect(await bundle(pg, "verify.citation")).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    expect(await bundle(pg, "verify.institution")).toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "low" });
    expect(await bundle(pg, "curate")).toEqual({ provider: "codex", model: "gpt-6.2-astra", effort: "medium" });
  });

  it("전역 claude — codex를 고른 행은 provider를 남기고 모델 · effort만 비운다", async () => {
    const { pg } = await migrateWith(globalPolicy("claude") + jobRows({
      note: ["codex", "gpt-6.2-sol", "low"],
      suggest: ["claude", "opus", "high"], // 추천과 같고 전역과 같은 공급자 — 통째로 빈다
      curate: ["claude", "sonnet", "medium"],
      "verify.author": ["claude", "opus", "medium"], // 추천은 opus high — effort가 다르다
      affiliations: ["claude", null, null], // 공급자만 둔 행 — 전역과 같아도 그대로 둔다(사람이 그 잡을 claude에 묶어 둔 것일 수 있다)
      enrich: ["codex", null, null], // 공급자만 둔 행 — 전역과 달라 남는다
    }));
    expect(await bundle(pg, "note")).toEqual({ provider: "codex", model: null, effort: null });
    expect(await bundle(pg, "suggest")).toEqual(EMPTY);
    expect(await bundle(pg, "curate")).toEqual(EMPTY);
    expect(await bundle(pg, "verify.author")).toEqual({ provider: "claude", model: "opus", effort: "medium" });
    expect(await bundle(pg, "affiliations")).toEqual({ provider: "claude", model: null, effort: null });
    expect(await bundle(pg, "enrich")).toEqual({ provider: "codex", model: null, effort: null });
  });

  // 최종 검토 2026-12-06 M-2 — 예전엔 백필의 둘째 문장이 model · effort가 빈 행의 공급자가 전역과 같으면 모두 비웠다. 거기에는 이 마이그레이션이 비우지 않은 행(사람이 "이 잡은 codex로"만 정해 둔 행)도 들어,
  // 다른 설치본의 그 고정이 사라지고 전역 공급자를 바꾸면 따라 바뀌었다. 지금은 추천표와 같아 비운 행의 공급자만 전역과 같을 때 비운다.
  it("공급자만 둔 행은 전역과 같아도 통째로 남는다 — 추천표와 같아 비운 행만 공급자까지 비운다", async () => {
    const { pg, before } = await migrateWith(globalPolicy("codex") + jobRows({
      curate: ["codex", null, null], // 공급자만 — 전역과 같다
      "verify.author": ["claude", null, null], // 공급자만 — 전역과 다르다
      "verify.venue": ["codex", null, "high"], // effort만 더한 묶음 — 추천표와 같은 행이 아니다
      note: ["codex", "gpt-6.2-sol", "low"], // 추천표와 같다 — 통째로 빈다
    }));
    expect(await bundle(pg, "curate")).toEqual({ provider: "codex", model: null, effort: null });
    expect(await bundle(pg, "verify.author")).toEqual({ provider: "claude", model: null, effort: null });
    expect(await bundle(pg, "verify.venue")).toEqual({ provider: "codex", model: null, effort: "high" });
    expect(await bundle(pg, "note")).toEqual(EMPTY);
    expect(await untouched(pg)).toEqual(before);
  });

  // 목록의 모든 줄이 UPDATE에서 실제로 듣는지 본다 — 줄 하나가 주석 안에 있거나 비교에서 빠지면 그 잡의 덮어쓰기만 남는다. 줄의 내용이 추천표와 맞는지는
  // 아래 핀의 몫이다. 목록은 SQL에서 읽는다(지난 마이그레이션이라 추천표가 바뀌어도 그대로다).
  // 0082는 공급자가 둘(claude · codex)이던 때의 일이다 — agy(0083 · 호출 종류 설계 §13)는 그 목록에 없다.
  for (const provider of PROVIDERS_AT_0082) {
    it(`${provider} — 목록의 모든 줄은 전역이 ${provider}일 때 묶음이 통째로 빈다`, async () => {
      const mine = listed().filter(([, p]) => p === provider);
      expect(mine.length).toBeGreaterThan(0);
      const rows: Record<string, Bundle> = {};
      for (const [job, p, m, e] of mine) rows[job] = [p, m, e];
      const { pg } = await migrateWith(globalPolicy(provider) + jobRows(rows));
      for (const job of Object.keys(rows)) expect(await bundle(pg, job)).toEqual(EMPTY);
    });
  }

  it("llm_policy 행이 없으면 공급자는 남긴다 — 전역을 지어내지 않는다", async () => {
    const { pg } = await migrateWith(jobRows({ note: ["codex", "gpt-6.2-sol", "low"], curate: ["codex", null, null] }));
    expect(await bundle(pg, "note")).toEqual({ provider: "codex", model: null, effort: null });
    expect(await bundle(pg, "curate")).toEqual({ provider: "codex", model: null, effort: null });
  });

  it("켜짐 · 시간당 상한 · 주기 · 수동 표지 · 저장 시각은 건드리지 않고, 폴백 칸과 새 표는 비어 있다", async () => {
    const { pg, before } = await migrateWith(globalPolicy("codex") + `
      insert into job_policy (job_id, enabled, per_hour, interval_days, provider, model, effort, manual_requested_at) values
        ('note', false, 7, null, 'codex', 'gpt-6.2-sol', 'low', '2026-12-05 07:03:00'),
        ('curate', true, null, 3, 'codex', 'gpt-6.2-astra', 'low', null),
        ('verify.citation', true, 4, null, 'codex', 'gpt-6.2-sol', 'low', null);
    `);
    expect(before).toHaveLength(3);
    expect(await untouched(pg)).toEqual(before);
    expect(await bundle(pg, "note")).toEqual(EMPTY);
    expect(await bundle(pg, "curate")).toEqual(EMPTY);
    expect(await bundle(pg, "verify.citation")).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    const fallbacks = (await pg.query("select fallback_provider, fallback_model, fallback_effort from job_policy")).rows;
    expect(fallbacks).toHaveLength(3);
    for (const row of fallbacks) expect(row).toEqual({ fallback_provider: null, fallback_model: null, fallback_effort: null });
    expect((await pg.query<{ n: number }>("select count(*)::int as n from llm_kind_policy")).rows[0].n).toBe(0);
  });
});

describe("0082 백필 목록 = 추천표", () => {
  // "모든 집 종류의 추천이 같은 (잡, 공급자)" — 집 종류는 CALL_KINDS[종류].home이 그 잡인 종류다(설계 §5: 모델 설정을 물려받는 잡).
  // JOB_META[잡].kinds(그 잡이 부르는 종류)가 아니다: 정리 노트 잡은 연결 제안도 부르지만 연결 제안의 집은 연결 제안 잡이라, 그것으로 세면
  // 정리 노트의 claude 칸(sonnet medium)이 연결 제안(opus high)과 달라 빠지고 만다. 한 종류라도 추천이 없으면(기관 프로필 쓰기) 그 잡은 목록 밖이다.
  // 마이그레이션은 한 번 도는 지난 일이다 — 추천표가 새 비교(comparedAt)로 바뀌면 이 목록은 2026-12-05 추천표의 기록일 뿐이라 핀은 건너뛴다.
  it.skipIf(RECOMMENDATIONS.comparedAt !== "2026-12-05")("SQL의 VALUES = 추천표에서 집 종류가 모두 같은 추천을 가진 (잡, 공급자)", () => {
    const expected: string[] = [];
    for (const job of JOB_IDS) {
      const homed = CALL_KIND_IDS.filter((k) => CALL_KINDS[k].home === job);
      for (const provider of PROVIDERS_AT_0082) { // 0082 때의 공급자 둘 — agy 칸은 2026-12-09에 더했다
        const slots = homed.map((k) => recommendationFor(k, provider));
        const first = slots[0];
        if (first && slots.every((s) => s && s.model === first.model && s.effort === first.effort)) {
          expected.push([job, provider, first.model, first.effort].join("|"));
        }
      }
    }
    expect(expected.length).toBeGreaterThan(0);
    expect(listed().map((t) => t.join("|")).sort()).toEqual(expected.sort());
  });
});
