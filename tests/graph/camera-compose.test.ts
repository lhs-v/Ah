import { describe, expect, it } from "vitest";
import {
  alignRightRot, composeCamera, elasticCenter, flightOf, keepInRect, minZoomFor, panLimit, rotationMs, rubberBand, screenOf, starsFit, stayPut, uprightRot, zoomFlight,
  baseOf, boxFitZoom, boxCamera, boxPanRange, elasticInRange, clampToRange,
  type BaseStar, type Box, type ViewRect,
} from "@/graph/camera-compose";

const canvas = { w: 821, h: 1049 };
const rect: ViewRect = { left: 48, right: 773, top: 90, bottom: 860 };
const inRect = (p: { x: number; y: number }, r: ViewRect) =>
  p.x >= r.left - 1e-6 && p.x <= r.right + 1e-6 && p.y >= r.top - 1e-6 && p.y <= r.bottom + 1e-6;

describe("구도 맞춤", () => {
  const stars: BaseStar[] = [
    { angle: 0.2, radius: 500 },
    { angle: 0.5, radius: 700 },
    { angle: -0.1, radius: 300 },
    { angle: 0.4, radius: 780 },
  ];

  it("바깥이 위로: 그 방향의 별이 코어 바로 위에 온다", () => {
    const rot = uprightRot(0.5);
    const cam = composeCamera(stars, rot, rect, canvas, 0.3, 1.3);
    const core = screenOf({ angle: 0, radius: 0 }, cam, canvas);
    const star = screenOf({ angle: 0.5, radius: 700 }, cam, canvas);
    expect(star.x).toBeCloseTo(core.x, 6);
    expect(star.y).toBeLessThan(core.y);
  });

  it("맞춘 별이 전부 영역 안에 들어온다", () => {
    const cam = composeCamera(stars, uprightRot(0.3), rect, canvas, 0.3, 1.3);
    for (const s of stars) expect(inRect(screenOf(s, cam, canvas), rect)).toBe(true);
    expect(starsFit(stars, cam, rect, canvas)).toBe(true);
  });

  it("영역이 아래로 치우쳐도 그 영역 가운데에 맞춘다", () => {
    const low: ViewRect = { left: 48, right: 773, top: 500, bottom: 980 };
    const cam = composeCamera(stars, 0, low, canvas, 0.1, 1.3);
    for (const s of stars) expect(inRect(screenOf(s, cam, canvas), low)).toBe(true);
  });

  it("줌은 상한·하한을 넘지 않는다", () => {
    const one: BaseStar[] = [{ angle: 1, radius: 400 }];
    expect(composeCamera(one, 0, rect, canvas, 0.3, 1.3).k).toBe(1.3);
    const wide: BaseStar[] = [{ angle: 0, radius: 900 }, { angle: Math.PI, radius: 900 }];
    expect(composeCamera(wide, 0, rect, canvas, 0.5, 1.3).k).toBe(0.5);
  });

  it("상한에 걸려도 별 묶음이 영역 가운데에 온다", () => {
    const two: BaseStar[] = [{ angle: 0.3, radius: 600 }, { angle: 0.31, radius: 610 }];
    const cam = composeCamera(two, uprightRot(0.3), rect, canvas, 0.3, 1.3);
    const a = screenOf(two[0], cam, canvas), b = screenOf(two[1], cam, canvas);
    expect((a.x + b.x) / 2).toBeCloseTo((rect.left + rect.right) / 2, 6);
    expect((a.y + b.y) / 2).toBeCloseTo((rect.top + rect.bottom) / 2, 6);
  });

  it("starsFit: 한 별이라도 영역 밖이면 false", () => {
    const cam = { rot: 0, k: 1, cx: 0, cy: 0 };
    expect(starsFit([{ angle: 0, radius: 100 }], cam, rect, canvas)).toBe(true);
    expect(starsFit([{ angle: 0, radius: 100 }, { angle: 0, radius: 800 }], cam, rect, canvas)).toBe(false);
  });
});

