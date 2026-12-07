const api = typeof browser !== "undefined" ? browser : chrome;
const $ = (s) => document.querySelector(s);

let editingId = null; // series whose editor is open (kept open across re-renders)
let timesSeason = null; // season shown in the opening / next-episode rows (null = current one)
// per series and season, { [title id]: { [season]: seconds } }:
//   intro  = how far the skip key jumps (default 30)
//   nextAt = go to the next episode this long before the end (default 0 = off)
const DEFAULTS = { intro: 30, nextAt: 0 };
let times = { intro: {}, nextAt: {} };

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

// episode count is only shown if it belongs to the season currently set
// (older entries have no totalFor: the count was read on the season they were saved with)
const totalFor = (s) => s.totalFor ?? s.season;
const knownTotal = (s) => (s.totalEpisodes && totalFor(s) === s.season ? s.totalEpisodes : null);

const isMovie = (s) => s.type === "movie";

function metaText(s) {
  if (isMovie(s)) return "Movie" + (s.duration ? ` · ${s.duration}` : "");
  const total = knownTotal(s);
  return `Season ${s.season} · Episode ${s.episode || 1}` + (total ? ` of ${total}` : "");
}

const fmt = (sec) => {
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(x).padStart(2, "0")}`;
};

// saved time, only if it belongs to the season/episode currently set
function progressOf(s) {
  const p = s.progress;
  if (!p || !p.duration) return null;
  if (!isMovie(s) && (p.season !== s.season || p.episode !== s.episode)) return null;
  return p;
}

function fillProgress(node, s) {
  const p = progressOf(s);
  const el = node.querySelector(".prog");
  if (!p) return el.remove();
  el.querySelector("i").style.width = `${Math.min(100, (p.time / p.duration) * 100).toFixed(1)}%`;
  el.querySelector("span").textContent = p.done ? "Finished" : `${fmt(p.time)} / ${fmt(p.duration)}`;
  el.classList.toggle("done", !!p.done);
}

// cover, or an empty block if there is none (avoids the broken-image icon)
function setCover(img, url) {
  const fallback = () => {
    const d = document.createElement("div");
    d.className = img.className;
    img.replaceWith(d);
  };
  if (!url) return fallback();
  img.onerror = fallback;
  img.src = url;
}

// opens the page with #ycs-resume: the page then picks the episode, presses Play and jumps to the time
function open(s) {
  api.tabs.create({ url: s.url.replace(/#.*$/, "") + "#ycs-resume" });
  window.close();
}

async function getSeries() {
  return (await api.storage.local.get("series")).series || {};
}

async function update(id, patch) {
  const series = await getSeries();
  if (!series[id]) return;
  Object.assign(series[id], patch, { updatedAt: Date.now() });
  await forgetJump(id);
  await api.storage.local.set({ series });
}

async function forgetJump(id) {
  const { jumps = {} } = await api.storage.local.get("jumps");
  if (!jumps[id]) return;
  delete jumps[id];
  await api.storage.local.set({ jumps });
}

async function remove(id) {
  const series = await getSeries();
  delete series[id];
  if (editingId === id) editingId = null;
  await forgetJump(id);
  await api.storage.local.set({ series });
}

function buildEditor(node, s) {
  const editor = node.querySelector(".editor");
  editor.hidden = editingId !== s.id;
  node.classList.toggle("editing", editingId === s.id);
  if (editingId === s.id) {
    const done = node.querySelector(".edit");
    done.textContent = "✓";
    done.title = "Done";
  }
  const total = knownTotal(s);

  const apply = (field, value) => {
    value = Math.max(1, Math.round(value) || 1);
    if (field === "episode" && total) value = Math.min(value, total);
    // changing season starts it at episode 1; the saved time belonged to the old episode
    const patch = field === "season"
      ? { season: value, episode: value === s.season ? s.episode : 1, totalFor: totalFor(s) }
      : { episode: value };
    if (patch.season === s.season && patch.episode === s.episode) return;
    if (field === "episode" && value === s.episode) return;
    patch.progress = null;
    timesSeason = null;
    update(s.id, patch);
  };

  for (const input of editor.querySelectorAll("input")) {
    const f = input.dataset.f;
    input.value = f === "season" ? s.season : s.episode || 1;
    if (f === "episode" && total) input.max = total;
    input.addEventListener("change", () => apply(f, +input.value));
    input.addEventListener("click", (e) => e.stopPropagation());
  }
  for (const btn of editor.querySelectorAll(".step")) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const f = btn.dataset.f;
      const cur = f === "season" ? s.season : s.episode || 1;
      apply(f, cur + +btn.dataset.d);
    });
  }
  editor.addEventListener("click", (e) => e.stopPropagation());
}

// Opening skip and next-episode times of one season. They have their own season picker:
// setting another season must not move your progress.
function buildTimes(node, s) {
  const box = node.querySelector(".times");
  box.hidden = editingId !== s.id;
  if (box.hidden) return;
  let season = timesSeason ?? s.season;
  const rows = [...box.querySelectorAll("[data-k]")].map((row) => ({
    key: row.dataset.k,
    min: row.querySelector('[data-u="m"]'),
    sec: row.querySelector('[data-u="s"]'),
  }));

  const note = () => {
    const changed = (key, label) => Object.entries(times[key][s.id] || {}).map(([n, t]) => `S${n} ${label} ${fmt(t)}`);
    const set = [...changed("intro", "skip"), ...changed("nextAt", "next")];
    box.querySelector(".times-note").textContent = set.length ? `Set: ${set.join(" · ")}` : "Next episode at 0 = off";
  };
  const paint = () => {
    box.querySelector(".times-season").textContent = season;
    for (const { key, min, sec } of rows) {
      const total = times[key][s.id]?.[season] ?? DEFAULTS[key];
      min.value = Math.floor(total / 60);
      sec.value = total % 60;
    }
    note();
  };
  // only what differs from the default is kept (a skip of 0 means nothing: back to the default)
  const save = ({ key, min, sec }) => {
    const total = Math.max(0, Math.round(+min.value || 0) * 60 + Math.round(+sec.value || 0));
    const seasons = { ...times[key][s.id] };
    if (total && total !== DEFAULTS[key]) seasons[season] = total;
    else delete seasons[season];
    const all = { ...times[key], [s.id]: seasons };
    if (!Object.keys(seasons).length) delete all[s.id];
    times[key] = all;
    api.storage.local.set({ [key]: all });
    note();
  };

  for (const row of rows) {
    for (const input of [row.min, row.sec]) {
      input.addEventListener("input", () => save(row));
      input.addEventListener("change", paint); // 90 s -> 1 min 30
    }
  }
  for (const btn of box.querySelectorAll(".step")) {
    btn.addEventListener("click", () => {
      season = timesSeason = Math.max(1, season + +btn.dataset.d);
      paint();
    });
  }
  box.addEventListener("click", (e) => e.stopPropagation());
  paint();
}

function buildItem(s, isHero) {
  const node = $("#item-tpl").content.firstElementChild.cloneNode(true);
  node.classList.toggle("hero", isHero);
  if (isHero) {
    const bg = s.backdrop || s.cover;
    if (bg) node.querySelector(".bg").style.backgroundImage = `url("${bg.replace(/"/g, "%22")}")`;
  } else {
    node.querySelector(".label").remove();
  }
  setCover(node.querySelector(".cover"), s.cover);
  node.querySelector(".name").textContent = s.name;
  node.querySelector(".meta").textContent = metaText(s);
  fillProgress(node, s);
  node.querySelector(".when").textContent = `${ago(s.updatedAt)} · ${s.site}`;
  node.addEventListener("click", () => open(s));
  node.querySelector(".del").addEventListener("click", (e) => {
    e.stopPropagation();
    remove(s.id);
  });
  if (isMovie(s)) {
    // movies have no season/episode to edit
    node.querySelector(".edit").remove();
    for (const el of node.querySelectorAll(".editor")) el.remove();
    return node;
  }
  node.querySelector(".edit").addEventListener("click", (e) => {
    e.stopPropagation();
    editingId = editingId === s.id ? null : s.id;
    timesSeason = null;
    render();
  });
  buildEditor(node, s);
  buildTimes(node, s);
  return node;
}

