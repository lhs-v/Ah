/**
 * URL 생사 실측 — 검증기 공용 조각. 저자 스펙 §10 "defaultHttpCheck 공용 승격(E3 이월)": E-Task 3이
 * "둘째 검증기가 실제로 쓰게 되면 그때 공용 자리로"라고 남긴 그 결정을, 저자 검증기의 links 실측
 * (src/verify/author/apply.ts — T5, benchmark/apply.ts measureLinks 동형)이 둘째 소비자가 되어 집행한다.
 * 본문은 benchmark/factory.ts에서 이사했고, factory.ts는 재수출로 옛 import 경로를 살린다.
 *
 * SSRF 관문(2026-10-04 LLM 검증 잡 최종 리뷰): 실측할 URL은 LLM이 낸 것이다(벤치마크 links·저자 links·출처 근거 URL) — 프롬프트 주입이나
 * 환각이 사내망·로컬 서비스(데몬·dev 서버·DB 관리 화면·NAS·클라우드 메타데이터 169.254.169.254)를 찌르게 두지 않는다. isPublicHttpUrl을
 * 통과한 URL만 요청하고, 리다이렉트도 손으로 따라가며 **매 홉** 같은 관문을 지난다(공개 URL이 사설 주소로 넘기는 우회 차단). 관문 밖은
 * 요청하지 않고 "죽은 URL"(false)로 본다. 한 벌이라 벤치마크·저자·출처 검증기가 모두 지난다(러너 closeVerifierDeps의 기본값).
 * 남은 틈: 공개 이름이 DNS에서 사설 주소로 풀리는 경우(DNS 재바인딩)는 문자열로 못 가린다 — 개인 서재 데몬의 위협 모델에서는 수용.
 */

/** URL 실측 타임아웃(검증 라인 스펙 §4 "짧은 타임아웃" — 1종 실보강의 수동 curl 검수 감각·플랜 8초 확정). 홉마다 따로 센다. */
export const HTTP_CHECK_TIMEOUT_MS = 8_000;
/** 손으로 따라가는 리다이렉트 상한(fetch 기본 follow의 20보다 작게 — 학술 사이트의 DOI → 출판사 → 로그인 벽이 3~4홉). */
export const HTTP_CHECK_MAX_REDIRECTS = 5;

