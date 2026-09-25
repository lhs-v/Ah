/**
 * postgres.js 연결 옵션의 **한 원천** — 세션 시간대를 UTC로 고정한다.
 *
 * 왜(09-20 실측, 최종 리뷰 I-2): 이 스키마의 시각 컬럼은 전부 `timestamp`(**tz 없음**)이고 기본값이
 * `defaultNow()`다. 그래서 값의 뜻이 **그 INSERT를 실행한 세션의 시간대**에 달려 있다. 서비스가
 * Asia/Seoul로 뜨면 DB가 적는 것은 서울 벽시계인데, JS가 보내는 `new Date()`는 드라이버가 UTC
 * 리터럴로 캐스팅한다 — 같은 컬럼 안에 9시간 어긋난 두 종류의 값이 섞인다. 실제 고장: 워커가
 * `run_after <= now()`로 잡을 집는데 서울 세션이 쓴 행이 9시간 미래로 보여 **큐가 통째로 멈췄다**
 * (도커 시절엔 컨테이너가 UTC라 우연히 맞았다 — 도커 제거 39d0ac4 이후 잠복).
 *
 * 그래서 고치는 자리가 **연결**이다: `ALTER DATABASE … SET timezone='UTC'`는 그 DB에서만 참이고
 * 다른 기계·새 DB에서 조용히 되살아난다. 앱이 자기 세션을 스스로 고정하면 어느 서버에 붙어도 같다.
 *
 * ⚠ `postgres(url, …)`를 부르는 **모든** 자리가 이것을 써야 한다(웹 풀·러너 데몬·러너 --once·
 *   주간 배치·백필 스크립트). 한 자리라도 빠지면 그 프로세스가 쓴 행만 9시간 어긋나고, 그 어긋남은
 *   쓴 뒤에는 구분이 안 된다(값에 tz가 안 붙어 있다). tests/db/pg-options.test.ts가 소스 grep
 *   트립와이어로 그 전수성을 지킨다.
 *
 * 근본 수정(컬럼을 timestamptz로 전환)은 이월이다 — 이 상수는 그때까지의 방어이자, 전환 후에도
 * 무해하게 남는다(timestamptz에서는 세션 tz가 표시에만 관여한다).
 *
 * 다른 connection 옵션(application_name 등)과 함께 쓸 때는 **펼쳐서 합친다**:
 *   `postgres(url, { max: 1, connection: { ...PG_CONNECTION, application_name: "…" } })`
 */
export const PG_CONNECTION = { timezone: "UTC" } as const;

/**
 * URL만 받는 접속부(drizzle-kit의 dbCredentials.url — 내부에서 postgres(url)를 부른다)용: PG_CONNECTION을
 * URL 쿼리로 싣는다. postgres.js는 자기 옵션이 아닌 쿼리 키를 세션 시작 파라미터로 보내므로
 * `connection: PG_CONNECTION`과 같은 효과다(audit A25). 이 모듈은 import가 없어야 한다 — 루트
 * drizzle.config.ts가 상대 경로로 부른다.
 * ⚠ 전제 둘: ① drizzle-kit이 **postgres.js**로 붙는다(설치된 드라이버가 그것뿐이라서다 — `pg`가 설치되면 drizzle-kit이
 *   그쪽을 고르고, pg는 이 URL 키(timezone)를 무시한다. 그때는 `options=-c timezone=UTC` 꼴로 바꿔야 한다).
 *   ② 기존 `timezone=` 쿼리를 걸러 내지 않는다 — 덧붙일 뿐이다(postgres.js는 같은 키면 뒤 값이 이겨 UTC가 되지만,
 *   URL에 중복 키가 남는다).
 */
export function withPgConnectionUrl(url: string): string {
  const params = new URLSearchParams(PG_CONNECTION).toString();
  return `${url}${url.includes("?") ? "&" : "?"}${params}`;
}
