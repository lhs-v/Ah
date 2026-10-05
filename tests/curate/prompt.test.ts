/**
 * 큐레이터 프롬프트(개념 층 스펙 §3.2) — 순수 문자열 조립이라 DB 없이 핀한다(notes/prompts.test.ts 관례).
 *
 * 잡는 계약: ① 후보 3묶음이 id·이름·slug·출처·논문 수·정의 요약으로 나열되는가(LLM이 id를 그대로
 * 받아쓸 수 있어야 파서의 knownIds 검사를 통과한다) ② 출력 JSON 스키마 네 배열이 전부 적혔는가
 * ③ 카탈로그를 실제로 바꾸는 동작이라 필요한 규칙 — 빈 배열 허가·id 어휘·한 개념 한 동작·순환 금지·
 * 근거 필수 — 이 실려 있는가 ④ TERM_RULE을 복제하지 않고 재사용하는가.
 */
import { describe, it, expect } from "vitest";
import { buildCuratePrompt, CURATE_DEFINITION_CHARS } from "@/curate/prompt";
import type { CandidateConcept, CurateCandidates } from "@/curate/candidates";
import { TERM_RULE } from "@/notes/prompts";

const ID_A = "11111111-1111-1111-1111-111111111111";
const ID_B = "22222222-2222-2222-2222-222222222222";
const ID_C = "33333333-3333-3333-3333-333333333333";
const P1 = "aaaa1111-1111-1111-1111-111111111111";
const P2 = "aaaa2222-2222-2222-2222-222222222222";

const c = (over: Partial<CandidateConcept> & { id: string }): CandidateConcept => ({
  slug: "x", name: "X", origin: "auto", paperCount: 1, definition: null, papers: [], textHash: "", ...over,
});

const candidates: CurateCandidates = {
  fresh: [c({
    id: ID_A, slug: "mla", name: "MLA", origin: "auto", paperCount: 3,
    definition: "다중 잠재 어텐션 — KV 캐시를 잠재 벡터로 압축한다.",
    papers: [{ id: P1, title: "DeepSeek-V3" }, { id: P2, title: null }],
  })],
  recheck: [c({ id: ID_B, slug: "titans", name: "Titans", origin: "auto", paperCount: 1, papers: [{ id: P1, title: "DeepSeek-V3" }] })],
  pairs: [{
    a: c({ id: ID_C, slug: "multi-latent-attention", name: "Multi-latent Attention", origin: "cwc", paperCount: 7, definition: null }),
    b: c({ id: ID_A, slug: "mla", name: "MLA", origin: "auto", paperCount: 3, definition: null }),
    sim: 0.9123,
  }],
};

