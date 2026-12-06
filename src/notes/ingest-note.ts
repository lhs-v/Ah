// 파스→검증→저장(H-1 §4) — Pass A는 paper_notes 전량 교체 upsert(트랜잭션),
// Pass B는 인박스 적립만(§0 판단 계층 — 표시·승인은 H-2). 재상정 가드(§5d)는 결정론:
// 같은 (paperId, kind, slug)의 rejected/pending 이 있으면 스킵. LLM 판단이 아니라 대조다.
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { papers, paperNotes, classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";
import { parseNoteOutput, parseSuggestOutput, SUMMARY_KEY, type NoteOutput, type NoteProposal, type NoteSections } from "./types";
import { verifyAnchors } from "./verify-anchors";
import { nonKoreanSections } from "./language";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "./prompts";
import { NOTE_CHANNELS, NOTE_INBOX_KINDS, type NoteLinkInboxKind, linkTargetIdBySlug, linkedEntitySlugs } from "./note-channels";
import { autoApproveConcept, loadActiveConcepts } from "./auto-approve";
import { labelFromSlug } from "./label-from-slug";
import type { ExistingConcept } from "./similar-concepts";

export function sourceHashOf(fullText: string | null): string {
  return createHash("sha256").update(fullText ?? "").digest("hex").slice(0, 32);
}

/** 노트 답을 저장할 수 있나 — 답 탓의 실패(형식 · 한국어가 아닌 절)는 사유로 돌려준다. ingestNote가 이 사유로 던지고(기존 노트는 그대로 ·
 *  잡이 실패로 세어 다시 묻는다), 잡 러너는 사유가 있으면 큰 모델로 한 번 더 묻는다(2026-11-26 — runners/note.ts). 한 규칙 한 자리.
 *  unparsed = 파서가 못 읽은 답(형식)이다 — 읽혔지만 언어 문턱에 걸린 답과 가른다(종류별 기록의 못 읽은 답은 파서가 못 읽은 것만 센다 — kind-tally.ts unreadable). */
export function readNoteAnswer(raw: string): { ok: true; out: NoteOutput } | { ok: false; error: string; unparsed: boolean } {
  let out: NoteOutput;
  try {
    out = parseNoteOutput(raw);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), unparsed: true };
  }
  // 한국어가 아닌 절(일본어·중국어 — language.ts)이 있으면 저장하지 않는다.
  const foreign = nonKoreanSections({ [SUMMARY_KEY]: out.summary, ...out.sections });
  if (foreign.length > 0) return { ok: false, error: `노트가 한국어가 아니다(일본어·중국어 절: ${foreign.join(", ")}) — 저장하지 않고 다시 묻는다`, unparsed: false };
  return { ok: true, out };
}

