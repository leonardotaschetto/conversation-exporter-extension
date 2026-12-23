"use strict";

/* ------------------------------------------------------------------ */
/* This function is injected into the current page and runs there.    */
/* It must be fully self-contained: no references to popup variables. */
/* ------------------------------------------------------------------ */
async function scrapeConversation(autoScroll) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const MESSAGE_SELECTORS = [
    "[data-message-author-role]",
    "[data-message-id]",
    '[data-testid="conversation-turn"]',
    '[data-testid*="message" i]',
    '[role="article"]',
    "article",
    '[class*="message" i]',
    '[class*="chat-bubble" i]',
    '[class*="bubble" i]',
    '[class*="turn" i]',
  ].join(",");

  const UI_NOISE_LINES = new Set([
    "copy", "retry", "regenerate", "like", "dislike", "edit", "share",
    "send", "send message", "attach", "stop generating", "more",
  ]);

  function isVisible(el) {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function cleanText(el) {
    const clone = el.cloneNode(true);
    clone
      .querySelectorAll(
        'button, svg, script, style, nav, textarea, input, select, time, [aria-hidden="true"], [role="toolbar"]'
      )
      .forEach((n) => n.remove());
    // Speaker labels are exported separately, so drop short ones from the text.
    clone
      .querySelectorAll(
        '[class*="author" i], [class*="sender" i], [class*="speaker" i]'
      )
      .forEach((n) => {
        if ((n.textContent || "").trim().length <= 40) n.remove();
      });
    let text = (clone.innerText || clone.textContent || "")
      .replace(/ /g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    // Drop trailing/standalone UI labels such as "Copy" or "Retry".
    text = text
      .split("\n")
      .filter((line) => !UI_NOISE_LINES.has(line.trim().toLowerCase()))
      .join("\n")
      .trim();
    return text;
  }

  function speakerFromString(value) {
    if (!value) return null;
    const v = String(value).toLowerCase();
    if (/\b(system)\b/.test(v)) return "system";
    if (/\b(user|human|you|me|sender-user)\b/.test(v)) return "user";
    if (/\b(assistant|ai|bot|model|muse|agent)\b/.test(v)) return "assistant";
    return null;
  }

  function detectSpeaker(el) {
    // 1. Explicit data attributes on the element or a close ancestor.
    let node = el;
    for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
      for (const attr of [
        "data-message-author-role", "data-author", "data-role",
        "data-sender", "data-speaker", "aria-label",
      ]) {
        const found = speakerFromString(node.getAttribute?.(attr));
        if (found) return found;
      }
      const fromClass = speakerFromString(
        `${node.className || ""} ${node.getAttribute?.("data-testid") || ""}`
      );
      if (fromClass) return fromClass;
    }
    // 2. A small author/name label inside the message.
    const label = el.querySelector(
      '[class*="author" i], [class*="sender" i], [class*="speaker" i], [class*="name" i]'
    );
    if (label) {
      const found = speakerFromString((label.innerText || "").trim());
      if (found) return found;
      const name = (label.innerText || "").trim();
      if (name && name.length <= 40) return name;
    }
    return "unknown";
  }

  function detectTimestamp(el) {
    const time = el.querySelector("time[datetime], time");
    if (time) return time.getAttribute("datetime") || time.innerText.trim() || null;
    const stamped = el.querySelector("[data-timestamp], [class*='timestamp' i]");
    if (stamped) {
      return stamped.getAttribute("data-timestamp") || stamped.innerText.trim() || null;
    }
    return null;
  }

  function collectMessages() {
    const main = document.querySelector('main, [role="main"]');
    let candidates = main ? [...main.querySelectorAll(MESSAGE_SELECTORS)] : [];
    if (candidates.length < 2) {
      candidates = [...document.body.querySelectorAll(MESSAGE_SELECTORS)];
    }

    const usable = [];
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      // Skip the composer / input area and navigation.
      if (el.querySelector('textarea, [contenteditable="true"]')) continue;
      if (el.closest('nav, header, footer, [role="navigation"]')) continue;

      const text = cleanText(el);
      if (!text) continue;

      // Skip list containers that wrap several other messages.
      const inner = [...el.querySelectorAll(MESSAGE_SELECTORS)].filter(
        (child) => child !== el && cleanText(child).length > 20
      );
      if (inner.length >= 2) {
        const innerLength = inner.reduce((sum, c) => sum + cleanText(c).length, 0);
        if (innerLength > text.length * 0.6) continue;
      }
      usable.push({ el, text });
    }

    // De-duplicate nested copies of the same message, keeping the
    // version with the most metadata (speaker / timestamp).
    const byKey = new Map();
    for (const { el, text } of usable) {
      const speaker = detectSpeaker(el);
      const timestamp = detectTimestamp(el);
      const key = text.replace(/\s+/g, " ").toLowerCase();
      const score = (speaker !== "unknown" ? 2 : 0) + (timestamp ? 1 : 0);
      const existing = byKey.get(key);
      if (!existing || score > existing.score) {
        byKey.set(key, { speaker, timestamp, text, score });
      }
    }

    // Drop near-duplicates where one text almost entirely contains another
    // (e.g. a bubble and its parent turn wrapper).
    let messages = [...byKey.values()];
    messages = messages.filter((m, i) => {
      return !messages.some((other, j) => {
        if (i === j) return false;
        const a = m.text.replace(/\s+/g, " ");
        const b = other.text.replace(/\s+/g, " ");
        return b.length > a.length && b.includes(a) && a.length / b.length > 0.85;
      });
    });

    return messages.map(({ speaker, timestamp, text }) => ({ speaker, timestamp, text }));
  }

  function findScrollContainer() {
    const main = document.querySelector('main, [role="main"]');
    const seed = (main || document.body).querySelector(MESSAGE_SELECTORS);
    let node = seed;
    while (node && node !== document.body) {
      if (node.scrollHeight > node.clientHeight + 50) {
        const overflow = getComputedStyle(node).overflowY;
        if (overflow === "auto" || overflow === "scroll") return node;
      }
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  const merged = [];
  const seen = new Set();
  const merge = (batch) => {
    for (const m of batch) {
      const key = `${m.speaker}\n${m.text.replace(/\s+/g, " ").toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(m);
      }
    }
  };

  if (autoScroll) {
    const scroller = findScrollContainer();
    const originalTop = scroller.scrollTop;
    // Go to the top, then step down collecting as messages render.
    // This captures virtualized lists that only keep visible messages in the DOM.
    scroller.scrollTop = 0;
    await sleep(600);
    let lastTop = -1;
    for (let step = 0; step < 200; step++) {
      merge(collectMessages());
      const maxTop = scroller.scrollHeight - scroller.clientHeight;
      if (scroller.scrollTop >= maxTop - 2 || scroller.scrollTop === lastTop) break;
      lastTop = scroller.scrollTop;
      scroller.scrollTop = Math.min(
        maxTop,
        scroller.scrollTop + Math.max(300, scroller.clientHeight * 0.8)
      );
      await sleep(350);
    }
    merge(collectMessages());
    scroller.scrollTop = originalTop;
  } else {
    merge(collectMessages());
  }

  let messages = merged;
  let method = "message-elements";

  // Fallback: no recognizable message elements, so split the main
  // content into text blocks.
  if (messages.length < 2) {
    const main = document.querySelector('main, [role="main"]') || document.body;
    const blocks = (main.innerText || "")
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter((b) => b.length > 1 && !UI_NOISE_LINES.has(b.toLowerCase()));
    if (blocks.length > messages.length) {
      messages = blocks.map((text) => ({ speaker: "unknown", timestamp: null, text }));
      method = "text-blocks-fallback";
    }
  }

  return {
    title: document.title || "Conversation",
    url: location.href,
    exportedAt: new Date().toISOString(),
    method,
    messages: messages.map((m, i) => ({ index: i + 1, ...m })),
  };
}

/* ------------------------------------------------------------------ */
/* Popup side: export the conversation, or send a chat message.       */
/* ------------------------------------------------------------------ */

const statusEl = document.getElementById("status");
const exportBtn = document.getElementById("export");
const sendBtn = document.getElementById("send-message");
const chatMessageEl = document.getElementById("chat-message");

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = kind;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("Nenhuma aba ativa encontrada.");
  if (/^(chrome|edge|about|chrome-extension):/.test(tab.url || "")) {
    throw new Error("O Chrome não deixa extensões rodarem nesta página. Abra a página da conversa e tente de novo.");
  }
  return tab;
}

function speakerLabel(speaker) {
  if (speaker === "user") return "Usuário";
  if (speaker === "assistant") return "Assistente";
  if (speaker === "system") return "Sistema";
  if (speaker === "unknown") return "Desconhecido";
  return speaker;
}

function formatConversation(data, format) {
  if (format === "json") return JSON.stringify(data, null, 2);

  if (format === "md") {
    const lines = [
      `# ${data.title}`,
      "",
      `- Fonte: ${data.url}`,
      `- Exportado em: ${data.exportedAt}`,
      `- Mensagens: ${data.messages.length}`,
      "",
    ];
    for (const m of data.messages) {
      lines.push(`## ${m.index}. ${speakerLabel(m.speaker)}${m.timestamp ? ` — ${m.timestamp}` : ""}`);
      lines.push("", m.text, "");
    }
    return lines.join("\n");
  }

  const lines = [
    data.title,
    `Fonte: ${data.url}`,
    `Exportado em: ${data.exportedAt}`,
    `Mensagens: ${data.messages.length}`,
    "",
  ];
  for (const m of data.messages) {
    lines.push(`[${m.index}] ${speakerLabel(m.speaker)}${m.timestamp ? ` (${m.timestamp})` : ""}`);
    lines.push(m.text, "");
  }
  return lines.join("\n");
}

function download(filename, content, mime) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

exportBtn.addEventListener("click", async () => {
  exportBtn.disabled = true;
  setStatus("Lendo a página…");
  try {
    const tab = await getActiveTab();
    const format = document.getElementById("format").value;
    const autoScroll = document.getElementById("autoscroll").checked;

    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapeConversation,
      args: [autoScroll],
    });

    const data = result?.result;
    if (!data || !data.messages?.length) {
      throw new Error("Nenhuma mensagem encontrada nesta página. Role a conversa pra ela aparecer e tente de novo.");
    }

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const base =
      (data.title || "conversa").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) ||
      "conversa";
    const mime = { md: "text/markdown", json: "application/json", txt: "text/plain" }[format];

    download(`${base}-${stamp}.${format}`, formatConversation(data, format), mime);
    setStatus(
      `Exportei ${data.messages.length} mensage${data.messages.length === 1 ? "m" : "ns"} num arquivo .${format}.` +
        (data.method === "text-blocks-fallback"
          ? "\nObs.: não reconheci os elementos das mensagens, então exportei os blocos de texto da página."
          : ""),
      "ok"
    );
  } catch (err) {
    setStatus(err.message || String(err), "error");
  } finally {
    exportBtn.disabled = false;
  }
});

