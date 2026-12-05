/* =========================================================================
   Caawiye AI — Side Panel Controller (sidepanel.js)
   Smart Webpage + YouTube + Selection Reader, Memory, & Safe Markdown UI
   ========================================================================= */

const API_BASE = "https://caawiye-ai.onrender.com";
const API_CHAT_URL = `${API_BASE}/api/chat`;

const chat = document.getElementById("chat");
const questionInput = document.getElementById("question");
const sendButton = document.getElementById("sendButton");
const readPageButton = document.getElementById("readPage");
const pageStatusBar = document.getElementById("pageStatus");
const contextBadge = document.getElementById("contextBadge");
const contextText = document.getElementById("contextText");
const onlineDot = document.getElementById("onlineDot");

let pageContext = {
  title: "",
  url: "",
  content: "",
  selectionText: "",
  sourceType: "general",
};

let messages = [];

const ACTION_PROMPTS = {
  summarize: "Fadlan si kooban, nadiif ah, oo qodobbo leh (bullet points) u soo koob nuxurkan Af-Soomaali.",
  translate: "Fadlan qoraalkan iigu turjun Af-Soomaali cad oo dabiici ah.",
  explain: "Fadlan si fudud oo qof walba fahmi karo iigu sharax nuxurkan, tusaalena soo raaci.",
  quiz: "Fadlan ka samee 5 su'aalood oo imtixaan ah (Multiple Choice A, B, C, D) oo ku saabsan nuxurkan, jawaabaha saxda ahna ku qor dhammaadka.",
  email: "Fikradayda hoose ama nuxurkan iigu beddel Email Ingiriisi rasmi ah oo xirfad leh (subject + body).",
};

/* ---- Safe Markdown Renderer (zero innerHTML on untrusted text) ---- */
function appendInlineFormatted(parent, text) {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      const code = document.createElement("code");
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function renderMarkdownSafe(container, rawText) {
  container.textContent = "";
  const lines = String(rawText || "").split(/\r?\n/);
  let currentList = null;

  const flushList = () => {
    if (currentList) {
      container.appendChild(currentList);
      currentList = null;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    const numMatch = trimmed.match(/^\d+\.\s+(.*)$/);

    if (bulletMatch || numMatch) {
      const wantTag = bulletMatch ? "ul" : "ol";
      if (!currentList || currentList.tagName.toLowerCase() !== wantTag) {
        flushList();
        currentList = document.createElement(wantTag);
      }
      const li = document.createElement("li");
      appendInlineFormatted(li, (bulletMatch || numMatch)[1]);
      currentList.appendChild(li);
    } else {
      flushList();
      const p = document.createElement("p");
      appendInlineFormatted(p, trimmed);
      container.appendChild(p);
    }
  }
  flushList();
}

/* ---- Chat UI Helpers ---- */
function setContextBanner(state, badge, text) {
  pageStatusBar.setAttribute("data-state", state);
  contextBadge.textContent = badge;
  contextText.textContent = text;
}

function addMessage(text, sender, isLoading = false) {
  chat.querySelector(".welcome")?.remove();

  const message = document.createElement("div");
  message.className = `message ${sender}-message`;

  if (sender === "user") {
    message.textContent = text;
  } else {
    const body = document.createElement("div");
    body.className = "msg-body";

    if (isLoading) {
      const dots = document.createElement("div");
      dots.className = "typing-dots";
      dots.appendChild(document.createTextNode("Caawiye AI "));
      for (let i = 0; i < 3; i++) dots.appendChild(document.createElement("span"));
      body.appendChild(dots);
    } else {
      renderMarkdownSafe(body, text);
    }
    message.appendChild(body);

    const copyBtn = document.createElement("button");
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.hidden = isLoading;
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(body.innerText);
        copyBtn.textContent = "Copied ✓";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1400);
      } catch {
        copyBtn.textContent = "Failed";
      }
    });
    message.appendChild(copyBtn);
  }

  chat.appendChild(message);
  chat.scrollTop = chat.scrollHeight;
  return message;
}

function updateAiMessage(el, text) {
  const body = el.querySelector(".msg-body");
  const copyBtn = el.querySelector(".copy-btn");
  if (body) renderMarkdownSafe(body, text);
  if (copyBtn) copyBtn.hidden = false;
  chat.scrollTop = chat.scrollHeight;
}

async function saveHistory() {
  await chrome.storage.local.set({
    caawiyeHistory: messages.slice(-40),
  });
}

async function loadHistory() {
  const result = await chrome.storage.local.get("caawiyeHistory");
  messages = result.caawiyeHistory || [];

  if (messages.length > 0) {
    chat.querySelector(".welcome")?.remove();
    for (const msg of messages) {
      addMessage(msg.text, msg.sender);
    }
  }
}

