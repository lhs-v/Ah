// 주석 Markdown 내보내기 순수 로직 — 하이라이트·메모·AI Q&A를 Obsidian 호환 md로.
// 참조 구현 C:\Claude\Pdfreader\js\features\annotate.js exportMarkdown의 포맷(제목 헤딩·페이지
// 그룹·인용 블록·색 라벨·메모 블록)을 TS로 포팅하고, 신 요소로 하이라이트별 AI 질문·답변 섹션을
// 인용 아래에 붙인다(하이라이트 2.0의 AI 스레드 — highlightId로 연결). 외부 의존 0(순수 TS)이라
// Blob/다운로드는 소비자(reader-shell)가 이 문자열로 수행한다.
//
// 참조 구현과 의도적으로 다른 지점:
//  1) 신 모델 입력: 참조는 store의 annots(rects·note)를 썼다. 여기선 서버 신 모델(color·comment·
//     selectedText)을 받고, AI 답변(answers)을 highlightId로 하이라이트에 붙인다.
//  2) AI Q&A 섹션: 참조엔 없던 부분(annotate.js는 md 내보내기에 AI 융합이 없음 — 하이라이트 2.0
//     신설). 각 인용 아래 "질문/답변"을 인용 블록·일반 문단으로. Obsidian 호환 헤딩(##/###) 유지.
//  3) 책갈피 섹션 생략: 리더 2.0엔 책갈피 기능이 없다(참조 nav.js 미이식) — 해당 블록 제외.

export type ExportHighlight = {
  id: string;
  page: number;
  color: string;
  selectedText: string;
  comment: string | null;
};

export type ExportAnswer = {
  id: string;
  highlightId: string;
  question: string;
  answer: string;
  provider: string;
  model: string;
};

const COLOR_LABEL: Record<string, string> = {
  yellow: "노랑",
  green: "초록",
  pink: "분홍",
  blue: "파랑",
};

/** 하이라이트+메모+AI 답변을 Markdown 문자열로. 페이지 오름차순 그룹, 각 인용 아래 메모·Q/A. */
export function exportMarkdown(input: {
  title: string;
  highlights: ExportHighlight[];
  answers: ExportAnswer[];
}): string {
  const { title, highlights, answers } = input;
  const lines: string[] = [];
  lines.push(`# ${title} — 읽기 노트`);
  lines.push("");
  lines.push(`> 하이라이트 ${highlights.length}개`);
  lines.push("");

  // 답변을 highlightId로 묶어 인용 아래에 붙인다.
  const answersByHl = new Map<string, ExportAnswer[]>();
  for (const a of answers) {
    const arr = answersByHl.get(a.highlightId) ?? [];
    arr.push(a);
    answersByHl.set(a.highlightId, arr);
  }

  // 페이지 오름차순 정렬(참조 sort: page → y. y가 없으니 페이지만, 안정정렬로 원순서 보존).
  const sorted = [...highlights].sort((a, b) => a.page - b.page);
  let curPage: number | null = null;
  for (const h of sorted) {
    if (h.page !== curPage) {
      curPage = h.page;
      lines.push(`## p.${h.page}`);
      lines.push("");
    }
    lines.push(`> ${h.selectedText}`);
    lines.push(`> — *${COLOR_LABEL[h.color] ?? h.color}*`);
    if (h.comment) {
      lines.push(">");
      lines.push(`> 📝 ${h.comment.replace(/\n/g, "\n> ")}`);
    }
    const hlAnswers = answersByHl.get(h.id);
    if (hlAnswers && hlAnswers.length > 0) {
      lines.push("");
      for (const a of hlAnswers) {
        lines.push(`### Q. ${a.question}`);
        lines.push("");
        lines.push(a.answer);
        lines.push("");
        lines.push(`*— ${a.provider}/${a.model}*`);
        lines.push("");
      }
    } else {
      lines.push("");
    }
  }
  return lines.join("\n");
}
