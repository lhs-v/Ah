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
 *
 * 본문 읽기(fetchPageText · htmlToText — 2026-11-16 저자 현 소속 출처): 같은 관문·홉·타임아웃으로 근거 페이지의 **글**을 받는다. 생사가 아니라
 * "그 페이지에 그 문장이 있나"가 필요한 자리(src/verify/author/affiliation-source.ts)의 몫이다.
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

// ── 근거 페이지 본문 읽기(2026-11-16 저자 현 소속 출처 — 저자 스펙 §16) ─────────────────────────────────────────
// 생사(defaultHttpCheck)가 아니라 **본문**이 필요한 자리: 저자 검증기가 낸 현 소속의 출처 페이지에 인용 문장이 실제로 있는지(src/verify/author/
// affiliation-source.ts) — 검증기 apply(데몬)와 인박스 "출처 넣기"(웹 — 사람이 응답을 기다린다)가 같은 함수를 지난다. 관문·홉·홉당 타임아웃은
// defaultHttpCheck와 한 벌이고, 다른 것은 셋: 이름을 밝힌 UA(봇 차단성 403을 줄인다 — fetch-pdf·conferences 관례) · 본문 상한 · 형식 판독.

/** 근거 페이지를 받을 때의 UA(src/ingest/fetch-pdf.ts와 같은 이름). 생사 실측(defaultHttpCheck)은 옛 동작 그대로 UA 없이 둔다. */
export const HTTP_CHECK_USER_AGENT = "paper-wiki/1.0 (personal research tool)";
/** 근거 페이지 본문 상한(바이트) — 넘는 뒤쪽은 읽지 않는다(소속 문장은 앞쪽에 있다 · 큰 페이지에 연결을 잡아 두지 않는다). */
export const PAGE_TEXT_MAX_BYTES = 2_000_000;

/** 받은 페이지 — ok면 최종 주소(리다이렉트 뒤)와 사람이 읽는 글(태그·스크립트를 걷고 공백을 고른 것). 실패면 사람 말 사유. */
export type PageText = { ok: true; url: string; text: string } | { ok: false; reason: string };

/** 흔한 이름 붙은 문자 참조(나머지 이름은 공백으로 — 비교는 글자·숫자만 본다). */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", middot: "·", bull: "•",
  copy: "©", reg: "®", trade: "™", shy: "",
  aacute: "á", agrave: "à", acirc: "â", auml: "ä", atilde: "ã", aring: "å", eacute: "é", egrave: "è", ecirc: "ê", euml: "ë",
  iacute: "í", igrave: "ì", icirc: "î", iuml: "ï", oacute: "ó", ograve: "ò", ocirc: "ô", ouml: "ö", otilde: "õ", oslash: "ø",
  uacute: "ú", ugrave: "ù", ucirc: "û", uuml: "ü", ntilde: "ñ", ccedil: "ç", szlig: "ß", yacute: "ý",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", Ntilde: "Ñ", Ccedil: "Ç",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    }
    return NAMED_ENTITIES[ref] ?? NAMED_ENTITIES[ref.toLowerCase()] ?? " ";
  });
}

/**
 * 주석·스크립트·스타일·SVG·템플릿을 **앞에서부터 한 번에** 고른다 — 먼저 시작한 것이 이긴다(브라우저와 같다). 따로 차례로 걷으면 스크립트 안의
 * `<!--`(옛 페이지가 스크립트를 숨기던 관례 — 닫는 `-->` 없이 `</script>`로 끝난다)를 주석 시작으로 읽어 다음 `-->`까지 본문을 통째로 삼킨다
 * (2026-11-24 gabgoh.github.io: "I'm Gabe, machine learning researcher at OpenAI."가 사라져 "페이지에 그 문장도 기관 이름도 없음").
 */
const HIDDEN_BLOCK = /<!--[\s\S]*?(?:-->|$)|<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<(style|svg|template)\b[^>]*>[\s\S]*?<\/\3\s*>/gi;

/**
 * HTML → 사람이 읽는 글(순수). 실행 스크립트·스타일·SVG·템플릿·주석은 버리고, 데이터 스크립트(type에 json — JSON-LD·__NEXT_DATA__)의 글은
 * 남긴다(자바스크립트로 그리는 페이지는 본문이 비어도 그 안에 글이 있곤 하다). 설명 메타(description·og:description·twitter:description·
 * og:title)의 content를 앞에 싣는다. 태그는 공백으로 바꿔(이웃 요소의 낱말이 붙지 않게) 문자 참조를 풀고 공백을 하나로 고른다.
 */
