"use strict";

/* Shared between the popup and the background service worker.
   scrapeConversation and sendMessageInPage are injected into the chat
   page, so they must stay fully self-contained (no references to
   variables outside them). formatConversation is used by both the
   popup download and the external export command. */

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

/* ------------------------------------------------------------------ */
/* Also injected into the page: type a message into the chat box      */
/* and send it. Must be fully self-contained, like the scraper.       */
/* ------------------------------------------------------------------ */
async function sendMessageInPage(message) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isVisible(el) {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function composerText(el) {
    return ("value" in el ? el.value : el.innerText || el.textContent || "").trim();
  }

  /* --- 1. Find the chat composer ---------------------------------- */
  const candidates = [
    ...document.querySelectorAll(
      'textarea, [contenteditable="true"], [contenteditable=""], input[type="text"]'
    ),
  ].filter((el) => isVisible(el) && !el.disabled && !el.readOnly);

  function composerScore(el) {
    const hint = [
      el.getAttribute("placeholder"), el.getAttribute("aria-label"),
      el.getAttribute("data-testid"), el.className, el.id,
    ].join(" ").toLowerCase();
    const rect = el.getBoundingClientRect();
    let score = 0;
    if (/message|mensagem|chat|ask|prompt|digite|type|pergunte|converse/.test(hint)) score += 50;
    if (/search|busca|pesquis|filter|filtro/.test(hint)) score -= 80;
    if (el.tagName === "TEXTAREA") score += 10;
    if (el.isContentEditable) score += 5;
    score += (rect.top / Math.max(window.innerHeight, 1)) * 20; // lower on page = likelier composer
    score += Math.min(rect.width / 50, 10);
    return score;
  }

  const composer = candidates.sort((a, b) => composerScore(b) - composerScore(a))[0];
  if (!composer) {
    return { ok: false, inserted: false, reason: "Não encontrei a caixa de mensagem do chat nesta página." };
  }

  /* --- 2. Type the message into it -------------------------------- */
  composer.scrollIntoView?.({ block: "center" });
  composer.focus();
  const existing = composerText(composer);
  const fullText = existing ? `${existing}\n${message}` : message;

  if ("value" in composer) {
    // Use the native setter so React/Vue controlled inputs notice the change.
    const proto = composer.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(composer, fullText);
    else composer.value = fullText;
    composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: message }));
    composer.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    // contenteditable (Lexical, ProseMirror, etc.): insert at the caret.
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(composer);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    const inserted = typeof document.execCommand === "function" && document.execCommand(
      "insertText", false, existing ? `\n${message}` : message
    );
    if (!inserted) {
      composer.textContent = fullText;
      composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: message }));
    }
  }
  await sleep(300);

  if (!composerText(composer).includes(message.trim())) {
    return { ok: false, inserted: false, reason: "Encontrei a caixa do chat, mas não consegui digitar nela." };
  }

  /* --- 3. Find and click the send button --------------------------- */
  function sendButtonScore(btn) {
    const label = [
      btn.getAttribute("aria-label"), btn.getAttribute("title"),
      btn.getAttribute("data-testid"), btn.innerText,
    ].join(" ").toLowerCase().trim();
    let score = 0;
    if (/\b(send|enviar|submit)\b/.test(label)) score += 60;
    if (btn.type === "submit") score += 25;
    if (/attach|anexo|mic|microfone|voice|voz|emoji|plus|mais/.test(label)) score -= 60;
    // Prefer buttons inside the same form / container as the composer.
    let node = composer;
    for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
      if (node.contains(btn)) { score += 30 - depth * 4; break; }
    }
    const a = composer.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    const distance = Math.hypot(b.left - a.right, b.top - a.top);
    score += Math.max(0, 20 - distance / 40);
    return score;
  }

  function findSendButton() {
    const buttons = [...document.querySelectorAll('button, [role="button"]')]
      .filter((btn) => isVisible(btn) && !btn.disabled && btn.getAttribute("aria-disabled") !== "true")
      .map((btn) => ({ btn, score: sendButtonScore(btn) }))
      .filter(({ score }) => score > 20)
      .sort((a, b) => b.score - a.score);
    return buttons[0]?.btn || null;
  }

  const wasSent = () => !composerText(composer).includes(message.trim());

  // The button may enable only after the page processes the input event.
  let sendButton = null;
  for (let attempt = 0; attempt < 20 && !sendButton; attempt++) {
    sendButton = findSendButton();
    if (!sendButton) await sleep(100);
  }

  if (sendButton) {
    sendButton.click();
    await sleep(600);
    if (wasSent()) return { ok: true, inserted: true, via: "botão de enviar" };
  }

  /* --- 4. Fallbacks: form submit, then Enter ----------------------- */
  const form = composer.closest("form");
  if (form) {
    form.requestSubmit ? form.requestSubmit() : form.submit();
    await sleep(600);
    if (wasSent()) return { ok: true, inserted: true, via: "submit do formulário" };
  }

  for (const type of ["keydown", "keypress", "keyup"]) {
    composer.dispatchEvent(new KeyboardEvent(type, {
      key: "Enter", code: "Enter", keyCode: 13, which: 13,
      bubbles: true, cancelable: true,
    }));
  }
  await sleep(600);
  if (wasSent()) return { ok: true, inserted: true, via: "Enter" };

  return {
    ok: false,
    inserted: true,
    reason: "Digitei a mensagem na caixa do chat, mas não consegui clicar em enviar. É só apertar Enter lá.",
  };
}

