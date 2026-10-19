# 대화에서 서재로 — MCP 커넥터 포착 + 관심 모델 설계

작성 2026-10-19 · 상태: **초안(사용자 검토 전)** · 범위: 사용자 결정 3건(아래 §0)을 받아 쓴 1차 설계. 2차(주 단위 추천)는 §7에 골격만.

## 0. 사용자 결정(2026-10-19)
1. 내가 Claude에 **물어본 논문**과 **Claude가 답하며 다룬 논문**을 자동으로 서재에 넣는다. 업로드 이유 칸은 에이전트(Claude)가 쓴다.
2. "넣어 달라"고 말해야 넣는 것이 **아니다**. 다뤘으면 중복을 확인하고 넣는다 — 내가 해야 할 일을 줄이는 방향.
3. 트리거는 **MCP**. 쓰는 곳: Claude 데스크톱 앱 + Claude Code, 웹은 아주 가끔.
4. 나아가 이 기록을 바탕으로 **주 단위 추천**(지금의 인용 겹침 추천 업그레이드 — "멘탈 모델").

## 1. 목적과 원칙
- **목적**: 서재가 "이미 가진 것"만 알던 것에서 "지금 무엇을 묻고 있는지"까지 알게 한다. 질문·답변에서 온 논문과 그 이유는 서재보다 앞서는 관심 신호다.
- **사람 일 줄이기**: 포착은 확인 없이 자동. 대신 어디서 왔는지 보이고(서재 소식) 한 번에 되돌릴 수 있다 — 저자 신원 자동 교정·개념 자동 승인과 같은 "자동 + 되돌리기" 패턴(ARCHITECTURE §5 A·K).
- **파생 사본 금지**(§6.5): 포착 원장 한 표만 새로 두고, 논문·이유·소식은 기존 열·표를 쓴다.
- **LLM은 회색지대만**: "다뤘는가"의 판단은 Claude(호출 측)가, 식별·중복·생성은 서버가 결정론으로.

## 2. 접속 구조
```
Claude 앱/웹(claude.ai 커넥터) ─┐                      ┌─ Next.js 운영 서버(:3000)
Claude Code(claude mcp add) ────┼─ https://mcp.lhs-v.com ─┤   /api/mcp/[token]  ← mcp-handler(Streamable HTTP, 무상태)
                                 (cloudflared, Access 없음)   └─ 기존 생성 경로 createExternalPaper → 인입 체인
```
- **왜 별도 호스트인가**: claude.ai 커넥터는 Anthropic 클라우드에서 접속하므로 공개 주소여야 하고(localhost 불가), `ah.lhs-v.com`의 Cloudflare Access 로그인을 통과할 수 없다. 같은 터널에 `mcp.lhs-v.com → localhost:3000` 인그레스를 하나 더 두고 그 호스트만 Access 밖에 둔다. 세 클라이언트(앱·Code·웹)가 전부 같은 주소를 쓴다.
- **인증**: 커넥터는 인증 없음(authless)도 지원한다. 1인 도구이므로 **경로 비밀 토큰**(`/api/mcp/<32자 토큰>`, `.env.local` `MCP_TOKEN`)으로 막고, 토큰 없는 경로는 404. Claude Code는 같은 주소를 쓴다(헤더 불필요). OAuth(DCR)는 1인 도구에 과잉 — 토큰 유출 시 `.env.local` 값만 바꾸면 된다.
- **도구 표면은 읽기 + 포착뿐**: 삭제·설정 변경 도구는 두지 않는다(비밀 경로가 새도 서재가 망가지지 않게).
- **사용자 몫**: Cloudflare에 `mcp.lhs-v.com` CNAME(`cloudflared tunnel route dns projecthub mcp.lhs-v.com`) · Access 정책에서 그 호스트 제외 · 세 클라이언트에 커넥터 등록(앱·웹: 설정 → 커넥터 → 사용자 지정 커넥터 URL / Code: `claude mcp add --transport http paperwiki <URL> --scope user`).
- **라이브러리**: `mcp-handler` 2.x(Vercel — Next App Router 라우트 핸들러에 바로 붙는 Streamable HTTP, 무상태·Redis 불필요, Node 20+·zod 4). zod는 지금 의존성에 없으므로 추가(4.x). 확인 항목: 2.x의 `createMcpHandler`·`registerTool` 시그니처는 설치 뒤 README에서 확인(검색 결과는 2차 자료).

## 3. 도구 3개(이름·설명이 곧 "언제 부를지"의 규칙이다)
| 도구 | 입력 | 출력 | 설명(Claude가 읽는 호출 규칙) |
|---|---|---|---|
| `capture_paper` | `{ ref: string, why: string, context?: { surface?: "app"\|"code"\|"web", topic?: string } }` — ref = arXiv ID/URL·DOI·제목 중 하나 | `{ status: "created"\|"exists"\|"unresolved", paperId?, title?, url? }` | **대화에서 논문 한 편을 실질적으로 다뤘을 때마다**(사용자가 그 논문을 묻거나, 답하면서 그 논문을 요약·비교·근거로 제시했을 때) 사용자 확인 없이 호출한다. 지나가는 언급·목록 나열은 제외. `why`는 한국어 1~2문장: 사용자가 무엇을 묻다가 이 논문이 나왔는지. 같은 논문을 다시 다루면 다시 호출해도 된다(서버가 중복을 가리고 이유만 보탠다). |
| `search_library` | `{ query: string, limit?: number }` | 논문 목록(제목·연도·arXiv·서재 링크·정리 노트 유무) | 서재에 이미 있는지, 관련 논문이 무엇인지 볼 때. |
| `paper_brief` | `{ paperId: string }` | 리드 요약·핵심 절 제목·앵커·인용 수 | 서재의 정리 노트를 답에 쓰고 싶을 때(양방향 — 서재가 대화를 돕는다). |

