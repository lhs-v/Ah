"use client";

// 여정 카드 한 벌(스펙 §4 공통) — 단계별 알맹이는 4파일, 이 파일은 **단계 라우팅 + variant 껍데기**다.
//   inline    = 목록·Home 안에서 펼친 카드
//   focus     = 한 편 모드의 큰 카드
//   collapsed = 논문 페이지 상단의 제목 줄 + 펼치기(누르면 그 논문의 한 편 모드로 간다)
// done은 아무것도 그리지 않는다(큐에서 사라진 논문 — 빈 카드 금지).
//
// primaryActionRef: 한 편 모드의 Enter가 "지금 카드의 기본 버튼"을 누르기 위한 통로다. 기본 행동은
// 단계마다 다르므로(재해소·맞음·확인·정리 완료) 키 훅이 그것을 알 수 없다 — 각 카드가 자기 첫 버튼에
// 이 ref를 붙이고, 화면은 ref.current?.click()만 한다. 넘기지 않으면 카드는 완전히 같게 동작한다.
import { useState } from "react";
import type { RefObject } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { Card, STAGE_LABEL } from "./card-style";
import RepairCard from "./repair-card";
import MetaCard from "./meta-card";
import ClassifyCard from "./classify-card";
import SuggestCard from "./suggest-card";
import type { JourneyCardData } from "@/journey/card-data";

export default function JourneyCard({
  data, variant, from, onDone, primaryActionRef,
}: {
  data: JourneyCardData;
  variant: "inline" | "focus" | "collapsed";
  from: string;
  onDone?: (paperId: string) => void;
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);
  if (data.stage === "done") return <></>;

  const label = STAGE_LABEL[data.stage];
  const body =
    data.stage === "repair" ? <RepairCard data={data} onDone={onDone} primaryActionRef={primaryActionRef} />
    : data.stage === "confirm_meta" ? <MetaCard data={data} onDone={onDone} primaryActionRef={primaryActionRef} />
    : data.stage === "classify" ? <ClassifyCard data={data} from={from} onDone={onDone} primaryActionRef={primaryActionRef} />
    : <SuggestCard data={data} onDone={onDone} primaryActionRef={primaryActionRef} />;

  if (variant === "collapsed" && !open) {
    return (
      <Card>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: "var(--accent-gold)", fontWeight: 600 }}>{label}</span>
          <span style={{ fontSize: 13, color: "var(--text)", flex: "1 1 160px", minWidth: 0 }}>
            {data.paper.title ?? "(제목 없음)"}
          </span>
          <button type="button" onClick={() => setOpen(true)} style={{ fontSize: 11, color: "var(--link)", background: "none", border: "none", cursor: "pointer" }}>
            펼치기
          </button>
          <Link href={withFrom(`/inbox?paper=${encodeURIComponent(data.paper.id)}`, from)} style={{ fontSize: 11, color: "var(--muted)" }}>
            인박스에서 →
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Card emphasis={variant === "focus"}>
      {/* 펼친 카드도 어느 논문인지 머리에 밝힌다 — Home 정리 블록·한 편 모드는 카드 한 장만 서므로
          목록 행의 제목 줄이 없다(사용자 지적 09-20: "무슨 논문인지가 안 보인다"). 제목은 논문 페이지 링크. */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
        <span style={{ fontSize: 12, color: "var(--accent-gold)", fontWeight: 600 }}>{label}</span>
        <Link
          href={withFrom(`/papers/${encodeURIComponent(data.paper.id)}`, from)}
          style={{ fontSize: 13, color: "var(--text)", textDecoration: "none", flex: "1 1 160px", minWidth: 0 }}
        >
          {data.paper.title ?? "(제목 없음)"}
        </Link>
      </div>
      {body}
    </Card>
  );
}
