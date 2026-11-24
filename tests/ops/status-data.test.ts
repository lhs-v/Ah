/** §10 상태 탭 데이터 — venue 후보 순수 술어 + 대기열 카운트 통합(신선도·이력 포함).
 *  인박스 여섯 흐름의 술어 자체는 tests/inbox/counts.test.ts가 핀한다 — 여기는 /status가 그 수를 그대로 싣는지만. */
import { describe, it, expect } from "vitest";
import { createTestDb, seedMinimalNote } from "../helpers/db";
import { loadStatusData } from "@/ops/status-data";
import { isVenueCandidate } from "@/ops/venue-confirm";
import { loadInboxCounts } from "@/inbox/counts";
import { loadCitationDeck } from "@/inbox/load-citation";
import { saveJobPolicy } from "@/jobs/policy";
import {
  jobRuns, papers, citations, classifyInbox, ingestJobs, paperReferences, paperNotes,
  methods, methodRevisions, tasks, paperMethods, paperTasks, entityRevisions, authors, paperAuthors,
  institutions, institutionAliases, paperInstitutions,
  type AuthorProfileSnapshot,
} from "@/db/schema";
import { sourceHashOf } from "@/notes/ingest-note";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION, ENRICH_PROMPT_VERSION } from "@/notes/prompts";

describe("isVenueCandidate (순수 술어)", () => {
  it("정본 연결된 논문은 후보 아님", () => {
    expect(isVenueCandidate("some-uuid", "NeurIPS")).toBe(false);
  });
  it("venue 문자열 없으면(미게재) 후보 아님", () => {
    expect(isVenueCandidate(null, null)).toBe(false);
    expect(isVenueCandidate(null, "  ")).toBe(false);
  });
  it("arXiv/저장소류는 게재처가 아니므로 후보 아님", () => {
    expect(isVenueCandidate(null, "arXiv")).toBe(false);
    expect(isVenueCandidate(null, "arXiv.org")).toBe(false);
    expect(isVenueCandidate(null, "CoRR (arXiv.org)")).toBe(false);
  });
  it("정본 미연결 + 유의미 문자열 = 후보", () => {
    expect(isVenueCandidate(null, "Nature Machine Intelligence")).toBe(true);
    expect(isVenueCandidate(null, "ICML")).toBe(true);
  });
});

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const C = "33333333-3333-3333-3333-333333333333";
const D = "44444444-4444-4444-4444-444444444444";

