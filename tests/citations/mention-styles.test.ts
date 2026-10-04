/** G1 골든 픽스처(§8) — 07-18 실측 8편의 실제 발췌를 박제한 회귀 방벽.
 * 새 룰이 기존 스타일 회수율을 떨어뜨리면 여기서 실패한다(플랜 Task 1a).
 * 발췌 출처: GPT-3(알파)·CodeT5+(대괄호 natbib)·DistilBERT(서술형 대괄호)·TÜLU 3(접미사·개행)·
 * Genie(그룹 선두·연도 목록)·Llama 2(중첩)·Llama 3(복합 접미)·Cosmos(전략층 테스트에서). */
import { describe, it, expect } from "vitest";
import {
  authorYearRegexes,
  findAlphaRefLabel,
  alphaMarkerRegex,
  numericMarkerRegex,
  findNumericRefNumber,
  collectMentions,
  entryExcerpt,
} from "@/citations/markers";
import { buildSectionMap, normalizeFingerprint } from "@/citations/structure";

const map0 = buildSectionMap("plain body");
const hits = (text: string, markers: RegExp | RegExp[]) => collectMentions(text, map0, markers);

describe("R1 — 대괄호 natbib (CodeT5+·DistilBERT 실측)", () => {
  const codet5 =
    "Large language models (LLMs) [Chen et al., 2021, Wang et al., 2021b, Nijkamp et al., 2023b] have recently demonstrated remarkable success.";
  it("그룹 선두·중간(접미사 b)·말미 전 위치 매치", () => {
    expect(hits(codet5, authorYearRegexes("Chen", [2021]))).toHaveLength(1);
    expect(hits(codet5, authorYearRegexes("Wang", [2021]))).toHaveLength(1);
    expect(hits(codet5, authorYearRegexes("Nijkamp", [2023]))).toHaveLength(1);
  });
  it("서술형 대괄호연도 — Schwartz et al. [2019] (DistilBERT)", () => {
    expect(hits("Similar work by Schwartz et al. [2019] studies efficiency.", authorYearRegexes("Schwartz", [2019]))).toHaveLength(1);
  });
  it("대괄호 그룹 — [Devlin et al., 2018, Radford et al., 2019]", () => {
    const s = "Pretrained models [Devlin et al., 2018, Radford et al., 2019] dominate the field.";
    expect(hits(s, authorYearRegexes("Devlin", [2018]))).toHaveLength(1);
    expect(hits(s, authorYearRegexes("Radford", [2019]))).toHaveLength(1);
  });
});

describe("R2 — 알파 라벨 (GPT-3 실측)", () => {
  const refs =
    "[VSP+17] Ashish Vaswani, Noam Shazeer, et al. Attention is all you need. In NeurIPS, 2017. " +
    "[RNSS18] Alec Radford et al. Improving language understanding by generative pre-training. 2018. " +
    "[DCLT18] Jacob Devlin et al. BERT: Pre-training of deep bidirectional transformers for language understanding. 2018.";
  it("서지에서 라벨 역추출(지문 구간 매칭)", () => {
    expect(findAlphaRefLabel(refs, normalizeFingerprint("Attention is all you need"))).toBe("VSP+17");
    expect(findAlphaRefLabel(refs, normalizeFingerprint("BERT: Pre-training of deep bidirectional transformers for language understanding"))).toBe("DCLT18");
    expect(findAlphaRefLabel(refs, "notinthere")).toBeNull();
  });
  it("토큰 3개 미만이면 알파-키 서지가 아니다(우발 토큰 방어)", () => {
    expect(findAlphaRefLabel("[VSP+17] Vaswani. Attention is all you need. 2017.", normalizeFingerprint("Attention is all you need"))).toBeNull();
  });
  it("본문 단독·그룹 라벨 매치", () => {
    const body =
      "Transformer language models [VSP+17] have been fine-tuned, removing task-specific architectures [RNSS18, DCLT18, HR18].";
    expect(hits(body, alphaMarkerRegex("VSP+17"))).toHaveLength(1);
    expect(hits(body, alphaMarkerRegex("DCLT18"))).toHaveLength(1);
    expect(hits(body, alphaMarkerRegex("XX99"))).toHaveLength(0);
  });
});

