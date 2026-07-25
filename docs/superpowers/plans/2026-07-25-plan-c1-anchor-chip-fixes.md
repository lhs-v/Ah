# C-1: 앵커 표시 수리 + 허브 칩 구분 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** 4갈래 진단(워크플로 실측)에서 확정된 결함 수리 — ①요약 앵커 밑줄 누락 ②앵커 색 식별 불가 ③칩 page 잘림 ④허브 칩 Area/Task/Concept 미구분.

**Architecture:** 전부 **표시층 수리**(데이터 변경 0·마이그레이션 0). 앵커 색은 렌더 시 계산되므로 팔레트 교체에 백필 불요. 칩은 기존 관용구 재사용(library/tasks의 "색점+Area명", 제안 탭의 대문자 섹션 헤더) — 새 문법·새 --token 금지.

**Tech Stack:** Vitest(`createTestDb` 불요 — 순수 함수·컴포넌트) · 브라우저 실측(dev 3000 가동 중·Youtu id `93a67c0a-6a75-45f9-9dcd-651f92c536c7`). 커밋 BOM-safe(.git/CM+첫바이트+`git commit -F`), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1 (①): 요약 앵커를 PDF 오버레이에 배선
**결함:** `flattenNoteAnchors`(src/notes/anchor-color.ts:62-64)가 `for (const {key} of NOTE_SECTIONS)`만 돌아 `_summary`(SUMMARY_KEY)를 통째로 누락. page.tsx:190이 유일 생산자라 요약 앵커가 오버레이 입력에 없음 → 밑줄 0개(칩은 note-view가 별도 렌더라 5개 보임 = 사용자 증상).
**Files:** `src/notes/anchor-color.ts` · `src/app/papers/[id]/note-view.tsx` · `tests/notes/anchor-color.test.ts`

- [ ] **Step 1 — 실패 테스트.** `tests/notes/anchor-color.test.ts`에 추가(기존 flattenNoteAnchors 3케이스·`emptySections()` 헬퍼 관례 따름):
```typescript
it("_summary 앵커도 평탄화에 포함된다(PDF 밑줄 배선·요약 밑줄 누락 실사고)", () => {
  const s = emptySections();
  (s as Record<string, unknown>)["_summary"] = { md: "요약문", anchors: [{ quote: "sum quote", page: 1, verified: true, match: "exact", yRatio: 0.12 }] };
  s.principles = { md: "p", status: "ok", anchors: [{ quote: "prin quote", page: 2, verified: true, match: "exact", yRatio: 0.5 }] };
  const out = flattenNoteAnchors(s);
  expect(out).toHaveLength(2);
  const sum = out.find((a) => a.sectionKey === "_summary");
  expect(sum).toBeDefined();
  expect(sum!.color).toBe(anchorSectionColor("_summary" as never)); // 요약색
});
it("md가 빈 구 노트의 _summary는 포함하지 않는다(하위호환·note-view가 안 그리는 것과 일치)", () => {
  const s = emptySections();
  (s as Record<string, unknown>)["_summary"] = { md: "", anchors: [{ quote: "q", page: 1, verified: true, match: "exact" }] };
  expect(flattenNoteAnchors(s)).toHaveLength(0);
});
```
- [ ] **Step 2 — 실패 확인.**
- [ ] **Step 3 — 구현.** anchor-color.ts:
  - `ReaderAnchor.sectionKey` 타입을 `NoteSectionKey | typeof SUMMARY_KEY`로 넓힘(:56).
  - 필터·push 로직을 내부 헬퍼로 추출해 중복 제거하고, **`getNoteSummary(sections)`가 non-null일 때만** 요약 패스를 먼저 push(게이트를 getNoteSummary로 두는 게 중요 — md 빈 노트에서 note-view는 요약 블록을 안 그리는데 밑줄만 생겨 역점프 목적지가 없어지는 불일치 차단):
