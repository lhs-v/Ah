import { db } from "@/db/client";
import { readAnchorParam } from "../anchor-param";
import { UploadAtHomeHint } from "./upload-hint";
import { LibraryRefreshWhileProcessing } from "./processing-refresh";
import { tFull } from "../terms";
import { CONTENT_MAX_W, PAGE_PAD } from "../home/home-scale";
import { loadLibrary } from "./library-data";
import { libraryQuery } from "./library-view";
import LibraryList from "./library-list";

// 서재(2026-11-26 — 사용자 "앵커를 눌렀을 때 리스트가 바뀌는 부분에 부하"): 서버는 재료를 한 번 읽어(loadLibrary — 목록이 그리는 칸만) 클라 목록에
//   넘긴다. 칩·정렬·출처·검색 전환은 목록이 브라우저 안에서 한다(library-list · library-view) — 전엔 전환마다 이 페이지가 papers 전 칸(85MB)을 다시
//   읽고 622행을 다시 그렸다. 주소의 질의(?anchor=·?sort=·?venue=·?q=)는 첫 그림의 질의다 — 옛 ?lane=은 한 사이클 읽기 호환(anchor-param.ts).
// 앵커 묶음: 서재 칩·행 색은 앵커(요청당 로더 1회 — 소속은 저장하지 않고 읽기 시 계산). 어느 앵커에도 안 든 논문은 잔여(회색).

export const dynamic = "force-dynamic";

export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string; q?: string; anchor?: string; lane?: string; venue?: string }>;
}) {
  const sp = await searchParams;
  const { rows, chips, emptyHint, venueOptions } = await loadLibrary(db);

  // 폭·여백은 앱 공통(10-07 통일 — 훑어 고르기 화면은 홈 표의 CONTENT_MAX_W 1120·PAGE_PAD, 옛 900·"1rem").
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("library")}</h1>
      <LibraryList
        rows={rows}
        chips={chips}
        venueOptions={venueOptions}
        emptyHint={emptyHint}
        initial={libraryQuery(sp, readAnchorParam(sp))}
        intro={
          <>
            <UploadAtHomeHint />
            {/* 처리 중 행이 있을 때만 3초 새로 고침(구 업로드 폼의 폴링 — 폼 삭제 뒤 행이 멈춰 보였다) */}
            <LibraryRefreshWhileProcessing processing={rows.some((p) => p.status === "processing")} />
          </>
        }
      />
    </main>
  );
}
