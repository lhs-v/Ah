import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadEntityMap } from "@/entity-map/load";

export const dynamic = "force-dynamic";

/**
 * 엔티티 지도(엔티티 지도 스펙 §5 · 골격 Task 5). 요청은 GET ?lens=institution|author&collapse=0|1&min=N이고 응답은 EntityMap JSON이다.
 * 파라미터:
 * - lens: 필수. 누락·오타면 400 { error: "lens" }.
 * - collapse: 기본 "1"(상위 기관 접힘 — E4). "0"/"1" 외 값이면 400 { error: "collapse" }.
 * - min: 선택. 문턱 덮어쓰기이고 1~9999 정수여야 한다. 아니면 400 { error: "min" }. 없으면 렌즈 기본 문턱이다.
 * 계산은 전부 서버 순수 모듈(build.ts)이 한다. 클라는 보간·그리기·범위 재계산만 한다.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const lens = q.get("lens");
  if (lens !== "institution" && lens !== "author") return NextResponse.json({ error: "lens" }, { status: 400 });
  const collapse = q.get("collapse") ?? "1";
  if (collapse !== "0" && collapse !== "1") return NextResponse.json({ error: "collapse" }, { status: 400 });
  const minRaw = q.get("min");
  if (minRaw != null && !/^[1-9]\d{0,3}$/.test(minRaw)) return NextResponse.json({ error: "min" }, { status: 400 });
  const map = await loadEntityMap(db, lens, {
    collapseParents: collapse === "1",
    minPapers: minRaw == null ? undefined : Number(minRaw),
  });
  return NextResponse.json(map);
}