describe("R3 — 그룹(세미콜론) 인용·접두어·중첩 (TÜLU·Genie·Llama 2 실측)", () => {
  it("그룹 선두 항목 — 연도 뒤가 ')'가 아니라 ';'", () => {
    const g = "conversational language (Brown et al., 2020; Radford et al., 2018,\n2019) inspired this.";
    expect(hits(g, authorYearRegexes("Brown", [2020]))).toHaveLength(1);
    expect(hits(g, authorYearRegexes("Radford", [2019]))).toHaveLength(1); // 연도 목록의 후속 연도
  });
  it("접두어 괄호 — (e.g., Brown et al., 2020)", () => {
    expect(hits("(e.g., Brown et al., 2020) shows scaling.", authorYearRegexes("Brown", [2020]))).toHaveLength(1);
  });
  it("중첩 괄호 — (such as BLOOM (Scao et al., 2022), …) (Llama 2)", () => {
    const s = "public releases (such as BLOOM (Scao et al., 2022), LLaMa-1 (Touvron et al., 2023), and Falcon (Penedo et al., 2023)) exist.";
    expect(hits(s, authorYearRegexes("Scao", [2022]))).toHaveLength(1);
    expect(hits(s, authorYearRegexes("Touvron", [2023]))).toHaveLength(1);
  });
  it("2저자 — (Smith & Lee, 2020)·(Smith and Lee, 2020)", () => {
    expect(hits("as argued (Smith & Lee, 2020) recently.", authorYearRegexes("Smith", [2020]))).toHaveLength(1);
    expect(hits("as argued (Smith and Lee, 2020) recently.", authorYearRegexes("Smith", [2020]))).toHaveLength(1);
  });
});

describe("R4 — 연도 접미사·개행·+1 창 (TÜLU·Llama 3 실측)", () => {
  it("접미사 — (Wei et al., 2022b)", () => {
    expect(hits("evaluations run with chain of thought prompting (Wei et al., 2022b).", authorYearRegexes("Wei", [2022]))).toHaveLength(1);
  });
  it("복합 접미 — (Touvron et al., 2023a,b)", () => {
    expect(hits("Compared to prior versions (Touvron et al., 2023a,b), we improved quality.", authorYearRegexes("Touvron", [2023]))).toHaveLength(1);
  });
  it("개행 분단 + DB연도+1 — (Rafailov\\net al., 2024), DB 2023", () => {
    expect(hits("DPO (Rafailov\net al., 2024) can directly optimize the objective.", authorYearRegexes("Rafailov", [2023, 2024]))).toHaveLength(1);
  });
});

describe("R6 — 혼합 범위 [3, 5–8]", () => {
  it("범위 세그먼트 내부 번호 매치(en dash·hyphen)", () => {
    expect(hits("methods [3, 5–8] apply.", numericMarkerRegex(6))).toHaveLength(1);
    expect(hits("methods [3, 5-8] apply.", numericMarkerRegex(7))).toHaveLength(1);
    expect(hits("methods [3, 5–8] apply.", numericMarkerRegex(4))).toHaveLength(0);
    expect(hits("methods [3, 5–8] apply.", numericMarkerRegex(3))).toHaveLength(1); // 나열부 기존 동작
  });
});

describe("R5b — 가짜 마침표 토큰은 서지가 아니다 (TÜLU 부록 실측형)", () => {
  it("비연속 일련(Table 32. · Figure 24.)은 번호식 판정 거부", () => {
    const fake =
      "Table 32. For each model we report accuracy. Figure 24. We see improvements. 1. Our team hand labelled data. Attention is all you need. 2017.";
    expect(findNumericRefNumber(fake, normalizeFingerprint("Attention is all you need"))).toBeNull();
  });
});

