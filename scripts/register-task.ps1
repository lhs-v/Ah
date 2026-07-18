# §10 작업 스케줄러 등록 — 주간 러너 2중 트리거(주간 고정 시각 + 로그온).
#
# 실행: 이 프로젝트 폴더에서
#   powershell -ExecutionPolicy Bypass -File scripts\register-task.ps1
# 제거:
#   powershell -ExecutionPolicy Bypass -File scripts\register-task.ps1 -Remove
#
# 러너 자체가 신선도 가드(6일)를 가지므로 트리거가 과하게 잦아도 중복 실행되지 않는다.
# "요일이 지나서 켠" 경우도 로그온 트리거 + StartWhenAvailable 로 다음 부팅에서 자동 만회.

param(
  [string]$TaskName = "Ah-WeeklyRunner",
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

# npm run ops:weekly 를 프로젝트 폴더에서 실행(Interactive 로그온 principal이라 콘솔 창이 잠깐 뜬다 —
# 진행이 눈에 보이는 편이 로컬 단일 사용자엔 오히려 나음. 완전 무창이 필요하면 cmd /c + Hidden 래핑).
$Action = New-ScheduledTaskAction -Execute $Npm -Argument "run ops:weekly" -WorkingDirectory $ProjectDir

# 트리거 ① 주간 고정 시각(일요일 03:00). 트리거 ② 로그온 시.
$T1 = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 3am
$T2 = New-ScheduledTaskTrigger -AtLogOn

# 놓친 일정 만회 + 배터리에서도 실행 + 12시간 안에 못 끝나면 중단.
$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -DontStopIfGoingOnBatteries `
  -AllowStartIfOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 12)

$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger @($T1, $T2) `
  -Settings $Settings -Principal $Principal -Force `
  -Description "Ah 논문 서재 주간 수확·판정 러너(§10). 러너 신선도 가드로 중복 방지." | Out-Null

Write-Host ""
Write-Host "등록 완료: $TaskName"
Write-Host "  트리거: 일요일 03:00 + 로그온(놓친 일정 만회 활성)"
Write-Host "  확인:   Get-ScheduledTask -TaskName $TaskName"
Write-Host "  즉시 실행 테스트: Start-ScheduledTask -TaskName $TaskName"
Write-Host "  로그:   러너는 job_runs 테이블에 이력을 남깁니다(/status 에서 확인)"
