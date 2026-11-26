/**
 * POST /api/visits { kind, id, tab? } — 방문 계수(스포트라이트 스펙 §7 "방문 기록" · SP4). 상세 페이지의 VisitBeacon이 탭 보임
 * 2초 뒤 1회 보낸다. kind = 상세 페이지가 있는 여섯(paper·method·task·author·institution·benchmark — R1. external은 서재
 * 밖 논문이라 상세 페이지가 없다), id = uuid. 그 밖은 400 `{ error }`.
 * tab(2026-11-26 — 논문 탭 열람): kind paper일 때만, 탭 어휘(src/papers/tabs.ts) 안에서만. 있으면 상세 방문이 아니라 논문 탭 계수기
 * (paper_tab_visits)를 올린다 — 논문 탭 바가 보이는 탭마다 같은 비콘을 꽂는다(페이지 방문은 페이지의 비콘이 따로 센다).
 *
 * 대상 존재는 확인하지 않는다: 계수기일 뿐이고(정상 사용에서 entity_visits 행 수 ≤ 대상 수), 비콘은 상세 페이지가 notFound()를 통과한
 * 뒤에만 선다. 없는 대상의 계수는 어떤 카드의 subjectId와도 맞물리지 않아 무해하다 — 여섯 종류의 존재 질의를 방문마다
 * 붙일 값이 없다. id 형식은 거른다 — 형식이 틀린 id를 DB에 넘기면 uuid 캐스트가 던져 500이 된다(src/lib/uuid.ts, 본문
 * 인자라 400).
 * 본문은 application/json만 받는다(Task 10 리뷰) — 비콘은 탭이 보이는 중에 apiCall로 보내므로 sendBeacon의 text/plain을
 * 받을 이유가 없고, 받으면 다른 사이트가 사전 요청 없이 방문 수를 올려 "방문 기록 없음" 카드를 지울 수 있다.
 * 바꾸는 것이 계수 +1뿐이라 다른 사이트가 보낼 수 있는 형식을 막을 값이 없다(조절·숨김·초기화와 다르다). 대신 모양은
 * 엄격히 본다 — 모르는 키도 거부한다(api/jobs/resume 규약).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { bumpPaperTabVisit, bumpVisit } from "@/spotlight/store";
import { SUBJECT_KINDS, type SubjectKind } from "@/spotlight/kinds";
import { isUuid } from "@/lib/uuid";
import { isPaperTab, PAPER_TABS, type PaperTab } from "@/papers/tabs";
import { readBody } from "@/app/api/spotlight/shared";

export const dynamic = "force-dynamic";

/** 방문할 수 있는 종류 — 상세 페이지가 있는 것만. */
const VISIT_KINDS: readonly SubjectKind[] = SUBJECT_KINDS.filter((k) => k !== "external");

/** 본문 검증 — 라우트 파일은 Next 허용 export만 가지므로 지역 함수로 둔다. */
function parseVisit(body: unknown): { ok: true; kind: SubjectKind; id: string; tab: PaperTab | null } | { ok: false; error: string } {
  if (body == null || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "본문은 JSON 객체여야 합니다" };
  // 조용히 버리면 { kind, id, at } 같은 본문이 "시각도 남겼다"로 오해된다.
  const extra = Object.keys(body).filter((k) => k !== "kind" && k !== "id" && k !== "tab");
  if (extra.length > 0) return { ok: false, error: `알 수 없는 필드: ${extra.join(", ")}` };
  const { kind, id, tab } = body as { kind?: unknown; id?: unknown; tab?: unknown };
  if (typeof kind !== "string" || !(VISIT_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, error: `kind는 ${VISIT_KINDS.join("|")}만 허용됩니다` };
  }
  if (!isUuid(id)) return { ok: false, error: "id는 uuid여야 합니다" };
  if (!("tab" in body)) return { ok: true, kind: kind as SubjectKind, id, tab: null };
  if (kind !== "paper") return { ok: false, error: "tab은 kind paper(논문 탭)에만 있습니다" };
  if (!isPaperTab(tab)) return { ok: false, error: `tab은 ${PAPER_TABS.join("|")}만 허용됩니다` };
  return { ok: true, kind: "paper", id, tab };
}

export async function POST(req: Request) {
  const p = parseVisit(await readBody(req, { requireJson: true }));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  if (p.tab != null) await bumpPaperTabVisit(db, p.id, p.tab, new Date());
  else await bumpVisit(db, p.kind, p.id, new Date());
  return NextResponse.json({ ok: true });
}
