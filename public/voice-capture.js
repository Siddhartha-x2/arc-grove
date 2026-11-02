// Runs only after the user's Record click and getUserMedia approval.
class GroveMicrophone extends AudioWorkletProcessor {
  process(inputs) {
    if (inputs[0]?.[0]) this.port.postMessage(inputs[0][0].slice());
    return true;
  }
}
registerProcessor('grove-microphone', GroveMicrophone);
