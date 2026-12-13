// background.js — the only piece of this extension that saves anything.
// Content scripts (content_whatsapp.js / content_gmessages.js) just report what's
// visible on screen; this file decides what's noise vs. what gets saved, and
// performs the actual save. Centralizing that logic here means both content
// scripts share identical filtering behavior without duplicating code.
//
// v1.2.0 (2026-12): saves to the to-do app's own capture address instead of
// straight to Airtable, so it works with the Google Sheets version of the
// list and no longer needs an Airtable token. The request bodies are the same
// as before; only the address and the key changed.

const CAPTURE_BASE = "https://elazar-todo.vercel.app/api/capture";
const HEARTBEAT_TABLE_ID = "tblmmZ3d2aXGxz9Xw"; // "Heartbeat Findings" tab
const ITEMS_TABLE_ID = "tbl5YWY1ZJkyQFqwA"; // "Items" tab — used only for the health-ping record below

// Fields for the Items health-ping record. This writes a single row whose
// "last updated" timestamp is touched every 5 minutes, so the app can tell
// whether the extension is alive. Uses the same type="notes", no-Section
// convention as the status_whatsapp_check / status_messages_check records,
// so it never shows up in the daily to-do email.
const ITEMS_FIELDS = {
  dedupeKey: "fldrkj40W6BEqo7t7",
  title: "fld25jJR1AMopuNxi",
  type: "fldALdjmUxHFSSzFG",
  lastUpdated: "fldKgBZtCvn17zSTz",
};
const HEALTH_PING_KEY = "status_extension_heartbeat";
const HEALTH_PING_ALARM = "healthPing";
const HEALTH_PING_INTERVAL_MIN = 5;

function captureHeaders(config) {
  return { Authorization: `Bearer ${config.captureKey}`, "Content-Type": "application/json" };
}

async function sendHealthPing() {
  const config = await getConfig();
  if (!config.captureKey) return; // nothing to do without a key configured yet

  const body = {
    performUpsert: { fieldsToMergeOn: [ITEMS_FIELDS.dedupeKey] },
    records: [{
      fields: {
        [ITEMS_FIELDS.dedupeKey]: HEALTH_PING_KEY,
        [ITEMS_FIELDS.title]: "Extension heartbeat ping (internal — do not edit)",
        [ITEMS_FIELDS.type]: "notes",
        [ITEMS_FIELDS.lastUpdated]: new Date().toISOString(),
      },
    }],
  };
  try {
    await fetch(`${CAPTURE_BASE}/${ITEMS_TABLE_ID}`, { method: "PATCH", headers: captureHeaders(config), body: JSON.stringify(body) });
  } catch (err) {
    console.warn("[Elazar Assistant] Health ping failed (will retry on next alarm):", err);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(HEALTH_PING_ALARM, { periodInMinutes: HEALTH_PING_INTERVAL_MIN });
  sendHealthPing(); // don't wait for the first alarm to fire
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(HEALTH_PING_ALARM, { periodInMinutes: HEALTH_PING_INTERVAL_MIN });
  sendHealthPing();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEALTH_PING_ALARM) sendHealthPing();
});

// Field IDs for the Heartbeat Findings tab.
const FIELDS = {
  dedupeKey: "fldGtoqozYPr3bhoL",
  source: "fldvUGVp7u4pMrBCy", // "WhatsApp" | "Google Messages"
  summary: "fld7W7fD2mlM9CO3I", // short one-line summary
  detail: "fldjvkxgXdiOOCTkH", // full raw detail
  suggestedSection: "fldtlhhgTksnM9Enj",
  suggestedUrgent: "fldVvf0yUXUm2bNMM", // checkbox
  timestamp: "fldtOHB8lPRkjDd63",
};

const DEFAULT_CONFIG = {
  captureKey: "",
  ignoreList: [],
  exceptionKeywords: ["elazar", "chiro", "chiropractor", "chiropractic", "adjustment", "back pain", "spine"],
  enabled: true,
};

async function getConfig() {
  const stored = await chrome.storage.local.get(["config"]);
  return { ...DEFAULT_CONFIG, ...(stored.config || {}) };
}

async function getLastSeen() {
  const stored = await chrome.storage.local.get(["lastSeen"]);
  return stored.lastSeen || {};
}

async function setLastSeen(lastSeen) {
  await chrome.storage.local.set({ lastSeen });
}

// Small, fast, non-cryptographic hash — just needs to detect "did this text change".
function simpleHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash.toString(36);
}

function normalizeName(name) {
  return (name || "").trim().toLowerCase();
}

function matchesAny(haystack, needles) {
  const h = (haystack || "").toLowerCase();
  return needles.some((n) => n && h.includes(n.toLowerCase()));
}

