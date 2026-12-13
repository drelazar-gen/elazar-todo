// content_whatsapp.js
// Reads the WhatsApp Web chat list and reports rows to background.js.
// Selectors below were confirmed live against WhatsApp Web on 2026-08-23
// (fallbacks added 2026-12-13, used only when those find no chats) —
// WhatsApp changes their markup periodically without notice, so if capture
// stops working, this is the first file to check (see README "Troubleshooting").

const SELECTORS = {
  pane: '[data-testid="chat-list"], #pane-side',
  row: '[data-testid="cell-frame-container"]',
  title: '[data-testid="cell-frame-title"]',
  secondary: '[data-testid="cell-frame-secondary"]',
  unreadBadge: '[data-testid="icon-unread-count"]',
  mutedIcon: '[data-testid="mute-notifications-refreshed"]',
};

// Fallbacks for when WhatsApp drops its data-testid labels (it has done this
// before without notice). These lean on structure WhatsApp needs for screen
// readers, which changes less often.
const FALLBACK = {
  row: '[role="listitem"], [role="row"]',
  titled: 'span[title]',
  unreadBadge: '[aria-label*="unread" i]',
  mutedIcon: '[data-icon*="mute" i]',
  // Ticks next to the last message mean Elazar sent it himself.
  outgoingTick: '[data-icon^="status-" i], [data-icon*="dblcheck" i], [data-icon$="-check" i], [data-icon="msg-time" i]',
};

const SCAN_INTERVAL_MS = 20000; // periodic fallback scan, in addition to the live observer

function scanRows() {
  const pane = document.querySelector(SELECTORS.pane);
  if (!pane) return [];

  let rows = pane.querySelectorAll(SELECTORS.row);
  const usingFallback = rows.length === 0;
  if (usingFallback) rows = pane.querySelectorAll(FALLBACK.row);
  const results = [];

  rows.forEach((row) => {
    if (usingFallback) {
      const fb = scanRowFallback(row);
      if (fb) results.push(fb);
      return;
    }
    const titleEl = row.querySelector(SELECTORS.title);
    const secondaryEl = row.querySelector(SELECTORS.secondary);
    const unreadEl = row.querySelector(SELECTORS.unreadBadge);
    const mutedEl = row.querySelector(SELECTORS.mutedIcon);

    // Two fixes here, found 2026-08-24 after discovering zero WhatsApp
    // captures had EVER succeeded despite the extension "running":
    //   1. WhatsApp now wraps the visible chat name in a `span[dir="auto"]`
    //      child of cell-frame-title; a sibling screen-reader-only span
    //      carries "N unread messages" and was polluting/blanking the name
    //      when read off the parent element directly. Target that span.
    //   2. `.innerText` returns "" for elements in a background/inactive
    //      browser tab (confirmed live) — which is the NORMAL state for
    //      this tab, since a capture extension isn't meant to need focus.
    //      `.textContent` doesn't have this problem, so use it everywhere
    //      here instead of `.innerText`.
    const nameEl = titleEl ? (titleEl.querySelector('span[dir="auto"]') || titleEl) : null;
    const chatName = nameEl ? (nameEl.getAttribute("title") || nameEl.textContent || "").trim() : "";
    const previewText = secondaryEl ? secondaryEl.textContent.trim() : "";
    if (!chatName) return;

    const unreadCount = unreadEl ? parseInt((unreadEl.textContent || "").replace(/[^\d]/g, ""), 10) || 1 : 0;
    const mutedBySource = !!mutedEl;
    const outgoing = !!row.querySelector(FALLBACK.outgoingTick);

    results.push({ chatName, previewText: outgoing ? `You: ${previewText}` : previewText, unreadCount, mutedBySource });
  });

  return results;
}

// Reads one chat row without data-testid labels: the first titled span is the
// chat name, the last one (if different) is the last message.
function scanRowFallback(row) {
  const titled = Array.from(row.querySelectorAll(FALLBACK.titled))
    .map((el) => (el.getAttribute("title") || el.textContent || "").trim())
    .filter(Boolean);
  const chatName = titled[0] || "";
  if (!chatName) return null;
  const last = titled.length > 1 ? titled[titled.length - 1] : "";
  const previewText = last && last !== chatName ? last : "";
  const unreadEl = row.querySelector(FALLBACK.unreadBadge);
  const unreadCount = unreadEl
    ? parseInt(((unreadEl.textContent || unreadEl.getAttribute("aria-label") || "").match(/\d+/) || ["1"])[0], 10) || 1
    : 0;
  const mutedBySource = !!row.querySelector(FALLBACK.mutedIcon);
  const outgoing = !!row.querySelector(FALLBACK.outgoingTick);
  return { chatName, previewText: outgoing ? `You: ${previewText}` : previewText, unreadCount, mutedBySource };
}

function runScan() {
  const rows = scanRows();
  if (rows.length === 0) return;
  try {
    chrome.runtime.sendMessage({ type: "scan", source: "WhatsApp", rows }, () => {
      // Swallow "receiving end does not exist" errors that can happen right after
      // the service worker spins down between events — the next scan will retry.
      void chrome.runtime.lastError;
    });
  } catch (err) {
    // "Extension context invalidated" — thrown when the extension was
    // reloaded (e.g. after an update) while this tab's content script is
    // still the OLD, orphaned instance from before the reload. Harmless:
    // the next full reload of this tab re-injects the current script and
    // clears it. Swallow it here instead of letting it surface as a scary
    // entry in chrome://extensions' "Errors" panel.
  }
}

// Live capture: fires quickly when the chat list re-renders (new message, new unread count).
function attachObserver() {
  const pane = document.querySelector(SELECTORS.pane);
  if (!pane) {
    setTimeout(attachObserver, 3000); // WhatsApp Web hasn't finished loading yet
    return;
  }
  const observer = new MutationObserver(() => {
    clearTimeout(attachObserver._debounce);
    attachObserver._debounce = setTimeout(runScan, 800);
  });
  observer.observe(pane, { childList: true, subtree: true, characterData: true });
  runScan();
}

attachObserver();
setInterval(runScan, SCAN_INTERVAL_MS); // fallback in case the observer misses a render
