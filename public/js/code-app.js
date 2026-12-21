(function () {
  "use strict";
  window.onerror = function (msg, src, line, col) {
    showErr(String(msg) + "  @ " + (line || 0) + ":" + (col || 0));
    return false;
  };
  function showErr(t) {
    var box = document.getElementById("errbox");
    box.style.display = "block";
    while (box.childNodes.length >= 5) { box.removeChild(box.firstChild); }
    var item = document.createElement("div");
    item.className = "erritem";
    item.appendChild(document.createTextNode("JS-Fehler: " + t));
    var b = document.createElement("button");
    b.type = "button";
    b.appendChild(document.createTextNode("\u00d7"));
    b.onclick = function () { box.removeChild(item); if (!box.childNodes.length) { box.style.display = "none"; } };
    item.appendChild(b);
    box.appendChild(item);
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }
  var CHEV = '<span class="chev"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></span>';
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
  var LS = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} },
    remove: function (k) { try { window.localStorage.removeItem(k); } catch (e) {} }
  };
  function xhr(method, url, data, cb) {
    var x = new XMLHttpRequest();
    x.open(method, url, true);
    x.timeout = 60000;
    if (data !== null && data !== undefined) { x.setRequestHeader("Content-Type", "application/json"); }
    x.onreadystatechange = function () {
      if (x.readyState !== 4) { return; }
      var body = null;
      try { body = JSON.parse(x.responseText); } catch (e) {}
      if (x.status >= 200 && x.status < 300) { cb(null, body); }
      else { cb((body && body.error) || ("HTTP " + x.status), body); }
    };
    x.onerror = function () { cb("Netzwerkfehler"); };
    x.ontimeout = function () { cb("Zeitüberschreitung"); };
    x.send(data !== null && data !== undefined ? JSON.stringify(data) : null);
  }
  function readSandboxTabs() {
    try {
      var tabs = JSON.parse(LS.get("cc_sandbox_tabs") || "{}");
      return tabs && typeof tabs === "object" && !Array.isArray(tabs) ? tabs : {};
    }
    catch (e) { return {}; }
  }

  var EFFORTS = [["low", "Niedrig"], ["medium", "Mittel"], ["high", "Hoch"], ["xhigh", "Extra hoch"], ["max", "Max"]];
  var MODES = [["ask", "Um Erlaubnis fragen"], ["accept", "Änderungen akzeptieren"], ["plan", "Planmodus"]];
  var skillCatalog = [];
  var state = {
    model: LS.get("cc_model"),
    effort: LS.get("cc_effort") || "xhigh",
    mode: LS.get("cc_mode") || "accept",
    models: [],
    chats: [],
    chatId: LS.get("cc_chat_id"),
    skillIds: [],
    historyLoading: true,
    loadSeq: 0,
    userId: null,
    newSessionChosen: false,
    workspace: "code_workspace",
    websiteArtifacts: [],
    activeWebsiteArtifact: null,
    sandboxVisibility: "private",
    sandboxTab: "chat",
    sandboxTabs: readSandboxTabs(),
    terminalExecutions: {},
    terminalHistoryChatId: null,
    artifactRequestSeq: 0,
    streaming: false,
    es: null,
    streamId: null,
    finishStream: null
  };

  /* Markdown (kompakt, ES5) */
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function inline(s) {
    var codes = [];
    s = s.replace(/`([^`\n]+)`/g, function (m, c) { codes.push(c); return "\u0001" + (codes.length - 1) + "\u0001"; });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/\u0001(\d+)\u0001/g, function (m, i) { return "<code>" + codes[parseInt(i, 10)] + "</code>"; });
    return s;
  }
  function renderMD(src) {
    src = String(src || "").replace(/\r\n?/g, "\n").replace(/\u0001/g, "");
    var lines = src.split("\n"), html = "", para = [], inCode = false, lang = "", buf = [];
    function flush() { if (para.length) { html += "<p>" + inline(para.join("\n")).replace(/\n/g, "<br>") + "</p>"; para = []; } }
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var fm = ln.match(/^```(.*)$/);
      if (fm) {
        if (!inCode) { flush(); inCode = true; lang = fm[1].trim(); buf = []; }
        else {
          inCode = false;
          html += '<div class="codeblock"><div class="cb-head"><span>' + esc(lang || "code") +
            '</span><button type="button" class="cb-copy">Kopieren</button></div><pre class="cb-body">' +
            esc(buf.join("\n")) + "</pre></div>";
        }
        continue;
      }
      if (inCode) { buf.push(ln); continue; }
      if (/^\s*$/.test(ln)) { flush(); continue; }
      var hm = ln.match(/^(#{1,6})\s+(.*)$/);
      if (hm) { flush(); html += "<h" + hm[1].length + ">" + inline(hm[2]) + "</h" + hm[1].length + ">"; continue; }
      var lm = ln.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
      if (lm) { flush(); html += "<li>" + inline(lm[2]) + "</li>"; continue; }
      para.push(ln);
    }
    flush();
    if (inCode) { html += '<div class="codeblock"><div class="cb-head"><span>' + esc(lang || "code") + '</span></div><pre class="cb-body">' + esc(buf.join("\n")) + "</pre></div>"; }
    return html;
  }
  function bindCopies(root) {
    var btns = root.querySelectorAll(".cb-copy");
    for (var i = 0; i < btns.length; i++) {
      (function (btn) {
        btn.onclick = function () {
          var pre = btn.parentNode.parentNode.getElementsByTagName("pre")[0];
          if (!pre) { return; }
          var ta = document.createElement("textarea");
          ta.value = pre.textContent;
          ta.readOnly = true;
          ta.style.position = "fixed";
          ta.style.left = "-9999px";
          document.body.appendChild(ta);
          ta.focus(); ta.select();
          var ok = false;
          try { ok = document.execCommand("copy"); } catch (e) {}
          document.body.removeChild(ta);
          var old = btn.textContent;
          btn.textContent = ok ? "Kopiert!" : "Fehler";
          window.setTimeout(function () { btn.textContent = old; }, 1400);
        };
      })(btns[i]);
    }
  }
  function nearBottom() { var s = $("scroll"); return s.scrollHeight - s.scrollTop - s.clientHeight < 90; }
  function toBottom() { var s = $("scroll"); s.scrollTop = s.scrollHeight; }

  /* Blöcke */
  function addUser(text) {
    var m = el("div", "msg user", text);
    $("msgs").appendChild(m);
    toBottom();
  }
  function newAI() {
    var m = el("div", "msg ai");
    var g = el("div", "gedanken");
    g.style.display = "none";
    var gh = el("div", "g-head");
    gh.innerHTML = CHEV + "<span>Gedanken</span>";
    var gb = el("div", "g-body");
    gh.onclick = function () {
      var open = gb.style.display !== "none";
      gb.style.display = open ? "none" : "block";
      gh.className = open ? "g-head" : "g-head open";
    };
    g.appendChild(gh); g.appendChild(gb);
    var body = el("div", "stream-content");
    var liveText = document.createTextNode("");
    body.appendChild(liveText);
    body.appendChild(el("span", "stream-caret"));
    m.appendChild(g); m.appendChild(body);
    $("msgs").appendChild(m);
    toBottom();
    return {
      msg: m, g: g, gb: gb, body: body, liveText: liveText, text: "", reason: "",
      filterInToolBlock: false, filterAtLineStart: true, filterCandidate: ""
    };
  }
  function isHtmlArtifactRequest(text) {
    if (/website|webseite|web[\s-]*page|homepage|landing[\s-]*page|web[\s-]*app/i.test(text)) {
      return true;
    }
    var asksForFile = /creat|generat|writ|build|make|add|erstel|erzeug|schreib|baue|mach|anleg|bearbeit|editier|hinzufüg|update/i.test(text);
    var mentionsHtml = /\bhtml?\b|\.html?\b/i.test(text);
    return asksForFile && mentionsHtml;
  }
  function assistantVisibleText(text) {
    var lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
    var visible = [];
    var inToolBlock = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var trimmed = line.replace(/^\s+/, "");
      if (inToolBlock) {
        if (/^```+\s*$/.test(trimmed)) { inToolBlock = false; }
        continue;
      }
      if (/^```tool(?:\s|$)/i.test(trimmed)) {
        inToolBlock = true;
        continue;
      }
      visible.push(line);
    }
    return visible.join("\n");
  }
  function possibleToolFencePrefix(line, closing) {
    var trimmed = line.replace(/^\s+/, "");
    if (trimmed.length > 32) { return false; }
    if (closing) {
      return /^`*$/.test(trimmed) || /^```+\s*$/.test(trimmed);
    }
    return "```tool".indexOf(trimmed.toLowerCase()) === 0 ||
      (trimmed.toLowerCase().indexOf("```tool") === 0 &&
       /^\s*$/.test(trimmed.slice(7)));
  }
  function appendAssistantDelta(ai, chunk) {
    ai.text += chunk;
    var output = "";
    var index = 0;
    while (index < chunk.length) {
      if (ai.filterAtLineStart) {
        var char = chunk.charAt(index++);
        ai.filterCandidate += char;
        if (char === "\n") {
          var line = ai.filterCandidate.slice(0, -1);
          if (ai.filterInToolBlock) {
            if (/^\s*```+\s*$/.test(line)) { ai.filterInToolBlock = false; }
          } else if (/^\s*```tool(?:\s|$)/i.test(line)) {
            ai.filterInToolBlock = true;
          } else {
            output += ai.filterCandidate;
          }
          ai.filterCandidate = "";
        } else if (!possibleToolFencePrefix(
          ai.filterCandidate, ai.filterInToolBlock)) {
          if (!ai.filterInToolBlock) { output += ai.filterCandidate; }
          ai.filterCandidate = "";
          ai.filterAtLineStart = false;
        }
      } else if (ai.filterInToolBlock) {
        var toolLineEnd = chunk.indexOf("\n", index);
        if (toolLineEnd < 0) { index = chunk.length; }
        else { index = toolLineEnd + 1; ai.filterAtLineStart = true; }
      } else {
        var lineEnd = chunk.indexOf("\n", index);
        if (lineEnd < 0) { output += chunk.slice(index); index = chunk.length; }
        else {
          output += chunk.slice(index, lineEnd + 1);
          index = lineEnd + 1;
          ai.filterAtLineStart = true;
        }
      }
    }
    if (output) { ai.liveText.appendData(output); }
  }
  function websiteArtifactCard(artifact) {
    var card = el("section", "website-artifact-card");
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", "Website-Artefakt öffnen");
    card.onclick = function () { openWebsiteArtifact(artifact.id, "preview"); };
    card.onkeydown = function (event) {
      if (event.target === card && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        openWebsiteArtifact(artifact.id, "preview");
      }
    };
    var icon = el("span", "website-artifact-card-icon");
    icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4.5 7.7 7.5 4.4 7.5-4.4M12 12v9"/></svg>';
    var copy = el("div", "website-artifact-card-copy");
    copy.appendChild(el("span", "website-artifact-card-title", artifact.title || "Website"));
    copy.appendChild(el("span", "website-artifact-card-path", artifact.entry_path || "index.html"));
    var actions = el("div", "website-artifact-card-actions");
    var preview = el("button", "", "Vorschau");
    preview.type = "button";
    preview.onclick = function (event) {
      event.stopPropagation();
      openWebsiteArtifact(artifact.id, "preview");
    };
    var source = el("button", "", "Code");
    source.type = "button";
    source.onclick = function (event) {
      event.stopPropagation();
      openWebsiteArtifact(artifact.id, "code");
    };
    actions.appendChild(preview);
    actions.appendChild(source);
    card.appendChild(icon);
    card.appendChild(copy);
    card.appendChild(actions);
    return card;
  }
  function websiteArtifactProgress(ai) {
    var progress = el("button", "website-artifact-progress");
    progress.type = "button";
    progress.setAttribute("aria-label", "Live-Code des Website-Artefakts öffnen");
    progress.setAttribute("aria-live", "polite");
    progress.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.64 5.64l2.12 2.12m8.48 8.48 2.12 2.12m0-12.72-2.12 2.12m-8.48 8.48-2.12 2.12"/><circle cx="12" cy="12" r="4"/></svg>';
    var copy = el("span", "website-artifact-progress-copy");
    progress.progressTitle = el("span", "website-artifact-progress-title", "Website wird erstellt");
    progress.progressDetail = el("span", "website-artifact-progress-detail", "Klicke, um den Code live anzusehen.");
    copy.appendChild(progress.progressTitle);
    copy.appendChild(progress.progressDetail);
    progress.appendChild(copy);
    progress.onclick = function () { openLiveWebsiteArtifact(ai, "code"); };
    return progress;
  }
  function ensureWebsiteProgress(ai) {
    ai.websiteRequest = true;
    if (!ai.websiteProgress) {
      ai.websiteProgress = websiteArtifactProgress(ai);
      ai.msg.appendChild(ai.websiteProgress);
    }
  }
  function finalizeAI(ai) {
    ai.body.className = "";
    ai.body.innerHTML = renderMD(assistantVisibleText(ai.text));
    bindCopies(ai.body);
    if (ai.websiteProgress && ai.websiteProgress.parentNode) {
      ai.websiteProgress.parentNode.removeChild(ai.websiteProgress);
    }
    if (ai.artifact) {
      ai.body.appendChild(websiteArtifactCard(ai.artifact));
    } else if (ai.websiteRequest) {
      ai.body.appendChild(el("div", "website-artifact-status", ai.websiteFailed
        ? "Die Website wurde nicht fertiggestellt; es wurde kein Artefakt gespeichert."
        : "Es wurde keine HTML-Einstiegsdatei erstellt, daher ist kein Website-Artefakt verfügbar."));
    }
  }
  function renderStoredAssistant(message) {
    var ai = newAI();
    var events = message.events || [];
    ai.websiteRequest = events.some(function (event) { return event.type === "artifact"; });
    if (!events.length && (message.content || message.reasoning)) {
      events = [{ type: "delta", c: message.content || "", r: message.reasoning || "" }];
    }
    for (var i = 0; i < events.length; i++) {
      var d = events[i];
      if (d.type === "delta") {
        if (d.r) { ai.reason += d.r; ai.g.style.display = ""; ai.gb.textContent = ai.reason; }
        if (d.c) { ai.text += d.c; ai.liveText.appendData(d.c); }
      } else if (d.type === "toolgroup" || d.type === "tool" || d.type === "tool_out") {
        continue;
      } else if (d.type === "artifact") {
        ai.artifact = d.artifact;
      } else if (d.type === "error") {
        ai.text += (ai.text ? "\n\n" : "") + "Fehler: " + (d.message || "Unbekannter Fehler");
      }
    }
    finalizeAI(ai);
  }
  function permBox(pid, kindLabel, detail, cb) {
    var p = el("div", "perm");
    p.appendChild(el("div", "pt", "Berechtigung erforderlich: " + kindLabel));
    if (detail) { p.appendChild(el("pre", "", detail)); }
    var ok = el("button", "ok", "Ausführen");
    var no = el("button", "", "Ablehnen");
    ok.onclick = function () { cb(true); p.removeChild(ok); p.removeChild(no); p.appendChild(el("div", "", "→ Erlaubt.")); };
    no.onclick = function () { cb(false); p.removeChild(ok); p.removeChild(no); p.appendChild(el("div", "", "→ Abgelehnt.")); };
    p.appendChild(ok); p.appendChild(no);
    $("msgs").appendChild(p);
    toBottom();
  }

  /* Picker */
  function kbdChips(arr) {
    var s = '<span class="kbds">';
    for (var i = 0; i < arr.length; i++) { s += "<span>" + arr[i] + "</span>"; }
    return s + "</span>";
  }
  function buildModelPanel() {
    var p = $("modelPanel");
    p.innerHTML = "";
    var h = el("div", "p-head");
    h.innerHTML = "<span>Modelle</span>" + kbdChips(["\u21e7", "\u2318", "I"]);
    p.appendChild(h);
    var shown = state.models.length ? state.models : [];
    for (var i = 0; i < shown.length && i < 6; i++) {
      (function (m, idx) {
        var item = el("div", "p-item" + (m.id === state.model ? " sel" : ""));
        var nm = el("span", "nm", m.name);
        var ck = el("span", "ck");
        if (m.id === state.model) { ck.innerHTML = CHECK; }
        var ix = el("span", "ix", String(idx + 1));
        item.appendChild(nm); item.appendChild(ck); item.appendChild(ix);
        item.onclick = function () {
          state.model = m.id;
          LS.set("cc_model", m.id);
          updateLabels();
          buildModelPanel();
          $("modelPanel").style.display = "none";
        };
        p.appendChild(item);
      })(shown[i], i);
    }
    if (!shown.length) { p.appendChild(el("div", "p-item dis", "Modelle werden geprüft …")); }
    p.appendChild(el("div", "p-sep"));
    var h2 = el("div", "p-head");
    h2.innerHTML = "<span>Aufwand</span>" + kbdChips(["\u21e7", "\u2318", "E"]);
    p.appendChild(h2);
    for (var j = 0; j < EFFORTS.length; j++) {
      (function (e2) {
        var item = el("div", "p-item" + (e2[0] === state.effort ? " sel" : ""));
        var nm = el("span", "nm", e2[1]);
        var ck = el("span", "ck");
        if (e2[0] === state.effort) { ck.innerHTML = CHECK; }
        item.appendChild(nm); item.appendChild(ck);
        item.onclick = function () {
          state.effort = e2[0];
          LS.set("cc_effort", e2[0]);
          updateLabels();
          buildModelPanel();
        };
        p.appendChild(item);
      })(EFFORTS[j]);
    }
  }
  function buildModePanel() {
    var p = $("modePanel");
    p.innerHTML = "";
    var h = el("div", "p-head");
    h.innerHTML = "<span>Modus</span>" + kbdChips(["\u21e7", "\u2318", "M"]);
    p.appendChild(h);
    for (var i = 0; i < MODES.length; i++) {
      (function (m) {
        var item = el("div", "p-item" + (m[0] === state.mode ? " sel" : ""));
        var nm = el("span", "nm", m[1]);
        var ck = el("span", "ck");
        if (m[0] === state.mode) { ck.innerHTML = CHECK; }
        var ix = el("span", "ix", String(i + 1));
        item.appendChild(nm); item.appendChild(ck); item.appendChild(ix);
        item.onclick = function () {
          state.mode = m[0];
          LS.set("cc_mode", m[0]);
          updateLabels();
          buildModePanel();
          $("modePanel").style.display = "none";
        };
        p.appendChild(item);
      })(MODES[i]);
    }
    p.appendChild(el("div", "p-sep"));
    var dis1 = el("div", "p-item dis");
    var t1 = el("div", "mi-txt");
    t1.appendChild(el("div", "nm", "Berechtigungen umgehen"));
    t1.appendChild(el("div", "p-sub", "In den OpenChat-Code-Einstellungen aktivieren"));
    dis1.appendChild(t1);
    p.appendChild(dis1);
    var dis2 = el("div", "p-item dis");
    var t2 = el("div", "mi-txt");
    t2.appendChild(el("div", "nm", "Auto-Modus"));
    t2.appendChild(el("div", "p-sub", "In den OpenChat-Code-Einstellungen aktivieren"));
    dis2.appendChild(t2);
    p.appendChild(dis2);
  }
  function place(panel, btn) {
    panel.style.display = "block";
    var r = btn.getBoundingClientRect();
    var left = Math.max(8, Math.min(r.left, window.innerWidth - panel.offsetWidth - 8));
    panel.style.left = left + "px";
    panel.style.top = (r.bottom + 8) + "px";
  }
  function updateLabels() {
    var mn = null;
    for (var i = 0; i < state.models.length; i++) { if (state.models[i].id === state.model) { mn = state.models[i].name; } }
    $("modelBtn").getElementsByTagName("span")[0].textContent = mn || "Modell";
    var ml = "";
    for (var j = 0; j < MODES.length; j++) { if (MODES[j][0] === state.mode) { ml = MODES[j][1]; } }
    $("modeBtn").getElementsByTagName("span")[0].textContent = ml;
    var elab = "";
    for (var k = 0; k < EFFORTS.length; k++) { if (EFFORTS[k][0] === state.effort) { elab = EFFORTS[k][1]; } }
    var workspace = state.chatId ? state.workspace + "/" + state.chatId : state.workspace;
    $("hint").textContent = "Aufwand: " + elab + " · Modus: " + ml + " · " + workspace;
    $("workspaceLabel").textContent = "Lokal gespeichert · " + workspace;
    $("downloadWorkspaceBtn").disabled = !state.chatId;
  }

  function loadSandboxStatus() {
    if (!state.chatId) { return; }
    xhr("GET", "/api/code/sandboxes/" + encodeURIComponent(state.chatId) + "/status",
      null, function (err, data) {
        if (err || !data || !data.sandbox) { setStatus("Sandbox nicht verfügbar"); return; }
        var sandbox = data.sandbox;
        state.sandboxVisibility = sandbox.visibility || "private";
        var toggle = $("visibilityToggle");
        if (toggle) {
          toggle.disabled = false;
          toggle.getElementsByTagName("span")[0].textContent =
            state.sandboxVisibility === "public" ? "Öffentlich" : "Privat";
          toggle.title = state.sandboxVisibility === "public"
            ? "Öffentliche Vorschau deaktivieren"
            : "Vorschau öffentlich freigeben";
        }
        var label = sandbox.status === "running" ? "Sandbox bereit" : "Sandbox: " + (sandbox.status || "unbekannt");
        if (sandbox.last_error) { label += " · " + sandbox.last_error; }
        if (sandbox.preview_status === "healthy") { label += " · Preview erreichbar"; }
        setStatus(label);
      });
  }

  function toggleSandboxVisibility() {
    if (!state.chatId) { return; }
    var makePublic = state.sandboxVisibility !== "public";
    if (makePublic && !window.confirm(
      "Die Vorschau dieser Sitzung öffentlich verfügbar machen? Besucher sehen nur die laufende Website und erhalten keinen Zugriff auf Chat, Terminal oder Dateien."
    )) { return; }
    xhr("POST", "/api/code/sandboxes/" + encodeURIComponent(state.chatId) + "/visibility",
      { visibility: makePublic ? "public" : "private" },
      function (err, data) {
        if (err) { setStatus(err); return; }
        state.sandboxVisibility = data.visibility;
        $("visibilityToggle").getElementsByTagName("span")[0].textContent =
          data.visibility === "public" ? "Öffentlich" : "Privat";
        setStatus(data.visibility === "public"
          ? "Öffentliche Vorschau · " + data.preview_url
          : "Vorschau wieder privat");
      });
  }

  function switchSandboxTab(name) {
    state.sandboxTab = name;
    if (state.chatId) {
      state.sandboxTabs[state.chatId] = name;
      LS.set("cc_sandbox_tabs", JSON.stringify(state.sandboxTabs));
    }
    var buttons = $("sandboxTabs").querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) {
      var active = buttons[i].getAttribute("data-sandbox-tab") === name;
      buttons[i].className = active ? "active" : "";
      buttons[i].setAttribute("aria-selected", active ? "true" : "false");
    }
    if (name === "chat") {
      $("sandboxPanel").hidden = true;
      $("scroll").style.display = "";
      $("composer").style.display = "";
      updateTerminalControls();
      return;
    }
    $("sandboxPanel").hidden = false;
    $("scroll").style.display = "none";
    $("composer").style.display = "none";
    var views = ["terminal", "files", "preview", "processes"];
    for (var j = 0; j < views.length; j++) {
      $("sandbox" + views[j].charAt(0).toUpperCase() + views[j].slice(1)).hidden =
        views[j] !== name;
    }
    if (name === "terminal") { $("terminalInput").focus(); }
    if (name === "terminal") { loadTerminalHistory(); }
    if (name === "files") { loadSandboxFiles(); }
    if (name === "preview") { loadSandboxPreview(); }
    if (name === "processes") { loadSandboxProcesses(); }
    updateTerminalControls();
  }

  function loadSandboxFiles() {
    if (!state.chatId) { $("sandboxFiles").textContent = "Noch keine Sandbox."; return; }
    xhr("GET", "/api/code/sandboxes/" + encodeURIComponent(state.chatId) + "/files",
      null, function (err, data) {
        if (err) { $("sandboxFiles").textContent = err; return; }
        $("sandboxFiles").innerHTML = "";
        var files = data.files || [];
        if (!files.length) { $("sandboxFiles").textContent = "Das Arbeitsverzeichnis ist leer."; return; }
        for (var i = 0; i < files.length; i++) {
          var row = el("div", "sandbox-view-file");
          row.appendChild(el("span", "", files[i].path));
          row.appendChild(el("span", "", files[i].size + " B"));
          $("sandboxFiles").appendChild(row);
        }
      });
  }

  function loadSandboxPreview() {
    if (!state.chatId) {
      $("sandboxPreviewFrame").removeAttribute("src");
      $("sandboxPreviewStatus").textContent = "Noch keine Sandbox.";
      return;
    }
    var chatId = state.chatId;
    xhr("GET", "/api/code/sandboxes/" + encodeURIComponent(chatId) + "/preview",
      null, function (err, data) {
        if (err || !data) {
          $("sandboxPreviewFrame").removeAttribute("src");
          $("sandboxPreviewStatus").textContent = err || "Preview-Status nicht verfügbar.";
          return;
        }
        if (data.status === "healthy") {
          $("sandboxPreviewStatus").hidden = true;
          var frame = $("sandboxPreviewFrame");
          var src = data.preview_url || "/preview/" + encodeURIComponent(chatId) + "/";
          if (frame.getAttribute("src") !== src) { frame.src = src; }
          return;
        }
        $("sandboxPreviewFrame").removeAttribute("src");
        $("sandboxPreviewStatus").hidden = false;
        if (data.status === "starting" || data.status === "running" || data.status === "created") {
          $("sandboxPreviewStatus").textContent =
            "Anwendung wird gestartet. Preview wird eingerichtet.";
        } else if (data.status === "unhealthy") {
          $("sandboxPreviewStatus").textContent =
            "Anwendung ist gestartet, aber kein HTTP-Endpunkt ist erreichbar. Prozessausgabe prüfen.";
        } else if (data.status === "failed" || data.status === "exited") {
          $("sandboxPreviewStatus").textContent =
            "Anwendung konnte nicht gestartet werden. Prozessausgabe anzeigen.";
        } else {
          $("sandboxPreviewStatus").textContent = "Noch keine Anwendung für die Preview gestartet.";
        }
        if (state.sandboxTab === "preview" &&
            (data.status === "starting" || data.status === "running" || data.status === "created")) {
          window.setTimeout(function () {
            if (state.sandboxTab === "preview" && state.chatId === chatId) {
              loadSandboxPreview();
            }
          }, 1200);
        }
      });
  }

  function sandboxProcessStatusLabel(status) {
    var labels = {
      created: "Erstellt",
      starting: "Startet",
      running: "Läuft",
      healthy: "Erreichbar",
      unhealthy: "Kein HTTP-Endpunkt",
      exited: "Beendet",
      failed: "Fehlgeschlagen",
      stopped: "Gestoppt",
      timed_out: "Zeitlimit erreicht"
    };
    return labels[status] || status || "Unbekannt";
  }

  function loadSandboxProcesses() {
    if (!state.chatId) { $("sandboxProcesses").textContent = "Noch keine Sandbox."; return; }
    xhr("GET", "/api/code/sandboxes/" + encodeURIComponent(state.chatId) + "/processes",
      null, function (err, data) {
        if (err) { $("sandboxProcesses").textContent = err; return; }
        $("sandboxProcesses").innerHTML = "";
        var processes = data.processes || [];
        if (!processes.length) { $("sandboxProcesses").textContent = "Keine Prozesse gestartet."; return; }
        for (var i = 0; i < processes.length; i++) {
          var process = processes[i];
          var row = el("div", "sandbox-process");
          row.appendChild(el("div", "sandbox-process-command", process.command));
          row.appendChild(el("div", "sandbox-process-status",
            (process.process_type === "execution" ? "Ausführung · " : "Webserver · ") +
            sandboxProcessStatusLabel(process.status) +
            (process.preview_status && process.preview_status !== "none"
              ? " · Preview " + sandboxProcessStatusLabel(process.preview_status) : "") +
            (process.exit_code !== null && process.exit_code !== undefined
              ? " · Exit-Code " + process.exit_code : "") +
            (process.last_error ? " · " + process.last_error : "")));
          var actions = el("div", "sandbox-process-actions");
          var outputButton = el("button", "", "Ausgabe");
          outputButton.type = "button";
          outputButton.onclick = (function (processId, processRow) {
            return function () {
              xhr("GET", "/api/code/sandboxes/" + encodeURIComponent(state.chatId) +
                "/processes/" + encodeURIComponent(processId) + "/output",
                null, function (outputError, outputData) {
                  var log = processRow.querySelector(".sandbox-process-output");
                  if (!log) {
                    log = el("pre", "sandbox-process-output");
                    processRow.appendChild(log);
                  }
                  if (outputError) { log.textContent = outputError; return; }
                  var result = outputData.process || {};
                  log.textContent = (result.stdout || "") +
                    (result.stderr ? "\n[stderr]\n" + result.stderr : "") ||
                    "(keine Ausgabe)";
                });
            };
          })(process.id, row);
          actions.appendChild(outputButton);
          var stopButton = el("button", "", "Stoppen");
          stopButton.type = "button";
          stopButton.disabled = ["stopped", "exited", "failed", "timed_out"].indexOf(process.status) !== -1;
          stopButton.onclick = (function (processId) {
            return function () {
              xhr("POST", "/api/code/sandboxes/" + encodeURIComponent(state.chatId) +
                "/processes/" + encodeURIComponent(processId) + "/stop",
                {}, function (stopError) {
                  if (stopError) { setStatus(stopError); return; }
                  loadSandboxProcesses();
                });
            };
          })(process.id);
          actions.appendChild(stopButton);
          row.appendChild(actions);
          $("sandboxProcesses").appendChild(row);
        }
      });
  }

  function updateTerminalControls() {
    var execution = state.chatId && state.terminalExecutions[state.chatId];
    $("terminalCancelBtn").hidden = !execution;
    $("terminalCancelBtn").disabled = !!(execution && execution.stopping);
    $("terminalInput").disabled = !!execution;
  }

  function loadTerminalHistory() {
    if (!state.chatId) {
      $("terminalOutput").textContent = "";
      state.terminalHistoryChatId = null;
      updateTerminalControls();
      return;
    }
    var chatId = state.chatId;
    if (state.terminalHistoryChatId === chatId) { return; }
    xhr("GET", "/api/code/sandboxes/" + encodeURIComponent(chatId) + "/terminal",
      null, function (err, data) {
        if (state.chatId !== chatId) { return; }
        if (err) {
          $("terminalOutput").textContent = "Terminalverlauf konnte nicht geladen werden: " + err;
          return;
        }
        state.terminalHistoryChatId = chatId;
        var executions = (data && data.executions) || [];
        var text = "";
        for (var i = 0; i < executions.length; i++) {
          var execution = executions[i];
          text += "$ " + execution.command + "\n";
          text += execution.stdout || "";
          if (execution.stderr) {
            text += (text.charAt(text.length - 1) === "\n" ? "" : "\n") +
              "[stderr]\n" + execution.stderr;
          }
          if (["running", "starting", "created"].indexOf(execution.status) !== -1) {
            text += "\n[Ausführung läuft · " + execution.id + "]";
          } else if (execution.status === "healthy" &&
              execution.process_type === "webserver") {
            text += "\n[Preview ist erreichbar]";
          } else if (execution.status === "timed_out") {
            text += "\n[Zeitlimit erreicht]";
          } else if (execution.exit_code !== null && execution.exit_code !== undefined) {
            text += "\n[Exit-Code " + execution.exit_code + "]";
          }
          text += "\n";
        }
        $("terminalOutput").textContent = text;
        $("terminalOutput").scrollTop = $("terminalOutput").scrollHeight;
        updateTerminalControls();
      });
  }

  function appendTerminalText(chatId, text) {
    if (!text || state.chatId !== chatId) { return; }
    var output = $("terminalOutput");
    output.textContent += text;
    output.scrollTop = output.scrollHeight;
  }

  function setTerminalStatus(chatId, text) {
    if (state.chatId === chatId) { setStatus(text); }
  }

  function pollTerminalExecution(execution) {
    if (!execution || execution.polling) { return; }
    execution.polling = true;
    var url = "/api/code/sandboxes/" + encodeURIComponent(execution.chatId) +
      "/processes/" + encodeURIComponent(execution.id) + "/output" +
      "?stdout_offset=" + execution.stdoutOffset +
      "&stderr_offset=" + execution.stderrOffset;
    xhr("GET", url, null, function (err, data) {
      execution.polling = false;
      if (err) {
        execution.errors = (execution.errors || 0) + 1;
        if (execution.errors > 4) {
          appendTerminalText(execution.chatId, "\n" + err + "\n");
          delete state.terminalExecutions[execution.chatId];
          updateTerminalControls();
          return;
        }
        window.setTimeout(function () { pollTerminalExecution(execution); }, 500);
        return;
      }
      execution.errors = 0;
      var process = data && data.process ? data.process : {};
      execution.stdoutOffset = process.stdout_offset || execution.stdoutOffset;
      execution.stderrOffset = process.stderr_offset || execution.stderrOffset;
      appendTerminalText(execution.chatId, process.stdout || "");
      if (process.stderr) {
        appendTerminalText(execution.chatId, "\n[stderr]\n" + process.stderr);
      }
      if (process.status === "healthy" && process.process_type === "webserver") {
        appendTerminalText(execution.chatId, "\n[Preview ist erreichbar.]\n");
        setTerminalStatus(execution.chatId, "Anwendung ist erreichbar.");
      } else if (process.status === "timed_out") {
        appendTerminalText(execution.chatId, "\n[Zeitlimit erreicht · Exit-Code 124]\n");
        setTerminalStatus(execution.chatId, "Zeitlimit erreicht. Prozessausgabe prüfen.");
      } else if (process.status === "failed") {
        appendTerminalText(execution.chatId, "\n[Fehlgeschlagen · Exit-Code " +
          process.exit_code + "]\n");
        setTerminalStatus(execution.chatId, execution.previewCandidate
          ? "Anwendung konnte nicht gestartet werden. Prozessausgabe prüfen."
          : "Ausführung fehlgeschlagen. Prozessausgabe prüfen.");
      } else if (process.status === "exited") {
        appendTerminalText(execution.chatId, "\n[Beendet · Exit-Code " +
          process.exit_code + "]\n");
        if (process.exit_code === 0) {
          setTerminalStatus(execution.chatId, "Ausführung abgeschlossen.");
        }
      } else if (process.status === "stopped") {
        appendTerminalText(execution.chatId, "\n[Gestoppt]\n");
      }
      var finished = ["healthy", "timed_out", "failed", "exited", "stopped"]
        .indexOf(process.status) !== -1;
      if (finished) {
        delete state.terminalExecutions[execution.chatId];
        updateTerminalControls();
        if (state.chatId === execution.chatId && state.sandboxTab === "processes") {
          loadSandboxProcesses();
        }
        return;
      }
      window.setTimeout(function () { pollTerminalExecution(execution); }, 300);
    });
  }

  function executeTerminalCommand() {
    if (!state.chatId) { setStatus("Zuerst eine Code-Sitzung starten."); return; }
    if (state.terminalExecutions[state.chatId]) { return; }
    var input = $("terminalInput");
    var command = input.value.replace(/^\s+|\s+$/g, "");
    if (!command) { return; }
    var chatId = state.chatId;
    input.value = "";
    var output = $("terminalOutput");
    output.textContent += "$ " + command + "\n";
    state.terminalHistoryChatId = chatId;
    xhr("POST", "/api/code/sandboxes/" + encodeURIComponent(chatId) + "/exec",
      { command: command, timeout: 300 }, function (err, data) {
        if (err) {
          appendTerminalText(chatId, err + "\n");
          return;
        }
        if (!data || !data.execution_id) {
          appendTerminalText(chatId, (data && data.out ? data.out : "(keine Ausgabe)") + "\n");
          state.terminalHistoryChatId = null;
          updateTerminalControls();
          return;
        }
        var execution = {
          chatId: chatId,
          id: data.execution_id,
          stdoutOffset: 0,
          stderrOffset: 0,
          errors: 0,
          polling: false,
          stopping: false,
          previewCandidate: !!data.preview_pending
        };
        state.terminalExecutions[chatId] = execution;
        setTerminalStatus(chatId, execution.previewCandidate
          ? "Anwendung wird gestartet. Preview wird eingerichtet."
          : "Ausführung gestartet.");
        updateTerminalControls();
        pollTerminalExecution(execution);
      });
  }

  function stopTerminalExecution() {
    var execution = state.chatId && state.terminalExecutions[state.chatId];
    if (!execution || execution.stopping) { return; }
    execution.stopping = true;
    updateTerminalControls();
    xhr("POST", "/api/code/sandboxes/" + encodeURIComponent(execution.chatId) +
      "/processes/" + encodeURIComponent(execution.id) + "/stop", {},
      function (err) {
        if (err) {
          execution.stopping = false;
          appendTerminalText(execution.chatId, "\nStoppen fehlgeschlagen: " + err + "\n");
          updateTerminalControls();
          return;
        }
        appendTerminalText(execution.chatId, "\n[Stoppen angefordert]\n");
        pollTerminalExecution(execution);
      });
  }

  /* Stream */
  function setStatus(t) { $("status").textContent = t || ""; }
  function setSend(stop) {
    $("sendBtn").className = stop ? "stopping" : "";
    $("sendBtn").title = stop ? "Stoppen" : "Senden";
  }
  function send() {
    if (state.streaming) { stop(); return; }
    if (state.historyLoading) { setStatus("Chatverlauf wird geladen …"); return; }
    var text = $("input").value.replace(/^\s+|\s+$/g, "");
    if (!text) { return; }
    if (!state.model) { setStatus("Modelle werden noch geprüft …"); return; }
    var isNewChat = !state.chatId;
    $("input").value = "";
    autosize();
    state.streaming = true;
    setSend(true);
    addUser(text);
    var ai = newAI();
    ai.websiteRequest = isHtmlArtifactRequest(text);
    state.finishStream = finish;
    xhr("POST", "/api/code/send", {
      text: text, model: state.model, effort: state.effort, mode: state.mode,
      chat_id: state.chatId, skill_ids: state.skillIds.slice()
    }, function (err, data) {
      if (err) {
        state.streaming = false; state.finishStream = null; setSend(false); setStatus(err);
        ai.websiteFailed = ai.websiteRequest;
        ai.text = "Fehler: " + err;
        finalizeAI(ai);
        return;
      }
      state.chatId = data.chat_id;
      LS.set("cc_chat_id", state.chatId);
      updateLabels();
      loadSandboxStatus();
      if (isNewChat) { $("chatTitle").textContent = chatTitleFor(text); }
      refreshChatList();
      state.streamId = data.stream_id;
      openES(data.stream_id);
    });
    function openES(sid) {
      var es = new EventSource("/api/code/stream?id=" + encodeURIComponent(sid));
      state.es = es;
      es.onmessage = function (ev) {
        var d = null;
        try { d = JSON.parse(ev.data); } catch (e) { return; }
        handle(d);
      };
      es.onerror = function () {
        if (state.streaming) {
          if (ai.websiteRequest && !ai.artifact) { ai.websiteFailed = true; }
          finish();
        }
      };
    }
    function handle(d) {
      if (d.type === "status") { setStatus(d.text); return; }
      if (d.type === "delta") {
        if (d.r) {
          ai.reason += d.r;
          ai.g.style.display = "";
          ai.gb.textContent = ai.reason;
          ai.gb.scrollTop = ai.gb.scrollHeight;
        }
        if (d.c) {
          appendAssistantDelta(ai, d.c);
        }
        if (nearBottom()) { toBottom(); }
        return;
      }
      if (d.type === "terminal_output") {
        appendTerminalText(state.chatId, d.stdout || "");
        if (d.stderr) {
          appendTerminalText(state.chatId, "\n[stderr]\n" + d.stderr);
        }
        return;
      }
      if (d.type === "toolgroup") {
        return;
      }
      if (d.type === "tool") {
        return;
      }
      if (d.type === "tool_out") {
        return;
      }
      if (d.type === "tool_diff") {
        return;
      }
      if (d.type === "artifact_progress") {
        ai.liveFiles = ai.liveFiles || {};
        if (d.phase === "start") {
          ai.liveFiles[d.path] = "";
        } else {
          ai.liveFiles[d.path] = (ai.liveFiles[d.path] || "") + (d.content || "");
        }
        if (ai.websiteRequest || /\.(?:html?|xhtml)$/i.test(d.path)) {
          ensureWebsiteProgress(ai);
        }
        if (ai.websiteRequest && ai.websiteProgress) {
          ai.websiteProgress.progressTitle.textContent = "Website wird erstellt";
          ai.websiteProgress.progressDetail.textContent = d.path + " · Klicke, um den Code live anzusehen.";
        }
        updateLiveWebsiteArtifact(ai);
        return;
      }
      if (d.type === "artifact_progress_error") {
        ai.liveError = d.message || "Live-Code konnte nicht angezeigt werden.";
        updateLiveWebsiteArtifact(ai);
        return;
      }
      if (d.type === "artifact") {
        var liveViewOpen = state.activeWebsiteArtifact &&
          state.activeWebsiteArtifact.live && state.activeWebsiteArtifact.ai === ai;
        var activeTab = $("websiteCodeTab").getAttribute("aria-selected") === "true"
          ? "code" : "preview";
        ai.artifact = d.artifact;
        if (liveViewOpen) { openWebsiteArtifact(d.artifact.id, activeTab); }
        return;
      }
      if (d.type === "perm") {
        permBox(d.id, d.kindLabel, d.detail, function (allow) {
          xhr("POST", "/api/code/approve", { id: d.id, allow: allow }, function () {});
        });
        return;
      }
      if (d.type === "done") { finish(); return; }
      if (d.type === "error") {
        ai.text += (ai.text ? "\n\n" : "") + "Fehler: " + (d.message || "Fehler");
        if (ai.websiteRequest && !ai.artifact) { ai.websiteFailed = true; }
        if (state.activeWebsiteArtifact && state.activeWebsiteArtifact.live &&
            state.activeWebsiteArtifact.ai === ai) {
          ai.liveError = d.message || "Die Website konnte nicht fertiggestellt werden.";
          updateLiveWebsiteArtifact(ai);
        }
        finish();
        return;
      }
    }
    function finish() {
      if (!state.streaming) { return; }
      state.streaming = false;
      state.finishStream = null;
      if (state.es) { try { state.es.close(); } catch (e) {} state.es = null; }
      if (state.activeWebsiteArtifact && state.activeWebsiteArtifact.live &&
          state.activeWebsiteArtifact.ai === ai && !ai.artifact && !ai.liveError) {
        ai.liveError = ai.websiteFailed
          ? "Die Website wurde nicht fertiggestellt."
          : "Es wurde keine HTML-Einstiegsdatei erstellt.";
        updateLiveWebsiteArtifact(ai);
      }
      finalizeAI(ai);
      setSend(false);
      setStatus("");
      refreshChatList();
      loadWebsiteArtifacts();
      toBottom();
    }
  }
  function stop() {
    if (!state.streaming) { return; }
    xhr("POST", "/api/code/stop", { id: state.streamId }, function () {});
    window.setTimeout(function () {
      if (state.streaming && state.es && state.finishStream) { state.finishStream(); }
    }, 4000);
  }
  function autosize() {
    var t = $("input");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 180) + "px";
  }

  function chatTitleFor(text) {
    var title = String(text || "").replace(/\s+/g, " ");
    return title.length > 55 ? title.substring(0, 52) + "..." : (title || "Neue Sitzung");
  }
  function renderChatList() {
    var list = $("sessionList");
    list.innerHTML = "";
    if (!state.chats.length) {
      list.appendChild(el("div", "session-empty", "Noch keine gespeicherten Sitzungen."));
      return;
    }
    for (var i = 0; i < state.chats.length; i++) {
      (function (chat) {
        var item = el("button", "session-item" + (chat.id === state.chatId ? " active" : ""));
        var title = chat.title || "Neue Sitzung";
        item.type = "button";
        item.title = title;
        item.setAttribute("aria-label", title);
        item.appendChild(el("span", "session-dot", title.charAt(0).toUpperCase()));
        item.appendChild(el("span", "session-title", title));
        item.onclick = function () { loadChat(chat.id); };
        list.appendChild(item);
      })(state.chats[i]);
    }
  }
  function renderWebsiteArtifacts() {
    var list = $("websiteArtifactList");
    list.innerHTML = "";
    if (!state.websiteArtifacts.length) {
      list.appendChild(el("div", "session-empty", "Noch keine Website-Artefakte."));
      return;
    }
    for (var i = 0; i < state.websiteArtifacts.length; i++) {
      (function (artifact) {
        var item = el("button", "website-artifact-item");
        item.type = "button";
        item.title = artifact.title || artifact.entry_path;
        item.setAttribute("aria-label", "Website-Artefakt öffnen: " + item.title);
        item.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4.5 7.7 7.5 4.4 7.5-4.4M12 12v9"/></svg>';
        item.appendChild(el("span", "", artifact.title || artifact.entry_path));
        item.onclick = function () { openWebsiteArtifact(artifact.id, "preview"); };
        list.appendChild(item);
      })(state.websiteArtifacts[i]);
    }
  }
  function loadWebsiteArtifacts() {
    xhr("GET", "/api/code/artifacts", null, function (err, data) {
      if (err) {
        $("websiteArtifactList").innerHTML = "";
        $("websiteArtifactList").appendChild(el("div", "session-empty", "Artefakte konnten nicht geladen werden."));
        return;
      }
      state.websiteArtifacts = (data && data.artifacts) || [];
      renderWebsiteArtifacts();
    });
  }
  function setWebsiteArtifactTab(tab) {
    var isPreview = tab !== "code";
    $("websitePreviewTab").setAttribute("aria-selected", isPreview ? "true" : "false");
    $("websiteCodeTab").setAttribute("aria-selected", isPreview ? "false" : "true");
    $("websitePreviewPanel").hidden = !isPreview;
    $("websiteCodePanel").hidden = isPreview;
    var artifact = state.activeWebsiteArtifact;
    if (artifact && artifact.live) {
      updateLiveWebsiteArtifact(artifact.ai);
    } else if (isPreview && artifact && artifact.preview_url) {
      var frame = $("websitePreviewFrame");
      var src = artifact.preview_url + "?v=" + encodeURIComponent(artifact.updated_at || "");
      if (frame.getAttribute("src") !== src) { frame.src = src; }
    }
  }
  function appendWebsiteCodeLine(code, lineNumber) {
    var row = el("span", "website-code-line");
    row.appendChild(el("span", "website-code-line-number", String(lineNumber)));
    var content = el("span", "website-code-line-content", " ");
    row.appendChild(content);
    code.appendChild(row);
    return content;
  }
  function resetWebsiteSource() {
    var code = $("websiteCodeSource");
    code.innerHTML = "";
    code._livePath = null;
    code._liveSource = "";
    code._liveBuffer = "";
    code._liveLine = 0;
    code._liveLineContent = null;
  }
  function renderWebsiteSource(source, path) {
    var code = $("websiteCodeSource");
    source = String(source || "");
    var previous = code._liveSource || "";
    if (code._livePath !== path || source.indexOf(previous) !== 0) {
      code.innerHTML = "";
      code._livePath = path;
      code._liveSource = "";
      code._liveBuffer = "";
      code._liveLine = 1;
      code._liveLineContent = appendWebsiteCodeLine(code, code._liveLine);
    }
    var appended = source.slice(code._liveSource.length).replace(/\r\n?/g, "\n");
    code._liveSource = source;
    var buffer = code._liveBuffer + appended;
    var newline = buffer.indexOf("\n");
    while (newline >= 0) {
      code._liveBuffer = buffer.slice(0, newline);
      code._liveLineContent.textContent = code._liveBuffer || " ";
      buffer = buffer.slice(newline + 1);
      code._liveLine++;
      code._liveLineContent = appendWebsiteCodeLine(code, code._liveLine);
      newline = buffer.indexOf("\n");
    }
    code._liveBuffer = buffer;
    code._liveLineContent.textContent = buffer || " ";
  }
  function normalizeLivePreviewPath(path) {
    var parts = String(path || "").replace(/\\/g, "/").replace(/^\.?\//, "").split("/");
    var output = [];
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i] || parts[i] === ".") { continue; }
      if (parts[i] === "..") { output.pop(); continue; }
      output.push(parts[i]);
    }
    return output.join("/");
  }
  function livePreviewFile(liveFiles, htmlPath, reference) {
    var cleanReference = String(reference || "").split("#")[0].split("?")[0]
      .replace(/^\.?\//, "");
    if (!cleanReference || /^(?:https?:|data:|blob:|javascript:)/i.test(cleanReference)) {
      return null;
    }
    var htmlFolder = normalizeLivePreviewPath(htmlPath).split("/");
    htmlFolder.pop();
    var candidates = [
      normalizeLivePreviewPath(htmlFolder.concat(cleanReference.split("/")).join("/")),
      normalizeLivePreviewPath(cleanReference)
    ];
    for (var i = 0; i < candidates.length; i++) {
      if (Object.prototype.hasOwnProperty.call(liveFiles, candidates[i])) {
        return candidates[i];
      }
    }
    return null;
  }
  function livePreviewHtml(source, liveFiles, previewPath) {
    liveFiles = liveFiles || {};
    previewPath = previewPath || "";
    var policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob: https:; style-src \'unsafe-inline\' https:; font-src data: https:; script-src \'unsafe-inline\' https:; connect-src \'none\'; form-action \'none\'; object-src \'none\'; base-uri \'none\'">';
    var rendered = String(source || "");
    rendered = rendered.replace(
      /<link\b([^>]*?)rel\s*=\s*(["'])stylesheet\2([^>]*)>/gi,
      function (match, before, quote, after) {
        var attributes = before + after;
        var href = attributes.match(/\bhref\s*=\s*(["'])(.*?)\1/i);
        if (!href) { return match; }
        var path = livePreviewFile(liveFiles, previewPath, href[2]);
        if (!path) { return match; }
        var css = String(liveFiles[path] || "").replace(/<\/style/gi, "<\\/style");
        return "<style data-live-preview-file=\"" + esc(path) + "\">" + css + "</style>";
      }
    );
    rendered = rendered.replace(
      /<script\b([^>]*)src\s*=\s*(["'])(.*?)\2([^>]*)><\/script\s*>/gi,
      function (match, before, quote, sourceUrl, after) {
        if (/^(?:https?:|data:|blob:)/i.test(sourceUrl)) { return match; }
        var path = livePreviewFile(liveFiles, previewPath, sourceUrl);
        if (!path) { return match; }
        var script = String(liveFiles[path] || "").replace(/<\/script/gi, "<\\/script");
        return "<script" + before + after + ">" + script + "</script>";
      }
    );
    var head = /<head\b[^>]*>/i.exec(rendered);
    if (head) {
      return rendered.slice(0, head.index + head[0].length) + policy +
        rendered.slice(head.index + head[0].length);
    }
    var html = /<html\b[^>]*>/i.exec(rendered);
    if (html) {
      return rendered.slice(0, html.index + html[0].length) +
        "<head>" + policy + "</head>" +
        rendered.slice(html.index + html[0].length);
    }
    return "<!doctype html><html><head>" + policy + "</head><body>" + rendered + "</body></html>";
  }
  function updateLiveWebsiteArtifact(ai) {
    var active = state.activeWebsiteArtifact;
    if (!active || !active.live || active.ai !== ai) { return; }
    var paths = Object.keys(ai.liveFiles || {});
    paths.sort(function (a, b) {
      var aHtml = /\.(?:html?|xhtml)$/i.test(a) ? 0 : 1;
      var bHtml = /\.(?:html?|xhtml)$/i.test(b) ? 0 : 1;
      return aHtml - bHtml || a.localeCompare(b);
    });
    if (paths.indexOf(active.path) < 0) { active.path = paths[0] || ""; }
    $("websiteArtifactTitle").textContent = ai.artifact
      ? (ai.artifact.title || "Website")
      : (active.path || "Website wird erstellt");
    $("websiteCodeFiles").innerHTML = "";
    for (var i = 0; i < paths.length; i++) {
      (function (path) {
        var button = el("button", "", path);
        button.type = "button";
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", path === active.path ? "true" : "false");
        button.onclick = function () {
          active.path = path;
          updateLiveWebsiteArtifact(ai);
        };
        $("websiteCodeFiles").appendChild(button);
      })(paths[i]);
    }
    if (ai.liveError) {
      $("websiteArtifactStatus").textContent = ai.liveError;
    } else if (ai.artifact) {
      $("websiteArtifactStatus").textContent = "Artefakt fertiggestellt.";
    } else {
      $("websiteArtifactStatus").textContent = paths.length
        ? "Dateien werden im Chat-Arbeitsbereich erstellt …"
        : "HTML-Datei oder Website wird erstellt …";
    }
    var hasSelected = active.path &&
      Object.prototype.hasOwnProperty.call(ai.liveFiles || {}, active.path);
    var selected = hasSelected ? ai.liveFiles[active.path] : null;
    if (!$("websiteCodePanel").hidden && hasSelected) {
      renderWebsiteSource(selected, active.path);
    }
    if (!$("websitePreviewPanel").hidden) {
      var previewPath = "";
      for (var j = 0; j < paths.length; j++) {
        if (/\.(?:html?|xhtml)$/i.test(paths[j])) { previewPath = paths[j]; break; }
      }
      $("websitePreviewFrame").srcdoc = previewPath
        ? livePreviewHtml(ai.liveFiles[previewPath], ai.liveFiles, previewPath)
        : "";
    }
  }
  function openLiveWebsiteArtifact(ai, tab) {
    state.artifactRequestSeq++;
    state.activeWebsiteArtifact = { live: true, ai: ai, path: "" };
    $("websiteArtifactModal").hidden = false;
    $("websitePreviewFrame").src = "about:blank";
    $("websitePreviewFrame").srcdoc = "";
    $("websiteCodeFiles").innerHTML = "";
    resetWebsiteSource();
    setWebsiteArtifactTab(tab || "code");
    updateLiveWebsiteArtifact(ai);
  }
  function openWebsiteArtifact(artifactId, tab) {
    var modal = $("websiteArtifactModal");
    var sequence = ++state.artifactRequestSeq;
    state.activeWebsiteArtifact = null;
    modal.hidden = false;
    $("websiteArtifactTitle").textContent = "Artefakte";
    $("websiteArtifactStatus").textContent = "Website-Dateien werden geladen …";
    $("websitePreviewFrame").src = "about:blank";
    $("websiteCodeFiles").innerHTML = "";
    resetWebsiteSource();
    setWebsiteArtifactTab(tab || "preview");
    xhr("GET", "/api/code/artifacts/" + encodeURIComponent(artifactId), null, function (err, data) {
      if (sequence !== state.artifactRequestSeq || modal.hidden) { return; }
      if (err || !data || !data.artifact) {
        $("websiteArtifactStatus").textContent = err || "Website-Artefakt konnte nicht geladen werden.";
        return;
      }
      var artifact = data.artifact;
      state.activeWebsiteArtifact = artifact;
      $("websiteArtifactTitle").textContent = artifact.title || "Artefakte";
      var files = artifact.files || [];
      if (!files.length) {
        $("websiteArtifactStatus").textContent = "Keine lesbaren Quellcodedateien im Artefakt gefunden.";
      } else {
        $("websiteArtifactStatus").textContent = "";
        for (var i = 0; i < files.length; i++) {
          (function (file, index) {
            var button = el("button", "", file.path);
            button.type = "button";
            button.setAttribute("role", "tab");
            button.setAttribute("aria-selected", index === 0 ? "true" : "false");
            button.onclick = function () {
              var buttons = $("websiteCodeFiles").querySelectorAll("button");
              for (var j = 0; j < buttons.length; j++) {
                buttons[j].setAttribute("aria-selected", buttons[j] === button ? "true" : "false");
              }
              renderWebsiteSource(file.content, "artifact:" + file.path);
            };
            $("websiteCodeFiles").appendChild(button);
            if (index === 0) { renderWebsiteSource(file.content, "artifact:" + file.path); }
          })(files[i], i);
        }
      }
      setWebsiteArtifactTab(tab || "preview");
    });
  }
  function closeWebsiteArtifact() {
    state.artifactRequestSeq += 1;
    state.activeWebsiteArtifact = null;
    $("websitePreviewFrame").src = "about:blank";
    $("websiteArtifactModal").hidden = true;
  }
  function refreshChatList(done) {
    xhr("GET", "/api/code/chats", null, function (err, data) {
      if (err) {
        $("sessionList").innerHTML = "";
        $("sessionList").appendChild(el("div", "session-empty", "Sitzungen konnten nicht geladen werden."));
        if (done) { done(err); }
        return;
      }
      state.chats = (data && data.chats) || [];
      if (data && data.dir) { state.workspace = data.dir; }
      renderChatList();
      updateLabels();
      if (done) { done(null); }
    });
  }
  function loadChat(chatId) {
    if (state.streaming) { setStatus("Bitte warte, bis die aktuelle Aufgabe beendet ist."); return; }
    var seq = ++state.loadSeq;
    state.historyLoading = true;
    setStatus("Sitzung wird geladen …");
    xhr("GET", "/api/code/chat?id=" + encodeURIComponent(chatId), null, function (err, data) {
      if (seq !== state.loadSeq) { return; }
      if (err) {
        state.historyLoading = false;
        setStatus(err);
        return;
      }
      state.chatId = data.chat.id;
      state.skillIds = Array.isArray(data.chat.skill_ids) ? data.chat.skill_ids.slice() : [];
      state.newSessionChosen = false;
      LS.set("cc_chat_id", state.chatId);
      state.terminalHistoryChatId = null;
      var savedTab = state.sandboxTabs[state.chatId];
      if (["chat", "terminal", "files", "preview", "processes"].indexOf(savedTab) === -1) {
        savedTab = "chat";
      }
      switchSandboxTab(savedTab);
      $("chatTitle").textContent = data.chat.title;
      updateLabels();
      loadSandboxStatus();
      state.model = data.chat.model || state.model;
      state.effort = data.chat.effort || state.effort;
      state.mode = data.chat.mode || state.mode;
      LS.set("cc_model", state.model);
      LS.set("cc_effort", state.effort);
      LS.set("cc_mode", state.mode);
      $("msgs").innerHTML = "";
      for (var i = 0; i < data.messages.length; i++) {
        var message = data.messages[i];
        if (message.role === "user") { addUser(message.content); }
        else if (message.role === "assistant") { renderStoredAssistant(message); }
      }
      state.historyLoading = false;
      setStatus("");
      renderSkillPicker();
      updateLabels();
      buildModelPanel();
      buildModePanel();
      renderChatList();
      toBottom();
      closeSidebarOnMobile();
    });
  }
  function loadSkills(userId) {
    xhr("GET", "/api/user/skills?surface=code", null, function (err, data) {
      if (err || !data) { setStatus(err || "Skills konnten nicht geladen werden."); return; }
      skillCatalog = data.skills || [];
      var available = {};
      for (var i = 0; i < skillCatalog.length; i++) available[skillCatalog[i].id] = true;
      var previous = state.skillIds.length;
      state.skillIds = state.skillIds.filter(function (id) { return available[id]; });
      renderSkillPicker();
      if (state.skillIds.length !== previous) saveChatSkillSelection();
    });
  }
  function updateSkillPickerButton() {
    var button = $("skillPickerBtn");
    $("skillPickerLabel").textContent = "Skills · " + state.skillIds.length;
    button.classList.toggle("has-skills", state.skillIds.length > 0);
    $("skillCount").textContent = state.skillIds.length
      + (state.skillIds.length === 1 ? " Skill aktiv" : " Skills aktiv");
  }
  function renderSkillPicker() {
    var list = $("skillList");
    var query = $("skillSearch").value.toLowerCase().replace(/^\s+|\s+$/g, "");
    list.innerHTML = "";
    var shown = 0;
    for (var i = 0; i < skillCatalog.length; i++) {
      var skill = skillCatalog[i];
      var labelText = (skill.name + " " + (skill.description || "")).toLowerCase();
      if (query && labelText.indexOf(query) < 0) continue;
      shown++;
      var row = el("label", "skill-option");
      var checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = state.skillIds.indexOf(skill.id) >= 0;
      checkbox.onchange = (function (item, input) {
        return function () {
          var next = state.skillIds.slice();
          var position = next.indexOf(item.id);
          if (input.checked && position < 0) {
            var chars = Number(item.instruction_chars) || 0;
            for (var j = 0; j < next.length; j++) {
              for (var k = 0; k < skillCatalog.length; k++) {
                if (skillCatalog[k].id === next[j]) chars += Number(skillCatalog[k].instruction_chars) || 0;
              }
            }
            if (chars > 65536) {
              input.checked = false;
              setStatus("Die ausgewählten Skills dürfen zusammen höchstens 64 KB Anweisungen enthalten.");
              return;
            }
            next.push(item.id);
          } else if (!input.checked && position >= 0) {
            next.splice(position, 1);
          }
          state.skillIds = next;
          renderSkillPicker();
        };
      })(skill, checkbox);
      var copy = el("span", "skill-option-copy");
      copy.appendChild(el("span", "skill-option-name", skill.name));
      if (skill.description) copy.appendChild(el("span", "skill-option-description", skill.description));
      row.appendChild(checkbox);
      row.appendChild(copy);
      list.appendChild(row);
    }
    if (!shown) list.appendChild(el("div", "session-empty", skillCatalog.length
      ? "Keine passenden Skills gefunden." : "Für diesen Bereich sind keine Skills verfügbar."));
    updateSkillPickerButton();
  }
  function saveChatSkillSelection() {
    if (!state.chatId) return;
    var chatId = state.chatId;
    xhr("POST", "/api/code/chat/skills",
      { chat_id: chatId, skill_ids: state.skillIds.slice() }, function (err) {
        if (err) { setStatus(err); return; }
      });
  }
  function openSkillPicker() {
    $("skillSearch").value = "";
    renderSkillPicker();
    $("skillModal").hidden = false;
    $("skillSearch").focus();
  }
  function closeSkillPicker() {
    $("skillModal").hidden = true;
    saveChatSkillSelection();
  }
  function importSkill() {
    window.OpenChatUI.prompt({
      title: "GitHub-Skill hinzufügen",
      description: "Importiere eine SKILL.md aus einem öffentlichen GitHub-Repository.",
      label: "GitHub-Repository-URL",
      type: "url",
      placeholder: "https://github.com/besitzer/repository",
      submitLabel: "Repository prüfen"
    }, function (repo, dialog) {
      function submit(path, activeDialog) {
        activeDialog.setBusy(true);
        xhr("POST", "/api/user/skills/import", {
          github_url: repo, skill_path: path || ""
        }, function (err, data) {
          if (err) {
            var message = data && data.error ? data.error : err;
            var choices = message.match(/Mehrere Skills gefunden\. Bitte einen Pfad auswählen: (.+)/);
            if (choices) {
              activeDialog.setBusy(false);
              activeDialog.close();
              window.OpenChatUI.prompt({
                title: "Skill-Datei auswählen",
                description: "In diesem Repository wurden mehrere Skills gefunden: " + choices[1],
                label: "Pfad zur SKILL.md",
                placeholder: "z. B. skills/mein-skill/SKILL.md",
                submitLabel: "Skill importieren"
              }, function (selected, pathDialog) {
                submit(selected.trim(), pathDialog);
              });
              return;
            }
            activeDialog.setBusy(false);
            activeDialog.setError(message);
            return;
          }
          activeDialog.setBusy(false);
          var skillId = "user:" + data.skill.id;
          if (state.skillIds.indexOf(skillId) < 0) state.skillIds.push(skillId);
          loadSkills(state.userId);
          closeSkillPicker();
          activeDialog.close();
          window.OpenChatUI.showNotice(data.message || "Skill importiert.");
        });
      }
      submit("", dialog);
    });
  }
  function loadChatHistory() {
    var restoreId = state.chatId;
    refreshChatList(function (err) {
      state.historyLoading = false;
      if (err || !restoreId || state.newSessionChosen) { return; }
      var found = false;
      for (var i = 0; i < state.chats.length; i++) {
        if (state.chats[i].id === restoreId) { found = true; break; }
      }
      if (found) { loadChat(restoreId); }
      else {
        state.chatId = null;
        LS.remove("cc_chat_id");
        switchSandboxTab("chat");
        updateLabels();
        renderChatList();
      }
    });
  }
  function newChat() {
    if (state.streaming) { setStatus("Bitte stoppe zuerst die aktuelle Aufgabe."); return; }
    state.loadSeq++;
    state.chatId = null;
    state.skillIds = [];
    state.terminalHistoryChatId = null;
    $("terminalOutput").textContent = "";
    switchSandboxTab("chat");
    renderSkillPicker();
    state.historyLoading = false;
    state.newSessionChosen = true;
    LS.remove("cc_chat_id");
    $("msgs").innerHTML = "";
    $("chatTitle").textContent = "Neue Sitzung";
    updateLabels();
    $("visibilityToggle").disabled = true;
    $("visibilityToggle").getElementsByTagName("span")[0].textContent = "Privat";
    setStatus("");
    renderChatList();
    closeSidebarOnMobile();
    $("input").focus();
  }
  function closeSidebarOnMobile() {
    if (window.innerWidth <= 760) { document.body.classList.remove("sidebar-open"); }
  }
  function updateSidebarButtons() {
    var mobile = window.innerWidth <= 760;
    var open = mobile
      ? document.body.classList.contains("sidebar-open")
      : !document.body.classList.contains("sidebar-collapsed");
    var label = open
      ? (mobile ? "Seitenleiste schließen" : "Seitenleiste einklappen")
      : (mobile ? "Seitenleiste öffnen" : "Seitenleiste erweitern");
    ["sidebarToggle", "sidebarCollapse"].forEach(function (id) {
      var button = $(id);
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
      button.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }
  function toggleSidebar() {
    if (window.innerWidth <= 760) {
      document.body.classList.toggle("sidebar-open");
      updateSidebarButtons();
      return;
    }
    var collapsed = document.body.classList.toggle("sidebar-collapsed");
    LS.set("cc_sidebar", collapsed ? "1" : "0");
    updateSidebarButtons();
  }

  function init() {
    if (LS.get("cc_sidebar") === "1" && window.innerWidth > 760) {
      document.body.classList.add("sidebar-collapsed");
    }
    updateSidebarButtons();
    $("sidebarToggle").onclick = toggleSidebar;
    $("sidebarCollapse").onclick = toggleSidebar;
    $("newChatBtn").onclick = newChat;
    $("downloadWorkspaceBtn").onclick = function () {
      if (!state.chatId) { return; }
      window.location.href = "/api/code/chat/" + encodeURIComponent(state.chatId) + "/download";
    };
    $("visibilityToggle").onclick = toggleSandboxVisibility;
    window.addEventListener("resize", function () {
      if (window.innerWidth <= 760) {
        document.body.classList.remove("sidebar-collapsed");
      } else {
        document.body.classList.remove("sidebar-open");
        document.body.classList.toggle("sidebar-collapsed", LS.get("cc_sidebar") === "1");
      }
      updateSidebarButtons();
    });
    $("modelBtn").onclick = function () {
      var p = $("modelPanel");
      if (p.style.display === "block") { p.style.display = "none"; return; }
      $("modePanel").style.display = "none";
      buildModelPanel();
      place(p, $("modelBtn"));
    };
    $("modeBtn").onclick = function () {
      var p = $("modePanel");
      if (p.style.display === "block") { p.style.display = "none"; return; }
      $("modelPanel").style.display = "none";
      buildModePanel();
      place(p, $("modeBtn"));
    };
    document.addEventListener("click", function (ev) {
      var t = ev.target;
      var mp = $("modelPanel"), dp = $("modePanel");
      if (window.innerWidth <= 760 && document.body.classList.contains("sidebar-open") &&
          !$("sidebar").contains(t) && !$("sidebarToggle").contains(t)) {
        closeSidebarOnMobile();
      }
      if (mp.style.display === "block" && !mp.contains(t) && !$("modelBtn").contains(t)) { mp.style.display = "none"; }
      if (dp.style.display === "block" && !dp.contains(t) && !$("modeBtn").contains(t)) { dp.style.display = "none"; }
    });
    $("sendBtn").onclick = send;
    var sandboxButtons = $("sandboxTabs").querySelectorAll("button");
    for (var tabIndex = 0; tabIndex < sandboxButtons.length; tabIndex++) {
      (function (button) {
        button.onclick = function () {
          switchSandboxTab(button.getAttribute("data-sandbox-tab"));
        };
      })(sandboxButtons[tabIndex]);
    }
    $("terminalForm").onsubmit = function (event) {
      event.preventDefault();
      executeTerminalCommand();
    };
    $("terminalCancelBtn").onclick = stopTerminalExecution;
    $("skillImportBtn").onclick = importSkill;
    $("skillPickerBtn").onclick = openSkillPicker;
    $("skillClose").onclick = closeSkillPicker;
    $("skillDone").onclick = closeSkillPicker;
    $("skillSearch").addEventListener("input", renderSkillPicker);
    $("skillModal").onclick = function (event) {
      if (event.target === $("skillModal")) closeSkillPicker();
    };
    $("websitePreviewTab").onclick = function () { setWebsiteArtifactTab("preview"); };
    $("websiteCodeTab").onclick = function () { setWebsiteArtifactTab("code"); };
    $("websiteArtifactClose").onclick = closeWebsiteArtifact;
    $("websiteArtifactModal").onclick = function (event) {
      if (event.target === $("websiteArtifactModal")) { closeWebsiteArtifact(); }
    };
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !$("websiteArtifactModal").hidden) { closeWebsiteArtifact(); }
    });
    $("input").addEventListener("input", autosize);
    $("input").addEventListener("keydown", function (ev) {
      if (ev.keyCode === 13 && !ev.shiftKey) { ev.preventDefault(); send(); }
    });
    xhr("GET", "/api/code/me", null, function (authError, authData) {
      if (authError || !authData || !authData.user) {
        state.historyLoading = false;
        $("workspaceLabel").textContent = "Bitte zuerst bei OpenChat anmelden.";
        var login = el("a", "", " Zu OpenChat");
        login.href = "/";
        login.style.color = "var(--blue)";
        $("workspaceLabel").appendChild(login);
        setStatus("Anmeldung erforderlich.");
        return;
      }
      state.userId = authData.user.id;
      loadSkills(authData.user.id);
      loadWebsiteArtifacts();
      loadModelsAndHistory();
    });
    function loadModelsAndHistory() {
    xhr("GET", "/api/code/models", null, function (err, data) {
      if (!err && data && data.models) {
        state.models = data.models;
        if (!state.model) { state.model = data.default || (data.models[0] && data.models[0].id); }
        var found = false;
        for (var i = 0; i < state.models.length; i++) { if (state.models[i].id === state.model) { found = true; } }
        if (!found && state.models.length) { state.model = data.default || state.models[0].id; }
        if (data.dir) { state.workspace = data.dir; }
      }
      updateLabels();
      buildModelPanel();
      buildModePanel();
      if (!err && data && data.status === "pending") {
        window.setTimeout(function () { xhr("GET", "/api/code/models", null, function (e2, d2) {
          if (!e2 && d2 && d2.models) { state.models = d2.models; if (!state.model) { state.model = d2.default; } updateLabels(); buildModelPanel(); }
        }); }, 4000);
      }
    });
    updateLabels();
    loadChatHistory();
    }
  }
  try { init(); } catch (e) { showErr((e && e.message) ? e.message : String(e)); }
})();
