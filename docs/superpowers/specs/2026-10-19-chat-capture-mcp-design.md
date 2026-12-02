# 대화에서 서재로 — MCP 커넥터 포착 + 관심 모델 설계

작성 2026-10-19 · 상태: **구현됨(master — §9 구현 기록)** · 범위: 사용자 결정 3건(아래 §0)을 받아 쓴 1차 설계. 2차(주 단위 추천)는 §7에 골격만.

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
| `capture_paper` | `{ ref: string, why: string, context?: { surface?: "app"\|"code"\|"web", topic?: string } }` — ref = arXiv ID/URL·DOI·제목 중 하나 | `{ status: "created"\|"exists"\|"unresolved", paperId?, title?, url?, previouslyUndone?, duplicateOf?, knownUnresolved?, retryLater?, notOnArxiv?, bibliographyOnly? }` | **대화에서 논문 한 편을 실질적으로 다뤘을 때마다**(사용자가 그 논문을 묻거나, 답하면서 그 논문을 요약·비교·근거로 제시했을 때) 사용자 확인 없이 호출한다. 지나가는 언급·목록 나열은 제외. `why`는 한국어 1~2문장: 사용자가 무엇을 묻다가 이 논문이 나왔는지. **같은 대화에서는 같은 논문을 한 번만** 호출한다. 다른 대화·다른 날에 다시 다루면 다시 호출한다(서버가 중복을 가리고 이유만 보탠다). |
| `search_library` | `{ query: string, limit?: number }` | 논문 목록(제목·연도·arXiv·서재 링크·정리 노트 유무) | 서재에 이미 있는지, 관련 논문이 무엇인지 볼 때. |
| `paper_brief` | `{ paperId: string }` | 리드 요약·핵심 절 제목·앵커·인용 수 | 서재의 정리 노트를 답에 쓰고 싶을 때(양방향 — 서재가 대화를 돕는다). |

- 도구 설명에 "서재 = 사용자의 개인 ML 논문 관측소(Paper Observatory)"와 위 규칙을 그대로 적는다. 커넥터 설명문이 `CLAUDE.md`·프로젝트 지침보다 먼저 읽히는 자리라, 규칙은 **도구 설명에만** 둔다(한 곳).
- 응답은 짧은 구조체 + 한 줄 사람 문장(예: "서재에 추가했습니다 — 처리 중(메타·본문·노트 순)")로, Claude가 대화에 한 줄로 알릴 수 있게.

