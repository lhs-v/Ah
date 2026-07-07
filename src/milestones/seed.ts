import { eq, and, inArray } from "drizzle-orm";
import { papers, wikiPages, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { slugify } from "@/wiki/slug";

export type Milestone = {
  title: string;
  publicationDate: string; // YYYY 또는 YYYY-MM-DD
  authors: string;
  venue: string;
  arxivId: string | null;
  summary: string; // 한 줄 요약 (위키 페이지 TL;DR 시드)
};

/** AI 연구 계보의 이정표. 시작점은 코드가 아닌 데이터 — 이후 전사(前史) 추가 가능. */
export const MILESTONES: Milestone[] = [
  {
    title: "Computing Machinery and Intelligence",
    publicationDate: "1950",
    authors: "Alan M. Turing",
    venue: "Mind",
    arxivId: null,
    summary: "'기계는 생각할 수 있는가'를 묻고 튜링 테스트(모방 게임)를 제안한 AI의 출발점.",
  },
  {
    title: "The Perceptron: A Probabilistic Model for Information Storage",
    publicationDate: "1958",
    authors: "Frank Rosenblatt",
    venue: "Psychological Review",
    arxivId: null,
    summary: "가중치를 학습해 패턴을 분류하는 최초의 신경망 퍼셉트론.",
  },
  {
    title: "Learning Representations by Back-Propagating Errors",
    publicationDate: "1986",
    authors: "David E. Rumelhart, Geoffrey E. Hinton, Ronald J. Williams",
    venue: "Nature",
    arxivId: null,
    summary: "다층 신경망 학습을 실용화한 역전파(backpropagation) 알고리즘.",
  },
  {
    title: "Long Short-Term Memory",
    publicationDate: "1997",
    authors: "Sepp Hochreiter, Jürgen Schmidhuber",
    venue: "Neural Computation",
    arxivId: null,
    summary: "장기 의존성을 다루는 순환 신경망 LSTM. 음성·번역의 기반.",
  },
  {
    title: "ImageNet Classification with Deep Convolutional Neural Networks",
    publicationDate: "2012",
    authors: "Alex Krizhevsky, Ilya Sutskever, Geoffrey E. Hinton",
    venue: "NeurIPS",
    arxivId: null,
    summary: "AlexNet. ImageNet에서 압도적 성능으로 딥러닝 붐을 촉발.",
  },
  {
    title: "Efficient Estimation of Word Representations in Vector Space",
    publicationDate: "2013-01",
    authors: "Tomas Mikolov, Kai Chen, Greg Corrado, Jeffrey Dean",
    venue: "ICLR Workshop",
    arxivId: "1301.3781",
    summary: "Word2Vec. 단어를 의미 공간의 벡터로 학습하는 임베딩의 대중화.",
  },
  {
    title: "Generative Adversarial Networks",
    publicationDate: "2014-06",
    authors: "Ian J. Goodfellow, et al.",
    venue: "NeurIPS",
    arxivId: "1406.2661",
    summary: "생성자와 판별자를 경쟁시키는 GAN. 생성 모델의 새 패러다임.",
  },
  {
    title: "Adam: A Method for Stochastic Optimization",
    publicationDate: "2014-12",
    authors: "Diederik P. Kingma, Jimmy Ba",
    venue: "ICLR",
    arxivId: "1412.6980",
    summary: "적응적 학습률 최적화기 Adam. 딥러닝 표준 옵티마이저.",
  },
  {
    title: "Deep Residual Learning for Image Recognition",
    publicationDate: "2015-12",
    authors: "Kaiming He, Xiangyu Zhang, Shaoqing Ren, Jian Sun",
    venue: "CVPR",
    arxivId: "1512.03385",
    summary: "ResNet. 잔차 연결로 초심층 신경망 학습을 가능케 함.",
  },
  {
    title: "Attention Is All You Need",
    publicationDate: "2017-06",
    authors: "Ashish Vaswani, et al.",
    venue: "NeurIPS",
    arxivId: "1706.03762",
    summary: "Transformer. 어텐션만으로 시퀀스를 처리, 현대 LLM의 토대.",
  },
  {
    title: "Deep Contextualized Word Representations (ELMo)",
    publicationDate: "2018-02",
    authors: "Matthew E. Peters, et al.",
    venue: "NAACL",
    arxivId: "1802.05365",
    summary: "문맥에 따라 달라지는 단어 표현 ELMo. 사전학습 표현의 전환점.",
  },
  {
    title: "BERT: Pre-training of Deep Bidirectional Transformers",
    publicationDate: "2018-10",
    authors: "Jacob Devlin, Ming-Wei Chang, Kenton Lee, Kristina Toutanova",
    venue: "NAACL",
    arxivId: "1810.04805",
    summary: "양방향 Transformer 사전학습 BERT. NLP 벤치마크를 갈아치움.",
  },
  {
    title: "Language Models are Unsupervised Multitask Learners (GPT-2)",
    publicationDate: "2019-02",
    authors: "Alec Radford, et al.",
    venue: "OpenAI",
    arxivId: null,
    summary: "GPT-2. 대규모 언어모델의 제로샷 다중작업 능력을 보임.",
  },
  {
    title: "Scaling Laws for Neural Language Models",
    publicationDate: "2020-01",
    authors: "Jared Kaplan, et al.",
    venue: "OpenAI",
    arxivId: "2001.08361",
    summary: "모델·데이터·연산과 성능의 멱법칙 관계(스케일링 법칙).",
  },
  {
    title: "Language Models are Few-Shot Learners (GPT-3)",
    publicationDate: "2020-05",
    authors: "Tom B. Brown, et al.",
    venue: "NeurIPS",
    arxivId: "2005.14165",
    summary: "GPT-3. 175B 파라미터로 few-shot 인컨텍스트 학습을 실증.",
  },
  {
    title: "Learning Transferable Visual Models From Natural Language (CLIP)",
    publicationDate: "2021-02",
    authors: "Alec Radford, et al.",
    venue: "ICML",
    arxivId: "2103.00020",
    summary: "CLIP. 이미지-텍스트 대조학습으로 멀티모달 표현을 학습.",
  },
  {
    title: "Training Language Models to Follow Instructions (InstructGPT)",
    publicationDate: "2022-03",
    authors: "Long Ouyang, et al.",
    venue: "NeurIPS",
    arxivId: "2203.02155",
    summary: "RLHF로 지시를 따르도록 정렬한 InstructGPT. ChatGPT의 직접 전신.",
  },
];

function milestoneSlug(m: Milestone): string {
  return `paper-${slugify(m.title)}`;
}

function milestonePageContent(m: Milestone): string {
  return [
    "## TL;DR",
    m.summary,
    "## 핵심 기여",
    `${m.authors} (${m.venue}, ${m.publicationDate}). AI 연구 계보의 이정표.`,
    "## 방법",
    "(역사적 이정표 — 원문 참조)",
    "## 한계",
    "(원문 참조)",
    "## 평가와 반향",
    "후속 연구가 이 성과 위에 쌓였다.",
  ].join("\n\n");
}

/** 이정표를 milestone 논문 + 위키 페이지로 시드한다. arxivId 또는 (arxivId 없으면) title로 idempotent. */
export async function seedMilestones(db: Db): Promise<void> {
  for (const m of MILESTONES) {
    const existing = m.arxivId
      ? await db.select().from(papers).where(eq(papers.arxivId, m.arxivId))
      : await db.select().from(papers).where(and(eq(papers.title, m.title), eq(papers.kind, "milestone")));
    let paperRow: typeof papers.$inferSelect;
    if (existing.length > 0) {
      paperRow = existing[0];
    } else {
      const [inserted] = await db
        .insert(papers)
        .values({
          kind: "milestone",
          status: "ready",
          title: m.title,
          publicationDate: m.publicationDate,
          arxivId: m.arxivId,
          venue: m.venue,
        })
        .returning();
      paperRow = inserted;
    }
    const paperId = paperRow.id;
    const slug = milestoneSlug(m);
    const [existingPage] = await db.select().from(wikiPages).where(eq(wikiPages.slug, slug));
    if (!existingPage) {
      await db.insert(wikiPages).values({
        slug,
        type: "paper",
        title: m.title,
        content: milestonePageContent(m),
        paperId,
        history: [{ at: new Date().toISOString(), note: "이정표 시드" }],
      });
    }
    // 실물화: arxivId 있고 아직 pdfPath 없고 진행 중 잡이 없으면 fetch_pdf 큐잉.
    // pdfPath가 이미 있으면(이전 부팅 실물화 완료) 아무것도 안 함 → 재부팅 idempotent.
    // paperRow는 위에서 찾거나 방금 insert한 행 그대로 — 재조회 불필요(단일 프로세스 부팅 루프).
    if (paperRow.arxivId && !paperRow.pdfPath) {
      const active = await db
        .select()
        .from(ingestJobs)
        .where(and(eq(ingestJobs.paperId, paperId), inArray(ingestJobs.status, ["pending", "running"])));
      const hasActiveFetchOrExtract = active.some((j) => j.step === "fetch_pdf" || j.step === "extract");
      if (!hasActiveFetchOrExtract) {
        await db.insert(ingestJobs).values({ paperId, step: "fetch_pdf" });
      }
    }
  }
}