async function sendChatMessage() {
  const message = chatMessageEl.value.trim();
  if (!message) {
    setStatus("Digite a mensagem na caixa de texto primeiro.", "error");
    chatMessageEl.focus();
    return;
  }
  sendBtn.disabled = true;
  setStatus("Enviando no chat…");
  try {
    const tab = await getActiveTab();
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: sendMessageInPage,
      args: [message],
    });
    const outcome = result?.result;
    if (outcome?.ok) {
      chatMessageEl.value = "";
      setStatus(`Mensagem enviada no chat (via ${outcome.via}).`, "ok");
    } else {
      setStatus(outcome?.reason || "Não consegui enviar a mensagem.", "error");
    }
  } catch (err) {
    setStatus(err.message || String(err), "error");
  } finally {
    sendBtn.disabled = false;
  }
}

sendBtn.addEventListener("click", sendChatMessage);
chatMessageEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) sendChatMessage();
});

/* Status da conexão com o host Dart + permissão de páginas.
   A permissão é opcional e pedida aqui, com clique seu: é ela que
   permite ao comando externo (via host Dart) agir na aba do chat
   sem você precisar clicar na extensão antes. */
const nativeStatusEl = document.getElementById("native-status");
const grantPagesBtn = document.getElementById("grant-pages");

async function refreshNativeStatus() {
  try {
    const status = await chrome.runtime.sendMessage({ tipo: "status-native" });
    nativeStatusEl.textContent = status?.conectado
      ? "Host Dart conectado. Endpoint local: http://127.0.0.1:8765"
      : `Host Dart não conectado.${status?.ultimoErro ? ` (${status.ultimoErro})` : ""} Instale/registre o host e recarregue a extensão.`;
    grantPagesBtn.hidden = Boolean(status?.permissaoPaginas);
  } catch (_) {
    nativeStatusEl.textContent = "Não consegui falar com o background da extensão.";
  }
}

grantPagesBtn.addEventListener("click", async () => {
  const granted = await chrome.permissions.request({
    origins: ["https://*/*", "http://*/*"],
  });
  setStatus(
    granted
      ? "Permissão concedida: o host Dart já pode mandar mensagens no chat."
      : "Permissão negada: o comando externo não vai conseguir agir nas páginas.",
    granted ? "ok" : "error"
  );
  refreshNativeStatus();
});

refreshNativeStatus();
