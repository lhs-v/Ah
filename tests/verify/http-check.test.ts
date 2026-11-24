// 저자 스펙 §10 "defaultHttpCheck 공용 승격(E3 이월)" — 둘째 소비자(저자 검증기 links 실측, T5)가 생겨
// benchmark/factory.ts에서 src/verify/http-check.ts로 이사. 계약(2xx/3xx·던지지 않음·GET·redirect·8초)은
// tests/verify/run-verify.test.ts의 기존 describe가 **옛 경로(benchmark/factory 재수출)로** 증명한다. 여기는 이사 사실(새 자리가
// 원본이고 옛 경로는 같은 함수 객체 — 두 벌이면 타임아웃·판독 규칙 드리프트)과 SSRF 관문(2026-10-04 LLM 검증 잡 최종 리뷰)을 핀한다.
// 실 네트워크 0 — global fetch 스텁.
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  decodeBody, defaultHttpCheck, fetchPageText, htmlToText, HTTP_CHECK_MAX_REDIRECTS, HTTP_CHECK_TIMEOUT_MS, HTTP_CHECK_USER_AGENT, isPublicHttpUrl, PAGE_TEXT_MAX_BYTES,
} from "@/verify/http-check";
import * as factory from "@/verify/benchmark/factory";

describe("http-check — 공용 승격(이사)", () => {
  it("benchmark/factory의 defaultHttpCheck·HTTP_CHECK_TIMEOUT_MS는 http-check의 재수출(같은 참조)", () => {
    expect(factory.defaultHttpCheck).toBe(defaultHttpCheck);
    expect(factory.HTTP_CHECK_TIMEOUT_MS).toBe(HTTP_CHECK_TIMEOUT_MS);
    expect(HTTP_CHECK_TIMEOUT_MS).toBe(8_000);
  });
});

describe("isPublicHttpUrl — SSRF 관문(순수)", () => {
  it("공개 http(s)는 포트와 상관없이 통과(비표준 포트의 홈페이지·리더보드 링크 — 호스트 판정이 관문)", () => {
    for (const u of [
      "https://icml.cc/virtual/2023/poster/1", "http://aclanthology.org/2023.acl-long.1", "https://dblp.org:443/rec/conf/icml/X23",
      "http://proceedings.mlr.press:80/v202/", "https://example.org:8080/", "http://leaderboard.example.org:3000/",
      "https://8.8.8.8/x", "https://172.32.0.1/", "https://100.63.255.255/", "https://100.128.0.1/", "https://[2606:4700::1111]/",
      "https://localization.example.org/", "https://lan.example.com/",
    ]) expect(isPublicHttpUrl(u), u).toBe(true);
  });
  it("http(s) 밖 · 자격 증명 · 깨진 URL은 거부", () => {
    for (const u of [
      "ftp://example.org/x", "file:///etc/passwd", "javascript:alert(1)", "https://user:pw@example.org/", "not a url", "",
    ]) expect(isPublicHttpUrl(u), u).toBe(false);
  });
  it("localhost·*.localhost·사설/루프백/링크 로컬/미지정 IPv4(10진·16진 표기 포함) · IPv6 루프백·fc00::/7·fe80::/10·사설 IPv4 매핑은 거부", () => {
    for (const u of [
      "http://localhost/", "http://LOCALHOST./", "http://app.localhost/", "http://localhost:3000/", "http://127.0.0.1/", "http://127.1.2.3/",
      "http://2130706433/", "http://0x7f000001/", "http://10.0.0.5/", "http://172.16.0.1/", "http://172.31.255.255/", "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/", "http://0.0.0.0/", "http://[::1]/", "http://[::]/", "http://[fc00::1]/",
      "http://[fd12:3456::1]/", "http://[fe80::1]/", "http://[febf::1]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:10.0.0.1]/",
    ]) expect(isPublicHttpUrl(u), u).toBe(false);
  });
  it("CGNAT(100.64.0.0/10 — Tailscale 등) · 점 없는 단일 라벨 · 사내 이름 접미(.local·.internal·.lan·.home.arpa·.localdomain)는 거부", () => {
    for (const u of [
      "http://100.64.0.1/", "http://100.100.100.100/", "http://100.127.255.255/", "http://nas/", "http://nas:5000/admin", "http://router./",
      "http://printer.local/", "http://grafana.internal/", "http://pi.lan/", "http://nas.home.arpa/", "http://box.localdomain/",
      "http://NAS.LOCAL./",
    ]) expect(isPublicHttpUrl(u), u).toBe(false);
  });
});