describe("줌 하한·이동 경계", () => {
  it("줌 하한이면 원반이 여백을 남기고 짧은 변 안에 든다", () => {
    const k = minZoomFor(canvas, 814, 90);
    expect(814 * k + 90).toBeCloseTo(canvas.w / 2, 6);
  });
  it("작은 화면에서도 줌 하한이 0 아래로 가지 않는다", () => {
    expect(minZoomFor({ w: 100, h: 100 }, 814, 90)).toBeGreaterThan(0);
  });
  it("경계는 확대할수록 넓어지고 음수가 아니다", () => {
    const low = panLimit(0.4, canvas, 814, 0.6), mid = panLimit(0.76, canvas, 814, 0.6), high = panLimit(3, canvas, 814, 0.6);
    expect(low).toBeGreaterThanOrEqual(0);
    expect(mid).toBeGreaterThan(low);
    expect(high).toBeGreaterThan(mid);
    expect(high).toBeLessThan(814);
    expect(panLimit(0.1, canvas, 814, 0.6)).toBe(0);
  });
  it("경계에서 끝까지 끌어도 가장자리 별이 화면에 남는다", () => {
    const k = 0.76, lim = panLimit(k, canvas, 814, 0.6);
    const left = (814 - lim) * k; // 경계에 선 카메라에서 같은 방향 가장자리 별까지의 화면 거리
    expect(left).toBeLessThan(canvas.w / 2);
  });
});

describe("고무줄", () => {
  it("넘은 만큼보다 적게, 상한 아래로만 움직인다", () => {
    expect(rubberBand(0, 400)).toBe(0);
    expect(rubberBand(100, 400)).toBeLessThan(100);
    expect(rubberBand(100, 400)).toBeGreaterThan(rubberBand(50, 400));
    expect(rubberBand(1e7, 400)).toBeLessThan(400);
  });
  it("경계 안이면 null, 밖이면 같은 방향으로 경계 조금 밖", () => {
    expect(elasticCenter(10, 10, 100, 400)).toBeNull();
    const e = elasticCenter(300, 0, 100, 400)!;
    expect(e.y).toBeCloseTo(0, 6);
    expect(e.x).toBeGreaterThan(100);
    expect(e.x).toBeLessThan(300);
  });
});

describe("stayPut — 그대로 둘까", () => {
  const stars: BaseStar[] = [{ angle: 0, radius: 100 }, { angle: 0.2, radius: 120 }];
  const target = composeCamera(stars, 0, rect, canvas, 0.3, 1);
  const opts = { keepRatio: 0.7, rotTol: 0.35 };
  it("다 보이고 충분히 크고 방향도 맞으면 그대로", () => {
    expect(stayPut(stars, { rot: 0, k: 0.8, cx: 100, cy: 0 }, target, rect, canvas, opts)).toBe(true);
  });
  it("다 보여도 맞춘 구도보다 많이 작으면 움직인다 — 큰 별자리 뒤 축소에 갇히지 않게", () => {
    expect(stayPut(stars, { rot: 0, k: 0.48, cx: 100, cy: 0 }, target, rect, canvas, opts)).toBe(false);
  });
  it("다 보여도 방향이 어긋나면 움직인다", () => {
    const up = composeCamera(stars, uprightRot(0.1), rect, canvas, 0.3, 1);
    expect(stayPut(stars, { rot: 0, k: up.k, cx: 100, cy: 0 }, up, rect, canvas, opts)).toBe(false);
  });
  it("안 보이는 별이 있으면 움직인다", () => {
    expect(stayPut(stars, { rot: 0, k: 1, cx: 2000, cy: 0 }, target, rect, canvas, opts)).toBe(false);
  });
});

