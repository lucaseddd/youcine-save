<img src="docs/img/hero.png" alt="YouCine Save: continue where you left off. The extension menu lists saved series and movies with season, episode and minute.">

<h1 align="center">YouCine Save</h1>

<p align="center">
  <a href="https://addons.mozilla.org/firefox/addon/youcinesave/"><b>Get it for Firefox</b></a> ·
  <a href="../../releases/latest/download/youcine-save-chrome.zip"><b>Download for Chrome</b></a> ·
  <a href="#how-to-install">How to install</a>
</p>

The YouCine app remembers where you stopped. The website doesn't: close the tab and you have to find the series, the season, the episode and the minute again. This extension does that for you.

**Works only on the YouCine web player**, with a YouCine subscription and your account logged in. It is an independent, fan-made project, **not official and not affiliated with YouCine**.

<img src="docs/img/resume.png" alt="Pick a title in the menu, the extension opens the page and presses play, and you are back at the same minute.">

<img src="docs/img/watching.png" alt="While watching: skip the opening with one key, go to the next episode automatically, and undo an accidental episode jump.">

The images use made-up titles and covers.

## Features

- **Saves series, anime and movies** you actually opened. Home page banners and recommendations are ignored.
- **Season, episode and minute** for every title.
- **Resume in one click**: picks the episode, presses play, jumps to the minute and goes fullscreen.
- **No accidental clicks**: while it takes you back, the Play, episode and season buttons are locked for a moment (only when autoplay is allowed). They unlock if something goes wrong.
- **Finished an episode?** Next time it goes to the following one.
- **Skip the opening**: press `S` while watching to jump 30 seconds ahead. Under ✎ you can set a different length (minutes and seconds) for each season of each series. The key can be changed in the menu.
- **Auto next episode** (off by default): under ✎, in **Next episode**, choose how long before the end it moves on and presses play. Set per season. It doesn't trigger if you drag the seek bar to the end yourself.
- **Skipped or went back by mistake?** Move 2 or more episodes either way and it asks whether that was a mistake, with one click to return to where you were (episode and minute).
- **Edit by hand**: change the season and episode under ✎.
- **Turn subtitles off automatically**: the **CC** button in the corner of the menu. Crossed out = subtitles are turned off for you. White = subtitles allowed. Your choice is remembered.
- **The cursor hides** in fullscreen when you don't move the mouse.
- **Remove** a title with ×.
- Several tabs open at the same time don't get mixed up.

## How to install

### Firefox (142 or newer)

Install it from **[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/youcinesave/)**. It stays installed and updates by itself.

### Chrome (also Edge, Brave and Opera)

1. Download **[`youcine-save-chrome.zip`](../../releases/latest/download/youcine-save-chrome.zip)** and **extract** it (right-click → Extract all).
2. Open `chrome://extensions` (on Edge: `edge://extensions`).
3. Turn on **Developer mode**, in the top-right corner.
4. Click **Load unpacked** and pick the folder you extracted.
5. Pin the icon: click the puzzle piece, then the pin next to *YouCine Save*.

The extension stays installed after you close the browser. **Don't delete the extracted folder.**

### After installing

Open YouCine and press **F5** on tabs that were already open.

## Autoplay

Browsers block videos with sound that start by themselves. To make resume 100% automatic, allow it for YouCine only:

- **Firefox:** on the YouCine site, click the lock icon left of the address → **Autoplay** → **Allow Audio and Video**.
  The extension menu shows a green *Autoplay on* when it's allowed.
- **Chrome:** has no such setting. Chrome usually allows it by itself on sites you use a lot. If it blocks, the **Resume** button appears: one click and you're set.

## Privacy

- Everything is **stored only in your browser**. Nothing is sent to any server, not even to the author.
- No ads, no tracking, no account.
- The browser warns that the extension can "read data on all websites". It needs that to work on YouCine's domain, but it only does something on YouCine title pages. The code is open: it's all in [`extensao/`](extensao).

## Common questions

**Nothing showed up in the list.**
It only saves after **20 seconds in a row** with the title page on screen, or as soon as the video starts playing. If the tab was open before you installed the extension, press F5.

**It saved the wrong episode.**
Click ✎ and fix it. It updates by itself the next time you watch.

**Does it work on phones?**
No. It's for desktop browsers. On phones, the YouCine app already saves your progress.

**Does it work on other sites?**
No. It was made for the structure of YouCine pages.

## For developers

```
extensao/                 extension code (the same for both browsers)
  manifest.json           Firefox (Manifest V2)
  manifest.chrome.json    Chrome (Manifest V3)
  content.js              detection, saving, resume, fullscreen, subtitles, opening skip, next episode
  background.js           window fullscreen, undoing an episode jump, opening the menu
  popup/                  extension menu
teste/serie-teste.html    test page that mimics a series page
build.mjs                 builds dist/chrome and dist/firefox (+ .zip)
```

```bash
node build.mjs
```

To test without building the packages, Firefox loads `extensao/manifest.json` directly (`about:debugging` → *Load Temporary Add-on*).

---

<sub>Keywords: YouCine continue where you left off · save YouCine progress · YouCine web history · continue watching · YouCine Chrome extension · YouCine Firefox extension · remember episode · resume video · turn off subtitles automatically.</sub>