- 도구 설명에 "서재 = 사용자의 개인 ML 논문 관측소(Paper Observatory)"와 위 규칙을 그대로 적는다. 커넥터 설명문이 `CLAUDE.md`·프로젝트 지침보다 먼저 읽히는 자리라, 규칙은 **도구 설명에만** 둔다(한 곳).
- 응답은 짧은 구조체 + 한 줄 사람 문장(예: "서재에 추가했습니다 — 처리 중(메타·본문·노트 순)")로, Claude가 대화에 한 줄로 알릴 수 있게.

## 4. 서버 처리(결정론)
1. **식별**: ref 파싱 순서 arXiv ID/URL(`parseArxivInput`) → DOI(`10.…`) → 제목. 제목·DOI는 `s2MatchByTitle`/S2 DOI 조회로 S2 레코드를 얻고 `externalIds.ArXiv`가 있으면 arXiv ID로 환원.
2. **중복**: `papers.arxiv_id` → `papers.s2_id` → 정규화 제목(소문자·구두점 제거) 완전 일치 순으로 찾는다. 있으면 `exists`.
3. **생성**: arXiv ID가 있으면 `createExternalPaper`(기존 업로드 독 경로 — 인입 체인·여정·정리 노트가 그대로 돈다). arXiv ID가 없는 논문(S2만 있는 학회 논문 등)은 이번 범위에서 **unresolved**로 두고 인박스 "수집 복구" 흐름에 카드를 낸다(제목·이유·S2 링크·"arXiv ID 입력" 한 칸) — 비arXiv 인입은 별도 설계(§8).
4. **이유**: `papers.why_note`가 비면 채우고(기존 `fillWhyNoteIfEmpty`), 차 있으면 **덧붙인다**(빈 줄 + 날짜 + 이유 — 이유 칸은 사용자가 쓰던 자유 글이므로 이어 쓰기가 안전).
5. **원장** `paper_captures`(신설, 추가 전용): `id · paper_id(null 허용 — unresolved) · ref_raw · resolved_by(arxiv|doi|title|none) · why · surface · topic · captured_at · undone_at`. 추천(§7)과 "대화에서 온 논문" 표시의 원천. 같은 논문 재포착도 행을 더한다(관심의 반복 = 신호).
6. **소식**: 스포트라이트 변화 종류 `captured_from_chat`(갈래 library, base 0.6, 첫 줄 "대화에서 들어온 논문 — <제목>", 둘째 줄 = why)이 서재 소식 목록에 오른다. 카드 행동 = [되돌리기]: `undone_at` 기록 + 논문 `map_status = shelved`(지도만 제외) — 삭제는 하지 않는다(사용자가 원하면 /status DB 관리). 되돌린 논문은 같은 ref가 다시 와도 `exists`로만 답하고 다시 살리지 않는다(대화에서 또 다루면 Claude가 그 사실을 알려 주도록 응답 문장에 "이전에 되돌린 논문" 표기).

## 5. 화면
- **홈 서재 소식**: 위 종류 한 줄(새 모양 없음).
- **인박스 수집 복구**: unresolved 카드(기존 카드 틀 + why 줄).
- **논문 페이지 "왜" 칸**: 그대로(이어 쓰기만). 머리말에 "대화에서(앱·10-19)" 배지 하나 — `paper_captures`에서 읽는다.
- **/status 대기열**: 없음(기계가 끝내는 일이라 사람 대기 수에 안 든다 — 인박스 H6 규칙).

## 6. 테스트·검증
- 단위: ref 파싱 3갈래 · 중복 3단계 · why 이어 쓰기 · unresolved 카드 · 되돌리기 뒤 재포착 `exists`.
- 도구 계약: `tools/list` 스냅숏(이름·설명·스키마) 핀 — 설명 문구가 곧 동작 규칙이라 바뀌면 테스트가 알린다.
- 실측: Claude Code에서 커넥터 등록 → 논문 하나를 묻고 → 홈 소식·논문 페이지·인박스 확인. 앱은 사용자가 등록 뒤 같은 절차.

## 7. 2차 — 주 단위 추천(골격, 별도 스펙)
- **관심 모델** = 앵커(명시) + `paper_captures` why·topic 임베딩(mxbai, 최근 4주 감쇠) + 서재 인용 그래프(지금 /gaps의 겹침).
- **후보**: 포착·앵커 논문의 S2 추천(`/recommendations`)과 인용·피인용, 최근 2주 arXiv 신규.
- **잡** `recommend`(주 1회) → 스포트라이트 discovery 종류 `weekly_pick` 5장(이유 한 줄 = 어느 질문·앵커와 가까운지).
- 데이터가 쌓인 뒤(포착 20건 이상) 설계한다.

## 8. 이월·열린 질문
- 비arXiv 논문 인입(S2 레코드만으로 생성) — 인입 체인이 arXiv PDF를 전제한다.
- 커넥터 설명문의 "다뤘다" 판단은 Claude의 재량이라 과소·과다 포착이 있을 수 있다 → 한 달 뒤 `paper_captures`로 정밀도 확인, 문구 조정.
- 경로 토큰이 대화 로그(Code의 `.mcp.json`·앱 설정)에 남는다 — 유출 시 토큰 교체 절차만 문서화.
