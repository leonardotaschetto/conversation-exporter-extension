"use strict";

/* Shared between the popup and the background service worker.
   sendMessageInPage is injected into the chat page, so it must stay
   fully self-contained (no references to variables outside it). */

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