describe("zoomFlight — 판 이동·줌 비행", () => {
  const near = { rot: 0.4, k: 1, cx: 0, cy: 0 };
  it("시작과 끝이 정확하고 장면각은 그대로", () => {
    const to = { rot: 0.4, k: 0.6, cx: 900, cy: -300 };
    const f = zoomFlight(near, to, canvas);
    const a = f.at(0), b = f.at(1);
    expect(a.cx).toBeCloseTo(0, 6); expect(a.cy).toBeCloseTo(0, 6); expect(a.k).toBeCloseTo(1, 6);
    expect(b.cx).toBeCloseTo(900, 6); expect(b.cy).toBeCloseTo(-300, 6); expect(b.k).toBeCloseTo(0.6, 6);
    expect(f.at(0.5).rot).toBe(0.4);
  });
  it("멀면 중간에 줌을 줄였다가 다시 키운다", () => {
    const to = { rot: 0.4, k: 1, cx: 1600, cy: 0 };
    expect(zoomFlight(near, to, canvas).at(0.5).k).toBeLessThan(0.8);
  });
  it("가까우면 거의 줄이지 않는다", () => {
    const to = { rot: 0.4, k: 1, cx: 60, cy: 0 };
    expect(zoomFlight(near, to, canvas).at(0.5).k).toBeGreaterThan(0.97);
  });
  it("경로 길이는 멀수록 길다", () => {
    const span = (cx: number) => zoomFlight(near, { rot: 0.4, k: 1, cx, cy: 0 }, canvas).span;
    expect(span(200)).toBeLessThan(span(800));
    expect(span(800)).toBeLessThan(span(1600));
  });
  it("같은 자리에서 줌만 바꿔도 끝이 맞고 경로 길이가 양수다", () => {
    const f = zoomFlight(near, { rot: 0.4, k: 2, cx: 0, cy: 0 }, canvas);
    expect(f.at(1).k).toBeCloseTo(2, 6);
    expect(f.span).toBeGreaterThan(0);
  });
  it("전혀 움직이지 않으면 경로 길이 0", () => {
    expect(zoomFlight(near, near, canvas).span).toBeCloseTo(0, 6);
  });
});

describe("rotationMs — 도는 비행의 시간", () => {
  it("많이 돌수록 길고, 짧아도 하한은 지킨다", () => {
    const at = (rot: number) => rotationMs({ rot: 0, k: 1, cx: 0, cy: 0 }, { rot, k: 1, cx: 0, cy: 0 }, Math.PI / 3000, 1200);
    expect(at(0.1)).toBe(1200);
    expect(at(Math.PI)).toBeCloseTo(3000, 6);
    expect(at(Math.PI / 2)).toBeCloseTo(1500, 6);
  });
  it("짧은 쪽으로 잰다", () => {
    expect(rotationMs({ rot: 3, k: 1, cx: 0, cy: 0 }, { rot: -3, k: 1, cx: 0, cy: 0 }, Math.PI / 3000, 100)).toBeLessThan(500);
  });
});

describe("flightOf — 카메라 비행", () => {
  const from = { rot: 0.3, k: 0.76, cx: 40, cy: -20 };
  const to = { rot: -2.1, k: 1.2, cx: 200, cy: -500 };
  it("시작과 끝이 정확하다", () => {
    const f = flightOf(from, to);
    const a = f(0), b = f(1);
    expect(a.cx).toBeCloseTo(from.cx, 6); expect(a.cy).toBeCloseTo(from.cy, 6); expect(a.k).toBeCloseTo(from.k, 6);
    expect(b.cx).toBeCloseTo(to.cx, 6); expect(b.cy).toBeCloseTo(to.cy, 6); expect(b.k).toBeCloseTo(to.k, 6);
    expect(Math.cos(b.rot)).toBeCloseTo(Math.cos(to.rot), 6);
    expect(Math.sin(b.rot)).toBeCloseTo(Math.sin(to.rot), 6);
  });
  it("장면각은 짧은 쪽으로 돈다", () => {
    const f = flightOf({ rot: 3.0, k: 1, cx: 0, cy: 0 }, { rot: -3.0, k: 1, cx: 0, cy: 0 });
    expect(Math.abs(f(1).rot - 3.0)).toBeLessThan(0.3);
  });
  it("줌은 로그 보간", () => {
    const f = flightOf({ rot: 0, k: 1, cx: 0, cy: 0 }, { rot: 0, k: 4, cx: 0, cy: 0 });
    expect(f(0.5).k).toBeCloseTo(2, 6);
  });
});