```typescript
export function flattenNoteAnchors(sections: NoteSections): ReaderAnchor[] {
  const out: ReaderAnchor[] = [];
  const push = (key: NoteSectionKey | typeof SUMMARY_KEY, anchors: NoteAnchor[]) => {
    for (const a of anchors) {
      const match = a.match ?? (a.verified ? "exact" : "none");
      if (match === "none" || a.page == null) continue;
      out.push({ quote: a.quote, page: a.page, yRatio: a.yRatio ?? 0, match, sectionKey: key, color: anchorSectionColor(key) });
    }
  };
  // 리드 요약(_summary)은 NOTE_SECTIONS 순회 대상이 아니므로 별도 패스(types.ts:48 규약) — note-view와 동일 게이트.
  const summary = getNoteSummary(sections);
  if (summary) push(SUMMARY_KEY, summary.anchors);
  for (const { key } of NOTE_SECTIONS) { const sec = sections[key]; if (sec) push(key, sec.anchors); }
  return out;
}
```
  (기존 필터 조건·ReaderAnchor 필드 구성은 현재 코드를 읽어 그대로 보존할 것.)
- [ ] **Step 4 — 역점프 목적지.** `note-view.tsx`의 요약 블록 div(대략 :40, `borderLeft` 있는 블록)에 `id={noteSectionElementId(SUMMARY_KEY)}`와 `scrollMarginTop: 12`를 추가(다른 섹션과 동형). 없으면 새로 생긴 요약 밑줄 클릭이 무반응.
- [ ] **Step 5 — 통과 + tsc.**
- [ ] **Step 6 — Commit** `fix: C-1① 요약 앵커 PDF 밑줄 배선(flattenNoteAnchors _summary 누락)·역점프 목적지 id`.

---

## Task 2 (②): 앵커 팔레트 색 식별성 확보
**결함:** 손으로 적은 상수 테이블이 의도("hue 겹치지 않게") 미달. 실측 ΔE2000: `_summary`↔`principles` 4.98 · `background`↔`use_cases` **4.60(최악)** · `framework`↔`flow` 5.02. 밑줄 밴드는 알파 0.24로 흰 배경에 합성돼 ΔE가 1.4~2.5로 붕괴(식별 한계 이하). 기존 테스트는 **hex 문자열 유일성만** 검사해 못 잡음.
**Files:** `src/notes/anchor-color.ts` · `tests/notes/anchor-color.test.ts`

- [ ] **Step 1 — 실패 테스트(색차 계약).** hue 각도 기반 최소 거리 계약을 못박는다(ΔE 계산기 도입은 과하므로 hue+명도 근사로 충분):
```typescript
// 12키(11섹션+_summary) 색은 hue가 최소 MIN_HUE_GAP 이상 벌어져야 한다 — 밑줄은 알파 0.24로
// 합성돼 색차가 크게 줄기 때문(실측: hue 4.9°면 합성 후 식별 불가). 문자열 유일성만으로는 불충분.
const MIN_HUE_GAP = 22;
function hueOf(hex: string): number { /* hex → HSL hue(0~360) 순수 계산 */ }
it("앵커 12색은 hue가 22° 이상 벌어진다(밑줄 알파 합성 후에도 식별 가능)", () => {
  const keys = [...NOTE_SECTIONS.map((s) => s.key), SUMMARY_KEY];
  const hues = keys.map((k) => ({ k, h: hueOf(anchorSectionColor(k as never)) })).sort((a, b) => a.h - b.h);
  for (let i = 1; i < hues.length; i++) {
    const gap = hues[i].h - hues[i - 1].h;
    expect(gap, `${hues[i - 1].k} ↔ ${hues[i].k} hue gap`).toBeGreaterThanOrEqual(MIN_HUE_GAP);
  }
  // 원형 경계(마지막↔첫)도 확인
  expect(360 - hues[hues.length - 1].h + hues[0].h).toBeGreaterThanOrEqual(MIN_HUE_GAP);
});
```
- [ ] **Step 2 — 실패 확인**(현재 4.9°·5.1°·9.6° 쌍들이 걸림).
- [ ] **Step 3 — 구현.** `ANCHOR_SECTION_COLOR` 11색 + `SUMMARY_COLOR`를 **hue 12등분(≈30° 간격)**으로 재배치. 제약:
  - 채도·명도는 현재 톤(파스텔·어두운 배경에서도 보이는 중간 명도)을 유지 — 톤 급변 금지.
  - **앱 토큰과 충돌 회피**: `--link #6f9dff`·`--accent-gold #ffd166`·`--warn-soft #b89968`·하이라이트 4색(globals.css 확인)과 hue가 최소 15° 이상 벌어지게. (near 앵커는 이미 파선+warn 계열로 구분되므로 색만으로 near/exact를 구분할 필요는 없다.)
  - 요약은 리드 블록 accent 바에도 쓰이므로(note-view) 눈에 띄는 hue 하나를 배정.
  - 배정표를 주석으로 남겨 다음 사람이 hue 순서를 알 수 있게.
