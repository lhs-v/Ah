import type { Lane } from "@/graph/lanes";

/** 이정표 평가의 논문별 입력 신호 (스펙 §4.3 2단계 입력). */
export type PaperSignal = {
  id: string;
  title: string;
  year: string | null;
  venue: string | null;
  org: string | null;
  corpusAxis: string | null;
  corpusReason: string | null;
  isMilestone: boolean;
  degree: number; // 엣지 수 (DB 내 위상)
  reception: number; // 인용 컨텍스트 수 (학문적 반향)
  lane: Lane; // 전문가 레인 (prefilter 레인 쿼터용 — 스펙 §6.5)
};

/** milestone_proposals.evidence의 두 형태 (스펙 §4.1). */
export type SignalEvidence = { degree: number; reception: number; nodeCount: number; corpusAxis?: string | null };
export type AddEvidence = { arxivId: string; title: string; year: number };
