// 노트 → 복사용 markdown(H-1b 사용자: "개요를 복사해 다른 곳에 붙여넣기"). 순수 함수.
// mermaid/표/수식은 코드 원문 그대로 유지 — Notion·Obsidian·GitHub이 붙여넣기 시 렌더한다
// (앱에서 SVG로 렌더하면 복사가 깨지므로 원문 보존이 정답). na 섹션 제외, insufficient는 표기.
import { NOTE_SECTIONS, getNoteSummary, type NoteSections } from "./types";

export function noteToMarkdown(title: string, sections: NoteSections): string {
  const parts: string[] = [`# ${title}`];
  // h1-4 A: 리드 요약을 제목 바로 아래에(붙여넣는 곳에서도 "무슨 논문인가"를 먼저). 구 노트는 null → 생략.
  // D-1 Task 3: summary도 status를 가지므로(스키마 대칭) insufficient면 섹션과 동일한 정직 표기를
  // 붙인다 — 요약엔 헤딩이 없어(제목 바로 아래 본문) 섹션처럼 헤딩 뒤가 아니라 md 뒤에 덧붙인다.
  const summary = getNoteSummary(sections);
  if (summary) {
    const suffix = summary.status === "insufficient" ? " _(본문 근거 부족)_" : "";
    parts.push(`${summary.md.trim()}${suffix}`);
  }
  for (const { key, label } of NOTE_SECTIONS) {
    const sec = sections[key];
    if (!sec || sec.status === "na") continue;
    const suffix = sec.status === "insufficient" ? " _(본문 근거 부족)_" : "";
    parts.push(`## ${label}${suffix}\n\n${sec.md.trim()}`);
  }
  return parts.join("\n\n");
}
