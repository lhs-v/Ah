// Capture paper-hub tab variants using REAL (trusted) mouse clicks via
// Input.dispatchMouseEvent — programmatic el.click() did not trigger React state.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const port = Number(process.argv[2]);
const outDir = process.argv[3];
const paperId = process.argv[4];
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const prof = path.join(outDir, `.cprof-tabs-${port}`);
try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--remote-allow-origins=*", "about:blank"], { stdio: "ignore" });
process.on("exit", () => { try { chrome.kill("SIGKILL"); } catch {} });

let ver; for (let i = 0; i < 40; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); if (ver.webSocketDebuggerUrl) break; } catch {} await delay(300); }
let msgId = 0; const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener("open", r, { once: true }));
function send(m, p = {}, s) { const id = ++msgId; const o = { id, method: m, params: p }; if (s) o.sessionId = s; ws.send(JSON.stringify(o)); return id; }
function wait(pred, t = 20000, tag = "") { return new Promise((res, rej) => { const to = setTimeout(() => { ws.removeEventListener("message", h); rej(new Error("to:" + tag)); }, t); function h(ev) { let d; try { d = JSON.parse(ev.data); } catch { return; } if (pred(d)) { clearTimeout(to); ws.removeEventListener("message", h); res(d); } } ws.addEventListener("message", h); }); }
async function cmd(m, p, s, tag) { const id = send(m, p, s); const r = await wait(d => d.id === id, 20000, tag || m); if (r.error) throw new Error(m + ":" + r.error.message); return r.result; }
async function ev(e, s) { const r = await cmd("Runtime.evaluate", { expression: e, returnByValue: true }, s); return r.result ? r.result.value : undefined; }

const width = 1440, height = 900;
async function clickTabAndShoot(tabText, name) {
  const c = await cmd("Target.createTarget", { url: `http://127.0.0.1:3000/papers/${paperId}` });
  const a = await cmd("Target.attachToTarget", { targetId: c.targetId, flatten: true }); const sid = a.sessionId;
  await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sid);
  // wait for hydration
  for (let i = 0; i < 30; i++) { const t = await ev(`document.body?document.body.innerText.length:0`, sid); if (t > 300) break; await delay(300); }
  await delay(1500);
  // Get tab center coords.
  const box = await ev(`(function(){var tabs=[].slice.call(document.querySelectorAll('[role=tab]'));for(var i=0;i<tabs.length;i++){var s=(tabs[i].innerText||'').trim();if(s.indexOf(${JSON.stringify(tabText)})===0){var r=tabs[i].getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2});}}return null;})()`, sid);
  if (box) {
    const { x, y } = JSON.parse(box);
    await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sid);
    await cmd("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sid);
    await cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sid);
    await delay(1200);
  }
  const active = await ev(`(function(){var t=document.querySelector('[role=tab][aria-selected=true]');return t?(t.innerText||'').trim():'?';})()`, sid);
  const metrics = await cmd("Page.getLayoutMetrics", {}, sid);
  const cs = metrics.cssContentSize || metrics.contentSize;
  const fullH = Math.min(Math.ceil(cs.height), 16000);
  const r1 = await cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: fullH, scale: 1 } }, sid);
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(r1.data, "base64"));
  const r2 = await cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, clip: { x: 0, y: 0, width, height, scale: 1 } }, sid);
  fs.writeFileSync(path.join(outDir, `${name}--fold.png`), Buffer.from(r2.data, "base64"));
  console.log(`OK ${name} active='${active}' full=${width}x${fullH}`);
  await cmd("Target.closeTarget", { targetId: c.targetId }).catch(() => {});
}

await clickTabAndShoot("관계", "06-paper-relations");
await clickTabAndShoot("참고문헌", "07-paper-references");
await clickTabAndShoot("하이라이트", "08-paper-highlights");
ws.close(); try { chrome.kill("SIGKILL"); } catch {}
process.exit(0);
