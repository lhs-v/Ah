/**
 * POST /api/spotlight/reset — 기록 초기화(스펙 §7 /spotlight "기록 초기화(노출·방문·조절)", 판정 R16).
 *   {}        — 노출 칸 0·null · 조절 비움 · 방문 비움 · 숨긴 카드 되살림(store.resetRecords).
 *   { kind }  — 그 종류의 조절만 되돌린다(/spotlight "종류별 조절 되돌리기" — store.clearPref).
 * 스펙 §7 API 목록이 다섯 개라 "조절 되돌리기"를 새 라우트로 늘리지 않고 초기화의 좁은 형태로 둔다.
 * 본문 없음(null)은 400 — 기록을 지우는 요청이라 모양이 맞을 때만 받는다(화면은 확인 한 번 뒤 {}를 보낸다).
 * content-type이 application/json이 아니어도 400(shared.ts requireJson — 다른 사이트의 no-cors 요청이 기록을 지우지 않게).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { clearPref, resetRecords } from "@/spotlight/store";
import { parseReset, readBody } from "../shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = parseReset(await readBody(req, { requireJson: true }));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  if (p.value.kind != null) await clearPref(db, p.value.kind);
  else await resetRecords(db);
  return NextResponse.json({ ok: true });
}