describe("과탐 방지 — 07-18 리뷰 반영(대소문자·브래킷 범위·서지 창)", () => {
  it("일반어 성 He — 소문자 산문 침묵, 대문자 인용은 매치(치명 수정)", () => {
    expect(hits("which he (2016) trained on data.", authorYearRegexes("He", [2016]))).toHaveLength(0);
    expect(hits("as noted earlier, he, 2016 samples were used.", authorYearRegexes("He", [2016]))).toHaveLength(0);
    expect(hits("the young (2018) cohort grew.", authorYearRegexes("Young", [2018]))).toHaveLength(0);
    expect(hits("ResNet (He et al., 2016) is standard.", authorYearRegexes("He", [2016]))).toHaveLength(1);
  });
  it("입자 성 — van/Van 첫 글자 양성 허용", () => {
    expect(hits("t-SNE (van der Maaten & Hinton, 2008) shows clusters.", authorYearRegexes("van der Maaten", [2008]))).toHaveLength(1);
    expect(hits("Van der Maaten et al. (2008) propose t-SNE.", authorYearRegexes("van der Maaten", [2008]))).toHaveLength(1);
  });
  it("브래킷 범위 오해석 방지 — 연도 범위·모델명 브래킷", () => {
    expect(hits("years [2016-2023] were studied.", numericMarkerRegex(42))).toHaveLength(0); // 16–202 쪼개짐 방지
    expect(hits("we use [T5-11B] checkpoints.", numericMarkerRegex(7))).toHaveLength(0);
    expect(hits("with [GPT-4-32k] context.", numericMarkerRegex(8))).toHaveLength(0);
    expect(hits("range [10–14] here.", numericMarkerRegex(12))).toHaveLength(1); // 정상 범위는 유지
  });
  it("서지 항목 창 800자 — 마지막 토큰 뒤 멀리 있는 지문은 오귀속하지 않는다", () => {
    const far = "1. First step here. 2. Second step here. 3. Third step here. " + "x ".repeat(500) + "Attention is all you need. 2017.";
    expect(findNumericRefNumber(far, normalizeFingerprint("Attention is all you need"))).toBeNull();
  });
  it("서지 규모 게이트 — 범위 상한이 참고문헌 총수를 넘으면 인용 범위가 아니다(07-18 사용자 제안)", () => {
    expect(collectMentions("range [10–14] here.", map0, numericMarkerRegex(12), { maxRefNumber: 8 })).toHaveLength(0);
    expect(collectMentions("range [10–14] here.", map0, numericMarkerRegex(12), { maxRefNumber: 20 })).toHaveLength(1);
  });
  it("물결 구분자 — [10~14]도 범위로 인정", () => {
    expect(hits("range [10~14] here.", numericMarkerRegex(12))).toHaveLength(1);
  });
});

describe("entryExcerpt — 항목 경계 발췌(07-18 사용자 실측: 이웃 항목 혼입 혼란)", () => {
  const refs =
    "[73] A. Alpha, B. Beta. Some other unrelated work on agents. In ICML, 2024. " +
    "[74] C. Wang, D. Delta. CodeT5 plus open code models. arXiv, 2023. " +
    "[75] E. Echo. Third entry. 2022.";
  it("앵커를 품은 항목만 — 번호 토큰 포함 시작, 다음 토큰 직전 종료", () => {
    const at = refs.indexOf("Wang");
    const ex = entryExcerpt(refs, at);
    expect(ex.startsWith("[74]")).toBe(true);
    expect(ex).toContain("CodeT5");
    expect(ex).not.toContain("[73]");
    expect(ex).not.toContain("[75]");
    expect(ex).not.toContain("unrelated work"); // 이전 항목 본문 미혼입
  });
  it("알파 라벨 서지([VSP+17])도 항목 경계 — 라벨 포함 시작", () => {
    const refs =
      "[VSP+17] A. Vaswani. Attention is all you need. 2017. [RNSS18] A. Radford. Improving language understanding by generative pre-training. 2018.";
    const ex = entryExcerpt(refs, refs.indexOf("Radford"));
    expect(ex.startsWith("[RNSS18]")).toBe(true);
    expect(ex).not.toContain("Vaswani");
  });
  it("저자-연도 서지는 종결 연도 경계 — 이웃 항목 본문 미혼입", () => {
    const ay =
      "Alpha, A. Other unrelated agents work here. In ICML, 2024. Wang, C. CodeT5 plus open code models. arXiv, 2023. Echo, E. Third entry text. 2022.";
    const ex = entryExcerpt(ay, ay.indexOf("Wang"));
    expect(ex).toContain("CodeT5");
    expect(ex).not.toContain("unrelated"); // 이전 항목 본문 미혼입
    expect(ex).not.toContain("Third"); // 다음 항목 미혼입
  });
  it("연도-선행 표기(Wang, C. 2023. 제목…)는 조기 절단하지 않는다", () => {
    const ay = "Alpha, A. 2024. Other work here. Wang, C. 2023. CodeT5 plus open code models. Echo, E. 2022. Third.";
    const ex = entryExcerpt(ay, ay.indexOf("Wang"));
    expect(ex).toContain("Wang");
    expect(ex).toContain("CodeT5"); // 제목이 살아 있어야 대조 가능
  });
});

