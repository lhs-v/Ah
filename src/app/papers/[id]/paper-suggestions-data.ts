// 논문별 제안 로더(A-1a) — 허브 "제안" 탭용. 전역 /inbox(loadInboxData)와 **동일 원천**
// (classify_inbox pending·note_task_link/note_concept_link/note_benchmark_link)에 paperId 스코프만
// 얹는다 — 파편화 0. 승인/거부는 기존 /api/classify 그대로(한 곳 승인이 양쪽에서 즉시 소멸).
// 벤치마크 편입은 벤치마크 플랜 Task 6 Step 1c(Task 4 리뷰 구멍: kind 2종 하드코드라 벤치마크
// 카드가 전역 /inbox에만 뜨고 해당 논문 허브 탭엔 안 떴다).
import { and, asc, eq, inArray } from "drizzle-orm";
import { classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";
import { NOTE_CHANNELS } from "@/notes/note-channels";
import type { NoteSuggestionRow } from "@/app/inbox/inbox-data"; // 동일 타입 재사용(원천 일치)
import { attachSimilarConcepts } from "@/notes/attach-similar-concepts"; // E-1: /inbox와 같은 공통 헬퍼(중복 구현 금지)

export type PaperSuggestions = {
  taskLinks: NoteSuggestionRow[];
  conceptLinks: NoteSuggestionRow[];
  benchmarkLinks: NoteSuggestionRow[];
};

export async function loadPaperSuggestions(db: Db, paperId: string): Promise<PaperSuggestions> {
  // kind 목록은 채널 기술자 파생(E-Task 2 리뷰 라운드 — /inbox 로더와 같은 전환). **파생은 이 로드까지만**:
  // 아래 kind별 명명 필드 배선(taskLinks류·PaperSuggestions 키)은 여전히 수동이라, 채널 +1이면 카드가
  // 로드까지는 오고도 어느 필드에도 안 실린다(tsc 무신호 — note-channels.ts 머리주석의 수동 잔류 ③).
  const rows = await db
    .select()
    .from(classifyInbox)
    .where(and(eq(classifyInbox.status, "pending"), inArray(classifyInbox.kind, NOTE_CHANNELS.map((ch) => ch.inboxKind))))
    .orderBy(asc(classifyInbox.createdAt));
  const mine = rows.filter((r) => (r.payload as { paperId?: string })?.paperId === paperId);
  const toRow = (r: (typeof rows)[number]): NoteSuggestionRow => {
    const pl = r.payload as { paperId: string; slug: string; reason?: string; quotes?: string[]; isNew?: boolean };
    return {
      id: r.id,
      paperId: pl.paperId,
      paperTitle: null, // 허브는 이미 이 논문 안 — 재표시 불필요
      slug: pl.slug,
      reason: pl.reason ?? "",
      quotes: Array.isArray(pl.quotes) ? pl.quotes : [],
      isNew: pl.isNew === true,
    };
  };
  const conceptLinksRaw = mine.filter((r) => r.kind === "note_concept_link").map(toRow);
  return {
    taskLinks: mine.filter((r) => r.kind === "note_task_link").map(toRow),
    conceptLinks: await attachSimilarConcepts(db, conceptLinksRaw),
    // similar를 붙이지 않는 것은 /inbox 로더와 같은 판단(inbox-data.ts 주석 — 벤치마크 표기 변형은
    // 결정론 dedup·hfId 앵커의 몫이라 유사 후보 재료가 불요).
    benchmarkLinks: mine.filter((r) => r.kind === "note_benchmark_link").map(toRow),
  };
}
