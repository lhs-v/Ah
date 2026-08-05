/**
 * Pass D 발췌 수집(설계 §9) — 게이트가 고른 엔티티 하나에 대해 "LLM에게 무엇을 보여줄지"를 모은다.
 *
 * LLM은 이 발췌만 보고 절을 고칠지 `no_change`일지 정한다. 그래서 이 파일의 설계를 지배하는 것은
 * 다음 **실측 사실** 하나다: 개념명은 링크된 노트 본문에 거의 나타나지 않는다.
 *
 *   flash-attention 5편 중 1편 · layer-normalization 37편 중 7편 · softmax 47편 중 19편
 *
 * 이유는 Pass B의 링크 규칙이다 — Pass A가 뽑은 `signals`(슬러그 목록)를 보고 붙이지, **본문에 이름이
 * 있어서 붙이는 게 아니다.** 따라서 "이 개념을 언급한 섹션"은 링크된 논문의 20~40%에만 존재하고,
 * 매칭 실패는 예외가 아니라 **다수 경로**다. 폴백(노트 `summary`)이 없으면 나머지 60~80%가 빈손으로
 * 넘어가고, LLM은 링크가 47편인 개념에 대해 19편만 보고 판단하게 된다.
 *
 * `summary`는 Pass A가 "이게 무슨 논문인가"를 2~5줄로 쓴 것이라 개념 맞춤은 아니다. 그래도 폴백으로
 * 쓰는 근거는 이 패스가 답해야 하는 질문이 "이 개념을 쓰는 논문들이 무엇인가"이기 때문이다 — 개념
 * 맞춤 문장보다 약하지만 빈손보다는 확실히 낫고, `kind`로 구분해 두면 프롬프트(Task 6)가 두 층을 다르게
 * 소개할 수 있다("이 섹션이 개념을 직접 언급한다" vs "이 개념을 쓰는 논문의 요약이다").
 *
 * 범위: 받은 `paperIds`로만 일한다. **어느 논문 집합을 넘길지(newPaperIds vs allPaperIds)는 호출자의
 * 몫**이다 — 신규 유입만 볼지 전량을 다시 볼지는 회차 정책이고, 그 정책이 여기 숨으면 러너가 못 바꾼다.
 */
import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperNotes } from "@/db/schema";
import { normalizeForMatch } from "@/citations/text-normalize";
import {
  NOTE_SECTIONS, getNoteSummary, type NoteSection, type NoteSections,
} from "@/notes/types";

export type Excerpt =
  | { kind: "section"; paperId: string; paperTitle: string; sectionKey: string; text: string }
  | { kind: "summary"; paperId: string; paperTitle: string; text: string };

/**
 * 발췌 길이 상한(문자). 회당 논문이 47편(softmax)까지 가므로 상한이 곧 프롬프트 예산이다 — 47 × 400 ≈
 * 18.8K자가 최악이고, 여기에 절 본문·CWC 설명·지시문이 더 붙는다.
 *
 * **문장 경계를 지키지 않고 그냥 자른다.** 근거 셋: ① 형제 선례가 그렇다(`buildSectionsDigest`가 Pass B
 * 입력을 `md.slice(0, 200)`로 자른다 — 두 패스가 같은 노트를 다른 규칙으로 자르면 "왜 B는 봤는데 D는
 * 못 봤나"를 설명할 수 없다). ② 상한이 고정이라 프롬프트 크기가 예측 가능하다 — 문장 경계까지 늘리면
 * 상한이 입력에 따라 흔들리고, 마침표가 없는 불릿·표·수식 문단에서는 경계를 못 찾아 예외 규칙이 또
 * 필요해진다. ③ 잘린 자리가 마크다운 중간이어도 LLM 판단에는 해가 없다 — 이 발췌는 렌더 대상이 아니라
 * 읽을거리이고, 어차피 절 본문의 근거가 아니라 "이런 논문들이 있다"는 재료다.
 */
const EXCERPT_CHARS = 400;

