"use client";

// ⌘K 커맨드 팔레트(스펙 §6) — 전역 점프. ⌘K/Ctrl+K 또는 "palette:open" 이벤트(리더 슬림 바 ⌘K 버튼)로 열림.
// 소스 /api/palette 1회 fetch 세션 캐시. 매칭은 matchNodes(singularity) 재사용(빈 질의=최근 논문 몇 개).
// 키보드: ↑↓ 이동·Enter 이동·Esc 닫기. 접근성: role=listbox/option·포커스 트랩·활성 옵션 aria-selected.
// 오버레이·행 스타일은 기존 팝오버/카드 다크 토큰만(새 스타일 발명 없음).

import { useEffect, useRef, useState, useCallback } from "react";
import { useRouter, usePathname } from "next/navigation";
import { matchNodes, type MatchableNode } from "@/graph/singularity";
import type { PaletteItem } from "./api/palette/route";
import { apiCall, SEARCH_DELAY } from "@/app/api-call";
import { FS, FS_BADGE } from "@/app/home/home-scale";

const TYPE_LABEL: Record<PaletteItem["type"], string> = {
  paper: "논문",
  task: "태스크", // 감사 B5 A100: task 명칭 "태스크" 하나로
  concept: "개념",
  benchmark: "벤치마크",
  institution: "기관",
  author: "저자", // 감사 B5 A111 — 질의마다 서버 검색(GET /api/palette?q=)
  page: "페이지",
};

// 저자 서버 검색 지연(ms)은 api-call의 SEARCH_DELAY(/anchors 후보 검색과 한 벌).

/** 저자 검색 결과를 로컬 매칭 결과에 끼운다 — 논문 묶음 바로 뒤(소스 순서: 논문 → 태스크 → …). 서버가 이미 질의로 찾았으므로
 *  matchNodes를 다시 거치지 않는다. 같은 id가 이미 있으면 중복을 빼고, 상한은 호출부의 capPerType이 나눈다. */
export function mergeAuthorHits(matched: PaletteItem[], hits: PaletteItem[]): PaletteItem[] {
  if (hits.length === 0) return matched;
  const seen = new Set(matched.map((it) => it.id));
  const fresh = hits.filter((h) => !seen.has(h.id));
  const papers = matched.filter((it) => it.type === "paper");
  return [...papers, ...fresh, ...matched.filter((it) => it.type !== "paper")];
}

// 결과 상한(긴 목록 렌더 폭주 방지 — 스크롤 대신 상위만).
const MAX_RESULTS = 40;

/** 상한 자르기 — 종류별 라운드로빈으로 자리를 나눠, 소스 앞쪽의 논문 수백 편이 태스크·개념·페이지를 밀어내지
 *  않게 한다(audit A27). 고른 뒤에는 원래 순서(종류 묶음)를 유지한다. */
export function capPerType(matched: PaletteItem[], max: number): PaletteItem[] {
  if (matched.length <= max) return matched;
  const byType = new Map<PaletteItem["type"], number[]>();
  matched.forEach((it, i) => {
    const q = byType.get(it.type);
    if (q) q.push(i);
    else byType.set(it.type, [i]);
  });
  const queues = [...byType.values()];
  const keep = new Set<number>();
  for (let round = 0; keep.size < max; round++) {
    let added = false;
    for (const q of queues) {
      if (round < q.length && keep.size < max) {
        keep.add(q[round]);
        added = true;
      }
    }
    if (!added) break;
  }
  return matched.filter((_, i) => keep.has(i));
}

