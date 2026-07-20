# 카드 스포트라이트·클릭 점화 전환 설계 — Card Spotlight & Ignite

> 계보 지도에만 있던 "점화 카드 항목 호버 → 그 논문 어디 있는지 스포트라이트"를 다른 지도 모드로 열고,
> "카드 항목 클릭 → 그 논문으로 점화 전환 + 카메라 이동"을 추가한다. 2026-07-20 브레인스토밍 확정.
>
> 설계 근거: 아키텍처 설계 패널(3안 생성 → 적대적 교차심사 → 합성). minimal 안 채택,
> extensible·datamodel 안의 fire 재구조화는 "존재하지 않는 저자 관계를 위해 방향성 코드 11+곳을
> 휘젓는 과설계"로 반려. 상세는 §설계 판정.

## 문제 (실측)

세 증상이 하나의 뿌리에서 나온다.

1. **호버 스포트라이트가 계보 전용.** 점화 후 뜨는 카드 행에 마우스를 올리면 그 논문이 지도의
   어디 있는지 강조(노드 확대+흰 링, 자기↔그 노드 간선 승격)되는데, 이게 계보(geneology) 모드에서만
   작동한다. 원인은 `graph3-client.tsx:2809`의 게이트 한 줄:
   `onHoverItem={mode === "geneology" ? (id) => { cardHoverRef.current = id; } : undefined}`.
   **소비처(노드/간선 렌더)는 이미 모드-무관**이다. 콜백 주입만 계보로 잠겨 있다.
2. **카드 항목 클릭이 무반응.** `RelationRow`(lineage-card.tsx:94)에 `onClick`이 없다. 호버만 있다.
3. **파편화.** ⓐ 호버는 게이트 하드코딩, ⓑ 카드는 이중구조(LineageCard 컴포넌트 vs venue 인라인 JSX),
   ⓒ fire 계산에 `type==="cites" && tier==="load"`(1270)와 역할 `anc`/`desc`가 하드코딩.

## 목표

- 카드 호버 스포트라이트를 **전 모드**에서 노드 강조로 켠다.
- 카드 항목 클릭 → **그 논문으로 점화 전환 + 카메라 이동**(계보 카드에서).
- 미래에 연결 종류가 인용이 아니어도(저자/기관 등) **깨지지 않을 이음매**를 남긴다 — 단, 이음매는
  함수 이름 하나(`fireEdges`)로 최소화한다.

## 비목표 (이번 범위 밖 — YAGNI)

패널 심사가 "존재하지 않는 저자 데이터를 위한 상상 스키마"로 반려한 것들. 저자 링크가 실물
데이터로 들어오고 실사용 판정이 난 뒤에 그 모양을 보고 결정한다.

- `RelationStrategy`/`RelationProvider` 인터페이스 — **인터페이스조차 지금 안 만든다.**
- fire shape 재구조화(`fields[]`/`arms[]`) — anc/desc는 방향성 불변식이라 재구조화 회귀 위험만 크다.
- `ItemRow` 공통 카드 컴포넌트 — 통일 대상이 LineageCard 하나뿐. 두 번째 소비처 생기면 그때.
- `ROLE_HUE` 역할색 레지스트리 / `C` 색 상수 export·이주 — `C`를 module-private로 둔다.
- **venue 카드(출처 카드) 대표작 클릭 점화 전환** — 계보 카드로 먼저 써보고 유용하면 그때. 지금은
  `<a href="/papers/id">` 링크 유지(항해 가능하므로 파손 아님).
- **비계보 모드의 간선 승격** — 노드 강조만. 간선 승격은 인용 쌍(cites/load)에서만 자연 발동.
  별도 게이팅 코드 없이 데이터가 그렇게 만든다(확정 사항).

## 절대 조건 (사용자 확정 + 프로젝트 관례)

1. **이중화 금지.** 같은 산식을 두 곳에서 재현하지 않는다. 점화 간선 필터·카메라 이동·호버 상태는
   각각 단일 출처를 갖는다(§단일 출처).
2. **기존 무손상.** 계보 점화(anc/desc 색·시대 띠·나선·애니 위상)에 회귀 0. fire shape·필드명·소비처
   전부 불변. `fireEdges` 도입은 필터 표현식 한 줄의 이름을 뽑는 것뿐, 반환 결과는 동일하다.
3. **미래 이음매는 이름 하나.** `fireEdges(links)` 함수가 "미래 확장은 여기서 시작한다"는 표지.
   그 이상 추상화 금지(과설계 = 사용자가 명시적으로 경계).

