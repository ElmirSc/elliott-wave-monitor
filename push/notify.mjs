// Push-Versand für die Web-App (läuft als GitHub-Action im Pages-Repo).
// Rechnet mit derselben elliott.js wie die App, vergleicht mit dem letzten Stand
// und schickt bei Statuswechsel eine Web-Push-Nachricht an alle hinterlegten Geräte.
//
// Umgebung:
//   STATE_FILE          JSON mit dem letzten Stand (wird überschrieben)
//   PUSH_SUBSCRIPTIONS  JSON: ein Abo-Objekt oder eine Liste davon (aus der App kopiert)
//   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
//   APP_URL             Adresse der App (Link in der Nachricht)
//   TEST=true           immer eine Nachricht mit dem aktuellen Stand senden
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import webpush from "web-push";

const here = path.dirname(fileURLToPath(import.meta.url));
// im Pages-Repo liegt elliott.js eine Ebene höher, im Projekt unter web/
const lib = [path.join(here, "..", "elliott.js"), path.join(here, "..", "web", "elliott.js")].find(fs.existsSync);
await import(pathToFileURL(lib).href);
const EW = globalThis.EW;

const SYMBOLS = ["SOL/USDT", "BTC/USDT", "ETH/USDT"];
const stateFile = process.env.STATE_FILE || path.join(here, "state.json");
const appUrl = process.env.APP_URL || "./";
const test = process.env.TEST === "true";

const old = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8") || "{}") : {};
const now = {};
for (const sym of SYMBOLS) {
  const df = await EW.loadWeekly(sym, 500);
  const r = EW.analyze(sym, df);
  now[sym] = { status: r.signal.status, level: r.signal.level, price: df.c[df.c.length - 1],
               trigger: r.signal.trigger ? r.signal.trigger.p : null };
  console.log(`${sym}: ${now[sym].status} (Preis ${now[sym].price})`);
}

const changes = SYMBOLS.filter((s) => old[s] && old[s].status !== now[s].status);
const fmt = (x) => "$" + x.toLocaleString("en-US", { maximumFractionDigits: x >= 1000 ? 0 : 2 });
let msg = null;
if (changes.length) {
  const confirmed = changes.filter((s) => now[s].level === "confirmed");
  msg = {
    title: confirmed.length ? `LONG-Signal bestätigt: ${confirmed.map((s) => s.split("/")[0]).join(", ")}` : "EW Monitor: Status geändert",
    body: changes.map((s) => `${s.split("/")[0]}: ${old[s].status} → ${now[s].status} (${fmt(now[s].price)})`).join("\n"),
    tag: "ew-status-" + Date.now(),
  };
} else if (test) {
  msg = { title: "EW Monitor – Test", body: SYMBOLS.map((s) => `${s.split("/")[0]}: ${now[s].status}`).join("\n"), tag: "ew-test" };
}

if (!Object.keys(old).length && !test) console.log("Erster Lauf: Stand gespeichert, keine Nachricht.");

if (msg) {
  let subs = [];
  try { subs = JSON.parse(process.env.PUSH_SUBSCRIPTIONS || "[]"); } catch { console.log("PUSH_SUBSCRIPTIONS ist kein gültiges JSON"); }
  if (!Array.isArray(subs)) subs = [subs];
  if (!subs.length) console.log("Keine Geräte hinterlegt (Secret PUSH_SUBSCRIPTIONS fehlt).");
  webpush.setVapidDetails(appUrl.startsWith("https://") ? appUrl : "https://elmirsc.github.io/elliott-wave-monitor/",
                          process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, JSON.stringify({ ...msg, url: appUrl }), { TTL: 60 * 60 * 24 });
      console.log("Gesendet an", new URL(sub.endpoint).host);
    } catch (e) {
      console.log("Senden fehlgeschlagen:", e.statusCode || "", e.body || e.message);
      process.exitCode = 1;
    }
  }
} else {
  console.log("Keine Änderung, keine Nachricht.");
}

fs.writeFileSync(stateFile, JSON.stringify({ ...now, _at: new Date().toISOString() }, null, 1));
