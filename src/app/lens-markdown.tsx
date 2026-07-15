// 렌즈 설명 마크다운 렌더 (E-3 §4) — /tasks/[slug]·/concepts/[slug] 공용.
// wiki [slug] 페이지와 동일하게 react-markdown을 쓰되:
//   - 태스크 설명의 CWC 내부 링크(/task/<slug>, .../sota/<slug>, 절대 paperswithcode.co/task/…)를
//     사이트 내부 /tasks/<slug> 로 재작성(rewriteTaskLinks).
//   - 개념 정의는 KaTeX($…$·$$…$$) 지원(remark-math + rehype-katex, CSS는 layout에서 전역 로드).
// 서버 컴포넌트 호환(클라 훅 없음) — react-markdown은 RSC에서 그대로 렌더된다.

import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

/**
 * CWC 태스크 내부 링크를 사이트 내부 경로로 재작성.
 * 매칭: `](/task/<slug>)`·`](/sota/<slug>)`·`](https://…/task/<slug>)` → `](/tasks/<slug>)`.
 * 그 외 링크(외부 https, 앵커)는 불변.
 */
export function rewriteTaskLinks(md: string): string {
  return md.replace(
    /\]\(\s*(?:https?:\/\/[^)]*?)?\/(?:task|sota)\/([a-z0-9-]+)\/?\s*\)/gi,
    (_m, slug: string) => `](/tasks/${slug})`,
  );
}

/** 태스크 설명(마크다운 + 태스크 링크 재작성). 수식 미포함(태스크 설명엔 KaTeX 불요). */
export function TaskMarkdown({ content }: { content: string }) {
  return (
    <div style={{ fontSize: 14, lineHeight: 1.6, color: "var(--text)" }} className="lens-md">
      <ReactMarkdown>{rewriteTaskLinks(content)}</ReactMarkdown>
    </div>
  );
}

/** 개념 정의(마크다운 + KaTeX 수식). */
export function ConceptMarkdown({ content }: { content: string }) {
  return (
    <div style={{ fontSize: 14, lineHeight: 1.6, color: "var(--text)" }} className="lens-md">
      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
