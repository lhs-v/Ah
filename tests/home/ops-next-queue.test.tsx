/**
 * 덱 빈 상태의 순환 링크(ops-next-queue) — 순환은 논문 덱 3개 그대로(nextQueueTarget 불변), 개념 제안은 순환 밖
 * **별도 한 줄**("따로 볼 것: 개념 제안 N건 →")로 1건 이상일 때만. 클라 컴포넌트의 상태 없는 몸통(OpsNextQueueView)이 경계다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OpsNextQueueView } from "@/app/ops-next-queue";

const counts = (over: Partial<{ citations: number; inbox: number; venue: number; curate: number }> = {}) =>
  ({ citations: 0, inbox: 0, venue: 0, curate: 0, ...over });

describe("OpsNextQueueView", () => {
  it("제안 0건 — 별도 줄 없음(자리도 두지 않는다) · 전부 0이면 운영 상태로", () => {
    const html = renderToStaticMarkup(<OpsNextQueueView currentHref="/inbox" counts={counts()} />);
    expect(html).toContain('href="/status"');
    expect(html).not.toContain("따로 볼 것");
    expect(html).not.toContain("/concepts/proposals");
  });
  it("제안 1건 이상 — 순환 링크 아래 별도 한 줄, 순환 대상은 아니다(덱이 다 비어도 순환은 운영 상태로)", () => {
    const html = renderToStaticMarkup(<OpsNextQueueView currentHref="/inbox" counts={counts({ curate: 2 })} />);
    expect(html).toContain('href="/status"'); // 순환은 논문 덱만 — 제안은 다음 대기열이 아니다
    expect(html).not.toContain("다음 대기열");
    expect(html).toContain("따로 볼 것");
    expect(html).toContain('href="/concepts/proposals"');
    expect(html).toContain("개념 제안 2건 →");
    expect(html.indexOf('href="/status"')).toBeLessThan(html.indexOf("따로 볼 것"));
  });
  it("다음 덱이 있으면 그 링크 + 별도 줄 둘 다", () => {
    const html = renderToStaticMarkup(<OpsNextQueueView currentHref="/inbox" counts={counts({ venue: 3, curate: 1 })} />);
    expect(html).toContain("다음 대기열: 출처 확정 3건 →");
    expect(html).toContain("개념 제안 1건 →");
  });
  it("아직 못 읽었으면(null) 운영 상태 링크만", () => {
    const html = renderToStaticMarkup(<OpsNextQueueView currentHref="/inbox" counts={null} />);
    expect(html).toContain('href="/status"');
    expect(html).not.toContain("따로 볼 것");
  });
});
