import { redirect } from "next/navigation";

// W1-A3: 위키 동결(2026-07-13 사용자 결정) — 라우트만 봉인해 /library로 보낸다.
//   위키 2.0(D-2c "페이지=뷰") 부활 시 이 redirect를 걷어내고 목록 화면을 복원할 것.
//   순수 모듈 src/wiki/slug.ts는 08-04 현재 운영 호출자 0(자기 테스트만 소비)이지만 복원 표면으로
//   남긴다 — 근거는 그 파일 머리말.
export default function WikiIndex() {
  redirect("/library");
}