describe("defaultHttpCheck — 관문은 요청 전에 · 리다이렉트는 홉마다", () => {
  afterEach(() => vi.unstubAllGlobals());
  const res = (status: number, location?: string) =>
    ({ status, ok: status < 300, body: null, headers: new Headers(location ? { location } : {}) }) as unknown as Response;

  it("관문 밖 URL은 요청하지 않고 false", async () => {
    const fetchSpy = vi.fn(async () => res(200));
    vi.stubGlobal("fetch", fetchSpy);
    expect(await defaultHttpCheck("http://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(await defaultHttpCheck("http://localhost:3000/api/admin")).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("공개 URL이 사설 주소로 넘기면 그 홉을 요청하지 않고 false · 공개 → 공개(상대 Location 포함)는 따라가 최종 응답으로", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      seen.push(u);
      if (u === "https://doi.org/10.1/x") return res(302, "http://127.0.0.1:8080/secret");
      if (u === "https://pub.example/a") return res(301, "/b");
      if (u === "https://pub.example/b") return res(200);
      return res(404);
    });
    expect(await defaultHttpCheck("https://doi.org/10.1/x")).toBe(false);
    expect(seen).toEqual(["https://doi.org/10.1/x"]);
    seen.length = 0;
    expect(await defaultHttpCheck("https://pub.example/a")).toBe(true);
    expect(seen).toEqual(["https://pub.example/a", "https://pub.example/b"]);
  });

  it("홉 상한을 넘기면 false", async () => {
    let n = 0;
    vi.stubGlobal("fetch", async () => res(302, `https://loop.example/${++n}`));
    expect(await defaultHttpCheck("https://loop.example/0")).toBe(false);
    expect(n).toBe(HTTP_CHECK_MAX_REDIRECTS + 1);
  });
});

describe("htmlToText — 사람이 읽는 글(순수 · 저자 현 소속 출처 확인의 재료)", () => {
  it("실행 스크립트·스타일·SVG·주석은 버리고 태그는 공백으로 · 문자 참조를 풀고 공백을 고른다", () => {
    const html = `<html><head><title>Jane Roe</title><style>.x{color:red}</style><script>var a = "Fake Corp";</script></head>
      <body><!-- Old Lab --><h1>Jane&nbsp;Roe</h1><p>Research Scientist,<br>Google&#x20;DeepMind &amp; friends</p><svg><text>Logo Inc</text></svg>
      <p>Caf&eacute; &#8212; done</p></body></html>`;
    const t = htmlToText(html);
    expect(t).toBe("Jane Roe Jane Roe Research Scientist, Google DeepMind & friends Café — done");
    for (const gone of ["Fake Corp", "color:red", "Old Lab", "Logo Inc"]) expect(t).not.toContain(gone);
  });
  it("데이터 스크립트(json)의 글과 설명 메타는 남긴다 — 자바스크립트로 그리는 페이지의 본문 대신", () => {
    const html = `<head><meta name="description" content="Researcher at OpenAI."><meta property="og:image" content="x.png"></head>
      <body><div id="root"></div><script id="__NEXT_DATA__" type="application/json">{"bio":"I lead research at OpenAI"}</script></body>`;
    const t = htmlToText(html);
    expect(t).toContain("Researcher at OpenAI.");
    expect(t).toContain("I lead research at OpenAI");
    expect(t).not.toContain("x.png");
  });
  it("🔴 스크립트 안의 `<!--`는 주석 시작이 아니다 — 먼저 시작한 블록이 이긴다(2026-11-24 gabgoh.github.io: 본문이 다음 `-->`까지 사라졌다)", () => {
    const html = `<h2>About</h2><script type="text/javascript"><!--
      function gen_mail_to_link(lhs,rhs) { document.write("<A HREF=\"mailto:" + lhs + "@" + rhs + "\">"); }
      </script>
      <p>Welcome to my website. I'm Gabe, machine learning researcher at OpenAI.</p>
      <!-- <p>PhD student at UC Davis</p>
      -->
      <p>Tail</p>`;
    const t = htmlToText(html);
    expect(t).toBe("About Welcome to my website. I'm Gabe, machine learning researcher at OpenAI. Tail");
    // 주석 안의 스크립트·스타일도 주석과 함께 걷힌다 · 닫히지 않은 주석은 끝까지(브라우저와 같다)
    expect(htmlToText("<p>A</p><!-- <script>x()</script> <style>.y{}</style> --><p>B</p><!-- never closed <p>C</p>")).toBe("A B");
  });
});

