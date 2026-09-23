// 생성 대상 선정(H-1 §3) — "노트 없는(또는 무효화된) ready 논문"이 곧 큐: 무저장 파생(가드레일 ④).
// 우선순위: pinned(주력 — §4-1) → 최신 추가순. 프롬프트 버전 불일치도 무효화로 친다(§7).
//
// Pass A/B로 대상이 갈린다(비용이 다르기 때문 — prompts.ts의 버전 분리 주석 참조):
//   A 대상 = 노트 없음 | sourceHash 불일치(원문 변경) | promptVersion 불일치  → 본문 전량 재투입(비쌈)
//   B 대상 = 노트 있음 & suggestVersion 불일치(null 포함)                      → 저장된 노트만 재투입(쌈)
// 후보 질의·pinned 우선·limit은 두 경로가 공유한다(술어만 갈린다 — 정렬 규칙이 두 벌이 되면 드리프트).
// 러너는 이 둘을 직접 부르지 않고 selectTargetsForMode(파일 끝)를 부른다 — 회차 예산과 겹침 제외가 거기 산다.
//
// 형제: 개념·분야 보강(Pass D) 쪽 대상 선정은 classify/enrich-targets.ts다. **"limit은 그 회차에
// 손대는 총수"**라는 예산 규칙을 두 파일이 각자 갖고 있다(단위가 논문 vs 개념·분야라 합칠 수 없다) —
// 한쪽을 바꿀 땐 다른 쪽도 같이 볼 것. 조용히 갈리면 회당 `claude -p` 호출 수 예측이 깨진다.
// 러너가 부르는 진입점은 이 파일의 selectTargetsForMode 하나이고, 그 함수가 두 예산을 각각 들고
// 양쪽 게이트를 부른다(러너에 큐 분기를 흩뿌리지 않는다).
import { and, asc, count, desc, eq, isNotNull, isNull, ne, not, notInArray, or, sql, type SQL } from "drizzle-orm";
import { papers, paperNotes, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { selectEnrichTargets, type EnrichTarget } from "@/classify/enrich-targets";
import { sourceHashOf } from "./ingest-note";
import type { StageMode } from "./stage-mode";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "./prompts";

// ── 잡 레지스트리 큐 술어(T4a) ──────────────────────────────────────────────────────────────
// 여기부터 "잡 레지스트리 큐 술어 끝" 마커까지는 잡 러너(src/jobs/runners/note.ts)의 hasWork·runOne 재료다.
// 파일 **머리**에 두는 이유: 아래 옛 선별(candidates·selectNoteTargets·selectSuggestTargets·selectTargetsForMode)은
// 구 러너 은퇴 때 심볼 단위로 지워진다 — 새 러너가 쓰는 것은 전부 이 블록 안에 있어야 그 삭제가 이 블록을 안 건드린다.
// 이 블록이 쓰는 import: and·asc·count·desc·eq·isNotNull·isNull·ne·not·notInArray·or·sql·SQL(drizzle-orm) ·
// papers·paperNotes·ingestJobs(@/db/schema) · Db · NOTE_PROMPT_VERSION·SUGGEST_PROMPT_VERSION.

export type NoteTarget = { id: string; title: string };

/**
 * **파이프라인이 아직 이 논문을 만지고 있으면 노트를 시작하지 않는다**(최종 리뷰 I-1 · D9·§7.8).
 *
 * 왜: `status='ready'`는 metadata 스텝 직후에 붙는데, references·graph 스텝은 그 뒤에도 pending으로
 * 남아 있다. 그 창에서 노트를 만들면 FactPackage의 **인용 이웃이 빈 채로 굳는다** — 노트는 sourceHash·
 * promptVersion이 같은 한 재생성되지 않으므로 그 빈손이 영구가 된다(09-20 실측: 즉시 처리가 metadata
 * 직후에 떠서 태스크 0·후보만 있는 classify 카드와 같은 창).
 *
 * `failed`는 **제외 조건에 넣지 않는다**: 비필수 스텝(reception 등)이 영구 실패한 논문이 노트를
 * 영원히 못 받는 굶주림이 생긴다. 기다리는 것은 "아직 돌 예정인 일"(pending·running)뿐이다.
 *
 * ⚠ candidates()와 countBacklog()가 **같은 이 상수를 쓴다** — 술어가 갈리면 데몬이 "할 일이 있다"고
 * 보고도 선별이 0편을 돌려주는 헛걸음이 30초마다 돈다(countBacklog 도크의 동일성 규율과 같은 줄).
 */
const noPendingIngestJob = sql`not exists (
  select 1 from ${ingestJobs} j
  where j.paper_id = ${papers.id} and j.status in ('pending','running')
)`;

/**
 * note 대상 술어의 SQL판 — selectNoteTargets의 JS 필터(노트 없음 ∨ A 버전 불일치 ∨ 원문 해시 불일치)와
 * **한 글자도 어긋나면 안 된다**(countBacklog 도크의 해시 순서 경고 그대로: convert_to → sha256 → hex → left 32).
 * countBacklog와 큐 단위 판(countPaperQueue·nextPaperTarget)이 이 상수 하나를 쓴다.
 */
const notePendingSql: SQL = or(
  isNull(paperNotes.paperId),
  ne(paperNotes.promptVersion, NOTE_PROMPT_VERSION),
  sql`${paperNotes.sourceHash} <> left(encode(sha256(convert_to(${papers.fullText}, 'UTF8')), 'hex'), 32)`,
)!;

/** suggest 버전 낡음 — suggest_version은 nullable이라 `is distinct from`이다(`<>`면 NULL이 조용히 빠져
 *  신규 노트가 큐에서 사라진다 — 가장 흔한 대상이다). */
const suggestStaleSql: SQL = sql`${paperNotes.suggestVersion} is distinct from ${SUGGEST_PROMPT_VERSION}`;

// 한 단위씩 도는 러너는 **단위마다** 다음 대상을 묻고, 스케줄러는 판정마다 hasWork(수)를 묻는다. 아래 옛
// 선별(candidates → JS 해시)을 쓰면 그때마다 full_text 전량을 끌어온다 — 그래서 수·다음 1편을 SQL로 답한다.
// 순위는 옛 rank()와 같다: pinned 먼저 → createdAt desc(동률은 id asc로 결정론).

/** 논문 큐 둘 — 값이 잡 id(note·suggest)와 같다(러너가 억제 기억 키로 그대로 쓴다). */
export type PaperQueue = "note" | "suggest";

/**
 * suggest 큐 = 노트 있음 ∧ suggest 낡음 ∧ **note 대기 아님**. 마지막 조건이 옛 selectTargetsForMode의
 * A/B 겹침 제외의 SQL판이다 — 두 프롬프트 버전이 함께 오르면 같은 논문이 양쪽에 뜨는데, note 잡이
 * note→suggest를 이어 붙이므로 suggest 잡이 먼저 집으면 낡은 노트로 제안을 한 번 더 태운다.
 * `not(notePendingSql)`이 안전한 이유: 노트가 있는 행이면 세 갈래가 전부 확정값이다(prompt_version·
 * source_hash는 not null, full_text는 바깥 술어가 not null로 거른다) — NULL이 not()을 삼킬 자리가 없다.
 */
const QUEUE_SQL: Record<PaperQueue, SQL> = {
  note: notePendingSql,
  suggest: and(isNotNull(paperNotes.paperId), suggestStaleSql, not(notePendingSql))!,
};

/** 두 큐 공통의 바깥 술어 — candidates()·countBacklog와 같은 조건(+ 호출부 억제 창). */
function paperQueueWhere(queue: PaperQueue, excludeIds: readonly string[]): SQL {
  return and(
    eq(papers.status, "ready"),
    ne(papers.mapStatus, "shelved"),
    isNotNull(papers.fullText),
    // 빈 본문('')은 러너의 fullText 가드가 빈손으로 돌려보낸다 — 큐에 남기면 hasWork가 영영 1로 붙든다.
    sql`length(${papers.fullText}) > 0`,
    noPendingIngestJob,
    excludeIds.length > 0 ? notInArray(papers.id, [...excludeIds]) : undefined,
    QUEUE_SQL[queue],
  )!;
}

/** 큐의 대기 논문 수 — 잡의 hasWork(웹 상태 표도 부르는 싼 count 1문장). excludeIds = 억제 중인 논문. */
export async function countPaperQueue(db: Db, queue: PaperQueue, excludeIds: readonly string[] = []): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(paperQueueWhere(queue, excludeIds));
  return Number(row?.n ?? 0);
}