describe("alignRightRot — 최근 쪽을 오른쪽 ±tol 안으로(별빛 띠 §10)", () => {
  const tol = (60 * Math.PI) / 180;
  const deg = (r: number) => Math.round((r * 180) / Math.PI);
  it("이미 들어 있으면 지금 각 그대로", () => {
    expect(alignRightRot(0.3, 0, tol)).toBe(0);
    expect(alignRightRot(-0.9, 0.2, tol)).toBe(0.2);
  });
  it("넘으면 가장 가까운 끝(±tol)까지만 돈다", () => {
    expect(deg(alignRightRot((-75 * Math.PI) / 180, 0, tol))).toBe(15);
    expect(deg(alignRightRot((129 * Math.PI) / 180, 0, tol))).toBe(-69);
  });
  it("돌린 뒤 방향은 ±tol 경계에 있다", () => {
    for (const a of [-3, -2, 1.5, 2.9]) {
      const r = alignRightRot(a, 0.4, tol);
      const d = Math.atan2(Math.sin(a + r), Math.cos(a + r));
      expect(Math.abs(d)).toBeCloseTo(tol, 6);
    }
  });
});

describe("keepInRect — 고른 별이 영역 안에 남게 판 이동만", () => {
  it("이미 안이면 그대로", () => {
    const cam = { rot: 0, k: 0.5, cx: 0, cy: 0 };
    expect(keepInRect(cam, { angle: 0, radius: 100 }, rect, canvas, 48)).toBe(cam);
  });
  it("영역 밖(아래)이면 안쪽 여백까지 옮긴다 — 줌·장면각은 그대로", () => {
    const cam = { rot: 0, k: 0.4, cx: 0, cy: -900 };
    const s: BaseStar = { angle: Math.PI / 2, radius: 600 };
    const out = keepInRect(cam, s, rect, canvas, 48);
    const p = screenOf(s, out, canvas);
    expect(p.y).toBeCloseTo(rect.bottom - 48, 6);
    expect([out.k, out.rot]).toEqual([cam.k, cam.rot]);
  });
});