describe("decodeBody — BOM → 헤더 charset → <meta charset> → UTF-8(2026-11-24)", () => {
  const utf16le = (s: string, bom = true) => {
    const out = new Uint8Array((bom ? 2 : 0) + s.length * 2);
    if (bom) { out[0] = 0xff; out[1] = 0xfe; }
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[(bom ? 2 : 0) + i * 2] = c & 0xff; out[(bom ? 2 : 0) + i * 2 + 1] = c >> 8; }
    return out;
  };
  const utf16be = (s: string) => {
    const out = new Uint8Array(2 + s.length * 2);
    out[0] = 0xfe; out[1] = 0xff;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[2 + i * 2] = c >> 8; out[3 + i * 2] = c & 0xff; }
    return out;
  };
  const html = '<html><head><meta http-equiv=Content-Type content="text/html; charset=unicode"></head><body><p>I am a Professor of Computer Science Division at University of California, Berkeley</p></body></html>';

  it("🔴 UTF-16LE + BOM이 charset 없는 text/html로 와도 글자가 선다(people.eecs.berkeley.edu/~istoica/ — Word로 만든 페이지) · BOM 글자는 떼어 낸다", () => {
    const s = decodeBody(utf16le(html), "text/html");
    expect(s.startsWith("<html>")).toBe(true);
    expect(htmlToText(s)).toBe("I am a Professor of Computer Science Division at University of California, Berkeley");
  });
  it("UTF-16BE + BOM · UTF-8 + BOM · BOM이 헤더 charset보다 먼저(브라우저와 같다)", () => {
    expect(decodeBody(utf16be("<p>Café</p>"), "text/html")).toBe("<p>Café</p>");
    expect(decodeBody(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("<p>Café</p>")]), "text/html; charset=iso-8859-1")).toBe("<p>Café</p>");
    expect(decodeBody(utf16le("<p>Uni X</p>"), "text/html; charset=utf-8")).toBe("<p>Uni X</p>");
  });
  it("BOM이 없으면 옛 순서 그대로 — 헤더 charset · <meta charset> · UTF-8", () => {
    expect(decodeBody(new Uint8Array([0x43, 0x61, 0x66, 0xe9]), "text/html; charset=iso-8859-1")).toBe("Café");
    expect(decodeBody(new Uint8Array([...new TextEncoder().encode('<meta charset="iso-8859-1">'), 0xe9]), "text/html")).toBe('<meta charset="iso-8859-1">é');
    expect(decodeBody(new TextEncoder().encode("<p>Café</p>"), "")).toBe("<p>Café</p>");
  });
});

