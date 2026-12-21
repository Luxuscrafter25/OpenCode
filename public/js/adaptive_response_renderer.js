/* Reine Hilfsfunktionen (ES5): sicherer Markdown-Renderer + Zahlenformatierung. */
var OpenChatAdaptiveResponseRenderer = (function () {
  var PiMD = (function () {
  var mermaidSources = Object.create(null);
  var mermaidJobs = Object.create(null);
  var mermaidCache = Object.create(null);
  var mermaidCacheOrder = [];
  var mermaidQueue = Promise.resolve();
  var currentMermaidContext = "";
  var mermaidOrdinal = 0;
  var markdownRenderSequence = 0;
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function fmtInt(n) {
    n = Math.round(Number(n) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }
  function fmtRate(x) {
    x = Number(x);
    if (!isFinite(x) || x <= 0) { return "0"; }
    var v = Math.round(x * 10) / 10;
    var s = v >= 100 ? String(Math.round(v)) : String(v);
    return s.replace(".", ",");
  }
  function latex(src) {
    var i = 0, greek = {
      alpha: "\u03b1", beta: "\u03b2", gamma: "\u03b3", delta: "\u03b4",
      epsilon: "\u03b5", theta: "\u03b8", lambda: "\u03bb", mu: "\u03bc",
      pi: "\u03c0", sigma: "\u03c3", phi: "\u03c6", omega: "\u03c9",
      Gamma: "\u0393", Delta: "\u0394", Theta: "\u0398", Lambda: "\u039b",
      Pi: "\u03a0", Sigma: "\u03a3", Phi: "\u03a6", Omega: "\u03a9",
      times: "\u00d7", cdot: "\u00b7", div: "\u00f7", pm: "\u00b1",
      le: "\u2264", leq: "\u2264", ge: "\u2265", geq: "\u2265",
      ne: "\u2260", neq: "\u2260", approx: "\u2248", infty: "\u221e",
      to: "\u2192", rightarrow: "\u2192", leftarrow: "\u2190",
      Rightarrow: "\u21d2", sum: "\u2211", prod: "\u220f", int: "\u222b",
      partial: "\u2202", nabla: "\u2207", forall: "\u2200", exists: "\u2203",
      in: "\u2208", notin: "\u2209", subset: "\u2282", cup: "\u222a",
      cap: "\u2229", land: "\u2227", lor: "\u2228", degree: "\u00b0"
    };
    function group() {
      if (src.charAt(i) !== "{") {
        if (i >= src.length) { return ""; }
        if (src.charAt(i) === "\\") {
          i++;
          var singleCommand = src.slice(i).match(/^[A-Za-z]+/);
          if (singleCommand) {
            i += singleCommand[0].length;
            return esc(greek[singleCommand[0]] || ("\\" + singleCommand[0]));
          }
          if (i >= src.length) { return "\\"; }
        }
        return esc(src.charAt(i++));
      }
      i++;
      return sequence("}", 1);
    }
    function sequence(stop, depth) {
      if (depth > 16) { return ""; }
      var out = "", ch, command, value, second, open, end;
      while (i < src.length) {
        ch = src.charAt(i++);
        if (stop && ch === stop) { break; }
        if (ch === "{") { out += sequence("}", depth + 1); continue; }
        if (ch === "}") { out += esc(ch); continue; }
        if (ch === "^" || ch === "_") {
          value = group();
          out += ch === "^" ? "<sup>" + value + "</sup>" : "<sub>" + value + "</sub>";
          continue;
        }
        if (ch === "\\") {
          if (i >= src.length) { out += esc(ch); continue; }
          if (src.charAt(i) === "\\") { i++; out += "<br>"; continue; }
          command = src.slice(i).match(/^[A-Za-z]+/);
          if (!command) { out += esc(src.charAt(i++)); continue; }
          command = command[0];
          i += command.length;
          if (command === "frac" || command === "dfrac" || command === "tfrac") {
            value = group();
            second = group();
            out += '<span class="math-frac"><span>' + value + "</span><span>" + second + "</span></span>";
          } else if (command === "sqrt") {
            value = group();
            out += '<span class="math-root"><span>\u221a</span><span>' + value + "</span></span>";
          } else if (command === "left" || command === "right" ||
                     command === "displaystyle" || command === "textstyle" ||
                     command === "quad" || command === "qquad") {
            if (command === "quad") { out += " "; }
            if (command === "qquad") { out += "  "; }
          } else if (command === "text" || command === "mathrm" ||
                     command === "operatorname") {
            out += '<span class="math-text">' + group() + "</span>";
          } else if (Object.prototype.hasOwnProperty.call(greek, command)) {
            out += esc(greek[command]);
          } else if (command === "overline" || command === "bar" ||
                     command === "hat" || command === "vec") {
            value = group();
            out += '<span class="math-accent math-' + command + '">' + value + "</span>";
          } else {
            out += esc("\\" + command);
          }
          continue;
        }
        if (ch === "&") { out += "&amp;"; }
        else if (ch === "<") { out += "&lt;"; }
        else if (ch === ">") { out += "&gt;"; }
        else if (ch === '"') { out += "&quot;"; }
        else if (ch === "'") { out += "&#39;"; }
        else { out += ch; }
      }
      return out;
    }
    return sequence("", 0);
  }
  function highlightCode(lang, code) {
    var aliases = { py: "python", js: "javascript", jsx: "javascript", ts: "typescript",
      tsx: "typescript", yml: "yaml", sh: "bash", shell: "bash", zsh: "bash",
      html: "markup", xml: "markup", htm: "markup", csharp: "csharp", "c#": "csharp" };
    lang = String(lang || "").toLowerCase();
    lang = aliases[lang] || lang;
    var keywordSets = {
      python: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda nonlocal not or pass raise return True try while with yield None self",
      javascript: "async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield",
      typescript: "abstract any as async await boolean break case catch class const continue declare default delete do else enum export extends false finally for from function if implements import in infer instanceof interface is keyof let module namespace never new null number object of private protected public readonly return static string super switch symbol this throw true try type typeof undefined var void while with yield",
      java: "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null",
      c: "auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while",
      cpp: "alignas auto bool break case catch char class const constexpr continue default delete do double else enum explicit export extern false float for friend if inline int long namespace new nullptr operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while",
      csharp: "abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while",
      go: "break case chan const continue default defer else fallthrough false for func go goto if import interface map package range return select struct switch true type var",
      rust: "as async await break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while",
      sql: "add all alter as asc begin by case cast commit create cross current_date current_timestamp database delete desc distinct drop else end except exists false fetch from full grant group having in index inner insert into is join left like limit not null offset on or order outer primary procedure references right rollback row select set table then true union unique update values view when where with"
    };
    var keywords = keywordSets[lang] || "";
    var comments = "";
    if (/^(python|bash|yaml)$/.test(lang)) { comments = "#[^\\n]*"; }
    else if (lang === "sql") { comments = "--[^\\n]*"; }
    else if (lang === "markup") { comments = "<!--[\\s\\S]*?-->"; }
    else if (/^(javascript|typescript|java|c|cpp|csharp|go|rust|css)$/.test(lang)) {
      comments = "\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*";
    }
    var alternatives = [];
    if (comments) { alternatives.push("(" + comments + ")"); }
    alternatives.push("\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'|`(?:\\\\.|[^`\\\\])*`");
    if (keywords) { alternatives.push("\\b(?:" + keywords.replace(/ /g, "|") + ")\\b"); }
    alternatives.push("\\b\\d+(?:\\.\\d+)?\\b");
    alternatives.push("[+*/%=!<>&|^~?:.-]+");
    var matcher = new RegExp(alternatives.join("|"), "gm"), result = "", last = 0, match, token, cls;
    while ((match = matcher.exec(code)) !== null) {
      token = match[0];
      result += esc(code.slice(last, match.index));
      if (comments && new RegExp("^(?:" + comments + ")$").test(token)) { cls = "tok-comment"; }
      else if (/^(["'`])/.test(token)) { cls = "tok-string"; }
      else if (/^\d/.test(token)) { cls = "tok-number"; }
      else if (keywords && new RegExp("^(?:" + keywords.replace(/ /g, "|") + ")$", "i").test(token)) { cls = "tok-keyword"; }
      else { cls = "tok-operator"; }
      result += '<span class="' + cls + '">' + esc(token) + "</span>";
      last = matcher.lastIndex;
    }
    return result + esc(code.slice(last));
  }
  function isMermaidSource(source) {
    return /^(?:graph|flowchart)\s+(?:TB|TD|BT|LR|RL)\b|^(?:sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|xychart-beta|mindmap|timeline|quadrantChart|gitGraph|sankey-beta|architecture-beta|block-beta|packet-beta|requirementDiagram|journey|kanban|radar-beta|C4(?:Context|Container|Component|Dynamic|Deployment))\b/im
      .test(String(source || "").replace(/^\s+/, ""));
  }
  function isMermaidBlock(block) {
    var language = String(block.lang || "").toLowerCase();
    return language === "mermaid" ||
      (language !== "mermaid-source" && (!language || /^(?:text|plain|plaintext|txt)$/.test(language)) &&
       isMermaidSource(block.code));
  }
  function codeHtml(block) {
    var language = block.lang || "Code";
    if (block.allowAutoMermaid !== false && isMermaidBlock(block)) {
      return mermaidPlaceholder(
        block.code,
        block.blockId,
        block.appearance,
        block.complete !== false,
        !!block.finalized
      );
    }
    return '<div class="codeblock"><div class="cb-head"><span>' + esc(language) +
      '</span><button type="button" class="cb-copy">Kopieren</button></div><pre><code class="language-' +
      esc(block.lang || "plain") + '">' + highlightCode(block.lang, block.code) +
      "</code></pre></div>";
  }
  function renderCode(lang, source) {
    return codeHtml({
      lang: String(lang || ""),
      code: String(source == null ? "" : source),
      allowAutoMermaid: false,
    });
  }
  function splitTableRow(row) {
    row = String(row).replace(/^\s*\|/, "").replace(/\|\s*$/, "");
    var cells = [], cell = "", i, ch;
    for (i = 0; i < row.length; i++) {
      ch = row.charAt(i);
      if (ch === "\\" && row.charAt(i + 1) === "|") { cell += "|"; i++; }
      else if (ch === "|") { cells.push(cell.replace(/^\s+|\s+$/g, "")); cell = ""; }
      else { cell += ch; }
    }
    cells.push(cell.replace(/^\s+|\s+$/g, ""));
    return cells;
  }
  function isTableSeparator(line) {
    return /\|/.test(line) && splitTableRow(line).length > 0 &&
      splitTableRow(line).every(function (cell) { return /^:?-{3,}:?$/.test(cell); });
  }
  function tableAlignClass(alignment) {
    var left = alignment && alignment.charAt(0) === ":";
    var right = alignment && alignment.charAt(alignment.length - 1) === ":";
    if (left && right) { return ' class="align-center"'; }
    if (left) { return ' class="align-left"'; }
    if (right) { return ' class="align-right"'; }
    return "";
  }
  function tableHtml(lines, start) {
    var headers = splitTableRow(lines[start]), alignments = splitTableRow(lines[start + 1]);
    var j, cells, k, html = '<div class="table-wrap"><table><thead><tr>';
    for (j = 0; j < headers.length; j++) {
      html += '<th scope="col"' + tableAlignClass(alignments[j]) + ">" + inline(headers[j]) + "</th>";
    }
    html += "</tr></thead><tbody>";
    for (j = start + 2; j < lines.length && /\|/.test(lines[j]); j++) {
      cells = splitTableRow(lines[j]);
      html += "<tr>";
      for (k = 0; k < headers.length; k++) {
        html += "<td" + tableAlignClass(alignments[k]) + ">" + inline(cells[k] || "") + "</td>";
      }
      html += "</tr>";
    }
    html += "</tbody></table></div>";
    return { html: html, end: j };
  }
  function mermaidHash(value) {
    var hash = 2166136261;
    for (var i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16) + "-" + value.length.toString(36);
  }
  function mermaidPalette(appearance) {
    appearance = appearance && typeof appearance === "object" ? appearance : {};
    function color(value) {
      return typeof value === "string" && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(value)
        ? value.toLowerCase() : "";
    }
    function computedColor(value) {
      var hex = color(value);
      if (hex) { return hex; }
      var match = String(value || "").match(
        /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(\d*\.?\d+))?\s*\)$/i
      );
      if (!match || (match[4] && Number(match[4]) < 0.99)) { return ""; }
      var channels = [Number(match[1]), Number(match[2]), Number(match[3])];
      if (channels.some(function (channel) { return channel > 255; })) { return ""; }
      return "#" + channels.map(function (channel) {
        return ("0" + channel.toString(16)).slice(-2);
      }).join("");
    }
    var colors = Array.isArray(appearance.colors)
      ? appearance.colors.map(color).filter(Boolean).slice(0, 12) : [];
    var background = color(appearance.background);
    var text = color(appearance.text);
    if (!(background && text)) {
      var rootStyle = typeof document !== "undefined" && document.documentElement &&
        typeof window !== "undefined" ? window.getComputedStyle(document.documentElement) : null;
      background = computedColor(rootStyle && rootStyle.getPropertyValue("--bg").trim()) || "#191817";
      text = computedColor(rootStyle && rootStyle.getPropertyValue("--text").trim()) || "#f4f1ec";
    }
    return {
      background: background,
      text: text,
      primary: colors[0] || color(appearance.accent) || "#d97757",
      secondary: colors[1] || "#63b58b",
      tertiary: colors[2] || "#d9a441",
      accent: color(appearance.accent) || colors[0] || "#d97757",
    };
  }
  function mermaidErrorHtml(message, source) {
    return '<div class="mermaid-error-message" role="alert">' + esc(message) +
      '</div><details class="mermaid-source"><summary>Diagrammcode anzeigen</summary>' +
      "<pre><code>" + esc(source) + "</code></pre></details>";
  }
  function mermaidPlaceholder(source, blockId, appearance, complete, finalized) {
    source = String(source || "");
    if (!complete) {
      if (finalized) {
        return '<figure class="mermaid-figure mermaid-error">' +
          mermaidErrorHtml("Das Mermaid-Diagramm wurde nicht vollständig abgeschlossen.", source) +
          "</figure>";
      }
      return '<figure class="mermaid-figure mermaid-pending" data-mermaid-state="streaming" ' +
        'aria-live="polite" aria-busy="true">' +
        '<span class="mermaid-status">Diagramm wird aufgebaut …</span></figure>';
    }
    if (!source.trim()) {
      return '<figure class="mermaid-figure mermaid-error">' +
        mermaidErrorHtml("Die Mermaid-Definition ist leer.", source) + "</figure>";
    }
    if (source.length > 32000 || /%%\s*\{/.test(source)) {
      return '<figure class="mermaid-figure mermaid-error">' +
        mermaidErrorHtml("Diese Mermaid-Definition kann aus Sicherheitsgründen nicht gerendert werden.", source) +
        "</figure>";
    }
    var palette = mermaidPalette(appearance);
    var identity = blockId ? "block:" + blockId
      : (currentMermaidContext || "code:" + mermaidHash(source)) + ":" + mermaidOrdinal++;
    var keySource = identity + "\u0000" + source + "\u0000" + JSON.stringify(palette);
    var key = "mermaid-" + mermaidHash(keySource);
    var renderKey = "mermaid-content-" + mermaidHash(
      source + "\u0000" + JSON.stringify(palette));
    mermaidSources[key] = { source: source, palette: palette };
    var cached = mermaidCache[key];
    if (cached) {
      delete mermaidSources[key];
      return '<figure class="mermaid-figure ' + (cached.ok ? "mermaid-ready" : "mermaid-error") +
        '" data-mermaid-key="' + key + '" data-mermaid-render-key="' + renderKey +
        '" data-mermaid-state="' +
        (cached.ok ? "ready" : "error") + '">' +
        (cached.ok ? cached.svg : mermaidErrorHtml(cached.message, source)) + "</figure>";
    }
    return '<figure class="mermaid-figure mermaid-pending" data-mermaid-key="' + key +
      '" data-mermaid-render-key="' + renderKey +
      '" data-mermaid-state="pending" aria-busy="true">' +
      '<span class="mermaid-status" role="status">Diagramm wird gerendert …</span></figure>';
  }
  function sanitizeMermaidSvg(source) {
    if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
      throw new Error("SVG-Ausgabe kann in diesem Browser nicht sicher geprüft werden.");
    }
    var markup = String(source || "");
    if (/\bxlink:/.test(markup) && !/\bxmlns:xlink\s*=/.test(markup.slice(0, 512))) {
      markup = markup.replace(
        /<svg\b/,
        '<svg xmlns:xlink="http://www.w3.org/1999/xlink"'
      );
    }
    var documentNode = new DOMParser().parseFromString(markup, "image/svg+xml");
    if (documentNode.querySelector("parsererror") ||
        !documentNode.documentElement ||
        documentNode.documentElement.localName.toLowerCase() !== "svg") {
      throw new Error("Mermaid hat kein gültiges SVG erzeugt.");
    }
    var root = documentNode.documentElement;
    var unsafeNodes = root.querySelectorAll("script,foreignObject,iframe,object,embed");
    for (var i = unsafeNodes.length - 1; i >= 0; i--) {
      unsafeNodes[i].parentNode.removeChild(unsafeNodes[i]);
    }
    var elements = [root].concat(Array.prototype.slice.call(root.querySelectorAll("*")));
    for (var j = 0; j < elements.length; j++) {
      var attributes = Array.prototype.slice.call(elements[j].attributes);
      for (var a = 0; a < attributes.length; a++) {
        var name = attributes[a].name.toLowerCase();
        var value = attributes[a].value;
        if (/^on/.test(name) ||
            ((name === "href" || name === "xlink:href") && value.charAt(0) !== "#") ||
            /url\s*\(\s*(['"])?(?:https?:|\/\/|data:|javascript:)/i.test(value)) {
          elements[j].removeAttribute(attributes[a].name);
        }
      }
    }
    var styles = root.querySelectorAll("style");
    for (var s = styles.length - 1; s >= 0; s--) {
      if (/@import|expression\s*\(|javascript:/i.test(styles[s].textContent || "")) {
        styles[s].parentNode.removeChild(styles[s]);
      }
    }
    return new XMLSerializer().serializeToString(root);
  }
  function rememberMermaidResult(key, result) {
    mermaidCache[key] = result;
    mermaidCacheOrder.push(key);
    while (mermaidCacheOrder.length > 64) {
      var old = mermaidCacheOrder.shift();
      delete mermaidCache[old];
    }
  }
  function applyMermaidResult(key, node, result, source) {
    if (!node || !node.isConnected || node.getAttribute("data-mermaid-key") !== key) { return; }
    node.className = "mermaid-figure " + (result.ok ? "mermaid-ready" : "mermaid-error");
    node.setAttribute("data-mermaid-state", result.ok ? "ready" : "error");
    node.removeAttribute("aria-busy");
    node.innerHTML = result.ok ? result.svg : mermaidErrorHtml(result.message, source);
  }
  function applyMermaidResultToMatches(key, node, result, source) {
    var matches = [];
    if (node) { matches.push(node); }
    if (typeof document !== "undefined" && document.querySelectorAll) {
      var selector = '.mermaid-figure[data-mermaid-key="' + key + '"]';
      var current = document.querySelectorAll(selector);
      for (var i = 0; i < current.length; i++) {
        if (matches.indexOf(current[i]) < 0) { matches.push(current[i]); }
      }
    }
    for (var j = 0; j < matches.length; j++) {
      applyMermaidResult(key, matches[j], result, source);
    }
  }
  function enqueueMermaidRender(key, node) {
    var sourceEntry = mermaidSources[key];
    if (!sourceEntry) { return; }
    var cached = mermaidCache[key];
    if (cached) {
      applyMermaidResult(key, node, cached, sourceEntry.source);
      return;
    }
    if (mermaidJobs[key]) { return; }
    var runtime = typeof window !== "undefined" ? window.mermaid : null;
    if (!runtime || typeof runtime.initialize !== "function" ||
        typeof runtime.parse !== "function" || typeof runtime.render !== "function") {
      var unavailable = {
        ok: false,
        message: "Der lokale Mermaid-Renderer ist nicht verfügbar.",
      };
      rememberMermaidResult(key, unavailable);
      applyMermaidResultToMatches(key, node, unavailable, sourceEntry.source);
      delete mermaidSources[key];
      return;
    }
    var palette = sourceEntry.palette;
    var config = {
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "base",
      htmlLabels: false,
      themeVariables: {
        background: palette.background,
        mainBkg: palette.background,
        primaryColor: palette.primary,
        primaryTextColor: palette.text,
        primaryBorderColor: palette.accent,
        lineColor: palette.accent,
        secondaryColor: palette.secondary,
        secondaryTextColor: palette.text,
        tertiaryColor: palette.tertiary,
        tertiaryTextColor: palette.text,
        textColor: palette.text,
        nodeTextColor: palette.text,
        edgeLabelBackground: palette.background,
        fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      },
      flowchart: { useMaxWidth: true },
    };
    var job = mermaidQueue.then(function () {
      runtime.initialize(config);
      return Promise.resolve(runtime.parse(sourceEntry.source)).then(function () {
        return runtime.render(key, sourceEntry.source);
      });
    }).then(function (rendered) {
      var svg = sanitizeMermaidSvg(rendered && rendered.svg);
      var result = { ok: true, svg: svg };
      rememberMermaidResult(key, result);
      applyMermaidResultToMatches(key, node, result, sourceEntry.source);
      delete mermaidSources[key];
    }).catch(function () {
      var result = {
        ok: false,
        message: "Das Diagramm ist ungültig oder wird von Mermaid 11.12.2 nicht unterstützt.",
      };
      rememberMermaidResult(key, result);
      applyMermaidResultToMatches(key, node, result, sourceEntry.source);
      delete mermaidSources[key];
    });
    mermaidJobs[key] = job;
    mermaidQueue = job.then(function () {}, function () {});
    job.then(function () { delete mermaidJobs[key]; }, function () { delete mermaidJobs[key]; });
  }
  function hydrateMermaid(container) {
    if (!container || typeof container.querySelectorAll !== "function") { return; }
    var pending = [];
    if (container.nodeType === 1 && container.classList &&
        container.classList.contains("mermaid-figure") &&
        container.getAttribute("data-mermaid-state") === "pending") {
      pending.push(container);
    }
    var descendants = container.querySelectorAll(
      '.mermaid-figure[data-mermaid-key][data-mermaid-state="pending"]');
    for (var i = 0; i < descendants.length; i++) {
      pending.push(descendants[i]);
    }
    for (var j = 0; j < pending.length; j++) {
      enqueueMermaidRender(pending[j].getAttribute("data-mermaid-key"), pending[j]);
    }
  }
  if (typeof document !== "undefined" && typeof MutationObserver !== "undefined" &&
      document.documentElement) {
    var mermaidObserver = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        for (var j = 0; j < records[i].addedNodes.length; j++) {
          var added = records[i].addedNodes[j];
          if (added.nodeType === 1) { hydrateMermaid(added); }
        }
      }
    });
    mermaidObserver.observe(document.documentElement, { childList: true, subtree: true });
  }
  function inline(s) {
    var tokens = [];
    function hold(html) { tokens.push(html); return "\u0001I" + (tokens.length - 1) + "\u0001"; }
    s = String(s);
    s = s.replace(/`([^`\n]+)`/g, function (m, code) { return hold("<code>" + esc(code) + "</code>"); });
    s = s.replace(/!\[([^\]\n]*)\]\((https:\/\/[^\s)]+)\)/gi, function (m, alt, url) {
      return hold('<img class="md-image" src="' + esc(url) + '" alt="' + esc(alt) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer">');
    });
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gi, function (m, label, url) {
      return hold('<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + "</a>");
    });
    s = s.replace(/\$\$([^\n$]+)\$\$|\\\(([^)\n]+)\\\)/g, function (m, display, inlineMath) {
      return hold('<span class="math-inline">' + latex(display || inlineMath) + "</span>");
    });
    s = s.replace(/(^|[^\\])\$([^\n$]+)\$/g, function (m, prefix, math) {
      return prefix + hold('<span class="math-inline">' + latex(math) + "</span>");
    });
    s = esc(s);
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    s = s.replace(/_([^_\n]+)_/g, "<em>$1</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    s = s.replace(/\u0001I(\d+)\u0001/g, function (m, index) { return tokens[parseInt(index, 10)] || ""; });
    return s;
  }
  function render(src, options) {
    src = String(src == null ? "" : src).replace(/\r\n?/g, "\n").replace(/\u0001/g, "");
    var previousMermaidContext = currentMermaidContext;
    var previousMermaidOrdinal = mermaidOrdinal;
    currentMermaidContext = options && options.renderKey
      ? String(options.renderKey)
      : "markdown-" + (++markdownRenderSequence) + "-" + mermaidHash(src);
    mermaidOrdinal = 0;
    var lines = src.split("\n"), out = [], blocks = [], inCode = false;
    var fenceChar = "", fenceLength = 0, lang = "", buf = [], i, ln, fm;
    function addBlock(html) {
      blocks.push(html);
      out.push("\u0001B" + (blocks.length - 1) + "\u0001");
    }
    for (i = 0; i < lines.length; i++) {
      ln = lines[i];
      fm = ln.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (inCode) {
        if (fm && fm[1].charAt(0) === fenceChar && fm[1].length >= fenceLength && !fm[2].replace(/^\s+|\s+$/g, "")) {
          inCode = false;
          addBlock(codeHtml({
            lang: lang, code: buf.join("\n"), complete: true,
            blockId: currentMermaidContext + "-fence-" + blocks.length,
          }));
        } else { buf.push(ln); }
        continue;
      }
      if (fm) {
        inCode = true;
        fenceChar = fm[1].charAt(0);
        fenceLength = fm[1].length;
        lang = fm[2].replace(/^\s+|\s+$/g, "").split(/\s+/)[0].replace(/[^\w+#.\-]/g, "");
        buf = [];
      } else { out.push(ln); }
    }
    if (inCode) {
      addBlock(codeHtml({
        lang: lang,
        code: buf.join("\n"),
        complete: false,
        finalized: !(options && options.finalized === false),
        blockId: currentMermaidContext + "-fence-" + blocks.length,
      }));
    }
    var html = "", para = [], stack = [];
    function flushPara() {
      if (para.length) { html += "<p>" + inline(para.join("\n")).replace(/\n/g, "<br>") + "</p>"; para = []; }
    }
    function closeLists(to) {
      while (stack.length > to) { var item = stack.pop(); html += item.ord ? "</ol>" : "</ul>"; }
    }
    var m, level, ord, quote, j, table, blockMath;
    for (i = 0; i < out.length; i++) {
      ln = out[i];
      if (/^\s*$/.test(ln)) { flushPara(); closeLists(0); continue; }
      m = ln.match(/^\u0001B(\d+)\u0001$/);
      if (m) { flushPara(); closeLists(0); html += blocks[parseInt(m[1], 10)] || ""; continue; }
      if (/^\s*\$\$/.test(ln) || /^\s*\\\[/.test(ln)) {
        flushPara(); closeLists(0);
        var closeToken = /^\s*\$\$/.test(ln) ? "$$" : "\\]";
        blockMath = ln.replace(/^\s*(?:\$\$|\\\[)/, "").replace(/(?:\$\$|\\\])\s*$/, "");
        if (ln.indexOf(closeToken) < 0 || blockMath === ln.replace(/^\s*(?:\$\$|\\\[)/, "")) {
          j = i + 1;
          while (j < out.length && out[j].indexOf(closeToken) < 0) { j++; }
          if (j < out.length) {
            blockMath += "\n" + out.slice(i + 1, j).join("\n");
            blockMath += "\n" + out[j].slice(0, out[j].indexOf(closeToken));
            i = j;
          } else if (i + 1 < out.length) {
            blockMath += "\n" + out.slice(i + 1).join("\n");
            i = out.length;
          }
        }
        html += '<div class="math-block">' + latex(blockMath) + "</div>";
        continue;
      }
      if (i + 1 < out.length && /\|/.test(ln) && isTableSeparator(out[i + 1])) {
        flushPara(); closeLists(0);
        table = tableHtml(out, i);
        html += table.html;
        i = table.end - 1;
        continue;
      }
      m = ln.match(/^(#{1,6})\s+(.*)$/);
      if (m) { flushPara(); closeLists(0); html += "<h" + m[1].length + ">" + inline(m[2]) + "</h" + m[1].length + ">"; continue; }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(ln)) { flushPara(); closeLists(0); html += "<hr>"; continue; }
      m = ln.match(/^\s*>\s?(.*)$/);
      if (m) {
        flushPara(); closeLists(0); quote = [m[1]]; j = i + 1;
        while (j < out.length) {
          var quoteLine = out[j].match(/^\s*>\s?(.*)$/);
          if (!quoteLine) { break; }
          quote.push(quoteLine[1]); j++;
        }
        var callout = quote[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SUCCESS)\]\s*/i);
        if (callout) {
          var calloutType = callout[1].toLowerCase();
          var calloutLabels = { note: "Hinweis", tip: "Tipp", important: "Wichtig",
            warning: "Warnung", caution: "Vorsicht", success: "Erfolg" };
          quote[0] = quote[0].replace(/^\[![A-Z]+\]\s*/i, "");
          html += '<aside class="md-callout callout-' + calloutType + '"><strong>' +
            calloutLabels[calloutType] + "</strong><div>" +
            inline(quote.join("\n")).replace(/\n/g, "<br>") + "</div></aside>";
        } else { html += "<blockquote>" + inline(quote.join("\n")).replace(/\n/g, "<br>") + "</blockquote>"; }
        i = j - 1; continue;
      }
      m = ln.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (m) {
        flushPara();
        level = Math.min(4, Math.floor(m[1].replace(/\t/g, "  ").length / 2));
        ord = /^\d/.test(m[2]);
        closeLists(level + 1);
        if (stack.length === level + 1 && stack[stack.length - 1].ord !== ord) { closeLists(level); }
        while (stack.length < level + 1) { stack.push({ ord: ord }); html += ord ? "<ol>" : "<ul>"; }
        var task = m[3].match(/^\[([ xX])\]\s+(.*)$/);
        if (task) {
          html += '<li class="task-item"><span class="task-checkbox' +
            (task[1].toLowerCase() === "x" ? " checked" : "") + '" aria-hidden="true"></span>' +
            inline(task[2]) + "</li>";
        } else { html += "<li>" + inline(m[3]) + "</li>"; }
        continue;
      }
      closeLists(0);
      para.push(ln);
    }
    flushPara(); closeLists(0);
    currentMermaidContext = previousMermaidContext;
    mermaidOrdinal = previousMermaidOrdinal;
    return html;
  }
  return {
    esc: esc,
    highlightCode: highlightCode,
    render: render,
    renderCode: renderCode,
    renderMermaid: mermaidPlaceholder,
    hydrateMermaid: hydrateMermaid,
    isMermaidBlock: isMermaidBlock,
    fmtInt: fmtInt,
    fmtRate: fmtRate
  };
  })();

/* Incremental rich-response block renderer. Existing PiMD remains the safe
 * fallback renderer; this layer only updates blocks whose source changed. */
  var PiRich = (function () {
  var streamRendererSequence = 0;
  var segmentsRenderSequence = 0;

  function blockType(lines, index) {
    var line = lines[index] || "";
    var fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      return { type: "code", fence: fence[1].charAt(0), length: fence[1].length,
        lang: (fence[2] || "").trim().split(/\s+/)[0].replace(/[^\w+#.\-]/g, "") };
    }
    if (/^\s*\$\$/.test(line) || /^\s*\\\[/.test(line)) {
      return { type: "math" };
    }
    if (/^(#{1,6})\s+/.test(line)) {
      return { type: "heading" };
    }
    if (index + 1 < lines.length && /\|/.test(line) &&
        /\|/.test(lines[index + 1])) {
      return { type: "table" };
    }
    return { type: "text" };
  }

  function parse(source) {
    var lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
    var blocks = [], index = 0, line, info, end, text;
    while (index < lines.length) {
      line = lines[index];
      if (!line.trim()) {
        index += 1;
        continue;
      }
      info = blockType(lines, index);
      if (info.type === "code") {
        end = index + 1;
        while (end < lines.length) {
          var closing = lines[end].match(/^ {0,3}(`{3,}|~{3,})\s*$/);
          if (closing && closing[1].charAt(0) === info.fence &&
              closing[1].length >= info.length) {
            end += 1;
            break;
          }
          end += 1;
        }
        blocks.push({
          id: "rich-" + blocks.length,
          type: "code",
          source: lines.slice(index, end).join("\n"),
          complete: end <= lines.length && end > index + 1 &&
            /^ {0,3}(`{3,}|~{3,})\s*$/.test(lines[end - 1] || ""),
          lang: info.lang,
        });
        index = end;
        continue;
      }
      if (info.type === "math") {
        end = index + 1;
        var close = /^\s*\$\$/.test(line) ? "$$" : "\\]";
        while (end < lines.length && lines[end].indexOf(close) < 0) {
          end += 1;
        }
        if (end < lines.length) { end += 1; }
        blocks.push({
          id: "rich-" + blocks.length,
          type: "math",
          source: lines.slice(index, end).join("\n"),
          complete: end <= lines.length && lines[end - 1].indexOf(close) >= 0,
        });
        index = end;
        continue;
      }
      if (info.type === "table") {
        end = index + 2;
        while (end < lines.length && /\|/.test(lines[end])) { end += 1; }
        blocks.push({
          id: "rich-" + blocks.length,
          type: "table",
          source: lines.slice(index, end).join("\n"),
          complete: /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/
            .test(lines[index + 1] || ""),
        });
        index = end;
        continue;
      }
      end = index + 1;
      while (end < lines.length && lines[end].trim()) {
        if (blockType(lines, end).type !== "text") { break; }
        end += 1;
      }
      text = lines.slice(index, end).join("\n");
      blocks.push({
        id: "rich-" + blocks.length,
        type: info.type,
        source: text,
        complete: true,
      });
      index = end;
    }
    return blocks;
  }

  function renderBlock(block) {
    if (block.type === "code") {
      var code = block.source.replace(/^ {0,3}(`{3,}|~{3,})(.*)\n?/, "");
      code = code.replace(/\n? {0,3}(`{3,}|~{3,})\s*$/, "");
      if (PiMD.isMermaidBlock({ lang: block.lang, code: code })) {
        return PiMD.renderMermaid(
          code, block.id, null, block.complete, !!block.finalized);
      }
      return PiMD.renderCode(block.lang, code);
    }
    if (block.type === "table") {
      var tableLines = block.source.split("\n");
      var header = tableLines[0].replace(/^\s*\|/, "").replace(/\|\s*$/, "")
        .split("|").map(function (cell) { return cell.trim(); });
      var html = '<div class="table-wrap"><table><thead><tr>';
      for (var h = 0; h < header.length; h++) {
        html += "<th>" + PiMD.esc(header[h]) + "</th>";
      }
      html += "</tr></thead><tbody>";
      for (var r = 1; r < tableLines.length; r++) {
        var rowLine = tableLines[r];
        if (/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(rowLine)) {
          continue;
        }
        var cells = rowLine.replace(/^\s*\|/, "").replace(/\|\s*$/, "")
          .split("|").map(function (cell) { return cell.trim(); });
        html += "<tr>";
        for (var c = 0; c < header.length; c++) {
          html += "<td>" + PiMD.esc(cells[c] || "") + "</td>";
        }
        html += "</tr>";
      }
      return html + "</tbody></table></div>";
    }
    return PiMD.render(block.source);
  }

  function safeAppearance(appearance) {
    if (!appearance || typeof appearance !== "object" || Array.isArray(appearance)) {
      return {};
    }
    function safeColor(value) {
      return typeof value === "string" && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(value)
        ? value.toLowerCase() : "";
    }
    var result = {}, background = safeColor(appearance.background);
    var text = safeColor(appearance.text);
    if (background && text) {
      result.background = background;
      result.text = text;
    }
    ["accent", "grid"].forEach(function (key) {
      var value = safeColor(appearance[key]);
      if (value) { result[key] = value; }
    });
    if (Array.isArray(appearance.colors) && appearance.colors.length <= 12) {
      var colors = appearance.colors.map(safeColor);
      if (colors.length && colors.every(Boolean)) { result.colors = colors; }
    }
    if (appearance.category_colors && typeof appearance.category_colors === "object" &&
        !Array.isArray(appearance.category_colors)) {
      var categoryColors = Object.create(null);
      Object.keys(appearance.category_colors).slice(0, 100).forEach(function (label) {
        var color = safeColor(appearance.category_colors[label]);
        if (label.length <= 160 && color) { categoryColors[label] = color; }
      });
      if (Object.keys(categoryColors).length) { result.category_colors = categoryColors; }
    }
    if (typeof appearance.palette === "string" && appearance.palette.length <= 80) {
      result.palette = appearance.palette;
    }
    return result;
  }

  function appearanceStyle(appearance) {
    var palette = safeAppearance(appearance), declarations = [];
    if (palette.background && palette.text) {
      declarations.push("--rich-background:" + palette.background);
      declarations.push("--rich-text:" + palette.text);
      declarations.push("--bg:" + palette.background);
      declarations.push("--bg2:" + palette.background);
      declarations.push("--card:" + palette.background);
      declarations.push("--text:" + palette.text);
      declarations.push("--muted:" + palette.text);
    }
    if (palette.grid) {
      declarations.push("--border:" + palette.grid);
      declarations.push("--rich-grid:" + palette.grid);
    }
    if (palette.accent) { declarations.push("--accent:" + palette.accent); }
    if (palette.colors) {
      for (var i = 0; i < palette.colors.length; i++) {
        declarations.push("--rich-series-" + i + ":" + palette.colors[i]);
      }
    }
    return declarations.join(";");
  }

  function appearanceAttribute(appearance) {
    var declarations = appearanceStyle(appearance);
    return declarations ? ' style="' + declarations + '"' : "";
  }

  function paletteColors(appearance) {
    var palette = safeAppearance(appearance);
    return palette.colors && palette.colors.length
      ? palette.colors
      : ["#6f9ee8", "#63b58b", "#d9a441", "#cb7659", "#a38bd1", "#57aeb1"];
  }

  function seriesColor(appearance, category, index) {
    var palette = safeAppearance(appearance);
    if (typeof category === "string" && palette.category_colors &&
        Object.prototype.hasOwnProperty.call(palette.category_colors, category)) {
      return palette.category_colors[category];
    }
    var colors = paletteColors(appearance);
    return colors[index % colors.length];
  }

  function chartHtml(type, data, appearance) {
    var labels = Array.isArray(data.labels) ? data.labels : [];
    var values = Array.isArray(data.values) ? data.values : [];
    var points = Array.isArray(data.points) ? data.points : [];
    var title = String(data.title || "Diagramm");
    var width = 720, height = 330, left = 64, right = 18, top = 24, bottom = 64;
    var plotWidth = width - left - right, plotHeight = height - top - bottom;
    var svg = '<div class="rich-chart"><div class="rich-chart-title">' +
      PiMD.esc(title) + "</div><svg viewBox=\"0 0 " + width + " " + height +
      '" role="img" aria-label="' + PiMD.esc(title) + '">';
    var i, x, y, min, max, range, baseY, slot, barY, barHeight, path;
    if (type === "chart.pie") {
      var total = values.reduce(function (sum, value) { return sum + value; }, 0);
      if (!labels.length || labels.length !== values.length || total <= 0 ||
          values.some(function (value) { return !isFinite(value) || value < 0; })) {
        return '<div class="rich-fallback">Diagrammdaten sind unvollständig.</div>';
      }
      var centerX = 250, centerY = 150, radius = 108, angle = -Math.PI / 2;
      svg += '<g class="rich-pie">';
      for (i = 0; i < values.length; i++) {
        var slice = values[i] / total * Math.PI * 2;
        var next = angle + slice;
        if (values[i] > 0) {
          if (slice >= Math.PI * 2 - 0.00001) {
            svg += '<circle cx="' + centerX + '" cy="' + centerY + '" r="' + radius +
              '" fill="' + seriesColor(appearance, labels[i], i) + '"><title>' +
              PiMD.esc(labels[i] + ": " + values[i]) + "</title></circle>";
          } else {
            var x1 = centerX + radius * Math.cos(angle);
            var y1 = centerY + radius * Math.sin(angle);
            var x2 = centerX + radius * Math.cos(next);
            var y2 = centerY + radius * Math.sin(next);
            svg += '<path fill="' + seriesColor(appearance, labels[i], i) + '" d="M' + centerX + " " +
              centerY + " L" + x1 + " " + y1 + " A" + radius + " " + radius +
              " 0 " + (slice > Math.PI ? 1 : 0) + " 1 " + x2 + " " + y2 +
              ' Z"><title>' + PiMD.esc(labels[i] + ": " + values[i]) + "</title></path>";
          }
        }
        angle = next;
      }
      svg += "</g>";
      var legendX = 402, legendY = 52;
      for (i = 0; i < labels.length; i++) {
        var legendLabel = labels[i].length > 27 ? labels[i].slice(0, 26) + "\u2026" : labels[i];
        svg += '<rect class="rich-chart-legend-swatch" x="' + legendX +
          '" y="' + (legendY + i * 30) + '" width="10" height="10" fill="' +
          seriesColor(appearance, labels[i], i) + '"/><text class="rich-chart-label" x="' +
          (legendX + 18) + '" y="' + (legendY + i * 30 + 9) + '">' +
          PiMD.esc(legendLabel) + "</text>";
      }
      return svg + "</svg></div>";
    }
    if (type === "chart.scatter") {
      if (!points.length || points.some(function (point) {
        return !point || !isFinite(point.x) || !isFinite(point.y);
      })) {
        return '<div class="rich-fallback">Diagrammdaten sind unvollständig.</div>';
      }
      min = Math.min.apply(Math, points.map(function (point) { return point.x; }));
      max = Math.max.apply(Math, points.map(function (point) { return point.x; }));
      var minY = Math.min.apply(Math, points.map(function (point) { return point.y; }));
      var maxY = Math.max.apply(Math, points.map(function (point) { return point.y; }));
      range = max - min || 1;
      var rangeY = maxY - minY || 1;
      svg += chartAxes(width, height, left, right, top, bottom, minY, maxY);
      for (i = 0; i < points.length; i++) {
        x = left + (points[i].x - min) / range * plotWidth;
        y = top + (maxY - points[i].y) / rangeY * plotHeight;
        svg += '<circle class="rich-chart-point" style="fill:' +
          seriesColor(appearance, points[i].label, i) + '" cx="' + x + '" cy="' + y +
          '" r="5"><title>' + PiMD.esc(
            (points[i].label ? points[i].label + ": " : "") +
            "x " + points[i].x + ", y " + points[i].y
          ) + "</title></circle>";
      }
      return svg + "</svg></div>";
    }
    if (!labels.length || labels.length !== values.length ||
        values.some(function (value) { return typeof value !== "number" || !isFinite(value); })) {
      return '<div class="rich-fallback">Diagrammdaten sind unvollständig.</div>';
    }
    min = Math.min(0, Math.min.apply(Math, values));
    max = Math.max(0, Math.max.apply(Math, values));
    range = max - min || 1;
    baseY = top + (max / range) * plotHeight;
    svg += chartAxes(width, height, left, right, top, bottom, min, max);
    slot = plotWidth / values.length;
    if (type === "chart.line" || type === "chart") {
      path = [];
      for (i = 0; i < values.length; i++) {
        x = left + slot * (i + 0.5);
        y = top + (max - values[i]) / range * plotHeight;
        path.push(x + "," + y);
      }
      svg += '<polyline class="rich-chart-line" style="stroke:' +
        seriesColor(appearance, "", 0) +
        '" points="' + path.join(" ") + '"/>';
      for (i = 0; i < values.length; i++) {
        x = left + slot * (i + 0.5);
        y = top + (max - values[i]) / range * plotHeight;
        svg += '<circle class="rich-chart-point" style="fill:' +
          seriesColor(appearance, labels[i], i) + '" cx="' + x + '" cy="' + y +
          '" r="4"><title>' + PiMD.esc(labels[i] + ": " + values[i]) + "</title></circle>";
      }
    } else {
      for (i = 0; i < values.length; i++) {
        x = left + slot * i + slot * .16;
        y = top + (max - values[i]) / range * plotHeight;
        barY = Math.min(y, baseY);
        barHeight = Math.max(1, Math.abs(baseY - y));
        svg += '<rect class="rich-chart-bar" style="fill:' +
          seriesColor(appearance, labels[i], i) + '" x="' + x + '" y="' + barY +
          '" width="' + Math.max(2, slot * .68) + '" height="' + barHeight +
          '"><title>' + PiMD.esc(labels[i] + ": " + values[i]) + "</title></rect>";
      }
    }
    for (i = 0; i < labels.length; i++) {
      var label = labels[i].length > 15 ? labels[i].slice(0, 14) + "\u2026" : labels[i];
      svg += '<text class="rich-chart-label rich-chart-x-label" x="' +
        (left + slot * (i + .5)) + '" y="' + (height - 24) + '">' +
        PiMD.esc(label) + "</text>";
    }
    return svg + "</svg></div>";
  }

  function chartAxes(width, height, left, right, top, bottom, min, max) {
    var plotWidth = width - left - right, plotHeight = height - top - bottom;
    var low = Math.min(min, 0), high = Math.max(max, 0);
    var range = high - low || 1;
    var axes = "", i, value, y;
    for (i = 0; i <= 4; i++) {
      value = high - range * i / 4;
      y = top + plotHeight * i / 4;
      axes += '<path class="rich-chart-grid" d="M' + left + " " + y + " H" +
        (width - right) + '"/><text class="rich-chart-axis-label" x="' +
        (left - 10) + '" y="' + (y + 4) + '">' +
        PiMD.esc(String(Math.round(value * 100) / 100)) + "</text>";
    }
    axes += '<path class="rich-chart-axis" d="M' + left + " " + top + " V" +
      (height - bottom) + " H" + (width - right) + '"/>';
    return axes;
  }

  function flowchartHtml(data, appearance) {
    var nodes = Array.isArray(data.nodes) ? data.nodes : [];
    var edges = Array.isArray(data.edges) ? data.edges : [];
    if (!nodes.length || nodes.length > 30) {
      return '<div class="rich-fallback">Ablaufdiagrammdaten sind unvollständig.</div>';
    }
    var width = 760, nodeWidth = 170, nodeHeight = 58, colGap = 70, rowGap = 62;
    var rows = Math.ceil(nodes.length / 3);
    var height = 60 + rows * (nodeHeight + rowGap);
    var positions = Object.create(null);
    var svg = '<div class="diagram-wrap rich-flowchart"><svg viewBox="0 0 ' +
      width + " " + height + '" role="img" aria-label="Ablaufdiagramm">';
    for (var i = 0; i < nodes.length; i++) {
      positions[nodes[i].id] = {
        x: 30 + (i % 3) * (nodeWidth + colGap),
        y: 30 + Math.floor(i / 3) * (nodeHeight + rowGap),
      };
    }
    svg += '<g class="diagram-edges">';
    for (var e = 0; e < edges.length; e++) {
      var from = positions[edges[e].from], to = positions[edges[e].to];
      if (!from || !to) { continue; }
      var dx = to.x - from.x, dy = to.y - from.y;
      var distance = Math.sqrt(dx * dx + dy * dy) || 1;
      var ux = dx / distance, uy = dy / distance;
      var horizontal = Math.abs(ux) > Math.abs(uy);
      var startX = from.x + nodeWidth / 2 + ux * (horizontal ? nodeWidth / 2 : 0);
      var startY = from.y + nodeHeight / 2 + uy * (horizontal ? 0 : nodeHeight / 2);
      var endX = to.x + nodeWidth / 2 - ux * (horizontal ? nodeWidth / 2 : 0);
      var endY = to.y + nodeHeight / 2 - uy * (horizontal ? 0 : nodeHeight / 2);
      var baseX = endX - ux * 10, baseY = endY - uy * 10;
      var perpX = -uy * 5, perpY = ux * 5;
      svg += '<line class="diagram-edge" x1="' + startX + '" y1="' + startY +
        '" x2="' + baseX + '" y2="' + baseY + '"/><polygon class="diagram-arrow" points="' +
        endX + "," + endY + " " + (baseX + perpX) + "," + (baseY + perpY) +
        " " + (baseX - perpX) + "," + (baseY - perpY) + '"/>';
      if (edges[e].label) {
        svg += '<text class="diagram-edge-label" x="' +
          ((startX + endX) / 2) + '" y="' + ((startY + endY) / 2 - 5) +
          '">' + PiMD.esc(edges[e].label) + "</text>";
      }
    }
    svg += "</g>";
    for (var n = 0; n < nodes.length; n++) {
      var point = positions[nodes[n].id];
      svg += '<g class="diagram-node"><rect x="' + point.x + '" y="' + point.y +
        '" width="' + nodeWidth + '" height="' + nodeHeight + '" rx="8" style="stroke:' +
        seriesColor(appearance, nodes[n].label, n) + ';stroke-width:2.5"/><text x="' +
        (point.x + nodeWidth / 2) + '" y="' + (point.y + nodeHeight / 2 + 5) +
        '">' + PiMD.esc(nodes[n].label) + "</text></g>";
    }
    return svg + "</svg></div>";
  }

  function metricsHtml(data, appearance) {
    var metrics = Array.isArray(data.metrics) ? data.metrics : [];
    if (!metrics.length || metrics.length > 12) {
      return '<div class="rich-fallback">Kennzahlendaten sind unvollständig.</div>';
    }
    var html = '<div class="rich-metrics">';
    if (data.title) { html += '<h3>' + PiMD.esc(data.title) + "</h3>"; }
    for (var i = 0; i < metrics.length; i++) {
      var metric = metrics[i] || {};
      html += '<div class="rich-metric" style="border-top-color:' +
        seriesColor(appearance, metric.label, i) + '"><span>' + PiMD.esc(metric.label || "") +
        '</span><strong>' + PiMD.esc(metric.value == null ? "" : metric.value) +
        '</strong><small>' + PiMD.esc(metric.unit || "") + "</small></div>";
    }
    return html + "</div>";
  }

  function safeHttpUrl(value) {
    try {
      var parsed = new URL(String(value || ""));
      return parsed.protocol === "http:" || parsed.protocol === "https:"
        ? parsed.href : "";
    } catch (error) {
      return "";
    }
  }

  function generatedFileHtml(data) {
    var formats = { pdf: "PDF", docx: "Word", xlsx: "Excel", pptx: "PowerPoint", csv: "CSV" };
    var id = String(data.artifact_id || "");
    var format = String(data.format || "").toLowerCase();
    var size = Number(data.size);
    var url = "";
    var linkedArtifactId = "";
    try {
      var parsed = new URL(String(data.download_url || ""), window.location.href);
      if (parsed.origin === window.location.origin &&
          /^\/api\/artifacts\/[A-Za-z0-9_-]{16,64}\/\d+\/files\/[^/]+$/.test(parsed.pathname) &&
          parsed.searchParams.get("download") === "1") {
        url = parsed.href;
        linkedArtifactId = parsed.pathname.split("/")[3];
      }
    } catch (error) {}
    if (!formats[format] || data.status !== "ready" ||
        !/^[A-Za-z0-9_-]{16,64}$/.test(id) || linkedArtifactId !== id ||
        !isFinite(size) || size < 0 || !url) {
      return '<div class="rich-fallback">Die Datei ist nicht verfügbar.</div>';
    }
    var sizeLabel = size < 1024 ? size + " B" :
      (Math.round(size / 1024 * 10) / 10).toString().replace(".", ",") + " KB";
    return '<div class="rich-generated-file" role="group" aria-label="Erzeugte Datei">' +
      '<span class="rich-generated-file-icon" aria-hidden="true">' + formats[format] + "</span>" +
      '<span class="rich-generated-file-copy"><strong>' + PiMD.esc(data.name || "") +
      '</strong><small>' + formats[format] + " · " + sizeLabel + " · Fertig</small></span>" +
      '<a class="rich-generated-file-download" href="' + PiMD.esc(url) +
      '" download="' + PiMD.esc(data.name || "") + '">Herunterladen</a></div>';
  }

  var CAPABILITY_RENDERERS = {
    "chart.bar": function (data, appearance) { return chartHtml("chart.bar", data, appearance); },
    "chart.line": function (data, appearance) { return chartHtml("chart.line", data, appearance); },
    "chart.pie": function (data, appearance) { return chartHtml("chart.pie", data, appearance); },
    "chart.scatter": function (data, appearance) { return chartHtml("chart.scatter", data, appearance); },
    "diagram.flowchart": flowchartHtml,
    "diagram.mermaid": function (data, appearance, blockId) {
      if (typeof data.source !== "string" || data.source.length > 32000) {
        return '<div class="rich-fallback">Mermaid-Definition ist ungültig.</div>';
      }
      return PiMD.renderMermaid(data.source, blockId, appearance, true, true);
    },
    "math.formula": function (data) {
      if (typeof data.expression !== "string" || data.expression.length > 1000) {
        return '<div class="rich-fallback">Formelausdruck ist ungültig.</div>';
      }
      return PiMD.render("$$\n" + data.expression + "\n$$");
    },
    "dashboard.metrics": metricsHtml,
    "code.block": function (data) {
      if (typeof data.code !== "string" || data.code.length > 32000 ||
          !/^[A-Za-z0-9_+#.-]{1,32}$/.test(data.language || "text")) {
        return '<div class="rich-fallback">Codeblock ist ungültig.</div>';
      }
      return PiMD.renderCode(data.language || "text", data.code);
    },
    "file.generated": generatedFileHtml,
  };

  function structuredHtml(type, data, appearance, blockId) {
    type = String(type || "structured").toLowerCase();
    data = data && typeof data === "object" ? data : {};
    if (type === "table.standard") { type = "table"; }
    if (type === "sources.list") { type = "sources"; }
    if (type === "research.metrics") { type = "research"; }
    if (type === "text.markdown") { type = "text"; }
    if (CAPABILITY_RENDERERS[type]) {
      return CAPABILITY_RENDERERS[type](data, appearance, blockId);
    }
    if (type === "text" && typeof data.content === "string") {
      return PiMD.render(data.content);
    }
    if ((type === "table" || type === "table.standard") && Array.isArray(data.headers) &&
        Array.isArray(data.rows)) {
      var table = '<div class="table-wrap"><table><thead><tr>';
      for (var h = 0; h < data.headers.length; h++) {
        table += "<th>" + PiMD.esc(data.headers[h]) + "</th>";
      }
      table += "</tr></thead><tbody>";
      var tableAppearance = safeAppearance(appearance);
      for (var r = 0; r < data.rows.length; r++) {
        var row = Array.isArray(data.rows[r]) ? data.rows[r] : [];
        var category = row.length ? String(row[0] == null ? "" : row[0]) : "";
        var categoryColor = tableAppearance.category_colors &&
          Object.prototype.hasOwnProperty.call(tableAppearance.category_colors, category)
          ? tableAppearance.category_colors[category] : "";
        table += "<tr>";
        for (var c = 0; c < data.headers.length; c++) {
          table += "<td" + (c === 0 && categoryColor
            ? ' style="border-left:3px solid ' + categoryColor + '"' : "") + ">" +
            PiMD.esc(row[c] == null ? "" : row[c]) + "</td>";
        }
        table += "</tr>";
      }
      return table + "</tbody></table></div>";
    }
    if (/^chart\.(?:bar|line|pie|scatter)$/.test(type)) {
      return chartHtml(type, data, appearance);
    }
    if (type === "chart" && Array.isArray(data.labels) &&
        Array.isArray(data.values)) {
      return chartHtml(
        String(data.chart_type || data.type || "bar").toLowerCase() === "line"
          ? "chart.line" : "chart.bar",
        data,
        appearance
      );
    }
    if ((type === "sources" || type === "sources.list") && Array.isArray(data.sources)) {
      var validSources = data.sources.filter(function (source) {
        return source && safeHttpUrl(source.url);
      });
      var sources = '<details class="rich-sources">' +
        '<summary><span class="rich-source-count" data-rich-count="' +
        validSources.length + '">' + validSources.length +
        " Quelle" + (validSources.length === 1 ? "" : "n") +
        " durchsuchen</span></summary><div class=\"rich-source-list\">";
      for (var s = 0; s < data.sources.length; s++) {
        var source = data.sources[s] || {};
        var sourceUrl = safeHttpUrl(source.url);
        if (!sourceUrl) { continue; }
        sources += '<a class="rich-source" href="' + PiMD.esc(sourceUrl) +
          '" target="_blank" rel="noopener noreferrer">' +
          '<span>' + PiMD.esc(source.title || source.domain || source.url) +
          "</span><small>" + PiMD.esc(source.domain || source.url) +
          "</small></a>";
      }
      return sources + "</div></details>";
    }
    if (type === "research" || type === "research.metrics") {
      var found = Number(data.found) || 0;
      var read = Number(data.read) || 0;
      var cited = Number(data.cited) || 0;
      return '<div class="rich-research">' +
        '<div><span>Gefunden</span><strong>' + found + "</strong></div>" +
        '<div><span>Gelesen</span><strong>' + read + "</strong></div>" +
        '<div><span>Zitiert</span><strong>' + cited + "</strong></div>" +
        "</div>";
    }
    return '<div class="rich-fallback">' +
      PiMD.esc(data.summary || data.title || "Strukturierter Inhalt") + "</div>";
  }

  function createStreamRenderer(container, caret) {
    var blocks = [], nodes = Object.create(null), structured = Object.create(null);
    var currentSource = "";
    var streamFinalized = false;
    var streamIdentity = "rich-stream-" + (++streamRendererSequence);

    function renderOrdered() {
      var existingDiagrams = Object.create(null);
      var existing = container.querySelectorAll(".mermaid-figure[data-mermaid-render-key]");
      for (var e = 0; e < existing.length; e++) {
        var existingKey = existing[e].getAttribute("data-mermaid-render-key");
        if (!existingDiagrams[existingKey]) { existingDiagrams[existingKey] = []; }
        existingDiagrams[existingKey].push(existing[e]);
      }
      var staging = document.createElement("div");
      staging.innerHTML = renderSegmentsHtml(
        currentSource,
        Object.keys(structured).map(function (id) { return structured[id]; }),
        { finalized: streamFinalized, renderKey: streamIdentity }
      );
      var nextDiagrams = staging.querySelectorAll(".mermaid-figure[data-mermaid-render-key]");
      for (var d = 0; d < nextDiagrams.length; d++) {
        var key = nextDiagrams[d].getAttribute("data-mermaid-render-key");
        var oldDiagram = existingDiagrams[key] && existingDiagrams[key].shift();
        if (oldDiagram) {
          nextDiagrams[d].parentNode.replaceChild(oldDiagram, nextDiagrams[d]);
        }
      }
      container.innerHTML = "";
      while (staging.firstChild) { container.appendChild(staging.firstChild); }
      if (caret) { container.appendChild(caret); }
      PiMD.hydrateMermaid(container);
    }

    function upsertNode(block) {
      var node = nodes[block.id];
      if (!node) {
        node = document.createElement("div");
        node.className = "rich-block rich-" + block.type;
        node.dataset.richBlockId = block.id;
        nodes[block.id] = node;
        if (caret && caret.parentNode === container) {
          container.insertBefore(node, caret);
        } else {
          container.appendChild(node);
        }
      }
      node.className = "rich-block rich-" + block.type;
      if (node.dataset.richSource !== block.source ||
          node.dataset.richComplete !== String(!!block.complete) ||
          node.dataset.richFinalized !== String(!!block.finalized)) {
        var codeNode = block.type === "code"
          ? node.querySelector("pre code")
          : null;
        if (codeNode) {
          var code = block.source.replace(/^ {0,3}(`{3,}|~{3,})(.*)\n?/, "");
          code = code.replace(/\n? {0,3}(`{3,}|~{3,})\s*$/, "");
          codeNode.innerHTML = PiMD.highlightCode(block.lang, code);
        } else {
          node.innerHTML = renderBlock(block);
        }
        node.dataset.richSource = block.source;
        node.dataset.richComplete = block.complete ? "true" : "false";
        node.dataset.richFinalized = block.finalized ? "true" : "false";
      }
      return node;
    }

    function update(source) {
      source = String(source || "");
      currentSource = source;
      if (Object.keys(structured).length) {
        renderOrdered();
        return;
      }
      var parsed = parse(source);
      for (var parsedIndex = 0; parsedIndex < parsed.length; parsedIndex++) {
        parsed[parsedIndex].id = streamIdentity + "-" + parsed[parsedIndex].id;
        parsed[parsedIndex].finalized = streamFinalized;
      }
      var current = Object.create(null);
      for (var i = 0; i < parsed.length; i++) {
        current[parsed[i].id] = true;
        upsertNode(parsed[i]);
      }
      Object.keys(nodes).forEach(function (id) {
        if (!current[id] && !structured[id] && nodes[id].parentNode) {
          nodes[id].parentNode.removeChild(nodes[id]);
          delete nodes[id];
        }
      });
      blocks = parsed;
    }

    function upsertStructured(blockId, type, data, title, offset, appearance) {
      if (!blockId || !type || !data) { return; }
      var safeId = "rich-" + String(blockId).replace(/[^A-Za-z0-9_-]/g, "-");
      structured[safeId] = {
        kind: "block",
        offset: typeof offset === "number" && isFinite(offset)
          ? Math.max(0, Math.floor(offset)) : currentSource.length,
        block: {
          schema_version: "1.0",
          status: "complete",
          block_id: safeId,
          type: type,
          title: title || "",
          data: data,
          appearance: appearance || null,
        },
      };
      renderOrdered();
    }

    function finalize() {
      streamFinalized = true;
      update(currentSource);
      if (caret && caret.parentNode === container) {
        container.removeChild(caret);
      }
      Object.keys(nodes).forEach(function (id) {
        var node = nodes[id];
        node.dataset.richComplete = "true";
      });
      return blocks;
    }

    return {
      update: update,
      upsertStructured: upsertStructured,
      finalize: finalize,
      blocks: function () { return blocks.slice(); },
    };
  }

  function appendStructured(container, block) {
    if (!container || !block || block.schema_version !== "1.0" ||
        block.status !== "complete" || typeof block.type !== "string" ||
        !block.data || typeof block.data !== "object") {
      return null;
    }
    var node = document.createElement("div");
    node.className = "rich-block rich-structured";
    node.dataset.richBlockId = String(block.block_id || "");
    node.dataset.richType = block.type;
    var style = appearanceStyle(block.appearance);
    if (style) { node.setAttribute("style", style); }
    node.innerHTML = structuredHtml(
      block.type, renderStructuredData(block.data, block.title),
      block.appearance, block.block_id);
    container.appendChild(node);
    PiMD.hydrateMermaid(node);
    return node;
  }

  function renderStructuredData(data, title) {
    if (!title || data.title) { return data; }
    var result = {};
    Object.keys(data).forEach(function (key) { result[key] = data[key]; });
    result.title = title;
    return result;
  }

  function renderSegmentsHtml(content, segments, options) {
    content = String(content || "");
    options = options || {};
    var renderIdentity = options.renderKey || "segments-" + (++segmentsRenderSequence);
    if (!Array.isArray(segments) || !segments.length) {
      return PiMD.render(content, options);
    }
    var ordered = segments.filter(function (segment) {
      return segment && segment.kind === "block";
    }).map(function (segment, index) {
      return {
        segment: segment,
        index: index,
        offset: typeof segment.offset === "number" && isFinite(segment.offset)
          ? segment.offset : content.length,
      };
    }).sort(function (left, right) {
      var difference = left.offset - right.offset;
      if (difference) { return difference; }
      var leftOrder = Number(left.segment.block && left.segment.block.order);
      var rightOrder = Number(right.segment.block && right.segment.block.order);
      return (isFinite(leftOrder) ? leftOrder : left.index) -
        (isFinite(rightOrder) ? rightOrder : right.index);
    });
    if (!ordered.length) { return PiMD.render(content, options); }
    var html = "", cursor = 0;
    for (var i = 0; i < ordered.length; i++) {
      var segment = ordered[i].segment;
      var offset = Math.max(cursor, Math.min(content.length, Math.floor(ordered[i].offset)));
      if (offset > cursor) {
        html += '<div class="rich-text-segment">' +
          PiMD.render(content.slice(cursor, offset), {
            finalized: options.finalized !== false,
            renderKey: renderIdentity + "-segment-" + cursor,
          }) + "</div>";
      }
      var block = segment.block;
      if (block && block.schema_version === "1.0" && block.status === "complete" &&
          typeof block.type === "string" && block.data &&
          typeof block.data === "object" && !Array.isArray(block.data)) {
        var data = renderStructuredData(block.data, block.title);
        html += '<div class="rich-block rich-structured" data-rich-type="' +
          PiMD.esc(block.type) + '"' + appearanceAttribute(block.appearance) + ">" +
          structuredHtml(block.type, data, block.appearance, block.block_id) + "</div>";
      } else {
        html += '<div class="rich-block rich-structured"><div class="rich-fallback">' +
          "Strukturierter Inhalt ist ungültig und wurde nicht gerendert.</div></div>";
      }
      cursor = offset;
    }
    if (cursor < content.length) {
      html += '<div class="rich-text-segment">' +
        PiMD.render(content.slice(cursor), {
          finalized: options.finalized !== false,
          renderKey: renderIdentity + "-segment-" + cursor,
        }) + "</div>";
    }
    return html;
  }

  function renderSegments(container, content, segments) {
    if (!container) { return false; }
    container.innerHTML = renderSegmentsHtml(content, segments);
    PiMD.hydrateMermaid(container);
    return true;
  }

  return {
    parse: parse,
    createStreamRenderer: createStreamRenderer,
    renderSegmentsHtml: renderSegmentsHtml,
    renderSegments: renderSegments,
    appendStructured: appendStructured,
    capabilities: CAPABILITY_RENDERERS,
  };
  })();
  return {
    version: "1.0",
    markdown: PiMD,
    rich: PiRich,
  };
})();
var PiMD = OpenChatAdaptiveResponseRenderer.markdown;
var PiRich = OpenChatAdaptiveResponseRenderer.rich;
