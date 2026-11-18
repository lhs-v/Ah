/**
 * 사람 미리보기(출처 보이기 B) 무대(PGlite) — 재료 테스트(tests/institutions/paper-author-block.test.ts)와 렌더 테스트(tests/home/person-card-render.test.tsx)가
 * 같은 무대를 쓴다. Adam(Kingma — v9 개정판에 OpenAI가 함께 적힘 · 2020 Google Brain 논문) / Attention 꼴(Kaiser — 2021 OpenAI 논문 + 출처 있는
 * 확인 OpenAI · Shazeer — 출처 있는 저자 검증 OpenAI뿐 · Vaswani — 출처 없는 저자 검증 · Jones — 판정 모호 + 출처 있는 확인) / GPT-3 꼴 7명(Brown —
 * 2021 Anthropic 논문 + 출처 있는 확인 · Chen — 출처 있는 확인 OpenAI(논문과 같은 계열) · Sutskever — 출처 없는 확인).
 */
import { eq } from "drizzle-orm";
import { authors, papers, type PrintedAffiliations, type PrintedInstitution } from "@/db/schema";
import type { TestDb } from "../helpers/db";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";
import { addAuthorObservations, recordInstitutionRelation, replacePaperObservations } from "@/institutions/relations";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import type { PaperReadingFacts, Seg } from "@/institutions/position-view";

type Read = Extract<PrintedAffiliations, { status: "read" }>;
const v1 = (institutions: PrintedInstitution[], versionDate: string): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-16T00:00:00.000Z", model: null, hasInfo: true, authorListMatches: true,
  unassigned: [], institutions, version: "v1", versionDate,
});
const aff = (name: string, positions: number[]): PrintedInstitution => ({ name, unit: null, printed: name, kind: "affiliation", authorPositions: positions });
export const READ: PaperReadingFacts = { state: "read", mismatch: false, refetching: false };
export const segText = (segs: readonly Seg[] | null | undefined): string => (segs ?? []).map((s) => s.text).join("");
/** 확인 근거 — 출처 있는 것(주소 · 문장 · 페이지가 밝힌 날 · 우리가 받은 날) */
const sourced = (host: string, quote: string, asOf: string | null = null) =>
  ({ reason: "동일 인물", url: `https://${host}/about`, quote, asOf, fetchedAt: "2026-11-16T10:00:00.000Z" });

