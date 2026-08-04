' 창 없이 npm 스크립트를 실행하는 얇은 셰임(F-2 후속).
'
' 왜 필요한가: 노트 러너는 1시간마다 깨어나 "지금 돌 때인가·할 논문이 있나"만 확인하고
' 대부분 즉시 종료한다(백로그 소진 후엔 사실상 전부). 그때마다 콘솔 창이 떴다 꺼지면
' 하루 수십 번 화면을 가린다 — 정작 진행 상황은 /status가 보여주므로 터미널은 불필요하다.
'
' 왜 wscript인가: PowerShell -WindowStyle Hidden 이나 start /min 은 창이 순간 보인다.
' WScript.Shell.Run 의 세 번째 인자 0(SW_HIDE)만이 처음부터 창을 만들지 않는다.
' 창만 숨길 뿐 콘솔 자체는 붙어 있으므로 claude -p 같은 자식 프로세스 동작은 그대로다.
'
' 대기(True)로 실행하는 이유: 비동기(False)면 이 셰임이 즉시 0으로 끝나 작업 스케줄러의
' LastTaskResult가 항상 0이 된다 — 실패가 안 보인다. 실제로 Docker가 꺼져 러너가 exit 1로
' 죽던 사고를 그 값으로 발견했으므로, 종료 코드는 반드시 보존한다.
'
' 인자: 0) 프로젝트 폴더  1) 실행 파일 전체 경로(npm.cmd)  2) 인자 문자열("run notes:run")

Option Explicit
Dim sh, fso, Q, projectDir, exePath, exeArgs, logDir, logPath, cmd, rc

Q = Chr(34)
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

If WScript.Arguments.Count < 3 Then
  ' 인자 부족은 등록 실수다 — 조용히 성공하지 않고 구분 가능한 코드로 죽는다.
  WScript.Quit 2
End If
projectDir = WScript.Arguments(0)
exePath    = WScript.Arguments(1)
exeArgs    = WScript.Arguments(2)

If Not fso.FolderExists(projectDir) Then WScript.Quit 3
If Not fso.FileExists(exePath) Then WScript.Quit 4

' 창을 숨기면 stdout이 사라지므로 파일로 남긴다. job_runs는 "실행에 성공한 회차"만 기록하므로
' DB에 붙지 못해 죽는 종류의 실패는 이 로그에만 남는다(위 Docker 사고가 정확히 그 경우).
logDir = fso.BuildPath(projectDir, "logs")
If Not fso.FolderExists(logDir) Then fso.CreateFolder logDir
logPath = fso.BuildPath(logDir, "notes-run.log")

' 5MB 넘으면 1세대만 남기고 자른다(무한 증가 방지 — 회전 도구를 새로 들이지 않는다).
If fso.FileExists(logPath) Then
  If fso.GetFile(logPath).Size > 5242880 Then
    fso.CopyFile logPath, logPath & ".old", True
    fso.DeleteFile logPath
  End If
End If

sh.CurrentDirectory = projectDir

' cmd /c "<exe>" <args> >> "<log>" 2>&1 — 전체를 한 겹 더 감싸는 것은 cmd의 인용 규칙 때문이다
' (경로에 공백이 있을 때 앞뒤 따옴표를 벗겨내는 동작을 상쇄한다).
' chcp 65001: 러너 로그가 한글이라 기본 코드페이지(949)로 받으면 파일에 깨져 박힌다 —
' 진단용 로그가 판독 불가면 존재 이유가 없다. 출력은 >nul로 버린다.
cmd = "cmd /c " & Q & "chcp 65001 >nul && " & Q & exePath & Q & " " & exeArgs & " >> " & Q & logPath & Q & " 2>&1" & Q

rc = sh.Run(cmd, 0, True)   ' 0 = 창 숨김, True = 종료까지 대기(종료 코드 보존)
WScript.Quit rc
