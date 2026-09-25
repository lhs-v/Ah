// 큐레이터 출력 파서(개념 층 스펙 §3.2) — LLM 출력 → CurateDecision. **문지기**다: 여기를 통과한
// 항목은 사람 승인 없이 카탈로그를 바꾸므로(merge·rename), 조금이라도 의심스러운 항목은 버린다.
// 버리는 비용은 "다음 회차에 다시 묻는다"뿐이다(큐레이터는 주기 잡 + [지금 실행]으로 계속 돈다).
//
// JSON 추출은 notes/types.ts의 extractJson을 **재사용**한다 — 코드펜스·전후 잡담 벗기기와 유효하지
// 않은 이스케이프 관용 재시도가 이미 그 함수의 계약이고, 그 export 이유가 정확히 "펜스·이스케이프
// 규칙이 두 벌로 갈리지 않게"다(verify/benchmark·author·institution 파서가 같은 이유로 쓴다).
//
// 드롭 규칙(테스트 표가 정본):
//   · 미지 id — knownIds는 이번 회차 후보의 id 집합이다(T7이 만든다). 목록 밖 개념을 LLM이 기억으로
//     끌어와 건드리는 것을 막는다.
//   · 자기 병합(from==to) — mergeMethod도 거절하지만, 원장에 무의미한 행을 남기기 전에 여기서 끊는다.
//   · 순환(A→B ∧ B→A) — **둘 다** 버린다. 어느 방향이 옳은지 출력만으로는 알 수 없고, 첫 동작만
//     남기면 "먼저 쓴 쪽이 이긴다"는 아무 근거 없는 규칙이 카탈로그를 정한다.
//   · reason 없음 — 근거 없는 변경 금지(§0). 화면 이력에 "왜"가 없는 행을 남기지 않는다.
//   · 같은 id 두 동작 — 첫 동작만(스펙 §3.2). 적용기(apply.ts)도 같은 규칙을 다시 건다: 이 파서를
//     거치지 않은 결정(T6 제안 재적용·테스트)이 들어와도 회차 규칙이 깨지지 않아야 한다.
//   · split의 미지 논문 id(R3) — knownPaperIds는 이번 회차 후보의 papers[].id 합집합이다(프롬프트가
//     그 목록을 그대로 보여 준다). 밖의 id는 LLM이 기억으로 지어낸 것이라 버린다. 그 결과 논문이
//     하나도 안 남는 조각은 **조각 자체를 버린다** — 재배분할 것이 없는 조각을 T6이 적용하면 링크
//     0개짜리 개념이 생기는데, 그것은 이 사이클이 없애려는 바로 그 쓰레기다. 조각이 2개 미만으로
//     줄면 그 split 전체가 사라진다(코디네이터 R3의 "into가 전부 비면 드롭"의 일반형).
// 폐기된 항목은 **자리를 먹지 않는다** — 근거 없어 버려질 항목이 상한 칸을 먹으면 멀쩡한 항목이 대신
// 잘린다는 notes/types.ts capNewProposals의 판단과 같다.
//
// ── 반환이 결정 하나가 아닌 이유(수정 라운드 1) ──
// 구 계약은 "못 읽은 출력도 빈 결정"이었다. 하류가 둘 다 아무것도 안 하니 같다고 본 것인데, 묶음별
// 호출이 들어오면서 **같지 않게** 됐다: 회차는 못 읽은 묶음에도 `curated_at` 도장을 찍고(그 개념들이
// 다음 회차 앞줄에서 사라진다) 쌍 묶음이면 "다르다"까지 기억한다(그 쌍이 영영 안 돌아온다). 둘 다
// LLM이 아무 답도 못 준 회차의 결론으로 삼기엔 너무 무겁다. 그래서 `unreadable`을 따로 낸다 —
// 판정은 여기서 하고, 무엇을 건너뛸지는 호출자(T7 runCurate)가 정한다.
//
// `droppedMergePairs`는 **부산물**이다(수정 라운드 1 M1). "다르다" 기억이 `decision.merge`만 보면,
// 순환(A→B ∧ B→A)처럼 파서가 **둘 다 버린** 쌍이 "병합 제안이 없었다"로 읽혀 distinct로 박제된다 —
// LLM은 그 둘을 같다고 말했는데 그 답이 애매했을 뿐이다. 그래서 파서가 본 merge 쌍 중 살아남지
// 못한 것을 함께 내보내고, 호출자가 그 쌍들도 기억에서 뺀다. 자기 병합·미지 id 항목도 그대로
// 실리지만 후보 쌍과 절대 같아지지 않아(쌍의 두 id는 서로 다르고 둘 다 후보다) 무해하다.
import { extractJson } from "@/notes/types";

export type CurateDecision = {
  merge: { from: string; to: string; reason: string }[];
  rename: { id: string; name: string; aliases: string[]; reason: string }[];
  split: { id: string; into: { name: string; paperIds: string[] }[]; reason: string }[];
  discard: { id: string; reason: string }[];
};