## 4. 서버 처리(결정론)
1. **식별**: ref 파싱 순서 arXiv ID/URL(`parseArxivInput`) → DOI(`10.…`) → 제목. 제목·DOI는 `s2MatchByTitle`/S2 DOI 조회로 S2 레코드를 얻고 `externalIds.ArXiv`가 있으면 arXiv ID로 환원. 제목 갈래의 S2 응답은 ref 제목과 대조해 문턱 미달이면 매칭이 없었던 것으로 친다(§9 제목 매칭 대조). S2가 던지면(답하지 못함 — 429·5xx·망) "없다"는 답과 가르고, s2 회차가 다시 묻는다(§9 다시 묻기).
2. **중복**: `papers.arxiv_id` → `papers.s2_id` → 정규화 제목(소문자·구두점 제거) 완전 일치 순으로 찾는다. 있으면 `exists`.
3. **생성**: arXiv ID가 있으면 `createExternalPaper`(기존 업로드 독 경로 — 인입 체인·여정·정리 노트가 그대로 돈다). arXiv ID가 없는데 S2가 그 논문을 **알아봤으면**(대조를 넘은 레코드) **수집 입구** `collectPaper`(`src/ingest/collect.ts` — [+ 수집]과 같은 한 벌, 입장 chat_capture/agent)로 들인다(2026-11-25 — §9 "arXiv에 없는 논문도 서재로"): 공개 PDF가 있으면 받아 보고, 없거나 받지 못하면 **서지만 있는 논문**(본문 없음 — 할 일이 아니다, 응답 `notOnArxiv` · 공개 PDF가 아예 없으면 `bibliographyOnly`). S2가 **모르면**(레코드 없음·제목 대조 기각) 종전 그대로 인박스 "수집 복구" 카드(제목·이유·arXiv 검색 링크·"arXiv ID 입력" 한 칸). S2의 답은 원장 행에 남는다(`s2_checked_at`·`s2_record` — 0078, 답의 기록).
4. **이유**: `papers.why_note`가 비면 채우고(기존 `fillWhyNoteIfEmpty`), 차 있으면 **덧붙인다**(빈 줄 + 날짜 + 이유 — 이유 칸은 사용자가 쓰던 자유 글이므로 이어 쓰기가 안전).
5. **원장** `paper_captures`(신설, 추가 전용): `id · paper_id(null 허용 — unresolved) · ref_raw · resolved_by(arxiv|doi|title|none) · why · surface · topic · captured_at · undone_at`. 추천(§7)과 "대화에서 온 논문" 표시의 원천. 같은 논문 재포착도 행을 더한다(관심의 반복 = 신호).
6. **소식**: 스포트라이트 변화 종류 `captured_from_chat`(갈래 **mine "내 기록"**, base 0.7, 첫 줄 "대화에서 들어온 논문 — <제목>", 둘째 줄 = why)이 서재 소식 목록에 오른다.
   - **사용자 결정(2026-10-19, 1차 구현 당일)**: "대화 포착 논문은 사용자가 직접 올린 것이 아니니 점수를 따로 모델링하라." 근거: 처음엔 갈래 library(0.6)라 개념 병합·저자 교정과 갈래당 4장 상한(floor(8/2))을 다퉜고 요인도 공통 것뿐이라, 9편이 들어와 1편만 보였다.
   - **갈래·값**: 내 기록 묶음 끝(대화에서 관심을 보인 기록이지 서재의 변화가 아니다) · base 0.7(why_note·highlight와 같은 단) · 반감기 = 갈래 값 7일(열지 않은 채 2~3주면 흐려진다) · 본 횟수 원복 14일(why_note 관례). 화면은 갈래 글리프 ✎.
   - **포착 고유 요인**(수집기 `collectors/capture.ts`, 기존 훅만): 재포착 횟수 = 크기(`magnitudeRaw` — 다시 다룰수록 큼) · 준비도 = 정리 노트가 없으면(`paper_notes` 행 없음 ∨ status ≠ ready) `demote 0.6` + `noteReady:false`, 있으면 낮춤 없음 + `noteReady:true`(근거: 읽을 수 있게 된 순간이 의미 있는 변화다) — 키 `captured_from_chat:<id>:<ready|pending>`라 준비되면 **새 카드**, 옛 카드는 다음 회차에 닫힌다 · 열어 보면 닫힘 = 논문 방문(entity_visits)이 1 이상이면 초안 없음(why_note와 같은 규율).
   - **문구**: 근거 줄 "앱 대화 · 2026-10-19 · 2번 다룸 · 노트 준비됨|노트 처리 중" · 종류 설명 "대화에서 다룬 논문 — 열어 보면 닫히고, 정리 노트가 준비되면 다시 한 번 알린다".
   카드 행동 = [되돌리기]: `undone_at` 기록 + 논문 `map_status = shelved`(지도만 제외) — 삭제는 하지 않는다(사용자가 원하면 /status DB 관리). 되돌린 논문은 같은 ref가 다시 와도 `exists`로만 답하고 다시 살리지 않는다(대화에서 또 다루면 Claude가 그 사실을 알려 주도록 응답 문장에 "이전에 되돌린 논문" 표기).

## 5. 화면
- **홈 서재 소식**: 위 종류 한 줄(새 모양 없음).
- **인박스 수집 복구**: unresolved 카드(기존 카드 틀 + why 줄) — Semantic Scholar도 모르는 ref만. arXiv에 없는 논문은 서재 논문이 되고(§4-3 · §9), 서지만 있는 논문은 할 일이 아니라 오지 않는다(2026-11-24의 회색 목록 "서재 밖 논문"은 11-25에 걷었다).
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
- ~~비arXiv 논문 인입(S2 레코드만으로 생성)~~ — **2026-11-25 완료**(§9 "arXiv에 없는 논문도 서재로"): 수집 입구 `collectPaper`가 arXiv 밖 논문 전부의 입구가 되고, 공개 PDF를 얻지 못하면 서지만 있는 논문(0079)으로 들어온다.
- 커넥터 설명문의 "다뤘다" 판단은 Claude의 재량이라 과소·과다 포착이 있을 수 있다 → 한 달 뒤 `paper_captures`로 정밀도 확인, 문구 조정.
- 경로 토큰이 대화 로그(Code의 `.mcp.json`·앱 설정)에 남는다 — 유출 시 토큰 교체 절차만 문서화.

