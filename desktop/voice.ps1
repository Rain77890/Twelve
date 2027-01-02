# Twelve voice input.
# Prefers the Windows online recogniser (same engine as Windows dictation — far more accurate),
# streams partial hypotheses as you speak, and falls back to the offline dictation engine.
# Emits one compact JSON object per line on stdout.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Emit($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}

# ---------------------------------------------------------------------------
# 1) Windows online recogniser (Windows.Media.SpeechRecognition)
# ---------------------------------------------------------------------------
$privacy = $false
$winrtError = $null
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Wait-Op($op, [Type]$t) {
    $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op))
    $task.Wait(-1) | Out-Null
    $task.Result
  }
  [void][Windows.Media.SpeechRecognition.SpeechRecognizer, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
  [void][Windows.Media.SpeechRecognition.SpeechRecognitionResult, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
  [void][Windows.Media.SpeechRecognition.SpeechRecognitionCompilationResult, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]

  $rec = New-Object Windows.Media.SpeechRecognition.SpeechRecognizer
  $rec.Timeouts.InitialSilenceTimeout = [TimeSpan]::FromSeconds(8)
  $rec.Timeouts.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(1500)

  # Stream partial hypotheses so the UI can show words as they are recognised.
  $null = Register-ObjectEvent -InputObject $rec -EventName HypothesisGenerated -Action {
    try {
      $t = $Event.SourceEventArgs.Hypothesis.Text
      if ($t) { [Console]::Out.WriteLine('{"type":"partial","text":' + (ConvertTo-Json $t) + '}'); [Console]::Out.Flush() }
    } catch { }
  }

  $comp = Wait-Op ($rec.CompileConstraintsAsync()) ([Windows.Media.SpeechRecognition.SpeechRecognitionCompilationResult])
  if ($comp.Status -ne 'Success') { throw "compile:$($comp.Status)" }

  Emit @{ type = 'status'; state = 'listening'; engine = 'windows' }
  $res = Wait-Op ($rec.RecognizeAsync()) ([Windows.Media.SpeechRecognition.SpeechRecognitionResult])

  $conf = 0.5
  switch ("$($res.Confidence)") { 'High' { $conf = 0.95 } 'Medium' { $conf = 0.72 } 'Low' { $conf = 0.4 } 'Rejected' { $conf = 0.2 } }
  Emit @{ type = 'result'; ok = $true; text = "$($res.Text)"; confidence = $conf; engine = 'windows'; status = "$($res.Status)" }
  exit 0
} catch {
  $ex = $_.Exception
  if ($ex.InnerException) { $ex = $ex.InnerException }
  $winrtError = $ex.Message
  if ($winrtError -match 'privacy|not been enabled|consent') { $privacy = $true }
} finally {
  Get-EventSubscriber -ErrorAction SilentlyContinue | Unregister-Event -ErrorAction SilentlyContinue
}

# ---------------------------------------------------------------------------
# 2) Offline dictation engine (System.Speech) — always available, lower accuracy
# ---------------------------------------------------------------------------
try {
  Add-Type -AssemblyName System.Speech
  $eng = New-Object System.Speech.Recognition.SpeechRecognitionEngine
  $eng.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $eng.SetInputToDefaultAudioDevice()
  $eng.InitialSilenceTimeout = [TimeSpan]::FromSeconds(8)
  $eng.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(1300)
  $eng.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1300)

  $null = Register-ObjectEvent -InputObject $eng -EventName SpeechHypothesized -Action {
    try {
      $t = $Event.SourceEventArgs.Result.Text
      if ($t) { [Console]::Out.WriteLine('{"type":"partial","text":' + (ConvertTo-Json $t) + '}'); [Console]::Out.Flush() }
    } catch { }
  }

  Emit @{ type = 'status'; state = 'listening'; engine = 'offline'; hint = 'enable-online' }
  $r = $eng.Recognize([TimeSpan]::FromSeconds(16))
  if ($r) {
    $text = $r.Text
    try { if ($r.Alternates.Count -gt 0) { $text = ($r.Alternates | Sort-Object Confidence -Descending | Select-Object -First 1).Text } } catch { }
    Emit @{ type = 'result'; ok = $true; text = "$text"; confidence = [math]::Round([double]$r.Confidence, 2); engine = 'offline'; hint = 'enable-online' }
  } else {
    Emit @{ type = 'result'; ok = $true; text = ''; engine = 'offline'; hint = 'enable-online' }
  }
  exit 0
} catch {
  $msg = $_.Exception.Message
  $code = 'error'
  if ($msg -match 'audio input|No audio|recording device|microphone') { $code = 'no-mic' }
  elseif ($msg -match 'recognizer|not installed|no recognizer') { $code = 'no-recognizer' }
  Emit @{ type = 'result'; ok = $false; error = $msg; code = $code; winrtError = $winrtError }
  exit 1
} finally {
  Get-EventSubscriber -ErrorAction SilentlyContinue | Unregister-Event -ErrorAction SilentlyContinue
}
