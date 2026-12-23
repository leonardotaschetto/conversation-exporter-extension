"use strict";

/* Background service worker.
   Keeps a Native Messaging connection to the Dart host
   (com.lume.conversation_exporter). The host exposes a local HTTP
   endpoint; commands that arrive there are forwarded here, and this
   worker carries them out in the chat tab and reports the result back. */

importScripts("shared.js");

const HOST_NAME = "com.lume.conversation_exporter";
const PAGE_ORIGINS = ["https://*/*", "http://*/*"];

let nativePort = null;
let hostConfirmed = false;
let lastNativeError = null;
let reconnectDelayMs = 1000;

function connectNative() {
  if (nativePort) return;
  try {
    nativePort = chrome.runtime.connectNative(HOST_NAME);
  } catch (err) {
    lastNativeError = err.message || String(err);
    scheduleReconnect();
    return;
  }

  nativePort.onMessage.addListener((message) => {
    reconnectDelayMs = 1000;
    hostConfirmed = true;
    lastNativeError = null;
    if (message?.tipo === "host-pronto") return;
    return handleNativeCommand(message).catch((err) => {
      replyToHost({
        tipo: "resultado",
        id: message?.id ?? null,
        ok: false,
        reason: err.message || String(err),
      });
    });
  });

  nativePort.onDisconnect.addListener(() => {
    lastNativeError =
      chrome.runtime.lastError?.message ||
      "O host Dart desconectou. Ele está instalado e registrado?";
    nativePort = null;
    hostConfirmed = false;
    scheduleReconnect();
  });

  replyToHost({ tipo: "extensao-conectada", versao: chrome.runtime.getManifest().version });
}

function scheduleReconnect() {
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, 60000);
  setTimeout(connectNative, delay);
}

function replyToHost(message) {
  try {
    nativePort?.postMessage(message);
  } catch (_) {
    /* host went away mid-reply; onDisconnect will handle reconnect */
  }
}

/* The service worker sleeps when idle; an alarm wakes it regularly so
   the native connection is re-established if it dropped. */
chrome.alarms.create("native-keepalive", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "native-keepalive") connectNative();
});
chrome.runtime.onStartup.addListener(connectNative);
chrome.runtime.onInstalled.addListener(connectNative);
connectNative();

/* ------------------------------------------------------------------ */
/* Commands from the Dart host                                        */
/* ------------------------------------------------------------------ */

async function handleNativeCommand(message) {
  if (!message || typeof message !== "object") return;

  switch (message.tipo) {
    case "ping":
      replyToHost({ tipo: "pong", id: message.id ?? null, ok: true });
      return;

    case "status": {
      const tabs = await chrome.tabs.query({});
      replyToHost({
        tipo: "resultado",
        id: message.id ?? null,
        ok: true,
        permissaoPaginas: await hasPagePermission(),
        abas: tabs
          .filter((t) => /^https?:/.test(t.url || ""))
          .map((t) => ({ tabId: t.id, titulo: t.title, url: t.url, ativa: t.active })),
      });
      return;
    }

    case "enviar-no-chat": {
      const texto = String(message.texto ?? "").trim();
      if (!texto) {
        replyToHost({
          tipo: "resultado", id: message.id ?? null, ok: false,
          reason: "Comando sem texto: mande {\"tipo\":\"enviar-no-chat\",\"texto\":\"...\"}.",
        });
        return;
      }
      const outcome = await sendToChatTab(texto, message);
      replyToHost({ tipo: "resultado", id: message.id ?? null, ...outcome });
      return;
    }

    case "atualizar-exportacao":
    case "exportar-conversa": {
      const outcome = await exportFromChatTab(message);
      sendExportResult(message.id ?? null, outcome);
      return;
    }

    default:
      replyToHost({
        tipo: "resultado", id: message.id ?? null, ok: false,
        reason: `Tipo de comando desconhecido: ${message.tipo}`,
      });
  }
}

async function hasPagePermission() {
  try {
    return await chrome.permissions.contains({ origins: PAGE_ORIGINS });
  } catch (_) {
    return false;
  }
}

/* Pick the tab most likely to be the chat: explicit tabId / urlContains
   win, otherwise prefer the active tab and known chat sites, most
   recently used first. */
