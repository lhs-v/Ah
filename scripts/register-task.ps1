# §10 작업 스케줄러 등록 — 주간 러너(§10) + 노트 생성 러너(F-2, 기본 60분 반복 틱) 등록/제거.
# (S-Task B4: 종전 "35분" 서술은 param 기본값(-IntervalMinutes 60)과 모순이던 표류 — 현행 60분으로 통일.)
#
# 실행: 이 프로젝트 폴더에서
#   .\scripts\register-task.ps1                            # weekly(기존)
#   .\scripts\register-task.ps1 -Job notes                 # 노트 러너(오늘 자정부터 60분마다 반복)
#   .\scripts\register-task.ps1 -Job notes -IntervalMinutes 20   # 반복 간격 조절
# 제거:
#   .\scripts\register-task.ps1 -Remove               # Ah-WeeklyRunner 제거
#   .\scripts\register-task.ps1 -Job notes -Remove    # Ah-NotesRunner 제거
#
# F-2: notes 잡은 "언제 깨우나"만 담당(OS 24시간 고정 틱) — "무엇을 할지"(활성 여부·편수·시간
# 창·모델)는 DB note_run_policy 1행이 결정하고 /status에서 웹으로 편집한다(OS 스케줄러는 웹이
# 절대 건드리지 않는다 — 무인증 앱에 OS 권한을 주지 않기 위함). 그래서 여기 -Argument에는
# --limit 등 정책을 덮어쓸 인자를 절대 넣지 않는다(넣으면 웹 제어가 무력화된다).
#
# 러너 자체가 신선도/동시 실행 가드를 가지므로 트리거가 과하게 잦아도 중복 실행되지 않는다
# (weekly: 러너 신선도 가드 6일 · notes: job_runs 기반 동시 실행 가드(창은 회차 예산에서 산출,
#  2h~24h — note-run-guard.ts noteRunStaleMsFor) + 정책 시간 창, run-policy.ts).
# weekly는 "요일이 지나서 켠" 경우도 로그온 트리거 + StartWhenAvailable 로 다음 부팅에서 자동 만회.
# notes는 로그온 트리거를 넣지 않는다(로그온마다 구독 소모 방지) — 24시간 반복 틱이 알아서 다음 창에 진입.

param(
  [ValidateSet("weekly", "notes")]
  [string]$Job = "weekly",
  [string]$TaskName = $(if ($Job -eq "notes") { "Ah-NotesRunner" } else { "Ah-WeeklyRunner" }),
  [int]$IntervalMinutes = 60,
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

# --force는 절대 넣지 않는다 — 스케줄 등록에서 동시 실행 가드를 우회하면 구독 한도 이중 소모 위험(H-5).
#
# notes는 run-hidden.vbs를 거쳐 **창 없이** 실행한다(2026-08-04). 백로그를 소진하고 나면 틱의 거의
# 전부가 "돌 때인가·할 논문이 있나"만 확인하고 즉시 끝나는데, 그때마다 콘솔이 떴다 꺼지면 하루 수십 번
# 화면을 가린다. 진행 상황은 /status(정책 폼 + job_runs 이력)가 보여주므로 터미널은 필요 없다.
# 셰임은 종료까지 대기해 종료 코드를 보존한다 — 그래야 LastTaskResult로 실패를 볼 수 있다(실제로
# Docker가 꺼져 러너가 exit 1로 죽던 것을 그 값으로 발견했다). stdout은 logs\notes-run.log로 간다.
# weekly는 주 1회라 창이 떠도 방해가 아니므로 그대로 둔다(변경 표면 최소화).
if ($Job -eq "notes") {
  # F-2: --limit 등 인자를 넣지 않는다 — limit·model·시간 창·활성 여부는 전부 note_run_policy가 결정.
  $Vbs = Join-Path $PSScriptRoot "run-hidden.vbs"
  if (-not (Test-Path $Vbs)) { throw "run-hidden.vbs 없음: $Vbs" }
  $Exec = Join-Path $env:SystemRoot "System32\wscript.exe"
  # 인자 4개(셰임 경로·프로젝트·npm 경로·npm 인자). "run notes:run"은 반드시 한 덩어리로 인용한다 —
  # 쪼개지면 셰임이 "run"만 받아 npm이 스크립트 목록만 출력하고 조용히 성공한다(실측으로 확인한 함정).
  $Argument = "`"$Vbs`" `"$ProjectDir`" `"$Npm`" `"run notes:run`""
  # 오늘 자정부터 $IntervalMinutes분마다 24시간 내내 반복(시간 창은 앱 정책이 걸러낸다).
  # PS 5.1 주의: -RepetitionDuration을 생략하면(Duration 빈 값 + StopAtDurationEnd=True 기본값)
  # 등록 후 반복이 걸리지 않는 사례가 보고되어 있다(커뮤니티에 널리 알려진 함정) — 충분히 긴
  # 기간(3650일)을 명시해 반복이 실제로 걸리도록 한다(plan §Task4 Step1 지시대로).
  $Midnight = (Get-Date).Date
  $Triggers = @(New-ScheduledTaskTrigger -Once -At $Midnight `
    -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) `
    -RepetitionDuration (New-TimeSpan -Days 3650))
  $TriggerDesc = "오늘 자정부터 ${IntervalMinutes}분마다 반복(24시간 틱·최대 3650일 — 로그온 트리거 없음)"
  $Description = "Ah 논문 서재 노트 생성 러너(F-2). npm run notes:run — 활성 여부·편수·시간 창·모델은 note_run_policy(웹 /status 편집)가 결정. ${IntervalMinutes}분 간격 반복 틱, job_runs(notes) 동시 실행 가드."
} else {
  $Exec = $Npm
  $Argument = "run ops:weekly"
  $T1 = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 3am
  # -User 없는 -AtLogOn은 "모든 사용자 로그온" 트리거라 비관리자 등록이 Access is denied(0x80070005)로
  # 죽는다(2026-09-19 실측). 본인 로그온으로 한정하면 Limited 권한으로 등록된다.
  $T2 = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  $Triggers = @($T1, $T2)
  $TriggerDesc = "일요일 03:00 + 로그온(놓친 일정 만회 활성)"
  $Description = "Ah 논문 서재 주간 수확·판정 러너(§10). 러너 신선도 가드로 중복 방지."
}

$Action = New-ScheduledTaskAction -Execute $Exec -Argument $Argument -WorkingDirectory $ProjectDir

# 놓친 일정 만회 + 배터리에서도 실행 + 12시간 안에 못 끝나면 중단(Job 공통).
$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -DontStopIfGoingOnBatteries `
  -AllowStartIfOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 12)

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
Write-Host "  로그:   러너는 job_runs 테이블에 이력을 남깁니다(/status 에서 확인)"

# 실제로 등록된 반복 설정을 그 자리에서 출력해 확인(plan §Task4 Step1 — "생략해도 되는지 확인").
# OS에 실제로 저장된 트리거를 다시 읽어와야 등록 API가 우리 의도대로 반영했는지 신뢰할 수 있다
# (New-ScheduledTaskTrigger가 만든 메모리상 객체만 보면 등록 과정의 손실을 놓칠 수 있음).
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
