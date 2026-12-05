/**
 * 스포트라이트 종류 정본(스펙 §2·§3) — 25종·5갈래의 값과 순수성(17번째 citation_verified — 2026-10-04 인박스 스펙 §7 · 18~25번째
 * 읽을 거리 8종 — 2026-10-07 시안 C(3종) → 2차(노트 절 4·저자·개념을 더하고 벤치마크 대결을 뺌): 다섯째 갈래 reading, 변화가 아니라
 * 내용이라 반감기 없음 · 본 횟수 원복 30일 · 26번째 captured_from_chat — 2026-10-19 MCP 커넥터 포착, 같은 날 사용자 결정으로 서재가 바뀜에서
 * 내 기록 갈래의 끝으로 옮김 · 0.7 · 반감기 갈래 값 7일 · 원복 14일 · 자동 표지 없음).
 *
 * 값을 리터럴로 다시 적는 이유: 기본값·반감기는 스펙 §3 표가 정본이다. kinds.ts 한 줄이 바뀌면 덱의 균형이 바뀌므로
 * 바꾸려면 이 표도 같이 고쳐야 한다(의도한 변경만 통과한다).
 * 순수성(import 0)을 보는 이유: schema.ts가 상대 경로로 읽고(drizzle-kit은 @/를 못 푼다 — src/anchors/vocab.ts 전례),
 * "use client" 홈 카드가 글리프·라벨을 읽는다. types.ts는 ./kinds의 **타입**만 읽는다(번들에서 지워진다).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  CARD_STATUSES, FAMILIES, FAMILY_GLYPH, FAMILY_HALF_LIFE_DAYS, FAMILY_LABEL, KIND_IDS, KIND_META, SEEN_MIN_MS, SUBJECT_KINDS,
  isKindId, visitKey,
} from "@/spotlight/kinds";

describe("spotlight kinds(src/spotlight/kinds.ts)", () => {
  it("26종 · 기본값 = 스펙 §3 표 · KIND_META 키 = KIND_IDS · 벤치마크 대결은 없다(10-07 2차 은퇴) · 수집 후보(gap)도 없다(10-21 추천 2묶음 은퇴 — weekly_pick이 대신)", () => {
    expect(KIND_IDS).toHaveLength(26);
    expect(new Set(KIND_IDS).size).toBe(26);
    expect(Object.fromEntries(KIND_IDS.map((k) => [k, KIND_META[k].base]))).toEqual({
      concept_merge: 1.0, concept_rename: 0.7, concept_new: 0.6, definition_change: 0.4, author_corrected: 0.5, institution_change: 0.5,
      citation_verified: 0.5,
      citation_surge: 0.9, citation_milestone: 0.8, venue_rank: 0.6, author_profile: 0.5,
      unopened_hub: 0.45, author_move: 0.4, anchor_bridge: 0.4, weekly_pick: 0.8, // 이번 주 추천 — 발견 갈래 최고(사람이 처리할 묶음이 기다린다)
      why_note: 0.7, highlight: 0.7, captured_from_chat: 0.7, // 대화 포착 = 내 기록과 같은 단(2026-10-19 사용자 결정)
      // 핵심 주장은 내 기록(0.7) 아래 — 내 말이 남의 요약보다 먼저. 나머지 일곱은 1차 값 계열 0.5.
      paper_claim: 0.6, note_background: 0.5, note_problems: 0.5, note_limitations: 0.5, note_use_cases: 0.5, paper_reception: 0.5,
      author_intro: 0.5, concept_definition: 0.5,
    });
    expect(Object.keys(KIND_META).sort()).toEqual([...KIND_IDS].sort());
    for (const k of KIND_IDS) expect(KIND_META[k].id).toBe(k);
    expect(isKindId("bench_contrast")).toBe(false);
    expect(isKindId("gap")).toBe(false);
  });

  it("갈래 — KIND_IDS 순서대로 library 7 · world 4 · discovery 4 · mine 3 · reading 8(대화 포착은 내 기록의 끝)", () => {
    expect(KIND_IDS.map((k) => KIND_META[k].family)).toEqual([
      ...Array(7).fill("library"), ...Array(4).fill("world"), ...Array(4).fill("discovery"), ...Array(3).fill("mine"), ...Array(8).fill("reading"),
    ]);
    expect(KIND_IDS.filter((k) => KIND_META[k].family === "mine")).toEqual(["why_note", "highlight", "captured_from_chat"]);
  });

  it("자동 표지 — 서재가 바뀜 7종 전부(LLM·큐레이터가 한 변경, 스펙 §5 요소 5 — 대화에서 들어온 논문은 표지 없음)", () => {
    expect(KIND_IDS.filter((k) => KIND_META[k].auto)).toEqual([
      "concept_merge", "concept_rename", "concept_new", "definition_change", "author_corrected", "institution_change", "citation_verified",
    ]);
  });

  it("종류 낱말 — 값 핀 · 서로 다르다", () => {
    expect(Object.fromEntries(KIND_IDS.map((k) => [k, KIND_META[k].label]))).toEqual({
      concept_merge: "개념 병합", concept_rename: "개념 개명", concept_new: "뒤늦게 생긴 개념", definition_change: "정의가 크게 바뀜",
      author_corrected: "저자 신원 교정", institution_change: "기관 재지정", // 승격(첫 결정) 카드는 없다(R45)
      citation_verified: "인용 자동 확인",
      citation_surge: "인용 급증", citation_milestone: "기록 갱신", venue_rank: "출처·순위 변동", author_profile: "저자 프로필 변화",
      unopened_hub: "서재의 중심 논문", author_move: "기관을 옮긴 저자", anchor_bridge: "두 앵커에 걸침", weekly_pick: "이번 주 추천",
      why_note: "왜 보나 메모", highlight: "하이라이트 회수", captured_from_chat: "대화에서 들어온 논문",
      // 노트 절 넷의 낱말 = NOTE_SECTIONS의 절 이름 그대로(note-view의 절 머리와 같은 말)
      paper_claim: "핵심 주장", note_background: "연구 배경·동기", note_problems: "핵심 문제", note_limitations: "한계", note_use_cases: "실제 use case",
      paper_reception: "남들은 어떻게 쓰나", author_intro: "저자는 누구인가", concept_definition: "개념 정의",
    });
    expect(new Set(KIND_IDS.map((k) => KIND_META[k].label)).size).toBe(26);
  });

  it("종류 설명(describe — 홈 카드 호버 도움말 첫 줄) — 26종 전부 20~60자 · 서로 다름 · 자리표시자 없음", () => {
    const all = KIND_IDS.map((k) => KIND_META[k].describe);
    expect(new Set(all).size).toBe(26);
    for (const k of KIND_IDS) {
      const d = KIND_META[k].describe;
      expect({ k, ok: d.trim() === d && d.length >= 20 && d.length <= 60 }).toEqual({ k, ok: true });
      expect(d).not.toMatch(/TODO|TBD|\.\.\.$/);
    }
    // 수집기 조건의 숫자가 문장에 있다(조건을 바꾸면 문장도 바꿔야 한다는 핀)
    expect(KIND_META.definition_change.describe).toContain("30%");
    expect(KIND_META.concept_new.describe).toContain("24시간");
    expect(KIND_META.citation_surge.describe).toMatch(/\+100.*\+30.*10%/);
    expect(KIND_META.anchor_bridge.describe).toContain("0.15");
    expect(KIND_META.paper_reception.describe).toContain("60~300자");
    // collectors/reading.ts authorIntro — 소개 절만 싣는다(2026-12-06 멈춤): 카드에 없는 '내 서재에서'(옛 "서재에서의 궤적")를 말하지 않는다
    expect(KIND_META.author_intro.describe).not.toContain("서재에서");
    // collectors/capture.ts — 방문이 있으면 초안을 내지 않는다 · 노트 준비 여부가 키에 들어 준비되면 새 카드
    expect(KIND_META.captured_from_chat.describe).toBe("대화에서 다룬 논문 — 열어 보면 닫히고, 정리 노트가 준비되면 다시 한 번 알린다");
    // collectors/recommend.ts — 최신 묶음에 미처리 편이 있을 때 한 장 · 다 처리하면 내지 않는다
    expect(KIND_META.weekly_pick.describe).toBe("추천 묶음이 생겨 아직 처리 안 한 편이 있을 때 — 묶음 하나가 한 장, 다 처리하면 닫힌다");
  });

  it("갈래 표 — 반감기(일)·글리프·낱말(다섯째 reading = 읽을 거리, 감쇠 없음, 글리프 ❝는 넷과 다르다)", () => {
    expect([...FAMILIES]).toEqual(["library", "world", "discovery", "mine", "reading"]);
    expect(FAMILY_HALF_LIFE_DAYS).toEqual({ library: 5, world: 3, discovery: null, mine: 7, reading: null });
    expect(FAMILY_GLYPH).toEqual({ library: "◆", world: "↗", discovery: "○", mine: "✎", reading: "❝" });
    expect(new Set(Object.values(FAMILY_GLYPH)).size).toBe(5);
    expect(FAMILY_LABEL).toEqual({ library: "서재가 바뀜", world: "바깥 변화", discovery: "서재 안 발견", mine: "내 기록", reading: "읽을 거리" });
  });

  it("종류별 예외(R4) — why_note·highlight·이번 주 추천·읽을 거리 8종만 반감기 없음(null)·원복 주기를 갖고, 대화 포착은 원복 주기만 갖는다", () => {
    // 이번 주 추천(2026-10-21) — 반감기 null(묶음을 다 처리하면 수집기가 닫는다) · 원복 7일(주 단위 묶음의 리듬) · 자동 표지 없음
    expect(KIND_META.weekly_pick).toMatchObject({ family: "discovery", halfLifeDays: null, seenRecoverDays: 7, auto: false });
    // 갈래 값(mine 7일)이 아니라 null — 내 기록은 늙지 않고, 수집기가 더 내지 않으면 expireMissing이 닫는다.
    expect(KIND_META.why_note).toMatchObject({ halfLifeDays: null, seenRecoverDays: 14 });
    expect(KIND_META.highlight).toMatchObject({ halfLifeDays: null, seenRecoverDays: 7 });
    // 읽을 거리 — 내용은 늙지 않고(갈래 값도 null이지만 종류 칸에 명시), 한 번 본 내용은 한 달 뒤 다시(원복 30일).
    const reading = KIND_IDS.filter((k) => KIND_META[k].family === "reading");
    expect(reading).toHaveLength(8);
    for (const k of reading) expect(KIND_META[k]).toMatchObject({ halfLifeDays: null, seenRecoverDays: 30, auto: false });
    // 대화 포착 — 반감기는 종류 칸 없이 갈래 값(mine 7일 — 열지 않은 채 묻힌 포착은 흐려진다) · 원복 14일(why_note 관례).
    expect(KIND_META.captured_from_chat.halfLifeDays).toBeUndefined();
    expect(KIND_META.captured_from_chat.seenRecoverDays).toBe(14);
    // 나머지 15종은 선택 칸이 없다(undefined = 갈래 규칙을 따른다). null과 undefined를 섞지 않는다(R27 — `??` 금지의 근거).
    const withException = new Set<string>(["why_note", "highlight", "captured_from_chat", "weekly_pick", ...reading]);
    for (const k of KIND_IDS.filter((k) => !withException.has(k))) {
      expect(KIND_META[k].halfLifeDays).toBeUndefined();
      expect(KIND_META[k].seenRecoverDays).toBeUndefined();
    }
  });

  it("대상·상태 어휘 · isKindId · visitKey · SEEN_MIN_MS", () => {
    // benchmark = 방문 기록 대상(R1 — 수집기는 benchmark 카드를 만들지 않는다, 10-07 2차에 벤치마크 대결을 뺀 뒤 다시 그렇다)
    expect([...SUBJECT_KINDS]).toEqual(["paper", "method", "task", "author", "institution", "benchmark", "external"]);
    expect([...CARD_STATUSES]).toEqual(["active", "expired", "dismissed"]);
    expect(isKindId("weekly_pick")).toBe(true);
    // absorbed_duplicate는 종류가 아니다(스펙 §3 — 인박스 흡수 알림이 맡는다)
    for (const bad of ["absorbed_duplicate", "", 3, null, undefined]) expect(isKindId(bad)).toBe(false);
    expect(visitKey("paper", "abc")).toBe("paper:abc");
    expect(SEEN_MIN_MS).toBe(2000);
  });

  it("kinds.ts는 import 0 · types.ts는 ./kinds의 타입만 읽는다", () => {
    const read = (f: string) => fs.readFileSync(path.join(process.cwd(), "src", "spotlight", f), "utf8");
    const kinds = read("kinds.ts");
    expect(kinds).not.toMatch(/^\s*import\s/m);
    expect(kinds).not.toMatch(/\brequire\(/);
    // 줄끝은 CRLF 체크아웃(core.autocrlf)에서도 같아야 한다 — tests/db/pg-options.test.ts와 같은 분리.
    const imports = read("types.ts").split(/\r?\n/).filter((l) => /^\s*import\s/.test(l));
    expect(imports.length).toBeGreaterThan(0);
    for (const l of imports) expect(l).toMatch(/^import type \{[^}]+\} from "\.\/kinds";$/);
  });
});