async function render() {
  const data = await api.storage.local.get(["series", "intro", "nextAt"]);
  times = { intro: data.intro || {}, nextAt: data.nextAt || {} };
  const items = Object.values(data.series || {}).sort((a, b) => b.updatedAt - a.updatedAt);
  // progress is saved while a video plays: don't take the cursor out of a time field
  const row = document.activeElement?.closest("[data-k]");
  const focused = row && `[data-k="${row.dataset.k}"] [data-u="${document.activeElement.dataset.u}"]`;
  $("#count").textContent = items.length ? `${items.length} title${items.length > 1 ? "s" : ""}` : "";
  $("#empty").hidden = items.length > 0;
  $("#list").replaceChildren(...items.map((s, i) => buildItem(s, i === 0)));
  if (focused) $(`.times:not([hidden]) ${focused}`)?.focus();
}

// "You skipped / went back several episodes": stays here until you choose
function jumpText({ from, to }) {
  const sameSeason = from.season === to.season;
  const name = (season, episode) => (sameSeason ? `E${episode}` : `S${season} E${episode}`);
  const n = to.episode - from.episode;
  const p = from.progress;
  const time = p && !p.done && p.time >= 15 ? ` · ${fmt(p.time)}` : "";
  return {
    title: !sameSeason ? `You changed to season ${to.season}` : n > 0 ? `You skipped ${n} episodes ahead` : `You went back ${-n} episodes`,
    sub: `${name(from.season, from.episode)} → ${name(to.season, to.episode)}. By mistake?`,
    back: `Back to ${name(from.season, p?.done ? from.episode + 1 : from.episode)}${time}`,
    keep: `Keep ${name(to.season, to.episode)}`,
  };
}