/**
 * 매칭 키 — `normalizeForMatch`(D-1의 단일 정규화 원천)의 출력 위에 **후처리 한 겹**만 얹는다.
 * 새 정규화를 만들지 않는다: 따옴표·대시·줄바꿈 하이픈 분절·공백·대소문자 규칙은 전부 그 함수 것이고,
 * 여기서 추가로 하는 일은 "남은 하이픈을 공백과 같게 본다" 하나뿐이다.
 *
 * 그 한 겹이 왜 필요한가(먼저 실측하고 정했다). `normalizeForMatch`의 `dehyphenate`는 **공백이 뒤따르는**
 * 하이픈만 접합한다(`"con-\nfidence"` → `"confidence"`) — PDF 줄바꿈 분절만 잡고 진짜 복합어
 * (`"multi-head"`)는 보존하는 것이 그 함수의 의도다. 그래서 슬러그를 그대로 넣으면:
 *
 *   normalizeForMatch("flash-attention") → "flash-attention"   (하이픈 보존)
 *   normalizeForMatch("Flash Attention") → "flash attention"   ← 본문 표기
 *
 * 둘이 안 맞는다. 슬러그의 하이픈은 **단어 구분자**이지 복합어 하이픈이 아니므로, 양쪽 모두에서
 * 하이픈을 공백으로 눕히고 다시 압축하면 `flash-attention`·`Flash Attention`·`Flash-Attention`이 한 점
 * (`"flash attention"`)으로 모인다. 건초더미와 바늘에 **같은 함수를 쓰는 것**이 이 규칙의 전부다.
 *
 * ⚠ 붙여 쓴 표기(`"FlashAttention"` → `"flashattention"`)는 여전히 안 맞는다. 구분자를 전부 제거하면
 * 맞출 수 있지만, 그러면 건초더미에서도 공백이 사라져 아래 단어 경계 판정이 통째로 무너진다
 * (`"or gan"`이 `"organ"`과 같아진다). 재현율 한 뼘 때문에 정밀도를 버리지 않는다.
 */
