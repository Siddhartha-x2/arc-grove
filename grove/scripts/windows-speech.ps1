# Invoked only by the paired localhost companion after explicit Windows-output opt-in.
# Plain text is read from stdin, never evaluated, interpolated into code or logged.
param([switch]$SilentTest, [int]$OwnerPid)
$ErrorActionPreference='Stop'
try {
  Add-Type -AssemblyName System.Speech
  Add-Type -ReferencedAssemblies System.Speech,System.Core -TypeDefinition @'
using System;
using System.IO;
using System.Diagnostics;
using System.Linq;
using System.Speech.Synthesis;
using System.Threading;
public static class GroveWindowsSpeech {
  public static void Run(string text, int volume, bool silent, int ownerPid) {
    using (var synth = new SpeechSynthesizer())
    using (var finished = new ManualResetEvent(false))
    using (var buffer = new MemoryStream()) {
      var voices = synth.GetInstalledVoices().Where(v => v.Enabled && v.VoiceInfo.Culture.TwoLetterISOLanguageName == "en").ToArray();
      if (voices.Length == 0) throw new Exception("No installed English voice");
      synth.SelectVoice(voices[0].VoiceInfo.Name);
      if (silent) synth.SetOutputToWaveStream(buffer);
      else synth.SetOutputToDefaultAudioDevice();
      synth.Volume = volume;
      synth.Rate = -1;
      bool started = false, success = false;
      synth.SpeakStarted += (sender, e) => {
        started = true;
        Console.WriteLine("{\"event\":\"started\"}"); Console.Out.Flush();
      };
      synth.SpeakCompleted += (sender, e) => {
        success = started && !e.Cancelled && e.Error == null;
        finished.Set();
      };
      using (var owner = Process.GetProcessById(ownerPid)) {
        // Hold the original parent's process handle: PID reuse cannot keep speech alive.
        var handle = owner.Handle;
        synth.SpeakAsync(text);
        int waits = 0;
        while (!finished.WaitOne(100)) {
          if (owner.HasExited || ++waits >= 1100) {
            synth.SpeakAsyncCancelAll(); throw new Exception("Owner exited or speech timed out");
          }
        }
      }
      Console.WriteLine(success ? "{\"event\":\"completed\"}" : "{\"event\":\"failed\"}");
      Console.Out.Flush();
    }
  }
}
'@
  $inputText=[Console]::In.ReadToEnd()
  if($inputText.Length -gt 12000){throw 'Invalid speech request'}
  $request=$inputText | ConvertFrom-Json
  if($request.text -isnot [string] -or $request.text.Length -lt 1 -or $request.text.Length -gt 1600){throw 'Invalid text'}
  [GroveWindowsSpeech]::Run($request.text,[int]$request.volume,[bool]$SilentTest,$OwnerPid)
} catch {
  if ($SilentTest) { [Console]::Error.WriteLine($_.Exception.Message) }
  [Console]::WriteLine('{"event":"failed"}')
  exit 1
}
