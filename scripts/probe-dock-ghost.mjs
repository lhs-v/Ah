// 일회성 진단 프로브(F-1 §6.6 ③ 검증): /graph?focus=<id>에서
//   ① 도크 필 DOM 존재·가시성·가림 요소(elementFromPoint) ② 유령 실렌더 스크린샷 증거 수집.
// Usage: node scripts/probe-dock-ghost.mjs <focusPaperId> <outDir>
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const [, , focusId, outDirArg] = process.argv;
const outDir = outDirArg;
fs.mkdirSync(outDir, { recursive: true });
const port = 9333;
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const prof = path.join(outDir, `.cprof-${port}`);
try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}

// HEADED=1 — 실창 모드: headless=new에선 그래프 캔버스가 마운트되지 않아(실측) 실제 렌더 검증은 실창으로.
const headed = process.env.HEADED === "1";
const chrome = spawn(CHROME, [
  ...(headed ? ["--window-size=1620,1000", "--window-position=40,40"] : ["--headless=new", "--disable-gpu"]),
  "--disable-extensions",
  "--disable-background-networking", "--disable-sync", "--no-first-run",
  "--no-default-browser-check", "--hide-scrollbars", "--mute-audio",
  `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`,
  "--remote-allow-origins=*", "about:blank",
], { stdio: "ignore", detached: false });
process.on("exit", () => { try { chrome.kill("SIGKILL"); } catch {} });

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

const W = 1600, H = 900;
const url = `http://127.0.0.1:3000/graph?focus=${focusId}`;
const created = await cmd("Target.createTarget", { url: "about:blank" });
const att = await cmd("Target.attachToTarget", { targetId: created.targetId, flatten: true });
const sid = att.sessionId;
await cmd("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false }, sid);
// 콘솔·예외 수집(canvas 미마운트 원인 추적) — 도메인 활성 후 실제 URL로 이동.
const logs = [];
ws.addEventListener("message", (ev) => {
  let d; try { d = JSON.parse(ev.data); } catch { return; }
  if (d.sessionId !== sid) return;
  if (d.method === "Runtime.consoleAPICalled") {
    const args = (d.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
    logs.push(`[console.${d.params.type}] ${args}`.slice(0, 500));
  } else if (d.method === "Runtime.exceptionThrown") {
    const ex = d.params.exceptionDetails;
    logs.push(`[exception] ${ex.text} ${(ex.exception && (ex.exception.description || ex.exception.value)) || ""}`.slice(0, 900));
  } else if (d.method === "Log.entryAdded") {
    logs.push(`[log.${d.params.entry.level}] ${d.params.entry.text}`.slice(0, 500));
  }
});
await cmd("Runtime.enable", {}, sid);
await cmd("Log.enable", {}, sid);
await cmd("Page.enable", {}, sid);
await cmd("Page.navigate", { url }, sid);

// canvas 마운트 대기(동적 import·첫 컴파일 지연 포함) → 이후 focus 폴+centerAt/zoom+점화 여유 4s.
//   (headless=new 환경에선 그래프 캔버스가 마운트되지 않는 것을 실측 — 대기 상한 짧게, DOM 진단은 유효.)
let canvasMs = -1;
{
  const t0 = Date.now();
  while (Date.now() - t0 < 10000) {
    const n = await evalPage(`document.querySelectorAll('canvas').length`, sid);
    if (n > 0) { canvasMs = Date.now() - t0; break; }
    await delay(500);
  }
}
console.log("canvas after ms:", canvasMs);
await delay(4000);
console.log("--- console/exception logs ---");
for (const l of logs.slice(0, 60)) console.log(l);
console.log("--- end logs ---");

const diag = await evalPage(`(function(){
  var out = {};
  var btns = [].slice.call(document.querySelectorAll('button'));
  var pill = null;
  for (var i = 0; i < btns.length; i++) { if ((btns[i].textContent||'').indexOf('지도 밖') >= 0) { pill = btns[i]; break; } }
  out.dockInDom = !!pill;
  if (pill) {
    var r = pill.getBoundingClientRect();
    out.dockRect = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    out.onScreen = r.width > 0 && r.height > 0 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.top >= 0;
    var st = getComputedStyle(pill);
    out.pillStyle = { display: st.display, visibility: st.visibility, opacity: st.opacity };
    var cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    var top = document.elementFromPoint(cx, cy);
    out.elementAtDock = top ? { tag: top.tagName, id: top.id || '', cls: String(top.className||'').slice(0, 60), isPill: (top === pill || pill.contains(top)) } : null;
  }
  var portals = [].slice.call(document.querySelectorAll('nextjs-portal')).map(function(p){ var r = p.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  out.nextjsPortals = portals;
  out.cardOpen = (document.body.innerText||'').indexOf('지도에서 내리기') >= 0;
  out.canvases = document.querySelectorAll('canvas').length;
  return JSON.stringify(out);
})()`, sid);
console.log("DIAG:", diag);

async function cap(name, clip) {
  const r = await cmd("Page.captureScreenshot", { format: "png", clip }, sid, "cap:" + name);
  fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, "base64"));
  console.log("SHOT", name);
}
await cap("probe-full.png", { x: 0, y: 0, width: W, height: H, scale: 1 });
// 좌하단 코너 확대(도크 영역) — 3배율.
await cap("probe-corner.png", { x: 0, y: H - 160, width: 480, height: 160, scale: 3 });
// 중앙부 확대(점화·유령 영역) — 2배율.
await cap("probe-center.png", { x: W / 2 - 450, y: H / 2 - 320, width: 900, height: 640, scale: 2 });

await cmd("Target.closeTarget", { targetId: created.targetId }).catch(() => {});
ws.close();
try { chrome.kill("SIGKILL"); } catch {}
console.log("DONE");
process.exit(0);
