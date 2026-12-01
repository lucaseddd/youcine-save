// YouCine Save — background script (Firefox: background page · Chrome: service worker)
// Pages can only enter fullscreen right after a click from you, so a resume that starts by
// itself can't. The extension CAN put the browser window in fullscreen, so the page asks for that
// and makes the player fill the window.

const api = typeof browser !== "undefined" ? browser : chrome;

// window state before we went fullscreen. Kept in session storage because Chrome's service
// worker is stopped when idle (a plain variable would be forgotten during a long episode).
const memory = new Map();
const session = api.storage && api.storage.session;
const keyOf = (wid) => `prevWindowState:${wid}`;

async function getPrev(wid) {
  if (session) return (await session.get(keyOf(wid)))[keyOf(wid)];
  return memory.get(wid);
}
async function setPrev(wid, state) {
  if (session) return state === undefined ? session.remove(keyOf(wid)) : session.set({ [keyOf(wid)]: state });
  state === undefined ? memory.delete(wid) : memory.set(wid, state);
}

async function handle(msg, sender) {
  const wid = sender.tab.windowId;
  const w = await api.windows.get(wid);
  if (msg.on) {
    if (w.state !== "fullscreen") {
      await setPrev(wid, w.state);
      await api.windows.update(wid, { state: "fullscreen" });
    }
  } else {
    const prev = await getPrev(wid);
    if (prev !== undefined) {
      await setPrev(wid, undefined);
      if (w.state === "fullscreen") await api.windows.update(wid, { state: prev === "fullscreen" ? "normal" : prev });
    }
  }
  return true;
}

// sendResponse + "return true" works in both Chrome and Firefox
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "youcinesave:windowFullscreen" || !sender.tab) return;
  handle(msg, sender).then(sendResponse, (e) => { console.warn("[YouCine Save]", e); sendResponse(false); });
  return true;
});
