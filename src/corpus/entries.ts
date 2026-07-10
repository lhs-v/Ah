/** 코퍼스 큐레이션 — 2016→2026 임팩트 논문 (스펙 §3.1~3.2).
 * 시작점은 코드가 아닌 데이터. 선정 축: award(oral/best급) | impact(사후 임팩트) |
 * direction(빅테크 방향성) | trend(유명 인사 발 트렌드).
 * arXiv 필수 — 전원 fetch_pdf 자동 실물화. Nature 전용(AlphaGo, AlphaGo Zero, AlphaFold2)은 제외(스펙 §3.2).
 * 앞 11편은 구 이정표 시드에서 재수록(이미 DB에 실물화됨 — seedCorpus가 코퍼스 메타만 백필). */

export type CorpusAxis = "award" | "impact" | "direction" | "trend";

export type CorpusEntry = {
  title: string;
  arxivId: string; // 필수 — YYMM.NNNNN
  publicationDate: string; // YYYY-MM
  authors: string;
  venue: string; // award 근거 명기: "NeurIPS 2017 (oral)" 등
  org?: string; // 소속 — 방향성 추적용 (OpenAI/Google/Meta/DeepMind/...)
  fields: string[]; // 분야 — 트렌드 시각화·통계
  axis: CorpusAxis;
  reason: string; // 선정 사유 한 줄 — 사용자 검토 근거 + 플랜 B 평가 입력
};

export const CORPUS: CorpusEntry[] = [
  // ── 재수록: 구 이정표 시드의 실물화 11편 (2013~2022) ──
  {
    title: "Efficient Estimation of Word Representations in Vector Space",
    arxivId: "1301.3781",
    publicationDate: "2013-01",
    authors: "Tomas Mikolov, Kai Chen, Greg Corrado, Jeffrey Dean",
    venue: "ICLR Workshop 2013",
    org: "Google",
    fields: ["NLP", "Embedding"],
    axis: "impact",
    reason: "Word2Vec — 단어 임베딩을 대중화해 신경망 NLP 시대를 연 사후 임팩트.",
  },
  {
    title: "Generative Adversarial Networks",
    arxivId: "1406.2661",
    publicationDate: "2014-06",
    authors: "Ian J. Goodfellow, et al.",
    venue: "NeurIPS 2014",
    fields: ["Generative"],
    axis: "impact",
    reason: "GAN — 생성자·판별자 경쟁이라는 생성 모델 패러다임의 출발점.",
  },
  {
    title: "Adam: A Method for Stochastic Optimization",
    arxivId: "1412.6980",
    publicationDate: "2014-12",
    authors: "Diederik P. Kingma, Jimmy Ba",
    venue: "ICLR 2015",
    fields: ["Optimization"],
    axis: "impact",
    reason: "Adam — 사실상 모든 딥러닝 학습의 기본 옵티마이저가 된 사후 임팩트.",
  },
  {
    title: "Deep Residual Learning for Image Recognition",
    arxivId: "1512.03385",
    publicationDate: "2015-12",
    authors: "Kaiming He, Xiangyu Zhang, Shaoqing Ren, Jian Sun",
    venue: "CVPR 2016 (best paper)",
    org: "Microsoft",
    fields: ["Vision"],
    axis: "award",
    reason: "ResNet — CVPR 2016 best paper. 잔차 연결로 초심층 학습을 실용화.",
  },
  {
    title: "Attention Is All You Need",
    arxivId: "1706.03762",
    publicationDate: "2017-06",
    authors: "Ashish Vaswani, et al.",
    venue: "NeurIPS 2017",
    org: "Google",
    fields: ["NLP", "Architecture"],
    axis: "impact",
    reason: "Transformer — 어텐션 단일 구조로 현대 LLM 전체의 토대가 된 사후 임팩트.",
  },
  {
    title: "Deep Contextualized Word Representations (ELMo)",
    arxivId: "1802.05365",
    publicationDate: "2018-02",
    authors: "Matthew E. Peters, et al.",
    venue: "NAACL 2018 (best paper)",
    org: "AI2",
    fields: ["NLP"],
    axis: "award",
    reason: "ELMo — NAACL 2018 best paper. 문맥적 표현으로 사전학습 전환점.",
  },
  {
    title: "BERT: Pre-training of Deep Bidirectional Transformers",
    arxivId: "1810.04805",
    publicationDate: "2018-10",
    authors: "Jacob Devlin, Ming-Wei Chang, Kenton Lee, Kristina Toutanova",
    venue: "NAACL 2019 (best paper)",
    org: "Google",
    fields: ["NLP", "LLM"],
    axis: "award",
    reason: "BERT — NAACL 2019 best paper. 양방향 사전학습으로 NLP 벤치마크 전면 갱신.",
  },
  {
    title: "Scaling Laws for Neural Language Models",
    arxivId: "2001.08361",
    publicationDate: "2020-01",
    authors: "Jared Kaplan, et al.",
    venue: "arXiv 2020",
    org: "OpenAI",
    fields: ["LLM", "Scaling"],
    axis: "direction",
    reason: "스케일링 법칙 — OpenAI의 '크게 만들면 된다' 방향성을 정량화한 문서.",
  },
  {
    title: "Language Models are Few-Shot Learners (GPT-3)",
    arxivId: "2005.14165",
    publicationDate: "2020-05",
    authors: "Tom B. Brown, et al.",
    venue: "NeurIPS 2020 (best paper)",
    org: "OpenAI",
    fields: ["LLM"],
    axis: "award",
    reason: "GPT-3 — NeurIPS 2020 best paper. few-shot 인컨텍스트 학습 실증.",
  },
  {
    title: "Learning Transferable Visual Models From Natural Language (CLIP)",
    arxivId: "2103.00020",
    publicationDate: "2021-02", // v1 2021-02-26 — 2103 번호는 arXiv 2월 마감 배치 탓, 오타 아님
    authors: "Alec Radford, et al.",
    venue: "ICML 2021",
    org: "OpenAI",
    fields: ["Multimodal", "Vision"],
    axis: "direction",
    reason: "CLIP — 이미지·텍스트 대조학습. OpenAI 멀티모달 방향의 기점.",
  },
  {
    title: "Training Language Models to Follow Instructions (InstructGPT)",
    arxivId: "2203.02155",
    publicationDate: "2022-03",
    authors: "Long Ouyang, et al.",
    venue: "NeurIPS 2022",
    org: "OpenAI",
    fields: ["LLM", "Alignment"],
    axis: "direction",
    reason: "InstructGPT — RLHF 정렬. ChatGPT의 직접 전신이 된 OpenAI 방향성.",
  },
  // ── Task 8에서 큐레이션 계속 (2016→2026, 연도별 점증 배분) ──
];
