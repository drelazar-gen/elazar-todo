const DEFAULT_KEYWORDS = ["elazar", "chiro", "chiropractor", "chiropractic", "adjustment", "back pain", "spine"];

async function load() {
  const stored = await chrome.storage.local.get(["config"]);
  const config = stored.config || {};
  document.getElementById("key").value = config.captureKey || "";
  document.getElementById("ignoreList").value = (config.ignoreList || []).join("\n");
  document.getElementById("keywords").value = (config.exceptionKeywords || DEFAULT_KEYWORDS).join("\n");
}

function linesToArray(text) {
  return text.split("\n").map((l) => l.trim()).filter(Boolean);
}

async function save() {
  const stored = await chrome.storage.local.get(["config"]);
  const old = stored.config || {};
  const config = {
    captureKey: document.getElementById("key").value.trim(),
    ignoreList: linesToArray(document.getElementById("ignoreList").value),
    exceptionKeywords: linesToArray(document.getElementById("keywords").value),
    enabled: old.enabled === undefined ? true : old.enabled,
  };
  // The old Airtable token is no longer used, so it isn't kept.
  await chrome.storage.local.set({ config });
  const el = document.getElementById("saveStatus");
  el.textContent = "Saved.";
  setTimeout(() => (el.textContent = ""), 2000);
}

async function testConnection() {
  await save(); // make sure the key being tested is the one just typed in
  const statusEl = document.getElementById("status");
  statusEl.className = "";
  statusEl.textContent = "Testing…";
  statusEl.style.display = "block";

  chrome.runtime.sendMessage({ type: "testConnection" }, (result) => {
    if (result && result.ok) {
      statusEl.className = "ok";
      statusEl.textContent = "Connected — the to-do app accepted the key.";
    } else {
      statusEl.className = "err";
      statusEl.textContent = `Failed (${result ? result.reason || result.status : "no response"}). Check that the key matches CAPTURE_KEY in Vercel.`;
    }
  });
}

document.getElementById("saveBtn").addEventListener("click", save);
document.getElementById("testBtn").addEventListener("click", testConnection);
load();
