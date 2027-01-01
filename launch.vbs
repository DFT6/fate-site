' Fate Site launcher: start the local server hidden, then open the browser.
' If the server is already running, the new node process exits and the
' existing site is opened instead.
Set sh = CreateObject("WScript.Shell")
base = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
sh.CurrentDirectory = base
sh.Environment("PROCESS")("FATE_NO_OPEN") = "1"
sh.Run "node serve.mjs 8080", 0, False
WScript.Sleep 1200
sh.Run "http://127.0.0.1:8080/", 1, False
