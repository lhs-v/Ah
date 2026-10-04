// 저자 스펙 §10 "defaultHttpCheck 공용 승격(E3 이월)" — 둘째 소비자(저자 검증기 links 실측, T5)가 생겨
// benchmark/factory.ts에서 src/verify/http-check.ts로 이사. 계약(2xx/3xx·던지지 않음·GET·redirect·8초)은
// tests/verify/run-verify.test.ts의 기존 describe가 **옛 경로(benchmark/factory 재수출)로** 증명한다. 여기는 이사 사실(새 자리가
// 원본이고 옛 경로는 같은 함수 객체 — 두 벌이면 타임아웃·판독 규칙 드리프트)과 SSRF 관문(2026-10-04 LLM 검증 잡 최종 리뷰)을 핀한다.
// 실 네트워크 0 — global fetch 스텁.
import { describe, it, expect, vi, afterEach } from "vitest";
import { defaultHttpCheck, HTTP_CHECK_MAX_REDIRECTS, HTTP_CHECK_TIMEOUT_MS, isPublicHttpUrl } from "@/verify/http-check";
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