- [ ] **Step 4 — 통과 확인**(신규 hue 계약 + 기존 유일성·SUMMARY 특례 테스트 전부).
- [ ] **Step 5 — 브라우저 육안 확인.** Youtu 논문 개요 탭에서 섹션별 칩 색이 서로 구분되는지, PDF 밑줄이 색으로 구분되는지 확인(스크린샷 불가하면 `javascript_tool`로 마크의 `border-bottom-color` 분포를 수집해 distinct 개수 보고).
- [ ] **Step 6 — Commit** `fix: C-1② 앵커 팔레트 hue 균등 재배치 + 색차 계약 테스트(식별 불가 3쌍 해소)`.

---

## Task 3 (③): 칩 page 잘림 수리
**결함:** `note-anchor-chips.tsx:46`이 인용·페이지를 **한 문자열**로 이어 붙이고 버튼이 `maxWidth:340 + nowrap + textOverflow:ellipsis`라, 넘치면 **끝에 있는 `· p.N`이 잘려** "…"만 남는다(실측 20/50). 인용문을 49자로 JS 절단해 폭이 320px 경계에 몰려 글리프 폭에 따라 무작위로 갈림.
**Files:** `src/app/papers/[id]/note-anchor-chips.tsx`

- [ ] **Step 1 — 구현.** 라벨을 3노드로 분리해 **페이지는 절대 잘리지 않게**:
  - 버튼: `display:"inline-flex", alignItems:"center", gap:4, maxWidth:340, overflow:"hidden"`.
  - 접두(`↳`·near `≈`)와 페이지(`· p.N`): 각각 `<span style={{flex:"0 0 auto"}}>` — 수축·말줄임 제외.
  - 인용문만: `<span style={{minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}>`. **`minWidth:0` 필수**(flex 자식 기본 min-width:auto라 안 줄어듦).
  - `a.quote.slice(0,49)` JS 절단 제거(CSS가 알아서 줄임 — 넓은 화면에서 인용이 더 보이고 경계 몰림 재발 방지).
  - page null·match none일 때의 기존 표현(회색·↳ 없음·클릭 불가)은 **그대로 보존**.
- [ ] **Step 2 — 브라우저 실측 검증.** Youtu 개요 탭에서 `javascript_tool`로 각 칩의 `· p.` 텍스트가 실제 페인트 영역 안에 있는지 측정(Range 우변 < 콘텐츠 우변). **수정 전 20/50 → 수정 후 0/50**을 확인해 보고. 콘솔 에러 0.
- [ ] **Step 3 — Commit** `fix: C-1③ 앵커 칩 page 잘림 — 페이지·접두를 비수축 노드로 분리(실측 20/50→0)`.

---

## Task 4 (④): 허브 칩 Area/Task/Concept 구분
**결함:** ⓐ Area 칩이 없고 7px 색점으로만 암시 ⓑ 그 색점이 논문 Area가 아니라 **task별 Area**라 한 논문에 3색(서재는 primary 하나로 논문당 1개 → **허브·서재 불일치**) ⓒ task↔concept 구분이 색점 유무·글자색뿐 ⓓ concept `.limit(3)`으로 7개 중 4개가 예고 없이 숨음.
**Files:** `src/app/papers/[id]/paper-hub-data.ts` · `src/app/papers/[id]/page.tsx`