export default function CommandPalette() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // 세션 캐시: 한 번 로드하면 재사용(팔레트 재개봉 시 재요청 없음).
  const [items, setItems] = useState<PaletteItem[] | null>(null);
  const [authorHits, setAuthorHits] = useState<{ q: string; items: PaletteItem[] }>({ q: "", items: [] });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  // 열기(⌘K/Ctrl+K + "palette:open" 이벤트 — 전역 바의 ⌘K 버튼은 2026-10-20에 상태 점으로 바뀌었고, 이벤트는 리더 슬림 바
  // ⌘K 버튼이 던진다. 버튼이 하나도 없어도 단축키로 열린다). 입력·textarea 포커스 중 단축키는 브라우저 기본 존중 위해 여전히 가로챔
  // (⌘K는 전역 관례라 입력 중에도 연다 — 단, 팔레트 자체 입력은 아래 onKeyDown이 처리).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("palette:open", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("palette:open", onOpen);
    };
  }, []);

  // 이동 완료 시 닫기(라우트 변경 감지) — go()의 setOpen(false)만으로는 layout에 상주하는
  // 팔레트가 새 경로에서 열린 채 남을 수 있어, pathname 변화에 확정적으로 닫는다.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // 열릴 때: 소스 지연 로드(1회) + 입력 포커스 + 상태 초기화.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    if (items == null) {
      void apiCall<{ items?: PaletteItem[] }>("/api/palette", "GET")
        .then((r) => setItems(r.ok ? r.data.items ?? [] : []));
    }
    // 포커스는 렌더 후.
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, items]);

  // 저자 검색(감사 B5 A111): 질의가 2자 이상이면 잠시 뒤 서버에 묻는다. 늦게 온 옛 응답은 버린다(q 비교·abort).
  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      // 중단·네트워크 실패(status 0)는 저자 없이 로컬 결과만(팔레트 전체를 막지 않는다).
      void apiCall<{ items?: PaletteItem[] }>(`/api/palette?q=${encodeURIComponent(q)}`, "GET", undefined, { signal: ctrl.signal })
        .then((r) => {
          if (r.ok) setAuthorHits({ q, items: r.data.items ?? [] });
          else if (r.status !== 0) setAuthorHits({ q, items: [] });
        });
    }, SEARCH_DELAY);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [open, query]);

  // 결과 계산: 질의 있으면 matchNodes(논문·태스크·개념·페이지 평탄 필드) + 저자 서버 검색, 없으면 논문 상위 8 + 페이지.
  const source = items ?? [];
  let results: PaletteItem[];
  if (query.trim()) {
    const matchable: MatchableNode[] = source.map((it) => ({
      id: it.id,
      title: it.title,
      alias: it.alias,
      org: it.org,
      orgs: it.orgs,
      primaryTaskSlug: it.primaryTaskSlug,
      anchorName: it.anchorName,
      methodSlugs: it.methodSlugs,
    }));
    const matched = matchNodes(matchable, query);
    const hits = authorHits.q === query.trim() ? authorHits.items : []; // 지금 질의의 응답만
    results = capPerType(mergeAuthorHits(source.filter((it) => matched.has(it.id)), hits), MAX_RESULTS);
  } else {
    // 빈 질의: 페이지 전부 + 최근 추가 논문 몇 개(재진입 힌트 — 소스가 created_at 내림으로 온다).
    const pages = source.filter((it) => it.type === "page");
    const papersFew = source.filter((it) => it.type === "paper").slice(0, 8);
    results = [...pages, ...papersFew];
  }

  // 활성 인덱스 경계 보정(결과 길이 변화 시).
  useEffect(() => {
    setActive((a) => Math.min(Math.max(0, a), Math.max(0, results.length - 1)));
  }, [results.length]);

  const go = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) return;
      setOpen(false);
      router.push(item.href);
    },
    [router],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") {
      // 포커스 트랩: 팔레트는 단일 입력 UI(옵션은 activedescendant) — Tab이 밖으로 새지 않게 입력에 고정.
      e.preventDefault();
      inputRef.current?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (results.length ? (a + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(results[active]);
    }
  };

  // 활성 옵션이 보이도록 스크롤.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.children[active] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  if (!open) return null;

  return (
    <div
      role="presentation"
      onMouseDown={(e) => {
        // 오버레이(자기 자신) 클릭 시 닫기. 내부 패널 클릭은 전파로 구분.
        if (e.target === e.currentTarget) setOpen(false);
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "rgba(4,6,14,0.6)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: "12vh",
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="커맨드 팔레트"
        onKeyDown={onKeyDown}
        style={{
          width: "min(560px, calc(100vw - 32px))",
          maxHeight: "70vh",
          display: "flex",
          flexDirection: "column",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          overflow: "hidden",
          boxShadow: "0 12px 40px rgba(0,0,0,0.5)",
        }}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          placeholder="논문·저자·태스크·개념·페이지 검색…"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-listbox"
          aria-activedescendant={results[active] ? `palette-opt-${results[active].id}` : undefined}
          style={{
            border: "none",
            borderBottom: "1px solid var(--border)",
            background: "transparent",
            color: "var(--text)",
            fontSize: FS[1],
            padding: "12px 14px",
            outline: "none",
          }}
        />
        <ul
          ref={listRef}
          id="palette-listbox"
          role="listbox"
          aria-label="검색 결과"
          style={{ margin: 0, padding: 4, listStyle: "none", overflowY: "auto", flex: 1 }}
        >
          {items == null ? (
            <li style={{ padding: "10px 12px", color: "var(--muted)", fontSize: FS[0] }}>불러오는 중…</li>
          ) : results.length === 0 ? (
            <li style={{ padding: "10px 12px", color: "var(--muted)", fontSize: FS[0] }}>결과 없음</li>
          ) : (
            results.map((it, i) => {
              const isActiveRow = i === active;
              return (
                <li
                  key={it.id}
                  id={`palette-opt-${it.id}`}
                  role="option"
                  aria-selected={isActiveRow}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    go(it);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: 6,
                    cursor: "pointer",
                    background: isActiveRow ? "var(--border)" : "transparent",
                    minHeight: 44,
                    boxSizing: "border-box",
                  }}
                >
                  <span
                    style={{
                      fontSize: FS_BADGE,
                      color: "var(--muted)",
                      border: "1px solid var(--border)",
                      borderRadius: 4,
                      padding: "1px 5px",
                      flex: "0 0 auto",
                      minWidth: 34,
                      textAlign: "center",
                    }}
                  >
                    {TYPE_LABEL[it.type]}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span
                      style={{
                        fontSize: FS[0],
                        color: "var(--text)",
                        display: "block",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {it.label}
                    </span>
                    {it.sub && (
                      <span
                        style={{
                          fontSize: FS[0],
                          color: "var(--muted)",
                          display: "block",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {it.sub}
                      </span>
                    )}
                  </span>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