async function goBack(id) {
  // a tab already on this series does it itself (so it stops saving the wrong episode)
  const tabs = (await api.tabs.query({})).sort((a, b) => b.active - a.active);
  for (const tab of tabs) {
    try {
      if (await api.tabs.sendMessage(tab.id, { type: "youcinesave:goBack", id })) {
        await api.tabs.update(tab.id, { active: true });
        return window.close();
      }
    } catch { /* a tab without the extension */ }
  }
  const url = await api.runtime.sendMessage({ type: "youcinesave:revert", id });
  if (url) open({ url });
}

async function renderJumps() {
  const { series = {}, jumps = {} } = await api.storage.local.get(["series", "jumps"]);
  const pending = Object.entries(jumps)
    .filter(([id, j]) => j.open && series[id])
    .sort(([a], [b]) => series[b].updatedAt - series[a].updatedAt)
    .slice(0, 2);
  $("#jumps").replaceChildren(...pending.map(([id, jump]) => {
    const t = jumpText(jump);
    const box = document.createElement("div");
    box.className = "jump";
    box.innerHTML = `<div class="jump-name muted"></div><b></b><div class="jump-sub"></div>
      <div class="jump-buttons"><button class="back"></button><button class="keep"></button></div>`;
    box.querySelector(".jump-name").textContent = series[id].name;
    box.querySelector("b").textContent = t.title;
    box.querySelector(".jump-sub").textContent = t.sub;
    const back = box.querySelector(".back");
    back.textContent = t.back;
    back.onclick = () => goBack(id);
    const keep = box.querySelector(".keep");
    keep.textContent = t.keep;
    keep.onclick = async () => {
      const { jumps: now = {} } = await api.storage.local.get("jumps");
      if (now[id]) now[id].open = false;
      await api.storage.local.set({ jumps: now });
    };
    return box;
  }));
}

// Current tab: only shown while a title is waiting to be saved (countdown + "Save now")
let tabId = null;

