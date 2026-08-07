/**
 * Pass D 프런트 Task 3 — 절 편집·잠금 해제의 HTTP 어댑터(notes/policy route와 같은 얇기).
 * 검증은 ./logic.ts 순수 함수, 저장은 @/classify/section-edit — 여기는 배선만.
 *
 * POST { action: "save", kind, id, sectionKey, text } → 절 upsert(=잠금) + user_edit 이력
 * POST { action: "unlock", kind, id, sectionKey } → lockedAt만 해제
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { saveUserSection, unlockSection } from "@/classify/section-edit";
import { validateSectionPost } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const v = validateSectionPost(body);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });

  const result = v.cmd.action === "save"
    ? await saveUserSection(db, v.cmd.kind, v.cmd.id, v.cmd.sectionKey, v.cmd.text)
    : await unlockSection(db, v.cmd.kind, v.cmd.id, v.cmd.sectionKey);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}
