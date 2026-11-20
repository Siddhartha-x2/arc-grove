// Audio worklet: hands microphone samples (and a level for the orb) to the page.
// Runs only while the user holds push-to-talk; nothing is stored here.
class ArcRecorder extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) {
      let sum = 0;
      for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
      this.port.postMessage({ samples: ch.slice(0), rms: Math.sqrt(sum / ch.length) });
    }
    return true;
  }
}
registerProcessor("arc-recorder", ArcRecorder);
