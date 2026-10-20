import { extractText, getDocumentProxy } from "unpdf";

// 일부 PDF(NeurIPS 2018 Neural ODE, ECCV 2020 NeRF 등 실측)의 추출 텍스트에 NUL(U+0000)이 섞여 나온다.
// Postgres text 타입은 NUL을 거부(22021)하므로 원천에서 정화한다.
export const stripNul = (s: string) => s.replace(/\u0000/g, "");

export async function extractPdfText(
  data: Uint8Array,
): Promise<{ firstPage: string; fullText: string; pages: string[] }> {
  // verbosity 0 = pdfjs VerbosityLevel.ERRORS — 글꼴 파싱 경고("TT: undefined function"·"Not enough parameters for hstem")가 논문 한 편에
  // 수천 줄씩 stderr로 쏟아져 운영 로그(ProjectHub ah.log 10MB 회전)를 하루에 몇 번씩 돌렸다(2026-10-20 실측 49,000줄). 추출 결과와는 무관하다.
  const pdf = await getDocumentProxy(data, { verbosity: 0 });
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = (text as string[]).map(stripNul);
  return { firstPage: pages[0] ?? "", fullText: pages.join("\n\n"), pages };
}
