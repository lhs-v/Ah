# LLM 공급자 이중화 설계 — claude -p ↔ codex exec · 정책 선택 + 자동 폴백

2026-09-17. 배경: 노트 러너의 모든 LLM 호출(Pass A·B·D·V)이 `claude -p` 한 경로에 묶여 있어 세션 한도·OAuth 만료
때 회차가 통째로 죽었다(저자 사이클 초기 소진 3/4에서 20종 환경 실패 실측). 사용자 요구: **claude CLI를 쓰는 모든
과정을 codex CLI로도 돌릴 수 있게**(비용 무관, Opus 5급 모델), 전환은 **정책 선택 + 자동 폴백**. 도메인은 K(노트
파이프라인)·O(정책·이력) 접촉이고 커널 접촉은 요약 키·정책 스키마뿐이다.

## §0 사용자 결정

| # | 결정 |
|---|---|
| 1 | 순서: codex 이중화를 기관 사이클보다 먼저(이음새가 한 곳이라 작고 독립, 이후 사이클의 호출이 자동으로 양쪽 공급자를 탄다). |
| 2 | 전환 = **정책 선택(claude|codex) + 자동 폴백**: 주 공급자 호출이 죽으면 같은 프롬프트를 보조 공급자로 1회 재시도. 실제 쓴 공급자·모델·폴백 횟수를 이력에 기록. |
| 3 | codex 모델은 Opus 5급 — 기본 `gpt-6-astra`(최상위), 비용 고려 없음. |

## §1 이음새 실측

- 호출 자리는 `scripts/note-run.ts`의 `claudeP(prompt, model, effort, allowedTools)` **한 함수**(execFileSync·stdin 프롬프트·
  stdout 응답·timeout `CLAUDE_CALL_TIMEOUT_MS` 15분·win32는 `claude.cmd` + shell). Pass A/B는 직접, D·V는 `callLlm: (prompt,
  allowedTools) => claudeP(...)` 클로저로 받는다 — **`callLlm(prompt, allowedTools): string` 계약은 그대로**(run-pass-d·run-verify·
  검증기·인입 무변).
- 인자 조립은 `src/notes/claude-args.ts` `buildClaudeArgs(model, effort, {allowedTools})`(순수, `-p [--model] [--effort]
  [--allowedTools a,b]`, `CLI_DEFAULT` 센티널). 정책 `note_run_policy`: `model`(null = CLI 기본 Opus)·`effort`(null = 미전달;
  어휘 low|medium|high|xhigh|max — `EFFORT_LEVELS`). 화면 `note-policy.tsx`·API `api/notes/policy/logic.ts` 화이트리스트·
  `policySavePayload` 구조 테스트.
- 이력: `job_runs.summary.model/effort`(`CLI_DEFAULT` 센티널 기록), `NoteRunSummary` satisfies 트립와이어.
- 좌초 판정 창 `noteRunStaleMsFor` = (논문×2 + 개념 + 검증) × `CLAUDE_CALL_TIMEOUT_MS`, [2h, 24h] 클램프 — 호출당 최악 소요가
  timeout 1회라는 전제.
- 프롬프트 문면에 "웹 검색(WebSearch)"이 등장(벤치마크·저자 검증기 지시문) — 도구명이 아니라 지시 문장이며 벤치마크 프롬프트는
  바이트 불변 테스트가 핀한다.
- codex CLI 비대화 사양(공식 문서, 2026-09): `codex exec -`(stdin 프롬프트) · `-m/--model` · `-c model_reasoning_effort=<값>` ·
  `--search`(웹 검색) · `--sandbox read-only|workspace-write|danger-full-access` · `-C <dir>` · `--skip-git-repo-check` ·
  `-o/--output-last-message <file>` · `--ephemeral` · `--json`. 최종 응답은 stdout(진행은 stderr). 저장된 로그인 자격 재사용
  (`CODEX_API_KEY`도 가능). 모델: `gpt-6-astra`(최상위)·`gpt-5.6-sol`·`gpt-5.6-terra`·`gpt-5.6-luna`·`gpt-5.5`·`gpt-5.4`.
  추론 강도: low·medium(기본)·high·xhigh·max·ultra.
