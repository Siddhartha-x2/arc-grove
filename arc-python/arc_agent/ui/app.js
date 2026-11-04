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
const icon = (id, cls) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  if (cls) s.setAttribute("class", cls);
  const u = document.createElementNS("http://www.w3.org/2000/svg", "use");
  u.setAttribute("href", "#" + id);
  s.append(u);
  return s;
};

const CLIENT = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random())).slice(0, 36);
const store = {
  get(k, d) { try { const v = localStorage.getItem("arc." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("arc." + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

const state = {
  token: null, sessionId: null, busy: false, working: false, speaking: false, recording: false,
  assistantState: null, online: true, timeZone: undefined,
  speak: store.get("speak", true), voice: store.get("voice", ""), rate: store.get("rate", -1),
  cards: new Map(), recent: [], lastEvent: 0, view: "chat",
};

const STATE_TEXT = {
  idle: "Ready", wake: "Listening for “Hey Arc”", active: "In a conversation", recording: "Hearing you",
  thinking: "Thinking", processing: "Thinking", working: "Working", speaking: "Speaking", muted: "Microphone muted",
  offline: "Offline", error: "Needs attention",
};
const STEP_OF = { recording: "listening", listening: "listening", active: "listening", wake: "listening", thinking: "thinking", processing: "thinking", working: "working", speaking: "speaking" };

// ---------------------------------------------------------------- api
async function api(method, path, body) {
  const headers = { Authorization: "Bearer " + state.token };
  let payload;
  if (body instanceof Blob) { headers["Content-Type"] = "audio/wav"; payload = body; }
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  let r;
  try {
    r = await fetch(path, { method, headers, body: payload, cache: "no-store" });
  } catch {
    setOnline(false);
    throw new Error("ARC isn't reachable. Is it still running?");
  }
  setOnline(true);
  if (r.status === 403) { lock("This window's session ended. Open ARC again from the tray."); throw new Error("locked"); }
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
  try { await api("GET", "/v1/health"); } catch { return; }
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

// ---------------------------------------------------------------- state visuals
function setOrb(s) {
  document.documentElement.dataset.state = s;
  const step = STEP_OF[s];
  $$("#steps li").forEach((li) => li.classList.toggle("on", li.dataset.step === step));
  $("#online-sub").textContent = state.online ? (STATE_TEXT[s] || s) + (state.assistantState === "wake" && s !== "wake" ? " · Hey Arc on" : "") : "Not reachable";
}
function refreshOrb() {
  if (!state.online) return setOrb("offline");
  if (state.recording) return setOrb("recording");
  if (state.working) return setOrb("working");
  if (state.speaking) return setOrb("speaking");
  if (state.busy) return setOrb("thinking");
  setOrb(state.assistantState || "idle");
}
function setOnline(on) {
  if (state.online === on) return;
  state.online = on;
  $("#online").classList.toggle("off", !on);
  $("#online-title").textContent = on ? "ARC Online" : "ARC Offline";
  refreshOrb();
}
function setLevel(v) { document.documentElement.style.setProperty("--lvl", Math.max(0, Math.min(1, v)).toFixed(3)); }
function toast(text, bad = false) {
  const t = el("div", "toast" + (bad ? " bad" : ""), text);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 4200);
}

// ---------------------------------------------------------------- clock + overview
function tick() {
  const now = new Date();
  const opts = state.timeZone ? { timeZone: state.timeZone } : {};
  const t = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", ...opts });
  const m = t.match(/^(.*?)\s?([AaPp][Mm])$/);
  const time = $("#clock-time");
  time.replaceChildren(document.createTextNode(m ? m[1] : t));
  if (m) time.append(el("small", "", m[2].toUpperCase()));
  const date = now.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric", ...opts });
  $("#clock-date").textContent = state.timeZone ? `${date} · ${state.timeZone === "Asia/Kolkata" ? "IST" : state.timeZone}` : date;
  const h = Number(now.toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false, ...opts }).slice(0, 2));
  const part = h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  $("#eyebrow").textContent = state.name ? `${part}, ${state.name}` : part;
}

const fmtMin = (m) => {
  const d = new Date(2000, 0, 1, Math.floor(m / 60), m % 60);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

async function loadOverview() {
  let o;
  try { o = await api("GET", "/v1/overview"); } catch { return; }
  state.name = o.name || "";
  state.timeZone = o.time_zone;
  tick();
  const initials = state.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  $("#initials").textContent = initials;
  $("#avatar-icon").style.display = initials ? "none" : "";
  // Next in Grove
  const n = o.next;
  if (n && n.kind === "block") {
    $("#next-label").textContent = "Next on your Grove Clock";
    $("#next-title").textContent = n.title;
    $("#next-time").textContent = `${fmtMin(n.start)} – ${fmtMin(n.end)}`;
  } else if (n && n.kind === "task") {
    $("#next-label").textContent = n.due < o.date ? "Overdue in Grove" : n.due === o.date ? "Due today in Grove" : "Next in Grove";
    $("#next-title").textContent = n.title;
    $("#next-time").textContent = `Due ${n.due} · ${n.priority} priority`;
  } else {
    $("#next-label").textContent = "Grove";
    $("#next-title").textContent = state.groveState === "connected" ? "Nothing scheduled" : "Not connected";
    $("#next-time").textContent = state.groveState === "connected" ? "Your Clock and tasks are clear." : "Connect Grove from the ARC command line.";
  }
  // Suggestions (from real data only)
  const sg = $("#suggest");
  sg.replaceChildren();
  const add = (iconId, text, run) => {
    const b = el("button", "sg");
    b.type = "button";
    b.append(icon(iconId), el("span", "", text), icon("i-chev"));
    b.addEventListener("click", run);
    sg.append(b);
  };
  if (o.pending) add("i-bolt", `Review ${o.pending} change${o.pending === 1 ? "" : "s"} waiting for you`, () => go("actions"));
  for (const d of o.due.slice(0, 2)) add("i-play", d.overdue ? `Catch up: ${d.title}` : `Start: ${d.title}`, () => send(`Help me get started on my task: ${d.title}`));
  add("i-cal", "Brief me on today", () => send("What's my plan today?"));
  if (sg.children.length < 3) add("i-target", "What should I focus on next?", () => send("What should I focus on next?"));
}

const SYSTEMS = [
  ["grove", "Grove", "i-leaf"], ["google-calendar", "Calendar", "i-cal"], ["github", "GitHub", "i-github"],
  ["files", "Files", "i-folder"], ["desktop", "Local System", "i-monitor"],
];
const DESC = {
  grove: "Tasks, Clock and focus through Grove's connector API.", "google-calendar": "Read-only events. Sign-in stays off until you approve it.",
  github: "Recent commits and pull requests of repositories you list.", files: "Small text files in folders you share, read-only.",
  desktop: "Opens apps from an allowlist, after you confirm.",
};
const stCls = (s) => (["connected", "ready"].includes(s) ? "ok" : ["rate-limited", "conflict", "unloaded"].includes(s) ? "warn" : ["not-connected", "not-authorized"].includes(s) ? "" : "bad");
const stText = (s) => ({ connected: "Connected", "not-connected": "Not connected", "not-authorized": "Not signed in", unavailable: "Unavailable", unauthorized: "Key rejected", "rate-limited": "Busy" }[s] || s.replace(/-/g, " "));

async function loadStatus() {
  let st;
  try { st = await api("GET", "/v1/status"); } catch { return; }
  state.groveState = (st.connectors.grove || {}).state;
  $("#model-name").textContent = st.model.state === "ready" ? (st.model.name || "Qwen") : stText(st.model.state);
  $("#clock-model").title = "LM Studio on this PC";
  const list = $("#systems");
  list.replaceChildren();
  for (const [key, name, ic] of SYSTEMS) {
    const s = (st.connectors[key] || { state: "not-connected" }).state;
    const li = el("li", "sys");
    li.append(icon(ic), el("span", "name", name), el("span", "st " + stCls(s), stText(s)));
    list.append(li);
  }
  renderPending(st.pending || []);
  if (state.view === "integrations") renderIntegrations(st);
}

// ---------------------------------------------------------------- chat
function scrollChat() { const c = $("#chat"); c.scrollTop = c.scrollHeight; }
function chatting() { $("#app").classList.add("chatting"); }
function stamp(source) {
  const t = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return source === "voice" ? `${t} · spoken` : t;
}
function addUser(text, source) {
  chatting();
  const m = el("div", "msg user");
  const w = el("div");
  w.append(el("div", "bubble", text), el("span", "meta", stamp(source)));
  m.append(w);
  $("#chat").append(m);
  scrollChat();
}
function avatar() { const a = el("div", "av"); a.append(icon("i-logo")); return a; }
function addTyping() {
  chatting();
  const m = el("div", "msg arc typing");
  const b = el("div", "bubble");
  b.append(el("i"), el("i"), el("i"));
  m.append(avatar(), b);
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
  const fmt = (v) => {
    if (v === null || v === undefined) return "nothing";
    if (typeof v !== "object") return String(v);
    if ("s" in v && "e" in v) return `${v.title ? v.title + " " : ""}${fmtMin(Math.round(v.s * 60))}–${fmtMin(Math.round(v.e * 60))}`;
    return Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(", ");
  };
  if (preview.after !== undefined) { d.append(el("span", "from", fmt(preview.before)), el("span", "", "→"), el("span", "to", fmt(preview.after))); return d; }
  if (preview.create) { d.append(el("span", "to", fmt(preview.create))); return d; }
  if (preview.remove) { d.append(el("span", "from", fmt(preview.remove))); return d; }
  if (preview.text) { d.append(el("span", "to", preview.text)); return d; }
  return null;
}
function proposalCard(p) {
  const card = el("div", "proposal");
  card.dataset.id = p.id;
  card.append(el("div", "kind", TOOL_LABEL[p.tool] || p.tool), el("div", "summary", p.summary));
  const diff = p.preview ? diffOf(p.preview) : null;
  if (diff) card.append(diff);
  const actions = el("div", "actions");
  const yes = el("button", "btn gold", "Approve"), no = el("button", "btn", "Reject");
  yes.type = no.type = "button";
  yes.addEventListener("click", () => decide(p.id, "confirm"));
  no.addEventListener("click", () => decide(p.id, "reject"));
  actions.append(yes, no);
  if (p.voice_ok !== undefined) actions.append(el("span", "badge" + (p.voice_ok ? " voice" : ""), p.voice_ok ? "Or just say “yes”" : "Approve here, not by voice"));
  card.append(actions);
  if (!state.cards.has(p.id)) state.cards.set(p.id, []);
  state.cards.get(p.id).push(card);
  return card;
}
function undoButton(receipt) {
  const undo = el("button", "btn", "Undo");
  undo.type = "button";
  undo.addEventListener("click", async () => {
    undo.disabled = true;
    try {
      const r = await api("POST", `/v1/undo/${receipt}`, {});
      toast(r.reply, !!r.failed);
      if (!r.failed) undo.replaceWith(el("span", "badge", "Undone")); else undo.disabled = false;
    } catch (e) { toast(e.message, true); undo.disabled = false; }
  });
  return undo;
}
function settleCard(id, decision, reply, receipt, failed) {
  for (const card of state.cards.get(id) || []) {
    if (card.dataset.settled) continue;
    card.dataset.settled = "1";
    card.classList.add(failed ? "failed" : decision === "confirm" ? "done" : "rejected");
    const k = $(".kind", card);
    k.textContent = (failed ? "Not changed · " : decision === "confirm" ? "Done · " : "Rejected · ") + k.textContent;
    const actions = $(".actions", card);
    actions.replaceChildren();
    if (receipt && !failed) actions.append(undoButton(receipt));
    card.append(el("div", "result", reply));
  }
  remember({ id, decision, reply, receipt, failed, summary: state.summaries?.[id] });
  loadStatus();
  loadOverview();
}
function remember(item) {
  if (state.recent.some((r) => r.id === item.id)) return;
  state.recent.unshift(item);
  state.recent = state.recent.slice(0, 20);
  if (state.view === "actions") renderRecent();
}
function addArc(text, proposal, source) {
  chatting();
  const m = el("div", "msg arc");
  const w = el("div");
  // When the reply only restates the card, keep the bubble short; otherwise (a briefing) show it all.
  const restates = proposal && text.startsWith(proposal.summary);
  w.append(el("div", "bubble", restates ? "Here's the change I'd make — review it below." : text.replace(/ I can add it to your Grove Clock: confirm or reject\.$/, "")));
  if (proposal) { (state.summaries ||= {})[proposal.id] = proposal.summary; w.append(proposalCard(proposal)); }
  w.append(el("span", "meta", stamp(source)));
  m.append(avatar(), w);
  $("#chat").append(m);
  scrollChat();
}
async function decide(id, decision) {
  const cards = state.cards.get(id) || [];
  cards.forEach((c) => $$("button", c).forEach((b) => (b.disabled = true)));
  if (decision === "confirm") { state.working = true; refreshOrb(); }
  try {
    const r = await api("POST", `/v1/proposals/${id}/${decision}`, {});
    settleCard(id, decision, r.reply, r.receipt_id, r.failed);
    if (state.speak && decision === "confirm") speak(r.reply);
  } catch (e) {
    toast(e.message, true);
    cards.forEach((c) => $$("button", c).forEach((b) => (b.disabled = false)));
  } finally {
    state.working = false;
    refreshOrb();
  }
}

// ---------------------------------------------------------------- send + speak
async function send(text, source = "window") {
  text = text.trim();
  if (!text || state.busy) return;
  if (state.view !== "chat") go("chat");
  addUser(text, source);
  state.busy = true;
  refreshOrb();
  const typing = addTyping();
  try {
    const r = await api("POST", "/v1/message", { text, session_id: state.sessionId, client: CLIENT, source });
    state.sessionId = r.session_id || state.sessionId;
    typing.remove();
    addArc(r.reply || r.error || "…", r.proposal, "window");
    if (r.proposal) loadStatus();
    state.busy = false;
    refreshOrb();
    if (state.speak && r.reply) speak(r.proposal ? `${r.proposal.summary} ${r.proposal.voice_ok ? "Approve it, or say yes." : "Please approve it on screen."}` : r.reply);
  } catch (e) {
    typing.remove();
    state.busy = false;
    refreshOrb();
    if (e.message !== "locked") toast(e.message, true);
  }
}
async function speak(text) {
  if (!text) return;
  try { await api("POST", "/v1/voice/speak", { text: text.slice(0, 1500), ...(state.voice ? { voice: state.voice } : {}), rate: Number(state.rate) }); } catch { /* text is on screen */ }
}

// ---------------------------------------------------------------- microphone (push to talk in this window)
const rec = { ctx: null, stream: null, node: null, chunks: [], rate: 16000, started: 0, timer: null };
async function startRecording() {
  if (state.recording || state.busy) return;
  if (state.speaking) api("POST", "/v1/voice/stop", {}).catch(() => {});
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch { return toast("Microphone permission was denied. You can still type.", true); }
  try { rec.ctx = new AudioContext({ sampleRate: 16000 }); } catch { rec.ctx = new AudioContext(); }
  rec.rate = rec.ctx.sampleRate;
  await rec.ctx.audioWorklet.addModule("/ui/recorder.js");
  const src = rec.ctx.createMediaStreamSource(rec.stream);
  rec.node = new AudioWorkletNode(rec.ctx, "arc-recorder");
  rec.chunks = [];
  rec.node.port.onmessage = (e) => { rec.chunks.push(e.data.samples); setLevel(Math.min(1, e.data.rms * 9)); };
  src.connect(rec.node);
  state.recording = true;
  rec.started = performance.now();
  $("#mic").classList.add("on");
  refreshOrb();
  rec.timer = setTimeout(() => stopRecording(true), 30000);
}
async function stopRecording(doSend = true) {
  if (!state.recording) return;
  state.recording = false;
  clearTimeout(rec.timer);
  $("#mic").classList.remove("on");
  setLevel(0);
  rec.stream.getTracks().forEach((t) => t.stop());
  await rec.ctx.close();
  refreshOrb();
  if (!doSend) return;
  if (performance.now() - rec.started < 350) return toast("Hold to talk — keep holding while you speak.");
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
  if (rate !== 16000) {
    const out = new Float32Array(Math.floor(len * 16000 / rate));
    for (let i = 0; i < out.length; i++) { const x = i * rate / 16000, j = Math.floor(x), f = x - j; out[i] = data[j] * (1 - f) + (data[j + 1] || 0) * f; }
    data = out; len = out.length;
  }
  const buf = new ArrayBuffer(44 + len * 2);
  const v = new DataView(buf);
  const w = (p, s) => [...s].forEach((ch, i) => v.setUint8(p + i, ch.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + len * 2, true); w(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 0x7fff, true);
  return new Blob([buf], { type: "audio/wav" });
}

// ---------------------------------------------------------------- live events
async function events() {
  for (;;) {
    try {
      const r = await api("GET", `/v1/events?after=${state.lastEvent}&wait=20`);
      for (const ev of r.events) { state.lastEvent = Math.max(state.lastEvent, ev.id); handleEvent(ev); }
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
  else if (ev.type === "arc") { addArc(ev.reply, ev.proposal, ev.source); if (ev.proposal) loadStatus(); }
  else if (ev.type === "decision") settleCard(ev.proposal_id, ev.decision, ev.reply, ev.receipt_id, ev.failed);
  else if (ev.type === "speaking") { state.speaking = !!ev.on; $("#stop").hidden = !ev.on; refreshOrb(); }
  else if (ev.type === "state") { state.assistantState = ev.state; refreshOrb(); }
}

// ---------------------------------------------------------------- views
function go(view) {
  state.view = view;
  $("#app").dataset.view = view;
  $$(".nav-item").forEach((b) => (b.dataset.go === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  $$(".view").forEach((s) => (s.hidden = s.dataset.view !== view));
  if (view === "memory") loadMemory();
  if (view === "actions") { loadStatus(); renderRecent(); }
  if (view === "integrations") loadStatus().then(() => api("GET", "/v1/status").then(renderIntegrations).catch(() => {}));
  if (view === "skills") loadSkills();
  if (view === "settings") loadSettings();
  if (view === "chat") $("#input").focus();
}

function renderPending(items) {
  const n = items.length;
  $("#nav-pending").hidden = !n;
  $("#nav-pending").textContent = n;
  $("#bell-dot").hidden = !n;
  const list = $("#pending-list");
  list.replaceChildren();
  if (!n) return list.append(el("div", "empty-note", "Nothing needs your approval."));
  for (const p of items) { (state.summaries ||= {})[p.id] = p.summary; list.append(proposalCard(p)); }
}
function renderRecent() {
  const list = $("#recent-list");
  list.replaceChildren();
  if (!state.recent.length) return list.append(el("div", "empty-note", "Approved and rejected changes from this session appear here."));
  for (const r of state.recent) {
    const card = el("div", "proposal " + (r.failed ? "failed" : r.decision === "confirm" ? "done" : "rejected"));
    card.append(el("div", "kind", r.failed ? "Not changed" : r.decision === "confirm" ? "Done" : "Rejected"), el("div", "summary", r.summary || r.reply));
    if (r.summary) card.append(el("div", "result", r.reply));
    if (r.receipt && !r.failed && r.decision === "confirm") { const a = el("div", "actions"); a.style.marginTop = "10px"; a.append(undoButton(r.receipt)); card.append(a); }
    list.append(card);
  }
}
function renderIntegrations(st) {
  const list = $("#int-list");
  list.replaceChildren();
  const add = (ic, name, desc, s) => {
    const c = el("div", "int");
    const body = el("div", "body");
    body.append(el("div", "name", name), el("div", "desc", desc));
    c.append(icon(ic), body, el("span", "pill " + stCls(s), stText(s)));
    list.append(c);
  };
  add("i-chip", st.model.name || "Local model", "Qwen through LM Studio on this PC (127.0.0.1:1235). Nothing leaves your laptop.", st.model.state);
  for (const [key, name, ic] of SYSTEMS) { const c = st.connectors[key] || { state: "not-connected" }; add(ic, name, c.message || DESC[key], c.state); }
}
async function loadSkills() {
  let r;
  try { r = await api("GET", "/v1/skills"); } catch { return; }
  const ICON = { arc: "i-spark", grove: "i-leaf", "google-calendar": "i-cal", github: "i-github", files: "i-folder", desktop: "i-monitor" };
  const NAME = { arc: "ARC", grove: "Grove", "google-calendar": "Calendar", github: "GitHub", files: "Files", desktop: "Apps" };
  const list = $("#skill-list");
  list.replaceChildren();
  for (const s of r.skills) {
    const c = el("div", "skill");
    const body = el("div", "body");
    const nice = s.name.split(".").pop().replace(/_/g, " ");
    body.append(el("div", "name", `${NAME[s.connector] || s.connector} · ${nice[0].toUpperCase() + nice.slice(1)}`), el("div", "desc", s.description));
    c.append(icon(ICON[s.connector] || "i-cube"), body, el("span", "pill " + (s.effect === "confirm" ? "gold" : ""), s.effect === "confirm" ? "Asks first" : "Reads"));
    list.append(c);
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
  if (!items.length) { const li = el("li", "empty-note", r.records.length ? "No memory matches." : "ARC doesn't remember anything yet."); list.append(li); return; }
  for (const m of items.slice().reverse()) {
    const li = el("li", "tile");
    const k = el("div", "kind", m.kind);
    if (!m.share) k.append(el("span", "private", "· private"));
    const foot = el("div", "foot");
    const del = el("button", "btn danger", "Forget");
    del.type = "button";
    del.onclick = async () => {
      if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "Sure?"; setTimeout(() => { del.dataset.armed = ""; del.textContent = "Forget"; }, 3000); return; }
      await api("DELETE", `/v1/memory/${m.id}`, {});
      toast("Forgotten.");
      loadMemory();
    };
    foot.append(el("span", "", (m.updated_at || "").slice(0, 10)), del);
    li.append(k, el("div", "", m.text), foot);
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
    $("#set-name").value = p.display_name || "";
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
    const def = el("option", "", "Default voice");
    def.value = "";
    sel.replaceChildren(def);
    for (const name of v.voices) { const o = el("option", "", name.replace(/^Microsoft /, "").replace(/ Desktop$/, "")); o.value = name; sel.append(o); }
    sel.value = state.voice;
  } catch { /* ignore */ }
}
async function savePrefs(changes, savedEl) {
  try {
    await api("POST", "/v1/settings", changes);
    savedEl.hidden = false;
    setTimeout(() => (savedEl.hidden = true), 2000);
    loadOverview();
  } catch (err) { toast(err.message, true); }
}

// ---------------------------------------------------------------- wiring
function setSpeakToggle() {
  $("#speak-toggle").setAttribute("aria-pressed", String(state.speak));
  $("#set-speak").checked = state.speak;
}
// The orb's silk ribbon: fine strands whose phase drifts across the band.
function buildRibbon() {
  const svg = $(".waves");
  const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
  g.setAttribute("class", "ribbon");
  const strands = 22;
  for (let i = 0; i < strands; i++) {
    const t = i / (strands - 1);
    const amp = 18 + 22 * Math.sin(t * Math.PI);
    const y = 112 + (t - 0.5) * 30;
    const ph = t * 1.4;
    let d = "";
    for (let x = -120; x <= 320; x += 8) {
      const yy = y + amp * Math.sin((x / 200) * Math.PI * 2 + ph) * (0.6 + 0.4 * Math.cos((x / 440) * Math.PI));
      d += (x === -120 ? "M" : "L") + x.toFixed(1) + " " + yy.toFixed(1);
    }
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    const warm = t < 0.55;
    p.setAttribute("stroke", warm ? `rgba(255, ${190 + Math.round(t * 60)}, ${110 + Math.round(t * 120)}, ${0.25 + 0.5 * Math.sin(t * Math.PI)})` : `rgba(200, 215, 235, ${0.18 + 0.4 * Math.sin(t * Math.PI)})`);
    g.append(p);
  }
  svg.prepend(g);
}

function start() {
  buildRibbon();
  refreshOrb();
  setSpeakToggle();
  tick();
  loadStatus().then(loadOverview);
  setInterval(tick, 15000);
  setInterval(() => { loadStatus(); loadOverview(); }, 45000);
  // This ARC run's recent conversation (kept in ARC's memory only), then live updates.
  api("GET", "/v1/events?after=0").then((r) => {
    for (const ev of r.events) if (["user", "arc", "decision", "undo"].includes(ev.type)) handleEvent(ev);
    state.lastEvent = r.last;
    events();
  }).catch(() => {});
}
function wire() {
  const input = $("#input");
  const grow = () => { input.style.height = "auto"; input.style.height = Math.min(140, input.scrollHeight) + "px"; $("#send").disabled = !input.value.trim(); };
  const fill = (text) => { if (state.view !== "chat") go("chat"); input.value = text; grow(); input.focus(); input.setSelectionRange(text.length, text.length); };
  input.addEventListener("input", grow);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#composer").requestSubmit(); } });
  $("#composer").addEventListener("submit", (e) => { e.preventDefault(); const t = input.value; input.value = ""; grow(); send(t); });

  const menu = $("#more-menu");
  const closeMenu = () => { menu.hidden = true; $("#more-btn").setAttribute("aria-expanded", "false"); };
  $("#more-btn").addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; $("#more-btn").setAttribute("aria-expanded", String(!menu.hidden)); });
  document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(); });
  $$("[data-say], [data-fill]").forEach((b) => b.addEventListener("click", () => {
    closeMenu();
    if (b.dataset.fill) fill(b.dataset.fill); else send(b.dataset.say);
  }));

  for (const target of [$("#orb"), $("#mic")]) {
    target.addEventListener("pointerdown", (e) => { e.preventDefault(); target.setPointerCapture?.(e.pointerId); startRecording(); });
    target.addEventListener("pointerup", () => stopRecording(true));
    target.addEventListener("pointercancel", () => stopRecording(false));
  }
  const typing = () => ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && !typing() && !e.repeat && state.view === "chat") { e.preventDefault(); startRecording(); }
    if (e.key === "Escape") { closeMenu(); if (state.recording) stopRecording(false); else api("POST", "/v1/voice/stop", {}).catch(() => {}); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); go("chat"); }
  });
  document.addEventListener("keyup", (e) => { if (e.code === "Space" && !typing()) { e.preventDefault(); stopRecording(true); } });
  $("#stop").addEventListener("click", () => api("POST", "/v1/voice/stop", {}).catch(() => {}));

  $$(".nav-item").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
  $("#bell").addEventListener("click", () => go("actions"));
  $("#avatar").addEventListener("click", () => go("settings"));
  $("#speak-toggle").addEventListener("click", () => { state.speak = !state.speak; store.set("speak", state.speak); setSpeakToggle(); toast(state.speak ? "ARC will speak replies." : "Replies are text only."); });
  $("#mem-search").addEventListener("input", loadMemory);

  $("#set-speak").addEventListener("change", (e) => { state.speak = e.target.checked; store.set("speak", state.speak); setSpeakToggle(); });
  $("#set-voice").addEventListener("change", (e) => { state.voice = e.target.value; store.set("voice", state.voice); });
  $("#set-rate").addEventListener("input", (e) => { state.rate = Number(e.target.value); $("#rate-out").textContent = state.rate; store.set("rate", state.rate); });
  $("#test-voice").addEventListener("click", () => speak(`Hi${state.name ? " " + state.name : ""}, I'm ARC. This is how I sound.`));
  $("#set-brief-on").addEventListener("change", (e) => { $("#set-brief").disabled = !e.target.checked; });
  $("#profile-form").addEventListener("submit", (e) => { e.preventDefault(); savePrefs({ display_name: $("#set-name").value.trim(), time_zone: $("#set-tz").value.trim() }, $("#profile-saved")); });
  $("#day-form").addEventListener("submit", (e) => {
    e.preventDefault();
    savePrefs({
      day_start: fromTime($("#set-start").value), day_end: fromTime($("#set-end").value), focus_minutes: Number($("#set-focus").value),
      briefing_time: $("#set-brief-on").checked ? fromTime($("#set-brief").value) : null,
    }, $("#day-saved"));
  });
}

document.addEventListener("DOMContentLoaded", () => { wire(); signIn(); });
