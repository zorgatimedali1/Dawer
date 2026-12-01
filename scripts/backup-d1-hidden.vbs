' Windowless launcher for the nightly D1 backup (see backup-d1.ps1).
' Task Scheduler runs this through wscript.exe, which has no console window:
' the powershell child starts hidden, so nothing pops up at logon when a
' missed 03:00 backup fires. Exit code is forwarded to the task history.
Option Explicit

Dim sh, fso, scriptDir, repoRoot, ps1, command
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(scriptDir)
ps1 = fso.BuildPath(scriptDir, "backup-d1.ps1")

command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1 & """"

' 0 = hidden window, True = wait so the scheduled task reports the real exit code.
WScript.Quit sh.Run(command, 0, True)