/**
 * 파서의 반환 — 결정 + 회차가 알아야 할 두 사실(위 머리주석).
 * `unreadable`은 "JSON을 못 뽑았거나 최상위가 객체가 아니다"이지 "배열이 다 비었다"가 아니다:
 * `{}`나 네 배열이 전부 빈 출력은 **정상 답**(CURATE_EMPTY_RULE이 그러라고 시킨 답)이고 unreadable=false다.
 */
export type CurateParse = {
  decision: CurateDecision;
  unreadable: boolean;
  /** 파서가 본 merge 쌍 중 `decision.merge`에 **못 들어간** 것(순환·자기·미지 id·회차 중복·근거 없음). */
  droppedMergePairs: { from: string; to: string }[];
};

const empty = (): CurateDecision => ({ merge: [], rename: [], split: [], discard: [] });
/** 못 읽은 출력 — 결정은 비었지만 "할 일 없음"이 아니다(호출자가 도장·기억을 건너뛴다). */
const unreadable = (): CurateParse => ({ decision: empty(), unreadable: true, droppedMergePairs: [] });

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function parseCurateOutput(raw: string, knownIds: Set<string>, knownPaperIds: Set<string>): CurateParse {
  let j: { merge?: unknown; rename?: unknown; split?: unknown; discard?: unknown };
  try {
    j = extractJson(raw) as typeof j;
  } catch {
    return unreadable(); // 진짜 깨진 출력 — 이 묶음은 **묻지 못한 것**이다(빈 답이 아니다)
  }
  if (j == null || typeof j !== "object" || Array.isArray(j)) return unreadable();

  // 1) 항목별 검증(merge). 검증 전의 쌍도 함께 적어 둔다 — 버려진 쌍은 "다르다"가 아니다(M1).
  const seenPairs: { from: string; to: string }[] = [];
  const merges: CurateDecision["merge"] = [];
  for (const it of arr(j.merge)) {
    const o = it as { from?: unknown; to?: unknown; reason?: unknown } | null;
    const from = str(o?.from), to = str(o?.to), reason = str(o?.reason);
    if (from !== "" && to !== "") seenPairs.push({ from, to });
    if (!knownIds.has(from) || !knownIds.has(to) || from === to || reason === "") continue;
    merges.push({ from, to, reason });
  }
  // 2) 순환 제거 — 양방향이 다 있으면 둘 다 뺀다.
  const keys = new Set(merges.map((m) => `${m.from}>${m.to}`));
  const acyclic = merges.filter((m) => !keys.has(`${m.to}>${m.from}`));

  // 3) 회차 중복 제거 — 유효한 항목만 자리를 먹는다.
  const acted = new Set<string>();
  const take = (id: string): boolean => {
    if (acted.has(id)) return false;
    acted.add(id);
    return true;
  };

  const d = empty();
  for (const m of acyclic) if (take(m.from)) d.merge.push(m);

  for (const it of arr(j.rename)) {
    const o = it as { id?: unknown; name?: unknown; aliases?: unknown; reason?: unknown } | null;
    const id = str(o?.id), name = str(o?.name), reason = str(o?.reason);
    if (!knownIds.has(id) || name === "" || reason === "") continue;
    if (take(id)) d.rename.push({ id, name, aliases: strArr(o?.aliases), reason });
  }

  for (const it of arr(j.split)) {
    const o = it as { id?: unknown; into?: unknown; reason?: unknown } | null;
    const id = str(o?.id), reason = str(o?.reason);
    if (!knownIds.has(id) || reason === "") continue;
    const into = arr(o?.into)
      .map((x) => {
        const p = x as { name?: unknown; paperIds?: unknown } | null;
        // R3: 논문 id는 이번 회차 후보가 보여 준 것만 — 밖의 id는 LLM이 지어낸 것이다.
        return { name: str(p?.name), paperIds: strArr(p?.paperIds).filter((pid) => knownPaperIds.has(pid)) };
      })
      .filter((x) => x.name !== "" && x.paperIds.length > 0); // 논문이 없는 조각은 재배분할 것이 없다
    // 조각이 1개면 분리가 아니다(이름만 바꾸자는 것이면 rename으로 와야 한다). 미지 id를 걷어낸 뒤
    // 여기로 떨어지는 경우가 R3의 "into가 전부 비면 그 split 드롭"이다.
    if (into.length < 2) continue;
    if (take(id)) d.split.push({ id, into, reason });
  }

  for (const it of arr(j.discard)) {
    const o = it as { id?: unknown; reason?: unknown } | null;
    const id = str(o?.id), reason = str(o?.reason);
    if (!knownIds.has(id) || reason === "") continue;
    if (take(id)) d.discard.push({ id, reason });
  }

  // 살아남지 못한 merge 쌍 — 같은 쌍이 여러 번 나왔어도 한 번만 싣는다(소비자는 집합으로 쓴다).
  const kept = new Set(d.merge.map((m) => `${m.from}>${m.to}`));
  const droppedMergePairs: CurateParse["droppedMergePairs"] = [];
  const seenKeys = new Set<string>();
  for (const p of seenPairs) {
    const key = `${p.from}>${p.to}`;
    if (kept.has(key) || seenKeys.has(key)) continue;
    seenKeys.add(key);
    droppedMergePairs.push(p);
  }

  return { decision: d, unreadable: false, droppedMergePairs };
}
