/**
 * 잡 레지스트리의 **순수 상수 절반**(실행 구조 리뉴얼 설계 §2 · §6 "클라 번들 규율").
 *
 * 왜 둘로 쪼개나: /status/jobs 화면(클라 컴포넌트)이 잡 이름·ⓘ 세 줄·기본값을 그려야 하는데, 실행 절반
 * (src/jobs/registry.ts — hasWork·runOne·runRound)은 drizzle·러너 모듈을 끌고 와 브라우저 번들에 실을 수 없다.
 * 그래서 "무엇이 있고 어떻게 설명하나"는 여기, "어떻게 돌리나"는 registry.ts가 `JobDef = JobMeta & {…}`로
 * 이 표를 덮는다. 잡 추가 = ids.ts 1값 + 여기 1행 + registry.ts 1행(kind 디스패치 관례).
 *
 * ⚠ 값 import 금지(drizzle·@/db) — tests/jobs/registry-meta.test.ts가 소스를 읽어 핀한다.
 * describe 세 줄은 화면 ⓘ의 **전문**이다. 문장의 근거는 각 잡이 부르는 함수의 머리주석(행마다 출처 표기).
 * 사람이 바꾸는 숫자(시간당 상한)는 문장에 적지 않고, 주기(N일)는 적되 defaults와 같아야 한다(테스트가 대조).
 */
import type { JobId, LegacyJobName } from "./ids";

export type JobMode = "immediate" | "batch" | "periodic";
export type JobGroup = "llm" | "harvest";
export type JobMeta = {
  id: JobId;
  group: JobGroup;
  mode: JobMode;
  /** 표 이름(이력·신선도 카드와 같은 말). */
  label: string;
  /** ⓘ 세 줄(J6) — 무엇을 · 언제 · 왜. */
  describe: { what: string; when: string; why: string };
  /** 정책 행이 없을 때의 값. immediate·batch는 perHour만, periodic은 intervalDays만 갖는다. */
  defaults: { enabled: boolean; perHour?: number; intervalDays?: number };
  /** 공급자(claude/codex) 정책·한도 정지·일일 총량의 영향을 받는가(수확은 false). */
  usesProvider: boolean;
  /** 조용한 시간 창을 지키는가(즉시 잡·수확은 false). */
  usesWindow: boolean;
  /** 웹 표의 backlog 칸이 이 잡의 `hasWork(webCtx)`를 불러도 될 만큼 싼가(판정 R40). 즉시·검증 잡과 affiliations(대상 count 한 문장)·
   *  spotlight(존재 질의 일곱 줄)만 true — 나머지(enrich·curate·수확)는 전수 스캔·외부 호출이 껴 있어 화면 요청마다 돌리면 비싸다.
   *  false인 잡은 T7이 backlog 칸을 "—"로 그린다. true인 잡은 데몬도 판정마다 캐시 없이 다시 센다(state.ts). */
  cheapBacklog: boolean;
  /** 요약 문장의 단위(summarizeRun — T7). */
  unit: string;
  /** 부분 회차(S2 거절로 못 받은 것이 남은 회차)를 "그날 돈 것"으로 치지 않고 다시 도는가(2026-12-02 사용자 "2번은 개선해주고" — S2 수확 둘만).
   *  주기 판정의 기준이 마지막 ok가 되고(state.ts runFactsOf), 그 사이 대기는 하루 안 부분 회차 수만큼 두 배(backoff.ts jobBackoffUntil — 1·2·4·8·16시간).
   *  회차 안의 짧은 거절은 수확 반복문의 회차 끝 다시 보내기(src/ingest/harvest.ts s2RoundRetry)가 맡는다. */
  retryPartial?: true;
};

/** 수확 잡의 실패 재시도 문장 — 주기 잡 백오프(스펙 §3: 1h×2ⁿ ≤24h)를 여러 행이 같은 말로 적는다. */
const HARVEST_RETRY = "실패하면 1시간부터 두 배씩(최대 24시간) 물러났다 다시 한다.";
/** S2를 부르는 잡의 요청 간격(2026-11-25 — src/ingest/semantic-scholar.ts nextS2Interval · s2-gate.ts). */
const S2_PACING = "S2 요청은 웹과 실행기를 합쳐 한 번에 하나씩, 앞 요청이 끝나고 1초 뒤에 나간다 — 거절(429)이 이어지면 그 간격을 두 배씩(최대 16초) 늘렸다가 받으면 다시 줄인다.";
/** S2 수확 둘(s2·authors)이 S2 거절로 못 받은 것을 그날 다시 받는 규칙(2026-12-02 — src/ingest/harvest.ts s2RoundRetry · JobMeta.retryPartial). */
const S2_SAME_DAY = "그래도 못 받은 것이 남은 회차(부분)는 그날 돈 것으로 치지 않고 1시간 뒤 — 하루 안에 부분이 이어지면 2·4·8·16시간 뒤 — 다시 돌며, 끝까지 받은 회차부터 하루를 센다(2026-12-02부터).";