- **실측(2026-09-17, codex-cli 0.154.0-alpha.6.2 — Codex 데스크톱 앱 번들)**: 실행 파일은 PATH에 없고 `%LOCALAPPDATA%\OpenAI\Codex\bin\<해시>\codex.exe`
  — **glob으로 찾아 mtime 최신을 쓴다**(상위 저장소 RealtimeEventWorld `youtube_watch/asr/llm.py` `_executable` 관례; `shutil.which` 우선).
  `CODEX_HOME=%USERPROFILE%\.codex`를 환경에 넣어야 로그인 자격(`login status` → "Logged in using ChatGPT")을 재사용한다.
  `--ask-for-approval never`·`--search`는 **`exec` 앞의 전역 플래그**. 같은 저장소는 `--ignore-user-config`(사용자 config.toml의 MCP·
  computer-use 설정 무시 → 모델은 `-m` 명시 필수)와 `--disable browser_use --disable apps --disable computer_use --disable
  image_generation`으로 도구 폭주를 막고, 프롬프트 앞에 "텍스트로 바로 답하세요. 도구를 호출하거나 파일을 읽지 마세요."를 붙인다.
  1회 실측: `printf … | codex.exe --ask-for-approval never exec - --sandbox read-only --skip-git-repo-check --ephemeral -C <dir> -m gpt-6-astra
  -c 'model_reasoning_effort="low"' -o <file>` → exit 0, **최종 JSON이 stdout에 출력**(stderr에 진행·"tokens used 10,318"), `-o`는
  Windows 정식 경로여야 씀(MSYS 임시 경로는 실패 — Node `os.tmpdir()` 사용). 소요 수 초.

## §2 접근 비교

- **A(채택) 공급자 모듈 + 러너 폴백 래퍼** — 순수 조립 함수가 두 공급자의 실행 파일·인자를 만들고, 러너는 `callProvider` 한 겹으로
  폴백을 감싼다. 소비자 계약(`callLlm`) 무변, 테스트 가능한 조각은 전부 순수.
- B(기각) `callLlm`이 `{text, provider}`를 반환 — 각 패스가 기록. run-pass-d·run-verify·인입 서명 전부 변경 → 바이트 불변 계약·
  기존 테스트를 흔든다. 기록은 러너 카운터로 충분.
- C(기각) 환경 변수 스위치만 — 폴백·화면·이력이 없어 요구 미충족.

## §3 정책·스키마(O·커널)

`note_run_policy` 컬럼 추가(마이그레이션 0046):
- `provider text NOT NULL DEFAULT 'claude'` — `LLM_PROVIDERS = ["claude","codex"] as const`(schema 상수, 값·타입 한 줄).
- `fallback boolean NOT NULL DEFAULT true` — 주 공급자 실패 시 보조로 1회.
- `codex_model text NULL` — null = `CODEX_DEFAULT_MODEL = "gpt-6-astra"`. 화이트리스트 `CODEX_MODELS = ["gpt-6-astra","gpt-5.6-sol",
  "gpt-5.5"] as const`(API·화면 공용 — 어휘가 늘면 tsc가 두 곳을 잡게 Record 라벨로).
- 기존 `model`(claude 모델, null = CLI 기본 Opus)·`effort`(두 공급자 공용 — claude `--effort <e>` ↔ codex `-c model_reasoning_effort=<e>`,
  어휘 동일 low|medium|high|xhigh|max; codex의 `ultra`는 화이트리스트 밖으로 둔다) 무변.
- `NoteRunPolicy` 타입 +3 · `DEFAULT_POLICY`(claude·fallback true·codexModel null) · `policySavePayload` +3(구조 테스트가 먼저 빨개짐) ·
  정책 API `logic.ts` 화이트리스트(provider ∈ LLM_PROVIDERS·fallback boolean·codexModel null|CODEX_MODELS) · `PolicyPatch` 타입.
- 화면 `note-policy.tsx`: "공급자" select(claude/codex) · "폴백" 체크 · "codex 모델" select(기본 gpt-6-astra) · 요약 줄에
  `공급자 codex(폴백 claude) · gpt-6-astra`. 상태 페이지 안내 문구에 codex 언급.
- CLI 인자(`run-budget.ts` readFlag 관례): `--provider claude|codex`(정책보다 우선), `--no-fallback`. 잘못된 값은 throw(조용히
  0건 금지 규율).

