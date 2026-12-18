(function (window, document) {
  "use strict";

  var svgNamespace = "http://www.w3.org/2000/svg";
  var allowedElements = {
    svg: true, g: true, path: true, circle: true, rect: true, line: true,
    polyline: true, polygon: true, ellipse: true, title: true
  };
  var allowedAttributes = {
    viewBox: true, width: true, height: true, x: true, y: true, x1: true,
    x2: true, y1: true, y2: true, cx: true, cy: true, r: true, rx: true,
    ry: true, d: true, points: true, fill: true, "fill-rule": true,
    "clip-rule": true, stroke: true, "stroke-width": true,
    "stroke-linecap": true, "stroke-linejoin": true, "stroke-dasharray": true,
    "stroke-dashoffset": true, opacity: true, "fill-opacity": true,
    "stroke-opacity": true, transform: true, class: true, "aria-hidden": true,
    "aria-label": true
  };
  var defaults = {
    version: 1,
    navigation: [
      { id: "settings", label: "Einstellungen", target: "settings", visible: true,
        outlineSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.6 2.8-.2-.1a1.7 1.7 0 0 0-1.9.3l-.2.1h-3.2l-.1-.2a1.7 1.7 0 0 0-1.5-1.1h-.2l-2.8-1.6.1-.2a1.7 1.7 0 0 0-.3-1.9l-.1-.2v-3.2l.2-.1a1.7 1.7 0 0 0 1.1-1.5v-.2l1.6-2.8.2.1a1.7 1.7 0 0 0 1.9-.3l.2-.1h3.2l.1.2a1.7 1.7 0 0 0 1.5 1.1h.2l2.8 1.6-.1.2a1.7 1.7 0 0 0 .3 1.9l.1.2v3.2z"/></svg>',
        filledSvg: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8"/></svg>' },
      { id: "account", label: "Account", target: "account", visible: true,
        outlineSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
        filledSvg: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0z"/></svg>' },
      { id: "learn", label: "Lernen", target: "learn", visible: true,
        outlineSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.5c3.4-.8 6.4-.2 9 1.8v12c-2.6-2-5.6-2.6-9-1.8z"/><path d="M21 5.5c-3.4-.8-6.4-.2-9 1.8v12c2.6-2 5.6-2.6 9-1.8z"/></svg>',
        filledSvg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 5.5c3.4-.8 6.4-.2 9 1.8v12c-2.6-2-5.6-2.6-9-1.8z"/><path d="M21 5.5c-3.4-.8-6.4-.2-9 1.8v12c2.6-2 5.6-2.6 9-1.8z"/></svg>' },
      { id: "code", label: "Code", target: "code", visible: true,
        outlineSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/></svg>',
        filledSvg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="m8 6-6 6 6 6 1.4-1.4L4.8 12l4.6-4.6zM16 6l-1.4 1.4 4.6 4.6-4.6 4.6L16 18l6-6zM13 3l-4 18h2l4-18z"/></svg>' }
    ],
    motion: {
      enabled: true,
      duration: 180,
      easing: "ease-out",
      sections: {
        navigation: true, icons: true, sidebar: true, dialogs: true, messages: true
      }
    },
    icons: {}
  };
  var currentPage = "";
  var currentConfig = clone(defaults);
  var routePorts = { chat: 8000, learn: 8001, code: 8002 };
  var navElement = null;
  var staticIcons = [];
  var lastConfigSignature = "";
  var configPoll = null;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function appendStyle() {
    if (document.getElementById("openchat-ui-style")) {
      return;
    }
    var style = make("style");
    style.id = "openchat-ui-style";
    style.textContent =
      "#openchat-floating-nav{display:none}" +
      ".openchat-control-link{color:inherit;text-decoration:none}" +
      "@media(max-width:768px){" +
      "#openchat-floating-nav{position:fixed;z-index:800;left:50%;bottom:calc(8px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);width:min(390px,calc(100vw - 16px));display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;padding:7px;border:1px solid rgba(255,255,255,.16);border-radius:22px;background:rgba(21,21,21,.94);color:#f7f5f0;box-shadow:0 10px 34px rgba(0,0,0,.32);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}" +
      "#openchat-floating-nav[hidden]{display:none}" +
      ".openchat-nav-item{min-width:0;min-height:54px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;padding:5px 2px;border:0;border-radius:15px;background:transparent;color:inherit;text-decoration:none;font:500 10px/1.1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;transition:background var(--openchat-motion-duration,180ms) var(--openchat-motion-easing,ease-out),transform var(--openchat-motion-duration,180ms) var(--openchat-motion-easing,ease-out);-webkit-tap-highlight-color:transparent}" +
      ".openchat-nav-item:hover,.openchat-nav-item:focus-visible{background:rgba(255,255,255,.1);outline:none}" +
      ".openchat-nav-item:active{transform:scale(.96)}" +
      ".openchat-nav-item[aria-current=page]{background:rgba(255,255,255,.13);color:#fff}" +
      ".openchat-nav-item svg{width:21px;height:21px;flex:0 0 auto}" +
      ".openchat-nav-label{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
      "body.openchat-ui-enabled #composerWrap{padding-bottom:calc(78px + env(safe-area-inset-bottom,0px))!important}" +
      "body.openchat-ui-enabled #composer{padding-bottom:calc(78px + env(safe-area-inset-bottom,0px))!important}" +
      "body.openchat-ui-enabled #scroll,body.openchat-ui-enabled #chat{scroll-padding-bottom:100px}" +
      "body.openchat-keyboard #openchat-floating-nav{display:none}" +
      "body.openchat-keyboard.openchat-ui-enabled #composerWrap,body.openchat-keyboard.openchat-ui-enabled #composer{padding-bottom:calc(6px + env(safe-area-inset-bottom,0px))!important}" +
      "body.openchat-keyboard.openchat-ui-enabled #scroll,body.openchat-keyboard.openchat-ui-enabled #chat{scroll-padding-bottom:12px}" +
      "body.openchat-ui-enabled.openchat-no-motion #openchat-floating-nav,body.openchat-ui-enabled.openchat-no-motion .openchat-nav-item{transition:none!important}" +
      "}" +
      "@media(prefers-reduced-motion:reduce){#openchat-floating-nav,.openchat-nav-item{scroll-behavior:auto!important;transition:none!important}}" +
      ".openchat-settings-backdrop{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(0,0,0,.58)}" +
      ".openchat-settings-card{width:min(420px,100%);padding:20px;border:1px solid var(--border,#333);border-radius:18px;background:var(--card,#151515);color:var(--text,#f3f3f3);box-shadow:0 18px 60px rgba(0,0,0,.4)}" +
      ".openchat-settings-head{display:flex;align-items:center;gap:12px;margin-bottom:16px}" +
      ".openchat-settings-head h2{flex:1;margin:0;font:600 19px/1.25 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}" +
      ".openchat-settings-close,.openchat-theme-option,.openchat-manage-link{border:1px solid var(--border,#333);border-radius:10px;background:var(--bg2,#222);color:inherit;padding:9px 12px;cursor:pointer;font:inherit}" +
      ".openchat-theme-options{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}" +
      ".openchat-settings-copy{color:var(--muted,#999);font-size:13px;line-height:1.5;margin:0 0 14px}" +
      ".openchat-manage-link{display:block;margin-top:14px;text-align:center}" +
      ".openchat-ui-enabled.openchat-motion-sidebar #sidebar,.openchat-ui-enabled.openchat-motion-dialogs .modal-backdrop,.openchat-ui-enabled.openchat-motion-messages .msg{transition-duration:var(--openchat-motion-duration,180ms);transition-timing-function:var(--openchat-motion-easing,ease-out)}";
    document.head.appendChild(style);
  }

  function request(method, path, body, callback) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, path, true);
    xhr.setRequestHeader("Accept", "application/json");
    if (body !== null && body !== undefined) {
      xhr.setRequestHeader("Content-Type", "application/json");
    }
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) {
        return;
      }
      var payload = null;
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch (error) {
        callback(error, null, xhr.status);
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        callback(new Error((payload && payload.error) || "HTTP " + xhr.status), payload, xhr.status);
        return;
      }
      callback(null, payload, xhr.status);
    };
    xhr.onerror = function () {
      callback(new Error("Lokale UI-Konfiguration ist nicht erreichbar."), null, 0);
    };
    xhr.send(body === null || body === undefined ? null : JSON.stringify(body));
  }

  function safeSvgTree(source) {
    if (typeof source !== "string" || !source || source.length > 16384 ||
        /<!DOCTYPE|<!ENTITY/i.test(source)) {
      throw new Error("SVG ist leer, zu groß oder enthält eine DTD.");
    }
    var parsed = new DOMParser().parseFromString(source, "image/svg+xml");
    if (!parsed.documentElement || parsed.documentElement.localName !== "svg" ||
        parsed.getElementsByTagName("parsererror").length) {
      throw new Error("SVG ist syntaktisch ungültig.");
    }
    var count = 0;
    function copy(node, depth) {
      var tag = node.localName;
      if (!allowedElements[tag] || depth > 12 || ++count > 256) {
        throw new Error("SVG enthält ein nicht unterstütztes Element.");
      }
      var clean = document.createElementNS(svgNamespace, tag);
      var attrs = node.attributes || [];
      for (var i = 0; i < attrs.length; i += 1) {
        var attr = attrs[i];
        var name = attr.name;
        var value = attr.value;
        if (!allowedAttributes[name]) {
          throw new Error("SVG enthält ein nicht unterstütztes Attribut.");
        }
        if (value.length > 4096 ||
            /url\s*\(|javascript:|data:|https?:|file:|[<>]/i.test(value)) {
          throw new Error("SVG enthält einen unsicheren Attributwert.");
        }
        if (name === "d" && !/^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\- ]{1,4096}$/.test(value)) {
          throw new Error("SVG-Pfad ist ungültig.");
        }
        if (name === "viewBox" && !/^[+\d.eE,\- ]{1,100}$/.test(value)) {
          throw new Error("SVG-Ansichtsfenster ist ungültig.");
        }
        clean.setAttribute(name, value);
      }
      if (tag === "title") {
        if (node.childNodes.length > 1 || (node.textContent || "").length > 120) {
          throw new Error("SVG-Titel ist ungültig.");
        }
        clean.textContent = node.textContent || "";
      } else {
        for (var child = node.firstChild; child; child = child.nextSibling) {
          if (child.nodeType === 1) {
            clean.appendChild(copy(child, depth + 1));
          } else if (child.nodeType === 3 && child.nodeValue.trim()) {
            throw new Error("SVG-Textknoten sind nicht erlaubt.");
          }
        }
      }
      return clean;
    }
    return copy(parsed.documentElement, 0);
  }

  function setSvgContents(target, source) {
    var clean = safeSvgTree(source);
    var rootAttrs = clean.attributes;
    var syncAttrs = [
      "viewBox", "fill", "fill-rule", "clip-rule", "stroke", "stroke-width",
      "stroke-linecap", "stroke-linejoin", "width", "height"
    ];
    for (var i = 0; i < syncAttrs.length; i += 1) {
      target.removeAttribute(syncAttrs[i]);
    }
    for (var j = 0; j < rootAttrs.length; j += 1) {
      var attr = rootAttrs[j];
      if (syncAttrs.indexOf(attr.name) !== -1) {
        target.setAttribute(attr.name, attr.value);
      }
    }
    while (target.firstChild) {
      target.removeChild(target.firstChild);
    }
    while (clean.firstChild) {
      target.appendChild(clean.firstChild);
    }
  }

  function createSvg(source, className) {
    var svg = safeSvgTree(source);
    if (className) {
      svg.setAttribute("class", className);
    }
    return svg;
  }

  function activeContext(node) {
    for (var parent = node.parentElement, depth = 0; parent && depth < 5;
         parent = parent.parentElement, depth += 1) {
      if (parent.getAttribute("aria-current") === "page" ||
          parent.getAttribute("data-active") === "true" ||
          (" " + parent.className + " ").indexOf(" active ") !== -1 ||
          (" " + parent.className + " ").indexOf(" sel ") !== -1) {
        return true;
      }
    }
    return false;
  }

  function applyStaticIconOverrides(config) {
    if (!currentPage || !config || !config.icons) {
      return;
    }
    for (var i = 0; i < staticIcons.length; i += 1) {
      var override = config.icons[staticIcons[i].id];
      if (!override) {
        continue;
      }
      var useFilled = activeContext(staticIcons[i].node);
      var source = useFilled ? override.filledSvg : override.outlineSvg;
      if (source) {
        try {
          setSvgContents(staticIcons[i].node, source);
          staticIcons[i].node.style.width = override.size + "px";
          staticIcons[i].node.style.height = override.size + "px";
          staticIcons[i].node.setAttribute("stroke-width", String(override.strokeWidth));
        } catch (error) {
          if (window.console && console.warn) {
            console.warn("Icon-Änderung für %s wurde ignoriert: %s",
                         staticIcons[i].id, error.message);
          }
        }
      }
    }
  }

  function routeUrl(target) {
    var port;
    var pathname = "/";
    if (target === "settings" || target === "account" || target === "chat") {
      port = routePorts.chat;
      if (target === "settings") {
        pathname = "/?view=settings";
      } else if (target === "account") {
        pathname = "/?view=account";
      }
    } else if (target === "learn") {
      port = routePorts.learn;
    } else if (target === "code") {
      port = routePorts.code;
    } else {
      return "#";
    }
    var hostname = window.location.hostname;
    if (hostname.indexOf(":") !== -1 && hostname.charAt(0) !== "[") {
      hostname = "[" + hostname + "]";
    }
    return window.location.protocol + "//" + hostname + ":" + port + pathname;
  }

  function targetIsCurrent(target) {
    var query = window.location.search;
    if (target === "settings") {
      return currentPage === "chat" && query.indexOf("view=settings") !== -1;
    }
    if (target === "account") {
      return currentPage === "chat" && query.indexOf("view=account") !== -1;
    }
    return target === currentPage;
  }

  function rebuildNavigation() {
    if (!navElement || !currentConfig || !currentConfig.navigation) {
      return;
    }
    while (navElement.firstChild) {
      navElement.removeChild(navElement.firstChild);
    }
    for (var i = 0; i < currentConfig.navigation.length; i += 1) {
      var item = currentConfig.navigation[i];
      if (!item.visible) {
        continue;
      }
      var anchor = make("a", "openchat-nav-item");
      anchor.href = routeUrl(item.target);
      anchor.setAttribute("aria-label", item.label);
      anchor.title = item.label;
      if (targetIsCurrent(item.target)) {
        anchor.setAttribute("aria-current", "page");
      }
      var source = targetIsCurrent(item.target) ? item.filledSvg : item.outlineSvg;
      try {
        anchor.appendChild(createSvg(source, "openchat-nav-icon"));
      } catch (error) {
        anchor.appendChild(make("span", "openchat-nav-fallback", item.label.charAt(0)));
      }
      anchor.appendChild(make("span", "openchat-nav-label", item.label));
      navElement.appendChild(anchor);
    }
  }

  function canManageLocally() {
    var hostname = window.location.hostname.toLowerCase();
    return hostname === "localhost" || hostname === "::1" ||
      hostname === "127.0.0.1" || hostname === "[::1]";
  }

  function buildSettingsModal() {
    var backdrop = make("div", "openchat-settings-backdrop");
    backdrop.setAttribute("role", "presentation");
    var card = make("section", "openchat-settings-card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "openchat-settings-title");
    var head = make("div", "openchat-settings-head");
    var title = make("h2", "", "Einstellungen");
    title.id = "openchat-settings-title";
    head.appendChild(title);
    var close = make("button", "openchat-settings-close", "Schließen");
    close.type = "button";
    close.addEventListener("click", function () { backdrop.remove(); });
    head.appendChild(close);
    card.appendChild(head);
    card.appendChild(make("p", "openchat-settings-copy",
      "Passe das Erscheinungsbild für diese Oberfläche an. Änderungen bleiben lokal in diesem Browser."));
    var themeLabel = make("strong", "", "Darstellung");
    card.appendChild(themeLabel);
    var themes = make("div", "openchat-theme-options");
    var choices = [
      { id: "light", label: "Hell" },
      { id: "dark", label: "Dunkel" },
      { id: "system", label: "System" }
    ];
    for (var i = 0; i < choices.length; i += 1) {
      (function (choice) {
        var button = make("button", "openchat-theme-option", choice.label);
        button.type = "button";
        button.addEventListener("click", function () {
          setTheme(choice.id);
        });
        themes.appendChild(button);
      }(choices[i]));
    }
    card.appendChild(themes);
    if (canManageLocally()) {
      var manage = make("a", "openchat-manage-link", "Lokales Control Center öffnen");
      manage.href = "/manage";
      card.appendChild(manage);
    }
    backdrop.addEventListener("click", function (event) {
      if (event.target === backdrop) {
        backdrop.remove();
      }
    });
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    close.focus();
  }

  function setTheme(theme) {
    var target = theme;
    if (theme === "system") {
      target = window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      try {
        window.localStorage.removeItem("pi_theme");
      } catch (error) {
        if (window.console && console.warn) {
          console.warn("Systemdarstellung konnte nicht gespeichert werden.", error);
        }
      }
    } else {
      try {
        window.localStorage.setItem("pi_theme", target);
      } catch (error) {
        if (window.console && console.warn) {
          console.warn("Darstellung konnte nicht gespeichert werden.", error);
        }
      }
    }
    var current = document.documentElement.getAttribute("data-theme");
    if (current !== target) {
      var toggle = document.getElementById("themeBtn");
      if (toggle && current !== "" && current !== "dark" && current !== "light") {
        toggle.click();
      } else if (toggle && current && current !== target) {
        toggle.click();
      } else {
        document.documentElement.setAttribute("data-theme", target);
      }
    }
  }

  function applyMotion(config) {
    var motion = config.motion;
    var root = document.documentElement;
    root.style.setProperty("--openchat-motion-duration", motion.enabled ?
      motion.duration + "ms" : "0ms");
    root.style.setProperty("--openchat-motion-easing", motion.easing);
    document.body.classList.toggle("openchat-no-motion", !motion.enabled);
    document.body.classList.toggle("openchat-motion-sidebar",
      motion.enabled && motion.sections.sidebar);
    document.body.classList.toggle("openchat-motion-dialogs",
      motion.enabled && motion.sections.dialogs);
    document.body.classList.toggle("openchat-motion-messages",
      motion.enabled && motion.sections.messages);
  }

  function syncAuthVisibility() {
    if (!navElement) {
      return;
    }
    var auth = document.getElementById("authView");
    var app = document.getElementById("appView");
    if (!auth || !app) {
      navElement.hidden = false;
      return;
    }
    var authVisible = window.getComputedStyle(auth).display !== "none";
    var appVisible = window.getComputedStyle(app).display !== "none";
    navElement.hidden = authVisible && !appVisible;
  }

  function setKeyboardState() {
    if (!window.visualViewport) {
      return;
    }
    var reduced = window.innerHeight - window.visualViewport.height > 150;
    document.body.classList.toggle("openchat-keyboard", reduced);
  }

  function applyConfig(config) {
    if (!config || !config.navigation || !config.motion) {
      return;
    }
    currentConfig = config;
    applyMotion(config);
    rebuildNavigation();
    applyStaticIconOverrides(config);
    syncAuthVisibility();
  }

  function fetchConfig(callback) {
    request("GET", "/api/ui-config", null, function (error, payload) {
      if (error || !payload || !payload.config) {
        if (callback) {
          callback(error || new Error("UI-Konfiguration ist ungültig."));
        }
        return;
      }
      routePorts = payload.routes || routePorts;
      var signature = JSON.stringify(payload.config);
      if (signature !== lastConfigSignature) {
        lastConfigSignature = signature;
        applyConfig(payload.config);
      }
      if (callback) {
        callback(null, payload.config);
      }
    });
  }

  function scanStaticIcons() {
    var nodes = document.querySelectorAll("svg");
    staticIcons = [];
    for (var i = 0; i < nodes.length; i += 1) {
      var id = currentPage + ":" + ("0000" + (i + 1)).slice(-4);
      nodes[i].setAttribute("data-ui-icon-id", id);
      staticIcons.push({ id: id, node: nodes[i] });
    }
  }

  function wireChatHome() {
    var brand = currentPage === "learn" ?
      document.querySelector(".brand") : document.getElementById("logo");
    if (!brand || currentPage === "chat") {
      return;
    }
    brand.setAttribute("role", "link");
    brand.setAttribute("tabindex", "0");
    brand.setAttribute("aria-label", "Zum Pi Chat");
    brand.classList.add("openchat-control-link");
    brand.style.cursor = "pointer";
    function goHome(event) {
      if (event.type === "keydown" && event.key !== "Enter" && event.key !== " ") {
        return;
      }
      if (event.type === "keydown") {
        event.preventDefault();
      }
      window.location.href = routeUrl("chat");
    }
    brand.addEventListener("click", goHome);
    brand.addEventListener("keydown", goHome);
  }

  function openRequestedView() {
    if (currentPage !== "chat") {
      return;
    }
    var params = new URLSearchParams(window.location.search);
    var view = params.get("view");
    if (view === "settings") {
      buildSettingsModal();
    } else if (view === "account") {
      var profile = document.getElementById("userName");
      if (profile) {
        profile.click();
      }
    }
  }

  function start(page) {
    currentPage = page;
    document.body.classList.add("openchat-ui-enabled");
    appendStyle();
    scanStaticIcons();
    navElement = make("nav");
    navElement.id = "openchat-floating-nav";
    navElement.setAttribute("aria-label", "OpenChat Navigation");
    navElement.hidden = page === "manage";
    document.body.appendChild(navElement);
    applyConfig(currentConfig);
    wireChatHome();
    fetchConfig(function (error) {
      if (error && window.console && console.warn) {
        console.warn("OpenChat UI-Konfiguration:", error.message);
      }
    });
    if (configPoll) {
      window.clearInterval(configPoll);
    }
    configPoll = window.setInterval(function () { fetchConfig(); }, 12000);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", setKeyboardState);
      window.visualViewport.addEventListener("scroll", setKeyboardState);
      setKeyboardState();
    }
    var auth = document.getElementById("authView");
    var app = document.getElementById("appView");
    if (window.MutationObserver && auth && app) {
      var observer = new MutationObserver(syncAuthVisibility);
      observer.observe(auth, { attributes: true, attributeFilter: ["style", "class"] });
      observer.observe(app, { attributes: true, attributeFilter: ["style", "class"] });
    }
    window.setTimeout(syncAuthVisibility, 0);
    window.setTimeout(openRequestedView, 0);
  }

  window.OpenChatUI = {
    start: start,
    defaults: function () { return clone(defaults); },
    getConfig: function () { return clone(currentConfig); },
    getRoutes: function () { return clone(routePorts); },
    getCatalog: function (callback) {
      request("GET", "/api/ui-icons", null, function (error, payload) {
        callback(error, payload && payload.icons ? payload.icons : []);
      });
    },
    saveConfig: function (config, callback) {
      request("POST", "/api/ui-config", config, callback);
    },
    sanitizeSvg: safeSvgTree,
    makeSvg: createSvg,
    previewSvg: function (container, source) {
      while (container.firstChild) {
        container.removeChild(container.firstChild);
      }
      container.appendChild(createSvg(source));
    },
    resolveRoute: routeUrl,
    canManageLocally: canManageLocally,
    openSettings: buildSettingsModal
  };
}(window, document));