// Builds a stable-ish dedupe key: same chat + same preview text => same key,
// so re-scanning unchanged content upserts instead of duplicating, and a
// genuinely new message (different preview text) gets its own row.
function buildDedupeKey(source, chatName, previewText) {
  const slug = normalizeName(chatName).replace(/[^a-z0-9]+/g, "").slice(0, 24);
  const h = simpleHash(`${source}::${normalizeName(chatName)}::${previewText || ""}`);
  return `ext_${source === "WhatsApp" ? "wa" : "gm"}_${slug}_${h}`;
}

async function saveFinding(record) {
  const config = await getConfig();
  if (!config.captureKey) {
    console.warn("[Elazar Assistant] No capture key configured — open the extension's Options page to set one up.");
    return { ok: false, reason: "no_key" };
  }

  const body = {
    performUpsert: { fieldsToMergeOn: [FIELDS.dedupeKey] },
    records: [{ fields: record }],
  };

  try {
    const resp = await fetch(`${CAPTURE_BASE}/${HEARTBEAT_TABLE_ID}`, {
      method: "PATCH",
      headers: captureHeaders(config),
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const text = await resp.text();
      console.error("[Elazar Assistant] Save failed:", resp.status, text);
      return { ok: false, reason: `http_${resp.status}`, detail: text };
    }
    return { ok: true };
  } catch (err) {
    console.error("[Elazar Assistant] Save threw:", err);
    return { ok: false, reason: "network_error", detail: String(err) };
  }
}

// Processes a batch of {chatName, previewText, unreadCount, mutedBySource} rows
// reported by a content script for one source ("WhatsApp" or "Google Messages").
async function processScan(source, rows) {
  const config = await getConfig();
  if (!config.enabled) return { processed: 0, skipped: 0, captured: 0 };

  const lastSeen = await getLastSeen();
  let captured = 0;
  let skippedUnchanged = 0;
  let skippedMuted = 0;

  for (const row of rows) {
    const { chatName, previewText, unreadCount, mutedBySource } = row;
    if (!chatName) continue;

    const key = `${source}::${normalizeName(chatName)}`;
    const hash = simpleHash(previewText || "");

    if (lastSeen[key] === hash) {
      skippedUnchanged++;
      continue; // nothing new since last scan
    }

    const onIgnoreList = matchesAny(chatName, config.ignoreList);
    const isMuted = !!mutedBySource || onIgnoreList;
    const hasException = matchesAny(previewText, config.exceptionKeywords) || matchesAny(chatName, config.exceptionKeywords);

    if (isMuted && !hasException) {
      // Muted (by WhatsApp itself or by your own ignore list) and nothing that
      // looks like it's directed at you — stays out of the pipeline entirely.
      lastSeen[key] = hash;
      skippedMuted++;
      continue;
    }

    const capturedAt = new Date().toISOString();
    const detailLines = [
      `${source}, chat "${chatName}"${unreadCount ? ` (${unreadCount} unread)` : ""}${mutedBySource ? " [muted in app]" : ""}`,
      `Preview text: "${previewText || "(no preview text available)"}"`,
    ];
    if (isMuted && hasException) {
      detailLines.push(`⚠ This chat is muted/ignored, but the message matched an exception keyword — surfaced anyway per your "notify me if tagged" rule.`);
    }
    detailLines.push(`Captured by extension at ${capturedAt}.`);

    const record = {
      [FIELDS.dedupeKey]: buildDedupeKey(source, chatName, previewText),
      [FIELDS.source]: source,
      [FIELDS.summary]: `${chatName} — new message`,
      [FIELDS.detail]: detailLines.join("\n"),
      [FIELDS.suggestedSection]: "UNSCREENED (raw capture)",
      [FIELDS.suggestedUrgent]: hasException,
      [FIELDS.timestamp]: capturedAt,
    };

    const result = await saveFinding(record);
    if (result.ok) {
      captured++;
      // Only remember this message as seen once it was actually saved, so a
      // failed save is retried on the next scan instead of being lost.
      lastSeen[key] = hash;
    }
  }

  await setLastSeen(lastSeen);
  return { processed: rows.length, skippedUnchanged, skippedMuted, captured };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === "scan" && message.source && Array.isArray(message.rows)) {
    processScan(message.source, message.rows).then((result) => sendResponse(result));
    return true; // keep the message channel open for the async response
  }
  if (message && message.type === "testConnection") {
    getConfig().then(async (config) => {
      if (!config.captureKey) {
        sendResponse({ ok: false, reason: "no_key" });
        return;
      }
      try {
        const resp = await fetch(`${CAPTURE_BASE}/${HEARTBEAT_TABLE_ID}?maxRecords=1`, { headers: captureHeaders(config) });
        sendResponse({ ok: resp.ok, status: resp.status });
      } catch (err) {
        sendResponse({ ok: false, reason: "network_error", detail: String(err) });
      }
    });
    return true;
  }
});
