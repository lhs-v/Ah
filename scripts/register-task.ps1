# 작업 스케줄러 등록 — 노트 러너 상주 데몬(인박스 여정 §7.9 · 실행 구조 리뉴얼) 등록/제거.
#
# 실행: 이 프로젝트 폴더에서
#   .\scripts\register-task.ps1            # Ah-NotesRunner 등록(로그온 시작·죽으면 1분 뒤 재시작)
# 제거:
#   .\scripts\register-task.ps1 -Remove    # Ah-NotesRunner 제거
#
# 실행 구조 리뉴얼(2026-09-23)로 주간 수확 러너(Ah-WeeklyRunner — 일요일 03:00 한 줄 배치)는 은퇴했다:
# 수확 6종(cwc·github·conferences·s2·authors·rebuild)과 인용 판정(judge)이 데몬의 잡(주기·배치)이 되어
# 같은 프로세스가 주기 도래·실패 백오프·기동 만회를 스스로 잰다. 이미 등록된 구 작업의 해제는 코디네이터
# 운영 절차(스펙 §7)다:
#   schtasks /Delete /TN Ah-WeeklyRunner /F
# ⚠ 이 스크립트의 -Remove만 쓰면 -TaskName 기본값(Ah-NotesRunner = 데몬)이 지워진다 — 구 작업 해제에 쓰지 말 것.
#
# F-2: 이 작업은 "프로세스를 언제 띄우나"만 담당한다 — "무엇을 할지"(잡별 켜짐·시간당 상한·주기·공급자·
# 시간 창)는 DB llm_policy·job_policy가 결정하고 /status/jobs에서 웹으로 편집한다(OS 스케줄러는 웹이
# 절대 건드리지 않는다 — 무인증 앱에 OS 권한을 주지 않기 위함). 그래서 여기 -Argument에는 정책을
# 덮어쓸 인자를 절대 넣지 않는다(넣으면 웹 제어가 무력화된다).
#
# 중복 실행은 러너가 막는다: pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY) — 두 번째 프로세스는 데몬을
# 깨우는 신호만 보내고 즉시 끝난다. 데몬이라 트리거는 로그온 하나다(반복 틱 없음 — 깨우기는 LISTEN
# note_runner와 30초 안전망이 한다). 구독 소모는 트리거가 아니라 정책(시간 창·시간당 상한·일일 총량)이
# 막는다: 할 일이 없으면 데몬은 집계 질의와 잠금 확인만 돌리고 LLM은 실제로 할 일이 있을 때만 부른다.
# 죽으면 1분 뒤 무제한 재시작 — 기동 복구(미완 job_runs를 aborted로 종결·대기는 DB 상태에서 재계산)가
# 있어 강제 종료가 안전하다.

param(
  # 호환용(구 호출 `-Job notes`가 깨지지 않게) — 값은 notes 하나뿐이다.
  [ValidateSet("notes")]
  [string]$Job = "notes",
  [string]$TaskName = "Ah-NotesRunner",
  [switch]$Remove
)

$ErrorActionPreference = "Stop"

if ($Remove) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "제거됨: $TaskName"
  } else {
    Write-Host "없음: $TaskName"
  }
  return
}

# 프로젝트 루트 = 이 스크립트의 부모의 부모(scripts\ 상위).
$ProjectDir = Split-Path -Parent $PSScriptRoot
$Npm = Join-Path $env:ProgramFiles "nodejs\npm.cmd"
if (-not (Test-Path $Npm)) { throw "npm.cmd 없음: $Npm — Node.js 설치 경로 확인" }
if (-not (Test-Path (Join-Path $ProjectDir ".env.local"))) { throw ".env.local 없음: $ProjectDir" }

Write-Host "프로젝트: $ProjectDir"
Write-Host "npm:      $Npm"
Write-Host "Job:      $Job"

