// ARC voice session: push-to-talk → local transcription → ARC → spoken reply.
// One press starts recording, the next stops it; a press while ARC is speaking
// interrupts it. The microphone is open only while recording, and can be turned
// off entirely. Proposed changes are confirmed or rejected by key (y/n), never
// by voice, so a misheard word can't change your data.
export function createVoiceSession({ api, recorder, io, speak = true }) {
  let state = 'idle',
    muted = false,
    recording = null,
    pending = null,
    conversationId = undefined,
    busy = Promise.resolve();
  const set = (s) => {
    state = s;
    io.status(s);
  };
  const say = async (text) => {
    if (!speak || !text) return;
    set('speaking');
    const r = await api.speak(text).catch(() => ({ state: 'error' }));
    if (r.state === 'error') io.show('(Could not speak; the reply is shown above.)');
    if (state === 'speaking') set(pending ? 'awaiting-confirm' : 'idle');
  };
  async function finishRecording() {
    const current = recording;
    recording = null;
    set('transcribing');
    current.stop();
    let wav;
    try {
      wav = await current.result;
    } catch (e) {
      io.show(`Recording failed: ${e.message}`);
      return set('idle');
    }
    const heard = await api.transcribe(wav);
    if (heard.error || !heard.text) {
      io.show(heard.error || 'I didn’t catch that. Press again to retry.');
      return set('idle');
    }
    io.show(`You: ${heard.text}`);
    set('thinking');
    const reply = await api.message(heard.text, conversationId);
    conversationId = reply.conversationId ?? conversationId;
    io.show(`ARC: ${reply.reply}`);
    if (reply.proposal) {
      pending = reply.proposal;
      io.show(`Proposal: ${reply.proposal.summary} Press y to confirm or n to reject.`);
    }
    await say(reply.reply);
    if (state !== 'speaking') set(pending ? 'awaiting-confirm' : 'idle');
  }
  return {
    get state() {
      return state;
    },
    get muted() {
      return muted;
    },
    // The push-to-talk action (Enter/Space in the console or Ctrl+Alt+Space).
    press() {
      if (state === 'speaking') {
        void api.stop();
        return set(pending ? 'awaiting-confirm' : 'idle');
      }
      if (state === 'recording') {
        busy = finishRecording().catch((e) => {
          io.show(`ARC voice error: ${e.message}`);
          set('idle');
        });
        return busy;
      }
      if (state !== 'idle' && state !== 'awaiting-confirm') return;
      if (muted) return io.show('Microphone is off. Press m to turn it on.');
      recording = recorder.start({ onStarted: () => io.show('● Listening… press again to stop (30 s max).') });
      set('recording');
    },
    async key(k) {
      if (k === 'm') {
        muted = !muted;
        if (muted && recording) {
          recording.cancel();
          recording = null;
          set(pending ? 'awaiting-confirm' : 'idle');
        }
        return io.show(muted ? 'Microphone off.' : 'Microphone on.');
      }
      if ((k === 'y' || k === 'n') && pending && state === 'awaiting-confirm') {
        const p = pending;
        pending = null;
        const r = k === 'y' ? await api.confirm(p.id) : await api.reject(p.id);
        io.show(`ARC: ${r.reply}`);
        set('idle');
        await say(r.reply);
      }
    },
    idle: () => busy,
    close() {
      recording?.cancel();
      recording = null;
      void api.stop?.();
    },
  };
}
// HTTP client for a running ARC service (control token from the ARC profile).
export function arcApi({ port, token, fetchImpl = fetch }) {
  const base = `http://127.0.0.1:${port}`;
  const headers = { Authorization: `Bearer ${token}` };
  const json = async (method, route, body) =>
    (await fetchImpl(base + route, {
      method,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })).json();
  return {
    transcribe: async (wav) =>
      (await fetchImpl(base + '/v1/voice/transcribe', { method: 'POST', headers: { ...headers, 'Content-Type': 'audio/wav' }, body: wav })).json(),
    message: (text, conversationId) => json('POST', '/v1/message', { text, conversationId }),
    speak: (text) => json('POST', '/v1/voice/speak', { text }),
    stop: () => json('POST', '/v1/voice/stop', {}),
    confirm: (id) => json('POST', `/v1/proposals/${id}/confirm`),
    reject: (id) => json('POST', `/v1/proposals/${id}/reject`),
  };
}
