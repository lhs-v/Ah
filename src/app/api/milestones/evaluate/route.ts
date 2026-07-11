import { NextResponse } from "next/server";
import { or, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { evaluationRuns } from "@/db/schema";

/** 수동 재평가 요청 — 런만 큐잉하고 워커가 소화한다 (LLM 배치를 요청 안에서 돌리지 않음, 스펙 §4.3). */
export async function POST() {
  const active = await db
    .select()
    .from(evaluationRuns)
    .where(or(eq(evaluationRuns.status, "pending"), eq(evaluationRuns.status, "running")));
  if (active.length > 0) {
    return NextResponse.json({ error: "이미 평가가 진행/대기 중" }, { status: 409 });
  }
  await db.insert(evaluationRuns).values({ trigger: "manual" });
  return NextResponse.json({ ok: true }, { status: 202 });
}