describe("buildCuratePrompt", () => {
  it("후보 3묶음이 id·이름·slug·출처·논문 수·정의로 나열되고 쌍은 유사도를 달고 선다", () => {
    const p = buildCuratePrompt(candidates);
    for (const s of [ID_A, ID_B, ID_C, "slug: mla", "slug: titans", "출처 cwc", "출처 auto", "논문 7편", "논문 1편", "다중 잠재 어텐션"])
      expect(p).toContain(s);
    expect(p).toContain("유사도 0.912"); // 소수 3자리 — 문턱(0.86) 근처의 미세 차이가 화면·로그에서 뭉개지지 않게
    // 묶음 머리글이 서로를 구분한다(LLM이 두 목록을 한 덩어리로 읽지 않게).
    // fresh 제목은 **노출 여부**를 말한다 — "새로 생긴"이면 LLM이 나이를 근거로 읽는데, 여기 서는
    // 개념 중 상당수는 오래전에 생겼지만 상한에 밀려 한 번도 카드에 못 올라온 것들이다(0050).
    expect(p).toContain("아직 큐레이션 카드에 오른 적 없는 개념 1종(오래된 것부터)");
    expect(p).not.toContain("새로 생긴 개념");
    // 다시 볼 개념(recheck) 제목은 사실을 말한다(0066) — 개별로 안 봤거나 본문이 바뀐 것만 선다. 편수는 조건이 아니라서(10-05)
    // 제목이 "1편"을 전제하지 않는다(카드의 "논문 N편"은 그대로다 — 위 "논문 1편"·"논문 7편").
    expect(p).toContain("이미 카드에 오른 개념 중 아직 개별로 안 봤거나 본문이 바뀐 것 1종");
    expect(p).not.toContain("논문 1편에만");
    expect(p).not.toContain("1편이라는 사실");
    expect(p).toContain("비슷한 이름 쌍");
    // 쌍 줄이 가리키는 곳은 **바로 아래 카드**뿐이다 — 묶음별 호출이라 한 프롬프트에 앞 묶음이 없다.
    expect(p).toContain("각 줄의 두 id는 바로 아래 카드를 가리킨다");
  });

  it("R3: 후보마다 링크 논문 id·제목이 나열된다 — split의 paperIds가 고를 어휘다", () => {
    const p = buildCuratePrompt(candidates);
    expect(p).toContain(`${P1} DeepSeek-V3`);
    expect(p).toContain(`${P2} (제목 없음)`); // 제목 null도 자리를 지킨다(빈 자리는 서식 오류로 읽힌다)
    expect(p).toContain("논문 없음"); // papers가 빈 후보(쌍의 두 개념)
    // 어휘를 못박는 문장 — 이것이 없으면 LLM이 기억 속 논문 id를 지어낸다.
    expect(p).toContain("그 개념 아래 나열된 논문 id 중에서만");
  });

  it("출력 형식에 네 배열이 전부 적히고, 값 자리가 id임을 명시한다", () => {
    const p = buildCuratePrompt(candidates);
    for (const s of ['"merge"', '"rename"', '"split"', '"discard"', '"from"', '"to"', '"aliases"', '"into"', '"paperIds"', '"reason"'])
      expect(p).toContain(s);
    expect(p).toContain("<id>");
  });

  it("자동 적용되는 동작이라 필요한 규칙 — 빈 배열 허가·id 어휘·한 개념 한 동작·순환 금지·근거 필수", () => {
    const p = buildCuratePrompt(candidates);
    expect(p).toContain("전부 비어도"); // 아무것도 안 하는 것이 기본값
    expect(p).toContain("목록에 없는 id");
    expect(p).toContain("한 동작");
    expect(p).toContain("A→B와 B→A");
    expect(p).toContain("reason이 없거나 빈 항목은 버려진다");
    // 방향 규칙(살아남는 쪽이 to) — 이 문장이 없으면 LLM이 파편을 정본으로 남긴다.
    expect(p).toContain("살아남는 쪽");
    // split·discard가 제안일 뿐임을 LLM에게도 알린다(자동 적용으로 착각한 채 공격적으로 내지 않게).
    expect(p).toContain("제안");
    // 09-20 첫 회차 실측: 옛 문장("모델·시스템의 고유 이름"은 개념이 아니다)이 Qwen3·Whisper·Gemini 등
    // CWC 어휘 6종을 폐기 제안으로 올렸다(사용자: "개념으로 넣어도 나쁘지 않다"). 모델명은 개념이다.
    expect(p).toContain("고유 이름(예: Transformer·Whisper·Gemini 1.5)은 이 서재에서 개념이다");
    expect(p).not.toContain("논문·모델·시스템의 고유 이름");
  });

  it("정의는 CURATE_DEFINITION_CHARS 자에서 잘리고, 프롬프트가 그 숫자를 스스로 말한다", () => {
    const long = "가".repeat(CURATE_DEFINITION_CHARS + 50);
    const p = buildCuratePrompt({ fresh: [c({ id: ID_A, definition: long })], recheck: [], pairs: [] });
    expect(p).toContain(`${"가".repeat(CURATE_DEFINITION_CHARS)}…`);
    expect(p).not.toContain("가".repeat(CURATE_DEFINITION_CHARS + 1));
    expect(p).toContain(String(CURATE_DEFINITION_CHARS)); // 잘린다는 사실을 LLM에게 말해 준다(ENRICH_EXCERPT_RULE 관례)
  });

  it("빈 묶음·정의 없는 개념은 (없음)으로 선다 — 빈 자리가 서식 오류로 읽히지 않게", () => {
    const p = buildCuratePrompt({ fresh: [], recheck: [], pairs: [] });
    expect(p.match(/\(없음\)/g) ?? []).toHaveLength(3);
    const q = buildCuratePrompt({ fresh: [c({ id: ID_A, definition: "   " })], recheck: [], pairs: [] });
    expect(q).toContain("정의: (없음)");
  });

  it("TERM_RULE은 복제하지 않고 그대로 재사용한다 — 노트·개념 페이지와 용어 규칙이 갈리면 안 된다", () => {
    expect(buildCuratePrompt(candidates)).toContain(TERM_RULE);
  });

  // ── 코디네이터 추가 판정: 카드는 id당 1회 · 쌍은 "id ↔ id (유사도)" 줄로 따로 ──────────────
  it("같은 개념이 fresh·pairs에 겹쳐도 카드는 id당 한 번만 선다(쌍은 id 줄로만 가리킨다)", () => {
    const p = buildCuratePrompt(candidates);
    // ID_A는 fresh에도 쌍의 b에도 있다 — 카드(`- id=…` 줄)는 하나뿐이어야 한다.
    expect(p.match(new RegExp(`- id=${ID_A} `, "g")) ?? []).toHaveLength(1);
    // 쌍은 두 id를 가리키는 한 줄이다(카드 재출력이 아니다).
    expect(p).toContain(`${ID_C} ↔ ${ID_A} (유사도 0.912)`);
    // 쌍에서만 나온 개념(ID_C)은 카드가 필요하므로 쌍 묶음 아래에 한 번 선다.
    expect(p.match(new RegExp(`- id=${ID_C} `, "g")) ?? []).toHaveLength(1);
    // 카드가 겹치지 않으니 fresh 쪽의 풍부한 정의·논문이 살아남는다(쌍 쪽 정의는 null이었다).
    expect(p).toContain("다중 잠재 어텐션");
  });
});
