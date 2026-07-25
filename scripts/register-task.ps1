# §10 작업 스케줄러 등록 — 주간 러너(§10) + 노트 생성 야간 배치(H-5) 등록/제거.
#
# 실행: 이 프로젝트 폴더에서
#   .\scripts\register-task.ps1                      # weekly(기존)
#   .\scripts\register-task.ps1 -Job notes            # 노트 야간 배치(매일 02:00·3편)
#   .\scripts\register-task.ps1 -Job notes -Limit 5   # 편수 조절
# 제거:
#   .\scripts\register-task.ps1 -Remove               # Ah-WeeklyRunner 제거
#   .\scripts\register-task.ps1 -Job notes -Remove    # Ah-NotesRunner 제거
#
# 러너 자체가 신선도/동시 실행 가드를 가지므로 트리거가 과하게 잦아도 중복 실행되지 않는다
# (weekly: 러너 신선도 가드 6일 · notes: job_runs 기반 동시 실행 가드 2시간, H-5 — note-run-guard.ts).
# weekly는 "요일이 지나서 켠" 경우도 로그온 트리거 + StartWhenAvailable 로 다음 부팅에서 자동 만회.
# notes는 로그온 트리거를 넣지 않는다(로그온마다 구독 소모 방지) — 놓친 날은 다음 새벽 2시에 자연 진행.

param(
  [ValidateSet("weekly", "notes")]
  [string]$Job = "weekly",
  [string]$TaskName = $(if ($Job -eq "notes") { "Ah-NotesRunner" } else { "Ah-WeeklyRunner" }),
  [int]$Limit = 3,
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

# npm run <script> 를 프로젝트 폴더에서 실행(Interactive 로그온 principal이라 콘솔 창이 잠깐 뜬다 —
# 진행이 눈에 보이는 편이 로컬 단일 사용자엔 오히려 나음. 완전 무창이 필요하면 cmd /c + Hidden 래핑).
# --force는 절대 넣지 않는다 — 스케줄 등록에서 동시 실행 가드를 우회하면 구독 한도 이중 소모 위험(H-5).
if ($Job -eq "notes") {
  $Argument = "run notes:run -- --limit $Limit"
  $Triggers = @(New-ScheduledTaskTrigger -Daily -At 2am)
  $TriggerDesc = "매일 02:00(로그온 트리거 없음 — 구독 소모 방지)"
  $Description = "Ah 논문 서재 노트 생성 야간 배치(H-5). npm run notes:run -- --limit $Limit. 동시 실행 가드는 job_runs(notes)를 러너가 자체 확인."
} else {
  $Argument = "run ops:weekly"
  $T1 = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 3am
  $T2 = New-ScheduledTaskTrigger -AtLogOn
  $Triggers = @($T1, $T2)
  $TriggerDesc = "일요일 03:00 + 로그온(놓친 일정 만회 활성)"
  $Description = "Ah 논문 서재 주간 수확·판정 러너(§10). 러너 신선도 가드로 중복 방지."
}

$Action = New-ScheduledTaskAction -Execute $Npm -Argument $Argument -WorkingDirectory $ProjectDir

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
Write-Host "  Action(실행 명령): $Npm $Argument"
Write-Host "  Trigger(트리거):   $TriggerDesc"
Write-Host "  확인:   Get-ScheduledTask -TaskName $TaskName"
Write-Host "  즉시 실행 테스트: Start-ScheduledTask -TaskName $TaskName"
Write-Host "  로그:   러너는 job_runs 테이블에 이력을 남깁니다(/status 에서 확인)"
