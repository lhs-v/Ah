"use client";

// 엔티티 지도 카드(엔티티 지도 T8 · 스펙 §4) — 선택 노드 카드와 "그 외 N" 목록 카드. CardShell 조립(lineage-card와 같은 셸).
//   머리(종류·이름·엔티티 페이지 링크) → 숫자(편수·분수, load 유입·유출, 자기 인용, 활동 연도) → 앵커 막대 → 인용 상위 5(방향) →
//   이동(근거 두 줄)/공저 상위 5 → 논문 목록(연도순·링크) → 상위 기관 펼치기/접기(전역 토글).
//   숫자는 EntityNode(전체 기간) 값이다. 상위 목록은 연도 범위 안 근거 수로 다시 센다(rangeStats — 지도 선과 같은 규칙).
//   앵커 막대는 부모가 넘기는 share(범위가 좁으면 범위 안 비율 — 지도 노드 색과 같은 값)를 그린다.
//   행 클릭 = 그 노드 선택(onSelect). 선택은 URL에 남기지 않는다(일시 상태). 맨 아래 = 포커스 뷰 버튼(onEgo, E3).

import type React from "react";
import type { EntityEdge, EntityMap, EntityNode, Lens, MoveEvidence } from "@/entity-map/types";
import { CARD_TOP } from "@/entity-map/vocab";
import { cmpStr } from "@/lib/cmp";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { currentPathWithQuery, withFrom } from "@/app/nav-back";
import { CARD, CardHead, CardRow, CardSection, CardShell, SigChip, clamp2 } from "./card-shell";
import { edgeKey, rangeStats } from "./entity-map-ui";
import { LENS_LABEL } from "./entity-map-legend";
import { BTN } from "./panel-style";
import { FS, FS_BADGE } from "@/app/home/home-scale";

type Row = { edge: EntityEdge; otherId: string; other: string; out: boolean; n: number };

const pct = (s: number) => Math.round(s * 100);
const spanText = (span: [number, number] | null) =>
  span == null ? "연도 없음" : span[0] === span[1] ? `${span[0]}` : `${span[0]}–${span[1]}`;
const entityHref = (n: EntityNode) => `/${n.kind === "institution" ? "institutions" : "authors"}/${n.slug}`;

function hueOf(map: EntityMap, node: EntityNode): string {
  return node.dominant == null ? RESIDUAL_HUE : (map.anchors[node.dominant]?.hue ?? RESIDUAL_HUE);
}

/** 이 노드에 닿는 kind 엣지 — 범위 안 근거 수 desc → 상대 이름(코드유닛) → 나가는 쪽 먼저, 상위 CARD_TOP. */
function topRows(node: EntityNode, map: EntityMap, kind: EntityEdge["kind"], countOf: (e: EntityEdge) => number): Row[] {
  const nameOf = new Map(map.nodes.map((n) => [n.id, n.name] as const));
  const rows: Row[] = [];
  for (const e of map.edges) {
    if (e.kind !== kind) continue;
    const out = e.source === node.id;
    if (!out && e.target !== node.id) continue;
    const n = countOf(e);
    if (n <= 0) continue;
    const otherId = out ? e.target : e.source;
    rows.push({ edge: e, otherId, other: nameOf.get(otherId) ?? otherId, out, n });
  }
  rows.sort((a, b) => b.n - a.n || cmpStr(a.other, b.other) || Number(b.out) - Number(a.out));
  return rows.slice(0, CARD_TOP);
}

/** 이동 근거 두 줄 — evidence(범위 안만) 연도순 앞 둘. "이름 · 논문 제목", paper null이면 "이름 · 현재 소속"(3차 판정). */
function movementEvidence(e: EntityEdge, map: EntityMap, inRange: (pid: string | null) => boolean): string[] {
  const rows: MoveEvidence[] = [];
  for (const x of e.evidence) if ("authorName" in x && inRange(x.paper)) rows.push(x);
  const yearOfRow = (x: MoveEvidence) => (x.paper == null ? 9999 : (map.papers[x.paper]?.year ?? 9999));
  rows.sort((a, b) =>
    yearOfRow(a) - yearOfRow(b) || cmpStr(a.paper ?? "", b.paper ?? "") || cmpStr(a.authorSlug, b.authorSlug));
  return rows.slice(0, 2).map((x) =>
    `${x.authorName} · ${x.paper == null ? "현재 소속" : (map.papers[x.paper]?.title ?? x.paper)}`);
}

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div>
      <div style={{ fontSize: FS_BADGE, color: CARD.muted }}>{label}</div>
      <div style={{ fontSize: FS[1], fontWeight: 600 }}>{value}</div>
      {sub != null && <div style={{ fontSize: FS_BADGE, color: CARD.muted }}>{sub}</div>}
    </div>
  );
}

function Empty() {
  return <div style={{ fontSize: FS_BADGE, color: CARD.muted }}>없음</div>;
}

