// YouCine Save — content script
//
// 1. Only acts on a title's DETAIL page (YouCine: the block with .movies-name).
//    Home-page banners, carousels and recommendations are ignored.
// 2. As soon as the detail page opens, READ its data (name, cover, banner,
//    series/movie, season, episode count, duration) and keep it in memory.
// 3. Adds it to the list after THIS tab has been visible for DWELL_MS,
//    or right away when a video starts playing.
// 4. While a video is PLAYING: records the current season/episode and the
//    watched time (every minute, and on pause / tab switch / close).
//    Just browsing never changes a saved entry.
// 5. Resume: when the episode you stopped at starts playing, it jumps to the
//    saved time. Opening from the popup (#ycs-resume) also selects the episode
//    and presses Play.
// 6. Skip opening: one key (S by default) jumps forward, with a length per series and season.
// 7. Next episode: optionally, N seconds before the end (per series and season; off by default).
// 8. Jumped 2+ episodes by accident? Warns and offers to go back to where you were.

(() => {
  if (window.__youcineSaveLoaded) return;
  window.__youcineSaveLoaded = true;

  const api = typeof browser !== "undefined" ? browser : chrome;
  const DWELL_MS = 20 * 1000;        // time on the page before saving
  const SAVE_EVERY_MS = 15 * 1000;   // progress save interval while playing
  const MIN_VIDEO_S = 5 * 60;        // shorter videos are trailers: ignored
  const RESUME_HASH = "#ycs-resume";
  const LOG = (...a) => console.debug("[YouCine Save]", ...a);

  // ---------- helpers ----------
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const text = (el) => clean(el && el.textContent);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function hasBox(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  }

  function absUrl(u) {
    if (!u) return null;
    try { return new URL(u, location.href).href; } catch { return null; }
  }

  function slug(s) {
    return clean(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  }

  const fmt = (s) => {
    s = Math.floor(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(x).padStart(2, "0")}`;
  };

  const pageUrl = () => location.href.replace(/#.*$/, "");

  const SEASON_RE = /^(?:temporada|season)\s*(\d+)$/i;
  const TITLE_SEASON_RE = /^(.*?)\s*(?:[-–|]\s*)?(?:temp(?:orada)?|season)\.?\s*(\d+)\s*$/i;
  const TIME_RE = /\b(\d{1,2}:\d{2}(?::\d{2})?)\b/;

  // ---------- detection (detail page only) ----------
  const titleEl = () => document.querySelector(".movies-info .movies-name, .movies-name");
  const infoEl = () => document.querySelector(".movies-info") || (titleEl() && titleEl().parentElement);

  function findSeason(scope) {
    for (const s of scope.querySelectorAll("select")) {
      const o = s.options[s.selectedIndex];
      const m = o && text(o).match(SEASON_RE);
      if (m) return +m[1];
    }
    const all = [...scope.querySelectorAll("*")].filter(
      (el) => el.children.length <= 3 && SEASON_RE.test(text(el))
    );
    const leaves = all.filter((el) => !all.some((o) => o !== el && el.contains(o)));
    const pick = leaves.filter(hasBox)[0] || leaves[0];
    return pick ? +text(pick).match(SEASON_RE)[1] : null;
  }

  function findTotalEpisodes(scope) {
    const m = clean(scope.innerText).match(/total\s*:?\s*(\d+)\s*(?:epis[oó]dios?|episodes?)/i);
    return m ? +m[1] : null;
  }

  function findDuration(scope) {
    for (const el of scope.querySelectorAll(".movies-tags, div, span")) {
      if (el.children.length > 2) continue;
      const t = text(el);
      if (/dura|duration/i.test(t)) {
        const m = t.match(TIME_RE);
        if (m) return m[1];
      }
    }
    return null;
  }

  // Episode buttons: the row of small buttons under "Total: N episodes".
  // The selected one is highlighted (bg-primary) and shows a ▶ icon instead of its number,
  // so its number is worked out from the numbered neighbours (works with paging too).
  function episodeButtons(scope) {
    const row = scope.querySelector(".q-scrollarea .row, .q-scrollarea, .eps");
    if (!row) return [];
    return [...row.querySelectorAll("button")];
  }

  function episodeNumbers(btns) {
    // offset = (shown number) - (position+1), taken from the first numbered button
    let offset = 0;
    for (let i = 0; i < btns.length; i++) {
      const n = parseInt(text(btns[i]), 10);
      if (!isNaN(n) && String(n) === text(btns[i])) { offset = n - (i + 1); break; }
    }
    return btns.map((_, i) => i + 1 + offset);
  }

  const isActiveBtn = (b) =>
    /\b(bg-primary|on|active|selected)\b/.test(b.className) || b.getAttribute("aria-pressed") === "true";

  function findEpisode(scope) {
    const btns = episodeButtons(scope);
    const i = btns.findIndex(isActiveBtn);
    return i >= 0 ? episodeNumbers(btns)[i] : null;
  }

  function episodeButton(scope, ep) {
    const btns = episodeButtons(scope);
    const i = episodeNumbers(btns).indexOf(ep);
    return i >= 0 ? btns[i] : null;
  }

  const imgSrc = (img) => img && absUrl(img.currentSrc || img.src || img.dataset.src);

  function detect() {
    const raw = text(titleEl());
    if (!raw) return null; // not a detail page
    const scope = infoEl() || document.body;

    const m = raw.match(TITLE_SEASON_RE);
    const name = m ? clean(m[1]) : raw;
    const season = findSeason(scope) ?? (m ? +m[2] : null);
    const type = season ? "series" : "movie";

    return {
      id: (location.hostname || "local") + "|" + type + "|" + slug(name),
      type,
      name,
      season: season || null,
      episode: season ? findEpisode(scope) : null, // selected button (E1 until you pick one)
      totalEpisodes: season ? findTotalEpisodes(scope) : null,
      duration: season ? null : findDuration(scope),
      cover: imgSrc(document.querySelector(".movies-container img")),
      backdrop: imgSrc(document.querySelector(".poster-container img")),
      url: pageUrl(),
      site: location.hostname || "local file",
    };
  }

  // ---------- storage ----------
  const getAll = async () => (await api.storage.local.get("series")).series || {};

  // download the image and keep a small JPEG copy, so the popup doesn't depend on the site's links
  async function thumb(url, maxW) {
    if (!url || url.startsWith("data:")) return url;
    try {
      const blob = await (await fetch(url)).blob();
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, maxW / bmp.width);
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.82);
    } catch (e) {
      LOG("couldn't copy image, keeping the link", url, e);
      return url;
    }
  }

  // Adds a NEW title. Returns false if it was already in the list (nothing is changed).
  async function addTitle(info, episode) {
    if ((await getAll())[info.id]) return false;
    const now = Date.now();
    const entry = {
      ...info,
      ...(info.type === "series"
        ? { season: info.season, episode: episode || 1, totalFor: info.totalEpisodes ? info.season : null }
        : { episode: null }),
      progress: null,
      coverSrc: info.cover,
      backdropSrc: info.backdrop,
      cover: await thumb(info.cover, 240),
      backdrop: await thumb(info.backdrop, 720),
      createdAt: now,
      updatedAt: now,
    };
    const fresh = await getAll(); // re-read: another tab may have saved it meanwhile
    if (fresh[info.id]) return false;
    fresh[info.id] = entry;
    await api.storage.local.set({ series: fresh });
    toast(s => s.type === "movie" ? "Movie saved" : "Series saved", entry);
    LOG("saved", entry);
    return true;
  }

  // ---------- this tab's state ----------
  // state = { info, dwell (ms visible), saved, dismissed }
  let state = null;
  let busy = false;

  async function commit(episode) {
    if (!state || state.saved || busy) return;
    busy = true;
    try {
      await addTitle(state.info, episode);
      state.saved = true;
    } finally {
      busy = false;
    }
  }

  // ---------- autoplay permission ----------
  // Read once when the page loads (before any click: a click on the page also unlocks
  // autoplay for that visit, which would give a false "allowed"). The popup shows the result.
  const initialAutoplay = (() => {
    try {
      if (!navigator.getAutoplayPolicy) return null; // Firefox 112+
      return navigator.getAutoplayPolicy("mediaelement") === "allowed" ? "allowed" : "blocked";
    } catch { return null; }
  })();
  let autoplayReported = false;

  async function reportAutoplay() {
    if (autoplayReported || !initialAutoplay) return;
    autoplayReported = true;
    const { autoplay } = await api.storage.local.get("autoplay");
    if (!autoplay || autoplay.state !== initialAutoplay || autoplay.site !== location.hostname) {
      await api.storage.local.set({ autoplay: { state: initialAutoplay, site: location.hostname, at: Date.now() } });
    }
  }

  async function run() {
    const info = detect();
    if (info) {
      reportAutoplay().catch(LOG);
      if (!state || state.info.id !== info.id) {
        state = { info, dwell: 0, saved: !!(await getAll())[info.id], dismissed: false };
        LOG(state.saved ? "already in the list" : `detected, saving in ${DWELL_MS / 1000}s`, info);
        maybeAutoResume();
      } else {
        // same title (maybe another season page): keep the freshest page data
        state.info = { ...state.info, ...info, cover: info.cover || state.info.cover, backdrop: info.backdrop || state.info.backdrop };
      }
    } else if (state && pageUrl() !== state.info.url && !playingVideo()) {
      LOG("left the page, forgetting", state.info.name);
      state = null;
    }
  }

  // ---------- video tracking ----------
  const longVideo = (v) => v && isFinite(v.duration) && v.duration >= MIN_VIDEO_S;

  function mainVideo() {
    const vids = [...document.querySelectorAll("video")].filter(longVideo);
    return vids.find((v) => !v.paused) || vids.sort((a, b) => b.duration - a.duration)[0] || null;
  }
  const playingVideo = () => { const v = mainVideo(); return v && !v.paused && !v.ended ? v : null; };

  let lastSave = 0;
  let saving = false;
  let switching = false; // moving to the next episode: the page already shows it, the video doesn't yet
  let reloading = false;

  // Each video belongs to the title whose page it STARTED playing on.
  // If you open another title while it keeps playing, its time still goes to the original title.
  // owner = { id, info (page data at that moment), episode }
  const owners = new WeakMap();

  function bindOwner(v) {
    if (owners.has(v) || !state) return owners.get(v) || null;
    const info = detect() || state.info;
    if (info.id !== state.info.id) return null;
    const ep = info.type === "series" ? (findEpisode(infoEl() || document.body) || info.episode || 1) : null;
    const o = { id: info.id, info: { ...state.info, ...info }, episode: ep };
    owners.set(v, o);
    LOG("video belongs to", o.info.name, ep ? `E${ep}` : "");
    return o;
  }

  // Writes what is being watched: season/episode (series) + time, into the video's own title.
  async function saveProgress(reason, video) {
    const v = video || mainVideo();
    if (!v || !longVideo(v) || saving || switching || reloading) return;
    // never save before the resume check ran for this video: it would overwrite your spot with 0:00
    if (!settled.has(v)) return;
    const o = owners.get(v) || (!v.paused && bindOwner(v));
    if (!o) return;
    const onItsPage = state && state.info.id === o.id;
    if (onItsPage && state.dismissed) return;
    saving = true;
    try {
      // still on the title's page: refresh season/episode from the page (you may have switched episode)
      let info = o.info, ep = o.episode;
      if (onItsPage) {
        const now = detect();
        if (now && now.id === o.id) {
          info = { ...o.info, ...now };
          if (now.type === "series") ep = findEpisode(infoEl() || document.body) || ep;
          o.info = info; o.episode = ep;
        }
      }

      // first time this title is really watched: add it (only from its own page)
      if (!(await getAll())[o.id]) {
        if (!onItsPage || state.saved) return;
        await commit(ep);
      }

      const all = await getAll();
      const e = all[o.id];
      if (!e) return;
      const { jumps = {} } = await api.storage.local.get("jumps");
      let announceJump = false;
      if (e.type === "series") {
        const season = info.season || e.season;
        if (season !== e.season || ep !== e.episode) {
          // before the old spot is overwritten
          const change = episodeChange(jumps[o.id], e, season, ep);
          if (change.jump) jumps[o.id] = change.jump;
          else delete jumps[o.id];
          announceJump = change.announce;
          e.season = season;
          e.episode = ep;
          if (info.totalEpisodes) { e.totalEpisodes = info.totalEpisodes; e.totalFor = season; }
        }
        e.url = info.url || e.url;
      }
      // closing during what you set as credits counts as finished too
      const ended = v.ended || v.currentTime >= v.duration - Math.max(30, nextSeconds(o.id, e.season));
      e.progress = {
        season: e.season, episode: e.episode,
        time: Math.floor(v.currentTime), duration: Math.floor(v.duration), done: ended,
      };
      e.updatedAt = Date.now();
      await api.storage.local.set({ series: all, jumps });
      if (announceJump) announce(o.id, jumps[o.id], e.name).catch(LOG);
      lastSave = Date.now();
      LOG(`progress (${reason})`, `S${e.season ?? "-"}E${e.episode ?? "-"}`, fmt(v.currentTime), "/", fmt(v.duration));
    } finally {
      saving = false;
    }
  }

  // jump to the saved time when the same episode starts from the beginning
  const resumedVideos = new WeakSet(); // resume check started
  const settled = new WeakSet();       // resume check finished: progress may be saved

  async function maybeSeek(v) {
    if (!state || resumedVideos.has(v) || !longVideo(v)) return;
    const o = bindOwner(v);
    if (!o || o.id !== state.info.id) { settled.add(v); return; } // not on the video's own page
    resumedVideos.add(v);
    try {
      const e = (await getAll())[state.info.id];
      if (!e) return;
      let p = e.progress, ep = null, season = null;
      if (e.type === "series") {
        ep = findEpisode(infoEl() || document.body);
        season = detect()?.season ?? state.info.season;
        const jump = (await api.storage.local.get("jumps")).jumps?.[o.id];
        if (jump && jump.from.season === season && jump.from.episode === ep) p = jump.from.progress;
      }
      if (!p || p.done || p.time < 15 || v.currentTime > 10) return;
      if (e.type === "series" && (p.season !== season || (ep && p.episode !== ep))) return; // a different episode is playing
      v.currentTime = Math.max(0, p.time - 3);
      toast(() => "Resumed", { ...e, _sub: `from ${fmt(p.time)}` }, v, 5000);
      LOG("resumed at", fmt(p.time));
    } finally {
      settled.add(v);
      saveIfJumped(v, o).catch(LOG);
    }
  }

  // a jump is worth saving (and warning about) at once, not at the next 15 s save
  async function saveIfJumped(v, o) {
    const e = (await getAll())[o.id];
    if (e?.type === "series" && isBigChange(e, o.info.season || e.season, o.episode)) await saveProgress("episode jump", v);
  }

  const hooked = new WeakSet();
  function hookVideos() {
    for (const v of document.querySelectorAll("video")) {
      if (hooked.has(v)) continue;
      hooked.add(v);
      v.addEventListener("playing", () => { bindOwner(v); maybeSeek(v); });
      v.addEventListener("loadedmetadata", () => { if (!v.paused) { bindOwner(v); maybeSeek(v); } });
      v.addEventListener("pause", () => saveProgress("pause", v).catch(LOG));
      v.addEventListener("ended", () => { saveProgress("ended", v).catch(LOG); if (!switching && fill && fill.box.contains(v)) exitFill(); });
      v.addEventListener("timeupdate", () => checkNext(v));
      // a new video/episode was loaded into the same <video>: it gets a new owner and may resume again
      v.addEventListener("emptied", () => forget(v));
      // the player may add or re-enable subtitle tracks at any time
      if (v.textTracks) {
        v.textTracks.addEventListener("addtrack", applySubtitles);
        v.textTracks.addEventListener("change", applySubtitles);
      }
    }
    applySubtitles();
  }

  // ---------- skip opening ----------
  // One key jumps forward: 30 s, or what the popup set for that series and season.
  // storage: intro = { [title id]: { [season]: seconds } }, skipKey = { code, label }
  const SKIP_DEFAULT_S = 30;
  let skipCode = "KeyS";
  let intros = {};
  let lastPill = null;

  api.storage.local.get(["intro", "skipKey"]).then(({ intro, skipKey }) => {
    intros = intro || {};
    if (skipKey) skipCode = skipKey.code;
  });
  api.storage.onChanged.addListener((c) => {
    if (c.intro) intros = c.intro.newValue || {};
    if (c.skipKey) skipCode = c.skipKey.newValue?.code || "KeyS";
  });

  // writing in a field (search box, comment...): the key is just a letter there
  const isTyping = (el) => !!el && (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT" ||
    (el.tagName === "INPUT" && !/^(range|checkbox|radio|button)$/.test(el.type)));

  function skipOpening(v) {
    const info = (owners.get(v) || state)?.info;
    const secs = (info && intros[info.id]?.[info.season]) || SKIP_DEFAULT_S;
    v.currentTime = Math.min(v.currentTime + secs, v.duration - 1);
    pill(`Skipped ${fmt(secs)}`, v);
    LOG("skipped", secs, "s");
  }

  // on window, in the capture phase: runs before the player's own shortcuts
  window.addEventListener("keydown", (ev) => {
    if (ev.code !== skipCode || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    if (isTyping(ev.composedPath()[0]) || !onYouCine()) return;
    const v = mainVideo();
    if (!v) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (!ev.repeat) skipOpening(v); // holding the key must not run through the episode
  }, true);

  // small message at the top of the video
  function pill(message, v, ms = 1500) {
    lastPill?.remove();
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        div{background:rgba(21,22,28,.92);color:#eceef2;border:1px solid #262833;border-radius:999px;
          padding:8px 16px;font:600 13px system-ui,-apple-system,Segoe UI,sans-serif;white-space:nowrap}
      </style>
      <div></div>`;
    root.querySelector("div").textContent = message;
    overlayParent().appendChild(host);
    pinToVideo(host, v, "top");
    setTimeout(() => host.remove(), ms);
    lastPill = host;
  }

  // ---------- accidental jumps ----------
  // storage: jumps = { [title id]: { from: {season, episode, progress, url}, to: {season, episode}, open } }
  // "open" = still asking. The question stays in the popup until you choose, or until you watch the
  // new episode and move on. Hopping around right after a jump doesn't ask again.
  const WATCHED_S = 60;     // the spot you leave must have been really watched
  const SETTLED_S = 3 * 60; // after this long in the new episode, the next jump is a new one

  const watched = (p, seconds) => !!p && (p.done || p.time >= seconds);
  const progressHere = (e) => {
    const p = e.progress;
    return p && p.season === e.season && p.episode === e.episode ? p : null;
  };

  // 2+ episodes either way, or another season (except finishing one and starting the next)
  function isBigChange(e, season, episode) {
    if (season === e.season) return Math.abs(episode - e.episode) >= 2;
    const total = e.totalEpisodes && (e.totalFor ?? e.season) === e.season ? e.totalEpisodes : null;
    const nextSeason = season === e.season + 1 && episode === 1 && (!total || e.episode >= total || !!progressHere(e)?.done);
    return !nextSeason;
  }

  // what a change from e's spot to (season, episode) means for the saved question
  function episodeChange(jump, e, season, episode) {
    const here = progressHere(e);
    if (jump) {
      if (season === jump.from.season && episode === jump.from.episode) return { jump: null }; // you went back
      if (!watched(here, SETTLED_S)) return { jump: { ...jump, to: { season, episode } } };   // still hopping
    }
    if (!watched(here, WATCHED_S) || !isBigChange(e, season, episode)) return { jump: null };
    return {
      jump: { from: { season: e.season, episode: e.episode, progress: here, url: e.url }, to: { season, episode }, open: true },
      announce: true,
    };
  }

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

  // the extension's own menu if the browser lets us open it, otherwise a card on the page
  async function announce(id, jump, title) {
    const fullscreen = !!(fill || document.fullscreenElement || window.fullScreen);
    if (!fullscreen && onScreen() && document.hasFocus()) {
      const asked = Date.now();
      const opened = await api.runtime.sendMessage({ type: "youcinesave:openMenu" }).catch(() => false);
      if (opened) {
        await sleep(700);
        const { menuOpenedAt } = await api.storage.local.get("menuOpenedAt");
        if (menuOpenedAt >= asked) return;
      }
    }
    jumpCard(id, jump, title);
  }

  let card = null; // { id, host, timer }
  const JUMP_CARD_S = 8;

  function closeJumpCard() {
    if (!card) return;
    clearInterval(card.timer);
    card.host.remove();
    card = null;
  }

  function jumpCard(id, jump, title) {
    closeJumpCard();
    const t = jumpText(jump);
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;right:24px;top:24px;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .c{width:330px;background:#15161c;color:#eceef2;border:2px solid #f5a524;border-radius:14px;overflow:hidden;
          box-shadow:0 16px 50px rgba(0,0,0,.65);font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
        .in{padding:12px 14px}
        .name{color:#8b8f9c;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .t{font-weight:700;font-size:15px;color:#f5a524;margin:2px 0}
        .b{display:flex;gap:8px;margin-top:10px}
        button{border:1px solid #333644;border-radius:8px;padding:8px 10px;cursor:pointer;background:#222430;color:#eceef2;
          font:600 12px system-ui,-apple-system,Segoe UI,sans-serif}
        button.back{flex:1;background:#f5a524;border-color:#f5a524;color:#111}
        .n{margin-top:8px;color:#8b8f9c;font-size:11px}
        .bar{height:4px;background:#f5a524;transform-origin:left;animation:r linear forwards}
        @keyframes r{to{transform:scaleX(0)}}
      </style>
      <div class="c">
        <div class="in">
          <div class="name"></div><div class="t"></div><div class="s"></div>
          <div class="b"><button class="back"></button><button class="keep"></button></div>
          <div class="n"></div>
        </div>
        <div class="bar"></div>
      </div>`;
    const q = (s) => root.querySelector(s);
    q(".bar").style.animationDuration = `${JUMP_CARD_S}s`;
    q(".name").textContent = title;
    q(".t").textContent = t.title;
    q(".s").textContent = t.sub;
    q(".back").textContent = t.back;
    q(".keep").textContent = t.keep;
    let left = JUMP_CARD_S;
    const countdown = () => { q(".n").textContent = `Closes in ${left} s — you can still choose in the extension menu`; };
    countdown();
    q(".back").addEventListener("click", () => { closeJumpCard(); goBack(id).catch(LOG); });
    q(".keep").addEventListener("click", () => { closeJumpCard(); keepJump(id).catch(LOG); });
    // clicks on the card must not reach the player behind it
    for (const type of ["click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup"]) {
      host.addEventListener(type, (ev) => ev.stopPropagation());
    }
    overlayParent().appendChild(host);
    card = { id, host, timer: setInterval(() => (--left > 0 ? countdown() : closeJumpCard()), 1000) };
    LOG("episode jump:", t.title);
  }

  async function keepJump(id) {
    const { jumps = {} } = await api.storage.local.get("jumps");
    if (!jumps[id]) return;
    jumps[id].open = false; // answered; kept so that hopping right after doesn't ask again
    await api.storage.local.set({ jumps });
  }

  // restore the old spot and go there: first on this page, with a fresh page only if that fails
  async function goBack(id) {
    switching = true; // nothing may be saved over the restored spot
    const url = await api.runtime.sendMessage({ type: "youcinesave:revert", id }).catch(() => null);
    if (!url) { switching = false; return; }
    const base = url.replace(/#.*$/, "");
    const e = (await getAll())[id];
    const page = detect();
    if (e && page?.id === id && page.season === e.season && siteReady()) {
      const target = targetOf(e);
      const oldSrc = videoWithSource()?.currentSrc || "";
      const wasFullscreen = !!document.fullscreenElement;
      const n = notice("Going back to where you stopped…");
      n.update({ sub: spotOf(e, target) });
      for (const x of document.querySelectorAll("video")) settled.delete(x);
      try {
        const loaded = await loadEpisode(target, oldSrc);
        const result = loaded && (await tryPlay(loaded));
        if (result?.started) {
          keepScreenFilled(result.video, wasFullscreen);
          forget(result.video);
          switching = false;
          hookVideos();
          bindOwner(result.video);
          await maybeSeek(result.video); // back to your minute
          n.hide();
          if ((await watchPlayback(oldSrc)) !== "stuck") return;
        } else if (result?.refused) {
          switching = false;
          resumeButton(result.video, { ...e, episode: target, progress: e.progress?.done ? null : e.progress }, true);
          return;
        }
      } finally {
        n.hide();
      }
    }
    if (!reloadAndResume(base)) switching = false;
  }

  // keep filling the screen, even if the site made a new player
  function keepScreenFilled(v, wasFullscreen) {
    if (fill && !fill.box.contains(v)) {
      fill.box.classList.remove("ycs-fill");
      fill.box = playerBox(v);
      fill.box.classList.add("ycs-fill");
    } else if (wasFullscreen && !document.fullscreenElement) {
      enterFullscreen(v);
    }
  }

  // answered from the menu: the card on the page goes away
  api.storage.onChanged.addListener((c) => {
    if (c.jumps && card && !c.jumps.newValue?.[card.id]?.open) closeJumpCard();
  });

  // ---------- next episode ----------
  // N seconds before the end, select the next episode and play it. Off (0) until you set it in the
  // popup, per series and season. storage: nextAt = { [title id]: { [season]: seconds } }
  let nextAt = {};
  const lastTime = new WeakMap();
  const jumped = new WeakSet(); // once per episode

  api.storage.local.get("nextAt").then((d) => { nextAt = d.nextAt || {}; });
  api.storage.onChanged.addListener((c) => { if (c.nextAt) nextAt = c.nextAt.newValue || {}; });

  const nextSeconds = (id, season) => nextAt[id]?.[season] || 0;

  // the <video> is about to be treated as a new one
  function forget(v) {
    for (const set of [resumedVideos, settled, owners, jumped, lastTime]) set.delete(v);
  }

  // Only when normal playback crosses the mark: if you seek into the end yourself, you stay.
  function checkNext(v) {
    const t = v.currentTime, before = lastTime.get(v);
    lastTime.set(v, t);
    if (before === undefined || t < before || t - before > 2) return; // a seek
    if (switching || v.paused || jumped.has(v) || !settled.has(v) || !longVideo(v)) return;
    const o = owners.get(v);
    if (!o || o.info.type !== "series") return;
    const secs = nextSeconds(o.id, o.info.season);
    if (!secs || v.duration - t > secs || v.duration - before <= secs) return;
    jumped.add(v);
    goNext(v, o).catch(LOG);
  }

  async function goNext(v, o) {
    const scope = () => infoEl() || document.body;
    const page = detect();
    // browsing another title or season while it plays: those buttons aren't this video's
    if (!page || page.id !== o.id || page.season !== o.info.season) return;
    const next = o.episode + 1;
    const button = episodeButton(scope(), next);
    if (!button) { pill(`Last episode of season ${page.season}`, v, 4000); return; }

    const oldSrc = v.currentSrc;
    const wasFullscreen = !!document.fullscreenElement;
    switching = true;
    let done = false;
    try {
      // this episode is finished, whatever happens next
      const all = await getAll();
      const e = all[o.id];
      if (e) {
        e.progress = { season: page.season, episode: o.episode, time: Math.floor(v.currentTime), duration: Math.floor(v.duration), done: true };
        Object.assign(e, { season: page.season, episode: o.episode, updatedAt: Date.now() });
        await api.storage.local.set({ series: all });
      }
      settled.delete(v); // its time must not be saved under the next episode
      pill(`Next: episode ${next}`, v, 3000);
      let nv = await loadEpisode(next, oldSrc);
      if (!nv) { reloadAndResume(); return; } // the saved spot says "finished", so it opens the next one
      if (nv.paused) {
        const result = await tryPlay(nv);
        nv = result.video;
        if (!result.started) {
          if (!result.refused && reloadAndResume()) return;
          resumeButton(nv, { type: "series", episode: next }, result.refused);
          return;
        }
      }
      keepScreenFilled(nv, wasFullscreen);
      forget(nv);
      done = true;
    } finally {
      switching = false;
      if (done) {
        hookVideos();
        const nv = videoWithSource(oldSrc);
        if (nv) {
          bindOwner(nv);
          maybeSeek(nv).catch(LOG);
          watchPlayback(oldSrc).then((r) => { if (r === "stuck") reloadAndResume(); });
        }
      } else if (v.ended && fill) exitFill();
    }
  }

  // ---------- subtitles auto-off ----------
  // Setting "subtitlesOff" (default: on) is toggled by the CC button in the popup and kept forever.
  // Covers the two usual ways a player shows subtitles:
  //  1) native <video> text tracks -> set to "disabled" (and again if the player re-enables them)
  //  2) a text layer drawn over the video by the player -> hidden with CSS
  var subtitlesOff = true; // var: hookVideos() can run before this line
  var disabledByUs = new WeakSet(); // tracks we turned off, to turn back on if you allow subtitles

  api.storage.local.get("subtitlesOff").then(({ subtitlesOff: s }) => {
    subtitlesOff = s !== false;
    applySubtitles();
  });
  api.storage.onChanged.addListener((c) => {
    if (!c.subtitlesOff) return;
    subtitlesOff = c.subtitlesOff.newValue !== false;
    applySubtitles();
  });

  // only on YouCine (this script runs on every site; never touch other sites' subtitles)
  const onYouCine = () => /youcine/i.test(location.hostname) || !!document.querySelector(".movies-info");

  function applySubtitles() {
    if (subtitlesOff === undefined || !onYouCine()) return; // not initialised yet
    for (const v of document.querySelectorAll("video")) {
      for (const t of v.textTracks || []) {
        if (t.kind !== "subtitles" && t.kind !== "captions") continue;
        if (subtitlesOff && t.mode !== "disabled") {
          t.mode = "disabled";
          disabledByUs.add(t);
          LOG("subtitles turned off", t.label || t.language || "");
        } else if (!subtitlesOff && disabledByUs.has(t)) {
          disabledByUs.delete(t);
          t.mode = "showing";
        }
      }
    }
    let css = document.getElementById("ycs-subs-css");
    if (!subtitlesOff) { if (css) css.remove(); return; }
    if (css) return;
    css = document.createElement("style");
    css.id = "ycs-subs-css";
    // known subtitle layers of common web players + anything named subtitle/caption inside the player
    // (buttons and menus are left alone so you can still turn subtitles on by hand)
    const inPlayer = ".video-container, .ycs-fill";
    const generic = ["subtitle", "caption"].map((w) =>
      `:is(${inPlayer}) [class*="${w}" i]:not(button):not([role="button"]):not([class*="menu" i]):not([class*="btn" i]):not([class*="button" i]):not([class*="setting" i]):not([class*="icon" i])`
    ).join(",");
    css.textContent = `
      video::cue{visibility:hidden!important;opacity:0!important}
      .xgplayer-subtitle,.xg-text-track,.vjs-text-track-display,.plyr__captions,.dplayer-subtitle,
      .art-subtitle,.jw-captions,.jw-text-track-container,.shaka-text-container,.fp-captions,
      .mejs__captions-layer,.ckplayer-subtitle,${generic}
      {display:none!important}`;
    document.documentElement.appendChild(css);
  }

  // "looking at it" = this tab is on screen. Leaving the tab resets the 20 s countdown;
  // focus on another window only pauses it (opening the popup would otherwise reset it).
  const onScreen = () => document.visibilityState === "visible";

  setInterval(() => {
    hookVideos();
    const v = playingVideo();
    if (v && !resumedVideos.has(v)) maybeSeek(v).catch(LOG); // started before we were listening
    if (v && Date.now() - lastSave >= SAVE_EVERY_MS) saveProgress("every 15 s", v).catch(LOG);
    if (!state || state.saved || state.dismissed) return;
    if (!onScreen()) { state.dwell = 0; return; }
    if (!document.hasFocus()) return;
    state.dwell += 1000;
    if (state.dwell >= DWELL_MS) commit().catch(LOG);
  }, 1000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    if (state && !state.saved) state.dwell = 0;
    const v = playingVideo();
    if (v) saveProgress("tab hidden", v).catch(LOG);
  });
  window.addEventListener("pagehide", () => { const v = mainVideo(); if (v) saveProgress("closing", v).catch(LOG); });

  // ---------- lock the site's buttons while resuming ----------
  // The link always opens on episode 1, so a click on Play while the extension is still working
  // starts the wrong episode. While it works, YOUR clicks on Play, episodes, season and the player
  // are ignored (the extension's own clicks aren't "trusted" events, so they pass).
  // Only when the browser lets videos start by themselves; any failure unlocks right away.
  const LOCK_MAX_MS = 25 * 1000; // whatever happens, the buttons come back after this
  const SILENT_WAV = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==";
  let lock = null; // { poll, timer }
  let allowedCheck = null;

  const canAutoplay = () => (allowedCheck ||= initialAutoplay
    ? Promise.resolve(initialAutoplay === "allowed")
    // no way to ask (Chrome): try a silent clip with the sound on
    : Promise.race([new Audio(SILENT_WAV).play().then(() => true), sleep(1500).then(() => false)]).catch(() => false));

  function lockTargets() {
    const els = [...document.querySelectorAll(".video-container")];
    const info = document.querySelector(".movies-info");
    if (info) {
      const episodes = info.querySelector(".q-scrollarea, .eps");
      const play = findPlayButton(info);
      els.push(...info.querySelectorAll(".q-btn-dropdown, .dropdown"));
      if (episodes) els.push(episodes);
      if (play) els.push(play);
    }
    // the season list opens outside the info block
    els.push(...[...document.querySelectorAll(".q-menu .q-item")].filter((el) => SEASON_RE.test(text(el))));
    return els;
  }

  function lockControls() {
    if (lock) return;
    if (!document.getElementById("ycs-lock-css")) {
      const st = document.createElement("style");
      st.id = "ycs-lock-css";
      st.textContent = `[data-ycs-wait]:not(.video-container){opacity:.4!important}
        [data-ycs-wait],[data-ycs-wait] *{cursor:progress!important}`;
      document.documentElement.appendChild(st);
    }
    const url = pageUrl();
    const mark = () => {
      if (pageUrl() !== url) return unlockControls(); // you went somewhere else
      for (const el of lockTargets()) el.setAttribute("data-ycs-wait", "");
    };
    lock = { poll: setInterval(mark, 150), timer: setTimeout(unlockControls, LOCK_MAX_MS) };
    mark();
  }

  function unlockControls() {
    if (!lock) return;
    clearInterval(lock.poll);
    clearTimeout(lock.timer);
    lock = null;
    for (const el of document.querySelectorAll("[data-ycs-wait]")) el.removeAttribute("data-ycs-wait");
  }

  // keyboard too: the site's buttons also react to Enter and Space
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "keydown", "keyup"]) {
    window.addEventListener(type, (ev) => {
      if (!lock || !ev.isTrusted) return;
      if (type.startsWith("key") && ev.key !== "Enter" && ev.key !== " ") return;
      const targets = lockTargets();
      if (!ev.composedPath().some((el) => targets.includes(el))) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }, true);
  }

  // ---------- opening an episode ----------
  // While the site is still building the page its labels read "live.PLAY", "live.SEASON_1"…
  // Clicks made then leave the player loading forever.
  const siteReady = () => { const info = infoEl(); return !!info && !/\blive\.[A-Z]/.test(info.innerText); };

  const videoWithSource = (otherThan) =>
    [...document.querySelectorAll("video")].find((x) => x.currentSrc && x.currentSrc !== otherThan);

  // Selects the episode and gets its video loading. oldSrc = the video on screen before, if any.
  // Never clicks what is already done: a second click restarts the player's loading.
  async function loadEpisode(episode, oldSrc) {
    const scope = () => infoEl() || document.body;
    let clicked = false;
    if (episode && findEpisode(scope()) !== episode) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const button = episodeButton(scope(), episode);
        if (!button) break;
        button.scrollIntoView({ block: "nearest", inline: "center" });
        button.click();
        clicked = true;
        if (await waitFor(() => findEpisode(scope()) === episode, 1500)) break;
      }
      await sleep(400); // let the site switch the video to this episode
    }
    // some players start loading on the episode click, others need Play
    // (with no video before, a <video> that appeared means the player is already opening)
    const opening = () => videoWithSource(oldSrc) || (!oldSrc && document.querySelector("video"));
    const alreadyLoading = await waitFor(opening, clicked ? 500 : 100);
    if (!alreadyLoading) {
      const play = await waitFor(() => findPlayButton(scope()), 5000);
      LOG("pressing the site's Play button", play);
      play?.click();
    }
    return waitFor(() => videoWithSource(oldSrc), 15000);
  }

  // After the start: "ok" = time is running, "stuck" = error or loading forever,
  // "left" = you paused it or went elsewhere.
  async function watchPlayback(oldSrc) {
    const url = pageUrl();
    const hardEnd = Date.now() + 45000;
    let end = Date.now() + 15000, video = null, last = 0, ran = 0, loaded = 0, pausedFor = 0;
    while (Date.now() < Math.min(end, hardEnd)) {
      await sleep(500);
      if (pageUrl() !== url) return "left";
      const v = videoWithSource(oldSrc);
      if (!v) continue; // being replaced
      if (v.error) return "stuck";
      if (v.paused) { if ((pausedFor += 500) >= 4000) return "left"; continue; }
      pausedFor = 0;
      const now = v.currentTime;
      if (v === video && now > last && now - last < 2 && (ran += now - last) >= 1) return "ok";
      video = v;
      last = now;
      const buffered = v.buffered?.length ? v.buffered.end(v.buffered.length - 1) : 0;
      if (buffered > loaded + 0.5) { loaded = buffered; end = Date.now() + 15000; } // still downloading
    }
    return "stuck";
  }

  // Last resort: open the page afresh and resume there. Once per page, never a reload loop.
  function reloadAndResume(url = pageUrl()) {
    const last = JSON.parse(sessionStorage.getItem("ycs-retry") || "null");
    if (last && last.url === url && Date.now() - last.at < 90000) return false;
    sessionStorage.setItem("ycs-retry", JSON.stringify({ url, at: Date.now() }));
    LOG("didn't work in place, reloading the page");
    reloading = true; // the dying video must not overwrite the saved spot
    unlockControls();
    exitFill();
    for (const v of document.querySelectorAll("video")) v.pause();
    if (url === pageUrl()) {
      history.replaceState(history.state, "", url + RESUME_HASH);
      location.reload();
    } else {
      location.href = url + RESUME_HASH;
    }
    return true;
  }

  // ---------- resume from the popup ----------
  // popup opens the page with #ycs-resume: select the saved episode, press Play
  let autoResumeDone = false;
  let pageTimer = null;

  let resumeNotice = null;
  const LOCKED_TEXT = "Play and episode buttons are locked for a moment";

  // finished that episode? go to the next one
  const targetOf = (e) => e.type === "series" && e.episode
    ? (e.progress && e.progress.done && e.progress.episode === e.episode ? e.episode + 1 : e.episode)
    : null;

  const spotOf = (e, episode) => {
    if (!e) return "";
    const p = e.progress;
    const time = p && !p.done && p.time >= 15 && (!episode || episode === p.episode) ? ` · ${fmt(p.time)}` : "";
    return (e.type === "series" ? `Season ${e.season} · Episode ${episode || e.episode}` : e.name) + time;
  };

  // as soon as the page opens: say what's happening, lock, and don't wait forever for a title
  function guardResume() {
    if (location.hash !== RESUME_HASH) return;
    allowedCheck = null;
    const url = pageUrl();
    resumeNotice?.hide();
    const n = (resumeNotice = notice("Going back to where you stopped…"));
    canAutoplay().then((ok) => { if (ok) { lockControls(); n.update({ extra: LOCKED_TEXT }); } });
    getAll().then((all) => {
      const e = Object.values(all).find((s) => s.url === url);
      if (e) n.update({ sub: spotOf(e, targetOf(e)) });
    });
    // run() normally waits for the page to stop changing; here look for the title right away
    (async () => {
      const end = Date.now() + 15000;
      while (location.hash === RESUME_HASH && pageUrl() === url && Date.now() < end) {
        await run();
        await sleep(150);
      }
    })().catch(LOG);
    clearTimeout(pageTimer);
    pageTimer = setTimeout(async () => {
      if (autoResumeDone) return;
      n.hide();
      unlockControls();
    }, 15000);
  }

  async function maybeAutoResume() {
    if (autoResumeDone || location.hash !== RESUME_HASH || !state) return;
    autoResumeDone = true;
    const e = (await getAll())[state.info.id];
    if (!e) { autoResumeDone = false; return; } // page still loading (a series can look like a movie at first)
    clearTimeout(pageTimer);
    const url = pageUrl();
    history.replaceState(history.state, "", url);
    const target = targetOf(e);
    const spot = spotOf(e, target);
    const allowed = await canAutoplay();
    if (allowed) lockControls();
    const n = resumeNotice || (resumeNotice = notice("Going back to where you stopped…"));
    n.update({ sub: spot, extra: allowed ? LOCKED_TEXT : "" });
    const hideNotice = n.hide;
    // something went wrong: give the buttons back first, then say why and what to do
    const stop = (why, todo) => { hideNotice(); unlockControls(); warn(why, todo, spot); };
    const gone = () => pageUrl() !== url;
    const scope = () => infoEl() || document.body;
    const byHand = "Pick it yourself: it jumps to your minute when it plays.";
    try {
      await waitFor(siteReady, 8000);
      if (gone()) return;
      if (target) {
        await waitFor(() => detect()?.season === e.season, 1500);
        const season = detect()?.season;
        if (season && season !== e.season) {
          return stop(`You stopped on season ${e.season}, but this page opened season ${season}.`,
            `Choose season ${e.season}, episode ${target}. It jumps to your minute when it plays.`);
        }
        const btn = await waitFor(() => episodeButton(scope(), target), 6000);
        if (gone()) return;
        if (!btn) {
          const total = findTotalEpisodes(scope());
          return total && target > total
            ? stop(`You finished the last episode of season ${e.season}.`, "Choose the next season.")
            : stop(`Episode ${target} didn't show up on the page.`, byHand);
        }
      }
      // maybeSeek() jumps to the time as soon as it plays
      let v = (await loadEpisode(target, "")) || document.querySelector("video");
      if (gone()) return;
      const selected = target && findEpisode(scope());
      if (selected && selected !== target) return stop(`Couldn't switch to episode ${target}.`, byHand);
      if (!v) { reloadAndResume(); return; }
      if (v.paused) {
        const result = await tryPlay(v);
        v = result.video;
        if (gone()) return;
        if (!result.started) {
          const noPermission = result.refused || !allowed;
          LOG("didn't start by itself", noPermission ? "(not allowed to)" : "");
          // not a permission problem: try once with a fresh page
          if (!noPermission && reloadAndResume()) return;
          // Firefox blocks videos with sound that start without a click from you:
          // one big button on the video — clicking it counts as your click.
          hideNotice();
          unlockControls();
          resumeButton(v, { ...e, episode: target, progress: e.progress?.done ? null : e.progress }, noPermission);
          return;
        }
      }
      hideNotice();
      await maybeSeek(v); // in case it started before we were listening
      unlockControls();
      enterFullscreen(v);
      if ((await watchPlayback("")) === "stuck") reloadAndResume();
    } finally {
      hideNotice();
      unlockControls();
    }
  }

  // Starts the video. "started" = it stayed unpaused for a moment. "refused" = the browser doesn't
  // allow it. Other errors (the player swapping its source) just mean: ask again.
  async function tryPlay(video) {
    let v = video, refused = false, played = false, since = null, asked = 0;
    const end = Date.now() + 10000;
    while (Date.now() < end && !refused) {
      if (!v.isConnected) v = videoWithSource() || v;
      if (v.paused && Date.now() - asked >= 1500) {
        asked = Date.now();
        v.play().then(() => { played = true; }, (err) => { if (err.name === "NotAllowedError") refused = true; });
      }
      await sleep(100);
      since = v.paused ? null : since ?? Date.now();
      // (never asked = it was already playing by itself)
      if ((played || !asked) && since && Date.now() - since >= 600) return { started: true, video: v };
    }
    return { started: !refused && !v.paused, refused, video: v };
  }

  // "couldn't do it all": why, what to do, and where you were (bottom-right, closable)
  function warn(why, todo, spot) {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .w{position:relative;width:320px;background:#15161c;color:#eceef2;border:1px solid #f5a524;
          border-radius:12px;padding:12px 34px 12px 14px;box-shadow:0 10px 30px rgba(0,0,0,.5);
          font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
        .k{color:#f5a524;font-size:11px;text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px}
        .y{font-weight:600;margin-bottom:4px}
        .s{color:#8b8f9c;margin-top:6px;font-size:12px}
        button{position:absolute;top:6px;right:6px;width:24px;height:24px;border:0;border-radius:6px;
          background:none;color:#8b8f9c;font-size:16px;cursor:pointer}
      </style>
      <div class="w">
        <div class="k">YouCine Save couldn't finish by itself</div>
        <div class="y"></div><div class="t"></div><div class="s"></div>
        <button title="Close">×</button>
      </div>`;
    root.querySelector(".y").textContent = why;
    root.querySelector(".t").textContent = todo;
    root.querySelector(".s").textContent = spot ? `You were at: ${spot}` : "";
    const close = () => host.remove();
    root.querySelector("button").addEventListener("click", close);
    overlayParent().appendChild(host);
    setTimeout(close, 30000);
    LOG("couldn't finish:", why);
    return close;
  }

  // ---------- fullscreen ----------
  // Real fullscreen only works right after a click from you. When resume starts by itself,
  // the extension puts the WINDOW in fullscreen and makes the player fill it ("fill mode").
  // Esc (or leaving window fullscreen) goes back to normal.
  let fill = null; // { box, fixed: [[el, oldStyle]], windowFs }

  const playerBox = (v) => v.closest(".video-container") || v.parentElement || v;

  async function enterFullscreen(v, fromClick) {
    const box = playerBox(v);
    if (fromClick) {
      try { await box.requestFullscreen(); return; } catch (err) { LOG("fullscreen refused", err && err.name); }
    }
    if (fill) return;
    ensureFillCss();
    // parents with transform/filter would trap a position:fixed child — neutralize them while filling
    const fixed = [];
    for (let el = box.parentElement; el && el !== document.documentElement; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.transform !== "none" || cs.filter !== "none" || cs.perspective !== "none" || /paint|layout|strict|content/.test(cs.contain)) {
        fixed.push([el, el.getAttribute("style")]);
        el.style.setProperty("transform", "none", "important");
        el.style.setProperty("filter", "none", "important");
        el.style.setProperty("perspective", "none", "important");
        el.style.setProperty("contain", "none", "important");
      }
    }
    box.classList.add("ycs-fill");
    document.documentElement.classList.add("ycs-fill-on");
    fill = { box, fixed, windowFs: false };
    try {
      await api.runtime.sendMessage({ type: "youcinesave:windowFullscreen", on: true });
      if (fill) fill.windowFs = true;
    } catch (err) { LOG("window fullscreen failed", err); }
    showCursor(); // starts the hide-after-idle timer
    LOG("fill mode on (Esc to exit)");
  }

  function exitFill() {
    if (!fill) return;
    const f = fill;
    fill = null;
    f.box.classList.remove("ycs-fill");
    document.documentElement.classList.remove("ycs-fill-on");
    for (const [el, style] of f.fixed) style === null ? el.removeAttribute("style") : el.setAttribute("style", style);
    if (f.windowFs) api.runtime.sendMessage({ type: "youcinesave:windowFullscreen", on: false }).catch(() => {});
    clearTimeout(cursorTimer);
    document.documentElement.classList.remove("ycs-nocursor");
    LOG("fill mode off");
  }

  function ensureFillCss() {
    if (document.getElementById("ycs-fill-css")) return;
    const st = document.createElement("style");
    st.id = "ycs-fill-css";
    st.textContent = `
      .ycs-fill{position:fixed!important;inset:0!important;left:0!important;top:0!important;
        width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;
        margin:0!important;padding:0!important;z-index:2147483646!important;background:#000!important;
        transform:none!important;border-radius:0!important}
      .ycs-fill video{width:100%!important;height:100%!important;max-height:none!important;object-fit:contain!important}
      html.ycs-fill-on,html.ycs-fill-on body{overflow:hidden!important}`;
    document.documentElement.appendChild(st);
  }

  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && fill) exitFill(); }, true);
  // left window fullscreen some other way (F11, etc.)
  window.addEventListener("resize", () => {
    if (fill && fill.windowFs && window.fullScreen === false) setTimeout(() => { if (fill && window.fullScreen === false) exitFill(); }, 400);
  });
  // the site's own fullscreen button takes over: drop fill mode underneath it
  document.addEventListener("fullscreenchange", () => { if (document.fullscreenElement && fill) exitFill(); });

  // ---------- hide the cursor in fullscreen ----------
  // Fill mode isn't the site's own fullscreen, so its player hides the controls but not the cursor.
  // While a video plays fullscreen (fill mode or real), the cursor hides after a moment without
  // moving and comes back on any mouse move.
  const CURSOR_IDLE_MS = 2500;
  let cursorTimer = null;

  function fullscreenVideoPlaying() {
    const v = playingVideo();
    if (!v) return false;
    if (fill && fill.box.contains(v)) return true;
    const fs = document.fullscreenElement;
    return !!(fs && (fs === v || fs.contains(v)));
  }

  function showCursor() {
    document.documentElement.classList.remove("ycs-nocursor");
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => {
      if (fullscreenVideoPlaying()) document.documentElement.classList.add("ycs-nocursor");
    }, CURSOR_IDLE_MS);
  }

  (function cursorCss() {
    const st = document.createElement("style");
    st.id = "ycs-cursor-css";
    st.textContent = "html.ycs-nocursor,html.ycs-nocursor *{cursor:none!important}";
    document.documentElement.appendChild(st);
  })();

  for (const ev of ["mousemove", "mousedown", "wheel", "keydown"]) {
    document.addEventListener(ev, () => { if (fill || document.fullscreenElement) showCursor(); }, { capture: true, passive: true });
  }
  // start the idle timer when fullscreen begins / playback resumes; show it again when paused
  document.addEventListener("fullscreenchange", showCursor);
  document.addEventListener("play", showCursor, true);
  document.addEventListener("pause", () => { clearTimeout(cursorTimer); document.documentElement.classList.remove("ycs-nocursor"); }, true);

  // ---------- "starting by itself" notice (center of the page) ----------
  function notice(title) {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .n{display:flex;gap:14px;align-items:center;background:rgba(21,22,28,.96);color:#eceef2;
          border:1px solid #262833;border-radius:14px;padding:14px 20px;
          font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 16px 50px rgba(0,0,0,.6)}
        .sp{width:22px;height:22px;border-radius:50%;border:3px solid #262833;border-top-color:#f5a524;
          animation:r .8s linear infinite;flex:none}
        @keyframes r{to{transform:rotate(360deg)}}
        b{display:block;font-size:14px;font-weight:600}
        span{color:#8b8f9c}
        small{display:block;margin-top:4px;color:#f5a524;font-size:11px}
      </style>
      <div class="n"><div class="sp"></div><div><b></b><span></span><small></small></div></div>`;
    root.querySelector("b").textContent = title;
    overlayParent().appendChild(host);
    const hide = () => host.remove();
    const update = ({ sub, extra }) => {
      if (sub !== undefined) root.querySelector("span").textContent = sub;
      if (extra !== undefined) root.querySelector("small").textContent = extra;
    };
    setTimeout(hide, 30000);
    return { hide, update };
  }

  // The site's main Play button ("Reproduzir"). NOT the episode buttons — the selected
  // episode shows a ▶ icon whose text is "play_arrow", which must not match.
  function findPlayButton(scope) {
    const epRow = scope.querySelector(".q-scrollarea, .eps");
    const candidates = [...scope.querySelectorAll("button")].filter((b) => !(epRow && epRow.contains(b)));
    const label = (b) => text(b).replace(/play_arrow|favorite(_border)?/g, "").trim();
    return candidates.find((b) => /^(reproduzir|assistir|continuar|continue|play|live\.play)\b/i.test(label(b))) || null;
  }

  async function waitFor(fn, timeoutMs) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const r = fn();
      if (r) return r;
      await sleep(100);
    }
    return null;
  }

  // ---------- overlays pinned to the video ----------
  // fullscreen: draw inside the fullscreen element (if it's the <video> itself, nothing can be drawn over it)
  const overlayParent = () => {
    const fs = document.fullscreenElement;
    return fs && fs.tagName !== "VIDEO" ? fs : document.documentElement;
  };

  // keeps `host` at the top-center ("top") or the center ("center") of the video while it exists
  function pinToVideo(host, v, where) {
    const place = () => {
      const r = v && v.isConnected ? v.getBoundingClientRect() : null;
      if (!r || r.width < 50 || r.height < 50) {
        host.style.cssText += ";left:auto;top:auto;right:20px;bottom:20px;transform:none";
        return;
      }
      host.style.left = `${r.left + r.width / 2}px`;
      host.style.top = where === "center" ? `${r.top + r.height / 2}px` : `${Math.max(r.top, 0) + 18}px`;
      host.style.right = host.style.bottom = "auto";
      host.style.transform = where === "center" ? "translate(-50%,-50%)" : "translateX(-50%)";
    };
    place();
    const t = setInterval(() => (host.isConnected ? place() : clearInterval(t)), 200);
  }

  function resumeButton(v, e, noPermission) {
    const p = e.progress;
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        button{display:flex;align-items:center;gap:10px;border:0;cursor:pointer;
          background:#f5a524;color:#111;border-radius:999px;padding:14px 24px;
          font:600 16px system-ui,-apple-system,Segoe UI,sans-serif;
          box-shadow:0 10px 40px rgba(0,0,0,.55)}
        button:hover{filter:brightness(1.08)}
        svg{width:18px;height:18px}
        :host{display:flex;flex-direction:column;align-items:center;gap:10px}
        .tip{background:rgba(21,22,28,.94);color:#eceef2;border-radius:10px;padding:8px 14px;text-align:center;
          font:12px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;width:max-content;max-width:320px}
        .tip button{display:inline;background:none;color:#8b8f9c;padding:0;box-shadow:none;border-radius:0;
          font:inherit;text-decoration:underline;margin-left:6px}
        .tip[hidden]{display:none}
      </style>
      <button class="go"><svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" fill="currentColor"/></svg><span></span></button>
      <div class="tip" hidden>No click next time: 🔒 by the address → Autoplay → Allow Audio and Video<button>Don't show again</button></div>`;
    // only Firefox has that setting; hidden for good once dismissed (the menu still shows the status)
    if (noPermission && initialAutoplay) {
      api.storage.local.get("autoplayTipDismissed").then((d) => { root.querySelector(".tip").hidden = !!d.autoplayTipDismissed; });
      root.querySelector(".tip button").addEventListener("click", (ev) => {
        ev.stopPropagation();
        root.querySelector(".tip").hidden = true;
        api.storage.local.set({ autoplayTipDismissed: true });
      });
    }
    const at = p && !p.done && p.time >= 15 ? ` at ${fmt(p.time)}` : "";
    root.querySelector("span").textContent =
      (e.type === "series" ? `Resume E${e.episode}` : "Resume") + at;
    root.querySelector(".go").addEventListener("click", () => {
      host.remove();
      v.play().catch((err) => LOG("play failed", err));
      enterFullscreen(v, true); // a real click: true fullscreen is allowed here
    });
    // started some other way (e.g. the site's own button): remove it
    v.addEventListener("playing", () => host.remove(), { once: true });
    overlayParent().appendChild(host);
    pinToVideo(host, v, "center");
  }

  // ---------- toast ----------
  // with a video: shown at the top-center of the video; otherwise bottom-right of the page
  function toast(labelFn, s, video, totalMs = 3800) {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .t{display:flex;gap:12px;align-items:center;background:#15161c;color:#eceef2;
          border:1px solid #262833;border-radius:12px;padding:10px 14px 10px 10px;
          font:13px/1.35 system-ui,-apple-system,Segoe UI,sans-serif;max-width:320px;
          box-shadow:0 10px 30px rgba(0,0,0,.45);opacity:0;transform:translateY(8px);
          transition:opacity .25s,transform .25s}
        .t.on{opacity:1;transform:none}
        img{width:36px;height:54px;object-fit:cover;border-radius:6px;background:#262833;flex:none}
        .k{color:#f5a524;font-size:11px;text-transform:uppercase;letter-spacing:.06em}
        .n{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:240px}
        .s{color:#8b8f9c}
      </style>
      <div class="t">
        <img alt="">
        <div><div class="k"></div><div class="n"></div><div class="s"></div></div>
      </div>`;
    root.querySelector(".k").textContent = labelFn(s);
    root.querySelector(".n").textContent = s.name;
    root.querySelector(".s").textContent = s._sub || (s.type === "movie"
      ? "Movie" + (s.duration ? ` · ${s.duration}` : "")
      : `Season ${s.season} · Episode ${s.episode}`);
    if (s.cover) root.querySelector("img").src = s.cover;
    else root.querySelector("img").remove();
    overlayParent().appendChild(host);
    if (video) pinToVideo(host, video, "top");
    const el = root.querySelector(".t");
    requestAnimationFrame(() => el.classList.add("on"));
    setTimeout(() => { el.classList.remove("on"); setTimeout(() => host.remove(), 300); }, totalMs - 300);
  }

  // ---------- one-time migration of entries saved by older versions ----------
  async function migrate() {
    const { series = {}, pending } = await api.storage.local.get(["series", "pending"]);
    let changed = false;
    for (const [id, s] of Object.entries(series)) {
      if (s.type) continue;
      const [host, ...rest] = id.split("|");
      const newId = `${host}|series|${rest.join("|")}`;
      delete series[id];
      if (!series[newId]) series[newId] = { ...s, id: newId, type: "series", episode: s.episode || 1 };
      changed = true;
    }
    if (changed) await api.storage.local.set({ series });
    if (pending) await api.storage.local.remove("pending");
  }

  // ---------- watch for changes (the site switches pages without reloading) ----------
  let timer = null;
  const schedule = () => {
    hookVideos(); // attach to new <video> elements right away
    clearTimeout(timer);
    timer = setTimeout(() => run().catch(LOG), 700);
  };
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  window.addEventListener("load", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("hashchange", () => { autoResumeDone = false; guardResume(); maybeAutoResume(); });
  guardResume();
  migrate().catch((e) => LOG("migration error", e)).finally(schedule);

  // removed in the popup while this tab is open: don't re-add it on this visit
  // (only "Save now" brings it back). Also notices when another tab saved it.
  api.storage.onChanged.addListener((changes) => {
    if (!changes.series || !state) return;
    const now = changes.series.newValue || {};
    if (state.saved && !now[state.info.id]) { state.saved = false; state.dismissed = true; }
    if (!state.saved && now[state.info.id]) state.saved = true;
  });

  // talk to the popup (it only ever messages the active tab)
  // (sendResponse + "return true" works in both Chrome and Firefox)
  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === "youcinesave:status") {
      sendResponse(state && {
        info: state.info, saved: state.saved, dismissed: state.dismissed,
        remainingMs: Math.max(0, DWELL_MS - state.dwell),
      });
      return;
    }
    if (msg.type === "youcinesave:goBack") {
      const mine = state?.info.id === msg.id || owners.get(mainVideo())?.id === msg.id;
      sendResponse(!!mine);
      if (mine) goBack(msg.id).catch(LOG);
      return;
    }
    if (msg.type === "youcinesave:saveNow") {
      if (state) state.dismissed = false;
      commit().then(() => sendResponse(true), () => sendResponse(false));
      return true;
    }
  });
})();
