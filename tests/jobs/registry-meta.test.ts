/**
 * 잡 레지스트리 메타 전수 핀(실행 구조 리뉴얼 §2·§9 "레지스트리 전수 핀") + 클라 번들 트립와이어.
 *
 * 왜 표로 못박나: 이 표를 화면(ⓘ 세 줄·표 순서)·데몬(모드·창·공급자 판정)·이력(라벨)이 함께 읽는다.
 * mode와 defaults 형상이 어긋나면(주기 잡에 perHour) 판정이 조용히 "할 일 없음"으로 떨어지고 tsc는 못 잡는다.
 * describe 문장의 주기·창·즉시 여부가 메타 값과 갈라지는 것도 여기서 잡는다(화면이 거짓말을 하게 되는 경로).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { JOB_IDS, LEGACY_JOB_NAMES } from "@/jobs/ids";
import { JOB_META, JOB_ORDER, LEGACY_JOB_LABELS, jobLabelOf } from "@/jobs/registry-meta";
import { FRESHNESS_SOURCES, SOURCE_LABEL } from "@/ops/schedule";
import { TARGET_MAX_AGE_DAYS } from "@/jobs/coverage";

describe("JOB_META 전수", () => {
  it("키 = JOB_IDS, 각 행의 id = 키", () => {
    expect(Object.keys(JOB_META).sort()).toEqual([...JOB_IDS].sort());
    for (const id of JOB_IDS) expect(JOB_META[id].id).toBe(id);
  });

  it("라벨·단위·describe 세 줄이 비어 있지 않고 라벨은 겹치지 않는다", () => {
    const labels = JOB_IDS.map((id) => JOB_META[id].label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      expect(m.label.trim()).not.toBe("");
      expect(m.unit.trim()).not.toBe("");
      for (const k of ["what", "when", "why"] as const) {
        expect(m.describe[k].trim().length, `${id}.${k}`).toBeGreaterThan(10);
      }
    }
  });

  it("그룹·모드 표(스펙 §2)", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, `${JOB_META[id].group}·${JOB_META[id].mode}`]))).toEqual({
      note: "llm·immediate", suggest: "llm·immediate", enrich: "llm·batch",
      "verify.benchmark": "llm·batch", "verify.author": "llm·batch", "verify.institution": "llm·batch",
      "verify.citation": "llm·batch", "verify.venue": "llm·batch",
      // 첫 쪽 소속 읽기(2026-11-15 기관 스펙 §15.3) — 읽기마다 씨앗 적용이 새 표기를 들이는 batch 회차 잡
      affiliations: "llm·batch",
      curate: "llm·periodic",
      // 주간 추천(2026-10-21) — 2묶음에서 LLM 가점이 들어와 LLM 그룹, 도는 때는 데이터 조건(전체 회차 7일·소비·새 주제)이 정하는 batch 회차 잡
      recommend: "llm·batch",
      cwc: "harvest·periodic", github: "harvest·periodic", conferences: "harvest·periodic",
      s2: "harvest·periodic", authors: "harvest·periodic", rebuild: "harvest·periodic",
      // 홈 스포트라이트 — 주기가 아니라 일감(원천 새 행 ∨ 24시간)이 도는 때를 정한다(periodicDue는 일 단위라 ≤30초 반응을 못 한다)
      spotlight: "harvest·batch",
      // 인용 수 스냅숏(2026-10-23 혜성 3묶음) — S2 묶음 요청이라 수확 그룹, 3일 주기 회차
      "citations.snapshot": "harvest·periodic",
    });
  });

  it("기본값 표(Global Constraints) — mode별 형상: periodic은 intervalDays만, 나머지는 perHour만", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, JOB_META[id].defaults]))).toEqual({
      note: { enabled: true, perHour: 20 }, suggest: { enabled: true, perHour: 20 }, enrich: { enabled: true, perHour: 10 },
      "verify.benchmark": { enabled: true, perHour: 5 }, "verify.author": { enabled: true, perHour: 5 },
      "verify.institution": { enabled: true, perHour: 5 }, "verify.citation": { enabled: true, perHour: 5 },
      "verify.venue": { enabled: true, perHour: 2 }, // 웹 검색 여러 턴 — 인용 검증(묶음 1호출)보다 무겁다(2026-10-04 최종 리뷰)
      affiliations: { enabled: true, perHour: 20 }, // 논문 1편 = 도구 없는 호출 1(첫 쪽 ≤ 7,500자) — 정리 노트와 같은 상한
      curate: { enabled: true, intervalDays: 7 },
      cwc: { enabled: true, intervalDays: 1 }, github: { enabled: true, intervalDays: 1 },
      conferences: { enabled: true, intervalDays: 14 }, s2: { enabled: true, intervalDays: 1 },
      // rebuild 1 — 외부 호출 0·몇 초짜리 로컬 계산이라 매일(10-04: s2 재수확분·규칙 변경을 다음 날 반영). 새 논문의 쌍은 인입 graph 단계가 즉시 계산한다
      // authors 1 — 회차 크기 ⌈대상 × 주기 ÷ 목표 7일⌉(10-04: 7일마다 대상 전원이던 것을 s2·cwc·github와 같은 식으로)
      authors: { enabled: true, intervalDays: 1 }, rebuild: { enabled: true, intervalDays: 1 },
      spotlight: { enabled: true, perHour: 12 },
      recommend: { enabled: true, perHour: 2 }, // 2묶음 — 7일 주기는 hasWork가 센다(RECOMMEND_INTERVAL_DAYS), 상한은 조건이 서 있을 때의 시간당 회차
      // 3일 — 인용 속도 문턱 6일(MIN_VELOCITY_INTERVAL_DAYS) 안에 점이 둘 이상 서고, 주간 전체 재측정(s2 재수확)의 부하와 갈린다(사용자 10-23)
      "citations.snapshot": { enabled: true, intervalDays: 3 },
    });
    for (const id of JOB_IDS) {
      const { mode, defaults } = JOB_META[id];
      if (mode === "periodic") {
        expect(Number.isInteger(defaults.intervalDays) && defaults.intervalDays! > 0, id).toBe(true);
        expect(defaults.perHour, id).toBeUndefined();
      } else {
        expect(Number.isInteger(defaults.perHour) && defaults.perHour! > 0, id).toBe(true);
        expect(defaults.intervalDays, id).toBeUndefined();
      }
    }
  });

  it("usesProvider 규칙 — 수확만 false(LLM 그룹 = claude/codex 공급자 — 구 Ollama judge는 2026-09-24 은퇴)", () => {
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      expect(m.usesProvider, id).toBe(m.group === "llm");
    }
  });

  it("usesWindow 규칙 — 즉시 잡·수확은 창을 안 지킨다", () => {
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      expect(m.usesWindow, id).toBe(m.group === "llm" && m.mode !== "immediate");
    }
  });

  it("cheapBacklog(판정 R40) — 웹 표 backlog 계산 대상(즉시·검증 잡 + 존재 질의뿐인 spotlight)만 true, 나머지는 T7이 '—'로 그린다", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, JOB_META[id].cheapBacklog]))).toEqual({
      note: true, suggest: true, enrich: false,
      "verify.benchmark": true, "verify.author": true, "verify.institution": true, "verify.citation": true, "verify.venue": true,
      affiliations: true, // hasWork = 대상 논문 count 한 문장 + 단위 억제 표 읽기 — backlog는 읽을 논문 수다
      curate: false,
      cwc: false, github: false, conferences: false, s2: false, authors: false, rebuild: false,
      spotlight: true,
      recommend: false, // hasWork는 job_runs·묶음·관심 캐시를 읽는 조건 셈(0/1)이라 backlog 칸이 뜻이 없다
      "citations.snapshot": false, // 회차가 대상 전부를 잰다 — backlog(대상 수)는 밀린 일이 아니다
    });
  });

  it("단위 표 — 주기 잡과 일감 회차 잡(spotlight)은 회차", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, JOB_META[id].unit]))).toEqual({
      note: "논문", suggest: "논문", enrich: "개념",
      "verify.benchmark": "제안", "verify.author": "저자", "verify.institution": "기관",
      "verify.citation": "묶음", // 20쌍 묶음 = 호출 1(기관 승격과 같은 모양 — 쌍 수는 요약의 확인·아님·못 정함·못 읽음 칸)
      "verify.venue": "논문", // 논문 1편 = 호출 1(저자 검증과 같은 모양 — 답은 요약의 확정·출처 없음·못 정함 칸)
      affiliations: "논문", // 회차 잡이지만 unitCount = 호출한 논문 수(링 단위)라 요약 머리 "논문 N"이 사실이다
      curate: "회차",
      cwc: "회차", github: "회차", conferences: "회차", s2: "회차", authors: "회차", rebuild: "회차",
      spotlight: "회차",
      // 2묶음 — batch 회차 잡이 되며 요약 머리에 단위가 선다(spotlight와 같은 "회차 1"). 회차가 묶음을 안 만들 수도 있어(처리 안 된 묶음·한도) "묶음 1"은 거짓이 된다
      recommend: "회차",
      "citations.snapshot": "회차",
    });
  });

  it("describe.when이 기본 주기·창·모드와 같은 말을 한다", () => {
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      if (m.mode === "periodic") expect(m.describe.when, id).toContain(`${m.defaults.intervalDays}일`);
      else expect(m.describe.when, id).toContain("시간당 상한");
      if (m.mode === "immediate") expect(m.describe.when, id).toContain("즉시");
      if (m.usesWindow) expect(m.describe.when, id).toContain("조용한 시간 창 안에서");
      else expect(m.describe.when, id).not.toContain("조용한 시간 창 안에서");
    }
  });
});

describe("수확 잡 ⓘ — 목표 최대 나이(coverage.ts)와 같은 말", () => {
  it("s2·cwc·github·authors의 when이 그 잡의 목표 N일을 적고, 회차 크기 숫자(10편씩·50개씩)는 적지 않는다", () => {
    for (const job of ["s2", "cwc", "github", "authors"] as const) {
      const when = JOB_META[job].describe.when;
      expect(when, job).toContain(`목표 ${TARGET_MAX_AGE_DAYS[job]}일`);
      expect(when, job).not.toMatch(/\d+(편|개)씩/);
    }
  });
});

describe("spotlight ⓘ — 실패 거동·반응 범위를 사실대로", () => {
  it("when은 회차 잡 백오프를 수확 잡과 같은 말로 적고, why는 바로 반응하는 원천과 24시간을 기다리는 재료를 가른다", () => {
    const cwc = JOB_META.cwc.describe.when;
    const retry = cwc.slice(cwc.indexOf("실패하면"));
    expect(retry).toMatch(/^실패하면 .+ 다시 한다\.$/);
    expect(JOB_META.spotlight.describe.when).toContain(retry);
    const why = JOB_META.spotlight.describe.why;
    expect(why).not.toContain("큐레이션·수확이 끝나면");
    expect(why).toContain("최대 24시간");
  });
});

describe("recommend ⓘ — 무엇·언제·비용을 사실대로", () => {
  it("when은 7일·처리 안 된 묶음·수동 회차·한도·백오프를 말하고, why는 S2 상한(100 = 추천 20 + 검색 8 + 초록)과 LLM 상한 6을 말한다", async () => {
    const { RECOMMEND_S2_BUDGET, S2REC_MAX_CALLS, SEARCH_MAX_CALLS, DETAIL_PER_ROUND, COUNT_BATCH_RESERVE } = await import("@/recommend/pool");
    const { RECOMMEND_LLM_PER_ROUND } = await import("@/recommend/llm-hint");
    const { RECOMMEND_INTERVAL_DAYS } = await import("@/jobs/runners/recommend");
    const d = JOB_META.recommend.describe;
    expect(d.when).toContain(`${RECOMMEND_INTERVAL_DAYS}일`);
    expect(d.when).toContain("처리하지 않은 편이 남아 있으면 새 묶음을 만들지 않고");
    expect(d.when).toContain("[새로 뽑기]");
    expect(d.when).toContain("한도로 멈추면");
    // 2묶음 B — 소비·새 주제 트리거(상한까지 사실대로)
    const { CONSUMED_MAX_PER_WEEK, TOPIC_PICKS } = await import("@/jobs/runners/recommend");
    const { NEW_TOPIC_WINDOW_HOURS, NEW_TOPIC_MIN_CAPTURES } = await import("@/recommend/profile");
    expect(d.when).toContain(`묶음을 다 처리하면 후보 풀을 다시 받지 않고 새 묶음을 하나 더 뽑고(주 ${CONSUMED_MAX_PER_WEEK}회까지)`);
    expect(d.when).toContain(`${NEW_TOPIC_WINDOW_HOURS}시간 안에 ${NEW_TOPIC_MIN_CAPTURES}편 이상 들어오면 그 주제만으로 ${TOPIC_PICKS}편을 뽑는다(주 1회)`);
    expect(d.when).toContain(JOB_META.cwc.describe.when.slice(JOB_META.cwc.describe.when.indexOf("실패하면")));
    expect(d.why).toContain(`S2 호출 최대 ${RECOMMEND_S2_BUDGET}번(추천 ${S2REC_MAX_CALLS}·검색 ${SEARCH_MAX_CALLS}·인용 수 묶음 ${COUNT_BATCH_RESERVE}·초록 나머지)`);
    expect(d.what).toContain("인용 수를 S2에서 묶음으로 다시 받아"); // 2묶음 D
    expect(d.why).toContain(`LLM 호출 최대 ${RECOMMEND_LLM_PER_ROUND}번`);
    expect(d.what).toContain(`상위 ${DETAIL_PER_ROUND}편`);
  });
});

describe("s2 ⓘ — 포착 다시 묻기(2026-11-08)를 상한까지 사실대로", () => {
  it("what은 다시 묻는 ref 상한(RECAPTURE_PER_ROUND)을, why는 429로 놓친 포착을 다시 찾는다는 것을 말한다", async () => {
    const { RECAPTURE_PER_ROUND } = await import("@/capture/capture");
    const d = JOB_META.s2.describe;
    expect(d.what).toContain(`대화 포착에서 S2가 답하지 못했던 ref를 ${RECAPTURE_PER_ROUND}개까지 다시 물어`);
    expect(d.why).toContain("대화 포착이 S2 거절(429)로 놓친 논문");
  });
  it("소속(2026-11-15 기관 스펙 §15.1) — S2 문자열은 저자 행에 안 쓰고, 저자 목록이 바뀐 논문은 첫 쪽 읽기를 비워 다시 읽게 하고 링크를 다시 만든다", () => {
    const d = JOB_META.s2.describe;
    expect(d.what).toContain("S2가 주는 소속 문자열은 저자 행에 쓰지 않고 같은 저자의 첫 쪽 소속을 그대로 옮긴다");
    expect(d.what).toContain(`저자 목록이 바뀐 논문은 첫 쪽에서 읽은 값을 비워 ${JOB_META.affiliations.label} 잡이 새 저자 목록으로 다시 읽게`);
    expect(d.what).toContain("회차 끝에 논문-기관 링크를 다시 만든다");
    // S2 문자열은 씨앗이 아니다 — 새 인쇄 표기를 승격 대기열에 들이는 것은 첫 쪽 소속 읽기 회차다(그 행의 what이 말한다).
    expect(d.what).not.toContain("기관 승격 대기열");
    expect(d.why).toContain("날짜 없는 값");
  });
});

describe("citations.snapshot ⓘ — 요청 수·주기·인용 수를 고치지 않는 이유를 사실대로(2026-10-23 혜성 3묶음)", () => {
  it("what은 묶음 상한(S2_BATCH_MAX)을, when은 3일·부분·백오프를, why는 별 크기 인용 수를 재수확이 고친다는 것을 말한다", async () => {
    const { S2_BATCH_MAX } = await import("@/ingest/semantic-scholar");
    const d = JOB_META["citations.snapshot"].describe;
    expect(d.what).toContain(`한 번에 ${S2_BATCH_MAX}편`);
    expect(d.what).toContain(`대상 ÷ ${S2_BATCH_MAX}(올림)번`);
    expect(d.when).toContain("3일");
    expect(d.when).toContain("429·5xx·네트워크");
    expect(d.when).toContain(JOB_META.cwc.describe.when.slice(JOB_META.cwc.describe.when.indexOf("실패하면")));
    expect(d.why).toContain("재수확이 고친다");
    expect(JOB_ORDER.indexOf("citations.snapshot")).toBe(JOB_ORDER.indexOf("s2") + 1);
  });
});

describe("affiliations ⓘ — 대상·시도 상한·실패 규율을 사실대로(2026-11-15 기관 스펙 §15.3)", () => {
  it("when은 첫 쪽 하한·시도 상한·호출 실패를 시도로 안 센다는 것을, what은 도구 없는 호출 1회·씨앗 적용·S2 재수확을 말한다 · 기관 검증 바로 앞", async () => {
    const { PRINTED_MIN_FIRST_PAGE } = await import("@/institutions/printed-shape");
    const { PRINTED_MAX_ATTEMPTS, PRINTED_V1_MAX_ATTEMPTS } = await import("@/institutions/printed");
    const d = JOB_META.affiliations.describe;
    expect(d.when).toContain(`첫 쪽 글이 ${PRINTED_MIN_FIRST_PAGE}자 이상`);
    expect(d.when).toContain(`자동 시도 ${PRINTED_MAX_ATTEMPTS}회 미만`);
    expect(d.when).toContain("호출 자체가 실패한 논문은 시도로 세지 않고");
    expect(d.what).toContain("논문 당시 소속은 v1에서 정하고"); // 기관 스펙 §16 — 뒤 판 첫 쪽은 이후 소속 관측
    expect(d.what).toContain("웹 검색은 하지 않는다");
    expect(d.when).toContain(`v1을 받지 못한 시도 ${PRINTED_V1_MAX_ATTEMPTS}회면`);
    expect(d.what).toContain("기관 승격 대기열");
    expect(d.what).toContain("다음 S2 계량 회차가 그 논문의 저자를 다시 받게");
    expect(d.what).not.toMatch(/\d+편씩/); // 회차 크기는 시간당 상한(사람이 바꾸는 숫자)이라 문장에 적지 않는다
    expect(JOB_ORDER.indexOf("affiliations")).toBe(JOB_ORDER.indexOf("verify.institution") - 1);
  });
});

describe("verify.author ⓘ — 지금 소속 다시 찾기(2026-11-24 — 저자 스펙 §16.6)를 간격까지 사실대로", () => {
  it("when은 다시 찾는 간격(AFFILIATION_RECHECK_DAYS)과 요청이면 곧바로를, what은 짧은 호출을 말한다", async () => {
    const { AFFILIATION_RECHECK_DAYS } = await import("@/verify/author/select");
    const d = JOB_META["verify.author"].describe;
    expect(d.when).toContain(`마지막 확인에서 ${AFFILIATION_RECHECK_DAYS}일이 지나면 지금 소속만 다시 묻는다`);
    expect(d.when).toContain("요청이면 곧바로");
    expect(d.what).toContain("지금 소속만 묻는 짧은 호출");
  });
  it("what은 내부 낱말(S2)을 쓰지 않고, 종류 선언('소개와 링크')과 같은 말로 프로필을 부른다", () => {
    const d = JOB_META["verify.author"].describe;
    expect(d.what).toContain("Semantic Scholar와 웹 검색으로 확인해 소개와 링크를 쓰고");
    expect(d.what).not.toMatch(/\bS2\b/);
    expect(d.what).not.toContain("프로필(누구인가)");
  });
});

describe("verify.author·verify.institution ⓘ — '내 서재에서' 글 멈춤(2026-12-06 — 호출 종류 설계 §4)", () => {
  it("검증 잡 설명에 멈춘 일('내 서재에서' 다시 쓰기)이 없다", () => {
    for (const id of ["verify.author", "verify.institution"] as const)
      for (const [k, line] of Object.entries(JOB_META[id].describe)) expect(line, `${id}.${k}`).not.toContain("내 서재에서");
  });
});

describe("JOB_ORDER", () => {
  it("JOB_IDS의 순열이고 LLM 그룹이 수확 그룹보다 앞에 모여 있다", () => {
    expect([...JOB_ORDER].sort()).toEqual([...JOB_IDS].sort());
    expect(new Set(JOB_ORDER).size).toBe(JOB_ORDER.length);
    const groups = JOB_ORDER.map((id) => JOB_META[id].group);
    expect(groups.indexOf("harvest")).toBe(groups.lastIndexOf("llm") + 1);
  });
});

describe("LEGACY_JOB_LABELS — 옛 잡 라벨 표 한 벌(판정 R19·R27)", () => {
  it("LEGACY_JOB_NAMES 전부를 키로 가지고, 리포에 이 표가 유일하다(T7·T8·T9는 이것을 import만 한다)", () => {
    expect(Object.keys(LEGACY_JOB_LABELS).sort()).toEqual([...LEGACY_JOB_NAMES].sort());
    expect(LEGACY_JOB_LABELS).toEqual({
      weekly: "주간 전체(구)", evolution: "진화 제안(구)", notes: "노트 러너(구)", judge: "인용 판정(구)",
    });
  });
});

describe("jobLabelOf — 이력 표 라벨(구 값 포함, 판정 R27 — 리포의 잡 라벨 함수는 이것 하나)", () => {
  it("현행 잡은 메타 라벨, 구 값은 LEGACY_JOB_LABELS", () => {
    expect(jobLabelOf("note")).toBe(JOB_META.note.label);
    expect(jobLabelOf("verify.author")).toBe(JOB_META["verify.author"].label);
    expect(jobLabelOf("weekly")).toBe(LEGACY_JOB_LABELS.weekly);
    expect(jobLabelOf("evolution")).toBe(LEGACY_JOB_LABELS.evolution);
    expect(jobLabelOf("notes")).toBe(LEGACY_JOB_LABELS.notes);
  });

  it("계약 밖 값(부패 데이터·프로토타입 키)도 조용히 지우지 않고 그대로 돌려준다", () => {
    // 타입은 JobId | LegacyJobName이지만, job_runs.job은 사람이 만든 텍스트 컬럼이라 실행 시 오염될 수 있다 —
    // 아래 두 값은 계약 밖이라 as never로 강제해 그 방어를 확인한다(다른 초안의 "weekly" as never와 같은 관례).
    expect(jobLabelOf("zzz" as never)).toBe("zzz");
    expect(jobLabelOf("toString" as never)).toBe("toString"); // 프로토타입 키가 라벨로 새지 않는다
  });

  it("신선도 카드 라벨(SOURCE_LABEL)과 같은 이름을 쓴다", () => {
    for (const s of FRESHNESS_SOURCES) expect(JOB_META[s].label).toBe(SOURCE_LABEL[s]);
  });
});

describe("클라 번들 규율", () => {
  it("registry-meta·status-vocab·ids·llm-vocab·call-kind-ids·call-kinds·kind-tally·model-recommendations는 drizzle·@/db를 값으로 import하지 않는다(\"use client\"가 이 파일들만 본다)", () => {
    for (const rel of ["src/jobs/registry-meta.ts", "src/jobs/status-vocab.ts", "src/jobs/ids.ts", "src/jobs/llm-vocab.ts", "src/jobs/call-kind-ids.ts", "src/jobs/call-kinds.ts", "src/jobs/kind-tally.ts", "src/jobs/model-recommendations.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      const valueImports = [...src.matchAll(/^\s*import\s+(?!type\s)[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
      expect(valueImports.filter((m) => m.includes("drizzle") || m.startsWith("@/db")), rel).toEqual([]);
    }
  });

  it("llm-vocab.ts는 import가 0개다(schema.ts가 import해 drizzle-kit이 함께 번들한다 — 경로 별칭을 못 푼다, ids.ts 관례)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src", "jobs", "llm-vocab.ts"), "utf8");
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\brequire\(/);
  });
});

describe("실린 해 ⓘ(2026-11-19) — s2·verify.venue가 규칙과 같은 말을 한다", () => {
  it("s2 what은 DBLP 키에서만 · CoRR 아님 · 이어진 출처 · arXiv 달의 반년 전 ~ 두 해 뒤(상수와 같다) · S2 연도는 쓰지 않음", async () => {
    const { DBLP_YEAR_EARLY_MONTHS, DBLP_YEAR_LATE_MONTHS } = await import("@/ingest/venues");
    expect([DBLP_YEAR_EARLY_MONTHS, DBLP_YEAR_LATE_MONTHS]).toEqual([6, 24]); // 문장의 "반년 전 ~ 두 해 뒤"
    const what = JOB_META.s2.describe.what;
    expect(what).toContain("출처의 실린 해는 S2가 함께 주는 DBLP 키에서만 읽는다");
    expect(what).toContain("arXiv에 올라온 달의 반년 전 ~ 두 해 뒤 안일 때만");
    expect(what).toContain("S2의 연도는 arXiv 해라 쓰지 않는다");
  });
  it("verify.venue는 셋째 갈래(실린 해)를 순서대로 말하고, 꺼지면 실린 해 논문은 기다린다고 말한다", () => {
    const d = JOB_META["verify.venue"].describe;
    expect(d.what).toContain("출처는 있는데 실린 해가 없는 논문은 그 학회·저널에 몇 년에 실렸는지만 묻는다");
    expect(d.what).toContain("'출처 없음'이 아니라 못 정함으로 남겨");
    expect(d.when).toContain("그다음 출처는 있는데 실린 해가 없는 논문 중 그 출처에 대해 아직 답이 없는 논문, 마지막으로 출처가 없는 논문 중 본 지 90일 지난 논문");
    expect(d.when).toContain("실린 해가 없는 논문은 인박스로 가지 않고 기다린다");
  });
});