/** 앵커 막대 — share(앵커 비율)를 앵커 색 구간으로(RGB 혼합 없음, 범례 색과 1:1). 전부 잔여면 회색 한 줄. */
function AnchorBar({ share, map }: { share: number[]; map: EntityMap }) {
  if (share.length === 0) {
    return (
      <div>
        <div style={{ height: 8, borderRadius: 4, background: RESIDUAL_HUE }} />
        <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginTop: 4 }}>앵커 없음 — 전부 잔여</div>
      </div>
    );
  }
  const parts = share.map((s, i) => ({ s, i })).filter((x) => x.s > 0);
  return (
    <div>
      <div style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden" }}>
        {parts.map(({ s, i }) => (
          <span key={i} style={{ flex: `0 0 ${pct(s)}%`, background: map.anchors[i]?.hue ?? RESIDUAL_HUE }} />
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", fontSize: FS_BADGE, marginTop: 4 }}>
        {parts.map(({ s, i }) => (
          <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: map.anchors[i]?.hue ?? RESIDUAL_HUE }} />
            {`${map.anchors[i]?.name ?? ""} ${pct(s)}%`}
          </span>
        ))}
      </div>
    </div>
  );
}

export function EntityMapCard({ node, map, range, share, onSelect, onClose, onToggleCollapse, ego, onEgo }: {
  node: EntityNode; map: EntityMap; range: [number, number]; share: number[];
  onSelect(id: string): void; onClose(): void; onToggleCollapse(): void;
  /** 이 노드가 지금 포커스 뷰 중심인가(버튼 문구) · 버튼 = 진입/해제 토글 */
  ego: boolean; onEgo(): void;
}): React.JSX.Element {
  const full = range[0] <= map.years.min && range[1] >= map.years.max;
  const stats = full ? null : rangeStats(map, range);
  const countOf = (e: EntityEdge) => (stats ? (stats.countByEdge.get(edgeKey(e)) ?? 0) : e.count);
  const yearOf = (pid: string) => map.papers[pid]?.year ?? null;
  const inRange = (pid: string | null) => {
    if (full) return true;
    if (pid == null) return false; // 현재 소속 이동 근거 — 연도가 없어 좁힌 범위 밖
    const y = yearOf(pid);
    return y != null && y >= range[0] && y <= range[1];
  };
  const from = currentPathWithQuery("/graph?mode=entity");
  const kindLabel = LENS_LABEL[node.kind];
  const cites = topRows(node, map, "cite", countOf);
  const dottedKind: EntityEdge["kind"] = node.kind === "institution" ? "move" : "coauthor";
  const dotted = topRows(node, map, dottedKind, countOf);
  const paperIds = [...node.paperIds].sort((a, b) => {
    const ya = yearOf(a);
    const yb = yearOf(b);
    if (ya !== yb) return ya == null ? 1 : yb == null ? -1 : ya - yb;
    return cmpStr(a, b);
  });
  const inRangeCount = node.paperIds.filter(inRange).length;

  return (
    <CardShell stripHue={hueOf(map, node)} onClose={onClose}>
      <CardHead
        kindLabel={kindLabel}
        title={node.name}
        meta={
          <>
            <a href={withFrom(entityHref(node), from)} style={{ color: CARD.teal, textDecoration: "none" }}>{`${kindLabel} 페이지 →`}</a>
            {node.medianYear != null ? ` · 중앙값 ${node.medianYear}년` : ""}
          </>
        }
      />

      <CardSection label="숫자">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
          {/* 산하를 접어 받은 기관(family.ts)은 계열 전체 distinct 편수 — 자기 링크 수를 아래 줄에 함께(사람 보기 카드와 같은 두 수) */}
          <Stat
            label={node.directPapers != null ? "계열 전체 편수" : "편수"}
            value={node.papers}
            sub={`${node.directPapers != null ? `직접 ${node.directPapers} · ` : ""}분수 ${node.fractional.toFixed(1)}`}
          />
          <Stat label="load 유입" value={node.inLoad} />
          <Stat label="load 유출" value={node.outLoad} />
        </div>
        <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginTop: 6 }}>{`자기 인용 ${node.selfCites} · 활동 ${spanText(node.span)}`}</div>
        {!full && (
          <div style={{ fontSize: FS_BADGE, color: CARD.neutral, marginTop: 2 }}>{`범위 ${range[0]}–${range[1]} 안 ${inRangeCount}편`}</div>
        )}
      </CardSection>

      <CardSection label={full ? "앵커 분포" : "앵커 분포 · 범위 안"}>
        <AnchorBar share={share} map={map} />
      </CardSection>

      <CardSection label={`인용 흐름 상위 ${CARD_TOP}`} aside="load">
        {cites.length === 0 ? <Empty /> : cites.map((r) => (
          <CardRow
            key={edgeKey(r.edge)}
            dir={r.out ? "→" : "←"}
            dirColor={r.out ? CARD.gold : CARD.teal}
            title={r.other}
            insight={r.out ? `${node.name}이(가) ${r.other}을(를) 인용` : `${r.other}이(가) ${node.name}을(를) 인용`}
            signals={<SigChip on>{`${r.n}편`}</SigChip>}
            onClick={() => onSelect(r.otherId)}
          />
        ))}
      </CardSection>

      <CardSection label={`${node.kind === "institution" ? "이동" : "공저"} 상위 ${CARD_TOP}`}>
        {dotted.length === 0 ? <Empty /> : dotted.map((r) =>
          node.kind === "institution" ? (
            <CardRow
              key={edgeKey(r.edge)}
              dir={r.out ? "→" : "←"}
              dirColor={r.out ? CARD.gold : CARD.teal}
              title={r.other}
              insight={r.out ? `${node.name}에서 ${r.other}(으)로 이동` : `${r.other}에서 ${node.name}(으)로 이동`}
              signals={
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <SigChip on>{`${r.n}건`}</SigChip>
                  {movementEvidence(r.edge, map, inRange).map((line, i) => (
                    <span key={i} style={{ fontSize: FS_BADGE, color: CARD.muted, ...clamp2 }}>{line}</span>
                  ))}
                </div>
              }
              onClick={() => onSelect(r.otherId)}
            />
          ) : (
            <CardRow
              key={edgeKey(r.edge)}
              dir="공저"
              title={r.other}
              signals={<SigChip on>{`${r.n}편`}</SigChip>}
              onClick={() => onSelect(r.otherId)}
            />
          ),
        )}
      </CardSection>

      <CardSection label={`논문 ${node.paperIds.length}편`} aside="연도순">
        {paperIds.map((pid) => {
          const p = map.papers[pid];
          return (
            <div
              key={pid}
              style={{
                display: "flex", gap: 8, alignItems: "baseline", padding: "5px 0",
                borderTop: `1px solid ${CARD.rowBorder}`, opacity: inRange(pid) ? 1 : 0.45, // 0.45 = graph3 컨트롤 비활성 불투명도 사본
              }}
            >
              <span style={{ flex: "0 0 34px", fontSize: FS_BADGE, color: CARD.muted }}>{p?.year ?? "—"}</span>
              <a
                href={withFrom(`/papers/${pid}`, from)}
                title={p?.title ?? pid}
                style={{ flex: 1, minWidth: 0, fontSize: FS[0], color: "inherit", textDecoration: "none", ...clamp2 }}
              >
                {p?.title ?? pid}
              </a>
            </div>
          );
        })}
      </CardSection>

      {node.kind === "institution" && (
        <CardSection>
          <button onClick={onToggleCollapse} style={{ ...BTN, width: "100%" }}>
            {map.collapsed ? "상위 기관 펼치기" : "상위 기관으로 접기"}
          </button>
          <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginTop: 4 }}>전역 토글 — 모든 기관에 적용</div>
        </CardSection>
      )}
      {/* ego 포커스 뷰(E3) — 이 노드를 화면 가운데에, 이웃을 동심원에. 이미 중심이면 해제(원래 배치로). */}
      <CardSection>
        <button onClick={onEgo} style={{ ...BTN, width: "100%" }}>{ego ? "포커스 해제" : "이 노드 중심으로"}</button>
      </CardSection>
    </CardShell>
  );
}