// ── 상자 카메라(출처 은하수 — 지도 UX §13): 계보 원반 경계의 상자판 ─────────────────────────────────────────────
describe("상자 카메라 — 출처 은하수의 줌 범위 · 이동 경계 · 구도", () => {
  const band: Box = { x0: -800, y0: -210, x1: 800, y1: 430 };
  const desk = { w: 1440, h: 856 };
  const deskRect: ViewRect = { left: 288, right: 1420, top: 72, bottom: 821 }; // 왼쪽 창(268) + 여백 · 기록 줄 · 시간 눈금
  const scr = (x: number, y: number, cam: { k: number; cx: number; cy: number }, c = desk) => ({ x: c.w / 2 + cam.k * (x - cam.cx), y: c.h / 2 + cam.k * (y - cam.cy) });

  it("boxFitZoom — 은하수 전체가 영역에 드는 줌(가로·세로 중 빡빡한 쪽)", () => {
    const k = boxFitZoom(band, deskRect);
    expect(k).toBeCloseTo(Math.min(1132 / 1600, 749 / 640), 9);
    const cam = boxCamera(band, deskRect, desk, k);
    for (const [x, y] of [[band.x0, band.y0], [band.x1, band.y1], [band.x0, band.y1], [band.x1, band.y0]]) {
      const p = scr(x, y, cam);
      expect(p.x).toBeGreaterThanOrEqual(deskRect.left - 1e-6);
      expect(p.x).toBeLessThanOrEqual(deskRect.right + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(deskRect.top - 1e-6);
      expect(p.y).toBeLessThanOrEqual(deskRect.bottom + 1e-6);
    }
  });

  it("boxCamera — 상자 가운데가 영역 가운데(왼쪽 창만큼 비켜 선 영역)로 · 장면각은 받은 그대로", () => {
    const cam = boxCamera(band, deskRect, desk, 0.5, 1.23);
    const c = scr(0, (band.y0 + band.y1) / 2, cam);
    expect(c.x).toBeCloseTo((deskRect.left + deskRect.right) / 2, 6);
    expect(c.y).toBeCloseTo((deskRect.top + deskRect.bottom) / 2, 6);
    expect(cam.rot).toBe(1.23);
  });

  it("boxPanRange — 은하수 전체가 드는 줌: 가로는 첫 구도 한 점(띠를 끌어도 최근 쪽이 잘리지 않는다) · 세로는 띠가 영역 안에 있는 범위", () => {
    const k = boxFitZoom(band, deskRect);
    const home = boxCamera(band, deskRect, desk, k);
    const r = boxPanRange(band, k, deskRect, desk, 0.6);
    expect(r.x[0]).toBeCloseTo(home.cx, 6);
    expect(r.x[1]).toBeCloseTo(home.cx, 6);
    expect(home.cy).toBeGreaterThanOrEqual(r.y[0] - 1e-6);
    expect(home.cy).toBeLessThanOrEqual(r.y[1] + 1e-6);
    for (const cy of r.y) {
      const cam = { k, cx: home.cx, cy };
      expect(scr(0, band.y0, cam).y).toBeGreaterThanOrEqual(deskRect.top - 1e-6);
      expect(scr(0, band.y1, cam).y).toBeLessThanOrEqual(deskRect.bottom + 1e-6);
    }
  });

  it("boxPanRange — 띠보다 넓게 줄여 보면 띠는 영역 안에서만 움직인다(점이 되거나 날아가지 않는다)", () => {
    const k = boxFitZoom(band, deskRect) * 0.9;
    const r = boxPanRange(band, k, deskRect, desk, 0.6);
    for (const cx of r.x) for (const cy of r.y) {
      const cam = { k, cx, cy };
      expect(scr(band.x0, band.y0, cam).x).toBeGreaterThanOrEqual(deskRect.left - 1e-6);
      expect(scr(band.x1, band.y1, cam).x).toBeLessThanOrEqual(deskRect.right + 1e-6);
    }
  });

  it("boxPanRange — 당기면 범위가 열리고, 끝 너머 빈 하늘은 0에서 이어져 영역 반폭의 (1 − share)까지 자란다", () => {
    const share = 0.6, halfPx = (deskRect.right - deskRect.left) / 2, mid = (deskRect.left + deskRect.right) / 2;
    const fit = boxFitZoom(band, deskRect);
    const emptyAtRightEnd = (k: number) => {
      const r = boxPanRange(band, k, deskRect, desk, share);
      const cam = { k, cx: r.x[1], cy: (r.y[0] + r.y[1]) / 2 };
      return deskRect.right - scr(band.x1, 0, cam).x;
    };
    expect(emptyAtRightEnd(fit * 1.001)).toBeLessThan(2);              // 막 넓어질 때는 거의 0
    expect(emptyAtRightEnd(fit * 1.2)).toBeGreaterThan(emptyAtRightEnd(fit * 1.05));
    expect(emptyAtRightEnd(3)).toBeCloseTo((1 - share) * halfPx, 6);  // 많이 당기면 계보와 같은 몫
    const r = boxPanRange(band, 3, deskRect, desk, share);
    expect(r.x[1] - r.x[0]).toBeGreaterThan(0);
    expect(scr(band.x1, 0, { k: 3, cx: r.x[1], cy: 0 }).x - mid).toBeCloseTo(share * halfPx, 6);
  });

  it("elasticInRange — 안이면 null, 밖이면 넘은 만큼보다 덜 따라온다(고무줄) · clampToRange는 범위 안으로", () => {
    const r = { x: [-100, 100] as [number, number], y: [0, 0] as [number, number] };
    expect(elasticInRange(50, 0, r, 400)).toBeNull();
    const e = elasticInRange(300, 0, r, 400)!;
    expect(e.x).toBeGreaterThan(100);
    expect(e.x).toBeLessThan(300);
    expect(e.x - 100).toBeCloseTo(rubberBand(200, 400), 9);
    const e2 = elasticInRange(0, -50, r, 400)!;
    expect(e2.y).toBeLessThan(0);
    expect(e2.y).toBeGreaterThan(-50);
    expect(clampToRange(300, -50, r)).toEqual({ x: 100, y: 0 });
  });

  it("baseOf — 직교 좌표를 장면각 0 극좌표로: composeCamera·starsFit을 출처에서도 그대로 쓴다", () => {
    const pts = [{ x: 600, y: -100 }, { x: 700, y: 200 }, { x: 650, y: 380 }];
    const stars = pts.map((q) => baseOf(q.x, q.y));
    const cam = composeCamera(stars, 0, deskRect, desk, 0.1, 4);
    expect(starsFit(stars, cam, deskRect, desk)).toBe(true);
    for (const q of pts) {
      const a = screenOf(baseOf(q.x, q.y), { ...cam, rot: 0 }, desk), b = scr(q.x, q.y, cam);
      expect(a.x).toBeCloseTo(b.x, 6);
      expect(a.y).toBeCloseTo(b.y, 6);
    }
  });
});