describe("entryExcerpt — 연도-선행 서지(ACL 양식 — 2026-10-04 LLaMA 참고문헌 실측: 제목이 빠진 발췌)", () => {
  const acl =
    "Ben Wang. 2021. Mesh-Transformer-JAX: Model-Parallel Implementation of Transformer Lan- guage Model. " +
    "https://github.com/kingoflolz/ mesh-transformer-jax. " +
    "Xuezhi Wang, Jason Wei, Dale Schuurmans, Quoc Le, Ed Chi, Sharan Narang, Aakanksha Chowd- hery, and Denny Zhou. 2022. " +
    "Self-consistency improves chain of thought reasoning in language models. arXiv preprint arXiv:2203.11171. " +
    "Jason Wei, Maarten Bosma, Vincent Zhao, and Quoc V. Le. 2021. Finetuned language models are zero-shot learners. arXiv preprint arXiv:2109.01652.";
  it("저자가 많아 연도가 성에서 40자 넘게 떨어져도 제목까지 싣는다 — 앞 항목 꼬리·다음 항목 미혼입", () => {
    const ex = entryExcerpt(acl, acl.indexOf("Wei"));
    expect(ex.startsWith("Xuezhi Wang, Jason Wei")).toBe(true); // 이름 목록의 처음부터(앞 항목의 URL·제목 없음)
    expect(ex).toContain("2022.");
    expect(ex).toContain("Self-consistency improves chain of thought reasoning");
    expect(ex).toContain("arXiv:2203.11171");
    expect(ex).not.toContain("mesh-transformer");
    expect(ex).not.toContain("Maarten Bosma"); // 다음 항목의 저자
    expect(ex).not.toContain("Finetuned");
  });
  it("항목 사이가 줄바꿈인 원문(PDF 텍스트 그대로)에서도 같은 경계 — 10-04 재구축 실측: 공백 한 칸만 찾아 다음 항목 저자가 섞였다", () => {
    const raw = acl.replace(/\. (?=[A-Z])/g, ".\n").replace(/, (?=Sharan|Maarten)/g, ",\n");
    const ex = entryExcerpt(raw, raw.indexOf("Wei"));
    expect(ex.startsWith("Xuezhi Wang, Jason Wei")).toBe(true);
    expect(ex).toContain("Self-consistency improves chain of thought reasoning");
    expect(ex).not.toContain("mesh-transformer");
    expect(ex).not.toContain("Maarten Bosma");
  });
  it("마지막 항목(뒤에 연도가 없다)도 제목을 싣는다", () => {
    const ex = entryExcerpt(acl, acl.lastIndexOf("Jason Wei") + 6);
    expect(ex.startsWith("Jason Wei, Maarten Bosma")).toBe(true);
    expect(ex).toContain("Finetuned language models are zero-shot learners");
  });
  it("연도-종결 서지는 그대로 종결 연도 경계(이 규칙이 가로채지 않는다)", () => {
    const ay = "Alpha, A. Other unrelated agents work here. In ICML, 2024. Wang, C. CodeT5 plus open code models. arXiv, 2023. Echo, E. Third entry text. 2022.";
    const ex = entryExcerpt(ay, ay.indexOf("Wang"));
    expect(ex.endsWith("2023.")).toBe(true);
    expect(ex).not.toContain("Third");
  });
});

describe("회귀 — v1 지원 형태 전부 유지", () => {
  it("괄호·서술형·단독 저자", () => {
    expect(hits("shown in (Vaswani et al., 2017).", authorYearRegexes("Vaswani", [2017]))).toHaveLength(1);
    expect(hits("Vaswani et al. (2017) propose attention.", authorYearRegexes("Vaswani", [2017]))).toHaveLength(1);
    expect(hits("optimizer (Kingma, 2014) is standard.", authorYearRegexes("Kingma", [2014]))).toHaveLength(1);
  });
  it("과탐 방지 — 산문·타연도는 침묵", () => {
    expect(hits("In 2017 Vaswani joined the team.", authorYearRegexes("Vaswani", [2017]))).toHaveLength(0);
    expect(hits("earlier work (Vaswani et al., 2015) differs.", authorYearRegexes("Vaswani", [2017]))).toHaveLength(0);
  });
});
