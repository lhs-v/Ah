/**
 * 인박스 흐름 정의(2026-10-04 인박스 스펙 §0 H2 · §2) — 순수 모듈의 계약.
 *   ① 여섯 키·순서 고정 ② 묶음 넷이 여섯을 정확히 한 번씩, 순서대로 덮는다 ③ 문구는 빈칸 없음·effect는 "판단하면: " 완성 문장
 *   ④ 용어 표에 이미 있는 이름은 같은 낱말 ⑤ inboxHref·parseStream·firstStream ⑥ import 0(클라·서버가 같이 읽는다)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { STREAM_GROUPS, STREAM_KEYS, STREAM_META, firstStream, inboxHref, parseStream, type StreamKey } from "@/inbox/streams";
import { tKo } from "@/app/terms";

const zero = (): Record<StreamKey, number> => ({ repair: 0, author: 0, alias: 0, citation: 0, venue: 0, concept: 0 });

describe("STREAM_KEYS · STREAM_GROUPS", () => {
  it("여섯 흐름, 순서 고정(막혀 있는 것의 크기 — H2)", () => {
    expect(STREAM_KEYS).toEqual(["repair", "author", "alias", "citation", "venue", "concept"]);
  });

  it("묶음 넷 — 이름·소속 고정, 펼치면 STREAM_KEYS 그대로(빠짐·중복 없음)", () => {
    expect(STREAM_GROUPS.map((g) => [g.label, g.streams])).toEqual([
      ["서재에 못 들어온 논문", ["repair"]],
      ["누구·어디인지 모름", ["author", "alias"]],
      ["연결이 맞는지", ["citation", "venue"]],
      ["어휘 정리", ["concept"]],
    ]);
    expect(STREAM_GROUPS.flatMap((g) => g.streams)).toEqual([...STREAM_KEYS]);
    expect(new Set(STREAM_GROUPS.map((g) => g.key)).size).toBe(STREAM_GROUPS.length);
  });
});

describe("STREAM_META", () => {
  it("모든 흐름에 네 문구가 비어 있지 않다", () => {
    for (const k of STREAM_KEYS) {
      for (const f of ["label", "question", "effect", "emptyNote"] as const) {
        expect({ k, f, ok: STREAM_META[k][f].trim().length > 0 }).toEqual({ k, f, ok: true });
      }
    }
  });

  it("question은 물음 한 문장, effect는 '판단하면: '으로 시작하는 완성 문장(무대가 그대로 적는다)", () => {
    for (const k of STREAM_KEYS) {
      expect({ k, q: STREAM_META[k].question.endsWith("?") }).toEqual({ k, q: true });
      expect({ k, e: STREAM_META[k].effect.startsWith("판단하면: ") }).toEqual({ k, e: true });
    }
  });

  it("질문은 스펙 §2 표 그대로", () => {
    expect(STREAM_META.author.question).toBe("이 S2 프로필이 서재의 이 저자인가?");
    expect(STREAM_META.alias.question).toBe("이 표기는 어느 기관인가?");
    expect(STREAM_META.citation.question).toBe("이 참고문헌이 서재의 이 논문인가?");
    expect(STREAM_META.venue.question).toBe("이 논문은 어디에 실렸나?");
    expect(STREAM_META.concept.question).toBe("이 정리를 적용할까?");
  });

  it("문구 다듬기(태스크 6) — 낱말 중복 없음 · 주어가 있다 · 빈 흐름 설명이 술어를 다 말한다", () => {
    expect(STREAM_META.author.effect).toBe("판단하면: 프로필·지표와 저자 프로필 변화 카드가 풀린다");
    expect(STREAM_META.venue.effect).toBe("판단하면: 그 논문이 지도의 출처 축과 출처 소식에 잡힌다");
    // repair 술어(getJourneyStage ∈ {repair, confirm_meta})의 검토 대기(review)까지 — "수집에 실패했거나 검토를 기다리는"
    expect(STREAM_META.repair.emptyNote).toContain("수집에 실패했거나 검토를 기다리는 논문");
    // 인용 확인은 규칙 다음에 LLM(verify.citation)이 먼저 판정한다 — 사람에게 오는 것은 둘 다 확정하지 못한 매칭(스펙 §7)
    expect(STREAM_META.citation.emptyNote).toBe("규칙과 LLM이 확정하지 못한 참고문헌 매칭이 여기로 온다");
  });

  it("용어 표에 이미 있는 이름은 같은 낱말(terms.ts — 화면마다 다른 이름 금지)", () => {
    expect(STREAM_META.citation.label).toBe(tKo("citationReview"));
    expect(STREAM_META.venue.label).toBe(tKo("venueConfirm"));
    expect(STREAM_META.concept.label).toBe(tKo("conceptProposals"));
  });

  it("레일 이름은 서로 다르다", () => {
    expect(new Set(STREAM_KEYS.map((k) => STREAM_META[k].label)).size).toBe(STREAM_KEYS.length);
  });
});

describe("inboxHref · parseStream · firstStream", () => {
  it("inboxHref — 흐름 없으면 /inbox, 있으면 ?stream=", () => {
    expect(inboxHref()).toBe("/inbox");
    expect(inboxHref("citation")).toBe("/inbox?stream=citation");
  });

  it("parseStream — 여섯 키만 통과, 나머지는 null", () => {
    for (const k of STREAM_KEYS) expect(parseStream(k)).toBe(k);
    for (const bad of [undefined, "", "journey", "Citation", "constructor", "toString"]) expect(parseStream(bad)).toBeNull();
  });

  it("inboxHref ↔ parseStream 왕복", () => {
    for (const k of STREAM_KEYS) {
      expect(parseStream(new URL(inboxHref(k), "http://x").searchParams.get("stream") ?? undefined)).toBe(k);
    }
  });

  it("firstStream — 수가 있는 첫 흐름(STREAM_KEYS 순서), 전부 0이면 첫 흐름", () => {
    expect(firstStream(zero())).toBe("repair");
    expect(firstStream({ ...zero(), citation: 29, author: 18 })).toBe("author");
    expect(firstStream({ ...zero(), concept: 1 })).toBe("concept");
  });
});

describe("순수성", () => {
  it("import 0 — 클라 카드·서버 로더가 같이 읽는다", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src", "inbox", "streams.ts"), "utf8");
    expect(src).not.toMatch(/^\s*import\s/m);
  });
});
