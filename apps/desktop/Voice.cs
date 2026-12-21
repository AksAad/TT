using System;
using System.IO;
using System.Text;
using System.Speech.Recognition;
using System.Speech.Synthesis;
using System.Threading;

// Audio stays in memory. Only fixed modes are accepted. No shell or speech markup.
class Voice {
    static void Emit(string type, string text) {
        Console.WriteLine(type + " " + Convert.ToBase64String(Encoding.UTF8.GetBytes(text)));
    }

    static int Main(string[] args) {
        try {
            if (args.Length != 1) return 2;
            if (args[0] == "speak") {
                Console.InputEncoding = new UTF8Encoding(false);
                using (var speaker = new SpeechSynthesizer()) {
                    string text = Console.ReadLine();
                    speaker.SpeakStarted += (s,e) => Emit("ready","");
                    speaker.Speak(text);
                }
                return 0;
            }
            bool test = args[0] == "test";
            if (!test && args[0] != "listen") return 2;
            using (var stream = new MemoryStream())
            using (var engine = new SpeechRecognitionEngine(SpeechRecognitionEngine.InstalledRecognizers()[0]))
            using (var finished = new ManualResetEvent(false)) {
                engine.LoadGrammar(new DictationGrammar());
                if (test) {
                    using (var synth = new SpeechSynthesizer()) {
                        synth.SetOutputToWaveStream(stream);
                        synth.Speak("Show me the customer accounts.");
                        synth.SetOutputToNull();
                    }
                    stream.Position = 0;
                    engine.SetInputToWaveStream(stream);
                } else engine.SetInputToDefaultAudioDevice();
                bool heard = false;
                Exception problem = null;
                engine.SpeechHypothesized += (s,e) => Emit("partial", e.Result.Text);
                engine.SpeechRecognized += (s,e) => {
                    heard = true;
                    Emit("final", e.Result.Text);
                };
                engine.RecognizeCompleted += (s,e) => { problem = e.Error; finished.Set(); };
                engine.RecognizeAsync(RecognizeMode.Multiple);
                Emit("ready","");
                if (!finished.WaitOne(test ? 15000 : 60000)) engine.RecognizeAsyncCancel();
                if (problem != null) throw problem;
                if (!heard) { Emit("error","No speech detected. Check your microphone and try again."); return 1; }
            }
            return 0;
        } catch (Exception ex) {
            Emit("error", ex.Message);
            return 1;
        }
    }
}
