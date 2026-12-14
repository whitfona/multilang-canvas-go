(() => {
  const ADAPTERS = {
    php: { label: "Laravel PHP", color: "#f53003" },
    rust: { label: "Laravel Rust", color: "#b7410e" },
    go: { label: "Laravel Go", color: "#00add8" },
  };
  const COLORS = ["#11181c", "#f53003", "#ff8a00", "#ffd60a", "#30a46c", "#00add8", "#3e63dd", "#8e4ec6", "#e93d82", "#ffffff"];
  const STROKE_TTL_MS = 10000;
  const STROKE_FADE_MS = 4000;
  const CURSOR_TTL_MS = 8000;
  const PRESENCE_TTL_MS = 12000;
  const HEARTBEAT_MS = 4000;
  const W = 1600;
  const H = 1000;

  const clientId = (crypto.randomUUID && crypto.randomUUID()) || String(Math.random()).slice(2);
  const canvas = document.getElementById("canvas");
  const ctx = canvas.getContext("2d");
  const strokes = new Map();
  const cursors = new Map();
  const presence = new Map();
  const state = { brush: "round", color: COLORS[0], width: 8, drawing: null, meta: null };

  const $ = (id) => document.getElementById(id);

  async function api(path, options = {}) {
    const started = performance.now();
    const res = await fetch(path, {
      ...options,
      headers: { accept: "application/json", "content-type": "application/json", ...(options.headers || {}) },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${path} returned ${res.status}`);
    renderTelemetry(path, Math.round(performance.now() - started), res.headers.get("x-served-by"));
    return body;
  }

  function renderMeta(meta) {
    const adapter = ADAPTERS[meta.adapter] || { label: meta.adapter };
    document.body.dataset.adapter = meta.adapter;
    document.title = `${adapter.label} · Canvas · Laravel Cloud`;
    $("served-name").textContent = adapter.label;
    $("served-meta").textContent = [meta.framework, meta.runtime].filter(Boolean).join(" · ");
    $("watermark").textContent = `Served by ${adapter.label}`;

    const nav = $("switcher");
    nav.innerHTML = "";
    for (const [key, info] of Object.entries(ADAPTERS)) {
      const a = document.createElement("a");
      a.href = (meta.links && meta.links[key]) || "#";
      a.innerHTML = `<span class="swatch-dot ${key}"></span>${info.label}`;
      if (key === meta.adapter) a.setAttribute("aria-current", "true");
      nav.append(a);
    }
  }

  function renderTelemetry(path, ms, servedBy) {
    const meta = state.meta || {};
    const rows = [
      ["Endpoint", path],
      ["Round trip", `${ms} ms`],
      ["Served by", servedBy || meta.adapter || "?"],
      ["Instance", meta.instance || "?"],
      ["Region", meta.region || "?"],
    ];
    $("telemetry").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(String(v))}</dd>`).join("");
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  function renderPresence() {
    const counts = { php: 0, rust: 0, go: 0 };
    const now = Date.now();
    for (const p of presence.values()) if (now - p.seen < PRESENCE_TTL_MS && counts[p.adapter] !== undefined) counts[p.adapter]++;
    if (state.meta && counts[state.meta.adapter] !== undefined) counts[state.meta.adapter]++;
    $("presence").innerHTML = Object.entries(ADAPTERS)
      .map(([key, info]) => `<li class="${state.meta && state.meta.adapter === key ? "self" : ""}"><span class="swatch-dot ${key}"></span>${info.label}<strong>${counts[key]}</strong></li>`)
      .join("");
  }

  function setConnection(status, text) {
    const el = $("connection");
    el.className = `connection ${status}`;
    el.lastElementChild.textContent = text;
  }

  // Drawing

  function drawStroke(s, alpha = 1) {
    if (!s.points || s.points.length === 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineCap = s.brush === "pixel" ? "square" : "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = s.width;

    if (s.brush === "spray") {
      let seed = hash(s.id);
      for (const [x, y] of s.points) {
        for (let i = 0; i < 12; i++) {
          seed = (seed * 9301 + 49297) % 233280;
          const a = (seed / 233280) * Math.PI * 2;
          seed = (seed * 9301 + 49297) % 233280;
          const r = (seed / 233280) * s.width;
          ctx.fillRect(x + Math.cos(a) * r, y + Math.sin(a) * r, 1.5, 1.5);
        }
      }
    } else if (s.brush === "pixel") {
      const size = Math.max(4, s.width);
      for (const [x, y] of s.points) ctx.fillRect(Math.round(x / size) * size, Math.round(y / size) * size, size, size);
    } else {
      if (s.brush === "marker") ctx.globalAlpha = alpha * 0.55;
      ctx.beginPath();
      ctx.moveTo(s.points[0][0], s.points[0][1]);
      for (const [x, y] of s.points.slice(1)) ctx.lineTo(x, y);
      if (s.points.length === 1) ctx.lineTo(s.points[0][0] + 0.1, s.points[0][1]);
      ctx.stroke();
    }

    if (s.adapter) {
      const [x, y] = s.points[s.points.length - 1];
      ctx.globalAlpha = alpha * 0.9;
      ctx.fillStyle = (ADAPTERS[s.adapter] || {}).color || "#687076";
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function hash(str) {
    let h = 7;
    for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 233280;
    return h;
  }

  function render() {
    ctx.clearRect(0, 0, W, H);
    const now = Date.now();
    for (const [id, s] of strokes) {
      const age = now - s.createdAtMs;
      if (age > STROKE_TTL_MS) {
        strokes.delete(id);
        continue;
      }
      drawStroke(s, Math.min(1, (STROKE_TTL_MS - age) / STROKE_FADE_MS));
    }
    if (state.drawing) drawStroke(state.drawing);
    requestAnimationFrame(render);
  }

  function addStroke(s) {
    s.createdAtMs = Date.parse(s.createdAt) || Date.now();
    strokes.set(s.id, s);
  }

  function point(e) {
    const r = canvas.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * W), Math.round(((e.clientY - r.top) / r.height) * H)];
  }

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    state.drawing = { id: `local-${Date.now()}`, brush: state.brush, color: state.color, width: state.width, points: [point(e)] };
  });

  canvas.addEventListener("pointermove", (e) => {
    const p = point(e);
    sendCursor(p);
    if (!state.drawing) return;
    const last = state.drawing.points[state.drawing.points.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3 && state.drawing.points.length < 400) state.drawing.points.push(p);
  });

  const finish = async () => {
    const s = state.drawing;
    state.drawing = null;
    if (!s) return;
    addStroke({ ...s, adapter: state.meta && state.meta.adapter, createdAt: new Date().toISOString() });
    try {
      const saved = await api("/api/strokes", {
        method: "POST",
        body: JSON.stringify({ clientId, brush: s.brush, color: s.color, width: s.width, points: s.points }),
      });
      strokes.delete(s.id);
      addStroke(saved.stroke);
    } catch (err) {
      console.error(err);
    }
  };
  $("clear").addEventListener("click", async () => {
    strokes.clear();
    try {
      await api("/api/strokes", { method: "DELETE", body: JSON.stringify({ clientId }) });
    } catch (err) {
      console.error(err);
    }
  });

  function onCleared(data) {
    if (data.clientId === clientId) return;
    strokes.clear();
    showBubble("", "Canvas cleared", `Someone on ${(ADAPTERS[data.adapter] || { label: data.adapter }).label} wiped the board.`, 3000);
  }

  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  canvas.addEventListener("pointerleave", () => sendCursor(null));

  let cursorTimer = null;
  let pendingCursor = null;
  function postCursor() {
    fetch("/api/cursors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId, x: pendingCursor ? pendingCursor[0] : null, y: pendingCursor ? pendingCursor[1] : null }),
    }).catch(() => {});
  }
  function sendCursor(p) {
    pendingCursor = p;
    if (cursorTimer) return;
    cursorTimer = setTimeout(() => {
      cursorTimer = null;
      postCursor();
    }, 120);
  }

  function onCursor(c) {
    if (c.clientId === clientId) return;
    // Every cursor message, including idle heartbeats with no position, counts as presence.
    presence.set(c.clientId, { adapter: c.adapter, seen: Date.now() });
    let entry = cursors.get(c.clientId);
    if (c.x === null || c.x === undefined) {
      if (entry) entry.el.remove();
      cursors.delete(c.clientId);
      renderPresence();
      return;
    }
    if (!entry) {
      const el = document.createElement("div");
      el.className = "remote-cursor";
      $("cursors").append(el);
      entry = { el };
      cursors.set(c.clientId, entry);
    }
    const info = ADAPTERS[c.adapter] || { label: c.adapter, color: "#687076" };
    entry.adapter = c.adapter;
    entry.seen = Date.now();
    entry.el.innerHTML = `<span class="tip" style="background:${info.color}"></span><span class="tag" style="background:${info.color}">${escapeHtml(info.label)}</span>`;
    entry.el.style.left = `${(c.x / W) * 100}%`;
    entry.el.style.top = `${(c.y / H) * 100}%`;
    renderPresence();
  }

  setInterval(() => {
    const now = Date.now();
    for (const [id, c] of cursors) if (now - c.seen > CURSOR_TTL_MS) { c.el.remove(); cursors.delete(id); }
    for (const [id, p] of presence) if (now - p.seen > PRESENCE_TTL_MS) presence.delete(id);
    renderPresence();
  }, 2000);

  // Ask the AI

  const guessIds = new Set();
  let bubbleTimer = null;

  function snapshot() {
    const out = document.createElement("canvas");
    out.width = 800;
    out.height = 500;
    const x = out.getContext("2d");
    x.fillStyle = "#ffffff";
    x.fillRect(0, 0, out.width, out.height);
    x.drawImage(canvas, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  }

  function showBubble(kind, who, what, ttl) {
    const bubble = $("ai-bubble");
    clearTimeout(bubbleTimer);
    bubble.className = `ai-bubble ${kind}`;
    bubble.innerHTML = `<span class="who">${escapeHtml(who)}</span><span class="what">${escapeHtml(what)}</span>`;
    bubble.hidden = false;
    if (ttl) bubbleTimer = setTimeout(() => (bubble.hidden = true), ttl);
  }

  function via(g) {
    return `${g.modelLabel} (${g.provider}) via ${(ADAPTERS[g.adapter] || { label: g.adapter }).label}`;
  }

  function onThinking(g) {
    if (g.clientId === clientId) return;
    showBubble("thinking", via(g), "Looking at the canvas…", 20000);
  }

  function onGuess(g) {
    if (guessIds.has(g.id)) return;
    guessIds.add(g.id);
    if (g.error) showBubble("error", via(g), g.error, 6000);
    else showBubble("", `${via(g)} · ${(g.ms / 1000).toFixed(1)}s`, g.guess, 9000);

    const list = $("guesses");
    list.querySelector(".empty")?.remove();
    const li = document.createElement("li");
    li.innerHTML = `<div class="meta"><span class="swatch-dot ${escapeHtml(g.adapter)}"></span>${escapeHtml(g.modelLabel)} · ${(g.ms / 1000).toFixed(1)}s</div>` +
      (g.error ? `<div class="err">${escapeHtml(g.error)}</div>` : `<div class="text">${escapeHtml(g.guess)}</div>`);
    list.prepend(li);
    while (list.children.length > 6) list.lastElementChild.remove();
  }

  function setupAi(ai) {
    if (!ai) return;
    $("ai-section").hidden = false;
    $("ai-model").innerHTML = ai.models
      .map((m) => `<optgroup label="${escapeHtml(m.provider)}"><option value="${escapeHtml(m.id)}" data-provider="${escapeHtml(m.provider)}">${escapeHtml(m.label)}</option></optgroup>`)
      .join("");
    if (!ai.enabled) {
      $("ai-ask").disabled = true;
      $("ai-note").textContent = "Attach the Model Gateway to this environment in Laravel Cloud, then redeploy, to turn this on.";
    }
  }

  $("ai-ask").addEventListener("click", async () => {
    const button = $("ai-ask");
    const select = $("ai-model");
    const model = select.options[select.selectedIndex];
    button.disabled = true;
    showBubble("thinking", `${model.textContent} (${model.dataset.provider}) via ${(ADAPTERS[state.meta.adapter] || {}).label}`, "Looking at the canvas…", 20000);
    try {
      const res = await fetch("/api/guesses", {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ clientId, model: model.value, image: snapshot() }),
      });
      const body = await res.json().catch(() => ({}));
      if (body.guess) onGuess(body.guess);
      else showBubble("error", "Model Gateway", body.message || `The request failed (${res.status}).`, 5000);
    } catch (err) {
      console.error(err);
      showBubble("error", "Model Gateway", "The request failed.", 5000);
    } finally {
      setTimeout(() => (button.disabled = false), 1500);
    }
  });

  // Toolbar

  for (const btn of document.querySelectorAll("#brushes button")) {
    btn.addEventListener("click", () => {
      state.brush = btn.dataset.brush;
      document.querySelectorAll("#brushes button").forEach((b) => b.classList.toggle("active", b === btn));
    });
  }
  const swatches = $("swatches");
  for (const color of COLORS) {
    const b = document.createElement("button");
    b.type = "button";
    b.style.background = color;
    b.title = color;
    if (color === state.color) b.classList.add("active");
    b.addEventListener("click", () => {
      state.color = color;
      swatches.querySelectorAll("button").forEach((x) => x.classList.toggle("active", x === b));
    });
    swatches.append(b);
  }
  $("width").addEventListener("input", (e) => {
    state.width = Number(e.target.value);
    $("width-value").textContent = e.target.value;
  });

  // Boot

  function connectRealtime(reverb) {
    if (!reverb || !reverb.key || !window.Pusher) {
      setConnection("down", "Realtime off, polling");
      setInterval(loadRecent, 3000);
      return;
    }
    const pusher = new Pusher(reverb.key, {
      wsHost: reverb.host,
      wsPort: reverb.port,
      wssPort: reverb.port,
      forceTLS: reverb.scheme === "https",
      enabledTransports: ["ws", "wss"],
      cluster: "mt1",
      disableStats: true,
    });
    pusher.connection.bind("state_change", ({ current }) => {
      if (current === "connected") setConnection("live", "Live over Reverb");
      else if (current === "unavailable" || current === "failed") setConnection("down", "Reverb unavailable");
      else setConnection("", current);
    });
    const channel = pusher.subscribe(reverb.channel);
    channel.bind("stroke.created", (data) => {
      if (data.clientId === clientId) return;
      addStroke(data);
    });
    channel.bind("cursor.moved", onCursor);
    channel.bind("canvas.cleared", onCleared);
    channel.bind("ai.thinking", onThinking);
    channel.bind("ai.guessed", onGuess);
  }

  async function loadRecent() {
    try {
      const data = await api("/api/strokes");
      for (const s of data.strokes) if (!strokes.has(s.id)) addStroke(s);
    } catch (err) {
      console.error(err);
    }
  }

  async function boot() {
    try {
      state.meta = await api("/api/meta");
      renderMeta(state.meta);
      setupAi(state.meta.ai);
      renderPresence();
      connectRealtime(state.meta.reverb);
      postCursor();
      setInterval(postCursor, HEARTBEAT_MS);
      await loadRecent();
    } catch (err) {
      console.error(err);
      $("served-name").textContent = "Backend unreachable";
      setConnection("down", "Offline");
    }
  }

  requestAnimationFrame(render);
  boot();
})();
