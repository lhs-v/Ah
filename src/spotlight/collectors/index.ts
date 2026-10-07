/**
 * 수집기 목록 한 벌(홈 스포트라이트 스펙 §2) — 잡 회차(run.ts)가 이 순서대로 돈다: 서재가 바뀜 → 바깥 변화 → 서재 안 발견 → 내 기록 → 읽을 거리.
 * 종류를 더하는 일 = kinds.ts 한 줄 + collectors/의 수집기 하나 + 여기 펼치기. 다른 층은 종류를 모른다.
 * 수집기 하나 = 실패 격리의 단위다(run.ts — 던지면 그 수집기의 kinds만 이번 회차에서 빠지고 만료도 건너뛴다).
 */
import type { Collector } from "./ctx";
import { LIBRARY_COLLECTORS } from "./library";
import { WORLD_COLLECTORS } from "./world";
import { DISCOVERY_COLLECTORS } from "./discovery";
import { MINE_COLLECTORS } from "./mine";
import { READING_COLLECTORS } from "./reading";

export const COLLECTORS: Collector[] = [
  ...LIBRARY_COLLECTORS, ...WORLD_COLLECTORS, ...DISCOVERY_COLLECTORS, ...MINE_COLLECTORS, ...READING_COLLECTORS,
];
