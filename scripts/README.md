# scripts — 무엇이 어디에

모든 TypeScript 스크립트는 dev 서버 없이 `tsx --env-file=.env.local scripts/<파일>`로 직접 돈다. macOS 운영 기기에서는 앞에 `sh scripts/mac/run.sh`를 붙인다. 각 파일 머리 주석에 근거 스펙과 실행 기록이 있다.

## 상주·운영

| 파일 | 무엇 |
|---|---|
| `note-run.ts` | **잡 데몬** — 상주 프로세스 하나(`npm run notes:run`). 인입 큐·LLM 잡·수확 잡을 라운드로빈으로 돌린다. DB 하나에 하나(advisory lock 7101) |
| `refetch-missing-pdfs.ts` | 이 기기에 없는 논문 PDF를 다시 받는다(`npm run pdfs:refetch` — 덤프만 옮긴 새 기기용) |
| `seed-corpus.ts` | 기본 코퍼스(`src/corpus/entries.ts`)를 지금 넣는다(`npm run corpus:seed`) — 웹 부팅은 서재가 비었을 때 한 번만 넣으므로, 빈 서재로 시작했다가 나중에 원할 때·지운 시드 논문을 되살릴 때. arXiv ID로 멱등 |
| `institutions-seed.ts` | 기관 씨앗 적용(`npm run institutions:seed`) — 설치 단계가 아니다. s2·affiliations 잡이 회차마다 같은 적용(`applySeedAliases`)을 부르므로, 지금 바로 입히고 싶을 때만 쓴다 |
| `make-handoff.sh` | 넘겨주기 꾸러미 — 코드 번들·DB 덤프·안내서(`docs/INSTALL.md`)·체크섬을 한 폴더에 담고 비밀 검사를 한다 |

## macOS(`mac/`) — 설치·운영 스크립트(설치 순서는 `docs/INSTALL.md`)

| 파일 | 무엇 |
|---|---|
| `mac/run.sh` | 명령을 `env.sh` 환경으로 프로젝트 루트에서 실행한다 — ProjectHub의 실행 단계와 손 실행이 같이 쓴다 |
| `mac/env.sh` | 위 환경 — Node 24 PATH·`LANG`·claude 장기 토큰(`~/.claude-token`)만 얹는다(직접 실행하지 않는다). `.env.local`은 읽지 않는다 — 웹·데몬·tsx 스크립트·`npm run db:migrate`가 스스로 읽는다 |
| `mac/install-daemon.sh` | 잡 데몬을 launchd에 등록·제거(`--remove`)·미리 보기(`--print`) — 다시 띄우기 = 다시 등록. 라벨은 `AH_DAEMON_LABEL`(기본 `com.lhs.ah.notes-runner` — 저장소 관리자 운영 환경과 같은 값) |
| `mac/install-web.sh` | 웹 서버를 launchd에 등록·제거·미리 보기 — 빌드한 뒤에 한다. 라벨 `AH_WEB_LABEL`(기본 `local.ah.web`) · 포트 `AH_WEB_PORT`(기본 3000) · 듣는 주소 `AH_WEB_HOST`(기본 없음 = 모든 인터페이스 · `127.0.0.1`이면 이 컴퓨터만) |
| `mac/launch-agent.sh` | 위 둘이 같이 쓰는 LaunchAgent 등록 한 벌(직접 실행하지 않는다) |
| `mac/run-daemon.sh` · `mac/run-web.sh` | launchd가 부르는 데몬·웹 셰임 — 출력을 `logs/notes-run.log`·`logs/web.log`로 잇는다(5MB 회전) |
| `mac/restore-db.sh` | `pg_dump -Fc` 파일을 이 기기의 PostgreSQL 17에 복원 |
| `mac/tune-db.sh` | 효과를 재서 확인한 DB 성능 설정만 건다 |

## Windows(옛 운영 기기 — 2026-11-12 전)

| 파일 | 무엇 |
|---|---|
| `register-task.ps1` · `add-daemon-watchdog.ps1` · `run-hidden.vbs` | 작업 스케줄러로 데몬 등록·감시 · 창 없이 실행. 2026-11-12 macOS로 옮긴 뒤로 확인하지 않았다(설명의 "수확 6종"은 옛 말) |

## 한 번 돌린 백필·정리(역사 — 다시 돌릴 일은 거의 없다)

새 규칙을 옛 데이터에 한 번 입힐 때 썼다. 지금은 같은 일을 대부분 마이그레이션(`drizzle/`)이나 잡이 한다. 다시 돌리기 전에 머리 주석의 조건을 읽는다.

| 파일 | 무엇 |
|---|---|
| `backfill-capture-s2.ts` | 대화 포착 원장에 S2 답을 · S2가 알아본 arXiv 밖 논문을 서재로(2026-11-24·25) |
| `backfill-entity-relations.ts` · `backfill-observation-evidence.ts` · `backfill-printed-affiliations.ts` | 기관 스펙 §15·§16 — 날짜 있는 관계·뒤 판 관찰 근거·첫 쪽 소속 이행 |
| `clean-team-authors.ts` | 팀·기관 이름으로 잘못 들어온 저자 정리(2026-11-18 승인) |
| `merge-duplicate-authors.ts` · `merge-duplicate-institutions.ts` | 같은 사람·같은 기관 두 행 합치기(근거가 있을 때만 — 승인 기록은 머리 주석) |
| `fill-venue-years.ts` | 출처의 실린 해 백필(2026-11-19) |
| `refresh-pending-excerpts.ts` | 대기 인용 쌍의 발췌를 고친 규칙으로 다시(2026-11-24) |
| `request-affiliation-reverify.ts` | 출처 없는 현 소속을 검증기에 다시 묻기 |
