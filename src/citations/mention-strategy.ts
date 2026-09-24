/** 멘션 전략 층(§8) — 패턴(markers)과 오케스트레이션(build) 사이의 "언제 무엇을 쓰나".
 * 왜 분리(플랜 §Architecture): v1의 배타 분기(번호 획득 성공 → 저자-연도 경로 도달 불가)가
 * Cosmos형 전멸(refs만 번호식·본문은 저자-연도, 22쌍 0멘션)의 구조적 뿌리 —
 * 스타일 프로파일이 후보 집합을 고르고 멘션은 후보 합집합으로 수집한다.
 * 새 표기 스타일 추가 = markers에 패턴 + 여기 후보 한 줄(§8 LLM 룰 제안 파이프라인의 반영 지점). */
import {
  findNumericRefNumber,
  numericMarkerRegex,
  findAlphaRefLabel,
  alphaMarkerRegex,
  authorYearRegexes,
  ALPHA_TOKEN_SOURCE,
  ALPHA_BIB_MIN,
  NUMERIC_BODY_TOKEN_SOURCE,
} from "./markers";

export type StyleProfile = {
  numericBodyCount: number;
  alphaBib: boolean;
  /** 서지 최대 항목 번호(브래킷식 토큰 기준, 미판별 시 null) — 범위 마커의 규모 게이트(07-18). */
  maxRefNumber: number | null;
};

/** 본문에 숫자 브래킷 마커가 이 수 미만이면 번호식 후보를 만들지 않는다.
 * 판단 근거는 반드시 "본문" — refs 목록의 [n] 토큰 수로 판단하면 Cosmos형을 오판한다(실측 §8 R5). */
export const NUMERIC_BODY_MIN = 1;

export function profileCiting(bodyText: string, refsText: string): StyleProfile {
  let numericBodyCount = 0;
  for (const _ of bodyText.matchAll(new RegExp(NUMERIC_BODY_TOKEN_SOURCE, "g"))) numericBodyCount++;
  const alphaBib = [...refsText.matchAll(new RegExp(ALPHA_TOKEN_SOURCE, "g"))].length >= ALPHA_BIB_MIN;
  // 서지 최대 항목 번호 — 브래킷 토큰 2개 이상일 때만 유의미(번호식 서지 판단과 동일 문턱).
  const refNums = [...refsText.matchAll(/\[(\d{1,3})\]/g)].map((m) => parseInt(m[1], 10));
  const maxRefNumber = refNums.length >= 2 ? Math.max(...refNums) : null;
  return { numericBodyCount, alphaBib, maxRefNumber };
}

export type CitedMarkerKey = {
  titleFp: string;
  surname: string | null;
  /** 인용하는 논문의 참고문헌 **항목** 선두 저자 성(surname.ts entryLeadSurname — 2026-09-24 마커 후속 ①). DB 성(surname)과
   *  다를 때 저자-연도 후보를 하나 더 만든다("OpenAI (2023)" — DB 1저자 "OpenAI Josh Achiam"→"Achiam"으로는 못 잡던 언급). */
  altSurname?: string | null;
  year: number | null;
  /** 같은 성의 y+1 논문이 코퍼스에 실존 — +1 창 차단(GPT-1/GPT-2류 형제 오귀속 방지, 플랜 §설계 1). */
  blockPlusOne: boolean;
};

/** 피인용 하나에 대한 후보 마커 집합 — collectMentions가 합집합으로 소비한다.
 * 저자-연도는 항상 후보(번호식 논문의 서술형 인용도 실제 멘션 — 플랜 §설계 3). */
export function buildMarkersFor(profile: StyleProfile, refsText: string, key: CitedMarkerKey): RegExp[] {
  const out: RegExp[] = [];
  if (profile.numericBodyCount >= NUMERIC_BODY_MIN && refsText) {
    const num = findNumericRefNumber(refsText, key.titleFp);
    if (num != null) out.push(numericMarkerRegex(num));
  }
  if (profile.alphaBib && refsText) {
    const label = findAlphaRefLabel(refsText, key.titleFp);
    if (label) out.push(alphaMarkerRegex(label));
  }
  if (key.year) {
    // 연도 창 [y, y+1]: 실측 불일치 3건(Rombach·Rafailov·Dosovitskiy) 전부 "본문 표기=게재연도=DB+1"
    // 방향 — y-1은 실증 없이 과탐만 늘려 배제(플랜 §설계 1).
    const years = key.blockPlusOne ? [key.year] : [key.year, key.year + 1];
    if (key.surname) out.push(...authorYearRegexes(key.surname, years));
    // 항목 선두 저자 성이 DB 성과 다르면(대소문자 무시) 후보 하나 더 — 같으면 정규식 중복만 늘어 건너뛴다.
    const alt = key.altSurname?.trim();
    if (alt && alt.toLowerCase() !== (key.surname ?? "").toLowerCase()) out.push(...authorYearRegexes(alt, years));
  }
  return out;
}