## 설계 판정 (왜 minimal 뼈대인가)

패널 3안 적대적 심사 결과:

- **extensible(확장성 우선) — 반려.** "lineageChain은 link-type 무관 BFS라 fireEdges만 넓히면
  소비처 무수정 확장" 주장이 코드와 배치된다. `view3.ts:76`이 내부에서 `if (l.type !== "cites" ||
  !l.directed) continue;`로 하드필터한다 — 저자 링크는 fireEdges가 반환해도 조용히 버려진다.
  약속한 이음매가 실제로 미래를 열지 못한다.
- **datamodel(데이터모델 우선) — 조건부.** anc/desc가 **부하를 지는 불변식**임을 놓쳤다: 애니메이션이
  조상·후손을 시간으로 대립시키고(T_ANC=0.15 < T_DESC=0.35), 시대 띠·노드 링을 방향별 패스로 그리고,
  나선 잉크 방향을 인용 source→target에서 유도하고, 카드가 `dir:'cites'|'citedBy'`를 잎까지 관통한다.
  대칭·무시간 공저 "peer arm"은 before/after가 없어 캔버스·카드가 결국 새 분기를 요구한다.
- **minimal(최소침습 우선) — 채택.** 지금 원하는 동작을 최소 변경으로 달성하고, 확장 이음매를
  `fireEdges` 하나로 좁힌다. 나머지 변경은 전부 기존 기능의 이중화 제거 리팩터.

## 아키텍처 (변경 5개)

### 1. `fireEdges(links)` — 점화 간선 필터의 단일 출처

`src/graph/view3.ts`에 순수함수 추가. `src/graph/view3.test.ts`에 단위 테스트 동반.

```typescript
// 점화 사슬이 타는 간선 집합의 단일 출처. 현재는 load cites 뿐.
// 미래에 저자/기관 관계가 G2Link로 물리화되면 여기 필터를 넓힌다. 단 그때는
// lineageChain 내부도 여전히 cites/directed를 필터하므로(view3.ts:76) 그 분기도
// 함께 일반화해야 한다 — 지금은 만들지 않는다(YAGNI). 이 함수는 "필터의 이름"을 뽑아둘 뿐.
export function fireEdges(links: Link3[]): Link3[] {
  return links.filter((l) => l.type === "cites" && l.tier === "load");
}
```

`fire` useMemo(graph3-client.tsx:1270)의 `graph.links.filter((l) => l.type === "cites" &&
l.tier === "load")`를 `fireEdges(graph.links)`로 교체. 반환 결과 동일 → 시각 회귀 0.

**테스트:** load cites만 통과, nominal cites·concept·semantic·wiki·stub 제외를 고정.

### 2. `centerOnNode(node)` — 카메라 이동의 단일 출처

`graph3-client.tsx` 내부 useCallback. focus 딥링크 useEffect(1374~1383)의 좌표 폴링 +
`centerAt`/`zoom` 블록을 추출한다. `arrive`/`fallIn` 부수효과는 useEffect에 남기고 추출 경계는
"좌표 대기 + centerAt/zoom"으로 좁게.

```typescript
const centerOnNode = useCallback((node: { id: string; x?: number; y?: number }) => {
  let attempts = 0;
  const poll = setInterval(() => {
    if (node.x != null && node.y != null) {
      clearInterval(poll);
      fgRef.current?.centerAt(node.x, node.y, 800);
      fgRef.current?.zoom(1.5, 800);
    } else if (++attempts >= 10) clearInterval(poll);
  }, 200);
  return () => clearInterval(poll);
}, []);
```

focus useEffect는 자기 폴링 블록을 `centerOnNode(node)` 호출로 대체. 딥링크 진입 동작 불변(수동 검증).

### 3. `igniteById(id)` — 점화의 단일 진입점

```typescript
const igniteById = useCallback((id: string) => {
  const n = graph.nodes.find((x) => x.id === id) as (G2Node & { x?: number; y?: number }) | undefined;
  if (!n) return;
  setSelected(n);
  setVenueSelKey(null);   // onNodeClick(2613)·2661과 동일한 상호배타 불변식
  if (mode !== "venue") centerOnNode(n); // venue는 카메라 고정(산재 조망 — 631행 "centerAt 없음")
}, [graph, mode, centerOnNode]);
```

노드 클릭(setSelected+setVenueSelKey)과 카드 클릭이 같은 시멘틱을 공유. 스텁은 graph.nodes에서
정상 조회되지만 카드 항목은 실물 논문 id만 담으므로 실무상 문제 없음(방어적으로 조회 실패 시 no-op).

**venue 모드 카메라 예외(사용자 확정 07-20):** venue 모드에서도 별을 클릭하면 계보 카드가 뜨고
그 카드 행 클릭이 igniteById를 탄다. 그러나 venue는 "공간 군집이 아닌 산재 속성 — 섹터·centerAt
없음"(graph3-client.tsx:631)인 스트림 전체 조망 모드다. 카드 클릭이 카메라를 특정 별로 확대 이동하면
조망이 깨지므로, **venue에서는 점화 전환(setSelected)만 하고 centerOnNode는 건너뛴다.** 클릭 자체는
venue에서도 유효(카드 내용이 그 논문으로 전환) — 카메라만 고정.

### 4. 호버 게이트 개방 + 클릭 배선 (graph3-client.tsx:2809)

```tsx
onHoverItem={(id) => { cardHoverRef.current = id; }}   // mode 조건 삭제 → 전 모드
onSelectItem={igniteById}
```

소비처(nodeCanvasObject 2484~2490 노드 확대+링, linkCanvasObject 2387~2403 간선 승격)는 이미
모드-무관. 이 한 줄로 계보·actor·concept·cluster 전 모드에서 호버 노드 강조가 켜진다.
**간선 승격(isSpotPair)은 self↔spot 사이 cites/load 간선이 있을 때만 발동** → 비계보 모드는
노드 강조만 나타남(확정 동작). 저자 링크 없는 지금도 충돌 없음.

### 5. `LineageCard` 행 클릭 배선 (lineage-card.tsx)

`RelationRow`(94)의 `<li>`에 클릭 핸들러와 pointer 커서 추가:

```tsx
onClick={onSelectItem ? () => onSelectItem(it.id) : undefined}
```

prop 배선: `RelationRow` → `DirectionSection` → `LineageCard`에 `onSelectItem?: (id: string) => void`
추가. 명목 인용 섹션(332 근처)도 같은 콜백 전달(호버와 동형).

## 단일 출처 (이중화·파편화 회피 명시)

| 관심사 | 단일 출처 | 흩어질 뻔한 곳 |
|---|---|---|
| 점화 간선 필터 | `fireEdges(links)` (view3.ts) | fire useMemo(1270) + 미래 linkCanvasObject 판정 |
| 카메라 이동 | `centerOnNode` (graph3-client) | focus 폴링(1374~1383) + 카드 클릭 폴링 |
| 호버 스포트라이트 | `cardHoverRef` + 게이트 1줄 | 카드가 무엇이든 "행 호버 → cardHoverRef.current=id" 하나 |
| 점화 진입 | `igniteById` | onNodeClick + 카드 클릭 |
| 역할색 | `C` (module-private 유지) | export/이주하면 오히려 색 정의를 흔듦 |

## 실행 순서 (각 태스크 독립 검증)

1. **`fireEdges` 순수함수 + 단위 테스트.** 그린 확인 후 1270줄 교체, 시각 회귀 없음 확인.
2. **`centerOnNode` 추출 + focus useEffect 이관.** `/graph?focus=<id>` 딥링크가 이전과 동일하게
   중앙 이동(arrive 낙하 포함)하는지 수동 확인. (카드 미배선이어도 focus 경로로 독립 검증.)
3. **`igniteById` + LineageCard `onSelectItem` 배선.** 계보 카드 행 클릭 → 그 논문 점화 전환 +
   카메라 이동. venueSelKey 해제 확인.
4. **호버 게이트 1줄 개방.** actor/concept/cluster에서 카드 행 호버 시 노드 강조가 켜지는지 확인.
   간선 승격은 인용 쌍에서만 나타남을 관찰.

태스크 1이 완전 순수(TDD 정석). 2~4는 수동 스모크 단위. 각 태스크는 이전 것 없이도 부분 그린.

## 테스트 전략

- **`fireEdges`**: view3.test.ts에 순수 단위 테스트(포함/제외 케이스 고정). 회귀 방어의 핵심.
- **`centerOnNode`/`igniteById`**: setInterval·fgRef 부수효과 의존이라 단위 테스트 부적합. 수동 스모크로
  검증(focus 딥링크, 카드 클릭).
- **기존 회귀**: `npm test` 전체(현재 857) 그린 유지. 특히 view3 관련 테스트 무변.
- **시각 회귀**: 계보 점화(색·나선·시대 띠·애니)가 태스크 1·2 후 동일함을 dev에서 육안 확인.
