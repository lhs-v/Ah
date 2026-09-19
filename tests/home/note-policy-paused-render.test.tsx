/**
 * /status 한도 일시정지 카드(§8.4) 정적 렌더 — author-refresh-button-render.test.tsx와 같은 기법
 * (renderToStaticMarkup). NotePolicy 본체는 useEffect fetch로 데이터를 받아 정적 렌더가 "불러오는 중"
 * 에서 멈추므로, 카드를 **props만 받는 하위 컴포넌트**로 떼어 여기서 본다(pausedStamp는 그 카드의
 * 스탬프 규칙 — UTC 고정이라 테스트가 못박을 수 있다).
 *
 * 잡는 계약 넷:
 *   ① 사유·일시정지 시각·재설정 예정이 한 줄에 다 선다(사람이 /status만 보고 상황을 안다).
 *   ② 재설정을 모르면 "미상" — 지어내지 않는다(D10).
 *   ③ "고장이 아닙니다"가 카드에 있다(D10의 핵심 메시지 — 없으면 사람이 러너를 의심한다).
 *   ④ [재개] 버튼이 있고, 처리 중(busy)이면 disabled다(두 번 눌러 두 번 NOTIFY 하지 않게).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PausedNotice, pausedStamp } from "@/app/status/note-policy";

const render = (over: Partial<React.ComponentProps<typeof PausedNotice>> = {}) =>
  renderToStaticMarkup(
    <PausedNotice
      pausedReason="limit:claude"
      pausedAt="2026-09-19T18:40:00.000Z"
      resetAt={null}
      busy={false}
      onResume={() => {}}
      {...over}
    />,
  );

describe("pausedStamp", () => {
  it("ISO → MM-DD HH:mm(UTC 고정 — 스탬프가 회차마다 흔들리면 못박을 수 없다)", () => {
    expect(pausedStamp("2026-09-19T18:40:00.000Z")).toBe("09-19 18:40");
  });
  it("없거나 깨진 값은 '미상'", () => {
    expect(pausedStamp(null)).toBe("미상");
    expect(pausedStamp("나중에")).toBe("미상");
  });
});

describe("PausedNotice", () => {
  it("사유·일시정지 시각·재설정 미상·'고장이 아닙니다'·[재개]가 한 카드에 선다", () => {
    const html = render();
    expect(html).toContain("한도로 일시정지");
    expect(html).toContain("limit:claude");
    expect(html).toContain("09-19 18:40");
    expect(html).toContain("재설정 예정 미상");
    expect(html).toContain("고장이 아닙니다");
    expect(html).toContain(">재개<");
  });

  it("재설정 시각을 알면 그 값이 뜬다(미상 대신)", () => {
    const html = render({ resetAt: "2026-09-20T03:00:00.000Z" });
    expect(html).toContain("재설정 예정 09-20 03:00");
    expect(html).not.toContain("재설정 예정 미상");
  });

  it("처리 중이면 [재개]가 disabled — 두 번 눌러 NOTIFY를 두 번 보내지 않는다", () => {
    expect(render({ busy: true })).toContain("disabled");
    expect(render({ busy: false })).not.toContain("disabled");
  });
});
