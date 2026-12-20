/* Reine Hilfsfunktionen (ES5): sicherer Markdown-Renderer + Zahlenformatierung. */
var PiMD = (function () {
  var diagramSequence = 0;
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
  function codeHtml(block) {
    var language = block.lang || "Code";
    if (block.lang.toLowerCase() === "mermaid") {
      var diagram = mermaidHtml(block.code);
      if (diagram) { return diagram; }
    }
    return '<div class="codeblock"><div class="cb-head"><span>' + esc(language) +
      '</span><button type="button" class="cb-copy">Kopieren</button></div><pre><code class="language-' +
      esc(block.lang || "plain") + '">' + highlightCode(block.lang, block.code) +
      "</code></pre></div>";
  }
  function renderCode(lang, source) {
    return codeHtml({ lang: String(lang || ""), code: String(source == null ? "" : source) });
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
  function mermaidHtml(source) {
    var lines = String(source || "").split(/\r?\n/), direction = "TB", nodes = [], edges = [], i, line, m;
    for (i = 0; i < lines.length; i++) {
      line = lines[i].replace(/^\s+|\s+$/g, "");
      if (!line || /^%%/.test(line)) { continue; }
      m = line.match(/^(?:graph|flowchart)\s+(TB|TD|BT|LR|RL)\s*$/i);
      if (m) { direction = m[1].toUpperCase(); continue; }
      m = line.match(/^([A-Za-z0-9_]{1,40})(?:\[([^\]]{0,120})\]|\(([^)]{0,120})\)|\{([^}]{0,120})\})?\s*(?:-->|---|==>|-.->)\s*(?:\|([^|]{0,80})\|\s*)?([A-Za-z0-9_]{1,40})(?:\[([^\]]{0,120})\]|\(([^)]{0,120})\)|\{([^}]{0,120})\})?\s*$/);
      if (!m) {
        m = line.match(/^([A-Za-z0-9_]{1,40})(?:\[([^\]]{0,120})\]|\(([^)]{0,120})\)|\{([^}]{0,120})\})?\s*$/);
        if (!m) { return null; }
      }
      function ensureNode(id, label) {
        var index;
        for (index = 0; index < nodes.length; index++) { if (nodes[index].id === id) { break; } }
        if (index === nodes.length) { nodes.push({ id: id, label: label || id }); }
        else if (label) { nodes[index].label = label; }
      }
      var leftId = m[1], leftLabel = m[2] || m[3] || m[4];
      ensureNode(leftId, leftLabel);
      if (m[6]) {
        ensureNode(m[6], m[7] || m[8] || m[9]);
        edges.push({ from: leftId, to: m[6], label: m[5] || "" });
      }
    }
    if (!nodes.length || nodes.length > 40) { return null; }
    var horizontal = direction === "LR" || direction === "RL";
    var columns = horizontal ? Math.min(4, nodes.length) : Math.min(3, nodes.length);
    var cellW = 210, cellH = 116, gap = 24;
    var rows = Math.ceil(nodes.length / columns);
    var width = columns * cellW + (columns - 1) * gap + 36;
    var height = rows * cellH + (rows - 1) * gap + 36;
    var markerId = "md-arrow-" + (++diagramSequence);
    var positions = Object.create(null), html = '<div class="diagram-wrap"><svg class="flowchart" role="img" aria-label="Flowchart" viewBox="0 0 ' +
      width + " " + height + '" xmlns="http://www.w3.org/2000/svg"><defs><marker id="' + markerId +
      '" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" class="diagram-arrow"/></marker></defs>';
    for (i = 0; i < nodes.length; i++) {
      var col = i % columns, row = Math.floor(i / columns);
      if (direction === "RL" || direction === "BT") { col = columns - col - 1; row = rows - row - 1; }
      var x = 18 + col * (cellW + gap), y = 18 + row * (cellH + gap);
      positions[nodes[i].id] = { x: x, y: y, cx: x + cellW / 2, cy: y + cellH / 2 };
    }
    for (i = 0; i < edges.length; i++) {
      var from = positions[edges[i].from], to = positions[edges[i].to];
      var dx = to.cx - from.cx, dy = to.cy - from.cy, scale = Math.max(Math.abs(dx) / (cellW / 2), Math.abs(dy) / (cellH / 2), 1);
      var x1 = Math.round(from.cx + dx / scale), y1 = Math.round(from.cy + dy / scale);
      var x2 = Math.round(to.cx - dx / scale), y2 = Math.round(to.cy - dy / scale);
      html += '<path class="diagram-edge" marker-end="url(#' + markerId + ')" d="M' + x1 + " " + y1 + " L" + x2 + " " + y2 + '"/>';
      if (edges[i].label) { html += '<text class="diagram-edge-label" x="' + Math.round((x1 + x2) / 2) + '" y="' + Math.round((y1 + y2) / 2 - 5) + '">' + esc(edges[i].label) + "</text>"; }
    }
    for (i = 0; i < nodes.length; i++) {
      var p = positions[nodes[i].id], label = String(nodes[i].label).replace(/<br\s*\/?>/gi, " ");
      var words = label.split(/\s+/), chunks = [], current = "";
      for (var w = 0; w < words.length; w++) {
        if (current && (current.length + words[w].length > 22 || current.length > 22)) {
          chunks.push(current); current = "";
        }
        current += (current ? " " : "") + words[w];
      }
      if (current) { chunks.push(current); }
      chunks = chunks.slice(0, 3);
      html += '<g class="diagram-node"><rect x="' + p.x + '" y="' + p.y + '" width="' + cellW + '" height="' + cellH + '" rx="12"/>';
      for (var t = 0; t < chunks.length; t++) {
        html += '<text x="' + p.cx + '" y="' + (p.cy + (t - (chunks.length - 1) / 2) * 21 + 5) + '">' + esc(chunks[t]) + "</text>";
      }
      html += "</g>";
    }
    return html + "</svg></div>";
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
  function render(src) {
    src = String(src == null ? "" : src).replace(/\r\n?/g, "\n").replace(/\u0001/g, "");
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
          addBlock(codeHtml({ lang: lang, code: buf.join("\n") }));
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
    if (inCode) { addBlock(codeHtml({ lang: lang, code: buf.join("\n") })); }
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
    return html;
  }
  return {
    esc: esc,
    highlightCode: highlightCode,
    render: render,
    renderCode: renderCode,
    fmtInt: fmtInt,
    fmtRate: fmtRate
  };
})();

