// 옛 북마크용 redirect(/inbox?stream=venue) — 처리 UI가 아니다. 지우지 않는다(2026-10-04 인박스 태스크 6).
import { redirect } from "next/navigation";
import { inboxHref } from "@/inbox/streams";
import { isInternalFrom, withFrom } from "@/app/nav-back";

// 구 출처 확정 덱 — 2026-10-04 인박스(스펙 §0 H7 "처리 UI는 한 벌")가 대신한다: 카드·확인 단계·되돌리기는
// /inbox?stream=venue(src/app/inbox/venue-card.tsx), 구 미게재(arXiv) 섹션은 그 흐름의 선택 목록(&scope=arxiv).
// 옛 링크·북마크를 위해 경로만 남기고, 받은 ?from=은 잇는다(/reconcile과 같은 꼴).
export const dynamic = "force-dynamic";

export default async function VenueConfirmRedirect(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = props.searchParams ? await props.searchParams : {};
  const from = typeof sp.from === "string" && isInternalFrom(sp.from) ? sp.from : null;
  redirect(from ? withFrom(inboxHref("venue"), from) : inboxHref("venue"));
}
