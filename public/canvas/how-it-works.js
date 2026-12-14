(async () => {
  const LABELS = { php: "Laravel PHP", rust: "Laravel Rust", go: "Laravel Go" };
  const buttons = document.querySelectorAll(".lang-toggle button");

  function compare(lang) {
    document.body.dataset.compare = lang;
    buttons.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.lang === lang)));
  }
  buttons.forEach((b) => b.addEventListener("click", () => compare(b.dataset.lang)));
  compare("go");

  try {
    const meta = await (await fetch("/api/meta", { headers: { accept: "application/json" } })).json();
    document.body.dataset.adapter = meta.adapter;
    document.getElementById("served-name").textContent = LABELS[meta.adapter] || meta.adapter;
    document.title = `How it works · ${LABELS[meta.adapter]} · Laravel Cloud`;
    if (meta.adapter === "rust") compare("rust");

    const nav = document.getElementById("switcher");
    for (const [key, label] of Object.entries(LABELS)) {
      const link = (meta.links && meta.links[key]) || "#";
      const a = document.createElement("a");
      a.href = link === "#" ? "#" : new URL("/how-it-works", new URL(link, location.href)).href;
      a.innerHTML = `<span class="swatch-dot ${key}"></span>${label}`;
      if (key === meta.adapter) a.setAttribute("aria-current", "true");
      nav.append(a);
    }
  } catch (err) {
    console.error(err);
    document.getElementById("served-name").textContent = "Backend unreachable";
  }
})();