/* ---- In-Page Smart Extractor (100% synchronous for reliable executeScript) ---- */
function extractTabContext() {
  const isYouTube = location.hostname.includes("youtube.com") && location.pathname.includes("/watch");
  const selectionText = window.getSelection()?.toString().trim().slice(0, 12000) || "";

  if (isYouTube) {
    let transcript = "";
    let captionUrl = "";

    // 1) Read open transcript panel if present
    const segs = Array.from(document.querySelectorAll("ytd-transcript-segment-renderer .segment-text"));
    if (segs.length > 0) {
      transcript = segs.map((el) => el.textContent.trim()).join(" ");
    }

    // 2) Extract captionTracks URL from page HTML if available
    if (!transcript) {
      try {
        const html = document.documentElement.innerHTML;
        const marker = '"captionTracks":[';
        const start = html.indexOf(marker);
        if (start !== -1) {
          const arrStart = start + '"captionTracks":'.length;
          let depth = 0;
          let inStr = false;
          let esc = false;
          let end = -1;
          for (let i = arrStart; i < html.length; i++) {
            const ch = html[i];
            if (esc) { esc = false; continue; }
            if (ch === "\\") { esc = true; continue; }
            if (ch === '"') { inStr = !inStr; continue; }
            if (inStr) continue;
            if (ch === "[") depth++;
            else if (ch === "]") {
              depth--;
              if (depth === 0) { end = i + 1; break; }
            }
          }
          if (end !== -1) {
            const tracks = JSON.parse(html.slice(arrStart, end));
            const track = tracks.find((t) => t.languageCode === "en") || tracks[0];
            if (track?.baseUrl) captionUrl = track.baseUrl;
          }
        }
      } catch {
        // Ignore parse error
      }
    }

    const title = (
      document.querySelector("h1.ytd-watch-metadata yt-formatted-string")?.textContent ||
      document.title.replace(" - YouTube", "")
    ).trim();
    const channel = document.querySelector("#channel-name a")?.textContent?.trim() || "";
    const descEl = document.querySelector("#description-inline-expander, #description");
    const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
    const desc = (descEl?.innerText || metaDesc || "").trim().slice(0, 4000);

    const parts = [`YouTube Title: ${title}`];
    if (channel) parts.push(`Channel: ${channel}`);
    if (transcript) {
      parts.push(`Transcript:\n${transcript.slice(0, 22000)}`);
    } else if (desc) {
      parts.push(`Description:\n${desc}`);
    }

    return {
      title,
      url: location.href,
      selectionText,
      content: parts.join("\n\n"),
      captionUrl,
      sourceType: "youtube",
      hasTranscript: Boolean(transcript),
    };
  }

  // Smart Webpage Article Extraction (avoid detached innerText bug)
  const mainRoot =
    document.querySelector("article") ||
    document.querySelector("main") ||
    document.querySelector('[role="main"]');

  let cleanText = "";
  if (mainRoot) {
    const clone = mainRoot.cloneNode(true);
    clone.querySelectorAll("nav, footer, aside, script, style, noscript, iframe").forEach((el) => el.remove());
    cleanText = (clone.textContent || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  }

  if (cleanText.length < 150) {
    cleanText = (document.body?.innerText || document.body?.textContent || "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  return {
    title: document.title,
    url: location.href,
    selectionText,
    content: cleanText.slice(0, 24000),
    captionUrl: "",
    sourceType: "webpage",
    hasTranscript: false,
  };
}

async function readCurrentPage(force = true) {
  try {
    setContextBanner("idle", "SCAN", "Bogga ayaa la akhrinayaa...");

    const [tab] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });

    if (!tab?.id || !tab.url || tab.url.startsWith("chrome://") || tab.url.startsWith("edge://")) {
      throw new Error("Boggan gudaha browser-ka ah lama akhrin karo.");
    }

    if (!force && pageContext.url === tab.url && pageContext.content) {
      return true;
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractTabContext,
    });

    const data = results?.[0]?.result;
    if (!data) throw new Error("Xog lagama helin boggan.");

    // Fetch YouTube captions from extension context (bypasses page CSP)
    if (data.sourceType === "youtube" && !data.hasTranscript && data.captionUrl) {
      try {
        const res = await fetch(`${data.captionUrl}&fmt=json3`);
        if (res.ok) {
          const raw = await res.text();
          if (raw.trim().startsWith("{")) {
            const parsed = JSON.parse(raw);
            const transcript = (parsed.events || [])
              .map((e) => (e.segs || []).map((s) => s.utf8).join(""))
              .join(" ")
              .replace(/\s+/g, " ")
              .trim();
            if (transcript) {
              data.content += `\n\nTranscript:\n${transcript.slice(0, 22000)}`;
              data.hasTranscript = true;
            }
          }
        }
      } catch {
        // Keep title + description fallback
      }
    }

    pageContext = data;

    if (data.sourceType === "youtube") {
      setContextBanner(
        "youtube",
        data.hasTranscript ? "YT + TEXT" : "YOUTUBE",
        data.title || "YouTube Video"
      );
    } else if (data.selectionText) {
      setContextBanner("ready", "SELECTED", `${data.title} (qoraal la xushay)`);
    } else {
      setContextBanner("ready", "PAGE", data.title || data.url);
    }

    return true;
  } catch (error) {
    setContextBanner("error", "ERROR", error.message || "Boggan lama akhrin karo.");
    return false;
  }
}

