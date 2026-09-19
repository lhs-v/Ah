import { db } from "@/db/client";
import { loadInboxData } from "./inbox-data";
import InboxClient from "./inbox-client";
import { filterInboxPayloadForPaper } from "./inbox-filter";

// 통합 트리아지 /inbox (E-4 Task 1): 5섹션을 두 그룹으로 — 운영·코퍼스 처리(미매핑 태스크 ·
// 진화 제안 · 재개 대기) 다음에 개인 연구 작업(미분류 논문 · 정리 노트 제안). 렌더 순서가 곧 이 순서다(P2).
// SSR로 초기 상태 1방 로드 → 클라 컴포넌트가 optimistic 처리(승인·거부·재개는 기존 API).
export const dynamic = "force-dynamic";

export default async function InboxPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const initial = await loadInboxData(db);
  const searchParams = props.searchParams ? await props.searchParams : {};
  const paper = typeof searchParams.paper === "string" ? searchParams.paper : null;
  return <InboxClient initial={filterInboxPayloadForPaper(initial, paper)} filteredPaperId={paper} />;
}