export function OthersCard({ others, lens, onClose }: {
  others: EntityMap["others"]; lens: Lens; onClose(): void;
}): React.JSX.Element {
  // 전체 목록(상한 없음 — 2차 판정). 순서는 서버가 정한 편수 desc → 이름 asc 그대로. 행 = 엔티티 페이지 링크.
  const from = currentPathWithQuery("/graph?mode=entity");
  const base = lens === "institution" ? "/institutions" : "/authors";
  return (
    <CardShell stripHue={RESIDUAL_HUE} onClose={onClose}>
      <CardHead kindLabel={LENS_LABEL[lens]} title={`그 외 ${others.count}`} meta={`문턱 미만 — 지도에 노드로 그리지 않은 ${LENS_LABEL[lens]}`} />
      <CardSection label="전체 목록" aside="편수순">
        {others.list.length === 0 ? <Empty /> : others.list.map((s) => (
          <div
            key={s.slug}
            style={{ display: "flex", gap: 8, alignItems: "baseline", padding: "5px 0", borderTop: `1px solid ${CARD.rowBorder}` }}
          >
            <a
              href={withFrom(`${base}/${s.slug}`, from)}
              title={s.name}
              style={{ flex: 1, minWidth: 0, fontSize: FS[0], color: "inherit", textDecoration: "none", ...clamp2 }}
            >
              {s.name}
            </a>
            <SigChip on>{`${s.papers}편`}</SigChip>
          </div>
        ))}
        <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginTop: 6 }}>문턱을 낮추면 지도에 나타납니다</div>
      </CardSection>
    </CardShell>
  );
}