- [ ] **Step 1 — 데이터.** `paper-hub-data.ts`:
  - taskChips select에 `myAreas.name`·`myAreas.slug` 추가(이미 leftJoin 되어 있음) → `PaperTaskChip`에 `areaName`·`areaSlug` 필드.
  - **논문 Area 1개**를 primary task 행에서 도출해 반환(`paperArea: {name, slug, hue} | null`) — 서재(`library/page.tsx`)와 동일 원천·MISC_AREA 폴백. **새 쿼리 추가 금지**(기존 조인 재사용).
  - conceptChips `.limit(3)` → `.limit(4)` + `conceptTotal: number`(전체 개수) 반환.
  - 정렬을 `source` 우선으로: task는 `desc(isPrimary), source(cwc→note_auto), name`, concept은 `source(cwc→note_auto), name`(출처 뒤섞임 해소·결정론 유지).
- [ ] **Step 2 — 렌더.** `page.tsx` 칩 줄(대략 227-270):
  - **맨 앞 Area 리드 칩 1개**: 7px 색점 + Area명 텍스트 + `href="/tasks?area={slug}"`(딥링크 기존). library의 "색점+Area명" 관용구 복사.
  - **task 칩의 개별 색점 제거**, 단 **그 task의 Area가 논문 Area와 다를 때만 색점 유지**(교차분야 신호). 미매핑 task는 색점 없이 `title="분야 미매핑"`.
  - **그룹 구분자**: Area↔Task, Task↔Concept 사이에 얇은 세로줄(`width:1, background:var(--border), alignSelf:"stretch", margin:"0 2px"`).
  - concept 뒤에 숨김이 있으면 **`+K` 칩**(개요 탭으로 링크 or 툴팁으로 전체 목록) — 정직 표기.
  - 접근성: 색점 `aria-hidden` 유지 + 각 칩에 `title`/`aria-label`("언어모델 분야"·"개념")로 색 의존 제거. `padding "2px 9px"`→`"6px 10px"`(높이 ≈32px)·컨테이너 `gap:8`.
  - **provenance(note_auto/cwc)는 칩에 표시하지 않는다** — 정체성 줄이 감사 표면이 되면 안 되고(제안 탭·/inbox가 그 역할), 색 채널을 더 오염시킴. `title` 툴팁 한 마디만 허용.
- [ ] **Step 3 — 브라우저 검수.** Youtu 논문: Area 리드 칩 1개(언어모델)·task 6(교차 2개만 색점)·concept 4+`+3`·구분자 2개·콘솔 에러 0. `javascript_tool`로 구조 확인.
- [ ] **Step 4 — Commit** `feat: C-1④ 허브 칩 Area 리드 칩·그룹 구분자·교차분야 색점·concept +K(허브·서재 Area 일치)`.

---

## Task 5: 전제 정리 + 통합 + 병합
- [ ] **Step 1 — my_areas hue 정합(전제).** DB의 `my_areas` '언어모델' hue가 `#5b8cff`인데 이는 `--link`(globals.css:21)와 동일 — 코드 시드는 `#6f9dff`(classify/my-areas.ts:24, G-2b)인데 DB 미갱신. `seedMyAreas`가 conflict 시 hue를 갱신하므로 **재실행**하거나 psql로 갱신. 안 하면 Area 리드 칩 색점이 링크색과 같아 Task 4의 색 채널이 무의미. 실행 후 실제 값 확인 보고.
- [ ] **Step 2:** `npm test` + `npx tsc --noEmit` 클린.
- [ ] **Step 3:** master 병합(--no-ff)·브랜치 삭제. 스펙 §9에 C-1 기록(4결함 원인·수리·실측).

## Self-Review 메모
- ①③은 **표시 배선 결함**(데이터 정상) — 백필·재생성 불요. ②는 렌더 시 색 계산이라 마이그레이션 불요. ④는 조인 필드 추가만.
- **파편화 방지**: 새 테이블·새 색 토큰·새 칩 문법 0. library/tasks/제안탭의 기존 관용구를 복사. Area 원천을 서재와 통일해 **오히려 기존 불일치를 해소**.
- 잔여(별건·기록만): verify-anchors의 fullText 폴백 시 page=null(칩 회색·클릭 불가·밑줄 없음) — 이 논문은 0건이라 우선순위 낮음. 하이라이트 4색↔앵커색 근접(ΔE 7~11)은 Task 2의 토큰 회피 제약으로 일부 완화.
