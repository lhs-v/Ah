import { redirect } from "next/navigation";

// W1-A3: 위키 동결(2026-07-13 사용자 결정) — 라우트만 봉인해 /library로 보낸다.
//   위키 2.0(D-2c "페이지=뷰") 부활 시 이 redirect를 걷어내고 목록 화면을 복원할 것.
//   slugify 등 순수 모듈(src/wiki/)은 query2가 의존하므로 삭제하지 않는다.
export default function WikiIndex() {
  redirect("/library");
}
