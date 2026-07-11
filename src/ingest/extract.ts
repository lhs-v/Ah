import { extractText, getDocumentProxy } from "unpdf";

// 일부 PDF(NeurIPS 2018 Neural ODE, ECCV 2020 NeRF 등 실측)의 추출 텍스트에 NUL(U+0000)이 섞여 나온다.
// Postgres text 타입은 NUL을 거부(22021)하므로 원천에서 정화한다.
export const stripNul = (s: string) => s.replace(/\u0000/g, "");

export async function extractPdfText(
  data: Uint8Array,
): Promise<{ firstPage: string; fullText: string; pages: string[] }> {
  const pdf = await getDocumentProxy(data);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = (text as string[]).map(stripNul);
  return { firstPage: pages[0] ?? "", fullText: pages.join("\n\n"), pages };
}
