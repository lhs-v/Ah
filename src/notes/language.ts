/**
 * 정리 노트 언어 검사 — 설명 문장은 한국어다(prompts.ts TERM_RULE · LANGUAGE_RULE). 저장 전에 ingestNote가 부르고, 걸리면 저장하지 않고
 * 실패한다(잡이 그 논문을 실패로 세어 대기 뒤 다시 묻는다 — notes/failure-cooldown.ts).
 *
 * 2026-11-26 실측(사용자 "정리 노트 요약 2편은 다시 해주고"): codex(gpt-6-astra) 노트 359편 중 69편에 일본어가 섞였고(제목·낱말 단위가
 * 대부분 — "### 既存研究との比較" · "Experienceとinstruction의 trade-off", 25편은 문장 단위) 2편은 요약·절이 통째로 중국어였다. Claude 노트
 * 96편은 0 · 서재에 일본어를 다루는 논문은 없다. 그대로 저장되어 논문 페이지·지도 카드에 보였다.
 *
 * 절이 한국어가 아니다:
 *   - 일본어 — 히라가나가 한 글자라도 있다(일본어 문장·제목에는 조사 の·は·と가 든다). 가타카나만 있는 이름·음역 예시는 통과한다(Claude 노트 BPE
 *     논문의 `Barack Obama → Барак Обама → バラク・オバマ` — 정당한 인용). 따옴표·코드 안의 인용(`…` · "…" · “…” · 「…」)은 셈에서 뺀다.
 *   - 중국어 — 한글이 하나도 없고 한자가 CHINESE_MIN자를 넘는다(한국어 절 안의 데이터셋 이름·짧은 원문 인용은 걸리지 않게 절 단위로 본다).
 */

/** 한글이 없는 절을 중국어로 보는 한자 수 문턱 — 표 머리의 짧은 원문(데이터셋 이름 등)은 넘지 않는다. */
export const CHINESE_MIN = 20;

const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;
/** 따옴표·코드 안의 인용 — 일본어 셈에서 뺀다(예문 인용은 노트가 쓴 말이 아니다). */
const QUOTED = /`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|「[^」\n]*」/g;

/** 한국어가 아닌 절의 열쇠(넣은 순서대로) — 빈 배열이면 통과. */
export function nonKoreanSections(sections: Record<string, { md: string } | undefined>): string[] {
  const bad: string[] = [];
  for (const [key, s] of Object.entries(sections)) {
    const md = s?.md ?? "";
    if (md === "") continue;
    const hiragana = count(md.replace(QUOTED, ""), /[ぁ-ゖ]/g);
    const hangul = count(md, /[가-힣]/g);
    const han = count(md, /[㐀-䶿一-鿿]/g);
    if (hiragana > 0 || (hangul === 0 && han > CHINESE_MIN)) bad.push(key);
  }
  return bad;
}
