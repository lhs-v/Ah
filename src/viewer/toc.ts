// 목차 순수 로직 — PDF 아웃라인 평탄화 + 번호 제목 휴리스틱.
// 참조 구현 C:\Claude\Pdfreader\js\features\toc.js(buildFromOutline·buildHeuristic)의 로직
// 시멘틱을 TS로 포팅. 외부 의존 0(순수 TS) — dest→위치 해석은 소비자(reader-rails)가 async
// resolver로 주입(pdfjs getDestination/getPageIndex는 DOM/문서 레벨이라 이 모듈 밖).
//
// 참조 구현과 의도적으로 다른 지점:
//  1) dest 해석 위임: 참조 buildFromOutline은 App.resolveDest를 내부 호출했다. 여기선
//     pageIndexOf(dest) 콜백을 주입받아(async) 순수·테스트 가능하게 한다.
//  2) 휴리스틱 입력: 참조 buildHeuristic은 textmap.items + hasEOL로 줄을 재구성했다. TextItem엔
//     hasEOL이 없으므로(textmap.ts §의도적 차이) 소비자가 페이지별 줄 배열({page, lines})을
//     이미 만들어 넘긴다 — 줄 재구성 책임 분리. 번호 정규식·문장조각 배제·depth(점 개수)는 동일.
//  3) 본문 대비 글자 크기 비교(참조 median*1.02) 생략: 줄 텍스트만으론 글자 높이를 알 수 없다.
//     대신 참조가 병행하던 정규식·꼬리문자·길이 필터로 오탐을 억제(제목은 번호+대문자 시작 +
//     문장부호로 안 끝남). 실용상 논문 절 제목은 이 필터로 충분히 분리된다.

export type OutlineItem = {
  title?: string;
  dest?: string | unknown[] | null;
  items?: OutlineItem[];
};

/** 목차 항목. page는 위치 해석 실패 시 null(항목은 유지 — 참조는 pageNum null 허용). */
export type TocItem = {
  title: string;
  page: number | null;
  yRatio?: number;
  depth: number;
};

/** dest → 페이지·yRatio 해석기(비동기). 실패 시 null. */
export type DestResolver = (
  dest: string | unknown[] | null | undefined,
) => Promise<{ page: number; yRatio: number } | null>;

/** pdfjs 아웃라인을 평탄화한다(참조 buildFromOutline의 walk 동형 — level<3 → depth 0..2).
 *  dest는 resolver로 페이지·yRatio를 얻는다(해석 실패 시 page=null·yRatio=0). */
export async function outlineToToc(
  outline: OutlineItem[],
  pageIndexOf: DestResolver,
): Promise<TocItem[]> {
  const flat: TocItem[] = [];
  async function walk(items: OutlineItem[], depth: number): Promise<void> {
    for (const it of items) {
      const loc = it.dest != null ? await pageIndexOf(it.dest) : null;
      flat.push({
        title: it.title || "(제목 없음)",
        page: loc?.page ?? null,
        yRatio: loc?.yRatio ?? 0,
        depth,
      });
      // 참조 buildFromOutline: level<3 일 때만 자식 탐색 → depth 0,1,2까지.
      if (it.items?.length && depth < 2) await walk(it.items, depth + 1);
    }
  }
  await walk(outline, 0);
  return flat;
}

// "1 Introduction", "3.2 Attention …" 형태의 번호 제목(참조 buildHeuristic 정규식 동형).
// 캡처: [1]=번호(1~2자리·서브번호 0~2단계), [2]=대문자/한글 시작 제목(2~70자).
const HEADING_RE = /^(\d{1,2}(?:\.\d{1,2}){0,2})\.?\s+([A-Z가-힣][^]{2,70})$/;

/** 페이지별 줄 배열에서 번호 제목을 뽑는다(참조 buildHeuristic 시멘틱).
 *  문장 조각(끝이 .;:, )은 배제, depth는 번호의 점 개수(참조 level 동형). */
export function headingHeuristic(pageTexts: { page: number; lines: string[] }[]): TocItem[] {
  const out: TocItem[] = [];
  for (const { page, lines } of pageTexts) {
    for (const raw of lines) {
      const line = raw.trim();
      const m = HEADING_RE.exec(line);
      if (!m) continue;
      if (/[.;:,]$/.test(line)) continue; // 문장 조각 배제(참조 동형)
      const depth = (m[1].match(/\./g) || []).length;
      out.push({ title: `${m[1]} ${m[2].trim()}`, page, depth });
    }
  }
  return out;
}
