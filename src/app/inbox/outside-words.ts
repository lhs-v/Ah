/**
 * 서재 밖 논문 — 화면 말 한 벌(2026-11-24 · 정본은 기관 스펙 §17.1 용어집 · 포착 스펙 §9 "서재 밖 논문"). 대화에서 다룬 논문인데 Semantic Scholar가
 * 그 논문을 알아봤고 arXiv 판이 없다 — 서재는 arXiv 논문만 들이므로(포착 스펙 §8 비arXiv 인입 이월) 할 일이 아니라 기록이다.
 * 순수(import 0) — 인박스 수집 복구의 회색 목록(outside-library.tsx)과 관측 일지(자리 id로 잇는다)가 읽는다.
 */

/** 회색 목록의 자리 id — 관측 일지의 "서재 밖 논문 N" 링크가 `/inbox?stream=repair#…`로 데려온다. */
export const OUTSIDE_LIBRARY_ANCHOR = "capture-outside";

/** 목록 머리(접힌 줄) — 라벨만 떼어 읽어도 무엇이 몇 편인지 선다(용어집 규칙 1). */
export const outsideLibraryHeading = (n: number): string => `서재 밖 논문 — arXiv에 없는 논문(Semantic Scholar 확인) ${n}편 · 판단할 것 없음`;

/** 펼친 첫 줄(한 번) — 왜 카드가 아닌가. */
export const OUTSIDE_LIBRARY_NOTE = "서재는 arXiv 논문만 들인다. 대화에서 다룬 기록과 이유는 여기 남는다.";

/** 한 줄의 포착 횟수 — 같은 논문을 다른 대화에서 다시 다루면 는다. */
export const outsideCaptureCount = (n: number): string => `${n}번 포착`;
