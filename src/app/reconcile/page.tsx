// 옛 북마크용 redirect(/inbox?stream=citation) — 처리 UI가 아니다. 지우지 않는다(2026-10-04 인박스 태스크 6).
import { redirect } from "next/navigation";
import { inboxHref } from "@/inbox/streams";
import { isInternalFrom, withFrom } from "@/app/nav-back";

// 구 인용 확인 화면 — 2026-10-04 인박스(스펙 §0 H7 "처리 UI는 한 벌")가 대신한다: 카드·판단·되돌리기는
// /inbox?stream=citation(src/app/inbox/citation-card.tsx). 옛 링크·북마크를 위해 경로만 남기고, 받은 ?from=은 잇는다.
export const dynamic = "force-dynamic";

export default async function ReconcileRedirect(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = props.searchParams ? await props.searchParams : {};
  const from = typeof sp.from === "string" && isInternalFrom(sp.from) ? sp.from : null;
  redirect(from ? withFrom(inboxHref("citation"), from) : inboxHref("citation"));
}
