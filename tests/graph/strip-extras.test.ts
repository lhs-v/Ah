import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadStripExtras } from "@/graph/strip-extras";
import { papers, paperReferences, citations } from "@/db/schema";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const P = id(1), L1 = id(2), L2 = id(3), Q = id(4), R = id(5), S = id(6);

describe("별빛 띠 덧붙임 — 서재 밖 토대 · 같은 빛(§10)", () => {
  it("토대 = 서재 3편 이상이 같이 인용하는 서재 밖 논문, 같은 빛 = 흔하지 않은 공유 참고문헌 3개 이상 + 인용 관계 없음", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([P, L1, L2, Q, R, S].map((pid, i) => ({
      id: pid, title: `T${i}`, publicationDate: "2025-01", status: "ready" as const, mapStatus: "active" as const, s2Id: `lib${i}`,
    })));
    const ref = (paperId: string, s2: string, year: number | null = 2020, c: number | null = 50) =>
      ({ paperId, citedS2Id: s2, citedTitle: s2, citedYear: year, citedCitationCount: c });
    await db.insert(paperReferences).values([
      // X: P·L1·L2가 인용(3편) → 토대. Y: P·L1만(2편) → 아니다. 서재 논문(lib2 = L2)을 가리키는 참고문헌은 서재 밖이 아니다.
      ref(P, "X", 2019, 900), ref(L1, "X", 2019, 905), ref(L2, "X"),
      ref(P, "Y"), ref(L1, "Y"),
      ref(P, "lib2"), ref(L1, "lib2"), ref(Q, "lib2"),
      // Q: P와 드문 참고문헌 a·b·c를 공유 → 같은 빛. R: 같은 셋을 공유하지만 P와 인용 관계가 있다 → 빠진다.
      ref(P, "a"), ref(P, "b"), ref(P, "c"), ref(Q, "a"), ref(Q, "b"), ref(Q, "c"), ref(R, "a"), ref(R, "b"), ref(R, "c"),
      // S: X(토대)·Y만 공유 — 2개라 문턱 아래.
      ref(S, "X"), ref(S, "Y"),
    ]);
    await db.insert(citations).values({ citingId: R, citedId: P, tier: "load", grade: 1, origin: "local", status: "auto", signals: {} });

    const res = await loadStripExtras(db, P);
    // X는 P·L1·L2·S 넷, Y·a·b·c는 셋이 인용 — 서재 논문(lib2)은 서재 밖이 아니라 빠진다. 가장 많이 같이 인용된 것이 먼저.
    expect(res.foundations[0]).toMatchObject({ s2Id: "X", sharedBy: 4, year: 2019, citationCount: 905 });
    expect(res.foundations.slice(1).map((f) => `${f.s2Id}:${f.sharedBy}`).sort()).toEqual(["Y:3", "a:3", "b:3", "c:3"]);
    // Q는 lib2·a·b·c 넷, L1은 X·Y·lib2 셋을 공유(전부 서재 15편 이하가 인용 — 흔하지 않다). R은 인용 관계가 있어 빠지고, S·L2는 문턱 아래.
    //   순서 = Adamic–Adar(드물게 공유할수록 무겁다) — Q가 먼저.
    expect(res.peers.map((p) => [p.id, p.shared])).toEqual([[Q, 4], [L1, 3]]);
    expect([res.foundationTotal, res.peerTotal]).toEqual([5, 2]);
  });
  it("흔한 참고문헌(서재 15편 넘게 인용)은 같은 빛을 만들지 않는다", async () => {
    const db = await createTestDb();
    const many = Array.from({ length: 18 }, (_, i) => id(100 + i));
    await db.insert(papers).values([P, Q, ...many].map((pid, i) => ({
      id: pid, title: `T${i}`, publicationDate: "2025-01", status: "ready" as const, mapStatus: "active" as const,
    })));
    // g1·g2·g3을 서재 20편이 모두 인용 → 흔하다. P와 Q가 이 셋만 공유하면 같은 빛이 아니다.
    await db.insert(paperReferences).values([P, Q, ...many].flatMap((pid) => ["g1", "g2", "g3"].map((s2) => ({ paperId: pid, citedS2Id: s2 }))));
    const res = await loadStripExtras(db, P);
    expect(res.peers).toEqual([]);
  });
});