## 9. 구현 기록(1차 — 2026-10-19 · 브랜치 chat-capture)
- **커밋**: caa8b6d 원장 `paper_captures`(0067, 생성만)·어휘 `src/capture/vocab.ts`·MCP 의존성 → 9a1fa81 포착 본체 `src/capture/capture.ts`(+`s2ByDoi`) → 37cf0d2 MCP 입구 `/api/mcp/[token]`·도구 3개(`src/capture/mcp.ts`) → 7495809 인박스 unresolved 카드·`/api/capture/[id]/{retry,undo}` → 95fd904 스포트라이트 26번째 종류 `captured_from_chat`·서재 소식 행 [되돌리기] → c6bf59f 논문 페이지 "대화에서" 배지.
- **결정 ①** 도구 설명 = §3 표 문구 그대로 + 머리 "서재 = 사용자의 개인 ML 논문 관측소(Paper Observatory)." — `tools/list` 이름·설명·입력 스키마를 리터럴로 핀(`tests/capture/mcp-route.test.ts`). 출력 스키마도 선언했다(capture_paper `previouslyUndone?` 하나를 더해 "이전에 되돌린 논문" 문장의 근거를 구조체로도 준다).
- **결정 ②** 되돌린 논문의 재포착은 원장 행을 **되돌려진 채로**(undone_at = 포착 시각) 남기고 이유도 보태지 않는다 — 소식 카드가 다시 뜨지 않게. 되돌리기는 그 논문의 원장 전부 + `map_status = shelved` + 카드 즉시 닫힘. S2가 던지면 식별 없이 진행(로컬 제목 중복 → 없으면 unresolved — 대화 중 도구 실패보다 원장에 남는다).
- **결정 ③** unresolved 카드는 수집 복구 흐름의 셋째 모양(stage "capture" — 여정 카드 뒤)이고 `loadInboxCounts.repair`에 더한다: §5 "/status 대기열: 없음"은 기계가 끝내는 포착(created·exists)을 말한다고 읽었다 — unresolved는 사람이 arXiv ID를 넣거나 무시해야 끝나고, 카드가 있는데 수가 0이면 인박스 H8(흐름 수 = 카드)이 깨진다. §4-3의 "S2 링크"는 원장에 s2_id 칸이 없어 arXiv 검색 링크(ref 원문)로 갈음했다.
- **결정 ④** 서재 소식 카드: 대상 = 제목, 변화 값 = “이유”, 근거 = "앱 대화 · 날짜(· N번 다룸)"(같은 날 사용자 결정으로 갈래 mine·끝에 노트 상태 — §4-6) — "대화에서 들어온 논문"은 종류 낱말 자리(목록 아랫줄 머리)가 말한다(종류 낱말을 대상에 되풀이하지 않는 text.ts 규율). 행동은 `CardView.action`(선택 칸 — 종류를 아는 곳은 `load.actionOf` 한 줄) → 목록 행 끝 글자 버튼. 범위 밖(보고만): §7 추천 · §8 비arXiv 인입 · 되돌리기 취소.
- **2묶음(10-23 · 브랜치 capture-2, 마이그레이션 없음)**: 실측 4일 220회(created 118 · exists 33 · unresolved 69, 평균 2.7초 · 5초 넘는 호출 44회 · 최대 28초)에서 세 문제 — 같은 대화의 반복 호출이 원장·why 문단을 불림(WatchHand why_note 문단 7개·1,069자) · DOI·제목 ref가 로컬보다 S2를 먼저 부름 · 이미 못 찾은 ref도 다시 S2에 물음(못 찾은 ref 55개에 68행). 세 규칙(`src/capture/capture.ts` 머리 주석이 정본 순서 — 파싱 → 로컬 → 기억 → 식별 → 있음 → 생성): ① **로컬 먼저** — arXiv = `arxiv_id` · DOI = `papers.doi` 대소문자 무시(`findByDoi`) · 제목 = 정규화 제목 완전 일치, 있으면 S2 없이 exists · ② **같은 대화 중복 창** `CAPTURE_DEDUPE_MS = 30분` — 찾은 논문에 같은 surface(null끼리)·되돌림 아님·now − 30분 이후의 원장 행이 있으면 새 행·이유를 쓰지 않고 `{ status: "exists", duplicateOf, captureId: 그 행 }`, 문장 "이미 이 대화에서 포착한 논문입니다 — 다시 적지 않았습니다." · ③ **못 찾은 ref 기억** `UNRESOLVED_MEMORY_DAYS = 14` — DOI·제목 ref가 로컬에 없고 같은 `ref_raw`(trim)가 14일 안에 미해결이면 S2 없이 unresolved 행만 남기고 `knownUnresolved`, 문장 "지난번에도 arXiv에서 찾지 못한 논문입니다 — 인박스 수집 복구에 있습니다." 출력 스키마에 `duplicateOf?`·`knownUnresolved?`(결정 ①의 `previouslyUndone?`와 같은 이유 — 문장의 근거를 구조체로도). 도구 설명 마지막 문장 → "**같은 대화에서는 같은 논문을 한 번만** 호출한다. 다른 대화·다른 날에 다시 다루면 다시 호출한다(서버가 중복을 가리고 이유만 보탠다)."(§3 표). 짝 — 관측 일지의 대화 세션 경계도 같은 날 surface + 30분 간격으로 바꿨다(일지 스펙 §2).
- **제목 매칭 대조(11-07 · 브랜치 fix/capture-title-guard, 마이그레이션 없음)**: 실사례 — ref "The Bubble Cursor … (Grossman, Balakrishnan, 2005)"에 S2 `/paper/search/match`가 아르헨티나 내과 학회 초록집을 돌려줬고 그 제목이 MCP 응답에 그대로 나갔다(arXiv ID가 없어 unresolved로 끝남 — 실원장 `resolved_by = title` 6행은 전부 제목 완전 일치라 피해 없음). arXiv ID가 있었으면 사람 확인 없이 엉뚱한 논문이 들어올 자리라(파일 인입의 `title_match` 확인이 포착에는 없다) `identify` 제목 갈래에 `refMatchesTitle`을 넣었다: `normalizeTitle` + 끝의 출처 꼬리를 뗀 열쇠(`stripCitationTail`·`refTitleKeys`) + 편집 거리 비율 ≥ `TITLE_MATCH_MIN`(0.9) + 숫자 같음. 미달이면 arXiv ID·s2_id를 쓰지 않고 제목은 ref로 남아 unresolved. **문턱 근거**(운영 DB 읽기 전용): 다른 논문 58,896쌍(서재 41,328 + 미해결 제목 ref 61건 × 서재 17,568) 최고 0.875(Qwen2.5 ↔ Qwen3 Technical Report) · 같은 논문 284쌍(인쇄된 제목 ↔ S2 제목, arXiv ID로 보증)은 270쌍 1.0 · 줄바꿈 하이픈이 남은 6쌍 0.980~0.987 · 나머지 8쌍 0.864 이하(부제·머리말이 한쪽에만 있거나 S2가 다른 제목으로 적음 — 사람에게 가는 안전한 쪽). 0.875와 0.980 사이는 판정이 같고 0.9에서 같은 논문 276/284 통과 · 다른 논문 0건 통과. 지표는 토큰 Dice는 틈이 없고(다른 논문 0.909 > 표기 잡음 0.824) 문자 3-gram Dice는 좁아(0.909 < 0.945) 편집 거리로 정했다. 숫자 대조는 버전만 다른 제목(DeepSeek-V2 ↔ V3 Technical Report 0.964) 때문이고 같은 논문 276쌍 중 이것으로 떨어지는 쌍은 없다. **꼬리 공유**: 미해결 제목 ref 61건 중 34건이 꼬리를 달고 있어 `linkUnresolvedCaptures`(비교는 완전 일치 유지)와 `findLocal`도 같은 처리를 쓴다 — 안 그러면 같은 ref가 논문이 나중에 들어오면 이어지고 먼저 있었으면 카드로 남는다. **남은 것**: S2 검색어에는 꼬리가 그대로 들어간다(실 네트워크 없이 효과를 잴 수 없어 이번에 바꾸지 않았다).
- **S2가 답하지 못한 ref 다시 묻기(11-08 · 브랜치 fix/capture-s2-retry, 마이그레이션 없음)**: 운영(11-08 읽기 전용 조회) — 웹 로그의 포착 S2 429 21줄(10-21~11-07)을 원장에 맞춘 17건(DOI ref 10 · 제목 ref 7)이 **전부 미해결**이었다. 던짐을 "없다"와 같게 적었고, ③ 기억이 14일 동안 다시 묻지 않았으며(다시 언급된 2건도 막혔다 — 다시 언급이 새 미해결 행이라 창이 밀린다), 뒤에서 다시 묻는 곳이 없었다(인박스 [포착 재시도]는 사람이 arXiv ID를 넣는 칸). 반면 S2 잡(재수확·저자·인용 수 스냅숏)은 실패한 대상이 다음 회차 맨 앞에 다시 서서 따라잡는다. 규칙: ① `identify`가 S2 던짐의 사유를 `s2Error`로 싣는다(기각은 S2가 **답한** 것이라 아니다) · ② arXiv ID 없이 끝났고 s2Error가 있으면 미해결 행 + 단위 실패 기억 `job_unit_failures`의 s2 칸 `capture:<trim ref>`에 +1(`bumpUnitFailure` — 표만, 웹에는 데몬의 걸음이 없다) + `retryLater`, 문장 "S2가 잠시 응답하지 않아 찾지 못했습니다 — 다음 S2 회차에 다시 찾고, 그동안 인박스 수집 복구에 둡니다." · ③ 그 열쇠가 있는 ref는 14일 기억(`knownUnresolved`)이 막지 않는다(다시 언급되면 바로 다시 묻는다) · ④ **s2 회차(S2 계량)의 한 갈래** `recaptureTransient` — 재수확 뒤, 같은 S2 429 회로로 감싼 deps, 회차당 `RECAPTURE_PER_ROUND`(10)개, 오래 기다린 순, 억제·포기는 다른 잡과 같은 `unitSkipIds`(1·2·4·8·16시간 · 연속 5회 포기 · [지금 실행]은 무시). 열쇠마다 미해결 행이 없으면 기억만 지우고(S2 없음) → 그 사이 서재에 생겼으면 S2 없이 잇고 → S2에 묻는다: 또 못 답하면 +1 · arXiv ID가 오면 잇거나 만들고(`createExternalPaper` chat_capture/agent) · "없다"면 기억을 지워 보통의 못 찾은 ref로 돌린다. 결과는 회차 이력의 `recaptured`("포착 다시 찾음 n"), 또 못 답한 사유는 회차의 일시 실패(partial)로 센다. hasWork에 포기 전 열쇠 수를 더한다 · ⑤ **ref 단위 한 벌** `settleRef` — ref가 논문에 닿으면(포착의 exists·created, 다시 묻기, 인박스 [포착 재시도]) 같은 ref의 미해결 행 전부를 잇고 이유를 이어 쓰고 기억을 지운다. 자동 경로가 되돌린 논문에 닿으면 잇되 되돌린 채로(살리지 않고 이유도 안 쓴다 — 결정 ②), 사람의 재시도는 종전 그대로 잇는다. 덤으로 DOI ref의 앞 미해결 행도 이어진다(`linkUnresolvedCaptures`는 제목만 본다). **파편화하지 않은 자리**: 새 표·새 잡·새 인박스 흐름 없이 단위 실패 기억(cooldown.ts 한 벌)·s2 회차·수집 복구 카드를 그대로 쓴다. **남은 것**: 인박스 카드는 "다시 묻는 중"을 아직 말하지 않는다(사람이 먼저 풀어도 다음 회차가 기억을 정리한다) · 운영 반영은 graph-spread 병합 + 웹 재빌드·재기동(포착) + 데몬 재기동(s2 회차).
- **서재 밖 논문 — arXiv에 없는 논문은 할 일이 아니라 기록(11-24 · 마이그레이션 0078, 추가만 · 사용자 "진행해줘")**: 인박스 감사(읽기 전용) — 미해결 ref 247개(283행) = DOI 133(S2 묶음 조회: S2가 아는 것 130 · arXiv 판 0 · 공개 PDF 54 · 대부분 ACM 10.1145 79 · IEEE 13 — HCI·시각화·음향·웨어러블) · 제목 110(표본 15: S2가 알아본 10 전부 arXiv 없음 · S2가 모름 3 — 한국어 논문·NBER 워킹 페이퍼 · 429 2) · 그 밖 URL 5. 전부 "arXiv ID를 넣어라"는 수집 복구 카드였다 — 서재는 arXiv 논문만 들이므로(§8) 사람이 할 수 있는 일이 없는 카드였다. 규칙:
  ① **S2의 답을 원장에 남긴다** — `paper_captures.s2_checked_at`(S2가 답한 시각 — 알아봤든 모르든 · 던짐은 찍지 않는다: 다시 묻기 기억이 맡는다) · `s2_record`(jsonb `CaptureS2Record` — S2가 알아봤는데 arXiv 판이 없던 논문의 서지: s2Id · 제목 · 해(S2 `year` — FIELDS에 더했다, 없으면 publicationDate 앞 넷) · 출처(venue 문자열) · DOI · 공개 PDF). 같은 ref(trim)의 미해결 행은 같은 답을 갖는다(`noteS2Answer` — 그 ref의 미해결 행 전부에 쓰고 다시 묻기 기억을 지운다 · 새 미해결 행은 `refS2Answer`로 그 ref의 지난 답을 물려받는다: 14일 기억이 S2를 막았을 때·S2가 이번엔 던졌을 때 — 그때도 다시 묻기 기억은 종전대로 +1).
  ② **포착(식별 단계)** — `identify`가 대조를 넘은 S2 레코드를 `s2Record`로 싣는다(DOI 조회 · 제목 match + `refMatchesTitle` — 기각은 "모름"). arXiv ID 없이 S2가 답하면 그 답을 남기고, 알아본 논문이면 응답 `notOnArxiv` + 제목은 S2 제목 + 문장 "서재 밖 논문입니다 — arXiv에 없는 논문이라(Semantic Scholar 확인) 서재에 넣지 않았고, 대화 기록과 이유는 남겼습니다."(문장 우선순위: 생성·있음 다음, 기억·다시 묻기보다 먼저 — 물려받은 답이면 `knownUnresolved`·`retryLater`와 함께 선다). 출력 스키마에 `notOnArxiv?`.
  ③ **한 술어** — 카드·대기 수 `UNRESOLVED_CAPTURE` = paper_id null ∧ undone_at null ∧ **s2_record null**(S2가 모르거나 아직 답하지 않은 ref만), 회색 목록 `OUTSIDE_LIBRARY_CAPTURE` = 같은 앞 둘 ∧ s2_record 있음(`listOutsideCaptures` — **S2 논문 단위** `outsideKeyOf`: 같은 논문을 DOI로도 제목으로도 포착하면 한 줄(셈 실측 — PPG 데이터셋이 두 ref로 왔다) · 포착 횟수 · 가장 늦은 이유 · 가장 늦게 포착한 순). 논문에 잇기(`settleRef`·`linkUnresolvedCaptures`·인박스 [포착 재시도])는 s2_record를 보지 않는다 — 서재 밖 논문도 그 논문이 나중에 서재에 들어오면(PDF 업로드 — 같은 DOI·제목) 이어진다.
  ④ **화면** — 수집 복구 흐름의 카드 아래, 노트 대기 줄 다음에 접힌 회색 목록(`src/app/inbox/outside-library.tsx` · 말 `outside-words.ts` · 자리 id `capture-outside`): 머리 "서재 밖 논문 — arXiv에 없는 논문(Semantic Scholar 확인) N편 · 판단할 것 없음" · 펼친 첫 줄 "서재는 arXiv 논문만 들인다. 대화에서 다룬 기록과 이유는 여기 남는다." · 한 줄 = 제목 / `해 · 출처 · DOI 10.… ↗(없으면 Semantic Scholar ↗) · 공개 PDF ↗(있을 때만) · N번 포착` / `이유: …`(title = 마지막 포착 시각). 행동 없음(읽기 전용). 관측 일지는 못 찾은 별과 따로 `서재 밖 논문 N편`(일지 스펙 §2). 말은 기관 스펙 §17.1 용어집("S2"를 화면에 쓰지 않는다 — 규칙 3 · "Semantic Scholar").
  ⑤ **다시 묻기 한 벌** — S2가 답하면 어디서 물었든 기억을 지운다(포착·s2 회차 `recaptureTransient`·백필): 다시 묻기와 백필은 `settleS2Answer` 한 벌(서재에 있으면 잇고 · arXiv ID면 만들고 · 아니면 답을 남긴다). `RecaptureReport.notFound` = arXiv 판 없이 답한 ref(모름 + 서재 밖).
  ⑥ **백필** `scripts/backfill-capture-s2.ts`(본체 `src/capture/s2-backfill.ts` `backfillCaptureS2`): 대상 = 아직 답이 없는 미해결 ref(s2_checked_at 없음 — 다시 돌리면 답을 받은 ref는 건너뛴다) · 순서 = 다시 묻기 기억 없는 ref(먼저 포착한 순) → 기억 있는 ref(실패가 적은 순) · arXiv·빈 ref는 묻지 않는다 · 그 사이 서재에 생긴 ref는 S2 없이 잇는다 · DOI는 먼저 묶음 한 번(`s2PaperMetaBatch` "DOI:…" — 한 편씩 s2ByDoi와 같은 칸·해석, 던지면 한 편씩) · 제목은 포착과 같은 길로 한 편씩(`S2_PACE_MS`) · 모든 S2 호출에 s2 잡의 429 회로(`s2Circuit`) · S2가 답하지 못한 ref는 적용 때 다시 묻기 기억 +1. 셈이 기본, `--apply`로 쓴다, `--limit N`. **셈(11-24 · 운영 원장을 읽어 PGlite에 옮긴 사본 — 0078 미적용이라 · 앞 10개 ref)**: 대상 247 · DOI 5(묶음 1회 — S2가 앎 5, 전부 arXiv 판 없음) · 제목 5 → 서재 밖 6 · 모름 2(PMC URL ref) · S2 답하지 못함 2(429 — 데몬과 키를 나눠 씀) · 재시도 7회.
  **운영 반영 순서**: 병합 → 0078 적용(`db:migrate`) → 웹 재빌드·재기동(포착·인박스·일지) → 데몬 재기동(s2 회차의 다시 묻기) → 백필 셈(`--limit 10`) → `--apply`(429로 멈추면 잠시 뒤 다시 — 답을 받은 ref는 건너뛴다). **남은 것**: 서재 밖 논문의 재확인(그 뒤 arXiv 판이 생겼나)은 다시 포착될 때(14일 기억 밖)만 — 주기 재확인은 두지 않았다 · 비arXiv 인입(§8)은 여전히 이월.