## §4 공급자 모듈(K) — `src/notes/llm-provider.ts`(순수)

```ts
export type LlmProvider = (typeof LLM_PROVIDERS)[number];
export type ProviderCommand = {
  file: string;                       // "claude"|"claude.cmd" / "codex"|"codex.cmd"(win32)
  args: string[];
  promptVia: "stdin";
  // codex는 최종 응답을 -o 파일에서 읽는다(stderr 진행 로그와 stdout 혼입 방지) — 파일 경로는 호출 시점에 넘긴다.
  output: { via: "stdout" } | { via: "file"; path: string };
  label: string;                      // 이력 기록용 "claude:cli-default" | "codex:gpt-6-astra"
};
export function buildProviderCommand(
  provider: LlmProvider,
  opts: { model: string | null; codexModel: string | null; effort: string | null; allowedTools?: readonly string[];
          cwd: string; outputFile: string; isWin: boolean },
): ProviderCommand;
```
- claude: `buildClaudeArgs(model, effort, {allowedTools})` **그대로**(바이트 동일 — 기존 claude-args 테스트 전량 무변; 파일은
  claude-args.ts에 남기고 이 모듈이 import) · output stdout · label `claude:<model ?? CLI_DEFAULT>`.
- codex: `["--ask-for-approval", "never", ...(allowedTools?.includes("WebSearch") ? ["--search"] : []), "exec", "-", "--ephemeral",
  "--ignore-user-config", "--skip-git-repo-check", "--sandbox", "read-only", "--disable", "browser_use", "--disable", "apps", "--disable",
  "computer_use", "--disable", "image_generation", "-C", cwd, "-m", codexModel ?? CODEX_DEFAULT_MODEL,
  ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []), "-o", outputFile]`(전역 플래그는 exec 앞 — 실측 순서) · output:
  **stdout 우선, `-o` 파일은 stdout이 비었을 때의 보조** · label `codex:<모델>`. 프롬프트 앞에 공급자 모듈이 한 줄을 덧붙인다:
  "텍스트로 바로 답하세요. 파일을 읽거나 명령을 실행하지 마세요(웹 검색은 허용될 때만)." — claude 프롬프트는 무변(바이트 불변).
  `--search`의 조건이 `allowedTools`의 "WebSearch"인 이유: 도구 선언 어휘를 공급자 중립으로 바꾸지 않는다(검증기·PASS_D_ALLOWED_TOOLS
  무변) — 공급자 모듈이 그 어휘를 자기 플래그로 번역한다. 실행 파일 탐색 `resolveCodexExecutable(env)`: PATH의 `codex`/`codex.cmd` →
  없으면 `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe` 중 mtime 최신 → 없으면 null(호출 시 throw "codex CLI 없음" → 폴백 경로).
  환경: `CODEX_HOME` 미설정이면 `%USERPROFILE%\.codex`를 넣어 spawn.
- 프롬프트 문면 "웹 검색(WebSearch)"은 **무변** — codex에서도 지시 문장으로 읽히고 `--search`가 실제 검색을 준다(벤치마크 프롬프트
  바이트 불변 유지). 문면 중립화는 범위 밖(첫 codex 실측에서 검색 미수행이 관측되면 재검토).

## §5 러너 호출·폴백(K — scripts/note-run.ts + 순수 조각)

- `src/notes/llm-fallback.ts`(순수): `runWithFallback(primary, secondary | null, exec: (cmd) => string) → { text, used: label,
  fellBack: boolean }`. 규칙: `exec(primary)`가 **throw**(exit≠0·타임아웃·ENOENT)하면 secondary가 있을 때 1회 시도, 성공하면
  `fellBack: true`; 둘 다 throw면 **원(primary) 예외**를 던진다(기존 종 단위 격리 경로 — 호출부 무변). **파싱 실패는 폴백 사유가
  아니다**(가용성 문제가 아니라 출력 품질 — 기존 재선정·attempts 계약 유지). 빈 응답("" 또는 공백만)은 실패로 간주해 폴백 대상.