function matchKey(s: string): string {
  return normalizeForMatch(s).replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

/** 정규식 메타문자 이스케이프 — 개념명에 `+`(`c++`)·`.`·`(`가 실제로 들어온다. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 단어 경계로 감싼 바늘. 경계를 안 두면 짧은 개념 슬러그가 남의 단어 속에서 걸린다 — `gan`이 `organ`·
 * `elegant`에, `t5`가 아무 숫자 뒤에 걸려 무관한 섹션이 "이 개념을 언급한 섹션"으로 승격된다.
 *
 * `\b` 대신 `[a-z0-9]` 여집합 lookaround를 쓰는 이유는 **노트가 한국어**라서다. `\b`는 한글을 비단어
 * 문자로 보므로 `"softmax를"`처럼 조사가 붙은 형태에서 기대대로 동작할지가 엔진 정의에 의존한다.
 * 여기서는 "영숫자에 이어 붙어 있지 않다"만 명시적으로 요구한다 — 조사·괄호·문장부호는 전부 경계로
 * 인정되고(한국어 노트의 정상 표기), 영단어 내부 매칭만 막힌다. 입력은 matchKey를 거쳐 소문자다.
 */
function needleRegex(key: string): RegExp {
  return new RegExp(`(?<![a-z0-9])${escapeRegExp(key)}(?![a-z0-9])`);
}

/** 앞 EXCERPT_CHARS 자. 원본 md를 그대로 자른다(매칭용 정규화본이 아니라 **사람이 읽는 텍스트**를 넘긴다). */
function clip(md: string): string {
  return md.trim().slice(0, EXCERPT_CHARS);
}

/**
 * 이 논문 노트에서 개념을 언급한 섹션 하나. 없으면 undefined(호출자가 summary로 폴백).
 *
 * **선택 규칙: `NOTE_SECTIONS` 정의 순서로 첫 매칭.** 결정론이어야 하는 이유부터 — 같은 DB·같은 개념에
 * 대해 회차마다 다른 섹션이 뽑히면 같은 입력이 다른 프롬프트를 만들고, `no_change`가 나왔어야 할 자리에
 * 흔들리는 재작성이 생긴다. jsonb 키 순회 순서 같은 우연에 기대면 안 된다.
 *
 * 그 순서를 고른 이유(단순한 결정론이면 아무 고정 순서나 되지만, 이왕이면 좋은 것을 고른다):
 * `NOTE_SECTIONS`는 임의 나열이 아니라 **서사 순서**다(왜 → 무엇·어떻게 → 결과 → 평가, types.ts:4).
 * 앞쪽(background·prior_limits·problems·framework·principles)은 개념이 **설명되는** 자리고, 뒤쪽
 * (experiments·comparison)은 표와 수치 사이에서 이름만 스치는 자리다. 앞에서부터 집으면 "왜 이 개념을
 * 쓰는가"가 담긴 문단이 먼저 잡힌다 — 개념 페이지를 쓰는 데 필요한 것이 정확히 그것이다.
 *
 * `status === "na"`는 건너뛴다. 명시적 na는 md가 있어도 "해당 없음" 서술이고(parsePassAOutput이 md를
 * 지우지 않고 status만 남긴다), 그걸 근거로 주면 LLM이 부재를 존재로 읽는다. 형제 `buildSectionsDigest`가
 * Pass B 입력에서 na를 빼는 것과 같은 판단이다.
 */
function matchingSection(
  sections: NoteSections, needles: RegExp[],
): { sectionKey: string; md: string } | undefined {
  const bySection = sections as Partial<Record<string, NoteSection>>;
  for (const { key } of NOTE_SECTIONS) {
    const sec = bySection[key];
    if (sec == null || sec.status === "na" || typeof sec.md !== "string" || sec.md.trim() === "")
      continue;
    const hay = matchKey(sec.md);
    if (needles.some((re) => re.test(hay))) return { sectionKey: key, md: sec.md };
  }
  return undefined;
}

/**
 * 논문별 발췌 최대 1건. 순서는 **넘겨받은 `paperIds` 순서** — 호출자(게이트)가 이미 코드포인트로 확정해
 * 이력에 저장하는 순서라, 여기서 다시 정렬하면 프롬프트 순서와 이력 순서가 갈린다.
 *
 * 노트가 없는 논문은 그냥 빠진다(innerJoin). Pass A 미실행·실패 논문이 여기 섞이는 것은 정상이고,
 * 빈 자리를 만들어 넘기면 프롬프트에 제목만 있는 유령 항목이 생긴다.
 *
 * ⚠ N+1 금지: 조회는 **1회**다. `paperIds`가 47편까지 가는데 논문마다 노트를 읽으면 회차당 수백 쿼리가
 * 된다. 빈 배열 가드가 먼저 있는 이유는 `inArray(col, [])`가 드리즐에서 `false` 상수로 접히긴 하지만
 * 굳이 왕복할 이유가 없어서다.
 */
export async function collectEnrichExcerpts(
  db: Db,
  entity: { name: string; slug: string; aliases: string[] },
  paperIds: string[],
): Promise<Excerpt[]> {
  if (paperIds.length === 0) return [];

  // 바늘: 이름·슬러그·별칭 전부. aliases가 매칭률에 직접 걸린다 — mergeMethod가 병합된 개념의 slug·name을
  // 거기 흡수하므로(merge-method.ts), 별칭을 빼면 병합 전 표기로 쓰인 노트가 통째로 안 잡힌다.
  // 빈 키는 버린다(빈 정규식은 모든 문자열에 매치돼 전 섹션이 거짓 매칭된다).
  const needles = [entity.name, entity.slug, ...entity.aliases]
    .map(matchKey)
    .filter((k) => k !== "")
    .map(needleRegex);

  const rows = await db
    .select({
      paperId: paperNotes.paperId,
      title: papers.title,
      sections: paperNotes.sections,
    })
    .from(paperNotes)
    .innerJoin(papers, eq(papers.id, paperNotes.paperId))
    .where(inArray(paperNotes.paperId, paperIds));

  const byPaper = new Map(rows.map((r) => [r.paperId, r]));

  const out: Excerpt[] = [];
  for (const paperId of paperIds) {
    const row = byPaper.get(paperId);
    if (row === undefined) continue; // 노트 없음
    const sections = row.sections as NoteSections;
    const paperTitle = row.title ?? ""; // papers.title은 nullable(수집 직후 미채움) — 빈 제목이 사실이다.

    const hit = matchingSection(sections, needles);
    if (hit !== undefined) {
      out.push({ kind: "section", paperId, paperTitle, sectionKey: hit.sectionKey, text: clip(hit.md) });
      continue;
    }
    // 폴백. summary가 없는 구 노트(summary 신설 전 저장분)는 getNoteSummary가 null을 주고, 그 논문은
    // 보여줄 것이 없으므로 빠진다 — 개념과 무관한 섹션을 아무거나 집어 채우는 것보다 정직하다.
    const summary = getNoteSummary(sections);
    if (summary !== null) out.push({ kind: "summary", paperId, paperTitle, text: clip(summary.md) });
  }
  return out;
}
