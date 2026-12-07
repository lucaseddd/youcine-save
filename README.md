<img src="docs/img/hero.png" alt="YouCine Save: close the tab, keep your place. The extension menu lists saved series and movies with season, episode and minute.">

<h1 align="center">YouCine Save</h1>

<p align="center">
  <a href="https://addons.mozilla.org/firefox/addon/youcinesave/"><b>Get it for Firefox</b></a> ·
  <a href="../../releases/latest/download/youcine-save-chrome.zip"><b>Download for Chrome</b></a> ·
  <a href="#how-to-install">How to install</a>
</p>

The YouCine app remembers where you stopped, but the website doesn't. If you close the tab, you have to find the series, season, episode and minute again. YouCine Save keeps track of them and takes you back.

**It works only on the YouCine web player**, and you need a YouCine subscription with your account logged in. This is an independent, fan-made project. It is not official and not affiliated with YouCine.

<img src="docs/img/resume.png" alt="Pick a title in the menu, the extension opens the page and presses play, and you are back at the same minute.">

<img src="docs/img/watching.png" alt="While watching: skip the opening with one key, go to the next episode automatically, and undo an accidental episode jump.">

The images use made-up titles and covers.

## Features

### Saving and resuming

- Saves the series, anime and movies you open, with the season, episode and minute of each. Home page banners and recommendations are ignored.
- Click a title in the menu and the extension picks the episode, presses play, jumps to the saved minute and goes fullscreen.
- While it does that, the Play, episode and season buttons are locked for a moment so a stray click can't interfere. This only happens when autoplay is allowed, and they unlock if something goes wrong.
- If you finished an episode, next time it opens the following one.
- You can keep several tabs open without their progress getting mixed up.

### While you watch

- Press `S` to jump 30 seconds ahead, past the opening. Under ✎ you can set another length, in minutes and seconds, for each season of each series. You can also change the key in the menu.
- Auto next episode is off until you turn it on. Under ✎, in **Next episode**, choose how long before the end it moves on and presses play. The setting is per season, and dragging the seek bar to the end yourself doesn't trigger it.
- If you move 2 or more episodes forward or back, it asks whether that was a mistake. One click returns you to the episode and minute you were on.
- The cursor hides in fullscreen when you stop moving the mouse.

### In the menu

- ✎ changes the saved season and episode by hand.
- × removes a title.
- The **CC** button controls subtitles. Crossed out, the extension turns them off for you. White, it leaves them alone. Your choice is remembered.

## How to install

### Firefox (142 or newer)

Install it from [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/youcinesave/). It stays installed and updates by itself.

### Chrome (also Edge, Brave and Opera)

1. Download [`youcine-save-chrome.zip`](../../releases/latest/download/youcine-save-chrome.zip) and extract it (right-click → Extract all).
2. Open `chrome://extensions` (on Edge: `edge://extensions`).
3. Turn on **Developer mode**, in the top-right corner.
4. Click **Load unpacked** and pick the folder you extracted.
5. To pin the icon, click the puzzle piece, then the pin next to *YouCine Save*.

The extension stays installed after you close the browser, as long as you **keep the extracted folder**.

### After installing

Open YouCine and press F5 on tabs that were already open.

## Autoplay

Browsers stop videos with sound from starting by themselves. For resume to be fully automatic, allow autoplay for YouCine only.

- Firefox: on the YouCine site, click the lock icon left of the address → **Autoplay** → **Allow Audio and Video**. The extension menu shows a green *Autoplay on* once it's allowed.
- Chrome: there is no such setting. Chrome usually allows it by itself on sites you use a lot. If it blocks the video, click the **Resume** button that appears on it.

## Privacy

Everything is stored only in your browser, and none of it is sent to the author or to any server. There are no ads or tracking, and the extension needs no account of its own.

The browser warns that the extension can "read data on all websites". It needs that permission to work on YouCine's domain, but it only acts on YouCine title pages. All the code is in [`extensao/`](extensao).

## Common questions

**Nothing showed up in the list.**
A title is saved after its page has been on screen for 20 seconds in a row, or as soon as the video starts playing. If the tab was open before you installed the extension, press F5.

**It saved the wrong episode.**
Click ✎ and fix it. It updates by itself the next time you watch.

**Does it work on phones?**
No, it's for desktop browsers. On phones, the YouCine app already saves your progress.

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
