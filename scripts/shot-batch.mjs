// Atomic: launch headless Chrome as a child, drive all screenshots, kill Chrome.
// Keeps Chrome alive for the whole batch (detached Chrome gets reaped in this env).
// Usage: node scripts/shot-batch.mjs <port> <outDir> <jobsJsonFile>
//   jobs: [{ name, urlPath, w, h, waitMs?, clicks?[] }, ...]
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const [, , portArg, outDir, jobsFile] = process.argv;
const port = Number(portArg);
const jobs = JSON.parse(fs.readFileSync(jobsFile, "utf8"));
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const prof = path.join(outDir, `.cprof-${port}`);
try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}

const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--disable-extensions",
  "--disable-background-networking", "--disable-sync", "--no-first-run",
  "--no-default-browser-check", "--hide-scrollbars", "--mute-audio",
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`,
  "--remote-allow-origins=*", "about:blank",
], { stdio: "ignore", detached: false });

process.on("exit", () => { try { chrome.kill("SIGKILL"); } catch {} });

// Wait for CDP.
let ver;
for (let i = 0; i < 40; i++) {
  try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); if (ver.webSocketDebuggerUrl) break; } catch {}
  await delay(300);
}
if (!ver) { console.error("CDP never came up"); process.exit(1); }

let msgId = 0;
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });

function send(method, params = {}, sid) { const id = ++msgId; const p = { id, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p)); return id; }
function wait(pred, t = 20000, tag = "") { return new Promise((res, rej) => { const to = setTimeout(() => { ws.removeEventListener("message", h); rej(new Error("timeout:" + tag)); }, t); function h(ev) { let d; try { d = JSON.parse(ev.data); } catch { return; } if (pred(d)) { clearTimeout(to); ws.removeEventListener("message", h); res(d); } } ws.addEventListener("message", h); }); }
async function cmd(method, params, sid, tag) { const id = send(method, params, sid); const r = await wait((d) => d.id === id, 20000, tag || method); if (r.error) throw new Error(method + ": " + r.error.message); return r.result; }
async function evalPage(expr, sid) { const r = await cmd("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: false }, sid, "eval"); return r.result ? r.result.value : undefined; }

async function shoot(job) {
  const url = "http://127.0.0.1:3000" + job.urlPath;
  const width = job.w, height = job.h, waitMs = job.waitMs || 1500, clicks = job.clicks || [];
  const created = await cmd("Target.createTarget", { url }, undefined, "create:" + job.name);
  const targetId = created.targetId;
  const att = await cmd("Target.attachToTarget", { targetId, flatten: true }, undefined, "attach");
  const sid = att.sessionId;
  await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sid, "metrics");

  const probe = `(function(){var b=document.body;return JSON.stringify({h:b?b.scrollHeight:0,t:b?(b.innerText||'').length:0});})()`;
  const deadline = Date.now() + 14000; let stable = 0, lastH = -1;
  while (Date.now() < deadline) {
    let s = {}; try { s = JSON.parse(await evalPage(probe, sid) || "{}"); } catch {}
    const h = s.h || 0, t = s.t || 0;
    if ((h > height + 20 || t > 150) && h === lastH) { stable++; if (stable >= 2) break; } else stable = 0;
    lastH = h; await delay(350);
  }
  await delay(waitMs);
  for (const c of clicks) {
    let expr;
    if (typeof c === "string" && c.startsWith("text=")) {
      const t = c.slice(5);
      // Click the first button/[role=tab]/a whose trimmed text starts with t.
      expr = `(function(){var t=${JSON.stringify(t)};var els=[].slice.call(document.querySelectorAll('button,[role=tab],a'));for(var i=0;i<els.length;i++){var s=(els[i].innerText||els[i].textContent||'').trim();if(s.indexOf(t)===0){els[i].scrollIntoView({block:'center'});els[i].click();return s;}}return false;})()`;
    } else {
      expr = `(function(){var el=document.querySelector(${JSON.stringify(c)});if(el){el.scrollIntoView({block:'center'});el.click();return true;}return false;})()`;
    }
    await evalPage(expr, sid); await delay(1000);
  }
  if (clicks.length) await delay(1400);

  const metrics = await cmd("Page.getLayoutMetrics", {}, sid, "layout");
  const cs = metrics.cssContentSize || metrics.contentSize;
  const fullH = Math.min(Math.ceil(cs.height), 16000);
  async function cap(h, beyond) { const r = await cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: beyond, clip: { x: 0, y: 0, width, height: h, scale: 1 } }, sid, "cap"); return Buffer.from(r.data, "base64"); }
  fs.writeFileSync(path.join(outDir, `${job.name}.png`), await cap(fullH, true));
  fs.writeFileSync(path.join(outDir, `${job.name}--fold.png`), await cap(height, false));
  console.log(`OK ${job.name} full=${width}x${fullH}`);
  await cmd("Target.closeTarget", { targetId }, undefined, "close").catch(() => {});
}

let failed = 0;
for (const job of jobs) {
  try { await shoot(job); }
  catch (e) { failed++; console.error(`FAIL ${job.name}: ${e.message}`); }
}
ws.close();
try { chrome.kill("SIGKILL"); } catch {}
console.log(`DONE ${jobs.length - failed}/${jobs.length}`);
process.exit(0);