describe("loadStatusData 대기열 카운트", () => {
  it("citations pending·여정에 남은 논문 수·needsLlm·venue 후보를 각각 센다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "정본 연결됨", status: "ready" }, // venue 없음 → 후보 아님
      // venueId null + 유의미 + 지도 위 → 후보. LLM 출처 확인이 못 정함 → 사람 차례(인박스 스펙 §7 — 안 봤으면 기계 차례)
      { id: B, title: "후보 논문", venue: "Nature MI", status: "ready", mapStatus: "active", venueCheckedAt: new Date(), venueCheck: { verdict: "unsure", reason: "r" } },
      { id: C, title: "arXiv 직행", venue: "arXiv.org", status: "ready" }, // arXiv → 후보 아님
      { id: D, title: "미게재", status: "ready" }, // venue null → 후보 아님
    ]);
    await db.insert(citations).values([
      { citingId: B, citedId: A, status: "pending", origin: "local", signals: { identityLlm: { verdict: "unsure" } } }, // LLM이 못 정함 → 사람 차례
      { citingId: C, citedId: A, status: "auto", origin: "local", signals: { needsLlm: true } },
      { citingId: D, citedId: A, status: "auto", origin: "local", signals: { needsLlm: true, llmJudged: true } }, // 판정됨 → 제외
    ]);
    await db.insert(classifyInbox).values([
      { kind: "note_task_link", payload: {}, status: "pending" },
      { kind: "note_task_link", payload: {}, status: "approved" }, // 제외
    ]);

    const data = await loadStatusData(db);
    expect(data.queue.streams.citation).toBe(1);
    // 여정에 남은 논문 수(§6.1 — 카드 수가 아니다): A~D 넷 다 pdf가 없어 repair 단계에 선다.
    expect(data.queue.streams.repair).toBe(4);
    expect(data.queue.needsLlm).toBe(1); // llmJudged=true 하나 제외
    expect(data.queue.streams.venue).toBe(1); // B만
    expect(data.queue.unrecognizedStyle).toBe(0); // rebuild 이력 없음
    // /status의 흐름 수 = nav 뱃지·홈과 같은 loadInboxCounts 한 벌(인박스 스펙 H8).
    expect(data.queue.streams).toEqual(await loadInboxCounts(db));
  });

  // (구 "classify pending은 note_*도 포함…" it은 삭제 — 카드 수 계산 자체가 폐지됐다. 뱃지의 단위가
  //  카드에서 논문으로 바뀌어(§6.1) 아래 두 it이 그 자리를 대신한다.)
  it("대기열은 인용 확인·**여정에 남은 논문 수**·venue 후보를 각각 센다(카드 수가 아니다)", async () => {
    const db = await createTestDb();
    // 제안 카드 3장이 같은 논문에서 나와도 여정은 1편이다 — 구 계산(카드 수)이면 3이었다.
    // 개념 층 K6로 제안 카드는 단계를 만들지 않으므로(계보 원장일 뿐) 그 논문을 큐에 세우는 것은
    // 도착 확인(title_match·미확인)이다 — 카드 3장은 여전히 뱃지를 부풀리지 못한다.
    const [p] = await db.insert(papers).values({
      title: "P", status: "ready", pdfPath: "/a.pdf", metaSource: "title_match", triageConfirmedAt: new Date(),
    }).returning();
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "a", isNew: true } },
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "b", isNew: true } },
      { kind: "note_task_link", status: "pending", payload: { paperId: p.id, slug: "c", isNew: false } },
    ]);
    const counts = await loadInboxCounts(db);
    expect(counts.repair).toBe(1);
  });

  it("큐레이터 제안 수를 listProposals와 같은 셈으로 센다 — 묵은(대상 폐기) 제안은 빠진다(audit A97)", async () => {
    const db = await createTestDb();
    const [live] = await db.insert(methods).values({ name: "Live", slug: "live" }).returning();
    const [gone] = await db.insert(methods).values({ name: "Gone", slug: "gone", status: "discarded" }).returning();
    await db.insert(methodRevisions).values([
      { methodId: live.id, action: "discard", status: "proposed", actor: "llm", after: {}, reason: "r" },
      { methodId: gone.id, action: "discard", status: "proposed", actor: "llm", after: {}, reason: "r" },
      { methodId: live.id, action: "split", status: "dismissed", actor: "llm", after: {}, reason: "r" },
    ]);
    const counts = await loadInboxCounts(db);
    expect(counts.concept).toBe(1);
    expect((await loadStatusData(db)).queue.streams.concept).toBe(1);
  });

  it("Citation Gaps 수집 후보(코퍼스 밖 참고문헌·문헌 단위)를 함께 센다 (G-3 F)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "A", status: "ready" },
      { id: B, title: "B", status: "ready" },
    ]);
    await db.insert(paperReferences).values([
      { paperId: A, citedS2Id: "s2-out-1", citedTitle: "밖 문헌 1" },
      { paperId: B, citedS2Id: "s2-out-1", citedTitle: "밖 문헌 1" }, // 같은 문헌 — 1건으로 합산
      { paperId: A, citedS2Id: "s2-out-2", citedTitle: "밖 문헌 2" },
    ]);
    const data = await loadStatusData(db);
    expect(data.queue.gaps).toBe(2);
  });

  it("rejected 회색지대 인용의 stale needsLlm은 세지 않는다(judge가 안 건드림 — 07-19 리뷰)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "A", status: "ready" },
      { id: B, title: "B", status: "ready" },
    ]);
    await db.insert(citations).values([
      // 거절됐지만 signals.needsLlm이 잔존(decide.ts는 signals 미변경) — judge 대상 아님.
      { citingId: B, citedId: A, status: "rejected", origin: "local", signals: { needsLlm: true } },
    ]);
    const data = await loadStatusData(db);
    expect(data.queue.needsLlm).toBe(0); // status 필터로 제외
  });

  it("'규칙 미판정 인용' 수 = 인박스 인용 흐름의 중요도 선택 카드 수(같은 상수 — pending ∧ needsLlm은 신원 카드라 세지 않는다)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "A", status: "ready" }, { id: B, title: "B", status: "ready" },
      { id: C, title: "C", status: "ready" }, { id: D, title: "D", status: "ready" },
    ]);
    await db.insert(citations).values([
      { citingId: B, citedId: A, status: "pending", origin: "local", signals: { needsLlm: true, identityLlm: { verdict: "unsure" } } }, // 신원 카드(대기) — 미판정 수 밖
      { citingId: C, citedId: A, status: "auto", origin: "local", signals: { needsLlm: true } },    // 선택 카드
      { citingId: D, citedId: A, status: "auto", origin: "local", signals: { needsLlm: true } },    // 선택 카드
      { citingId: D, citedId: B, status: "approved", origin: "local", signals: { needsLlm: true } }, // 판정됨 — 둘 다 밖
    ]);
    const optional = (await loadCitationDeck(db)).filter((it) => it.kind === "importance").length;
    const data = await loadStatusData(db);
    expect(optional).toBe(2);
    expect(data.queue.needsLlm).toBe(optional);
    expect(data.queue.streams.citation).toBe(1);
  });

  it("🔴 사람에게 묻지 않고 둔 저자 일(2026-11-24) — 인박스 술어의 반쪽 셋을 종류마다 센다 · 인박스 수와 겹치지 않는다", async () => {
    const db = await createTestDb();
    const checked = new Date("2026-09-01T00:00:00Z");
    const [asked, teamOnly] = await db.insert(authors).values([
      { name: "Asked", slug: "asked", identityVerdict: "ambiguous", identityCheckedAt: checked },
      { name: "Team Only", slug: "team-only", identityVerdict: "ambiguous", identityCheckedAt: checked },
    ]).returning();
    const fillers = await db.insert(authors).values(Array.from({ length: 29 }, (_, i) => ({ name: `F${i}`, slug: `f${i}` }))).returning();
    for (let i = 0; i < 3; i++) {
      const [small, team] = await db.insert(papers).values([{ title: `small-${i}`, status: "ready" }, { title: `team-${i}`, status: "ready" }]).returning();
      await db.insert(paperAuthors).values({ paperId: small.id, authorId: asked.id, position: 0 });
      await db.insert(paperAuthors).values([teamOnly, ...fillers].map((a, position) => ({ paperId: team.id, authorId: a.id, position }))); // 저자 30명 — 팀 보고서
    }
    const data = await loadStatusData(db);
    expect(data.queue.authorNotAsked).toEqual({ identity: 1, affiliation: 0, pair: 0 });
    expect(data.queue.streams.author).toBe(1);
  });

  it("unrecognizedStyle은 최근 rebuild job_run.summary에서 읽는다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({
      job: "rebuild", status: "ok", finishedAt: new Date(), summary: { auto: 5, unrecognizedStyle: ["논문 X", "논문 Y"] },
    });
    const data = await loadStatusData(db);
    expect(data.queue.unrecognizedStyle).toBe(2);
  });

  it("노트 생성 대기(selectNoteTargets 재사용) — 노트 없는 편만 센다", async () => {
    const db = await createTestDb();
    const E = "55555555-5555-5555-5555-555555555555";
    const F = "66666666-6666-6666-6666-666666666666";
    await db.insert(papers).values([
      { id: E, title: "노트 최신", status: "ready", mapStatus: "active", fullText: "x" },
      { id: F, title: "노트 없음", status: "ready", mapStatus: "active", fullText: "y" },
    ]);
    await db.insert(paperNotes).values({
      paperId: E, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: NOTE_PROMPT_VERSION, sourceHash: sourceHashOf("x"),
      suggestVersion: SUGGEST_PROMPT_VERSION, // B도 처리 완료 — A 카운트가 B에 오염되지 않음을 같이 고정
    }); // sourceHash 일치 — 대상 아님
    const data = await loadStatusData(db);
    expect(data.queue.notesPendingA).toBe(1); // F만 대상
    expect(data.queue.notesPendingB).toBe(0); // 노트 있는 E는 현행 B가 처리함, F는 노트가 없어 B 대상 아님
  });

  // SUGGEST_PROMPT_VERSION을 올리면 노트 있는 논문 전량이 B 큐로 돌아온다. 그 백로그가 /status에 안 보이면
  // 103편이 화면 밖에서 소진된다 — A 큐(본문→노트)와 B 큐(노트→연결 제안)는 성격이 달라 합치지 않는다.
  it("노트 연결 제안 대기(selectSuggestTargets 재사용) — 노트가 있고 현행 B가 아직 안 본 편만 센다", async () => {
    const db = await createTestDb();
    const G = "77777777-7777-7777-7777-777777777777";
    const H = "88888888-8888-8888-8888-888888888888";
    const I = "99999999-9999-9999-9999-999999999999";
    const J = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    await db.insert(papers).values([
      { id: G, title: "B 처리됨", status: "ready", mapStatus: "active", fullText: "g" },
      { id: H, title: "B 미처리(null)", status: "ready", mapStatus: "active", fullText: "h" },
      { id: I, title: "B 구버전", status: "ready", mapStatus: "active", fullText: "i" },
      { id: J, title: "노트 없음", status: "ready", mapStatus: "active", fullText: "j" },
    ]);
    const note = (id: string, text: string, suggestVersion: string | null) => ({
      paperId: id, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: NOTE_PROMPT_VERSION, sourceHash: sourceHashOf(text), suggestVersion,
    });
    await db.insert(paperNotes).values([
      note(G, "g", SUGGEST_PROMPT_VERSION), // 현행 B가 처리함 — 대상 아님
      note(H, "h", null),           // 신규 노트·A 재실행으로 리셋 — 대상
      note(I, "i", "pass-b-v0"),    // 구 B 버전 — 대상
    ]);
    const data = await loadStatusData(db);
    expect(data.queue.notesPendingB).toBe(2); // H·I
    expect(data.queue.notesPendingA).toBe(1); // J만(노트 없음) — 두 큐는 서로 다른 숫자다
  });

  // D 큐는 **정책과 무관하게** 보여야 한다. enrichLimitPerRun 기본이 0(끔)이라 이 숫자가 백로그를
  // 보여주지 않으면 사용자는 켤 판단의 근거를 못 얻는다(정책 폼과 이 카드는 서로 다른 질문에 답한다:
  // "회당 몇 종을 돌릴까" vs "지금 밀린 게 몇 종인가").
  it("개념 보강 대기(selectEnrichTargetsWithStats 재사용) — 후보 개념·분야 수를 정책과 무관하게 센다", async () => {
    const db = await createTestDb();
    const [pending1] = await db.insert(methods).values({ name: "m1", slug: "m1" }).returning();
    const [pending2] = await db.insert(tasks).values({ name: "t1", slug: "t1" }).returning();
    const [done] = await db.insert(methods).values({ name: "m2", slug: "m2" }).returning();
    const [orphan] = await db.insert(methods).values({ name: "m3", slug: "m3" }).returning(); // 링크 0편
    const P = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    await db.insert(papers).values({ id: P, title: "링크된 논문", status: "ready" });
    // D 게이트의 재료는 링크가 아니라 **링크 ∧ 노트**다(enrich-targets.ts `linkedEntities`) — 노트가
    // 없으면 아래 두 후보가 세지지 않는다. 이 논문은 fullText가 없어 A·B 후보 질의에는 안 걸리므로
    // 아래 notesPendingA·B 단언(둘 다 0)은 그대로다.
    await seedMinimalNote(db, P);
    await db.insert(paperMethods).values([{ paperId: P, methodId: pending1.id }, { paperId: P, methodId: done.id }]);
    await db.insert(paperTasks).values({ paperId: P, taskId: pending2.id });
    // done은 현행 버전으로 그 논문을 이미 검토했다 — 후보가 아니다(게이트의 두 조건 모두 불만족).
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: done.id, sectionKey: "definition",
      action: "update", actor: "llm", reviewedPaperIds: [P], passDVersion: ENRICH_PROMPT_VERSION,
    });

    const data = await loadStatusData(db);
    expect(data.queue.notesPendingD).toBe(2); // pending1(개념) + pending2(분야)만 — done·orphan 제외
    expect(orphan.id).toBeTruthy(); // 고아는 innerJoin에서 자연히 빠진다(위 숫자가 그 증거)
    expect(data.queue.notesPendingA).toBe(0); // 노트 큐와 서로 다른 숫자다(fullText 없는 논문)
    expect(data.queue.notesPendingB).toBe(0);
  });

  // S-Task A2② — 기준선 오염(링크 선행·노트 후행)의 유일한 신호가 이 카운터다(게이트·로그는 침묵 —
  // enrich-targets.ts linkedEntities 도크). 계산은 K의 selectEnrichTargetsWithStats 한 곳이고 여기는
  // 노출만 한다 — notesPendingD와 **같은 스캔**에서 나와야 한다(/status가 force-dynamic이라 이중
  // 스캔은 조회마다 두 번 도는 비용이 된다).
  it("기준선 오염 논문 수를 D 대기와 같은 스캔으로 센다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "m1", slug: "m1" }).returning();
    const P = "cccccccc-cccc-cccc-cccc-cccccccccccc";
    await db.insert(papers).values({ id: P, title: "링크 선행·노트 후행", status: "ready" });
    await db.insert(paperMethods).values({ paperId: P, methodId: m.id });
    // 검토(기준선)가 노트보다 먼저 — 그 검토는 노트를 본 적이 없다.
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
      reviewedPaperIds: [P], passDVersion: ENRICH_PROMPT_VERSION, createdAt: new Date("2026-08-10T00:00:00Z"),
    });
    await db.insert(paperNotes).values({
      paperId: P, sections: {}, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "t",
      sourceHash: "h", createdAt: new Date("2026-08-20T00:00:00Z"),
    });

    const data = await loadStatusData(db);
    expect(data.queue.baselinePolluted).toBe(1);
    expect(data.queue.notesPendingD).toBe(0); // 게이트는 침묵한다 — 그래서 이 카운터가 필요하다
  });

  // 저자 사이클 §6·§11 (1) — /status의 "개념 보강 대기"·오염 카운터에 author가 섞이지 않는다(ENRICH_SCHEDULE
  // on_demand). 계산은 K의 selectEnrichTargetsWithStats 한 곳이라 여기는 노출 경로의 핀이다.
  it("author kind는 개념 보강 대기(notesPendingD)·오염 카운터에 세지 않는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(authors).values({ name: "A", slug: "a", s2AuthorId: "s2-a" }).returning();
    const P = "dddddddd-dddd-dddd-dddd-dddddddddddd";
    await db.insert(papers).values({ id: P, title: "저자 논문", status: "ready" });
    await seedMinimalNote(db, P);
    await db.insert(paperAuthors).values({ paperId: P, authorId: a.id, position: 0 });

    const data = await loadStatusData(db);
    expect(data.queue.notesPendingD).toBe(0);
    expect(data.queue.baselinePolluted).toBe(0);
  });

  // 저자 사이클 §9 — V 큐 둘째 검증기(author)의 백로그. 계산은 K의 countAuthorVerifyTargets 한 곳
  // (verify/author/select.ts — select 3버킷의 순수 읽기 재사용)이고 여기는 노출만 한다(술어 중복 금지 —
  // notesPendingD가 selectEnrichTargetsWithStats를 재사용하는 것과 같은 관례). 정책 verifyLimitPerRun이
  // 0이어도 이 숫자는 보여야 한다 — 벤치마크 뒤 목록 순서라 예산이 작으면 굶는 검증기의 유일한 화면 신호.
  it("저자 검증 대기(countAuthorVerifyTargets 재사용) — 서재 3편+·S2 id·스냅샷 있는 미검증 저자만 센다", async () => {
    const db = await createTestDb();
    const P1 = "dddddddd-dddd-dddd-dddd-dddddddddddd";
    const P2 = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
    const P3 = "ffffffff-ffff-ffff-ffff-ffffffffffff";
    await db.insert(papers).values([
      { id: P1, title: "P1", status: "ready" },
      { id: P2, title: "P2", status: "ready" },
      { id: P3, title: "P3", status: "ready" },
    ]);
    // 최초 버킷 전제(스펙 §4.2 ③): 스냅샷은 주간 수확이 채운다 — 없으면 대상이 아니다.
    const snap: AuthorProfileSnapshot = {
      fetchedAt: "2026-09-01T00:00:00.000Z", hIndex: 10, paperCount: 20, citationCount: 300,
      truncated: false, topCited: [], recent: [],
    };
    const [ready] = await db.insert(authors).values({ name: "Ready Author", slug: "ready-author", s2AuthorId: "s2-ready", profileSnapshot: snap }).returning();
    const [few] = await db.insert(authors).values({ name: "Few Author", slug: "few-author", s2AuthorId: "s2-few", profileSnapshot: snap }).returning(); // 2편 — 문턱 미달
    const [checked] = await db.insert(authors).values({ name: "Checked Author", slug: "checked-author", s2AuthorId: "s2-checked", profileSnapshot: snap, identityCheckedAt: new Date("2026-09-02T00:00:00Z") }).returning(); // 이미 최초 검증 — 갱신 요청 없음
    await db.insert(paperAuthors).values([
      { paperId: P1, authorId: ready.id, position: 1 }, { paperId: P2, authorId: ready.id, position: 1 }, { paperId: P3, authorId: ready.id, position: 2 },
      { paperId: P1, authorId: few.id, position: 2 }, { paperId: P2, authorId: few.id, position: 3 },
      { paperId: P1, authorId: checked.id, position: 3 }, { paperId: P2, authorId: checked.id, position: 2 }, { paperId: P3, authorId: checked.id, position: 1 },
    ]);

    const data = await loadStatusData(db);
    expect(data.queue.authorVerifyPending).toBe(1); // ready만 — few(2편)·checked(마커 섰음) 제외
    expect(data.queue.notesPendingD).toBe(0); // author kind는 절 보강 큐에 안 들어간다(ENRICH_SCHEDULE on_demand — §11 (1) 짝 단언)
  });

  // 기관 사이클 §9 — V 큐 **셋째** 검증기(institution)의 백로그. 저자 카드와 달리 한 숫자로 저장하지
  // 않는 이유: 두 버킷의 **단위가 다르다**(승격은 원문 표기 수 — INSTITUTION_PROMOTE_BATCH건 묶음이
  // 호출 1회 / 프로필은 기관 수 — 1곳이 호출 1회). 합쳐 저장하면 "표기 200"이 "기관 200곳"으로 읽혀
  // 남은 호출 수를 속인다. 계산은 K 수출 countInstitutionVerifyTargets 한 곳(select 3버킷의 순수 읽기
  // 재사용 — 술어 중복 금지, notesPendingD·authorVerifyPending와 같은 관례).
  it("기관 검증 대기(countInstitutionVerifyTargets 재사용) — 승격(pending 표기)·프로필(3편+ 미검증 기관)을 갈라 센다", async () => {
    const db = await createTestDb();
    const P1 = "aaaaaaa1-1111-1111-1111-111111111111";
    const P2 = "aaaaaaa2-2222-2222-2222-222222222222";
    const P3 = "aaaaaaa3-3333-3333-3333-333333333333";
    await db.insert(papers).values([
      { id: P1, title: "P1", status: "ready" },
      { id: P2, title: "P2", status: "ready" },
      { id: P3, title: "P3", status: "ready" },
    ]);
    const [gdm] = await db.insert(institutions).values({ name: "Google DeepMind", slug: "google-deepmind" }).returning();
    const [tiny] = await db.insert(institutions).values({ name: "Tiny Lab", slug: "tiny-lab" }).returning(); // 2편 — 문턱 미달
    const [absorbed] = await db.insert(institutions).values({ name: "DeepMind", slug: "deepmind", mergedIntoId: gdm.id }).returning(); // 흡수 — 3편이어도 대상 아님
    await db.insert(paperInstitutions).values([
      { paperId: P1, institutionId: gdm.id, via: "author_affiliation", authorCount: 2 },
      { paperId: P2, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P3, institutionId: gdm.id, via: "paper_org", authorCount: 0 },
      { paperId: P1, institutionId: tiny.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P2, institutionId: tiny.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P1, institutionId: absorbed.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P2, institutionId: absorbed.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P3, institutionId: absorbed.id, via: "author_affiliation", authorCount: 1 },
    ]);
    await db.insert(institutionAliases).values([
      { raw: "Google Brain", source: "pending", layer: "author_affiliation" },
      { raw: "Meta AI Research", source: "pending", layer: "paper_org" },
      { raw: "Institut Nowhere", source: "pending", layer: "current_affiliation", verifyAttempts: 3 }, // 3회 실패 — 버킷 밖
      { raw: "Old S2 Lab", source: "pending", layer: "author_affiliation" }, // 지금 어디에도 없는 옛 표기 — 버킷 밖(§15.6)
      { raw: "Google DeepMind", source: "rule", institutionId: gdm.id, layer: "author_affiliation", decidedAt: new Date("2026-09-10T00:00:00Z") }, // 이미 접힘
    ]);
    // 승격 선별은 지금 어딘가에 나오는 표기만 집는다(occurrences.ts) — 두 표기는 저자 현재 소속으로 나온다.
    await db.insert(authors).values([
      { name: "Cur One", slug: "cur-one", currentAffiliation: "Google Brain" },
      { name: "Cur Two", slug: "cur-two", currentAffiliation: "Meta AI Research" },
    ]);

    const data = await loadStatusData(db);
    // 승격 2(attempts 3 제외·rule 제외·등장 0 제외 — **표기 수 단위**, D4) · 프로필 1(gdm만 — tiny는 2편·absorbed는 흡수)
    expect(data.queue.institutionVerifyPending).toEqual({ promote: 2, profile: 1 });
    expect(data.queue.notesPendingD).toBe(0); // institution kind도 절 보강 큐 밖(ENRICH_SCHEDULE on_demand — §9 짝 단언)
  });

  // 인박스 스펙 §7 — verify.citation의 백로그(기계 차례인 쌍). 사람 차례(streams.citation)와 겹치지 않는다: 켜져 있으면 pending =
  // 기계 차례 + 사람 차례, 꺼져 있으면 기계 차례 0이고 pending 전부가 사람 차례.
  it("인용 검증 대기 — 기계 차례인 쌍 수(잡 켜짐) · 꺼지면 0이고 그 쌍들은 인용 확인 수로 간다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "A", status: "ready" }, { id: B, title: "B", status: "ready" },
      { id: C, title: "C", status: "ready" }, { id: D, title: "D", status: "ready" },
    ]);
    await db.insert(citations).values([
      { citingId: B, citedId: A, status: "pending", origin: "local" },
      { citingId: C, citedId: A, status: "pending", origin: "local", signals: { identityLlm: { attempts: 2 } } },
      { citingId: D, citedId: A, status: "pending", origin: "local", signals: { identityLlm: { verdict: "unsure" } } },
      { citingId: D, citedId: B, status: "approved", origin: "local", signals: { decidedBy: "llm" } },
    ]);
    const on = await loadStatusData(db);
    expect(on.queue).toMatchObject({ citationVerifyPending: 2, citationVerifyJobOn: true });
    expect(on.queue.streams.citation).toBe(1);
    await saveJobPolicy(db, "verify.citation", { enabled: false });
    const off = await loadStatusData(db);
    expect(off.queue).toMatchObject({ citationVerifyPending: 0, citationVerifyJobOn: false });
    expect(off.queue.streams.citation).toBe(3);
  });

  // 인박스 스펙 §7 — verify.venue의 백로그(기계 차례인 논문). 미연결 후보는 기계 차례 + 사람 차례(streams.venue)로 나뉘어 겹치지 않고,
  // 출처가 없는 논문은 기계 차례만 센다(사람 대기가 아니다 — H6). 꺼지면 둘 다 0이고 미연결 후보 전부가 사람 차례.
  it("출처 검증 대기 — 미연결 후보 중 안 본 논문 + 출처 없는 논문 중 안 봤거나 90일 지난 논문(잡 켜짐) · 꺼지면 0", async () => {
    const db = await createTestDb();
    const now = Date.parse("2026-10-04T00:00:00Z");
    const day = 86_400_000;
    await db.insert(papers).values([
      { id: A, title: "후보 안 봄", venue: "ICML", status: "ready", mapStatus: "active" },
      { id: B, title: "후보 못 정함", venue: "ICML", status: "ready", mapStatus: "active", venueCheckedAt: new Date(now - day), venueCheck: { verdict: "unsure", reason: "r" } },
      { id: C, title: "arXiv 91일 전", venue: "arXiv", status: "ready", mapStatus: "active", venueCheckedAt: new Date(now - 91 * day), venueCheck: { verdict: "unpublished", reason: "r" } },
      { id: D, title: "arXiv 10일 전", venue: "arXiv", status: "ready", mapStatus: "active", venueCheckedAt: new Date(now - 10 * day), venueCheck: { verdict: "unpublished", reason: "r" } },
    ]);
    const on = await loadStatusData(db, now);
    expect(on.queue).toMatchObject({ venueVerifyPending: { unlinked: 1, unpublished: 1 }, venueVerifyJobOn: true });
    expect(on.queue.streams.venue).toBe(1);
    await saveJobPolicy(db, "verify.venue", { enabled: false });
    const off = await loadStatusData(db, now);
    expect(off.queue).toMatchObject({ venueVerifyPending: { unlinked: 0, unpublished: 0 }, venueVerifyJobOn: false });
    expect(off.queue.streams.venue).toBe(2);
  });

  // S-Task A4(G1 편입) — ARCHITECTURE §4 🟡의 성장 축 두 개를 사람 기억에서 화면으로.
  // entity_revisions는 no_change까지 남겨 단조 증가(R17)·수천 행이 R12 처방(DISTINCT ON+인덱스)의
  // 임계다. classify_inbox는 approved/rejected도 안 지워 단조 증가·jsonb 전량 스캔 2곳(R13)의 임계다.
  // 그래서 **총 행수**다 — pending만 세는 위 대기열 숫자와 다른 질문("얼마나 밀렸나" vs "얼마나 컸나").
  it("성장 임계 카운터 — entity_revisions·classify_inbox 총 행수(상태 불문)를 센다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "m1", slug: "m1" }).returning();
    await db.insert(entityRevisions).values([
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "create", actor: "llm", passDVersion: ENRICH_PROMPT_VERSION },
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "no_change", actor: "llm", passDVersion: ENRICH_PROMPT_VERSION },
      { entityKind: "method", entityId: m.id, sectionKey: "usage", action: "user_edit", actor: "user", passDVersion: null },
    ]);
    await db.insert(classifyInbox).values([
      { kind: "note_task_link", payload: {}, status: "pending" },
      { kind: "note_task_link", payload: {}, status: "approved" }, // 대기열에선 빠지지만 성장 축에선 센다
      { kind: "note_concept_link", payload: {}, status: "rejected" }, // 상태 불문 — 행은 행이다
    ]);

    const data = await loadStatusData(db);
    expect(data.queue.revisionsTotal).toBe(3);
    expect(data.queue.inboxTotal).toBe(3);
    // 대기열 숫자는 **논문 수**라 논문 0편인 여기선 0이다 — 행 3개(성장 축)와 갈라져 있음을 못박는다.
    expect(data.queue.streams.repair).toBe(0);
  });

  it("신선도 카드 4개(s2·cwc·github·conferences) + 이력을 함께 반환", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "s2", status: "ok", finishedAt: new Date(), summary: { n: 1 } });
    const data = await loadStatusData(db);
    expect(data.freshness.map((c) => c.source)).toEqual(["s2", "cwc", "github", "conferences"]);
    expect(data.freshness.find((c) => c.source === "s2")!.status).toBe("fresh"); // 방금 성공
    expect(data.runs.length).toBe(1);
    expect(data.runs[0].job).toBe("s2");
  });
});