export function htmlToText(html: string): string {
  const metas: string[] = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\b(?:name|property)\s*=\s*["']?(?:description|og:description|twitter:description|og:title)\b/i.test(tag)) continue;
    const c = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (c) metas.push(c[1] ?? c[2] ?? "");
  }
  const body = html
    .replace(HIDDEN_BLOCK, (_m, attrs: string | undefined, inner: string | undefined) =>
      (attrs != null && /type\s*=\s*["']?[^"'\s>]*json/i.test(attrs) ? ` ${inner ?? ""} ` : " "))
    .replace(/<\/?[a-z][^>]*>/gi, " ");
  return decodeEntities([...metas, body].join(" ")).replace(/\s+/g, " ").trim();
}

/** 본문을 상한까지만 읽는다(넘으면 거기서 끊고 연결을 닫는다). */
async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (res.body == null) return new Uint8Array(await res.arrayBuffer()).slice(0, max);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < max) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(Math.min(total, max));
  let at = 0;
  for (const c of chunks) {
    if (at >= out.length) break;
    const part = c.subarray(0, out.length - at);
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** 바이트 순서 표시(BOM) → 인코딩. 있으면 헤더·메타보다 먼저다(WHATWG 인코딩 판독 순서 — 브라우저도 BOM을 먼저 본다). */
function bomEncoding(bytes: Uint8Array): "utf-8" | "utf-16le" | "utf-16be" | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return null;
}

/**
 * 글자 인코딩 — BOM → 응답 헤더 charset → 앞쪽 <meta charset> → UTF-8. 모르는 이름이면 UTF-8. BOM이 먼저인 까닭(2026-11-24): Word로 만든
 * 홈페이지는 UTF-16LE + BOM인데 `text/html`(charset 없음)로 오고, 그 메타는 UTF-16이라 latin1 머리에서 읽히지 않는다 — UTF-8로 풀면 글자가
 * 깨져 "페이지에서 그 문장을 찾지 못함"이 된다(people.eecs.berkeley.edu/~istoica/). BOM 글자는 TextDecoder가 떼어 낸다.
 */
export function decodeBody(bytes: Uint8Array, contentType: string): string {
  const bom = bomEncoding(bytes);
  if (bom != null) return new TextDecoder(bom).decode(bytes);
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const label = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1] ?? /<meta\b[^>]*charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/**
 * 근거 페이지를 받아 글로 돌려준다 — **던지지 않는 계약**(실패는 { ok:false, reason } — 사람 말 한 줄). 관문·리다이렉트·홉당 타임아웃은
 * defaultHttpCheck와 같다(홉마다 isPublicHttpUrl · HTTP_CHECK_MAX_REDIRECTS · HTTP_CHECK_TIMEOUT_MS — 타임아웃은 본문 읽기까지 덮는다).
 * 2xx만 받는다. PDF는 읽지 않는다(소속 문장을 확인할 수 없다 — 프롬프트가 HTML 판을 내라고 한다). HTML·XHTML·XML·평문만 읽고(형식 헤더가
 * 없으면 HTML로 본다), 본문은 PAGE_TEXT_MAX_BYTES까지.
 */
export async function fetchPageText(url: string): Promise<PageText> {
  try {
    let current = url;
    for (let hop = 0; hop <= HTTP_CHECK_MAX_REDIRECTS; hop++) {
      if (!isPublicHttpUrl(current)) return { ok: false, reason: "공개 웹 주소가 아니라 열지 않음" };
      const res = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
        headers: { "user-agent": HTTP_CHECK_USER_AGENT, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1" },
      });
      const location = res.status >= 300 && res.status < 400 ? res.headers?.get("location") : null;
      if (location) {
        res.body?.cancel().catch(() => {});
        current = new URL(location, current).toString();
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        res.body?.cancel().catch(() => {});
        return { ok: false, reason: `페이지를 열지 못함(HTTP ${res.status})` };
      }
      const type = (res.headers?.get("content-type") ?? "").toLowerCase();
      if (type.includes("pdf")) {
        res.body?.cancel().catch(() => {});
        return { ok: false, reason: "PDF라 문장을 확인하지 못함" };
      }
      if (type !== "" && !/html|xml|text\/plain/.test(type)) {
        res.body?.cancel().catch(() => {});
        return { ok: false, reason: `읽을 수 없는 형식(${type.split(";")[0].trim()})` };
      }
      const raw = decodeBody(await readCapped(res, PAGE_TEXT_MAX_BYTES), type);
      const text = type.includes("text/plain") ? raw.replace(/\s+/g, " ").trim() : htmlToText(raw);
      return { ok: true, url: current, text };
    }
    return { ok: false, reason: "넘겨주기(리다이렉트)가 너무 많음" };
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "페이지를 열지 못함(시간 초과)" : "페이지를 열지 못함(연결 실패)" };
  }
}
