Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c cd /d d:\hunter.1 && node src/daemon.js", 0, false
