import { extractText, getDocumentProxy } from "unpdf";

export async function extractPdfText(
  data: Uint8Array,
): Promise<{ firstPage: string; fullText: string; pages: string[] }> {
  const pdf = await getDocumentProxy(data);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text as string[];
  return { firstPage: pages[0] ?? "", fullText: pages.join("\n\n"), pages };
}
