"use client";

// 여정 카드 한 벌(스펙 §4 공통) — 단계별 알맹이는 2파일, 이 파일은 **단계 라우팅 + variant 껍데기**다.
//   inline    = Home 정리 블록·칩 안에서 펼친 카드
//   collapsed = 논문 페이지 상단의 제목 줄 + 펼치기(+ 인박스 수집 복구 흐름에서 그 논문 카드를 맨 앞에 세우는 링크)
// done은 아무것도 그리지 않는다(큐에서 사라진 논문 — 빈 카드 금지).
// (구 focus variant·primaryActionRef — /inbox 여정 큐 한 편 모드의 큰 카드와 Enter 통로 — 는 2026-10-04 인박스 태스크 4에서
//  지웠다. 인박스는 무대 카드(app/inbox/repair-card.tsx)가 같은 근거 표시부(MetaEvidence·RepairEvidence)로 그린다.)
import { useState } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { Card, STAGE_LABEL } from "./card-style";
import RepairCard from "./repair-card";
import MetaCard from "./meta-card";
import type { JourneyCardData } from "@/journey/card-data";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export default function JourneyCard({
  data, variant, from, onDone,
}: {
  data: JourneyCardData;
  variant: "inline" | "collapsed";
  from: string;
  onDone?: (paperId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (data.stage === "done") return <></>;

  const label = STAGE_LABEL[data.stage];
  const body =
    data.stage === "repair"
      ? <RepairCard data={data} onDone={onDone} />
      : <MetaCard data={data} onDone={onDone} />;

  if (variant === "collapsed" && !open) {
    // 처리 중 논문은 인박스 큐에 서지 않는다(src/journey/queue.ts) — 인박스 링크는 그 논문이 없는 덱에 떨어지므로 내지 않는다.
    const inInbox = !(data.stage === "repair" && data.paper.status === "processing");
    return (
      <Card>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: FS[0], color: "var(--accent-gold)", fontWeight: 600 }}>{label}</span>
          <span style={{ fontSize: FS[0], color: "var(--text)", flex: "1 1 160px", minWidth: 0 }}>
            {data.paper.title ?? "(제목 없음)"}
          </span>
          <button type="button" onClick={() => setOpen(true)} style={{ fontSize: FS_BADGE, color: "var(--link)", background: "none", border: "none", cursor: "pointer" }}>
            펼치기
          </button>
          {inInbox && (
            <Link href={withFrom(`/inbox?paper=${encodeURIComponent(data.paper.id)}`, from)} style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>
              인박스에서 →
            </Link>
          )}
        </div>
      </Card>
    );
  }

  return (
    <Card>
      {/* 펼친 카드도 어느 논문인지 머리에 밝힌다 — Home 정리 블록은 카드 한 장만 서므로
          목록 행의 제목 줄이 없다(사용자 지적 09-20: "무슨 논문인지가 안 보인다"). 제목은 논문 페이지 링크. */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
        <span style={{ fontSize: FS[0], color: "var(--accent-gold)", fontWeight: 600 }}>{label}</span>
        <Link
          href={withFrom(`/papers/${encodeURIComponent(data.paper.id)}`, from)}
          style={{ fontSize: FS[0], color: "var(--text)", textDecoration: "none", flex: "1 1 160px", minWidth: 0 }}
        >
          {data.paper.title ?? "(제목 없음)"}
        </Link>
      </div>
      {body}
    </Card>
  );
}
