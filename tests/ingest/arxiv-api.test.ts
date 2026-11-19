/**
 * arXiv Atom API 클라이언트(메타 해소 사슬 2단) — S2가 모르는 논문(Gemini 기술 보고서
 * 2312.11805 → S2 404)의 서지 폴백.
 *
 * 파서는 순수 함수(parseArxivAtom)라 실제 응답 형식을 문자열 픽스처로 못박고, 네트워크 층
 * (arxivById)은 fetch 목으로만 검사한다 — **실 네트워크 금지**(export.arxiv.org 실호출은 운영 실측 몫).
 * 3초 스로틀은 프로세스 전역 관문이라 테스트는 gate를 주입해 우회한다(대기 없이 직렬 실행).
 */
import { describe, it, expect, vi } from "vitest";
import { parseArxivAtom, arxivById, toArxivMeta } from "@/ingest/arxiv-api";

/** 실제 export.arxiv.org 응답 형식 — 피드 제목이 엔트리보다 먼저 오고(엔트리 밖 <title> 함정),
 *  제목은 개행+들여쓰기로 접혀 있으며 초록은 여러 줄이다. */
const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <title type="html">ArXiv Query: search_query=&amp;id_list=2312.11805</title>
  <opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">1</opensearch:totalResults>
  <entry>
    <id>http://arxiv.org/abs/2312.11805v1</id>
    <published>2023-12-19T18:58:30Z</published>
    <updated>2024-06-17T17:32:10Z</updated>
    <title>Gemini: A Family of Highly Capable
  Multimodal  Models</title>
    <summary>  This report introduces a new family of multimodal models, Gemini,
that exhibit remarkable capabilities across image, audio, video &amp; text.
</summary>
    <author>
      <name>Gemini Team</name>
    </author>
    <author>
      <name>Rohan Anil</name>
    </author>
    <author>
      <name>Sebastian Borgeaud</name>
    </author>
    <arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.48550/arXiv.2312.11805</arxiv:doi>
    <link title="doi" href="http://dx.doi.org/10.48550/arXiv.2312.11805" rel="related"/>
    <arxiv:primary_category xmlns:arxiv="http://arxiv.org/schemas/atom" term="cs.CL" scheme="http://arxiv.org/schemas/atom"/>
    <category term="cs.CL" scheme="http://arxiv.org/schemas/atom"/>
    <category term="cs.AI" scheme="http://arxiv.org/schemas/atom"/>
  </entry>
</feed>
`;

/** doi 없는 논문(대다수 프리프린트) — arxiv:doi 줄 자체가 없다. */
const FEED_NO_DOI = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <title type="html">ArXiv Query: search_query=&amp;id_list=1706.03762</title>
  <entry>
    <id>http://arxiv.org/abs/1706.03762v7</id>
    <published>2017-06-12T17:57:34Z</published>
    <title>Attention Is All You Need</title>
    <summary>The dominant sequence transduction models.</summary>
    <author>
      <name>Ashish Vaswani</name>
    </author>
    <arxiv:primary_category xmlns:arxiv="http://arxiv.org/schemas/atom" term="cs.CL" scheme="http://arxiv.org/schemas/atom"/>
  </entry>
</feed>
`;

/** 결과 없음 — 형식은 맞지만 <entry>가 없다. */
const FEED_EMPTY = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="html">ArXiv Query: search_query=&amp;id_list=</title>
  <opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">0</opensearch:totalResults>
</feed>
`;

/** 잘못된 ID — arXiv는 200으로 제목이 "Error"인 엔트리 하나를 돌려준다(HTTP 오류가 아니다). */
const FEED_ERROR = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="html">ArXiv Query: search_query=&amp;id_list=9999.99999</title>
  <entry>
    <id>http://arxiv.org/api/errors#incorrect_id_format_for_9999.99999</id>
    <title>Error</title>
    <summary>incorrect id format for 9999.99999</summary>
    <author>
      <name>arXiv api core</name>
    </author>
  </entry>
</feed>
`;

