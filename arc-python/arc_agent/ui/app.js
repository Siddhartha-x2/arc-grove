// ARC window. Talks only to the local ARC service on this origin with a window
// session. All text from ARC, Grove or memory is inserted as text, never HTML.
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
};

const CLIENT = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random())).slice(0, 36);
const store = {
  get(k, d) { try { const v = localStorage.getItem("arc." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("arc." + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

const state = {
  token: null,
  sessionId: null,
  busy: false,
  speaking: false,
  recording: false,
  assistantState: null,
  speak: store.get("speak", true),
  voice: store.get("voice", ""),
  rate: store.get("rate", -1),
  cards: new Map(), // proposal id -> card element
  lastEvent: 0,
};

const STATE_TEXT = {
  idle: "Ready", wake: "Listening for “Hey Arc”", active: "In a conversation", listening: "Listening",
  recording: "Listening…", thinking: "Thinking…", processing: "Thinking…", speaking: "Speaking",
  muted: "Microphone muted", offline: "ARC is offline", error: "Something went wrong",
};

// ---------------------------------------------------------------- api
async function api(method, path, body, extra = {}) {
  const headers = { Authorization: "Bearer " + state.token };
  let payload;
  if (body instanceof Blob) { headers["Content-Type"] = "audio/wav"; payload = body; }
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  let r;
  try {
    r = await fetch(path, { method, headers, body: payload, cache: "no-store", ...extra });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    setOrb("offline");
    throw new Error("ARC isn't reachable. Is it still running?");
  }
  if (r.status === 403 && path !== "/v1/ui/session") { lock("This window's session ended. Open ARC again from the tray."); throw new Error("locked"); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok && !data.reply) throw new Error(data.error || "ARC couldn't do that.");
  return data;
}

// ---------------------------------------------------------------- sign-in
async function signIn() {
  const code = new URLSearchParams(location.hash.slice(1)).get("code");
  history.replaceState(null, "", location.pathname); // never leave the code in the address bar
  if (code) {
    try {
      const r = await fetch("/v1/ui/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const data = await r.json();
      if (r.ok && data.token) sessionStorage.setItem("arc.token", data.token);
    } catch { /* fall through */ }
  }
  state.token = sessionStorage.getItem("arc.token");
  if (!state.token) return lock("Open ARC from the tray icon (right-click → Open ARC window) to sign this window in.");
  try {
    await api("GET", "/v1/health");
  } catch { return; }
  $("#gate").hidden = true;
  $("#app").hidden = false;
  start();
}

function lock(text) {
  sessionStorage.removeItem("arc.token");
  $("#gate-text").textContent = text;
  $("#app").hidden = true;
  $("#gate").hidden = false;
}

// ---------------------------------------------------------------- orb + status
function setOrb(s) {
  const orb = $("#orb");
  orb.dataset.state = s;
  $("#app").dataset.state = s;
  $("#state-text").textContent = STATE_TEXT[s] || s;
  document.documentElement.dataset.state = s; // state colours live on :root, so every element shares them
}
function refreshOrb() {
  if (state.recording) return setOrb("recording");
  if (state.speaking) return setOrb("speaking");
  if (state.busy) return setOrb("thinking");
  const a = state.assistantState;
  setOrb(a && !["idle"].includes(a) ? a : "idle");
}
function setLevel(v) {
  const lvl = Math.max(0, Math.min(1, v)).toFixed(3);
  document.documentElement.style.setProperty("--lvl", lvl);
}

function greet() {
  const h = new Date().getHours();
  $("#greeting").textContent = h < 5 ? "Up late?" : h < 12 ? "Good morning." : h < 17 ? "Good afternoon." : "Good evening.";
}

function toast(text, bad = false) {
  const t = el("div", "toast" + (bad ? " bad" : ""), text);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 4200);
}

// ---------------------------------------------------------------- chat
function scrollChat() { const c = $("#chat"); c.scrollTop = c.scrollHeight; }
function hideEmpty() { $("#empty").hidden = true; $("#app").classList.add("chatting"); }
function stamp(source) {
  const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return source === "voice" ? `${t} · spoken` : t;
}

function addUser(text, source) {
  hideEmpty();
  const m = el("div", "msg user");
  const b = el("div", "bubble", text);
  const wrap = el("div");
  wrap.append(b, el("span", "meta", stamp(source)));
  m.append(wrap);
  $("#chat").append(m);
  scrollChat();
}

function addTyping() {
  hideEmpty();
  const m = el("div", "msg arc typing");
  const b = el("div", "bubble");
  b.append(el("i"), el("i"), el("i"));
  m.append(el("div", "avatar"), b);
  $("#chat").append(m);
  scrollChat();
  return m;
}

const TOOL_LABEL = {
  "grove.create_task": "Grove · new task", "grove.reschedule_task": "Grove · reschedule", "grove.set_priority": "Grove · priority",
  "grove.complete_task": "Grove · complete", "grove.delete_task": "Grove · delete", "grove.schedule_block": "Grove Clock",
  "grove.remove_block": "Grove Clock · remove", "memory.remember": "Memory", "desktop.open_app": "Open app",
};

function diffOf(preview) {
  const d = el("div", "diff");
  const before = preview.before, after = preview.after;
  const fmt = (v) => {
    if (v === null || v === undefined) return "nothing";
    if (typeof v !== "object") return String(v);
    if ("s" in v && "e" in v) {
      const t = (h) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
      return `${v.title ? v.title + " " : ""}${t(v.s)}–${t(v.e)}`;
    }
    return Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(", ");
  };
  if (after !== undefined) {
    d.append(el("span", "from", fmt(before)), el("span", "", "→"), el("span", "to", fmt(after)));
    return d;
  }
  if (preview.create) { d.append(el("span", "to", fmt(preview.create))); return d; }
  if (preview.text) { d.append(el("span", "to", preview.text)); return d; }
  return null;
}

function proposalCard(p) {
  const card = el("div", "proposal");
  card.dataset.id = p.id;
  const kind = el("div", "kind", TOOL_LABEL[p.tool] || p.tool);
  card.append(kind, el("div", "summary", p.summary));
  const diff = p.preview ? diffOf(p.preview) : null;
  if (diff) card.append(diff);
  const actions = el("div", "actions");
  const yes = el("button", "primary", p.tool === "grove.delete_task" || p.tool === "grove.remove_block" ? "Approve change" : "Approve");
  const no = el("button", "ghost", "Reject");
  yes.type = no.type = "button";
  yes.addEventListener("click", () => decide(p.id, "confirm"));
  no.addEventListener("click", () => decide(p.id, "reject"));
  actions.append(yes, no, el("span", "badge " + (p.voice_ok ? "voice" : "screen"), p.voice_ok ? "You can also say “yes”" : "Approve here, not by voice"));
  card.append(actions);
  state.cards.set(p.id, card);
  return card;
}

function settleCard(id, decision, reply, receipt, failed) {
  const card = state.cards.get(id);
  if (!card || card.dataset.settled) return;
  card.dataset.settled = "1";
  card.classList.add(failed ? "failed" : decision === "confirm" ? "done" : "rejected");
  $(".kind", card).textContent = (failed ? "Not changed · " : decision === "confirm" ? "Done · " : "Rejected · ") + $(".kind", card).textContent;
  const actions = $(".actions", card);
  actions.replaceChildren();
  if (receipt && !failed) {
    const undo = el("button", "ghost", "Undo");
    undo.type = "button";
    undo.addEventListener("click", async () => {
      undo.disabled = true;
      try {
        const r = await api("POST", `/v1/undo/${receipt}`, {});
        toast(r.reply, !!r.failed);
        if (!r.failed) undo.replaceWith(el("span", "badge", "Undone"));
        else undo.disabled = false;
      } catch (e) { toast(e.message, true); undo.disabled = false; }
    });
    actions.append(undo);
  }
  card.append(el("div", "result", reply));
  loadPending();
}

function addArc(text, proposal, source) {
  hideEmpty();
  const m = el("div", "msg arc");
  const wrap = el("div");
  // With a card, the card says what will change; the bubble stays short.
  wrap.append(el("div", "bubble", proposal ? "Here's the change I'd make — review it below." : text));
  if (proposal) wrap.append(proposalCard(proposal));
  wrap.append(el("span", "meta", stamp(source)));
  m.append(el("div", "avatar"), wrap);
  $("#chat").append(m);
  scrollChat();
}

async function decide(id, decision) {
  const card = state.cards.get(id);
  $$("button", card).forEach((b) => (b.disabled = true));
  try {
    const r = await api("POST", `/v1/proposals/${id}/${decision}`, {});
    settleCard(id, decision, r.reply, r.receipt_id, r.failed);
    if (state.speak && decision === "confirm") speak(r.reply);
  } catch (e) {
    toast(e.message, true);
    $$("button", card).forEach((b) => (b.disabled = false));
  }
}

// ---------------------------------------------------------------- send
async function send(text, source = "window") {
  text = text.trim();
  if (!text || state.busy) return;
  addUser(text, source);
  state.busy = true;
  refreshOrb();
  const typing = addTyping();
  try {
    const r = await api("POST", "/v1/message", { text, session_id: state.sessionId, client: CLIENT, source });
    state.sessionId = r.session_id || state.sessionId;
    typing.remove();
    addArc(r.reply || r.error || "…", r.proposal, "window");
    if (r.proposal) loadPending();
    state.busy = false;
    refreshOrb();
    if (state.speak && r.reply) {
      const spoken = r.proposal ? `${r.proposal.summary} ${r.proposal.voice_ok ? "Approve it here or say yes." : "Please approve it on screen."}` : r.reply;
      speak(spoken);
    }
  } catch (e) {
    typing.remove();
    state.busy = false;
    refreshOrb();
    if (e.message !== "locked") toast(e.message, true);
  }
}

async function speak(text) {
  if (!text) return;
  try {
    await api("POST", "/v1/voice/speak", { text: text.slice(0, 1500), ...(state.voice ? { voice: state.voice } : {}), rate: Number(state.rate) });
  } catch { /* the reply is on screen anyway */ }
}

// ---------------------------------------------------------------- microphone (push to talk in this window)
const rec = { ctx: null, stream: null, node: null, chunks: [], rate: 16000, started: 0, timer: null };

async function startRecording() {
  if (state.recording || state.busy) return;
  if (state.speaking) api("POST", "/v1/voice/stop", {}).catch(() => {});
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    return toast("Microphone permission was denied. You can still type.", true);
  }
  try {
    rec.ctx = new AudioContext({ sampleRate: 16000 });
  } catch {
    rec.ctx = new AudioContext();
  }
  rec.rate = rec.ctx.sampleRate;
  await rec.ctx.audioWorklet.addModule("/ui/recorder.js");
  const src = rec.ctx.createMediaStreamSource(rec.stream);
  rec.node = new AudioWorkletNode(rec.ctx, "arc-recorder");
  rec.chunks = [];
  rec.node.port.onmessage = (e) => {
    rec.chunks.push(e.data.samples);
    setLevel(Math.min(1, e.data.rms * 9));
  };
  src.connect(rec.node);
  state.recording = true;
  rec.started = performance.now();
  $("#mic").classList.add("on");
  refreshOrb();
  rec.timer = setTimeout(() => stopRecording(true), 30000);
}

async function stopRecording(send_ = true) {
  if (!state.recording) return;
  state.recording = false;
  clearTimeout(rec.timer);
  $("#mic").classList.remove("on");
  setLevel(0);
  rec.stream.getTracks().forEach((t) => t.stop());
  await rec.ctx.close();
  refreshOrb();
  const ms = performance.now() - rec.started;
  if (!send_) return;
  if (ms < 350) return toast("Hold to talk — keep holding while you speak.");
  const wav = toWav(rec.chunks, rec.rate);
  rec.chunks = [];
  state.busy = true;
  refreshOrb();
  try {
    const heard = await api("POST", "/v1/voice/transcribe", wav);
    state.busy = false;
    if (heard.error || !heard.text) { refreshOrb(); return toast(heard.error || "I didn't catch that.", true); }
    send(heard.text, "voice");
  } catch (e) {
    state.busy = false;
    refreshOrb();
    if (e.message !== "locked") toast(e.message, true);
  }
}

function toWav(chunks, rate) {
  let len = chunks.reduce((n, c) => n + c.length, 0);
  let data = new Float32Array(len);
  let o = 0;
  for (const c of chunks) { data.set(c, o); o += c.length; }
  if (rate !== 16000) { // linear resample to 16 kHz
    const out = new Float32Array(Math.floor(len * 16000 / rate));
    for (let i = 0; i < out.length; i++) {
      const x = i * rate / 16000, j = Math.floor(x), f = x - j;
      out[i] = data[j] * (1 - f) + (data[j + 1] || 0) * f;
    }
    data = out;
    len = out.length;
  }
  const buf = new ArrayBuffer(44 + len * 2);
  const v = new DataView(buf);
  const w = (o2, s) => [...s].forEach((ch, i) => v.setUint8(o2 + i, ch.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + len * 2, true); w(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 0x7fff, true);
  return new Blob([buf], { type: "audio/wav" });
}

// ---------------------------------------------------------------- live events (voice assistant, other windows)
async function events() {
  for (;;) {
    try {
      const r = await api("GET", `/v1/events?after=${state.lastEvent}&wait=20`);
      for (const ev of r.events) {
        state.lastEvent = Math.max(state.lastEvent, ev.id);
        handleEvent(ev);
      }
      if (!r.events.length) state.lastEvent = Math.max(state.lastEvent, r.last);
    } catch (e) {
      if (e.message === "locked") return;
      await new Promise((res) => setTimeout(res, 3000));
    }
  }
}

function handleEvent(ev) {
  if (ev.client === CLIENT) return; // our own turns are already on screen
  if (ev.type === "user") addUser(ev.text, ev.source);
  else if (ev.type === "arc") { addArc(ev.reply, ev.proposal, ev.source); if (ev.proposal) loadPending(); }
  else if (ev.type === "decision") settleCard(ev.proposal_id, ev.decision, ev.reply, ev.receipt_id, ev.failed);
  else if (ev.type === "speaking") { state.speaking = !!ev.on; $("#stop").hidden = !ev.on; refreshOrb(); }
  else if (ev.type === "state") { state.assistantState = ev.state; refreshOrb(); }
}

// ---------------------------------------------------------------- panels
function stateClass(s) {
  if (["connected", "ready"].includes(s)) return "ok";
  if (["not-connected", "not-authorized", "unloaded"].includes(s)) return "";
  if (["rate-limited", "conflict"].includes(s)) return "warn";
  return "bad";
}
const CONN = {
  grove: ["Grove", "Tasks, Clock and focus"],
  "google-calendar": ["Google Calendar", "Read-only events"],
  files: ["Files", "Folders you shared, read-only"],
  github: ["GitHub", "Commits and pull requests"],
  desktop: ["Apps", "Allowlisted Windows apps"],
};

async function loadStatus() {
  let st;
  try { st = await api("GET", "/v1/status"); } catch { return; }
  const pills = $("#pills");
  pills.replaceChildren();
  const pill = (label, s) => { const p = el("span", "pill " + stateClass(s)); p.append(el("i"), document.createTextNode(label)); pills.append(p); };
  pill(st.model.state === "ready" ? (st.model.name || "Local model") : "Model " + st.model.state, st.model.state);
  for (const [k, [name]] of Object.entries(CONN)) {
    const s = (st.connectors[k] || {}).state || "not-connected";
    if (s === "connected" || k === "grove") pill(name, s);
  }
  const model = $("#model-row");
  model.replaceChildren();
  const info = el("div");
  info.append(el("div", "name", st.model.name || "Qwen3.5 9B"), el("div", "desc", "LM Studio on this PC · 127.0.0.1:1235"));
  model.append(info, el("span", "state " + stateClass(st.model.state), st.model.state));
  const list = $("#conn-list");
  list.replaceChildren();
  for (const [k, [name, desc]] of Object.entries(CONN)) {
    const c = st.connectors[k] || { state: "not-connected" };
    const li = el("li", "conn");
    const left = el("div");
    left.append(el("div", "name", name), el("div", "desc", c.message || desc));
    li.append(left, el("span", "state " + stateClass(c.state), c.state.replace(/-/g, " ")));
    list.append(li);
  }
  renderPending(st.pending || []);
}

async function loadPending() {
  try { const st = await api("GET", "/v1/status"); renderPending(st.pending || []); } catch { /* ignore */ }
}
function renderPending(items) {
  $("#pending-count").textContent = items.length;
  const list = $("#pending-list");
  list.replaceChildren();
  if (!items.length) return list.append(el("li", "muted", "Nothing needs approval."));
  for (const p of items) {
    const li = el("li");
    li.append(el("div", "", p.summary));
    const row = el("div", "actions");
    row.style.marginTop = "8px";
    const yes = el("button", "primary", "Approve"), no = el("button", "ghost", "Reject");
    yes.type = no.type = "button";
    yes.onclick = async () => {
      const r = await api("POST", `/v1/proposals/${p.id}/confirm`, {}).catch((e) => ({ reply: e.message, failed: true }));
      settleCard(p.id, "confirm", r.reply, r.receipt_id, r.failed);
      toast(r.reply, !!r.failed);
      loadPending();
    };
    no.onclick = async () => {
      const r = await api("POST", `/v1/proposals/${p.id}/reject`, {}).catch((e) => ({ reply: e.message }));
      settleCard(p.id, "reject", r.reply);
      loadPending();
    };
    row.append(yes, no);
    li.append(row);
    list.append(li);
  }
}

async function loadMemory() {
  let r;
  try { r = await api("GET", "/v1/memory"); } catch { return; }
  const q = $("#mem-search").value.trim().toLowerCase();
  const items = r.records.filter((m) => !q || m.text.toLowerCase().includes(q) || m.kind.includes(q));
  $("#mem-count").textContent = r.records.length;
  const list = $("#mem-list");
  list.replaceChildren();
  if (!items.length) return list.append(el("li", "muted", r.records.length ? "No memory matches." : "ARC doesn't remember anything yet."));
  for (const m of items.slice().reverse()) {
    const li = el("li");
    const k = el("div", "kind", m.kind);
    if (!m.share) k.append(el("span", "private", "· private"));
    const del = el("button", "danger", "Forget");
    del.type = "button";
    del.onclick = async () => {
      if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "Sure?"; setTimeout(() => { del.dataset.armed = ""; del.textContent = "Forget"; }, 3000); return; }
      await api("DELETE", `/v1/memory/${m.id}`, {});
      toast("Forgotten.");
      loadMemory();
    };
    li.append(k, del, el("div", "", m.text));
    list.append(li);
  }
}

const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fromTime = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

async function loadSettings() {
  $("#set-speak").checked = state.speak;
  $("#set-rate").value = state.rate;
  $("#rate-out").textContent = state.rate;
  try {
    const p = await api("GET", "/v1/settings");
    $("#set-tz").value = p.time_zone;
    $("#set-start").value = toTime(p.day_start);
    $("#set-end").value = toTime(Math.min(p.day_end, 1439));
    $("#set-focus").value = p.focus_minutes;
    $("#set-brief-on").checked = p.briefing_time !== null;
    $("#set-brief").value = p.briefing_time !== null ? toTime(p.briefing_time) : "08:00";
    $("#set-brief").disabled = p.briefing_time === null;
  } catch { /* ignore */ }
  try {
    const v = await api("GET", "/v1/voice/voices");
    const sel = $("#set-voice");
    sel.replaceChildren(el("option", "", "Default voice"));
    sel.firstChild.value = "";
    for (const name of v.voices) { const o = el("option", "", name.replace(/^Microsoft /, "").replace(/ Desktop$/, "")); o.value = name; sel.append(o); }
    sel.value = state.voice;
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------- wiring
function start() {
  greet();
  refreshOrb();
  setSpeakToggle();
  loadStatus();
  loadSettings();
  // Show this ARC run's recent conversation (kept in ARC's memory only), then follow live.
  api("GET", "/v1/events?after=0").then((r) => {
    for (const ev of r.events) if (["user", "arc", "decision", "undo"].includes(ev.type)) handleEvent(ev);
    state.lastEvent = r.last;
    events();
  }).catch(() => {});
  setInterval(loadStatus, 30000);
}

function setSpeakToggle() {
  $("#speak-toggle").setAttribute("aria-pressed", String(state.speak));
  $("#set-speak").checked = state.speak;
}

function wire() {
  const input = $("#input");
  const grow = () => { input.style.height = "auto"; input.style.height = Math.min(160, input.scrollHeight) + "px"; $("#send").disabled = !input.value.trim(); };
  input.addEventListener("input", grow);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#composer").requestSubmit(); }
  });
  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const t = input.value;
    input.value = "";
    grow();
    send(t);
  });
  $$(".chip").forEach((c) => c.addEventListener("click", () => {
    const say = c.dataset.say;
    if (say.endsWith(" ")) { input.value = say; grow(); input.focus(); return; }
    send(say);
  }));

  // push to talk: orb, mic button, or hold Space
  for (const target of [$("#orb"), $("#mic")]) {
    target.addEventListener("pointerdown", (e) => { e.preventDefault(); target.setPointerCapture?.(e.pointerId); startRecording(); });
    target.addEventListener("pointerup", () => stopRecording(true));
    target.addEventListener("pointercancel", () => stopRecording(false));
  }
  document.addEventListener("keydown", (e) => {
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
    if (e.code === "Space" && !typing && !e.repeat) { e.preventDefault(); startRecording(); }
    if (e.key === "Escape") {
      if (state.recording) stopRecording(false);
      else api("POST", "/v1/voice/stop", {}).catch(() => {});
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.focus(); }
  });
  document.addEventListener("keyup", (e) => {
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
    if (e.code === "Space" && !typing) { e.preventDefault(); stopRecording(true); }
  });
  $("#stop").addEventListener("click", () => api("POST", "/v1/voice/stop", {}).catch(() => {}));

  $("#speak-toggle").addEventListener("click", () => { state.speak = !state.speak; store.set("speak", state.speak); setSpeakToggle(); toast(state.speak ? "ARC will speak replies." : "Replies are text only."); });
  $("#panel-toggle").addEventListener("click", () => {
    const hidden = $("#app").classList.toggle("panel-hidden");
    $("#panel-toggle").setAttribute("aria-expanded", String(!hidden));
  });
  if (window.innerWidth < 920) { $("#app").classList.add("panel-hidden"); $("#panel-toggle").setAttribute("aria-expanded", "false"); }

  $$(".tab").forEach((t) => t.addEventListener("click", () => {
    $$(".tab").forEach((x) => x.setAttribute("aria-selected", String(x === t)));
    $$(".tabpanel").forEach((p) => (p.hidden = p.dataset.panel !== t.dataset.tab));
    if (t.dataset.tab === "memory") loadMemory();
    if (t.dataset.tab === "connections") loadStatus();
    if (t.dataset.tab === "settings") loadSettings();
  }));
  $("#refresh-conn").addEventListener("click", loadStatus);
  $("#mem-search").addEventListener("input", loadMemory);

  $("#brief-btn").addEventListener("click", async () => {
    const b = $("#brief-btn");
    b.disabled = true;
    b.textContent = "Thinking…";
    try {
      const r = await api("POST", "/v1/message", { text: "/today", session_id: state.sessionId, client: CLIENT, source: "window" });
      $("#brief-text").textContent = r.reply;
      if (r.proposal) { addArc(r.reply, r.proposal, "window"); loadPending(); }
      if (state.speak) speak(r.reply.replace(/ I can add it to your Grove Clock: confirm or reject\.$/, ""));
    } catch (e) { toast(e.message, true); }
    b.disabled = false;
    b.textContent = "Brief me";
  });

  $("#set-speak").addEventListener("change", (e) => { state.speak = e.target.checked; store.set("speak", state.speak); setSpeakToggle(); });
  $("#set-voice").addEventListener("change", (e) => { state.voice = e.target.value; store.set("voice", state.voice); });
  $("#set-rate").addEventListener("input", (e) => { state.rate = Number(e.target.value); $("#rate-out").textContent = state.rate; store.set("rate", state.rate); });
  $("#test-voice").addEventListener("click", () => speak("Hi, I'm ARC. This is how I sound."));
  $("#set-brief-on").addEventListener("change", (e) => { $("#set-brief").disabled = !e.target.checked; });
  $("#prefs-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("POST", "/v1/settings", {
        time_zone: $("#set-tz").value.trim(),
        day_start: fromTime($("#set-start").value),
        day_end: fromTime($("#set-end").value),
        focus_minutes: Number($("#set-focus").value),
        briefing_time: $("#set-brief-on").checked ? fromTime($("#set-brief").value) : null,
      });
      $("#prefs-saved").hidden = false;
      setTimeout(() => ($("#prefs-saved").hidden = true), 2000);
    } catch (err) { toast(err.message, true); }
  });
}

document.addEventListener("DOMContentLoaded", () => { wire(); signIn(); });