/** 연결 제안 답을 읽을 수 있나(형식) — ingestSuggestions가 던지는 자리와 같은 파서. 못 읽으면 사유, 읽히면 null(큰 모델로 다시 — 2026-11-26). */
export function suggestAnswerProblem(raw: string): string | null {
  try {
    parseSuggestOutput(raw);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export async function ingestNote(
  db: Db,
  paperId: string,
  raw: string,
  // effort는 model과 같은 필수 인자다(optional로 두면 호출부가 조용히 빠뜨려 provenance가 다시 비는데,
  // 그게 이 컬럼이 생긴 이유다). "안 넘김"을 표현하고 싶으면 model과 같은 'cli-default' 센티널을 쓴다.
  meta: { model: string; effort: string; contextSnapshot: unknown },
): Promise<void> {
  const [paper] = await db.select({ pages: papers.pages, fullText: papers.fullText }).from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);
  const read = readNoteAnswer(raw);
  if (!read.ok) throw new Error(read.error);
  const out = read.out;
  const sections = {} as NoteSections;
  for (const [key, s] of Object.entries(out.sections))
    (sections as Record<string, unknown>)[key] = { ...s, anchors: verifyAnchors(s.anchors, paper.pages as string[] | null, paper.fullText) };
  // h1-4 A: summary를 sections._summary 특수 키로 저장(마이그레이션 회피). 앵커는 섹션과 동일 검증 파이프.
  //   NOTE_SECTIONS 순회엔 없으므로 그룹·목차·순번에 끼지 않고, note-view가 최상단 리드 블록으로 별도 렌더.
  (sections as Record<string, unknown>)[SUMMARY_KEY] = {
    md: out.summary.md,
    anchors: verifyAnchors(out.summary.anchors, paper.pages as string[] | null, paper.fullText),
  };
  const values = {
    paperId,
    sections,
    signals: out.signals,
    contextSnapshot: meta.contextSnapshot,
    model: meta.model,
    effort: meta.effort,
    promptVersion: NOTE_PROMPT_VERSION,
    // Pass A가 노트를 새로 쓰면 그 노트를 입력으로 삼았던 Pass B 결과는 낡는다 → null로 리셋해
    // 다음 틱에 B 대상으로 잡히게 한다(set: values로 재사용되므로 upsert 재생성 시에도 리셋된다).
    suggestVersion: null,
    sourceHash: sourceHashOf(paper.fullText),
    updatedAt: new Date(), // 재생성 추적(H-2) — set: values로 재사용되어 upsert 시에도 갱신
    // ⚠ createdAt은 **일부러 없다**(insert는 defaultNow, update는 무접촉 = 최초 생성 시각 불변).
    // 기준선 오염 카운터(enrich-targets.ts candidatesOfKind — "노트 생성이 기준선 기록보다 늦은가")가
    // 이 불변에 기댄다: set에 createdAt을 넣거나 delete+insert로 리팩터하면 재생성 전량이 오염
    // 오탐이 된다. 계약: tests/notes/ingest-note.test.ts "재생성 시 updatedAt이…"의 createdAt 단언.
  };
  await db.insert(paperNotes).values(values).onConflictDoUpdate({ target: paperNotes.paperId, set: values });
}

/** Pass B 인입 결과. deposited=인박스 **원장** 적립 건수 — 사람 대기 카드(task·benchmark의 발명 제안)와
 *  개념 자동 승인 원장 행(개념 층 §2.1 — approved·rejected로 착지)의 합이다. 개념이 더는 pending으로
 *  쌓이지 않는 뒤에도 한 칸에 두는 이유: 러너 로그·job_runs.summary(ops/job-runs.ts)가 이 형상을 계약으로
 *  쓰고 있고, "이 논문이 인박스에 남긴 흔적 수"라는 뜻은 그대로이기 때문이다.
 *  autoApplied=기존 어휘(isNew=false) 즉시 링크 건수(§5f #1) — 자동 승인의 fold·생성분은 **여기 안 센다**
 *  (그쪽 결과는 원장 행 status로 읽는다).
 *  skippedUnknown=isNew=false인데 slug 미존재라 드롭된 건수(task+concept+benchmark 합산) — 승인해도 실패하는 무효
 *  제안이라 인박스에 넣지 않지만, 신호가 조용히 사라지지 않게 러너 로그로 가시화한다.
 *  skippedRejected=재상정 가드(§5d)에 걸려 자동 적용을 건너뛴 건수 — 사람이 거절했거나 이미 인박스에
 *  pending으로 대기 중인 (paperId, kind, slug)는 자동 적용도 우회하면 안 된다(거절 기억 우회 차단).
 *  **개념 자동 승인도 이 가드를 먼저 태우고, 걸리면 여기서 센다**(자동 승인이야말로 가장 조용한 우회다).
 *  droppedOverCap=새 개념·새 벤치마크 상한(SUGGEST_NEW_CAP)에 걸려 파서가 버린 제안 수(인박스 여정 §5) —
 *  이 숫자는 **파서 층**의 것이라 dedup 강등·미존재 드롭과 섞이지 않는다(LLM 출력의 과잉만 센다). */
export type IngestSuggestionsResult = { deposited: number; autoApplied: number; skippedUnknown: number; skippedRejected: number; droppedOverCap: number };

/** 인박스 적립 + 기존 어휘 자동 링크(§5f #1). 재상정 가드: (paperId, kind, slug) 기존 rejected/pending 존재 시
 *  스킵 — 이 가드는 인박스 적립뿐 아니라 자동 적용에도 동일하게 적용된다(거절을 자동 적용이 무시하면 안 됨).
 *
 *  성공 시 paper_notes.suggestVersion을 현행 SUGGEST_PROMPT_VERSION으로 찍는다(= 이 노트는 이 B 버전이 처리했다).
 *  기록을 러너가 아니라 여기서 하는 이유: "B 출력이 인입됐다"와 "그 B 버전을 기록한다"는 같은 사건이라,
 *  둘을 떼면 호출부가 늘 때 조용히 어긋난다(기록 누락 = B 무한 재실행). throw로 빠지면 아무것도 안 찍히고
 *  다음 틱에 다시 대상이 되는 것이 옳은 동작이다. 노트 행이 없는 논문이면 UPDATE 0행 — 무해한 no-op. */
export async function ingestSuggestions(db: Db, paperId: string, raw: string): Promise<IngestSuggestionsResult> {
  const out = parseSuggestOutput(raw);
  // 자동 승인 ①(논문 고유 이름 판정)의 재료 — 제목은 채널 루프 밖에서 1회만 읽는다. 없는 논문이면
  // undefined가 와도 무해하다(술어가 title null에서 false를 낸다 — paper-name.ts 한계 주석).
  const [paperRow] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, paperId));
  // 재상정 가드(§5d) 대조 집합 — 자동 적용 루프보다 먼저 계산해야 한다. 거절/pending인 (kind,slug)는
  // 인박스 적립뿐 아니라 자동 적용도 건너뛴다(거절 기억 우회 차단·중복 방지). 전량 로드 후 JS 필터는
  // 기존 패턴 그대로다(성능 개선은 E-Task 2 범위 밖 — 순수 리팩터).
  const existing = await db
    .select({ kind: classifyInbox.kind, payload: classifyInbox.payload, status: classifyInbox.status })
    .from(classifyInbox)
    .where(and(inArray(classifyInbox.kind, [...NOTE_INBOX_KINDS]), inArray(classifyInbox.status, ["pending", "rejected"])));
  const seen = new Set(
    existing
      .filter((e) => (e.payload as { paperId?: string })?.paperId === paperId)
      .map((e) => `${e.kind}:${(e.payload as { slug?: string })?.slug ?? ""}`),
  );
  let autoApplied = 0;
  let skippedUnknown = 0;
  let skippedRejected = 0;
  let ledger = 0; // 자동 승인이 남긴 원장 행 수(deposited에 합산 — 위 도크)
  // fold 대조 어휘는 **필요할 때 1회만** 싣고 같은 배치에서 재사용한다(개념 isNew 제안이 없으면 쿼리 0회).
  let conceptVocab: ExistingConcept[] | null = null;
  // 인박스 적립 후보 — 채널 순서(NOTE_CHANNELS: task → concept → benchmark). T6(§5)에서 area 제안이
  // 폐지돼 이 배열은 빈 값에서 출발한다(구 코드는 구 area 제안 필드를 맨 앞에 넣었다). 원소 타입을
  // NoteLinkInboxKind로 좁힌 것이 그 폐지의 **타입 층 못** 이었고, 앵커 묶음이 kind enum 자체를 3종으로 좁혀
  // (0053 행 삭제 · T9 enum) 구 area kind 값은 이제 어디에도 쓸 수 없다.
  const candidates: Array<{ kind: NoteLinkInboxKind; p: NoteProposal }> = [];
  // 채널 루프(E-Task 2 — 구 task/concept/benchmark 동형 루프 3벌의 공통 1벌). 채널별 차이(dedup 게이트
  // 유무·규칙, active 필터 유무, 링크 insert의 컬럼)는 전부 기술자 필드다(note-channels.ts 머리주석).
  for (const ch of NOTE_CHANNELS) {
    // dedup 게이트(§5f #1·#3b): isNew 제안을 기존 카탈로그와 보수적 대조해 false-new를 기존 링크로
    // 강등. 게이트가 없는 채널(task)은 제안을 그대로 쓴다 — 규칙·근거는 기술자 dedup 필드의 주석.
    const proposals = ch.dedup ? await ch.dedup(db, ch.proposalsOf(out)) : ch.proposalsOf(out);
    // 이미 연결된 slug 재제안 방지(A-2·§1) — 이 논문의 현재 링크와 대조. dedup의 기존-강등 **이후**
    // 적용해, 강등된 slug가 이미 linked면 그것도 재제안하지 않는다.
    // ⚠ 여기서 목록을 미리 걸러내면 안 된다(링크 quotes Task 1): 이 필터의 목적은 **인박스 재적립 방지**지
    // 자동 적용 차단이 아니다. isNew=false 제안은 이미 링크된 slug라도 아래 upsert에 도달해야
    // coalesce가 quotes 없는 구 링크를 채운다(SUGGEST_PROMPT_VERSION 재실행 = 복구 경로). 판별은 루프 안에서.
    const linked = new Set(await linkedEntitySlugs(db, ch, paperId));
    // 기존 어휘 링크 자동 적용(§5f #1) — isNew=false이고 실존하는 slug만. 발명(isNew=true)은 인박스 유지.
    // isPrimary는 절대 세우지 않는다(§5f #5 — primary가 Area 파생을 결정하므로 CWC·사람 소관).
    // 미존재 slug(isNew=false)는 승인해도 실패하는 무효 제안이라 드롭(statusCol 있는 채널은 merged 포함
    // — active만 링크 대상).
    const idBySlug = await linkTargetIdBySlug(db, ch);
    // 링크 quotes(Task 1): 자동 적용은 insert가 아니라 **coalesce upsert**다(insertAutoLink) — 신규면
    // quotes를 싣고, 기존 행이면 quotes가 null일 때만 채운다(있는 quotes는 안 덮음). 이 coalesce가
    // 재실행 복구의 메커니즘: SUGGEST_PROMPT_VERSION을 올려 재실행하면 quotes 없는 구 note_auto 링크가 채워진다.
    // 빈 quotes는 []가 아니라 null로 착지 — []를 저장하면 coalesce가 non-null로 보고 이후 재충전을 막는다.
    for (const p of proposals) {
      const alreadyLinked = linked.has(p.slug);
      if (p.isNew === true) {
        if (alreadyLinked) continue; // 이미 연결된 slug는 재제안하지 않는다(A-2·§1) — 자동 승인도 안 탄다
        if (!ch.autoApproveNew) { candidates.push({ kind: ch.inboxKind, p }); continue; }
        // 재상정 가드(§5d)를 **여기서** 먼저 태운다: 아래 적립 루프의 seen 검사는 pending 적립분만
        // 지키므로, 자동 승인이 그 앞을 지나가면 사람이 거절한 개념을 자동으로 되살리게 된다.
        if (seen.has(`${ch.inboxKind}:${p.slug}`)) { skippedRejected++; continue; }
        conceptVocab = conceptVocab ?? (await loadActiveConcepts(db));
        const vocab = conceptVocab;
        const outcome = await autoApproveConcept(db, {
          paperId, paperTitle: paperRow?.title ?? null,
          slug: p.slug, reason: p.reason, quotes: p.quotes, existing: vocab,
        });
        // 방금 만든 개념을 어휘에 즉시 편입 — 같은 배치의 뒤 제안이 그 개념으로 접힐 수 있어야
        // 한 논문이 스스로 파편 2행을 만드는 일이 없다(§2.1 fold 대상은 "지금의 카탈로그"다).
        if (outcome.kind === "created") vocab.push({ slug: p.slug, name: labelFromSlug(p.slug), aliases: [] });
        seen.add(`${ch.inboxKind}:${p.slug}`); // 같은 출력 안의 중복 재처리 차단(적립 루프와 같은 규칙)
        // **원장 행을 실제로 쓴 갈래만** 센다 — deposited의 뜻이 "이 논문이 인박스에 남긴 흔적 수"라
        // (위 도크) R14 멱등 재현(folded ledgered=false: 기존 원장의 결과를 되읽기만 했다)을 세면
        // SUGGEST_PROMPT_VERSION 재실행마다 쓰지도 않은 행이 카운터에서 늘어난다.
        if (outcome.kind !== "folded" || outcome.ledgered) ledger++;
        continue;
      }
      if (seen.has(`${ch.inboxKind}:${p.slug}`)) { skippedRejected++; continue; } // 거절/pending 제안은 자동 적용 안 함(§5d) — 링크가 이미 있어도 보수적으로 손대지 않는다
      const entityId = idBySlug.get(p.slug);
      if (!entityId) { skippedUnknown++; continue; } // 무효 제안 드롭·카운트
      await ch.insertAutoLink(db, { paperId, entityId, quotes: p.quotes.length > 0 ? p.quotes : null });
      if (!alreadyLinked) autoApplied++; // 기존 링크 보강은 "즉시 링크 건수"가 아니다(카운터 의미 보존)
    }
  }
  // 후보 0건 조기 반환은 두지 않는다 — 빈 배열 순회는 어차피 no-op이고, 출구가 하나여야
  // 아래 suggestVersion 기록이 "제안 0건" 경로에서 빠지지 않는다(0건도 B가 정상 처리한 것이다).
  let n = 0;
  for (const c of candidates) {
    if (seen.has(`${c.kind}:${c.p.slug}`)) continue;
    await db.insert(classifyInbox).values({
      kind: c.kind,
      status: "pending",
      payload: { paperId, slug: c.p.slug, reason: c.p.reason, quotes: c.p.quotes, isNew: c.p.isNew === true },
    });
    seen.add(`${c.kind}:${c.p.slug}`); // 같은 출력 안의 동일 (kind,slug) 반복도 차단 — LLM 출력 불신
    n++;
  }
  await db.update(paperNotes).set({ suggestVersion: SUGGEST_PROMPT_VERSION }).where(eq(paperNotes.paperId, paperId));
  return { deposited: n + ledger, autoApplied, skippedUnknown, skippedRejected, droppedOverCap: out.droppedOverCap };
}