- **운영 적용에서 고친 것(11-24 · 코디네이터)**: ① 백필 첫 적용이 제목을 한 편씩 묻다 S2 429 회로가 28번째 ref에서 서자 **묶음으로 이미 받은 DOI 답까지** 멈춰, 다시 돌릴 때마다
  조금씩만 나아갔다 → 멈춤(회로·Ctrl-C) 뒤에도 묶음으로 받은 DOI 답은 끝까지 쓰고 S2를 불러야 하는 ref만 다음 백필로 남긴다(`s2-backfill.ts` 고리). ② 적용 뒤 "S2도 모름"이
  54개였는데 "Guidelines for Human-AI Interaction (Amershi et al., CHI 2019)"·"Smooth and efficient zooming and panning (van Wijk, Nuij, InfoVis 2003)"처럼 S2가 아는 논문이
  섞여 있었다 — 대조(`refMatchesTitle`)는 꼬리를 뗀 열쇠도 봤지만 **S2에 물을 때는 꼬리를 붙인 원문**을 보냈다 → `identify`가 `stripCitationTail`로 뗀 제목으로 묻는다(포착·다시 묻기·백필
  한 벌). ③ 이미 "모름"으로 답이 적힌 **제목** ref를 다시 물을 선택지 `--recheck-unknown`(모르는 DOI는 꼬리가 없으니 다시 묻지 않는다).
