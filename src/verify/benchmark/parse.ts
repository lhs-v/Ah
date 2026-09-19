/**
 * 벤치마크 검증 verdict 파서(검증 라인 스펙 §4 — V-Task 3). `Verifier.parse`의 구현체 재료 —
 * **던지지 않고 빈손(null) 착지**(parseEnrichOutput 동형 규율). 형식 위반·근거 없는 판정은 버린다:
 * null이면 run-verify가 apply를 부르지 않고 카드는 pending 유지 → 다음 회차 재선정(수렴은 회차
 * 예산이 상한 — verifier.ts 계약).
 *
 * 계약 시그니처(parse(raw))와의 차이: 화이트리스트·원 slug는 대상마다 다르므로 ctx로 받는다 —
 * run-verify(V-Task 5)가 조립 시 target과 buildBenchmarkVerifyPrompt의 반환(vocabSlugs)을 닫아
 * `parse(raw)`로 어댑트한다. **vocabSlugs는 반드시 프롬프트 빌더가 반환한 그 목록**이어야 프롬프트
 * 문자열과 화이트리스트가 같은 원천이 된다(플랜 V-Task 3 지침 — 두 벌이면 어휘 드리프트).
 */
import { extractJson, parseBenchmarkLinks, type EnrichBenchmarkLink } from "@/notes/types";

/** verdict 어휘(스펙 §4 출력 스키마) — 프롬프트(출력 형식 문구)와 파서(런타임 검증)의 단일 원천. */
export const BENCHMARK_VERDICTS = ["public", "origin_paper", "not_found"] as const;
export type BenchmarkVerdictKind = (typeof BENCHMARK_VERDICTS)[number];

export type BenchmarkVerdict = {
  verdict: BenchmarkVerdictKind;
  /** 정식 표기 — null이면 apply가 labelFromSlug 폴백(approve-suggestion 관례). */
  name: string | null;
  /** 항상 확정 문자열: 교정값(kebab 재정규화) 또는 원 slug. 기존 unique와의 충돌 시 원 slug 유지는
   *  DB를 아는 apply의 몫이다(스펙 §4 파서 강제 — 여기서는 형식만). */
  slug: string;
  aliases: string[];
  /** 접을 기존 벤치마크 slug — ctx.vocabSlugs(프롬프트에 실린 어휘) 밖이면 **이 필드만** 버려
   *  null(신규 취급)이다. 판정 전체를 버리지 않는 이유: 접기 오판의 처방은 신규 생성(파편은 병합으로
   *  수습 가능 — 스펙 §4 보수성)이지 재시도가 아니다. */
  foldInto: string | null;
  /** parseBenchmarkLinks 재사용(SSOT kind·http(s)만·reason 필수). null=무응답·[]=탐색했는데 못 찾음. */
  links: EnrichBenchmarkLink[] | null;
  hfId: string | null;
  reason: string;
};

export type ParseBenchmarkVerdictCtx = {
  /** 검증 대상의 원 slug(카드 slug) — 교정값이 비거나 형식 위반일 때의 폴백. */
  originalSlug: string;
  /** 프롬프트에 실린 기존 어휘 slug 목록(buildBenchmarkVerifyPrompt 반환값 — 같은 원천 강제). */
  vocabSlugs: readonly string[];
};

/**
 * slug 재정규화 — harvest-cwc.ts benchmarkSlug와 동형의 **지역 함수**(소문자·비영숫자→대시·앞뒤 대시
 * 제거). 그 파일 머리주석의 slugify 규율 그대로: 이 저장소의 slugify는 모듈마다 자기 규칙의 지역
 * 함수다(wiki/slug.ts는 유니코드 보존·타 모듈 재사용 금지, classify/evolution.ts는 24자 절단 —
 * 섞으면 슬러그 드리프트가 조용히 생긴다). 여기 규칙은 벤치마크 slug 관례(schema §benchmarks 주석)와
 * 같아야 교정값이 카탈로그의 unique 열쇠와 같은 공간에 산다.
 */
function normalizeBenchmarkSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function isVerdictKind(v: unknown): v is BenchmarkVerdictKind {
  return typeof v === "string" && (BENCHMARK_VERDICTS as readonly string[]).includes(v);
}

export function parseBenchmarkVerdict(raw: string, ctx: ParseBenchmarkVerdictCtx): BenchmarkVerdict | null {
  let j: {
    verdict?: unknown; name?: unknown; slug?: unknown; aliases?: unknown;
    foldInto?: unknown; links?: unknown; hfId?: unknown; reason?: unknown;
  };
  try {
    j = extractJson(raw) as typeof j;
  } catch {
    return null; // JSON이 아예 없거나 복구 불가 — 빈손 착지(다음 회차 재시도)
  }
  if (typeof j !== "object" || j === null) return null;

  // verdict·reason 필수(스펙 §4 파서 강제) — 근거 없는 판정은 판정이 아니다.
  if (!isVerdictKind(j.verdict)) return null;
  const reason = typeof j.reason === "string" ? j.reason.trim() : "";
  if (reason === "") return null;

  const links = parseBenchmarkLinks(j.links);
  // public인데 links가 비면 모순 — 게이트가 공개 URL 하나뿐(스펙 §2)이라 URL 없는 public은 성립하지
  // 않는다. null(무응답)·[](못 찾음)·전 항목 규율 탈락 전부 같은 모순. origin_paper·not_found는 links
  // 없이 성립한다(원 논문 예외·탈락 판정).
  if (j.verdict === "public" && (links == null || links.length === 0)) return null;

  // foldInto 화이트리스트: 프롬프트에 실린 어휘 slug만(스펙 §4) — 밖이면 그 필드만 버림(신규 취급).
  const foldRaw = typeof j.foldInto === "string" ? j.foldInto.trim() : "";
  const foldInto = foldRaw !== "" && ctx.vocabSlugs.includes(foldRaw) ? foldRaw : null;

  // slug 교정: kebab 재정규화 — 비거나(정규화 후 빈 문자열 포함) 형식 위반(비문자열)이면 원 slug 유지.
  const corrected = typeof j.slug === "string" ? normalizeBenchmarkSlug(j.slug) : "";
  const slug = corrected !== "" ? corrected : ctx.originalSlug;

  const name = typeof j.name === "string" && j.name.trim() !== "" ? j.name.trim() : null;
  const aliases = Array.isArray(j.aliases)
    ? j.aliases.filter((a): a is string => typeof a === "string" && a.trim() !== "").map((a) => a.trim())
    : [];
  const hfId = typeof j.hfId === "string" && j.hfId.trim() !== "" ? j.hfId.trim() : null;

  return { verdict: j.verdict, name, slug, aliases, foldInto, links, hfId, reason };
}
