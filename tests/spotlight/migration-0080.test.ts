/**
 * 0080 수기 백필(2026-11-26 — 인용 맥락 쓰임 점검 ①): 홈 "남들은 어떻게 쓰나" 카드 키를 행 id에서 **문장 해시**로 옮긴다.
 * 옛 키(paper_reception:<논문>:<paper_reception 행 id>)는 인용 맥락을 다시 받을 때마다(지우고 새로 넣기 — 새 id) 같은 문장을 새 카드로 만들어
 * 본 기록이 0으로 돌아갔다. 0079까지 적용한 PGlite에 옛 키 카드를 심고 0080을 적용한다:
 *   새 키 = paper_reception:<subject_id>:<payload.text의 sha256 앞 8자> — 수집기(collectors/reading.ts summaryHash)와 같은 값(비ASCII 문장 포함).
 *   같은 논문의 같은 문장이 여러 장이면 한 장으로: 숨김(dismissed) > active > expired 순으로 남기고, 본 횟수는 합 · 마지막 본/누른 시각은 늦은 쪽 ·
 *   생긴 시각은 이른 쪽. 다른 종류 카드는 그대로.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { summaryHash } from "@/spotlight/collectors/reading";

const dir = path.join(process.cwd(), "drizzle");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const run = async (pg: PGlite, f: string) => {
  for (const stmt of fs.readFileSync(path.join(dir, f), "utf8").split("--> statement-breakpoint")) await pg.exec(stmt);
};

const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const P3 = "00000000-0000-4000-8000-0000000000a3";
const T1 = "They used traditional machine learning models along with a transfer learning approach called ULMFiT.";
const T2 = "We compare against naïve Bayes — the “strong” baseline of [12] — and find it lacking.";
const T3 = "Following ULMFiT, we fine-tune a pretrained language model on the target corpus first.";

type Card = { key: string; status: string; seen: number; lastSeen: string | null; clicked: string | null; created: string; text: string; subject: string; kind?: string };
const card = (c: Card) => {
  const kind = c.kind ?? "paper_reception";
  const payload = JSON.stringify({ title: "Paper", citingTitle: "Citer", intent: null, text: c.text, influential: true, summary: null }).replace(/'/g, "''");
  const ts = (v: string | null) => (v == null ? "null" : `'${v}'`);
  return `insert into spotlight_cards (key, kind, family, subject_kind, subject_id, payload, href, occurred_at, factors, base_score, status, seen_count, last_seen_at, clicked_at, created_at, updated_at)
    values ('${c.key}', '${kind}', 'reading', 'paper', '${c.subject}', '${payload}', '/papers/${c.subject}', '${c.created}', '{}', 1, '${c.status}', ${c.seen}, ${ts(c.lastSeen)}, ${ts(c.clicked)}, '${c.created}', '${c.created}');`;
};
const newKey = (paperId: string, text: string) => `paper_reception:${paperId}:${summaryHash(text)}`;

describe("0080 인용 카드 키 = 문장 해시", () => {
  it("옛 행 id 키 → 문장 해시 키 · 같은 문장 여러 장은 한 장(숨김 > active > expired · 본 횟수 합 · 늦은 본/누른 시각 · 이른 생긴 시각) · 다른 종류는 그대로", async () => {
    const pg = new PGlite();
    for (const f of files.filter((f) => f < "0080")) await run(pg, f);
    await pg.exec(`insert into papers (id, title) values ('${P1}', 'P1'), ('${P2}', 'P2'), ('${P3}', 'P3');`);
    await pg.exec([
      // P1·T1 — 다시 받은 새 카드(active, 아직 안 봄)와 옛 카드(expired, 두 번 봄)
      card({ key: `paper_reception:${P1}:11111111-1111-4111-8111-111111111111`, status: "active", seen: 0, lastSeen: null, clicked: null, created: "2026-11-25 00:00:00", text: T1, subject: P1 }),
      card({ key: `paper_reception:${P1}:22222222-2222-4222-8222-222222222222`, status: "expired", seen: 2, lastSeen: "2026-11-20 09:00:00", clicked: "2026-11-19 09:00:00", created: "2026-11-10 00:00:00", text: T1, subject: P1 }),
      // P1·T2 — 더는 뽑히지 않는 다른 문장(비ASCII) — 혼자라 키만 바뀐다
      card({ key: `paper_reception:${P1}:33333333-3333-4333-8333-333333333333`, status: "expired", seen: 1, lastSeen: "2026-11-01 09:00:00", clicked: null, created: "2026-10-20 00:00:00", text: T2, subject: P1 }),
      // P2·T1 — 다른 논문의 같은 문장은 다른 카드
      card({ key: `paper_reception:${P2}:44444444-4444-4444-8444-444444444444`, status: "active", seen: 0, lastSeen: null, clicked: null, created: "2026-11-25 00:00:00", text: T1, subject: P2 }),
      // P3·T3 — 사용자가 숨긴 옛 카드와 다시 받은 새 카드 → 숨김이 남는다
      card({ key: `paper_reception:${P3}:55555555-5555-4555-8555-555555555555`, status: "dismissed", seen: 1, lastSeen: "2026-11-05 09:00:00", clicked: null, created: "2026-11-01 00:00:00", text: T3, subject: P3 }),
      card({ key: `paper_reception:${P3}:66666666-6666-4666-8666-666666666666`, status: "active", seen: 0, lastSeen: null, clicked: null, created: "2026-11-25 00:00:00", text: T3, subject: P3 }),
      // 다른 종류 — 그대로
      card({ key: `paper_claim:${P1}:abcd1234`, status: "active", seen: 3, lastSeen: "2026-11-20 09:00:00", clicked: null, created: "2026-11-01 00:00:00", text: T1, subject: P1, kind: "paper_claim" }),
    ].join("\n"));
    for (const f of files.filter((f) => f >= "0080")) await run(pg, f);

    const rows = (await pg.query<{ key: string; status: string; seen_count: number; last_seen_at: Date | null; clicked_at: Date | null; created_at: Date; occurred_at: Date }>(
      "select key, status, seen_count, last_seen_at, clicked_at, created_at, occurred_at from spotlight_cards",
    )).rows.sort((a, b) => (a.key < b.key ? -1 : 1)); // DB 정렬(콜레이션)에 기대지 않는다
    const at = (s: string) => new Date(`${s.replace(" ", "T")}Z`);
    expect(rows).toEqual([
      { key: `paper_claim:${P1}:abcd1234`, status: "active", seen_count: 3, last_seen_at: at("2026-11-20 09:00:00"), clicked_at: null, created_at: at("2026-11-01 00:00:00"), occurred_at: at("2026-11-01 00:00:00") },
      // occurred_at = 남은 한 장 자신의 것(P1·T1은 새로 받은 active, P3·T3은 숨긴 옛 카드) — 재료·목적지도 그 카드의 것이다
      ...[
        { key: newKey(P1, T1), status: "active", seen_count: 2, last_seen_at: at("2026-11-20 09:00:00"), clicked_at: at("2026-11-19 09:00:00"), created_at: at("2026-11-10 00:00:00"), occurred_at: at("2026-11-25 00:00:00") },
        { key: newKey(P1, T2), status: "expired", seen_count: 1, last_seen_at: at("2026-11-01 09:00:00"), clicked_at: null, created_at: at("2026-10-20 00:00:00"), occurred_at: at("2026-10-20 00:00:00") },
        { key: newKey(P2, T1), status: "active", seen_count: 0, last_seen_at: null, clicked_at: null, created_at: at("2026-11-25 00:00:00"), occurred_at: at("2026-11-25 00:00:00") },
        { key: newKey(P3, T3), status: "dismissed", seen_count: 1, last_seen_at: at("2026-11-05 09:00:00"), clicked_at: null, created_at: at("2026-11-01 00:00:00"), occurred_at: at("2026-11-01 00:00:00") },
      ].sort((a, b) => (a.key < b.key ? -1 : 1)),
    ]);
    // 같은 마이그레이션의 DDL — 논문 탭 열람 계수기(비어 있다)
    expect((await pg.query("select count(*)::int as n from paper_tab_visits")).rows).toEqual([{ n: 0 }]);
  });
});