describe("loadStatusData 실패 논문", () => {
  it("failed 잡을 논문별로 묶어 제목·스텝·에러·논문 status와 함께 반환", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "반쪽 논문", status: "ready" }, // 비필수 실패 — 논문은 ready
      { id: B, title: "본문 실패", status: "failed" }, // critical 실패 — 논문도 failed
    ]);
    await db.insert(ingestJobs).values([
      { paperId: A, step: "embed", status: "failed", error: "ollama down" },
      { paperId: A, step: "graph", status: "failed", error: "edge 500" },
      { paperId: B, step: "extract", status: "failed", error: "pdf 깨짐" },
      { paperId: A, step: "cwc", status: "done" }, // done은 제외
    ]);
    const data = await loadStatusData(db);
    expect(data.failedPapers.length).toBe(2);
    const a = data.failedPapers.find((p) => p.paperId === A)!;
    expect(a.title).toBe("반쪽 논문");
    expect(a.paperStatus).toBe("ready");
    expect(a.steps.map((s) => s.step).sort()).toEqual(["embed", "graph"]);
    const b = data.failedPapers.find((p) => p.paperId === B)!;
    expect(b.paperStatus).toBe("failed");
    expect(b.steps[0].error).toBe("pdf 깨짐");
  });

  it("실패 잡이 없으면 빈 배열", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "정상", status: "ready" });
    const data = await loadStatusData(db);
    expect(data.failedPapers).toEqual([]);
  });
});
