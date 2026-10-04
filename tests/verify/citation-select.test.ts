// 인용 검증기 선별(2026-10-04 인박스 스펙 §7) — 기계 차례(CITATION_AWAITING_LLM)만 · created_at asc → citing → cited · 20쌍 묶음 ·
// batchId 결정론 · limit = 묶음 수(SQL도 limit × 20행만 읽는다) · 쌍마다 선별 때 발췌 지문 · auto 버킷 없음 · 순수 읽기.
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { CITATION_VERIFY_BATCH, citationBatchId, excerptHashOf, selectCitationTargets } from "@/verify/citation/select";
import { seedPair } from "./citation-fixture";

const at = (i: number) => new Date(Date.UTC(2026, 9, 1, 0, 0, i));
const keysOf = (pairs: { citingId: string; citedId: string }[]) => pairs.map(({ citingId, citedId }) => ({ citingId, citedId }));

describe("selectCitationTargets", () => {
  it("기계 차례만 — LLM 판정 있음·overruled·시도 3회·pending 아님은 빠진다 · 쌍마다 발췌 지문", async () => {
    const db = await createTestDb();
    const keep = await seedPair(db, { createdAt: at(1), signals: { excerpt: "[3] Lee. Paper. 2019." } });
    const tried = await seedPair(db, { createdAt: at(2), signals: { identityLlm: { attempts: 2 } } }); // 시도 2 — 아직 기계 몫(발췌 없음)
    await seedPair(db, { createdAt: at(3), signals: { identityLlm: { verdict: "unsure", reason: "r", attempts: 1 } } });
    await seedPair(db, { createdAt: at(4), signals: { identityLlm: { verdict: "same", overruled: true } } });
    await seedPair(db, { createdAt: at(5), signals: { identityLlm: { attempts: 3 } } });
    await seedPair(db, { createdAt: at(6), status: "auto" });
    await seedPair(db, { createdAt: at(7), status: "approved" });
    const sel = await selectCitationTargets(db, 10);
    expect(sel.autoApprove).toEqual([]);
    expect(sel.autoReject).toEqual([]);
    expect(sel.verify).toHaveLength(1);
    expect(sel.verify[0].pairs).toEqual([
      { ...keep, excerptHash: excerptHashOf("[3] Lee. Paper. 2019.") },
      { ...tried, excerptHash: excerptHashOf(undefined) },
    ]);
    expect(sel.verify[0].batchId).toBe(citationBatchId([keep, tried]));
    expect(sel.verify[0].batchId).toMatch(/^cite-[0-9a-f]{8}$/);
  });

  it("20쌍씩 묶고(created_at 순) limit은 묶음 수 — 읽는 행도 limit × 20까지 · 다시 불러도 같은 묶음(순수 읽기·결정론)", async () => {
    const db = await createTestDb();
    const pairs = [];
    for (let i = 0; i < CITATION_VERIFY_BATCH + 3; i++) pairs.push(await seedPair(db, { createdAt: at(50 - i) })); // 역순 시각
    const expected = [...pairs].reverse();
    const all = await selectCitationTargets(db, 5);
    expect(all.verify.map((b) => b.pairs.length)).toEqual([CITATION_VERIFY_BATCH, 3]);
    expect(keysOf(all.verify.flatMap((b) => b.pairs))).toEqual(expected);
    const one = await selectCitationTargets(db, 1);
    expect(one.verify.map((b) => b.pairs.length)).toEqual([CITATION_VERIFY_BATCH]); // 꼬리 3쌍은 읽지 않는다(LIMIT 20)
    expect((await selectCitationTargets(db, 0)).verify).toEqual([]);
    expect((await selectCitationTargets(db, Number.MAX_SAFE_INTEGER)).verify).toHaveLength(2); // 거대 limit도 정수 안에서
    expect((await selectCitationTargets(db, 5)).verify.map((b) => b.batchId)).toEqual(all.verify.map((b) => b.batchId));
  });
});
