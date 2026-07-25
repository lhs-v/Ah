// D-1: 인용/서지 텍스트 정규화 단일 원천 — parse-references(서지)·verify-anchors(저장측 앵커 판정)·
// anchor-layer(표시측 재탐색)가 각자 정규화를 흩어 처리하던 것(glue 실사고·near 과다의 공통 뿌리)을
// 여기 한 곳으로 수렴한다. "PDF 추출물의 어떤 변형을 같게 볼지"의 규칙이 단일 원천이고, 소비처마다
// 적용 방식(길이 변경 허용 여부)은 다를 수 있다 — 그 경계는 각 소비처 코드의 주석에 명문화한다.
//
// 실사례(5편 노트 리뷰 공통 지적): PDF 텍스트 추출은 줄 끝 하이픈 분절("con-\nfidence" →
// "con- fidence")·곡선따옴표("division of labour")·유니코드 마이너스(−)를 남긴다. 이것들은
// 내용 문제가 아니라 추출 잡음이므로 관용해야 near가 다시 "진짜 의심" 신호가 된다.

/** 줄바꿈 하이픈 분절 접합: 하이픈 뒤에 공백(개행 포함)이 오면 PDF 줄바꿈 분절로 보고 접합한다.
 * 공백 없는 하이픈("feed-forward"·"multi-head")은 진짜 복합어이므로 보존한다. */
export function dehyphenate(s: string): string {
  return s.replace(/-\s+/g, "");
}

/** 곡선따옴표·유니코드 대시류를 ASCII로. 일반 하이픈(-)은 건드리지 않는다(dehyphenate가 별도 처리). */
export function normalizeQuotes(s: string): string {
  return s
    .replace(/[“”]/g, '"') // “ ” → "
    .replace(/[‘’]/g, "'") // ' ' → '
    .replace(/[−–—]/g, "-"); // −(마이너스)·–(en dash)·—(em dash) → -
}

/** 인용 텍스트 매치 판정용 정규화: 따옴표/대시 정규화 → 하이픈 분절 접합 → 공백 압축 → trim → 소문자화.
 * verify-anchors(저장측 exact/near 판정)의 단일 원천 — 길이가 바뀌어도 되는 소비처 전용
 * (anchor-layer 표시측은 오프셋 보존 제약 때문에 이 함수를 그대로 쓸 수 없다 — 그쪽은 정규식 관용으로
 * 같은 등가 규칙을 원본 텍스트 위에서 표현한다). */
export function normalizeForMatch(s: string): string {
  return dehyphenate(normalizeQuotes(s)).replace(/\s+/g, " ").trim().toLowerCase();
}