async function showCurrentTab() {
  const box = $("#current");
  try {
    if (tabId === null) [{ id: tabId }] = await api.tabs.query({ active: true, currentWindow: true });
    const st = await api.tabs.sendMessage(tabId, { type: "youcinesave:status" });
    if (!st || st.saved) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const i = st.info;
    box.innerHTML = `<div class="cur-text"><div>This tab: <b></b></div><div class="cur-sub muted"></div></div>`;
    box.querySelector("b").textContent = `${i.name} · ${i.type === "movie" ? "Movie" : `S${i.season}`}`;
    const sub = box.querySelector(".cur-sub");
    sub.textContent = st.dismissed
      ? "Removed — won't be saved again on this visit"
      : `Saving in ${Math.ceil(st.remainingMs / 1000)}s if you stay here`;
    const btn = document.createElement("button");
    btn.className = "save-now";
    btn.textContent = "Save now";
    btn.onclick = async () => {
      await api.tabs.sendMessage(tabId, { type: "youcinesave:saveNow" });
      showCurrentTab();
    };
    box.append(btn);
  } catch {
    box.hidden = true; // Firefox internal pages, or a tab opened before the extension was loaded
  }
}

// Autoplay: green dot when allowed; a one-line tip (dismissable) when it isn't.
// The state is read by the page itself when YouCine opens.
async function renderAutoplay() {
  const box = $("#autoplay");
  const { autoplay, autoplayTipDismissed } = await api.storage.local.get(["autoplay", "autoplayTipDismissed"]);
  if (!autoplay) { box.hidden = true; return; }
  box.hidden = false;
  if (autoplay.state === "allowed") {
    box.className = "ap ok";
    box.innerHTML = `<span class="ap-dot"></span><span>Autoplay on — resume starts by itself</span>`;
    return;
  }
  if (autoplayTipDismissed) {
    box.className = "ap off";
    box.innerHTML = `<span class="ap-dot"></span><span>Autoplay off</span><button class="link">How to turn on</button>`;
    box.querySelector(".link").onclick = () => api.storage.local.set({ autoplayTipDismissed: false });
    return;
  }
  box.className = "ap tip";
  box.innerHTML = `
    <div class="ap-text">
      <b>Make resume start by itself</b>
      <span>On YouCine, click 🔒 left of the address → <i>Autoplay</i> → <i>Allow Audio and Video</i>.</span>
    </div>
    <button class="icon close" title="Dismiss">×</button>`;
  box.querySelector(".close").onclick = () => api.storage.local.set({ autoplayTipDismissed: true });
}

// Subtitles toggle (header corner). Default: auto-off. Saved forever in storage.
async function renderCC() {
  const { subtitlesOff } = await api.storage.local.get("subtitlesOff");
  const off = subtitlesOff !== false;
  const btn = $("#cc");
  btn.classList.toggle("off", off);
  btn.title = off ? "Subtitles: turned off automatically — click to allow" : "Subtitles: allowed — click to turn off automatically";
}
$("#cc").addEventListener("click", async () => {
  const { subtitlesOff } = await api.storage.local.get("subtitlesOff");
  await api.storage.local.set({ subtitlesOff: !(subtitlesOff !== false) });
});

// Skip-opening key: click it, then press the new key. Esc cancels.
let capturing = false;
async function renderKey() {
  const { skipKey } = await api.storage.local.get("skipKey");
  $("#skipkey").textContent = capturing ? "press a key…" : skipKey?.label || "S";
}
$("#skipkey").addEventListener("click", () => { capturing = true; renderKey(); });
$("#skipkey").addEventListener("blur", () => { capturing = false; renderKey(); });
document.addEventListener("keydown", async (e) => {
  if (!capturing) return;
  e.preventDefault();
  if (["Shift", "Control", "Alt", "AltGraph", "Meta"].includes(e.key)) return;
  capturing = false;
  if (e.key !== "Escape" && e.key !== "Tab") {
    const label = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
    await api.storage.local.set({ skipKey: { code: e.code, label } });
  }
  $("#skipkey").blur(); // so releasing Space doesn't click the button again
  renderKey();
}, true);

api.storage.local.set({ menuOpenedAt: Date.now() }); // tells the page the menu really opened
render();
renderJumps();
renderKey();
renderCC();
renderAutoplay();
showCurrentTab();
setInterval(showCurrentTab, 1000);
api.storage.onChanged.addListener((c) => {
  if (c.series) render();
  if (c.series || c.jumps) renderJumps();
  if (c.autoplay || c.autoplayTipDismissed) renderAutoplay();
  if (c.subtitlesOff) renderCC();
});
