// Capture the ⌘K command palette overlay by dispatching Ctrl+K (and a palette:open fallback).
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const port = Number(process.argv[2]);
const outDir = process.argv[3];
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const prof = path.join(outDir, `.cprof-pal-${port}`);
try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--remote-allow-origins=*", "about:blank"], { stdio: "ignore" });
process.on("exit", () => { try { chrome.kill("SIGKILL"); } catch {} });
let ver; for (let i = 0; i < 40; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); if (ver.webSocketDebuggerUrl) break; } catch {} await delay(300); }
let msgId = 0; const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener("open", r, { once: true }));
function send(m, p = {}, s) { const id = ++msgId; const o = { id, method: m, params: p }; if (s) o.sessionId = s; ws.send(JSON.stringify(o)); return id; }
function wait(pred, t = 20000) { return new Promise((res, rej) => { const to = setTimeout(() => { ws.removeEventListener("message", h); rej(new Error("to")); }, t); function h(ev) { let d; try { d = JSON.parse(ev.data); } catch { return; } if (pred(d)) { clearTimeout(to); ws.removeEventListener("message", h); res(d); } } ws.addEventListener("message", h); }); }
async function cmd(m, p, s) { const id = send(m, p, s); const r = await wait(d => d.id === id); if (r.error) throw new Error(m + ":" + r.error.message); return r.result; }
async function ev(e, s) { const r = await cmd("Runtime.evaluate", { expression: e, returnByValue: true }, s); return r.result ? r.result.value : undefined; }

const width = 1440, height = 900;
const c = await cmd("Target.createTarget", { url: "http://127.0.0.1:3000/library" });
const a = await cmd("Target.attachToTarget", { targetId: c.targetId, flatten: true }); const sid = a.sessionId;
await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sid);
for (let i = 0; i < 30; i++) { const t = await ev(`document.body?document.body.innerText.length:0`, sid); if (t > 300) break; await delay(300); }
await delay(1200);

// Try dispatching the app event first (most reliable), then a real Ctrl+K.
await ev(`window.dispatchEvent(new Event('palette:open'))`, sid);
await delay(400);
let open = await ev(`!!document.querySelector('[role=dialog]')`, sid);
if (!open) {
  // Real Ctrl+K
  await cmd("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 2, key: "k", code: "KeyK", windowsVirtualKeyCode: 75 }, sid);
  await cmd("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key: "k", code: "KeyK", windowsVirtualKeyCode: 75 }, sid);
  await delay(500);
  open = await ev(`!!document.querySelector('[role=dialog]')`, sid);
}
// Type a query so results show.
if (open) {
  await ev(`(function(){var i=document.querySelector('[role=dialog] input');if(i){i.focus();}return !!i;})()`, sid);
  for (const ch of ["t", "r", "a", "n", "s"]) {
    await cmd("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch }, sid);
    await cmd("Input.dispatchKeyEvent", { type: "keyUp", key: ch }, sid);
    await delay(120);
  }
  await delay(900);
}
console.log("palette open:", open);
const r2 = await cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, clip: { x: 0, y: 0, width, height, scale: 1 } }, sid);
fs.writeFileSync(path.join(outDir, "16-palette--fold.png"), Buffer.from(r2.data, "base64"));
console.log("OK 16-palette");
await cmd("Target.closeTarget", { targetId: c.targetId }).catch(() => {});
ws.close(); try { chrome.kill("SIGKILL"); } catch {}
process.exit(0);