/* Incremental rich-response block renderer. Existing PiMD remains the safe
 * fallback renderer; this layer only updates blocks whose source changed. */
var PiRich = (function () {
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

  function structuredHtml(type, data) {
    type = String(type || "structured").toLowerCase();
    if (type === "text" && typeof data.content === "string") {
      return PiMD.render(data.content);
    }
    if (type === "table" && Array.isArray(data.headers) &&
        Array.isArray(data.rows)) {
      var table = '<div class="table-wrap"><table><thead><tr>';
      for (var h = 0; h < data.headers.length; h++) {
        table += "<th>" + PiMD.esc(data.headers[h]) + "</th>";
      }
      table += "</tr></thead><tbody>";
      for (var r = 0; r < data.rows.length; r++) {
        table += "<tr>";
        var row = Array.isArray(data.rows[r]) ? data.rows[r] : [];
        for (var c = 0; c < data.headers.length; c++) {
          table += "<td>" + PiMD.esc(row[c] == null ? "" : row[c]) + "</td>";
        }
        table += "</tr>";
      }
      return table + "</tbody></table></div>";
    }
    if (type === "chart" && Array.isArray(data.labels) &&
        Array.isArray(data.values)) {
      var values = data.values.filter(function (value) {
        return typeof value === "number" && isFinite(value);
      });
      if (!values.length || values.length !== data.labels.length) {
        return '<div class="rich-fallback">' +
          PiMD.esc(data.title || "Diagrammdaten sind unvollständig.") + "</div>";
      }
      var max = Math.max.apply(Math, values.concat([1]));
      var min = Math.min.apply(Math, values.concat([0]));
      var range = Math.max(1, max - min);
      var chartType = String(data.chart_type || data.type || "bar").toLowerCase();
      var width = 560, height = 250, padding = 32;
      var svg = '<div class="rich-chart"><div class="rich-chart-title">' +
        PiMD.esc(data.title || "Diagramm") + "</div>" +
        '<svg viewBox="0 0 ' + width + " " + height +
        '" role="img" aria-label="' + PiMD.esc(data.title || "Diagramm") + '">';
      if (chartType === "line" || chartType === "area") {
        var points = [];
        for (var i = 0; i < values.length; i++) {
          var x = padding + i * (width - padding * 2) /
            Math.max(1, values.length - 1);
          var y = height - padding - (values[i] - min) * (height - padding * 2) /
            range;
          points.push(x + "," + y);
        }
        svg += '<polyline class="rich-chart-line" points="' +
          points.join(" ") + '"/>';
      } else {
        var slot = (width - padding * 2) / values.length;
        for (var b = 0; b < values.length; b++) {
          var barHeight = (values[b] - min) * (height - padding * 2) / range;
          var barX = padding + b * slot + slot * .18;
          var barY = height - padding - barHeight;
          svg += '<rect class="rich-chart-bar" x="' + barX + '" y="' + barY +
            '" width="' + Math.max(2, slot * .64) + '" height="' + barHeight + '"/>';
        }
      }
      svg += "</svg></div>";
      return svg;
    }
    if (type === "sources" && Array.isArray(data.sources)) {
      var validSources = data.sources.filter(function (source) {
        return source && source.url;
      });
      var sources = '<details class="rich-sources">' +
        '<summary><span class="rich-source-count" data-rich-count="' +
        validSources.length + '">' + validSources.length +
        " Quelle" + (validSources.length === 1 ? "" : "n") +
        " durchsuchen</span></summary><div class=\"rich-source-list\">";
      for (var s = 0; s < data.sources.length; s++) {
        var source = data.sources[s] || {};
        if (!source.url) { continue; }
        sources += '<a class="rich-source" href="' + PiMD.esc(source.url) +
          '" target="_blank" rel="noopener noreferrer">' +
          '<span>' + PiMD.esc(source.title || source.domain || source.url) +
          "</span><small>" + PiMD.esc(source.domain || source.url) +
          "</small></a>";
      }
      return sources + "</div></details>";
    }
    if (type === "research") {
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
      if (node.dataset.richSource !== block.source) {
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
      }
      return node;
    }

    function update(source) {
      var parsed = parse(source);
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

    function upsertStructured(blockId, type, data) {
      if (!blockId || !type || !data) { return; }
      var safeId = "rich-" + String(blockId).replace(/[^A-Za-z0-9_-]/g, "-");
      var node = nodes[safeId];
      if (!node) {
        node = document.createElement("div");
        node.className = "rich-block rich-structured";
        node.dataset.richBlockId = safeId;
        nodes[safeId] = node;
        if (caret && caret.parentNode === container) {
          container.insertBefore(node, caret);
        } else {
          container.appendChild(node);
        }
      }
      structured[safeId] = { type: type, data: data };
      node.dataset.richType = type;
      node.innerHTML = structuredHtml(type, data);
      if (type === "sources") {
        var count = Array.isArray(data.sources) ? data.sources.length : 0;
        var countNode = node.querySelector(".rich-source-count");
        if (countNode && node.dataset.richCount !== String(count)) {
          countNode.classList.add("rich-number-pop");
          node.dataset.richCount = String(count);
        }
      }
      if (type === "research") {
        ["found", "read", "cited"].forEach(function (key) {
          var value = Number(data[key]) || 0;
          var countNode = node.querySelector(
            ".rich-research div:nth-child(" +
            (key === "found" ? "1" : key === "read" ? "2" : "3") +
            ") strong");
          if (countNode && node.dataset["richResearch" + key] !== String(value)) {
            countNode.classList.add("rich-number-pop");
            node.dataset["richResearch" + key] = String(value);
          }
        });
      }
    }

    function finalize() {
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

  return {
    parse: parse,
    createStreamRenderer: createStreamRenderer,
  };
})();
