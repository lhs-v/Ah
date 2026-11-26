# Ah — Paper Observatory

한 사람이 쓰는 논문 서재다(분야를 가리지 않는다 — 2026-11-26 기준 622편 중 CHI 41 · NeurIPS 38 · ICML 27 · IMWUT 26 …, arXiv에 없는 논문 199편). 논문을 넣으면 PDF에서 본문을 뽑고, Semantic Scholar·arXiv·GitHub에서 메타데이터·인용·저자를 모으고,
LLM(claude·codex CLI)으로 정리 노트·개념·논문 사이 연결을 만든다. 화면은 홈 · 논문 페이지 · 지도(`/graph`) · 기관·저자 · 인박스 · 상태(`/status`).
Next.js 웹 서버 하나와 잡 데몬 하나가 PostgreSQL 17 DB 하나를 같이 쓴다.

## 설치

**다른 컴퓨터에 설치하는 안내서(정본): [`docs/2026-11-18-ah-handoff/README.md`](docs/2026-11-18-ah-handoff/README.md)** — 준비물, 설치 순서,
환경 변수 전체, 웹·데몬 띄우기, OS별 자동 실행, LLM 공급자, PDF 다시 받기, 확인 목록, MCP 커넥터, 함정.

짧게(빈 서재로 시작할 때):

```sh
npm ci                                   # Node 24
cp .env.example .env.local               # DATABASE_URL 등 — 변수 설명은 안내서 5절
createdb paperwiki                       # PostgreSQL 17 (확장 필요 없음)
DATABASE_URL=postgres://… npm run db:migrate   # drizzle-kit은 .env.local을 읽지 않는다
npm run build && npm run start           # 웹 :3000
npm run notes:run                        # 잡 데몬(DB 하나에 하나)
```

이전 서재(논문·노트·이력)를 그대로 옮기려면 꾸러미(`sh scripts/make-handoff.sh` — 코드 번들·DB 덤프·안내서)를 쓴다. DB와 PDF·비밀(`.env.local`)은 저장소에 없다.

## 문서

- 설계 정본: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — 코드를 고치기 전에 먼저 읽는다.
- 화면·기능별 스펙: `docs/superpowers/specs/`
