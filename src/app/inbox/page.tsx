import { db } from "@/db/client";
import { loadInboxData } from "./inbox-data";
import InboxClient from "./inbox-client";

// 통합 트리아지 /inbox (E-4 Task 1): 4섹션 — 미매핑·미분류·진화 제안·재개 대기.
// SSR로 초기 상태 1방 로드 → 클라 컴포넌트가 optimistic 처리(승인·거부·재개는 기존 API).
export const dynamic = "force-dynamic";

export default async function InboxPage() {
  const initial = await loadInboxData(db);
  return <InboxClient initial={initial} />;
}