/** 큐의 다음 1편(pinned → 최신순) — 잡의 runOne이 처리할 단위. 없으면 null. */
export async function nextPaperTarget(
  db: Db, queue: PaperQueue, excludeIds: readonly string[] = [],
): Promise<NoteTarget | null> {
  const [row] = await db
    .select({ id: papers.id, title: papers.title })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(paperQueueWhere(queue, excludeIds))
    .orderBy(sql`case when ${papers.queueState} = 'pinned' then 0 else 1 end`, desc(papers.createdAt), asc(papers.id))
    .limit(1);
  return row ? { id: row.id, title: row.title ?? "(무제)" } : null;
}

// ── 잡 레지스트리 큐 술어 끝 ────────────────────────────────────────────────────────────────

type CandidateRow = {
  id: string; title: string | null; fullText: string | null; queueState: string | null;
  noteId: string | null; noteHash: string | null; notePv: string | null; suggestVersion: string | null;
};

/** 후보 질의 — 노트 대상이 될 수 있는 논문 전량(ready·본문 있음·지도에서 뺀 것 아님) + 노트 상태 좌조인. */
async function candidates(db: Db): Promise<CandidateRow[]> {
  return db
    .select({
      id: papers.id, title: papers.title, fullText: papers.fullText, queueState: papers.queueState,
      createdAt: papers.createdAt, noteId: paperNotes.paperId, noteHash: paperNotes.sourceHash,
      notePv: paperNotes.promptVersion, suggestVersion: paperNotes.suggestVersion,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    // 스펙 §3.3: 종전 `mapStatus='active'`는 "입장(분류 확인) 전엔 노트가 없다"를 뜻했다. 분류
    // 확인 자체가 폐지되고(2026-09-20) 입장은 파이프라인 말단이 자동으로 하므로, 그 조건을 두면
    // 수집이 끝나기 전 논문이 통째로 빠진다 — 빼는 것은 사람이 명시로 내린 `shelved`뿐이다.
    // map_status는 not null이라
    // `ne`가 행을 흘리지 않는다(nullable이면 null이 조용히 빠졌을 자리).
    .where(and(
      eq(papers.status, "ready"), ne(papers.mapStatus, "shelved"), isNotNull(papers.fullText),
      noPendingIngestJob,
    ))
    .orderBy(desc(papers.createdAt));
}

/** 공통 순위·절단 — pinned 우선, 그룹 내부는 createdAt desc 유지(JS sort는 stable). */
function rank(rows: CandidateRow[], limit: number): NoteTarget[] {
  return rows
    .sort((a, b) => (a.queueState === "pinned" ? 0 : 1) - (b.queueState === "pinned" ? 0 : 1))
    .slice(0, limit)
    .map((r) => ({ id: r.id, title: r.title ?? "(무제)" }));
}

/** Pass A(본문 → 노트) 대상. 기존 selectNoteTargets의 규칙 그대로 — 노트 없음·원문 변경·A 버전 불일치. */
export async function selectNoteTargets(db: Db, limit: number): Promise<NoteTarget[]> {
  const rows = await candidates(db);
  return rank(
    rows.filter((r) => r.noteId == null || r.noteHash !== sourceHashOf(r.fullText) || r.notePv !== NOTE_PROMPT_VERSION),
    limit,
  );
}

/** Pass B(노트 → 분류 제안) 대상. 노트가 있어야 하고(입력이 그 노트다), 그 노트를 현행 B가 아직 처리하지
 *  않았을 때만. suggestVersion=null(신규 노트·A 재실행으로 무효화)도 `!==`로 자연히 잡힌다. */
export async function selectSuggestTargets(db: Db, limit: number): Promise<NoteTarget[]> {
  const rows = await candidates(db);
  return rank(rows.filter((r) => r.noteId != null && r.suggestVersion !== SUGGEST_PROMPT_VERSION), limit);
}

/**
 * 백로그 **수만** 세는 판정(T9 리뷰 R1 ② · 데몬 §7.4). 위 두 선별과 답은 같지만 경로가 다르다:
 * 여기서는 본문을 프로세스로 가져오지 않고 **SQL이 해시까지 계산한다**.
 *
 * 왜 따로 두는가: 데몬은 30초마다 "지금 할 일이 있나"만 묻는데, 그 물음에 `candidates()`를 쓰면
 * 논문 전량의 `full_text`를 네트워크로 끌어와 sha256을 돌린다(수백 편 × 수십 KB × 하루 2,880번).
 * 실제로 **할 일이 있을 때만** 비싼 선별(`selectTargetsForMode`)을 부르는 것이 이 함수의 존재 이유다.
 *
 * ⚠ 술어는 위 두 함수와 **한 글자도 어긋나면 안 된다**(어긋나면 데몬이 영원히 돌거나 영원히 잔다).
 * 특히 해시: `sourceHashOf`는 utf8 문자열의 sha256 hex를 **32자로 자른다** — SQL도 같은 순서로
 * `convert_to(…,'UTF8')` → `sha256` → `encode(…,'hex')` → `left(…,32)`여야 한다(어긋나면 전량이
 * 영구 재생성 대상이 된다). tests/notes/select-targets.test.ts의 한글 본문 핀이 그 동일성을 지킨다.
 */
export async function countBacklog(db: Db, excludeIds: readonly string[] = []): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(
      and(
        eq(papers.status, "ready"),
        ne(papers.mapStatus, "shelved"),
        isNotNull(papers.fullText),
        noPendingIngestJob, // candidates()와 한 상수(I-1)
        // 호출부가 "지금 손대지 않을 논문"을 빼는 창(러너의 실패 억제 — failure-cooldown.ts).
        // 억제 중인 논문이 여기 계속 잡히면 데몬은 "할 일이 있다"고 보고 30초마다 비싼 선별을
        // 되살린다(LLM은 억제가 막지만 full_text 전량 스캔은 그대로다). 빈 배열이면 조건 없음.
        excludeIds.length > 0 ? notInArray(papers.id, [...excludeIds]) : undefined,
        // note 대상 세 갈래 ∨ suggest 대상 — 술어의 정본은 파일 머리 큐 술어 블록의 상수(큐 단위 판과 한 벌).
        or(notePendingSql, suggestStaleSql),
      ),
    );
  return Number(row?.n ?? 0);
}

/** 한 회차가 실제로 손댈 대상 — 러너의 세 루프(A 큐 = note→suggest, B 큐 = suggest만, D 큐 = 보강)에 그대로 먹인다. */
export type ModeTargets = { aTargets: NoteTarget[]; bTargets: NoteTarget[]; dTargets: EnrichTarget[] };

/**
 * 실행 모드별 대상 선정 — 예산 규칙과 겹침 제외를 여기 한 곳에 모은다(러너에 분기를 흩뿌리지 않는다).
 *   note = A 큐만 · suggest = B 큐만 · enrich = D 큐만 · all(기본·예약 러너) = **세 큐 모두**, note→suggest→enrich 순서.
 *
 * 논문 예산: limit은 "그 회차에 손대는 논문 총수"다. A를 먼저 채우고 **남은 만큼만** B를 가져온다
 *   (A가 limit을 다 쓰면 B는 0편). 큐마다 limit을 따로 적용하면 한 회차의 `claude -p` 호출 수가
 *   예고 없이 늘어 구독 예측이 깨진다 — A는 논문당 2회(A+B), B는 1회. 사용자의 심상은 "회당 N편".
 *
 * 개념 예산(enrichLimit)이 **논문 예산과 별개 숫자**인 이유는 정반대다: 단위가 논문이 아니라
 *   개념·분야이고 1종이 `claude -p` 1회라, 한 숫자에 섞으면 "회당 N편"의 뜻이 흐려지고 A가 밀릴수록
 *   D가 굶는다(설계 §8). 그래서 D는 `remaining`을 받지 않고 자기 숫자만 쓴다.
 *
 * enrichLimit이 0이면 게이트를 **아예 부르지 않는다** — 0은 "후보가 없다"가 아니라 "이 회차엔 D를
 *   돌지 않는다"이고(정책 기본값이 0 = 끔), 그 판정을 한 줄로 보이게 두는 편이 낫다.
 *
 * 겹침: A·B 두 큐는 대체로 배타적이지만 NOTE_PROMPT_VERSION과 SUGGEST_PROMPT_VERSION이 동시에 오르면 같은 논문이
 *   양쪽에 뜬다. A 루프가 이미 그 논문의 A→B를 돌므로 B 큐에서는 뺀다(같은 회차 중복 실행 방지).
 *   D 큐는 단위가 달라 겹칠 수 없다(논문 vs 개념·분야).
 *
 * B를 `remaining`이 아니라 `limit`으로 길어오는 이유: 제외 대상은 A 대상뿐이라 상위 `limit`에서
 *   최대 `aTargets.length`편만 빠진다 → 남는 편수 ≥ limit - aTargets.length = remaining. 즉 `limit`이면
 *   항상 충분하고, `remaining`으로 길어오면 겹친 만큼 자리가 빈 채로 회차가 끝난다.
 */
export async function selectTargetsForMode(
  db: Db, mode: StageMode, limit: number, enrichLimit: number,
): Promise<ModeTargets> {
  // verify = V 큐(신규 벤치마크 제안 검증) 전용 모드. 이 함수의 소관은 A·B·D 큐뿐이라 전부 빈손으로
  // 돌려준다 — mode verify로 불려도 대상 0으로 무해해야 한다(예산이 mode verify에서 paperLimit=enrichLimit=0
  // 이라 아래로 흘러도 결과는 같지만, 그 불변식을 run-budget에 기대지 않고 여기서 명시한다).
  // V 큐 선별·배선은 src/verify/run-verify.ts의 몫(검증 라인 플랜 V-Task 5가 채운다).
  if (mode === "verify") return { aTargets: [], bTargets: [], dTargets: [] };

  const dTargets = mode === "note" || mode === "suggest" || enrichLimit <= 0
    ? []
    : await selectEnrichTargets(db, enrichLimit);

  if (mode === "note") return { aTargets: await selectNoteTargets(db, limit), bTargets: [], dTargets };
  if (mode === "suggest") return { aTargets: [], bTargets: await selectSuggestTargets(db, limit), dTargets };
  if (mode === "enrich") return { aTargets: [], bTargets: [], dTargets };

  const aTargets = await selectNoteTargets(db, limit);
  const remaining = limit - aTargets.length;
  if (remaining <= 0) return { aTargets, bTargets: [], dTargets };
  const aIds = new Set(aTargets.map((t) => t.id));
  const bTargets = (await selectSuggestTargets(db, limit)).filter((t) => !aIds.has(t.id)).slice(0, remaining);
  return { aTargets, bTargets, dTargets };
}