describe("fetchPageText — 관문·리다이렉트·형식·상한(실 네트워크 0 — fetch 스텁)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const page = (status: number, body: string, headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" }) =>
    new Response(status >= 300 && status < 400 ? null : body, { status, headers });

  it("2xx HTML → 글 · 최종 주소 · 이름 밝힌 UA · 홉마다 관문", async () => {
    const seen: { url: string; ua: string | null }[] = [];
    vi.stubGlobal("fetch", async (u: string, init: RequestInit) => {
      seen.push({ url: u, ua: new Headers(init.headers).get("user-agent") });
      if (u === "https://me.example/") return page(301, "", { location: "/about" });
      return page(200, "<p>I am at <b>Uni X</b>.</p>");
    });
    expect(await fetchPageText("https://me.example/")).toEqual({ ok: true, url: "https://me.example/about", text: "I am at Uni X ." });
    expect(seen).toEqual([{ url: "https://me.example/", ua: HTTP_CHECK_USER_AGENT }, { url: "https://me.example/about", ua: HTTP_CHECK_USER_AGENT }]);
  });
  it("관문 밖(사설 주소로 넘김 포함)은 요청하지 않는다 · 4xx·PDF·이미지·시간 초과는 사람 말 사유", async () => {
    const fetchSpy = vi.fn(async (u: string) => {
      if (u === "https://hop.example/") return page(302, "", { location: "http://127.0.0.1/admin" });
      if (u === "https://forbidden.example/") return page(403, "nope");
      if (u === "https://paper.example/x.pdf") return page(200, "%PDF", { "content-type": "application/pdf" });
      if (u === "https://img.example/a.png") return page(200, "png", { "content-type": "image/png" });
      const e = new Error("timeout"); e.name = "TimeoutError"; throw e;
    });
    vi.stubGlobal("fetch", fetchSpy);
    expect(await fetchPageText("http://localhost:3000/")).toEqual({ ok: false, reason: "공개 웹 주소가 아니라 열지 않음" });
    expect(await fetchPageText("https://hop.example/")).toEqual({ ok: false, reason: "공개 웹 주소가 아니라 열지 않음" });
    expect(await fetchPageText("https://forbidden.example/")).toEqual({ ok: false, reason: "페이지를 열지 못함(HTTP 403)" });
    expect(await fetchPageText("https://paper.example/x.pdf")).toEqual({ ok: false, reason: "PDF라 문장을 확인하지 못함" });
    expect(await fetchPageText("https://img.example/a.png")).toEqual({ ok: false, reason: "읽을 수 없는 형식(image/png)" });
    expect(await fetchPageText("https://slow.example/")).toEqual({ ok: false, reason: "페이지를 열지 못함(시간 초과)" });
    expect(fetchSpy.mock.calls.map((c) => c[0])).not.toContain("http://localhost:3000/");
    expect(fetchSpy.mock.calls.map((c) => c[0])).not.toContain("http://127.0.0.1/admin");
  });
  it("본문은 상한까지만 · 평문은 그대로 · 헤더 charset을 따른다", async () => {
    vi.stubGlobal("fetch", async (u: string) => {
      if (u === "https://big.example/") return page(200, `<p>${"a ".repeat(PAGE_TEXT_MAX_BYTES)}</p><p>tail marker</p>`);
      if (u === "https://plain.example/") return page(200, "Jane\n  at  Uni X", { "content-type": "text/plain" });
      return new Response(new Uint8Array([0x43, 0x61, 0x66, 0xe9]), { status: 200, headers: { "content-type": "text/html; charset=iso-8859-1" } });
    });
    const big = await fetchPageText("https://big.example/");
    expect(big.ok && big.text.includes("tail marker")).toBe(false);
    expect(await fetchPageText("https://plain.example/")).toEqual({ ok: true, url: "https://plain.example/", text: "Jane at Uni X" });
    expect(await fetchPageText("https://latin.example/")).toEqual({ ok: true, url: "https://latin.example/", text: "Café" });
  });
  it("🔴 UTF-16LE 바이트(BOM · charset 없는 text/html)도 글로 펴서 돌려준다 — 저자 현 소속 확인이 그 문장을 찾는다", async () => {
    const src = "<html><body><p>I am a Professor of Computer Science Division at University of California, Berkeley</p></body></html>";
    const bytes = new Uint8Array(2 + src.length * 2);
    bytes[0] = 0xff; bytes[1] = 0xfe;
    for (let i = 0; i < src.length; i++) { bytes[2 + i * 2] = src.charCodeAt(i) & 0xff; bytes[3 + i * 2] = src.charCodeAt(i) >> 8; }
    vi.stubGlobal("fetch", async () => new Response(bytes, { status: 200, headers: { "content-type": "text/html" } }));
    expect(await fetchPageText("https://people.example.edu/~stoica/")).toEqual({
      ok: true, url: "https://people.example.edu/~stoica/", text: "I am a Professor of Computer Science Division at University of California, Berkeley",
    });
  });
});
