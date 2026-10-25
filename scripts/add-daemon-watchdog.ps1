# Ah-NotesRunner 작업에 5분 반복 트리거(감시견)를 더한다(2026-10-25).
# 왜: 작업 스케줄러의 "실패 시 재시작"은 작업을 시작하지 못했을 때만 동작하고, 데몬이 돌다가 종료 코드와 함께 죽은 경우(0xC0000409 등)는
#     다시 띄우지 않는다. 작업 설정이 MultipleInstances=IgnoreNew라 살아 있으면 무시되고, 죽어 있으면 5분 안에 다시 뜬다.
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\add-daemon-watchdog.ps1
$name = 'Ah-NotesRunner'
$t = Get-ScheduledTask -TaskName $name
$logon = $t.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger' } | Select-Object -First 1
if ($null -eq $logon) { throw "로그온 트리거를 찾지 못함 — 작업 정의를 확인하세요" }
$already = $t.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskTimeTrigger' -and $_.Repetition.Interval -eq 'PT5M' }
if ($already) { "이미 5분 감시 트리거가 있습니다."; exit 0 }
# 무한 반복(TimeSpan::MaxValue)은 작업 XML 범위를 넘어 거부된다 → 매일 00:00 트리거에 "5분마다·하루 동안" 반복을 얹어 사실상 무한.
$rep = (New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 1)).Repetition
$wd = New-ScheduledTaskTrigger -Daily -At (Get-Date).Date
$wd.Repetition = $rep
Set-ScheduledTask -TaskName $name -Trigger @($logon, $wd) | Out-Null
$t2 = Get-ScheduledTask -TaskName $name
"트리거: " + (($t2.Triggers | ForEach-Object { $_.CimClass.CimClassName + '(' + $_.Repetition.Interval + ')' }) -join ', ')
"설정: MultipleInstances=$($t2.Settings.MultipleInstances) State=$($t2.State)"
