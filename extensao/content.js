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
    if (!v || !longVideo(v) || saving) return;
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
      if (e.type === "series") {
        const season = info.season || e.season;
        if (season !== e.season || ep !== e.episode) {
          e.season = season;
          e.episode = ep;
          if (info.totalEpisodes) { e.totalEpisodes = info.totalEpisodes; e.totalFor = season; }
        }
        e.url = info.url || e.url;
      }
      const ended = v.ended || v.currentTime >= v.duration - 30;
      e.progress = {
        season: e.season, episode: e.episode,
        time: Math.floor(v.currentTime), duration: Math.floor(v.duration), done: ended,
      };
      e.updatedAt = Date.now();
      await api.storage.local.set({ series: all });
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
      const p = e && e.progress;
      if (!p || p.done || p.time < 15 || v.currentTime > 10) return;
      if (e.type === "series") {
        const ep = findEpisode(infoEl() || document.body);
        const season = detect()?.season ?? state.info.season;
        if (p.season !== season || (ep && p.episode !== ep)) return; // a different episode is playing
      }
      v.currentTime = Math.max(0, p.time - 3);
      toast(() => "Resumed", { ...e, _sub: `from ${fmt(p.time)}` }, v);
      LOG("resumed at", fmt(p.time));
    } finally {
      settled.add(v);
    }
  }

  const hooked = new WeakSet();
  function hookVideos() {
    for (const v of document.querySelectorAll("video")) {
      if (hooked.has(v)) continue;
      hooked.add(v);
      v.addEventListener("playing", () => { bindOwner(v); maybeSeek(v); });
      v.addEventListener("loadedmetadata", () => { if (!v.paused) { bindOwner(v); maybeSeek(v); } });
      v.addEventListener("pause", () => saveProgress("pause", v).catch(LOG));
      v.addEventListener("ended", () => { saveProgress("ended", v).catch(LOG); if (fill && fill.box.contains(v)) exitFill(); });
      // a new video/episode was loaded into the same <video>: it gets a new owner and may resume again
      v.addEventListener("emptied", () => { resumedVideos.delete(v); settled.delete(v); owners.delete(v); });
      // the player may add or re-enable subtitle tracks at any time
      if (v.textTracks) {
        v.textTracks.addEventListener("addtrack", applySubtitles);
        v.textTracks.addEventListener("change", applySubtitles);
      }
    }
    applySubtitles();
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

  // ---------- resume from the popup ----------
  // popup opens the page with #ycs-resume: select the saved episode, press Play
  let autoResumeDone = false;
  async function maybeAutoResume() {
    if (autoResumeDone || location.hash !== RESUME_HASH || !state) return;
    autoResumeDone = true;
    history.replaceState(history.state, "", pageUrl());
    const e = (await getAll())[state.info.id];
    if (!e) return;
    // finished that episode? go to the next one
    const target = e.type === "series" && e.episode
      ? (e.progress && e.progress.done && e.progress.episode === e.episode ? e.episode + 1 : e.episode)
      : null;
    const p = e.progress;
    const hideNotice = notice(
      "Sit back — starting by itself",
      (target ? `Episode ${target}` : e.name) + (p && !p.done && p.time >= 15 && (!target || target === p.episode) ? ` · ${fmt(p.time)}` : "")
    );
    try {
      await sleep(800);
      const scope = infoEl() || document.body;
      if (target) {
        const btn = episodeButton(scope, target);
        if (btn) { btn.scrollIntoView({ block: "nearest", inline: "center" }); btn.click(); await sleep(1500); }
        else toast(() => "Pick the episode", { ...e, _sub: `Episode ${target} isn't on screen — select it` });
      }
      if (!playingVideo()) {
        const play = findPlayButton(scope);
        LOG("pressing the site's Play button", play);
        if (play) play.click();
      }
      // wait for the player, then start it. maybeSeek() jumps to the time as soon as it plays.
      const v = await waitFor(() => mainVideo() || document.querySelector(".video-container video, video"), 20000);
      if (!v) { LOG("no player appeared"); return; }
      await sleep(500);
      if (v.paused) {
        try {
          await v.play();
        } catch (err) {
          // Firefox blocks videos with sound that start without a click from you:
          // show one big button on the video — clicking it counts as your click.
          LOG("autoplay blocked, showing the resume button", err && err.name);
          hideNotice();
          resumeButton(v, e);
          return;
        }
        // play() "worked" but the player stayed paused (some players do this): offer the button too
        await sleep(2500);
        if (v.paused) { hideNotice(); resumeButton(v, e); return; }
      }
      hideNotice();
      await maybeSeek(v); // in case it started before we were listening
      enterFullscreen(v);
    } finally {
      hideNotice();
    }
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
  function notice(title, sub) {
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
      </style>
      <div class="n"><div class="sp"></div><div><b></b><span></span></div></div>`;
    root.querySelector("b").textContent = title;
    root.querySelector("span").textContent = sub;
    overlayParent().appendChild(host);
    const hide = () => host.remove();
    setTimeout(hide, 30000);
    return hide;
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
      await sleep(250);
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

  function resumeButton(v, e) {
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
      </style>
      <button><svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" fill="currentColor"/></svg><span></span></button>`;
    const at = p && !p.done && p.time >= 15 ? ` at ${fmt(p.time)}` : "";
    root.querySelector("span").textContent =
      (e.type === "series" ? `Resume E${e.episode}` : "Resume") + at;
    root.querySelector("button").addEventListener("click", () => {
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
  function toast(labelFn, s, video) {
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
    setTimeout(() => { el.classList.remove("on"); setTimeout(() => host.remove(), 300); }, 3500);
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
  window.addEventListener("hashchange", () => { autoResumeDone = false; maybeAutoResume(); });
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
    if (msg.type === "youcinesave:saveNow") {
      if (state) state.dismissed = false;
      commit().then(() => sendResponse(true), () => sendResponse(false));
      return true;
    }
  });
})();
