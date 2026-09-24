/**
 * 앵커 묶음 0053(스펙 §2) — 어휘·팔레트·잔여 라벨 핀 + anchors 표 왕복 + 구 인박스 kind 정리.
 *
 * 어휘를 핀하는 이유: 문턱·여유·겹침·τ는 §1 탐침으로 잰 값이다. 범례의 편수와 지도의 색이 **같은 숫자**를 봐야
 * 한다(한 벌: src/anchors/vocab.ts). 팔레트를 리터럴로 핀하는 이유는 "새 색 발명 금지"다(구 my-areas HUE·view3
 * LANE_HUE 6색을 그대로 옮김). 원천 파일은 T9에서 사라지므로 비교 대상을 import하지 않고 값을 따로 적는다.
 * 잔여 라벨을 핀하는 이유: 도넛·범례·칩·궤적·저자 절·/tasks가 같은 이름·같은 키를 봐야 버킷이 둘로 갈라지지
 * 않는다(구 MISC_AREA가 G-1에서 막은 결함). 키는 anchorId 자리에 들어가는 "residual" 하나다(R17·R23).
 * 순수성(import 0)을 보는 이유: schema.ts가 vocab.ts를 상대 경로로 읽고(drizzle-kit은 @/를 못 푼다 — src/jobs/ids.ts
 * 전례), "use client" 범례·토글·지도가 둘 다 읽는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  ANCHOR_KINDS, ANCHOR_MAX, ANCHOR_THRESHOLD, AMBIGUOUS_MARGIN, OVERLAP_WARN,
  DEF_PRIOR_WEIGHT, CLUSTER_TAU, RESIDUAL_RADIUS, PROPOSAL_LIMIT,
} from "@/anchors/vocab";
import { ANCHOR_HUES, RESIDUAL_ANCHOR, RESIDUAL_HUE, anchorLabelOf, hueForPosition } from "@/anchors/palette";

describe("앵커 어휘(src/anchors/vocab.ts)", () => {
  it("상수 한 벌 — 스펙 §2·§3 값 그대로", () => {
    expect([...ANCHOR_KINDS]).toEqual(["method", "task"]);
    expect({ ANCHOR_MAX, ANCHOR_THRESHOLD, AMBIGUOUS_MARGIN, OVERLAP_WARN, DEF_PRIOR_WEIGHT, CLUSTER_TAU, RESIDUAL_RADIUS, PROPOSAL_LIMIT })
      .toEqual({ ANCHOR_MAX: 6, ANCHOR_THRESHOLD: 0.2, AMBIGUOUS_MARGIN: 0.05, OVERLAP_WARN: 0.8, DEF_PRIOR_WEIGHT: 3, CLUSTER_TAU: 0.15, RESIDUAL_RADIUS: 1.15, PROPOSAL_LIMIT: 3 });
  });

  it("vocab.ts·palette.ts는 import가 0개다(drizzle-kit·클라 번들 양쪽이 읽는다)", () => {
    for (const f of ["vocab.ts", "palette.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), "src", "anchors", f), "utf8");
      expect(src).not.toMatch(/^\s*import\s/m);
      expect(src).not.toMatch(/\brequire\(/);
    }
  });
});

describe("앵커 팔레트(src/anchors/palette.ts)", () => {
  it("6색 = 구 HUE/LANE_HUE 순서(lm·vision·generative·rl-agents·multimodal·foundations) · 잔여 회색", () => {
    expect([...ANCHOR_HUES]).toEqual(["#6f9dff", "#5ecb8a", "#f2994a", "#b07cff", "#e07aa8", "#8a9bb5"]);
    expect(ANCHOR_HUES).toHaveLength(ANCHOR_MAX); // 앵커 상한과 색 수가 같아야 6번째 앵커도 제 색을 받는다
    expect(RESIDUAL_HUE).toBe("#6b7280");
    expect(ANCHOR_HUES).not.toContain(RESIDUAL_HUE);
  });

  it("hueForPosition — 0..5는 순서대로, 범위 밖·비정수는 잔여 회색(색을 지어내지 않는다)", () => {
    expect([0, 1, 2, 3, 4, 5].map(hueForPosition)).toEqual([...ANCHOR_HUES]);
    for (const bad of [-1, 6, 99, 1.5, Number.NaN]) expect(hueForPosition(bad)).toBe(RESIDUAL_HUE);
  });

  it("RESIDUAL_ANCHOR — 키·slug residual · 이름 잔여 · 색 RESIDUAL_HUE(소비처 폴백의 단일 원천)", () => {
    expect(RESIDUAL_ANCHOR).toEqual({ key: "residual", slug: "residual", name: "잔여", hue: RESIDUAL_HUE });
  });

  it("anchorLabelOf — 소속은 key = anchorId, 잔여·이름 없음은 RESIDUAL_ANCHOR(anchorId null)", () => {
    const residual = { key: "residual", anchorId: null, slug: "residual", name: "잔여", hue: RESIDUAL_HUE };
    expect(anchorLabelOf({ anchorId: null, slug: null, name: null, hue: RESIDUAL_HUE, residual: true })).toEqual(residual);
    expect(anchorLabelOf({ anchorId: "a1", slug: "rl", name: "RL", hue: hueForPosition(0), residual: false }))
      .toEqual({ key: "a1", anchorId: "a1", slug: "rl", name: "RL", hue: hueForPosition(0) });
    // residual 표지가 이기면 이름·id가 있어도 잔여다 — 로더 구현이 1순위 id를 실어도 버킷이 갈라지지 않는다.
    expect(anchorLabelOf({ anchorId: "a1", slug: "rl", name: "RL", hue: "#000000", residual: true })).toEqual(residual);
    // 이름이 비어 있으면(방어) 잔여로 접는다 — 이름 없는 버킷을 만들지 않는다.
    expect(anchorLabelOf({ anchorId: "a2", slug: "x", name: null, hue: "#000000", residual: false })).toEqual(residual);
  });
});
