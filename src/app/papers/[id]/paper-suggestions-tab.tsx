"use client";

// 허브 "제안" 탭(A-1b) — 논문별 note_task_link·note_concept_link·note_benchmark_link를
// TASK/CONCEPT/BENCHMARK 섹션으로 분리 표시(벤치마크 편입은 벤치마크 플랜 Task 6 Step 1c).
// 전역 /inbox와 **동일** NoteSuggestionCard·동일 /api/classify를 재사용해
// 파편화 0(한 곳 승인이 양쪽에서 즉시 소멸). 데이터는 paper-suggestions-data.loadPaperSuggestions.
import { useState } from "react";
import { NoteSuggestionCard } from "@/app/inbox/inbox-client";
import type { NoteSuggestionRow } from "@/app/inbox/inbox-data";

function SectionHeader({ title, count }: { title: string; count: number }) {
  return (
    <h2 style={{ fontSize: 15, margin: "18px 0 8px", display: "flex", alignItems: "baseline", gap: 8 }}>
      {title}
      <span style={{ fontSize: 13, color: "var(--accent-gold)", fontWeight: 600 }}>{count}</span>
    </h2>
  );
}

export default function PaperSuggestionsTab({
  taskLinks: initialTaskLinks,
  conceptLinks: initialConceptLinks,
  benchmarkLinks: initialBenchmarkLinks,
}: {
  taskLinks: NoteSuggestionRow[];
  conceptLinks: NoteSuggestionRow[];
  benchmarkLinks: NoteSuggestionRow[];
}) {
  const [taskLinks, setTaskLinks] = useState(initialTaskLinks);
  const [conceptLinks, setConceptLinks] = useState(initialConceptLinks);
  const [benchmarkLinks, setBenchmarkLinks] = useState(initialBenchmarkLinks);

  if (taskLinks.length === 0 && conceptLinks.length === 0 && benchmarkLinks.length === 0) {
    return (
      <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>
        제안 없음 — npm run notes:run으로 생성(H-1).
      </p>
    );
  }

  return (
    <div>
      {taskLinks.length > 0 && (
        <>
          <SectionHeader title="TASK" count={taskLinks.length} />
          {taskLinks.map((r) => (
            <NoteSuggestionCard
              key={r.id}
              row={r}
              kind="task"
              onDone={() => setTaskLinks((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
        </>
      )}
      {conceptLinks.length > 0 && (
        <>
          <SectionHeader title="CONCEPT" count={conceptLinks.length} />
          {conceptLinks.map((r) => (
            <NoteSuggestionCard
              key={r.id}
              row={r}
              kind="concept"
              onDone={() => setConceptLinks((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
        </>
      )}
      {/* 벤치마크 섹션 — 개념 섹션 문법 그대로(카드·승인 API 공용, kind만 다름 — Task 6 Step 1c). */}
      {benchmarkLinks.length > 0 && (
        <>
          <SectionHeader title="BENCHMARK" count={benchmarkLinks.length} />
          {benchmarkLinks.map((r) => (
            <NoteSuggestionCard
              key={r.id}
              row={r}
              kind="benchmark"
              onDone={() => setBenchmarkLinks((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
        </>
      )}
    </div>
  );
}