export const JOB_META: Record<JobId, JobMeta> = {
  // 출처: scripts/note-run.ts 머리말(note→suggest 연속) · src/notes/select-targets.ts(A 대상·noPendingIngestJob) · prompts.ts 버전 주석
  note: {
    id: "note", group: "llm", mode: "immediate", label: "정리 노트", unit: "논문",
    describe: {
      what: "준비된 논문 한 편의 본문 전체를 LLM에 넣어 정리 노트(요약·절·근거 앵커·신호)를 만들고, 성공하면 같은 논문의 연결 제안을 곧바로 이어 붙인다.",
      when: "논문이 준비되는 즉시(도착 신호)와 백로그가 남아 있는 동안, 조용한 시간과 무관하게 시간당 상한까지. 노트가 없거나 원문·노트 프롬프트 버전이 바뀐 논문이 대상이고, 인제스트 스텝이 아직 도는 논문은 기다린다.",
      why: "정리 노트가 개념·벤치마크 연결과 절 보강의 재료다. 본문 전량을 넣는 가장 비싼 호출이라 시간당 상한으로 구독 한도를 지킨다.",
    },
    defaults: { enabled: true, perHour: 20 }, usesProvider: true, usesWindow: false, cheapBacklog: true,
  },
  // 출처: src/notes/select-targets.ts(B 대상 = 노트 있음 ∧ suggestVersion 불일치) · note-run.ts 머리말 "suggest가 필요한 이유"
  suggest: {
    id: "suggest", group: "llm", mode: "immediate", label: "연결 제안", unit: "논문",
    describe: {
      what: "이미 저장된 정리 노트(절·신호)만 LLM에 넣어 개념·태스크·벤치마크 연결 제안을 다시 뽑는다. 기존 어휘는 자동 연결, 새 이름은 인박스 카드가 된다.",
      when: "노트는 있는데 연결 제안 프롬프트 버전이 현행과 다른 논문이 있으면 즉시, 조용한 시간과 무관하게 시간당 상한까지.",
      why: "제안 프롬프트만 고쳤을 때 비싼 정리 노트까지 재생성하면 검증을 통과한 앵커를 버리게 된다. 저장된 노트로 싼 호출만 다시 한다.",
    },
    defaults: { enabled: true, perHour: 20 }, usesProvider: true, usesWindow: false, cheapBacklog: true,
  },
  // 출처: src/classify/enrich-targets.ts 머리주석(후보 = 새 논문 ∨ 프롬프트 버전) · src/notes/run-enrich.ts(한 종)
  enrich: {
    id: "enrich", group: "llm", mode: "batch", label: "절 보강", unit: "개념",
    describe: {
      what: "개념·태스크·벤치마크 페이지의 절(정의·역사·쓰임·관련)을 연결 논문의 노트 발췌로 LLM이 보강한다. 한 번 호출에 한 종이다.",
      when: "마지막 검토 뒤 새 논문이 붙었거나 보강 프롬프트 버전이 바뀐 대상이 있을 때, 조용한 시간 창 안에서 시간당 상한까지.",
      why: "새 논문이 들어와도 페이지가 낡은 채 남지 않게 하되, 논문이 많은 개념이 매번 구독을 태우지 않도록 새 재료가 있을 때만 다시 묻는다.",
    },
    defaults: { enabled: true, perHour: 10 }, usesProvider: true, usesWindow: true, cheapBacklog: false,
  },
  // 출처: src/verify/benchmark/select.ts(카드 최초 created_at asc · auto 2버킷) · src/verify/verifier.ts(목록 순서 = 예산 우선) · 스펙 §1 굶김
  "verify.benchmark": {
    id: "verify.benchmark", group: "llm", mode: "batch", label: "벤치마크 검증", unit: "제안",
    describe: {
      what: "정리 노트가 제안한 새 벤치마크(인박스 카드)를 웹 검색으로 확인해 생성·기존 벤치마크로 접기·거절한다. 어휘 일치·거절 명부 일치는 LLM 없이 먼저 처리한다.",
      when: "대기 중인 새 벤치마크 제안이 있을 때, 조용한 시간 창 안에서 시간당 상한까지. 카드가 먼저 온 순서로 처리한다.",
      why: "사람 검수 없이 벤치마크 어휘를 넓히되 같은 벤치마크가 이름만 달리 여러 행으로 갈라지지 않게 한다. 검증기 셋이 예산 하나를 앞에서부터 나눠 쓰던 굶김을 끊으려 잡을 따로 둔다.",
    },
    defaults: { enabled: true, perHour: 5 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/verify/author/select.ts(서재 ≥ AUTHOR_ENTITY_MIN_PAPERS(3) ∧ s2 ∧ snapshot · 갱신 요청 · attempts<3 · 지금 소속 다시 찾기 버킷 1·4 —
  //       AFFILIATION_RECHECK_DAYS(30)) · apply.ts(소속은 규칙·페이지 확인 뒤에만 · 걸린 제안은 사유와 함께 인박스로) · prompt.ts buildAffiliationPrompt ·
  //       src/authors/worth-asking.ts(인박스는 팀 보고서를 뺀 서재 3편 이상만 — 선별은 그대로) · 저자 스펙 §16·§16.6 · 스펙 §1(0/113)
  "verify.author": {
    id: "verify.author", group: "llm", mode: "batch", label: "저자 검증", unit: "저자",
    describe: {
      what: "서재 논문 3편 이상 저자의 신원을 S2와 웹 검색으로 확인해 프로필(누구인가)을 쓰고, 교정·모호 판정을 남긴다. 지금 소속은 그 소속을 직접 적은 페이지를 받아 문장을 확인한 뒤에만 적고, 확인하지 못하면 찾은 페이지·문장과 그 까닭을 인박스 저자 흐름에 남긴다. 그렇게 남은 저자는 지금 소속만 묻는 짧은 호출로 다시 찾는다(신원·프로필은 건드리지 않는다). 마지막 검토 뒤 그 저자의 서재 논문이 늘면 '내 서재에서' 절만 짧은 호출로 다시 쓴다(웹 검색 없이 서재 논문만 보고 — 신원·소개·링크·소속은 건드리지 않는다). 글 규율이 생기기 전에 쓴 '내 서재에서'가 규율(500자 안쪽 · 화면에 쓰지 않는 말)을 어기면 새 논문이 없어도 한 번 다시 쓴다. 처음 쓰는 칸에는 '바꿀 것 없음'을 받지 않는다 — 본문을 쓰거나, 쓸 자료를 찾지 못했으면 무엇을 찾아봤는지 남긴다.",
      when: "최초 검증 전이거나 [갱신]이 요청된 저자(자동 시도 3회 미만)가 있을 때, 조용한 시간 창 안에서 시간당 상한까지. 지금 소속이 사람 확인을 기다리는 저자는 [갱신]·인박스 '다시 찾기' 요청이면 곧바로, 요청이 없어도 마지막 확인에서 30일이 지나면 지금 소속만 다시 묻는다('모름으로 두기'로 닫은 저자는 다시 묻지 않는다). '내 서재에서'는 마지막 검토가 보지 못한 서재 논문이 생긴 저자를 새 논문이 많은 순으로, 그다음 규율을 어긴 옛 글을 다시 쓴다(사람이 고친 절은 그대로).",
      why: "이름이 같은 다른 사람을 한 페이지에 섞지 않게 하는 확인이다. 벤치마크 검증이 예산을 먼저 먹어 저자 검증이 한 건도 돌지 못하던 굶김(113명 중 0)을 끊는다. 지금 소속은 프로필 전체를 다시 쓰는 무거운 호출의 한 칸으로는 제대로 찾지 않아(2026-11-24 소속 카드 27건 중 22건은 소속을 찾은 이야기조차 없었다) 따로 짧게 묻는다. 인박스에는 팀 보고서를 뺀 서재 논문이 3편 이상인 저자만 올린다 — 검증은 그대로 다 한다. '내 서재에서'를 새 논문에 맞춰 다시 쓰는 것은 아래 서재 논문 목록(늘 지금 값)과 글이 어긋나지 않게 하려는 것이다(2026-11-27 실측: 430명 중 48명이 글을 쓴 뒤 서재 논문이 더 붙어 있었다).",
    },
    defaults: { enabled: true, perHour: 5 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/jobs/runners/affiliations.ts 머리주석(대상 = 첫 쪽 PRINTED_MIN_FIRST_PAGE(200)자 이상 ∧ (안 읽음 ∨ 실패 기록 attempts < PRINTED_MAX_ATTEMPTS(3)) ·
  //       새 논문 먼저 · 호출 실패는 시도로 세지 않고 단위 억제 · 저자 목록 다름 → s2_fetched_at null · 읽기마다 applySeedAliases) ·
  //       src/institutions/printed.ts(프롬프트·파서·적용 — now_at은 논문 당시 소속이 아니다 · 팀 바이라인은 적힌 이름 그대로) ·
  //       src/ingest/paper-authors.ts(S2 저자 목록이 바뀌면 읽기 원본을 비운다) · 기관 스펙 §14·§15
  // batch 회차 잡(spotlight·recommend와 같은 결) — 읽기 하나를 적용할 때마다 씨앗 적용이 새 표기를 원장에 들이고 링크를 다시 만든다(회차 도중
  // 데몬이 내려가도 적용한 읽기의 링크가 남게 — runners/affiliations.ts 머리주석).
  affiliations: {
    id: "affiliations", group: "llm", mode: "batch", label: "첫 쪽 소속 읽기", unit: "논문",
    describe: {
      what: "논문 첫 쪽 글과 서재의 저자 목록(위치:이름)을 함께 LLM에 보여, 첫 쪽에 그 저자로 적힌 소속(저자 칸·소속 각주·메일 도메인·팀 바이라인)을 읽어 저자 행의 소속으로 쓴다. '현재 …' 각주는 논문 당시 소속으로 치지 않고, 그 판 날짜의 소속 관측으로 남긴다. 서재가 받은 PDF가 고쳐 올린 판(v2 이후)이면 arXiv에서 v1 PDF의 첫 쪽을 한 번 받아 함께 읽는다 — 논문 당시 소속은 v1에서 정하고, 뒤 판에만 적힌 소속은 그 판 날짜의 이후 소속 관측으로 남긴다. 호출은 논문 한 편에 1회, 뒤 판과 v1을 둘 다 처음 읽는 논문만 2회이고 웹 검색은 하지 않는다. 논문 한 편을 읽을 때마다 새 소속 표기를 기관 승격 대기열에 들이고 논문-기관 링크를 다시 만든다. 첫 쪽 저자가 서재 저자 목록과 다른 사람들로 읽히면(S2가 다른 논문의 저자를 붙인 경우) S2 id가 있는 논문은 다음 S2 계량 회차가 그 논문의 저자를 다시 받게 한다.",
      when: "첫 쪽 글이 200자 이상 있는 논문 중 아직 안 읽었거나 답을 못 읽은(자동 시도 3회 미만) 논문이 있을 때, 새 논문부터, 조용한 시간 창 안에서 시간당 상한까지 한 회차에 여러 편. S2가 저자 목록을 바꿔 준 논문은 읽은 값이 비워져 다시 읽는다. 뒤 판만 읽어 둔 논문은 v1을 읽을 때까지 다시 대상이 된다(v1을 받지 못한 시도 3회면 뒤 판 값을 그대로 둔다). 호출 자체가 실패한 논문은 시도로 세지 않고 잠시 건너뛴다.",
      why: "S2가 주는 저자 소속은 저자가 프로필에 적은 날짜 없는 값이라 그 저자의 모든 논문에 같은 기관이 붙는다(2016년 Google 논문에 Stanford가 섞였다). 논문 당시 소속은 그 논문 첫 쪽에 적힌 것 하나만 원천으로 두어 기관 링크·이동·순위·논문 페이지가 같은 값을 보게 한다. 팀 바이라인(Qwen Team 등)은 적힌 이름 그대로 두고, 모기업으로 접는 일은 기관 승격이 한다.",
    },
    defaults: { enabled: true, perHour: 20 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/verify/institution/select.ts(승격 INSTITUTION_PROMOTE_BATCH(20)씩 · 서재 ≥ INSTITUTION_ENTITY_MIN_PAPERS(3) · attempts<3)
  "verify.institution": {
    id: "verify.institution", group: "llm", mode: "batch", label: "기관 검증", unit: "기관",
    describe: {
      what: "소속 표기 원문을 20개씩 묶어 기관으로 승격하고, 서재 논문 3편 이상 기관의 프로필(어떤 곳인가)을 웹 검색으로 쓴다. 마지막 검토 뒤 그 기관의 서재 논문이 늘면 '내 서재에서' 절만 짧은 호출로 다시 쓴다(웹 검색 없이 서재 논문·해마다 영역·상위 저자·오간 사람만 보고 — 소개·링크는 건드리지 않는다). 산하를 둔 기관의 서재 논문은 산하 기관 논문까지 센다(페이지와 같은 묶음). 글 규율이 생기기 전에 쓴 '내 서재에서'가 규율을 어기면 새 논문이 없어도 한 번 다시 쓴다. 처음 쓰는 칸에는 '바꿀 것 없음'을 받지 않는다 — 본문을 쓰거나, 쓸 자료를 찾지 못했으면 무엇을 찾아봤는지 남긴다.",
      when: "승격 대기 소속 표기나 최초 검증 전·[갱신] 요청 기관(자동 시도 3회 미만)이 있을 때, 조용한 시간 창 안에서 시간당 상한까지. '내 서재에서'는 마지막 검토가 보지 못한 서재 논문이 생긴 기관을 새 논문이 많은 순으로, 그다음 규율을 어긴 옛 글을 다시 쓴다(사람이 고친 절은 그대로).",
      why: "흔들리는 소속 표기를 기관 하나로 모아 서재를 기관 축으로 읽게 한다. 저자·벤치마크 검증과 예산을 나눠 쓰지 않도록 잡을 따로 둔다. '내 서재에서'를 새 논문에 맞춰 다시 쓰는 것은 페이지의 논문 목록(늘 지금 값)과 글이 어긋나지 않게 하려는 것이다(2026-11-27 실측: 검토한 기관 90곳 중 34곳이 그 뒤 서재 논문이 더 붙어 있었다).",
    },
    defaults: { enabled: true, perHour: 5 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/verify/citation/select.ts(CITATION_AWAITING_LLM · CITATION_VERIFY_BATCH(20)씩) · apply.ts(same→승인·different→거절·unsure→대기 —
  //       사람 판정과 같은 decideCitationIdentity) · src/citations/awaiting.ts(잡이 꺼지면 pending 전부가 사람 대기) · 인박스 스펙 §7
  "verify.citation": {
    id: "verify.citation", group: "llm", mode: "batch", label: "인용 검증", unit: "묶음",
    describe: {
      what: "규칙이 신원을 확정하지 못한 인용 쌍(참고문헌 발췌가 서재의 그 논문인지)을 20쌍씩 묶어 LLM이 같은 논문·다른 논문·못 정함으로 판정한다. 같으면 승인, 다르면 거절하고 못 정한 쌍만 인박스 인용 확인에 남긴다. 웹 검색 없이 발췌·매칭 근거·서재 서지만 본다.",
      when: "LLM이 아직 보지 않은 대기 쌍(자동 시도 3회 미만, 사람이 되돌린 쌍 제외)이 있을 때, 조용한 시간 창 안에서 시간당 상한까지. 끄면 대기 쌍 전부가 인박스 인용 확인으로 간다.",
      why: "인용 확인은 정답이 있는 사실 확인이라 기계가 먼저 판정하고 못 정한 것만 사람이 본다. 판정은 사람 판정과 같은 되돌리기 경로를 타서, 인박스의 LLM 판정 목록에서 되돌린 쌍은 다시 묻지 않고 사람 대기로 간다.",
    },
    defaults: { enabled: true, perHour: 5 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/verify/venue/select.ts(loadVenueGap().llmTurn — ① 출처 미연결 후보 중 안 본 논문 ② 출처가 없는 논문 중 안 본 논문(첫 확인은 전부)
  //       ③ 출처는 있는데 실린 해가 없는 논문 중 그 출처에 아직 답이 없는 논문(isYearlessVenueTarget — 2026-11-19) ④ 90일 지난 재확인(발표 3년 이내 ∧
  //       연속 2회 출처 없음 전까지 — venueRecheckStop) · 시도<3 · overruled 제외) · apply.ts(근거 URL 실측 → applyVenue 원천 llm · 모든 답은 venue_check ·
  //       실린 해 물음은 출처 없음을 남기지 않는다 — applyYearVerdict) · src/ops/venue-awaiting.ts · 인박스 스펙 §7
  "verify.venue": {
    id: "verify.venue", group: "llm", mode: "batch", label: "출처 검증", unit: "논문",
    describe: {
      what: "출처(학회·저널)가 정본에 연결되지 않은 논문을 한 편씩 웹 검색으로 확인해 어디에 실렸는지(기존 출처 또는 새 출처·게재 연도)를 정하고, 근거 URL이 실제로 열리면 출처를 붙인다. 아직 어디에도 실리지 않았거나 못 정한 논문은 그 답만 남긴다. 출처는 있는데 실린 해가 없는 논문은 그 학회·저널에 몇 년에 실렸는지만 묻는다 — 근거 URL(DBLP 항목·proceedings·OpenReview·ACL Anthology·PMLR 먼저)이 열리면 해를 채우고(근거가 있으면 출처를 바로잡는다), 실린 기록을 찾지 못하면 '출처 없음'이 아니라 못 정함으로 남겨 인박스 출처 확정으로 보낸다. 출처가 없는 논문의 재확인은 발표 3년 이내 논문만, '출처 없음' 답이 2회 연속이면 멈추고 그 사유를 인박스 카드에 적는다.",
      when: "출처 미연결 후보 중 아직 안 본 논문이 먼저, 그다음 출처가 없는 논문 중 아직 안 본 논문(첫 확인은 발표 연도와 무관하게 한 번), 그다음 출처는 있는데 실린 해가 없는 논문 중 그 출처에 대해 아직 답이 없는 논문, 마지막으로 출처가 없는 논문 중 본 지 90일 지난 논문(재확인은 발표 3년 이내이고 '출처 없음' 답이 2회 연속이 아닐 때만)이 있을 때(자동 시도 3회 미만, 사람이 되돌린 논문 제외), 조용한 시간 창 안에서 시간당 상한까지. 한 편에 웹 검색을 여러 번 하는 무거운 호출이라 기본 상한을 다른 검증 잡보다 낮게 둔다. 끄면 출처 미연결 후보 전부가 인박스 출처 확정으로 가고, 실린 해가 없는 논문은 인박스로 가지 않고 기다린다.",
      why: "출처 확정은 정답이 있는 사실 확인이라 기계가 먼저 정하고 못 정한 것만 사람이 본다. 실린 해는 S2 계량 잡이 DBLP 키로 LLM 없이 먼저 채우고, 그 키가 해를 말하지 않는 논문(arXiv 전용 표기 CoRR 등)만 여기서 묻는다 — 같은 출처는 한 번 답하면 다시 묻지 않는다. 사람의 지정과 학회 수확이 LLM의 지정을 이기고, 인박스의 LLM 지정 목록에서 되돌린 논문은 다시 묻지 않고 사람 대기로 간다.",
    },
    // perHour 2 — 논문 한 편이 웹 검색 여러 턴이라 묶음 1호출인 인용 검증(5)보다 무겁다(2026-10-04 최종 리뷰).
    defaults: { enabled: true, perHour: 2 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/curate/run.ts 머리주석(묶음 한 장당 호출 1) · src/curate/candidates.ts(fresh·recheck·pairs · freshBatchesFor — 목표 35일·5회차, 안전판 CURATE_FRESH_MAX_BATCHES 40 · CURATE_RECHECK_MAX_BATCHES 10) · schedule.ts 구 간격 표(curate 7일)
  curate: {
    id: "curate", group: "llm", mode: "periodic", label: "개념 큐레이션", unit: "회차",
    describe: {
      what: "개념 목록을 규칙으로 추린 세 묶음(아직 안 보인 개념·다시 볼 개념 — 이미 보인 개념 중 아직 개별로 안 봤거나 그 뒤 본문이 바뀐 것, 논문 편수와 무관·임베딩이 가까운 쌍)을 LLM에 보여 병합·개명·제안을 적용한다. 묶음 한 장(후보 30)마다 호출 1회 — 안 보인 개념이 밀려 있으면 그 묶음을 여러 장으로 늘린다: 개념마다 생긴 지 5주 안에 실리도록 다섯 회차에 나눠 싣고(밀린 수와 무관하게 약 5회차에 한 바퀴), 60종 이하면 그 회차에 전부 싣는다. 다시 볼 개념도 30종씩 여러 장으로 그 회차에 싣고, 10장(300종)을 넘는 것은 다음 회차로 넘긴다. 묶음 호출은 한 번에 하나씩 순서대로 나간다.",
      when: "마지막 성공에서 7일이 지났고 후보가 있을 때, 조용한 시간 창 안에서 한 회차 — 후보는 안 보인 개념, 이미 보였지만 아직 개별로 안 봤거나 개별로 본 뒤 본문이 바뀐 개념, 아직 '다르다'로 답하지 않았거나 그 뒤 본문이 바뀐 가까운 쌍이다. [지금 실행]은 주기를 무시한다.",
      why: "자동 승인이 만든 거친 개념·파편·이름만 다른 같은 개념을 주기적으로 정리해 개념 층을 깨끗하게 유지한다.",
    },
    defaults: { enabled: true, intervalDays: 7 }, usesProvider: true, usesWindow: true, cheapBacklog: false,
  },
  // (구 judge 잡 — Ollama qwen3:14b 인용 판정 — 은 2026-09-24 은퇴: LEGACY_JOB_LABELS·ids.ts LEGACY_JOB_NAMES 참조)
  // 출처: 구 주간 cwc 스텝(harvestCwcBatch + seedCwcBenchmarks — 실행 구조 리뉴얼 Task 10에서 은퇴) · src/jobs/coverage.ts(목표 최대 나이 →
  //       회차 크기 ⌈대상 × 주기 ÷ 목표⌉, 10-03) · src/ingest/harvest-cwc.ts(cwcFetchedAt 오래된 순·arXiv 보유만)
  cwc: {
    id: "cwc", group: "harvest", mode: "periodic", label: "CWC 리더보드", unit: "회차",
    describe: {
      what: "CWC에서 arXiv 논문(가장 오래 안 본 순)의 태스크·메서드·평가·코드 저장소를 받아 오고(순위는 수확 회차마다 이력에 한 점 — 하루에 한 점까지), 실려 온 벤치마크 문자열을 엔티티·링크로 승격한다.",
      when: `마지막 성공에서 1일마다 한 회차 — 회차 크기는 ⌈대상 × 주기 ÷ 목표 14일⌉이라 논문마다 14일 안에 다시 본다. ${HARVEST_RETRY}`,
      why: "리더보드·평가·저장소가 벤치마크 어휘와 GitHub 수확의 재료다. 커서 없이 오래된 순 재호출만으로 서재 전체를 돈다. 리더보드 순위는 며칠 단위로 바뀌지 않아 목표를 2주로 둔다.",
    },
    // 매일 한 회차 — 회차 크기가 서재 크기와 주기를 따라간다(주기를 늘리면 한 회차가 그 날수만큼 커진다 — 사용자 결정 10-03 "상한 × 주기 ≥ 대상 수").
    defaults: { enabled: true, intervalDays: 1 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/ingest/github.ts githubTargets(공식 ∪ 논문별 최다 스타) · harvestGithubStats(stale-first·레이트 임계 조기 중단·repo_star_history 한 점 — history-gap.ts) ·
  //       src/jobs/coverage.ts(목표 최대 나이 · 예산 githubBatchLimit → achievableDays)
  github: {
    id: "github", group: "harvest", mode: "periodic", label: "GitHub 속도", unit: "회차",
    describe: {
      what: "공식 저장소와 논문별 최다 스타 저장소의 GitHub 지표를 측정이 가장 오래된 것부터 한 회차 크기만큼 갱신한다(스타 수는 수확 회차마다 이력에 한 점 — 하루에 한 점까지). 레이트 잔량이 임계 아래면 일찍 멈춘다.",
      when: `마지막 성공에서 1일마다 한 회차 — 회차 크기는 ⌈대상 × 주기 ÷ 목표 4일⌉이되 레이트 예산(토큰이 없으면 무인증 한도)을 넘지 않는다. 예산이 모자라면 실제로 지킬 수 있는 날수를 범위 줄이 보인다. ${HARVEST_RETRY}`,
      why: "논문 주변 코드가 얼마나 빨리 크는지(스타·활동)를 신선하게 유지한다.",
    },
    // s2와 같은 이유(매일 한 회차 · 회차 크기는 coverage.ts가 계산). 무인증 60콜/h 예산 안에서 회차가 한 시간에 끝나도록 githubBatchLimit이 상한이다.
    defaults: { enabled: true, intervalDays: 1 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/ingest/conferences.ts harvestConferences 머리주석(sha 비교 · 성공 시에만 sha 기록) · schedule.ts(conferences 14)
  conferences: {
    id: "conferences", group: "harvest", mode: "periodic", label: "학회 라벨", unit: "회차",
    describe: {
      what: "학회 목록을 최신화하고 데이터셋 sha가 바뀐 학회만 전량 스캔해 서재 논문에 학회 라벨을 붙인다.",
      when: `마지막 성공에서 14일마다 한 회차. ${HARVEST_RETRY}`,
      why: "학회 발표 여부는 드물게 바뀐다. sha가 같으면 스캔을 건너뛰고, 스캔이 성공했을 때만 sha를 적어 중간 실패는 다음 회차가 다시 잡는다.",
    },
    defaults: { enabled: true, intervalDays: 14 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: 구 주간 s2 스텝(fillS2ForFallbackPapers 10 → harvestBatch → applySeedAliases — Task 10에서 은퇴) · harvest.ts 머리주석 · 판정 R9(partial = 429·5xx·네트워크) ·
  //       harvest.ts receptionWanted(인용 맥락 — 피인용 0편은 묻지 않음 · 꽉 찬 논문은 RECEPTION_FULL_REFRESH_DAYS 30일, 2026-11-25) ·
  //       src/ingest/venues.ts applyS2Venue·dblpVenueYear(실린 해 = DBLP 키 — DBLP_YEAR_EARLY_MONTHS 6 · DBLP_YEAR_LATE_MONTHS 24, 2026-11-19) ·
  //       src/jobs/coverage.ts(목표 최대 나이 → 재수확 회차 크기 ⌈대상 × 주기 ÷ 목표⌉, 10-03) ·
  //       src/ingest/paper-authors.ts(저자 행 교체 — S2 소속 문자열은 paper_authors에 안 쓴다 · 저자 목록이 바뀌면 첫 쪽 읽기 원본을 비운다 · 기관 스펙 §15.1)
  s2: {
    id: "s2", group: "harvest", mode: "periodic", label: "S2 계량", unit: "회차",
    describe: {
      what: "S2 id가 없는 폴백 논문 10편에 arXiv ID로 S2를 한 번씩 두드린 뒤, 가장 오래 안 본 논문부터 한 회차 크기만큼 계량·저자·출처를 갱신하고(계량은 회차 논문을 한 요청에 묶어 받는다 · 참고문헌은 S2의 참고문헌 수가, 인용 맥락은 피인용 수가 지난번과 달라졌을 때만 다시 받는다 — 참고문헌은 S2가 0편이라 하면 묻지 않고 S2가 목록을 비워 준 논문은 수가 그대로여도 30일에 한 번 다시 묻는다 · 인용 맥락은 피인용 0편이면 묻지 않고 30문장이 꽉 찬 논문은 30일에 한 번만 받는다. 참고문헌은 S2 목록과 PDF 서지 파싱분이 같은 표 하나다 — S2가 1건 이상 주면 그것으로 바꾸고, 아니면 참고문헌이 하나도 없는 논문만 PDF 서지를 파싱해 채운다), 대화 포착에서 S2가 답하지 못했던 ref를 10개까지 다시 물어 찾으면 서재에 잇는다. 출처의 실린 해는 S2가 함께 주는 DBLP 키에서만 읽는다 — 키가 그 학회·저널의 것(arXiv 전용 표기 CoRR가 아니고 이어진 출처와 같은 곳)이고 그 해가 arXiv에 올라온 달의 반년 전 ~ 두 해 뒤 안일 때만 쓰고(S2의 연도는 arXiv 해라 쓰지 않는다), 그 밖에는 적힌 해를 그대로 둔다. 저자를 갱신할 때 S2가 주는 소속 문자열은 저자 행에 쓰지 않고 같은 저자의 첫 쪽 소속을 그대로 옮긴다(S2 값은 S2 프로필 소속이 빈 저자에게 표시용으로만 채운다). 저자 목록이 바뀐 논문은 첫 쪽에서 읽은 값을 비워 첫 쪽 소속 읽기 잡이 새 저자 목록으로 다시 읽게 하고, 회차 끝에 논문-기관 링크를 다시 만든다.",
      when: `마지막 성공에서 1일마다 한 회차 — 회차 크기는 ⌈대상 × 주기 ÷ 목표 10일⌉이라 논문마다 10일 안에 다시 본다(10-03까지는 주 10편이라 한 논문이 열 주에 한 번이었다). S2가 거절한(429·5xx·네트워크) 논문은 뒤 논문을 다 본 뒤, 바로 앞 요청이 통과했으면 회차 끝에 한 번 더 보낸다. ${S2_SAME_DAY} ${S2_PACING}`,
      why: "인용 수·출처·참고문헌이 지도와 인용 재구축의 재료고, 기록 갱신 소식은 재수확이 와야 생긴다. S2가 나중에 색인한 폴백 논문도 계량이 영영 비지 않게 하고, 대화 포착이 S2 거절(429)로 놓친 논문도 사람 손 없이 다시 찾는다. S2의 저자 소속은 저자가 프로필에 적은 날짜 없는 값이라 논문의 소속으로 쓰지 않는다 — 논문 당시 소속은 그 논문 첫 쪽에 적힌 것이 원천이다.",
    },
    // 매일 한 회차 — 회차 크기가 서재 크기와 주기를 따라간다(주기를 늘리면 한 회차가 그 날수만큼 커진다 — 사용자 결정 10-03 "상한 × 주기 ≥ 대상 수").
    // 포착 다시 묻기(2026-11-08 — capture.ts recaptureTransient, RECAPTURE_PER_ROUND 10)도 이 잡의 한 갈래다: 같은 S2 회로·간격·이력 줄을 쓰려고 새 잡을 두지 않았다.
    defaults: { enabled: true, intervalDays: 1 }, usesProvider: false, usesWindow: false, cheapBacklog: false, retryPartial: true,
  },
  // 출처: src/ingest/harvest.ts harvestAuthorProfiles 머리주석(Top ∪ 서재 3편+ · author_fetched_at 오래된 순 · 묶음 수확(11-25) · 받은 저자만 기록 ·
  //       전 저자 크롤 금지) · src/jobs/coverage.ts(목표 최대 나이 → 회차 크기 ⌈대상 × 주기 ÷ 목표⌉, 10-04 · 목표 7 → 21일, 12-02)
  authors: {
    id: "authors", group: "harvest", mode: "periodic", label: "저자 프로필", unit: "회차",
    describe: {
      what: "Top 저자와 서재 논문 3편 이상 저자(S2 id 보유)의 상세·논문 목록 스냅숏을 가장 오래 안 본 저자부터 한 회차 크기만큼 S2에서 받는다. 한 요청에 저자 여럿을 묶어 받고(묶음이 답하지 못한 저자만 한 명씩), 상세와 논문 목록을 다 받은 저자만 기록한다.",
      when: `마지막 성공에서 1일마다 한 회차, 대상 저자가 없으면 돌지 않는다 — 회차 크기는 ⌈대상 × 주기 ÷ 목표 21일⌉이라 저자마다 21일 안에 다시 본다(2026-12-02까지는 이 목표가 7일이었다). S2가 한 묶음을 거절하면(429·5xx·네트워크) 다른 묶음을 다 보낸 뒤, 바로 앞 요청이 통과했으면 그 묶음을 회차 끝에 한 번 더 보낸다. ${S2_SAME_DAY} 못 받은 저자는 다음 회차의 맨 앞이다. ${S2_PACING} ${HARVEST_RETRY}`,
      why: "지표·소속·프로필 스냅숏이 저자 검증과 저자 페이지의 재료다. 전 저자 크롤은 금지라 대상을 좁혀 두고, 한 회차가 상주 실행기를 오래 붙잡지 않도록 대상을 21일에 나눠 돈다. 저자 지표와 논문 목록은 몇 주 단위로 바뀌어 목표를 3주로 둔다 — 하루에 받는 저자가 7일이던 때의 3분의 1이다.",
    },
    // s2와 같은 이유(매일 한 회차 · 회차 크기는 coverage.ts가 계산). 7 → 1(10-04): 대상 전원을 한 회차에 돌면 20~25분 동안 데몬의 다른 잡이 전부 섰다.
    defaults: { enabled: true, intervalDays: 1 }, usesProvider: false, usesWindow: false, cheapBacklog: false, retryPartial: true,
  },
  // 출처: src/citations/build.ts buildCitationsForCorpus 머리주석(LLM 0콜·S2 0콜 · approved/rejected 신원 불변 · needsLlm은 build가 싣는다) ·
  //       buildCitationsForPaper 머리주석(인입 graph 단계의 증분 — 그 논문이 낀 쌍만, 10-03) · 주기 1일(10-04 — 외부 호출 0·약 2초짜리 로컬 계산)
  rebuild: {
    id: "rebuild", group: "harvest", mode: "periodic", label: "인용 재구축", unit: "회차",
    describe: {
      what: "코퍼스 전 쌍의 인용을 저장된 본문·신호로 다시 파생한다(LLM·S2 호출 0). 사람이 승인·거절한 쌍은 건드리지 않는다. 새 논문이 낀 쌍은 들어올 때 인입 체인(graph 단계)이 바로 계산하므로, 이 잡은 안전망이다.",
      when: `마지막 성공에서 1일마다 한 회차 — 외부 호출 없이 몇 초면 끝나는 로컬 계산이다. ${HARVEST_RETRY}`,
      why: "S2 재수확으로 바뀐 기존 논문의 참고문헌과 탐지 규칙 변경은 그 논문 하나만 다시 봐서는 안 잡히므로 전 쌍에 반영한다. 계산이 싸서 매일 돈다 — S2 재수확이 매일 갈아 끼우는 참고문헌과 규칙 변경이 다음 날 반영된다. 지도의 인용 엣지가 한 원천에서 일관되게 나오게 하고, 규칙이 성격을 못 정한 인용(인용 확인의 중요도 덱)도 여기서 표시된다.",
    },
    // 14 → 1(10-04): 외부 호출 0·약 2초짜리 로컬 계산인데 s2 재수확(매일)·규칙 변경의 반영이 최대 14일 뒤였다. 새 논문의 쌍은 여전히 인입 graph 단계가 즉시 계산한다.
    defaults: { enabled: true, intervalDays: 1 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/ingest/citation-history.ts snapshotCitationCounts 머리주석(대상 = shelved 아님 ∧ s2_id · `/paper/batch` 500편/요청 · 이력 점만 —
  //       papers.citation_count는 s2 재수확의 변경 감지 표지라 안 쓴다 · 영향력 인용 수는 바뀌면 쓴다) · src/ingest/semantic-scholar.ts S2_BATCH_MAX ·
  //       harvest.ts 판정(partial = 429·5xx·네트워크) · 2026-10-23 혜성 3묶음(사용자: 주간 전체 재측정은 부하 — s2 재수확과 분리)
  "citations.snapshot": {
    id: "citations.snapshot", group: "harvest", mode: "periodic", label: "인용 수 스냅숏", unit: "회차",
    describe: {
      what: "지도에 걸린 서재 논문(S2 id 보유) 전부의 인용 수를 S2 묶음 요청(한 번에 500편)으로 다시 재어 인용 수 이력에 하루 한 점을 찍고, 영향력 인용 수가 바뀌었으면 고친다. 회차당 요청은 대상 ÷ 500(올림)번뿐이다.",
      when: `마지막 성공에서 3일마다 한 회차 — 대상 전부를 한 회차에 잰다. S2가 일부 묶음을 거절하면(429·5xx·네트워크) 부분으로 남기고 다음 틱에 다시 잰다. ${HARVEST_RETRY}`,
      why: "지도의 혜성은 최근 4주 인용 속도(이력 두 점의 차)로 뜬다. 편당 여러 요청을 쓰는 S2 재수확과 따로 가볍게 재어 점을 촘촘히 한다. 별 크기에 쓰는 인용 수는 재수확이 고친다 — 재수확은 지난 값과 비교해 기록 갱신 소식을 내고 인용 맥락을 다시 받을지 정하기 때문이다.",
    },
    defaults: { enabled: true, intervalDays: 3 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/spotlight/run.ts 머리주석(collect → filter → score → store · 수집기 격리) · spotlightHasWork(원천 일곱 · 24시간 —
  //       새 개념·인용 재구축·메모·하이라이트·방문은 탐침 밖이라 24시간 쪽) ·
  //       src/jobs/runners/spotlight.ts(batch 모드의 회차 잡 · 수집기 전부 실패 = failed → 회차 잡 백오프 jobBackoffUntil)
  spotlight: {
    id: "spotlight", group: "harvest", mode: "batch", label: "스포트라이트", unit: "회차",
    describe: {
      what: "개념 원장·절 이력·저자와 기관 원장·변경 소식·LLM 인용 판정·추천 묶음과 서재 재료에서 홈 스포트라이트 후보 카드를 종류별 수집기로 다시 모아, 거르고 기본 점수를 매겨 카드 표에 넣고 이번에 안 나온 카드는 닫는다. LLM·외부 호출은 없다.",
      when: `마지막 성공 회차가 시작된 뒤 원천 표에 카드를 바꿀 새 행이 생겼거나 24시간이 지났을 때, 조용한 시간과 무관하게 시간당 상한까지. ${HARVEST_RETRY}`,
      why: "홈은 요청마다 무거운 계산을 하지 않고 카드 표만 읽는다. 개념 원장·정의 절 이력·저자와 기관 원장·변경 소식에 새 행이 생기거나 LLM이 인용을 판정하거나 저자 프로필 수확이 돌거나 추천 묶음이 생기거나 처리되면 다음 판정에 돌고, 새 개념·인용 재구축·메모·하이라이트·방문처럼 그 밖에서 바뀌는 재료는 최대 24시간 뒤에 반영된다. 수집기 하나가 실패해도 그 종류만 건너뛴다.",
    },
    defaults: { enabled: true, perHour: 12 }, usesProvider: false, usesWindow: false, cheapBacklog: true,
  },
  // 출처: src/jobs/runners/recommend.ts 머리주석(관심 모델 → 후보 풀 → LLM 가점 → 처리 안 된 묶음이면 풀만 → 순위 → 묶음 · hasWork = 전체 회차 7일
  //       RECOMMEND_INTERVAL_DAYS) · src/recommend/pool.ts(RECOMMEND_S2_BUDGET 100 · S2REC_MAX_CALLS 20 · SEARCH_MAX_CALLS 8 · DETAIL_PER_ROUND 80) ·
  //       src/recommend/llm-hint.ts(RECOMMEND_LLM_PER_ROUND 6) · 2026-10-21 추천 스펙 §0·§5·§5b
  // 2묶음(10-21): LLM 가점이 들어와 공급자 잡이 됐다(usesProvider — 정책 공급자·한도 정지·일일 총량) → LLM 그룹·batch 모드의 회차 잡(spotlight와 같은 결 —
  // 도는 때는 데이터 조건 hasWork가 정한다). perHour 2 = 조건이 서 있어도 한 시간에 두 회차까지.
  recommend: {
    id: "recommend", group: "llm", mode: "batch", label: "추천", unit: "회차",
    describe: {
      what: "서재 밖 논문(서재 참고문헌의 빈틈·서재를 인용한 논문·S2 추천·과제 이름으로 찾은 최근 2년 논문)을 관심 모델(앵커·대화 포착 주제·최근 서재·읽은 흔적의 중심 벡터)과 인용 구조로 점수 매겨 이번 주 읽을 5편 — 관심에 가까운 3편·같은 과제를 다른 방법으로 푸는 1편·서재 주변에서 인용이 빨리 느는 최근 논문 1편 — 을 묶는다. 후보 풀을 보충하며 구조 점수 상위 80편의 초록을 S2에서 받아 임베딩하고, 순위에 드는 후보 전부의 인용 수를 S2에서 묶음으로 다시 받아 인용 속도를 지난 회차와의 차로 재며, 과제마다 LLM에게 서재와 다른 접근을 쓰는 후보를 물어 그 자리의 가점으로 쓴다.",
      when: `마지막 전체 회차에서 7일이 지나면 한 회차, 조용한 시간 창 안에서 시간당 상한까지. 지난 묶음에 아직 처리하지 않은 편이 남아 있으면 새 묶음을 만들지 않고 후보 풀만 보충한다 — [새로 뽑기]와 [지금 실행]은 남은 묶음이 있어도 새로 뽑는다. 그 사이 묶음을 다 처리하면 후보 풀을 다시 받지 않고 새 묶음을 하나 더 뽑고(주 2회까지), 대화에서 기존 관심과 먼 새 주제가 72시간 안에 3편 이상 들어오면 그 주제만으로 3편을 뽑는다(주 1회). LLM 공급자가 한도로 멈추면 회차도 기다린다. ${HARVEST_RETRY}`,
      why: "서재 밖에서 지금 관심에 맞는 논문을 찾으러 다니지 않아도 한 주에 한 묶음씩 받고, 두 자리를 탐색에 써서 추천이 지금 관심의 근방만 돌지 않게 한다. 비용은 회차당 S2 호출 최대 100번(추천 20·검색 8·인용 수 묶음 2·초록 나머지)과 로컬 임베딩, LLM 호출 최대 6번(과제마다 한 번)이다.",
    },
    defaults: { enabled: true, perHour: 2 }, usesProvider: true, usesWindow: true, cheapBacklog: false,
  },
};

/** 화면 표 순서 — LLM 그룹(호출 흐름 순 — 첫 쪽 소속 읽기는 그 산출(새 소속 표기)을 승격하는 기관 검증 바로 앞 → 관심 모델·인용 재료를
 *  읽는 recommend가 끝) → 수확 그룹(구 주간 스텝 순 — 인용 수 스냅숏은 같은 S2 계량의 가벼운 갈래라 s2 바로 뒤 → 그 산출을 읽는 spotlight).
 *  판정 동률 타이브레이크(T3)도 이 순서. */
export const JOB_ORDER: readonly JobId[] = [
  "note", "suggest", "enrich", "verify.benchmark", "verify.author", "affiliations", "verify.institution", "verify.citation", "verify.venue",
  "curate", "recommend",
  "cwc", "github", "conferences", "s2", "citations.snapshot", "authors", "rebuild", "spotlight",
];

/**
 * job_runs.job에 남아 있는 **은퇴한 값**의 라벨(스펙 §4 — 과거 행 존치, 화면 라벨 표에 "구" 항목).
 * cwc·curate처럼 이름이 이어진 값은 JOB_META가 답한다. T9 트립와이어 허용 목록 대상(판정 R5).
 *
 * 판정 R19·R27 — 리포의 옛 잡 라벨 표는 이것 **한 벌**이다: T7 `summary.ts`·T8 `labels.ts`·T9 `/status`의
 * 자체 표는 폐기하고 이것을 import한다(T9의 `job-label.ts` 신설도 취소). `jobLabelOf`도 마찬가지로 리포의
 * 잡 라벨 조회 함수는 이것 하나다(T7 `jobLabel`·T8 `runJobLabel`·T9 `/status jobLabel`은 이것을 부른다).
 */
export const LEGACY_JOB_LABELS: Record<LegacyJobName, string> = {
  weekly: "주간 전체(구)",
  evolution: "진화 제안(구)",
  notes: "노트 러너(구)",
  judge: "인용 판정(구)",
};

/**
 * 이력 행의 job 값(현행 JobId 또는 은퇴한 LegacyJobName) → 표 라벨. 타입 계약은 `JobId | LegacyJobName`(R27)
 * 이지만, job_runs.job은 사람이 만든 텍스트 컬럼이라 실행 시 오염될 수 있다 — 계약 밖 값이 와도 조용히 지우지
 * 않고 그 값을 그대로 돌려준다(`Object.hasOwn`이라 프로토타입 키도 새지 않는다).
 */
export function jobLabelOf(job: JobId | LegacyJobName): string {
  if (Object.hasOwn(JOB_META, job)) return JOB_META[job as JobId].label;
  if (Object.hasOwn(LEGACY_JOB_LABELS, job)) return LEGACY_JOB_LABELS[job as LegacyJobName];
  return job;
}