/** IPv4 점 표기(URL이 10진·16진·축약 꼴을 이미 점 4개로 정규화한다) → 네 수. 아니면 null. */
function ipv4Parts(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

/** 사설·루프백·링크 로컬·미지정·공유(CGNAT — Tailscale 등 사설 오버레이망) IPv4(0/8 · 10/8 · 100.64/10 · 127/8 · 169.254/16 · 172.16/12 ·
 *  192.168/16). */
function isPrivateIpv4([a, b]: number[]): boolean {
  return a === 0 || a === 10 || (a === 100 && b >= 64 && b <= 127) || a === 127 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** 사내·가정망 이름 접미(mDNS .local · RFC 8375 .home.arpa · 관례 .internal·.lan·.localdomain) — 공개 DNS에 없는 이름이다. */
const PRIVATE_NAME_SUFFIXES = [".local", ".internal", ".lan", ".home.arpa", ".localdomain"];

/** IPv6 리터럴(대괄호를 뗀 것 — URL이 소문자·압축 꼴로 정규화한다)이 막을 주소인가: 미지정(::)·루프백(::1)·고유 로컬(fc00::/7)·
 *  링크 로컬(fe80::/10)·사설/루프백을 가리키는 IPv4 매핑(::ffff:a.b.c.d — URL은 ::ffff:7f00:1 꼴로 적는다). */
function isBlockedIpv6(h: string): boolean {
  if (h === "::" || h === "::1") return true;
  const head = h.split(":")[0];
  if (/^f[cd][0-9a-f]{0,2}$/.test(head) && head.length === 4) return true; // fc00::/7
  if (/^fe[89ab][0-9a-f]$/.test(head)) return true; // fe80::/10
  const mapped = /^::ffff:(?:([0-9a-f]{1,4}):([0-9a-f]{1,4})|(\d+\.\d+\.\d+\.\d+))$/.exec(h);
  if (mapped) {
    const v4 = mapped[3] != null ? ipv4Parts(mapped[3])
      : [parseInt(mapped[1], 16) >> 8, parseInt(mapped[1], 16) & 255, parseInt(mapped[2], 16) >> 8, parseInt(mapped[2], 16) & 255];
    return v4 == null || isPrivateIpv4(v4);
  }
  return false;
}

/**
 * 실측해도 되는 URL인가 — **순수**(import 0 — 출처 파서 src/verify/venue/parse.ts도 답의 URL을 이것으로 미리 거른다). http/https만 ·
 * 호스트가 localhost·*.localhost·점 없는 단일 라벨(`http://nas/` — 사내 이름 풀이)·사설 이름 접미(PRIVATE_NAME_SUFFIXES)·사설/루프백/
 * 링크 로컬/미지정/CGNAT IPv4(0.*·10.*·100.64~127.*·127.*·169.254.*·172.16~31.*·192.168.*)·IPv6 루프백·미지정·fc00::/7·fe80::/10
 * (사설 IPv4 매핑 포함)이 아니다. 형식이 틀린 URL·자격 증명(user:pass@)이 붙은 URL도 거부한다(근거 페이지에 자격 증명이 붙을 까닭이
 * 없다). 포트는 보지 않는다 — 벤치마크·저자 검증기의 비표준 포트 홈페이지·리더보드 링크가 "죽은 URL"로 버려지지 않게(호스트 판정이 관문).
 */
export function isPublicHttpUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username !== "" || u.password !== "") return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "" || host === "localhost" || host.endsWith(".localhost")) return false;
  if (host.startsWith("[")) return !isBlockedIpv6(host.slice(1, -1));
  const v4 = ipv4Parts(host);
  if (v4 != null) return !isPrivateIpv4(v4);
  if (!host.includes(".")) return false; // 단일 라벨 — 공개 이름이 아니다
  return !PRIVATE_NAME_SUFFIXES.some((s) => host.endsWith(s));
}

/**
 * URL 생사 실측의 실전 조립(VerifierDeps.httpCheck의 기본값 — 러너 run-verify가 닫아 넘긴다). Node 전역
 * fetch + AbortSignal.timeout. 리다이렉트는 redirect:"manual"로 받아 HTTP_CHECK_MAX_REDIRECTS홉까지 손으로 따라가며 홉마다
 * isPublicHttpUrl을 다시 본다(머리 주석 SSRF 관문). 최종 응답이 2xx면 true — 3xx가 최종으로 남는 경우(Location 없는 3xx)도
 * 통과다(스펙 §4 "2xx/3xx만 통과"). 홉 상한을 넘기면 false. body는 즉시 닫는다(판독은 생사뿐 — 응답 본문에 연결을 잡아 두지
 * 않는다). **던지지 않는 계약**(타임아웃·네트워크 오류·관문 밖은 false) — apply는 이 계약을 전제로 예외를 안 잡는다(스펙 §4 "실패한
 * 항목만 버린다"). UA 없는 Node fetch라 봇 차단성 403으로 산 링크가 버려질 수 있다(V-Task 5 T6 메모 — 수동 SQL 구제 수용 · 출처
 * 검증기는 재시도로 다룬다).
 */
export async function defaultHttpCheck(url: string): Promise<boolean> {
  try {
    let current = url;
    for (let hop = 0; hop <= HTTP_CHECK_MAX_REDIRECTS; hop++) {
      if (!isPublicHttpUrl(current)) return false; // 관문 밖 — 요청하지 않는다
      const res = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
      });
      res.body?.cancel().catch(() => {});
      const location = res.status >= 300 && res.status < 400 ? res.headers?.get("location") : null;
      if (location) {
        current = new URL(location, current).toString(); // 상대 Location은 지금 URL 기준
        continue;
      }
      return res.status >= 200 && res.status < 400;
    }
    return false; // 홉 상한 초과
  } catch {
    return false; // 던지지 않는 계약 — 타임아웃(TimeoutError)·DNS·연결 거부·깨진 Location 전부 "죽은 URL"로 착지
  }
}
