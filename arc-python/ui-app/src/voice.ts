// In-window push-to-talk: the microphone is open only while the user holds to
// talk. Audio stays in memory and becomes a 16 kHz mono WAV for ARC.

export type Recording = { stop: () => Promise<Blob | null>; cancel: () => void };

export async function startRecording(onLevel: (v: number) => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  let ctx: AudioContext;
  try {
    ctx = new AudioContext({ sampleRate: 16000 });
  } catch {
    ctx = new AudioContext();
  }
  await ctx.audioWorklet.addModule("/ui/recorder.js");
  const node = new AudioWorkletNode(ctx, "arc-recorder");
  const chunks: Float32Array[] = [];
  node.port.onmessage = (e) => {
    chunks.push(e.data.samples);
    onLevel(Math.min(1, e.data.rms * 9));
  };
  ctx.createMediaStreamSource(stream).connect(node);
  const started = performance.now();
  const close = async () => {
    stream.getTracks().forEach((t) => t.stop());
    onLevel(0);
    await ctx.close();
  };
  return {
    async stop() {
      await close();
      if (performance.now() - started < 350) return null;
      return toWav(chunks, ctx.sampleRate);
    },
    cancel() {
      void close();
    },
  };
}

function toWav(chunks: Float32Array[], rate: number): Blob {
  let len = chunks.reduce((n, c) => n + c.length, 0);
  let data = new Float32Array(len);
  let o = 0;
  for (const c of chunks) {
    data.set(c, o);
    o += c.length;
  }
  if (rate !== 16000) {
    const out = new Float32Array(Math.floor((len * 16000) / rate));
    for (let i = 0; i < out.length; i++) {
      const x = (i * rate) / 16000;
      const j = Math.floor(x);
      const f = x - j;
      out[i] = data[j] * (1 - f) + (data[j + 1] || 0) * f;
    }
    data = out;
    len = out.length;
  }
  const buf = new ArrayBuffer(44 + len * 2);
  const v = new DataView(buf);
  const w = (p: number, s: string) => [...s].forEach((ch, i) => v.setUint8(p + i, ch.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + len * 2, true);
  w(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 0x7fff, true);
  return new Blob([buf], { type: "audio/wav" });
}