- 러너 `callProvider(prompt, allowedTools)`: 정책·CLI 인자로 `{provider, fallback, model, codexModel, effort}`를 닫고 primary =
  정책 공급자, secondary = fallback이면 다른 공급자. `exec`는 기존 execFileSync(stdin 프롬프트·maxBuffer·timeout 15분·win32 shell)
  이고 codex는 `-o` 임시 파일을 읽어 반환(파일은 호출 후 삭제). Pass A/B·D·V의 `callLlm`은 이 함수를 닫아 넘긴다 — **서명 무변**.
- 좌초 판정 창: `noteRunStaleMsFor(budget, { fallback })` — fallback이면 호출당 최악 소요 ×2(캡 24h 유지). note-run-guard 도크에
  산식 갱신.
- 회차 첫 로그에 `공급자 codex(폴백 claude) · gpt-6-astra · effort 기본`. 폴백이 일어난 호출마다 `폴백 <ref>: claude 실패(<사유 1줄>)
  → codex 성공` 1줄.

## §6 기록(O)

- 러너 카운터 `{ llmClaude, llmCodex, llmFallbacks }` → `job_runs.summary` 키 +3(`NoteRunSummary` satisfies 트립와이어 갱신 —
  의식적 계약 변경, `tests/ops/job-runs.test.ts`). `summarizeRun` pick 3줄("claude n"·"codex n"·"폴백 n" — 0이면 생략 관례 따름).
- `summary.model` 기록은 **주 공급자 라벨**(`codex:gpt-6-astra` / `claude:cli-default`) — 기존 `CLI_DEFAULT` 센티널 의미 유지
  (라벨 접두로 공급자가 드러난다). `effort` 기록 무변.
- /status 실행 이력 줄에 공급자·폴백 표시(summarizeRun 산출 그대로).

## §7 테스트

- `tests/notes/llm-provider.test.ts`: claude 조립이 `buildClaudeArgs`와 **바이트 동일**(같은 입력 → 같은 args) · codex 인자 전문
  (sandbox·skip-git·ephemeral·-C·-m 기본/지정·effort → `-c model_reasoning_effort="high"`·`--search`는 allowedTools에 WebSearch
  있을 때만·`-o`) · win32 파일명 `.cmd` · label 형식.