export async function stage(db: TestDb) {
  const google = await seedInstitution(db, "google", { name: "Google" });
  const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
  const brain = await seedInstitution(db, "google-brain", { name: "Google Brain" });
  await recordInstitutionRelation(db, { subjectId: brain, kind: "merged_into", objectId: gdm, validFrom: "2023-04-20", source: "seed" });
  const uva = await seedInstitution(db, "university-of-amsterdam", { name: "University of Amsterdam" });
  const uoft = await seedInstitution(db, "university-of-toronto", { name: "University of Toronto" });
  const openai = await seedInstitution(db, "openai", { name: "OpenAI" });
  const anthropic = await seedInstitution(db, "anthropic", { name: "Anthropic" });
  const ssi = await seedInstitution(db, "safe-superintelligence-inc", { name: "Safe Superintelligence Inc." });
  const essential = await seedInstitution(db, "essential-ai", { name: "Essential AI" });
  const sakana = await seedInstitution(db, "sakana-ai", { name: "Sakana AI" });
  for (const [raw, id] of [
    ["University of Amsterdam", uva], ["University of Toronto", uoft], ["OpenAI", openai], ["Google Brain", brain], ["Anthropic", anthropic],
    ["Safe Superintelligence Inc.", ssi], ["Essential AI", essential], ["Sakana AI", sakana],
  ] as const) await seedAlias(db, raw, id);
  const person = async (slug: string, name: string) => {
    const id = await seedAuthorRow(db, slug, { name });
    await db.update(authors).set({ s2AuthorId: `s2-${slug}` }).where(eq(authors.id, id));
    return id;
  };
  // Adam — Kingma(v9 개정판에 OpenAI가 함께 적힘 · 2020 Google Brain 논문) · Ba
  const kingma = await person("diederik-p-kingma", "Diederik P. Kingma");
  const ba = await person("jimmy-ba", "Jimmy Ba");
  const adam = await seedPaper(db, { title: "Adam: A Method for Stochastic Optimization", date: "2014-12-22" });
  const sde = await seedPaper(db, { title: "Score-Based Generative Modeling through Stochastic Differential Equations", date: "2020-11-26" });
  await db.update(papers).set({ arxivId: "1412.6980", printedAffiliations: v1([aff("University of Amsterdam", [0]), aff("University of Toronto", [1])], "2014-12-22") }).where(eq(papers.id, adam));
  await db.update(papers).set({ printedAffiliations: v1([aff("Google Brain", [2])], "2020-11-26") }).where(eq(papers.id, sde));
  await linkAuthor(db, adam, kingma, 0, "University of Amsterdam");
  await linkAuthor(db, adam, ba, 1, "University of Toronto");
  await linkAuthor(db, sde, kingma, 2, "Google Brain");

  // Attention 꼴 — 넷 모두 Google Brain
  const [vaswani, shazeer, jones, kaiser] = [
    await person("ashish-vaswani", "Ashish Vaswani"), await person("noam-shazeer", "Noam Shazeer"),
    await person("llion-jones", "Llion Jones"), await person("lukasz-kaiser", "Łukasz Kaiser"),
  ];
  await db.update(authors).set({ identityVerdict: "ambiguous" }).where(eq(authors.id, jones));
  const attention = await seedPaper(db, { title: "Attention Is All You Need", date: "2017-06-12" });
  const codex = await seedPaper(db, { title: "Evaluating Large Language Models Trained on Code", date: "2021-07-07" });
  await db.update(papers).set({ printedAffiliations: v1([aff("Google Brain", [0, 1, 2, 3])], "2017-06-12") }).where(eq(papers.id, attention));
  await db.update(papers).set({ printedAffiliations: v1([aff("OpenAI", [0])], "2021-07-07") }).where(eq(papers.id, codex));
  for (const [i, id] of [vaswani, shazeer, jones, kaiser].entries()) await linkAuthor(db, attention, id, i, "Google Brain");
  await linkAuthor(db, codex, kaiser, 0, "OpenAI");

  // GPT-3 꼴 — 7명 OpenAI · Brown은 2021 Anthropic 논문
  const gptNames = ["Tom B. Brown", "Benjamin Mann", "Nick Ryder", "Melanie Subbiah", "Mark Chen", "Alec Radford", "Ilya Sutskever"];
  const gpt = await seedPaper(db, { title: "Language Models are Few-Shot Learners", date: "2020-05-28" });
  const ids: string[] = [];
  for (const n of gptNames) ids.push(await person(n.toLowerCase().replace(/[^a-z]+/g, "-"), n));
  await db.update(papers).set({ printedAffiliations: v1([aff("OpenAI", ids.map((_, i) => i))], "2020-05-28") }).where(eq(papers.id, gpt));
  for (const [i, id] of ids.entries()) await linkAuthor(db, gpt, id, i, "OpenAI");
  const [brown, , , , chen, , sutskever] = ids;
  const ant = await seedPaper(db, { title: "A General Language Assistant as a Laboratory for Alignment", date: "2021-12-01" });
  await db.update(papers).set({ printedAffiliations: v1([aff("Anthropic", [0])], "2021-12-01") }).where(eq(papers.id, ant));
  await linkAuthor(db, ant, brown, 0, "Anthropic");

  await rebuildPaperInstitutions(db);
  await replacePaperObservations(db, adam, [{
    authorId: kingma, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: adam, paperVersion: "v9",
    evidence: { kind: "affiliation", unit: null, printed: "University of Amsterdam, OpenAI", samePage: ["University of Amsterdam", "OpenAI"] },
  }]);
  await addAuthorObservations(db, [
    { authorId: kaiser, raw: "OpenAI", validFrom: "2025-10-08", source: "author_verify", evidence: sourced("forum.example.org", "Lukasz is a deep learning researcher at OpenAI.", "2025-10-08") },
    { authorId: shazeer, raw: "OpenAI", validFrom: "2026-11-16", source: "author_verify", evidence: sourced("noamshazeer.example", "Noam Shazeer is a computer scientist at OpenAI.") },
    // 출처 없는 저자 검증 — 어디에도 서지 않는다
    { authorId: vaswani, raw: "Essential AI", validFrom: "2026-09-20", source: "author_verify", evidence: { reason: "동일 인물", fetchedAt: "2026-09-21T03:00:00.000Z" } },
    // 판정 모호 — 출처가 있어도 서지 않는다
    { authorId: jones, raw: "Sakana AI", validFrom: "2026-11-16", source: "author_verify", evidence: sourced("sakana.example", "Llion Jones co-founded Sakana AI.") },
    { authorId: brown, raw: "Anthropic", validFrom: "2026-11-17", source: "author_verify", evidence: sourced("anthropic.example", "Tom Brown co-founded Anthropic.") },
    { authorId: chen, raw: "OpenAI", validFrom: "2026-03-04", source: "author_verify", evidence: sourced("forum.example.org", "Mark Chen is the Chief Research Officer at OpenAI.", "2026-03-04") },
    { authorId: sutskever, raw: "Safe Superintelligence Inc.", validFrom: "2026-09-20", source: "author_verify", evidence: { reason: "동일 인물" } },
  ]);
  return { adam, attention, gpt, kingma, kaiser, shazeer, vaswani, jones, brown, chen, sutskever };
}