# -Argument에는 러너 플래그를 넣지 않는다 — 데몬은 인자 없이 뜨고(인자는 --once·--job 수동 전용), 중복 실행은
# advisory lock이 막는다.
#
# run-hidden.vbs를 거쳐 **창 없이** 실행한다(2026-08-04) — 데몬은 로그온 내내 떠 있으므로 창이 있으면 방해다.
# 진행 상황은 /status/jobs(잡 표 + job_runs 이력)가 보여주므로 터미널은 필요 없다.
# 셰임은 종료까지 대기해 종료 코드를 보존한다 — 그래야 LastTaskResult로 실패를 볼 수 있다(실제로
# Docker가 꺼져 러너가 exit 1로 죽던 것을 그 값으로 발견했다). stdout은 logs\notes-run.log로 간다.
$Vbs = Join-Path $PSScriptRoot "run-hidden.vbs"
if (-not (Test-Path $Vbs)) { throw "run-hidden.vbs 없음: $Vbs" }
$Exec = Join-Path $env:SystemRoot "System32\wscript.exe"
# 인자 4개(셰임 경로·프로젝트·npm 경로·npm 인자). "run notes:run"은 반드시 한 덩어리로 인용한다 —
# 쪼개지면 셰임이 "run"만 받아 npm이 스크립트 목록만 출력하고 조용히 성공한다(실측으로 확인한 함정).
$Argument = "`"$Vbs`" `"$ProjectDir`" `"$Npm`" `"run notes:run`""
# -User 없는 -AtLogOn은 "모든 사용자" 트리거라 비관리자 등록이 Access is denied(0x80070005)로 죽는다
# (2026-09-19 실측) — 본인 로그온으로 한정한다.
$Triggers = @(New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME")
$TriggerDesc = "로그온(본인 사용자) — 상주 데몬이라 반복 틱 없음"
$Description = "Ah 논문 서재 러너 상주 데몬(실행 구조 리뉴얼). npm run notes:run — 잡 레지스트리(노트·연결 제안·보강·검증 3종·큐레이션·인용 판정·수확 6종)를 라운드로빈으로 돈다. 켜짐·시간당 상한·주기·공급자·시간 창은 llm_policy·job_policy(웹 /status/jobs 편집)가 결정. 중복 실행은 pg_try_advisory_lock이 막고, 죽으면 1분 뒤 재시작(무제한)."
# 데몬이라 실행 시간 제한이 없어야 한다([TimeSpan]::Zero = 무제한). 죽으면 1분 뒤 재시작을
# 999회까지 — 크래시·재부팅·DB 재시작 어느 쪽이든 사람이 손대지 않아도 돌아온다(D11).
$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -DontStopIfGoingOnBatteries `
  -AllowStartIfOnBatteries `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)

$Action = New-ScheduledTaskAction -Execute $Exec -Argument $Argument -WorkingDirectory $ProjectDir

$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Triggers `
  -Settings $Settings -Principal $Principal -Force `
  -Description $Description | Out-Null

Write-Host ""
Write-Host "등록 완료: $TaskName"
Write-Host "  Action(실행 명령): $Exec $Argument"
Write-Host "  Trigger(트리거):   $TriggerDesc"
Write-Host "  확인:   Get-ScheduledTask -TaskName $TaskName"
Write-Host "  즉시 실행 테스트: Start-ScheduledTask -TaskName $TaskName"
Write-Host "  로그:   러너는 job_runs 테이블에 이력을 남깁니다(/status/jobs 에서 확인)"

# 실제로 등록된 반복 설정을 그 자리에서 출력해 확인 — OS에 실제로 저장된 트리거를 다시 읽어와야 등록 API가
# 우리 의도대로 반영했는지 신뢰할 수 있다(New-ScheduledTaskTrigger가 만든 메모리상 객체만 보면 등록 과정의
# 손실을 놓칠 수 있음).
Write-Host ""
Write-Host "등록된 실제 Triggers:"
(Get-ScheduledTask -TaskName $TaskName).Triggers | ForEach-Object {
  Write-Host "  StartBoundary: $($_.StartBoundary)"
  if ($_.Repetition) {
    Write-Host "  Repetition.Interval:          $($_.Repetition.Interval)"
    Write-Host "  Repetition.Duration:          $($_.Repetition.Duration)"
    Write-Host "  Repetition.StopAtDurationEnd: $($_.Repetition.StopAtDurationEnd)"
  }
}
