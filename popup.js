"use strict";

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