- **arXiv에 없는 논문도 서재로 — 서지만 있는 논문(11-25 · 마이그레이션 0079, 추가만 · 사용자 "진행해줘")**: 11-24의 "서재 밖 논문" 198편(217 ref — DOI 190 · DOI 없음 8, ACM 96 · IEEE 31 · Springer 7 · Elsevier 6…)이
  원장에만 남는 것은 파편이었다. 같은 논문 표·같은 입구·**상태 하나**로 들인다. 실측(읽기 전용): S2가 공개 PDF를 알려 준 80편을 받아 보니(브라우저 UA · 리다이렉트 · `%PDF-`) 진짜 PDF는 15편 —
  dl.acm.org 0/18 · doi.org 1/15 · link.springer.com 0/5 · hal.science 0/5 · MDPI 0/4 · PMC 0/3(봇 차단·웹 페이지), 대학 저장소·개인 페이지·nature.com은 받혔다. EarDynamic(2021)은 S2 externalIds에
  ArXiv가 없는데 공개 PDF가 arXiv 주소였다(arXiv 논문).
  ① **상태 하나** — `papers.no_pdf_reason`(no_open_pdf · blocked · gone) + `no_pdf_at`(그 까닭을 확인한 때) 한 사실(`src/papers/no-pdf.ts` — 어휘·말·술어 `isBibliographyOnly`).
  쓰기 둘: 수집 입구(arXiv도 공개 PDF 주소도 없으면 그 자리에서 no_open_pdf — fetch_pdf 없이 metadata부터) · 인입 `fetch_pdf`(공개 PDF 주소가 PDF를 주지 않으면 blocked(401·403·그 밖 4xx·
  `%PDF-` 머리 없는 본문) · gone(404·410) — `NoPdfError`, 실패가 아니라 그 사실을 적고 metadata로 · 잠깐의 실패(시간 초과 60초·5xx·408·429)는 종전 재시도 — 큐의 마지막 시도에서도
  그러면 blocked(`StepContext.lastTry` — 고장으로 남기면 사람에게 할 일 없는 수집 복구 카드가 선다, WRIST 실례 11-25 · arXiv 정본은 그대로 고장)). 지우기 둘: PDF 붙이기
  (`attachPdfToPaper` — 보통 사슬) · metadata가 S2에서 arXiv ID를 새로 받을 때(arXiv PDF를 받으러 간다). **여정 규칙 하나**: `getJourneyStage` — PDF가 없어도 까닭이 있으면 repair가 아니다
  (카드·대기 수 없음 · 실패·검토 대기는 그대로 복구).
  ② **수집 입구 한 벌** — `collectPaper`가 arXiv 밖 논문 전부의 입구: 중복 arxiv_id → s2_id → DOI(대소문자 무시) · 규칙 `src/ingest/collect-rule.ts`(`canCollect` 신원 또는 공개 PDF 주소 ·
  `pdfSourceOf` arXiv → 주소 → 없음 — 인입 fetch_pdf와 [+ 수집] 글자가 같은 한 벌) · 응답 `noPdf`. not_collectable은 신원도 주소도 없을 때뿐. 서지는 metadata **0단**(`resolve.ts` —
  수집 입구가 아는 S2 신원: S2 id → DOI로 묻는다, `meta_source` s2_id · 제목 검색을 타지 않아 "이 서지가 이 PDF의 논문인가?" 카드가 서지 않는다 · PDF를 나중에 붙여도 같은 길 ·
  **arXiv 논문도** — 포착의 arXiv 입구(`createExternalPaper`)도 S2가 알아본 S2 id·DOI를 적는다: S2가 그 arXiv ID를 모르는 논문을 첫 쪽 제목 검색이 같은 연구진의 다른 논문에 붙였다(EarDynamic
  실사고 11-25) · S2가 그 신원을 모르면 arXiv 논문은 종전 사슬, arXiv 밖 논문은 needs_review · S2 레코드가 arXiv ID를 몰라도 이미 아는 arXiv ID는 지우지 않는다). 본문이
  필요한 단계는 저절로 비켜 간다(정리 노트·소속 읽기는 본문·첫 쪽을 고른다 · references의 PDF 서지 폴백은 본문 없음이면 그대로 · cwc는 arXiv만). embed는 초록 → 본문 → **제목**(벡터가
  있어야 앵커·지도 자리가 선다). 지도 입장은 다른 포착과 같은 규칙(파이프라인 말단 ready → active).
  ③ **arXiv ID 한 규칙** — `s2ArxivIdOf`(semantic-scholar.ts): externalIds.ArXiv, 없으면 공개 PDF 주소가 arXiv면 그 ID(업로드 독과 같은 parseArxivInput) — toPaperMeta·toReferenceItem·
  toAuthorPaperSnap·toCandidatePaper·toBatchFacts·인용 문맥이 전부 쓴다(EarDynamic형 레코드가 어디서 와도 arXiv 논문).
  ④ **포착** — S2가 알아본 arXiv 밖 논문은 `collectPaper`(chat_capture/agent)로 만들고 `settleRef`로 원장 행을 잇는다(`enterLibrary` — 포착·다시 묻기·백필 한 벌). 14일 기억이 S2를 막거나
  S2가 이번엔 던져도 그 ref의 지난 답이 알아본 논문이면 그 서지로 들인다(`identityFromRecord` — S2 0회). MCP 문장: `서재에 서지만 있는 논문으로 추가했습니다 — arXiv에도 공개 PDF에도 없어
  본문(PDF)과 정리 노트가 없습니다. PDF를 올리면 본문을 읽고 정리 노트를 만듭니다.` · `서재에 추가했습니다 — arXiv에 없는 논문이라 공개 PDF를 받아 봅니다(받지 못하면 서지만 있는 논문으로
  남습니다).` · 미해결 `어떤 논문인지 찾지 못했습니다(Semantic Scholar에 없음) — …`. 출력 스키마에 `bibliographyOnly?`. 회색 목록(`outside-library.tsx`·`outside-words.ts`)·
  `OUTSIDE_LIBRARY_CAPTURE`·`listOutsideCaptures`·`outsideKeyOf`·일지의 `outside` 수를 걷었다(원장의 `s2_checked_at`·`s2_record`는 S2 답의 기록으로 남는다). `UNRESOLVED_CAPTURE`는 그대로
  (S2 서지 없는 미해결 행 — S2 서지가 있는데 논문이 없는 행은 0079 전의 옛 행뿐이고 백필이 들인다).
  ⑤ **백필** — 같은 CLI `scripts/backfill-capture-s2.ts`(본체 `s2-backfill.ts`): 대상에 S2가 알아본 미해결 ref(`s2_record`)를 더했다. 지금의 S2를 S2 id 묶음 한 번(`s2PaperMetaBatch`)으로
  다시 읽어(그 사이 arXiv 판 · 공개 PDF가 arXiv 주소) `settleS2Answer` → arXiv 입구 또는 수집 입구 · 묶음이 던지거나 그 id를 모르면 원장의 서지로(`fromLedger` — S2를 다시 부르지 않는다).
  갈래 library · arxiv · linked · unknown · failed. 셈이 기본, `--apply` · 다시 돌리면 들인 ref(paper_id)는 빠진다 · s2 429 회로 그대로.
  ⑥ **화면** — 지도(계보·출처 같은 별 그리기 `star-render` `bodiless`): 속이 빈 옅은 별(앵커 색 빈 고리 + 세 겹 알파 × `LIGHT_BIBLIO_K` 0.45 · 빛살 없음) · 범례 줄 `속이 빈 옅은 별 = 서지만 있는
  논문(본문 PDF 없음) · N편` · 별 카드 한 줄 `서지만 있는 논문 · 까닭 · PDF 올리기 →` · 논문 페이지 알림 `NoPdfNotice`(머리 · 까닭(날 확인) · 공개 PDF 주소 열기(호스트) ↗ · DOI ↗ · 올리는 칸) +
  원문 칸 없음 + 노트 빈 상태 `정리 노트 없음 — 본문(PDF)이 없어 만들지 않았습니다. PDF를 올리면 만듭니다.` · 서재 목록 표지 `서지만 있는 논문`(앵커 점도 속이 빈 옅은 별) · [+ 수집]은 받을 PDF가
  없으면 `+ 서지만 수집`(옛 "PDF 없음" 표지 대신 — 참고문헌·인용 팝오버·추천·태스크·별빛 띠) · 서재 소식 근거 줄 `서지만 있는 논문`(옛 "노트 처리 중") · 관측 일지 별 덧말. 말은 기관 스펙 §17.1 용어집.
  **운영 반영 순서**: 병합 → 0079 적용(`db:migrate`) → 백필 셈(`--limit 10`) → `--apply`(429로 멈추면 잠시 뒤 다시) → 웹 재빌드·재기동(인입 워커가 들인 논문의 사슬을 돈다 · 포착·화면) →
  데몬 재기동(s2 회차 다시 묻기). **남은 것**: 공개 PDF 대부분이 봇 차단이라 서지만 있는 논문이 많다 — 사람이 브라우저로 받아 올리는 길만 있다(대신 받는 길은 두지 않았다) · 서지만 있는 논문의
  주기 재확인(그 사이 공개 PDF가 생겼나)은 없다(다시 수집·포착될 때 S2를 다시 읽는다).
