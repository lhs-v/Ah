// 시각 표기 단일 원천 — /status 실행 이력과 절 블록(entity-sections-view)이 같은 포맷을 쓴다.
// status/page.tsx에 살던 것을 Pass D 프런트 Task 2에서 추출(복사 금지 — 표기가 두 벌이 되면
// 같은 시각이 화면마다 다르게 읽힌다). 서버·클라 공용 순수 모듈(react 미의존).

/** 상대 시각("방금"/"N분 전"/…). now를 인자로 받는 이유: 한 렌더의 여러 행이 같은 기준 시각을 공유. */
export function fmtWhen(d: Date, now: number): string {
  const min = Math.round((now - d.getTime()) / 60000);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

/** "MM-DD HH:mm" — 상대 시각("9시간 전")만으로는 "그게 언제였지"를 되짚어야 해서 병기한다(사용자 요청 08-06).
 *  서버가 사용자 PC에서 돌므로 로컬 시각 = KST. */
export function fmtAbs(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "MM-DD" — 절 인라인 출처 줄용(목업 §6: `08-04 gpt-oss 때문에 갱신`, 시·분까지는 소음).
 *  fmtAbs 표기의 날짜 부분에서 파생해 두 표기가 갈라질 수 없게 한다. */
export function fmtDate(d: Date): string {
  return fmtAbs(d).slice(0, 5);
}

/** "YYYY-MM-DD"(로컬) — 연도까지 필요한 날짜 칸용. `toISOString().slice(0, 10)`은 UTC라 KST 00~09시 행이
 *  전날로 보인다(감사 A72) — 그 자르기 대신 이것을 쓴다. fmtAbs와 같은 로컬 구성요소를 쓴다. */
export function fmtYmd(d: Date): string {
  return `${d.getFullYear()}-${fmtDate(d)}`;
}