- `tests/notes/llm-fallback.test.ts`: 주 성공(폴백 없음) · 주 throw→보조 성공(`fellBack`) · 둘 다 throw → 원 예외 · fallback off →
  주 예외 그대로 · 빈 응답 → 폴백 · **파싱 실패 비대상은 계약 문장으로만**(exec 밖의 일이므로 테스트는 "exec가 문자열을 돌려주면
  그대로 통과"로 핀).
- `tests/notes/run-policy.test.ts` 구조 테스트 +3 필드 · `tests/api/notes-policy*.test.ts` 화이트리스트(provider·fallback·codexModel) ·
  `tests/notes/note-run-guard.test.ts` ×2 산식 · `tests/ops/job-runs.test.ts` 키 +3 · `tests/notes/run-budget.test.ts` `--provider`·
  `--no-fallback` 파싱.
- 실측(코디네이터, 설치·로그인 후): `codex exec --help`로 effort 어휘·`-o` 동작 확인 → 정책 provider=codex로 `notes:run --pass v
  --verify-limit 1`(모호 저자 재검증 1종 또는 벤치마크 카드) → 응답 파싱·`--search` 실제 검색 여부·소요 시간 기록 → 폴백 실측(주
  공급자를 일부러 잘못된 실행 파일로 두고 보조 성공 확인).

## §8 위험

| 위험 | 완화 |
|---|---|
| codex 응답 형식이 파서 기대(JSON 단독)와 다름(설명문 동반) | 파서는 `extractJson`(첫 `{`~마지막 `}`)이라 서문·후문 관용. 첫 실측에서 파싱률 확인, 필요 시 codex용 "JSON만 출력" 문장 1줄을 공급자 모듈이 프롬프트 말미에 덧붙임(claude 프롬프트 바이트 불변). |
| codex가 `--search` 없이도 검색을 시도하거나, 있어도 안 함 | allowedTools 번역 규칙 + 실측. 링크 HTTP 실측(벤치마크·저자)이 환각 URL을 걸러 준다. |
| 폴백이 비용·시간을 두 배로 | 좌초 창 ×2 반영 · 폴백 횟수 이력 기록 · 정책에서 끌 수 있음. |
| 두 공급자 모두 세션 한도 | 원 예외 던짐 → 기존 종 단위 격리·재선정·attempts 경로 그대로. |
| codex 미설치·미로그인 상태에서 provider=codex | ENOENT/인증 실패 → throw → 폴백(claude)로 회차 생존 · /status 안내 문구. |
| win32 `.cmd` + shell 경유 인자 쪼개짐 | `-c model_reasoning_effort="high"`처럼 공백 없는 단일 토큰만 사용(claude allowedTools 쉼표 결합과 같은 규율). |

## §9 범위 밖

패스별 공급자 선택 · 3번째 공급자 · codex MCP/도구 확장 · 비용 집계 · 프롬프트 문면 공급자 중립화(실측 후 판단) · 주간 러너
(weekly)는 LLM 0이라 해당 없음.

## §10 구현 반영 각주(2026-09-17)

설계와 구현이 갈린 지점·설계에 없던 결과만 적는다(본문은 그대로 둔다 — 본문이 의도, 여기가 실제).

1. **§4 `ProviderCommand` 최종 형태.** 설계의 스케치와 달리 출력 경로가 판별 유니온으로 갈렸다:
   `{ file, args, prompt, output: { via: "stdout" } | { via: "stdout-or-file"; path }, label, env? }`.
   `stdout-or-file`은 codex `-o <path>` 경로용이다 — stdout이 비면 그 파일을 읽고, 러너가 `finally`에서 지운다.
   `ProviderOpts`에는 설계에 없던 `codexExecutable`(회차당 1회 탐색한 실행 파일 경로 주입 — 순수성 유지)과
   `env`(CODEX_HOME 등 환경 읽기를 인자로 받는다)가 들어갔다.
2. **§5 `runWithFallback` 반환.** `used`는 라벨 문자열이 아니라 **명령 객체 `C`** 다 — 러너는 `r.used === primary`
   동일성으로 어느 공급자가 답했는지 판정한다(라벨 형식이 바뀌어도 카운터가 안 깨진다). 사람이 읽는 라벨은
   `providerLabel(provider, opts)`이 따로 만든다.
3. **§6 `paper_notes.model`.** 요약(`job_runs.summary.model`)뿐 아니라 **Pass A provenance인 `paper_notes.model`도**
   공급자 라벨 형식(`claude:sonnet`·`codex:gpt-6-astra`)으로 기록한다 — 공급자가 둘인 뒤로는 모델명만으로는
   "어느 CLI의 어느 모델이 이 노트를 썼나"가 안 나온다. **2026-09-17 이후 행만** 이 형식이다(이전 행은 모델명 단독).
4. **기존 배포의 의미 변화.** codex가 설치된 머신에서는 claude가 실패(OAuth 만료·한도)하면 회차가 죽지 않고
   **조용히 codex로 넘어간다**. 사람이 알 수 있는 신호는 로그 `폴백:` 줄과 요약 `폴백 n`뿐이다
   (사용자 결정 §0: 비용은 무관 — 회차 생존이 우선).
5. **win32 전용 탐색.** 설계에 없던 실행 파일 탐색이 붙었다 — `where`로 찾고(확장자 우선순위), 실패하면
   `LOCALAPPDATA` 아래 glob, 그리고 `CODEX_HOME`은 백슬래시 경로로 다룬다. 회차당 1회만 돈다
   (호출마다 `where`를 띄우면 회당 수십 프로세스 낭비).
6. **2026-11-15 어휘 갱신(사용자 "5.6은 옛날 버전").** 근거는 codex CLI 0.166이 받아 둔 모델 목록
   `~/.codex/models_cache.json`(11-15 08:58Z)이다. 허용 모델은 현 세대 넷 `gpt-6-astra`(기본·최상위)·`gpt-6.1-sol`(주력)·
   `gpt-6.1-terra`·`gpt-6-luna`(빠르고 쌈)로 바꿨다. 옛 세대 `gpt-6-sol`·`gpt-5.6-*`와 목록에서 사라진 `gpt-5.5`는 뺐다.
   effort는 네 모델이 모두 받는 `low|medium|high|xhigh|max`다. `minimal`은 어느 모델도 받지 않아 뺐고, `ultra`는
   `gpt-6-luna`가 받지 않아 넣지 않았다. 갱신 시점의 정책 표는 전역·잡 덮어쓰기 모두 모델 칸이 비어 있었다(전부 기본값).
   최근 14일 실행 274회도 전부 `gpt-6-astra`라 옮길 행은 없었다.
7. **2026-11-26 6.2 세대로(사용자 "6.2로 올려주고").** 같은 캐시(11-26 09:34Z)가 `gpt-6-astra`·`gpt-6.1-sol`을
   "Previous generation"으로 적었다.
   - 허용 모델은 현 세대 넷이다: `gpt-6.2-astra`(기본·최상위) · `gpt-6.2-sol`(주력, 목록 1순위) · `gpt-6.1-terra` · `gpt-6-luna`.
   - effort 표는 그대로다(네 모델 공통 low~max).
   - 정책 표의 모델 칸은 이번에도 모두 비어 있었다.
   - 사용자는 같은 말에서 "전부 Astra로 하는 것이 무조건 좋은 거야? … 줄일 수 있으면 줄이는 것이 좋지"라고 했다. 그래서 잡마다 빠른 모델로 충분한지는 실제 단위로 두 모델을 비교해 `job_policy.model`로 정한다(근거 `reports/llm-policy/`).
8. **2026-11-26 잡별 빠른 모델(사용자 "추천대로 해주고").** 두 모델 비교 뒤 여섯 잡(정리 노트·연결 제안·절 보강·출처 검증·저자 검증·첫 쪽 소속)의
   `job_policy`를 codex · `gpt-6.2-sol`로 바꿨다. 나머지 LLM 잡은 전역(`gpt-6.2-astra`)이다.
   - 빠른 모델로 도는 잡은 답이 애매·없음·못 읽음이면 그 공급자의 전역 칸으로 한 번 더 묻는다(실행 구조 스펙 §4 "어려우면 큰 모델로 다시").
   - 비용·토큰 실측은 ARCHITECTURE 11-26 기록에 있다. codex의 `tokens used`는 캐시된 입력을 뺀 값이라 모델 비교에 그대로 쓰지 않는다(`--json`의 `turn.completed` usage로 나눠 센다).
9. **2026-12-04 덧붙는 토큰 줄이기(사용자 "불필요한 툴 설명이나 지시문이나 들어갈 필요 없는 토큰들 있는지도 확인해주고").** §4의 조립에서 세 가지가 바뀌었다.
   - **작업 폴더**: 두 CLI 모두 저장소 밖 빈 폴더(`os.tmpdir()/ah-llm/work` — llm-exec `llmWorkspace`)에서 띄운다(`ProviderCommand.cwd` · codex는 `-C`도 같은 폴더). 저장소 폴더에서 띄우면 codex는 `AGENTS.md`를, claude는 `CLAUDE.md`·저장소 설정을 호출마다 실었다.
   - **codex 끌 기능**: 종전 넷에 `shell_tool`·`view_image`·`goals`·`plugins`·`sleep_tool`을 더했다(`CODEX_DISABLED_FEATURES`). 설치된 codex가 모르는 이름을 넘기면 "Unknown feature flag"로 호출이 통째로 실패하므로(실측), `codex features list`로 아는 이름만 넘긴다(못 읽으면 전부).
   - **claude 고정 플래그**: `--strict-mcp-config`(MCP 서버 없음) · `--disable-slash-commands` · `--no-session-persistence` · `--tools <허용한 것만, 없으면 "">` · `--settings <파일>`(훅 끔 — `CLAUDE_JOB_SETTINGS`, 명령줄 JSON은 win32 셸이 깨뜨려 파일로). 개인 설정의 모델·effort·언어는 그대로 따른다.
   - 실측(한 줄 질문에 모델이 받은 입력): codex 20,366 → 14,560 토큰 · claude 36,975 → 4,652 토큰. 같은 잡 프롬프트로 줄이기 전·뒤 비교(sol·sonnet, 9건)에서 답은 같았고(출처 검증 판정·저자 신원·지금 소속·절 보강 읽힘) 입력은 codex 18~32%·claude 82% 줄었다(`reports/llm-policy/2026-12-04-model-per-job-2/`).