/* ---- Send Message to Server ---- */
async function sendMessage(customQuestion = null, displayLabel = null) {
  const question = customQuestion || questionInput.value.trim();
  if (!question || sendButton.disabled) return;

  if (!customQuestion) {
    await readCurrentPage(false);
  }

  const shownText = displayLabel || question;
  const historySnapshot = messages.slice(-8);

  messages.push({ text: shownText, sender: "user" });
  addMessage(shownText, "user");

  if (!customQuestion) questionInput.value = "";
  sendButton.disabled = true;

  const loadingEl = addMessage("", "ai", true);

  try {
    const response = await fetch(API_CHAT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question,
        pageTitle: pageContext.title,
        pageUrl: pageContext.url,
        pageContent: pageContext.content,
        selectionText: pageContext.selectionText,
        sourceType: pageContext.sourceType,
        history: historySnapshot,
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Server error.");
    }

    updateAiMessage(loadingEl, data.answer);
    messages.push({ text: data.answer, sender: "ai" });
    await saveHistory();
  } catch (error) {
    updateAiMessage(loadingEl, `Waan ka xumahay: ${error.message}`);
  } finally {
    sendButton.disabled = false;
    questionInput.focus();
  }
}

/* ---- Handle Pending Right-Click Context Menu Task ---- */
async function processPendingTask(task) {
  if (!task || Date.now() - task.timestamp > 30000) return;
  await chrome.storage.local.remove("caawiyePendingTask");

  pageContext = {
    title: task.pageTitle || "",
    url: task.pageUrl || "",
    content: "",
    selectionText: task.selectionText || "",
    sourceType: "selection",
  };

  setContextBanner("ready", "SELECTED", task.selectionText.slice(0, 80));
  const prompt = ACTION_PROMPTS[task.action] || ACTION_PROMPTS.explain;
  const labelMap = {
    explain: "Sharax qoraalka la xushay",
    translate: "Turjun qoraalka la xushay",
    summarize: "Soo koob qoraalka la xushay",
    quiz: "Imtixaan ka samee qoraalka la xushay",
  };
  await sendMessage(prompt, labelMap[task.action] || prompt);
}

/* ---- Event Listeners ---- */
sendButton.addEventListener("click", () => sendMessage());

questionInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});

readPageButton.addEventListener("click", () => readCurrentPage(true));

document.querySelectorAll("[data-action]").forEach((button) => {
  button.addEventListener("click", async () => {
    const action = button.dataset.action;

    if (action === "email") {
      const draft = questionInput.value.trim();
      if (!draft && !pageContext.content && !pageContext.selectionText) {
        questionInput.placeholder = "Halkan ku qor fikraddaada Af-Soomaali, kadib guji Email Qor...";
        questionInput.focus();
        return;
      }
      const prompt = draft
        ? `${ACTION_PROMPTS.email}\n\nFikradda:\n${draft}`
        : ACTION_PROMPTS.email;
      questionInput.value = "";
      await sendMessage(prompt, draft ? `Email Qor: ${draft}` : "Email iiga qor boggan");
      return;
    }

    // Auto-read active tab if URL changed or not yet read
    const ok = await readCurrentPage(false);
    if (!ok && !pageContext.selectionText) return;

    const prompt = ACTION_PROMPTS[action];
    if (prompt) {
      await sendMessage(prompt, button.textContent.trim());
    }
  });
});

document.getElementById("clearChat").addEventListener("click", async () => {
  messages = [];
  await chrome.storage.local.remove("caawiyeHistory");

  chat.innerHTML = `
    <section class="welcome">
      <div class="welcome-orb">
        <img src="assets/icon-128.png" alt="Caawiye AI" class="welcome-logo" />
      </div>
      <h2>Ku soo dhowow Caawiye AI</h2>
      <p>Akhri bogga, soo koob YouTube, samee Quiz, ama turjun qoraal kasta.</p>
      <div class="welcome-hints">
        <span>Tip: Calaamadey qoraal → Right-click → <strong>Caawiye AI</strong></span>
      </div>
    </section>
  `;
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "pendingTask" && msg.task) {
    processPendingTask(msg.task);
  }
});

/* ---- Startup ---- */
async function init() {
  try {
    const res = await fetch(API_BASE);
    onlineDot.classList.toggle("is-offline", !res.ok);
  } catch {
    onlineDot.classList.add("is-offline");
  }

  await loadHistory();

  const stored = await chrome.storage.local.get("caawiyePendingTask");
  if (stored.caawiyePendingTask) {
    await processPendingTask(stored.caawiyePendingTask);
  }
}

init();