async function candidateTabs(message) {
  const tabs = (await chrome.tabs.query({})).filter((t) => /^https?:/.test(t.url || ""));

  if (message.tabId != null) {
    return tabs.filter((t) => t.id === message.tabId);
  }
  if (message.urlContains) {
    const needle = String(message.urlContains).toLowerCase();
    return tabs.filter((t) => (t.url || "").toLowerCase().includes(needle));
  }

  const isChat = (t) =>
    /muse|meta\.ai|chatgpt|claude|gemini|chat/.test(`${t.url} ${t.title}`.toLowerCase());
  const score = (t) => (t.active ? 40 : 0) + (isChat(t) ? 30 : 0);

  // Sem alvo explícito, só tenta aba ativa ou aba com cara de chat:
  // sair digitando em qualquer aba com um textarea é receita pra
  // mandar a mensagem no lugar errado.
  return tabs
    .filter((t) => t.active || isChat(t))
    .sort((a, b) => score(b) - score(a) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
}

async function sendToChatTab(texto, message) {
  const candidates = await candidateTabs(message);
  if (!candidates.length) {
    return {
      ok: false,
      reason:
        "Nenhuma aba de chat encontrada. Abra a página do chat, ou mande " +
        "\"urlContains\" / \"tabId\" no comando pra mirar numa aba específica.",
    };
  }

  let lastReason = null;
  for (const tab of candidates) {
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: sendMessageInPage,
        args: [texto],
      });
      const outcome = result?.result;
      if (outcome?.ok) {
        return { ok: true, via: outcome.via, tabId: tab.id, titulo: tab.title, url: tab.url };
      }
      lastReason = outcome?.reason || "Não consegui enviar nesta aba.";
      // Text was typed into this tab: do not try another one, or the
      // message could end up duplicated / in the wrong conversation.
      if (outcome?.inserted) {
        return { ok: false, inserted: true, reason: lastReason, tabId: tab.id, titulo: tab.title, url: tab.url };
      }
    } catch (err) {
      lastReason = err.message || String(err);
      if (/permission|Cannot access|host/i.test(lastReason) && !(await hasPagePermission())) {
        return {
          ok: false,
          reason:
            "Falta permissão pra extensão agir nas páginas sem você clicar nela. " +
            "Abra o painel da extensão e clique em \"Permitir comando externo nas páginas\".",
        };
      }
    }
  }
  return { ok: false, reason: lastReason || "Não consegui enviar em nenhuma aba." };
}

/* ------------------------------------------------------------------ */
/* Export command: scrape the chat tab and return the formatted       */
/* conversation to the Dart host, which writes/updates the file.      */
/* The extension itself cannot overwrite an arbitrary local file.     */
/* ------------------------------------------------------------------ */

function normalizeExportFormat(value) {
  const format = String(value || "md").toLowerCase();
  if (format === "md" || format === "markdown") return "md";
  if (format === "json") return "json";
  if (format === "txt" || format === "texto" || format === "text") return "txt";
  return null;
}

async function exportFromChatTab(message) {
  const formato = normalizeExportFormat(message.formato || message.format);
  if (!formato) {
    return {
      ok: false,
      reason: 'Formato inválido: use "md", "json" ou "txt".',
    };
  }

  const candidates = await candidateTabs(message);
  if (!candidates.length) {
    return {
      ok: false,
      reason:
        "Nenhuma aba de chat encontrada. Abra a página do chat, ou mande " +
        "\"urlContains\" / \"tabId\" no comando pra mirar numa aba específica.",
    };
  }

  const rolar = message.rolar !== false && message.autoScroll !== false;
  let lastReason = null;

  for (const tab of candidates) {
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: scrapeConversation,
        args: [rolar],
      });
      const data = result?.result;
      if (!data?.messages?.length) {
        lastReason = "Nenhuma mensagem encontrada nesta aba.";
        continue;
      }
      return {
        ok: true,
        formato,
        conteudo: formatConversation(data, formato),
        mensagens: data.messages.length,
        titulo: data.title,
        url: data.url,
        metodo: data.method,
        exportadoEm: data.exportedAt,
        tabId: tab.id,
      };
    } catch (err) {
      lastReason = err.message || String(err);
      if (/permission|Cannot access|host/i.test(lastReason) && !(await hasPagePermission())) {
        return {
          ok: false,
          reason:
            "Falta permissão pra extensão agir nas páginas sem você clicar nela. " +
            "Abra o painel da extensão e clique em \"Permitir comando externo nas páginas\".",
        };
      }
    }
  }

  return { ok: false, reason: lastReason || "Não consegui exportar nenhuma aba." };
}

/* Native Messaging messages from the extension are capped at 1 MB, so a
   long conversation goes back to the host in parts; the host reassembles
   it before writing the file. */
function sendExportResult(id, outcome) {
  const conteudo = outcome?.conteudo;
  if (!outcome?.ok || typeof conteudo !== "string" || conteudo.length <= 700000) {
    replyToHost({ tipo: "resultado", id, ...outcome });
    return;
  }

  const chunkSize = 200000;
  const chunks = [];
  for (let start = 0; start < conteudo.length;) {
    let end = Math.min(start + chunkSize, conteudo.length);
    // Não corta um par surrogate (emoji etc.) no meio da fronteira.
    if (end < conteudo.length) {
      const code = conteudo.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end--;
    }
    chunks.push(conteudo.slice(start, end));
    start = end;
  }
  const total = chunks.length;
  chunks.forEach((parte, indice) => {
    replyToHost({
      tipo: "exportacao-parte",
      id,
      indice,
      total,
      conteudo: parte,
    });
  });
  const { conteudo: _omitido, ...rest } = outcome;
  replyToHost({
    tipo: "resultado",
    id,
    ...rest,
    conteudoEmPartes: true,
    partes: total,
  });
}

/* ------------------------------------------------------------------ */
/* Messages from the popup                                            */
/* ------------------------------------------------------------------ */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.tipo === "status-native") {
    hasPagePermission().then((permissaoPaginas) => {
      sendResponse({
        conectado: hostConfirmed,
        ultimoErro: lastNativeError,
        permissaoPaginas,
      });
    });
    return true; // async response
  }
  if (message?.tipo === "reconectar-native") {
    connectNative();
    sendResponse({ conectado: hostConfirmed, ultimoErro: lastNativeError });
  }
});
