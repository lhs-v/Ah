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

/** 경과 길이("12초"/"4분"/"2시간"/"3일") — 1분 미만은 초까지 말한다(데몬 틱처럼 30초 리듬의 사실은 fmtWhen이면 늘
 *  "방금"으로 뭉개진다 — 브리프 B1). 1분 이상의 문턱·반올림은 fmtWhen과 같다(`${fmtSpan(ms)} 전` === fmtWhen). 음수는 0초. */
export function fmtSpan(ms: number): string {
  const s = Math.round(Math.max(0, ms) / 1000);
  if (s < 60) return `${s}초`;
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min}분`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간`;
  return `${Math.floor(h / 24)}일`;
}

/** 달력 부품(연·월(1~12)·일·시(0~23)·분). tz(IANA, 예 "Asia/Seoul")가 있으면 Intl로 그 시간대의 부품을,
 *  없으면 현행 로컬 부품을 준다(감사 B6 — 테스트가 기계 시간대와 무관하게 KST 경계를 단언하는 자리). */
function calParts(d: Date, tz?: string): { y: number; mo: number; da: number; h: number; mi: number } {
  if (tz == null) return { y: d.getFullYear(), mo: d.getMonth() + 1, da: d.getDate(), h: d.getHours(), mi: d.getMinutes() };
  const got: Record<string, number> = {};
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23",
  });
  for (const part of fmt.formatToParts(d)) if (part.type !== "literal") got[part.type] = Number(part.value);
  return { y: got.year, mo: got.month, da: got.day, h: got.hour, mi: got.minute };
}

/** "MM-DD HH:mm" — 상대 시각("9시간 전")만으로는 "그게 언제였지"를 되짚어야 해서 병기한다(사용자 요청 08-06).
 *  서버가 사용자 PC에서 돌므로 로컬 시각 = KST. tz를 주면 그 시간대(IANA)로 읽는다. */
export function fmtAbs(d: Date, tz?: string): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const c = calParts(d, tz);
  return `${p(c.mo)}-${p(c.da)} ${p(c.h)}:${p(c.mi)}`;
}

/** "MM-DD" — 절 인라인 출처 줄용(목업 §6: `08-04 gpt-oss 때문에 갱신`, 시·분까지는 소음).
 *  fmtAbs 표기의 날짜 부분에서 파생해 두 표기가 갈라질 수 없게 한다. */
export function fmtDate(d: Date, tz?: string): string {
  return fmtAbs(d, tz).slice(0, 5);
}

/** "YYYY-MM-DD"(로컬) — 연도까지 필요한 날짜 칸용. `toISOString().slice(0, 10)`은 UTC라 KST 00~09시 행이
 *  전날로 보인다(감사 A72) — 그 자르기 대신 이것을 쓴다. fmtAbs와 같은 구성요소(calParts)를 쓴다. */
export function fmtYmd(d: Date, tz?: string): string {
  return `${calParts(d, tz).y}-${fmtDate(d, tz)}`;
}

/** "2026년 10월 20일"(로컬 — fmtYmd와 같은 구성요소) — 읽는 화면의 날짜(기관 스펙 §17.1 규칙 2: 상대 시간어 대신 절대 날짜 · 수정 이력 행 ·
 *  서재에 들임 줄). tz를 주면 그 시간대(IANA)로 읽는다. */
export function fmtDayKo(d: Date, tz?: string): string {
  const c = calParts(d, tz);
  return `${c.y}년 ${c.mo}월 ${c.da}일`;
}

/** "2026년 10월 20일 14:03" — 관리 접힘의 갱신 상태 줄(기관·저자 `▸ 관리` — 해 없는 "10-20 14:03" 대신, 기관 스펙 §17.1 규칙 2). */
export function fmtDayTimeKo(d: Date, tz?: string): string {
  return `${fmtDayKo(d, tz)} ${fmtAbs(d, tz).slice(6)}`;
}

/** 상대 시각을 쓰는 기한 — 넘으면 날짜로 적는다("23일 전"은 날짜보다 읽기 어렵다 — 스포트라이트 스펙 §5 요소 5). */
export const RECENT_REL_MS = 7 * 86_400_000;

/** 카드·목록 시각 한 벌: 7일 이내(경계 포함)면 상대("3일 전"), 넘으면 "MM-DD". abs는 title용 절대 시각("MM-DD HH:mm").
 *  홈 스포트라이트·서재 소식·/spotlight가 같은 함수를 쓴다(표기가 두 벌이면 같은 카드가 화면마다 다르게 읽힌다). */
export function fmtRecent(d: Date, now: number): { text: string; abs: string } {
  return { text: now - d.getTime() <= RECENT_REL_MS ? fmtWhen(d, now) : fmtDate(d), abs: fmtAbs(d) };
}