describe("parseArxivAtom — Atom <entry> 6칸(순수 파서)", () => {
  it("제목의 개행·다중 공백을 한 줄로 접는다(피드 제목이 아니라 엔트리 제목)", () => {
    expect(parseArxivAtom(FEED)?.title).toBe("Gemini: A Family of Highly Capable Multimodal Models");
  });

  it("초록도 접고 XML 엔티티를 되돌린다", () => {
    expect(parseArxivAtom(FEED)?.summary).toBe(
      "This report introduces a new family of multimodal models, Gemini, that exhibit remarkable capabilities across image, audio, video & text.",
    );
  });

  it("저자는 <author><name> 순서를 유지한다", () => {
    expect(parseArxivAtom(FEED)?.authors).toEqual(["Gemini Team", "Rohan Anil", "Sebastian Borgeaud"]);
  });

  it("published는 YYYY-MM-DD로 자르고 doi·primary_category를 읽는다", () => {
    const e = parseArxivAtom(FEED)!;
    expect(e.published).toBe("2023-12-19");
    expect(e.doi).toBe("10.48550/arXiv.2312.11805");
    expect(e.primaryCategory).toBe("cs.CL"); // category 2개 중 primary만
  });

  it("doi가 없는 피드면 doi는 null(나머지는 그대로)", () => {
    const e = parseArxivAtom(FEED_NO_DOI)!;
    expect(e.doi).toBeNull();
    expect(e.title).toBe("Attention Is All You Need");
    expect(e.authors).toEqual(["Ashish Vaswani"]);
  });

  it("<entry>가 없으면 null(결과 없음)", () => {
    expect(parseArxivAtom(FEED_EMPTY)).toBeNull();
  });

  it("제목이 'Error'인 엔트리는 null(arXiv는 잘못된 ID도 200으로 준다)", () => {
    expect(parseArxivAtom(FEED_ERROR)).toBeNull();
  });

  it("빈 문자열·쓰레기 입력도 null", () => {
    expect(parseArxivAtom("")).toBeNull();
    expect(parseArxivAtom("<html>nope</html>")).toBeNull();
  });
});

describe("toArxivMeta — PaperMeta 조립(S2 값은 전부 null)", () => {
  it("s2 계량은 null, fieldsOfStudy는 primary_category 1개, pdf는 arXiv 정본", () => {
    const meta = toArxivMeta(parseArxivAtom(FEED)!, "2312.11805");
    expect(meta).toEqual({
      s2Id: null,
      title: "Gemini: A Family of Highly Capable Multimodal Models",
      abstract:
        "This report introduces a new family of multimodal models, Gemini, that exhibit remarkable capabilities across image, audio, video & text.",
      venue: null,
      publicationDate: "2023-12-19",
      arxivId: "2312.11805",
      citationCount: null,
      influentialCitationCount: null,
      referenceCount: null,
      fieldsOfStudy: ["cs.CL"],
      tldr: null,
      doi: "10.48550/arXiv.2312.11805",
      dblpKey: null, // S2 칸(실린 해의 재료 — 2026-11-19) — arXiv API는 주지 않는다
      openAccessPdfUrl: "https://arxiv.org/pdf/2312.11805",
      publicationVenue: null,
      authors: [
        { name: "Gemini Team", affiliation: null, affiliations: [], authorId: null },
        { name: "Rohan Anil", affiliation: null, affiliations: [], authorId: null },
        { name: "Sebastian Borgeaud", affiliation: null, affiliations: [], authorId: null },
      ],
    });
  });

  it("primary_category가 없으면 fieldsOfStudy는 빈 배열", () => {
    const e = parseArxivAtom(FEED_ERROR.replace("<title>Error</title>", "<title>Some Paper</title>"))!;
    expect(toArxivMeta(e, "1234.56789").fieldsOfStudy).toEqual([]);
  });
});

describe("arxivById — 네트워크 층(fetch 목)", () => {
  const gate = vi.fn(async () => {});

  it("id_list 질의를 던지고 파싱 결과를 PaperMeta로 돌려준다(스로틀 관문 경유)", async () => {
    const fetchMock = vi.fn(async () => new Response(FEED, { status: 200 }));
    const meta = await arxivById("2312.11805", { fetch: fetchMock as unknown as typeof fetch, gate });
    expect(meta?.title).toBe("Gemini: A Family of Highly Capable Multimodal Models");
    expect(meta?.s2Id).toBeNull();
    expect(gate).toHaveBeenCalled();
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      "https://export.arxiv.org/api/query?id_list=2312.11805",
    );
  });

  it("비200(404)이면 null", async () => {
    const fetchMock = vi.fn(async () => new Response("not found", { status: 404 }));
    expect(await arxivById("2312.11805", { fetch: fetchMock as unknown as typeof fetch, gate })).toBeNull();
  });

  it("타임아웃·네트워크 오류는 삼키고 null(사슬이 다음 단으로 내려간다)", async () => {
    const fetchMock = vi.fn(async () => {
      throw new DOMException("The operation was aborted.", "TimeoutError");
    });
    expect(await arxivById("2312.11805", { fetch: fetchMock as unknown as typeof fetch, gate })).toBeNull();
  });

  it("결과 없는 피드(200)도 null", async () => {
    const fetchMock = vi.fn(async () => new Response(FEED_EMPTY, { status: 200 }));
    expect(await arxivById("9999.99999", { fetch: fetchMock as unknown as typeof fetch, gate })).toBeNull();
  });
});
