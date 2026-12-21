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
      { id: "chat", label: "Chat", target: "chat", visible: true,
        outlineSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5z"/><path d="M8 11h8M8 14.5h5"/></svg>',
        filledSvg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12.5 4a7.5 7.5 0 0 0-6.66 10.95L4 19l4.05-1.84A7.5 7.5 0 1 0 12.5 4z"/></svg>' },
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
    design: {
      variant: "forest",
      blur: 18,
      opacity: 0.82,
      borderWidth: 1,
      accent: "#67ad79",
      pillScale: 1.15
    },
    icons: {}
  };
  var currentPage = "";
  var currentConfig = clone(defaults);
  var routePaths = { chat: "/", learn: "/lernen", code: "/code" };
  var navElement = null;
  var navHomeParent = null;
  var navHomeNextSibling = null;
  var learnSidebarNavRow = null;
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
      "#openchat-floating-nav{position:relative;z-index:20;display:flex;flex:0 0 auto;align-items:center;justify-content:center;gap:2px;width:max-content;max-width:100%;min-height:40px;padding:0;border:0;border-radius:0;color:#f2f0ed;background:transparent;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none;isolation:auto;overflow:visible}" +
      "#openchat-floating-nav:before{display:none}" +
      "#openchat-floating-nav[hidden]{display:none}" +
      ".openchat-control-link{color:inherit;text-decoration:none}" +
      ".openchat-nav-item{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;gap:0;width:38px;min-width:38px;height:38px;min-height:38px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--muted,#98968f);font-size:13px;font-weight:500;text-decoration:none;transition:color var(--openchat-motion-duration,180ms) var(--openchat-motion-easing,ease-out);-webkit-tap-highlight-color:transparent}" +
      ".openchat-nav-indicator{position:absolute;z-index:0;top:0;left:0;width:38px;height:38px;border:1px solid color-mix(in srgb,var(--nav-accent,#d97757) 32%,transparent);border-radius:9px;background:color-mix(in srgb,var(--nav-accent,#d97757) 10%,transparent);pointer-events:none;transform:translate3d(0,0,0);transition:transform var(--openchat-motion-duration,180ms) var(--openchat-motion-easing,ease-out),opacity var(--openchat-motion-duration,180ms) var(--openchat-motion-easing,ease-out)}" +
      ".openchat-nav-item:hover{background:transparent;color:var(--text,#f2f0ed)}" +
      ".openchat-nav-item:focus-visible{outline:2px solid var(--nav-accent,#d9c6a5);outline-offset:2px}" +
      ".openchat-nav-item:active{filter:brightness(1.12)}" +
      ".openchat-nav-item[aria-current=page]{background:transparent;color:var(--nav-accent,var(--accent,#d97757));box-shadow:none}" +
      ".openchat-nav-item[aria-current=page]:after{display:none}" +
      ".openchat-nav-item[aria-current=page]:after{content:'';position:absolute;right:11px;bottom:1px;left:11px;height:2px;border-radius:2px;background:currentColor}" +
      ".openchat-nav-item svg{width:18px;height:18px;flex:0 0 18px;display:block;overflow:visible}" +
      ".openchat-nav-label{display:none}" +
      ".openchat-nav-fallback{font-weight:700;font-size:16px}" +
      "#openchat-mobile-brand,#areaTitle{display:none}" +
      ".openchat-sidebar-navigation{gap:0;min-height:34px;margin:0 2px;padding:0;border:0;background:transparent;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}" +
      ".openchat-sidebar-navigation:before{display:none}" +
      ".openchat-sidebar-navigation .openchat-nav-item{width:28px;min-width:28px;height:34px;min-height:34px;border-radius:4px}" +
      ".openchat-sidebar-navigation .openchat-nav-indicator{width:28px;height:34px;border-radius:6px}" +
      ".openchat-sidebar-navigation .openchat-nav-item svg{width:16px;height:16px;flex-basis:16px}" +
      ".openchat-sidebar-navigation .openchat-nav-item[aria-current=page]:after{right:9px;bottom:1px;left:9px;height:1px}" +
      ".openchat-sidebar-nav-row{display:flex;align-items:center;gap:4px;min-height:44px;margin:0 0 10px;overflow:hidden}" +
      ".openchat-sidebar-nav-brand{flex:1 1 auto;min-width:0;overflow:hidden;color:var(--text,#eee);font-size:13px;font-weight:600;text-overflow:ellipsis;white-space:nowrap}" +
      "@media(max-width:900px){.openchat-sidebar-navigation{gap:0;min-height:44px;margin:0;padding:0;border:0;border-radius:0;background:transparent!important;box-shadow:none!important;backdrop-filter:none;-webkit-backdrop-filter:none}.openchat-sidebar-navigation .openchat-nav-item{width:44px;min-width:44px;height:44px;min-height:44px;border-radius:8px}.openchat-sidebar-navigation .openchat-nav-item svg{width:18px;height:18px;flex-basis:18px}.openchat-sidebar-nav-row{display:none}}" +
      "body.openchat-ui-enabled.openchat-no-motion #openchat-floating-nav,body.openchat-ui-enabled.openchat-no-motion .openchat-nav-item{transition:none!important}" +
      "@media(max-width:900px){#topbar,header{flex-wrap:nowrap;min-width:0}#topbar{gap:4px;row-gap:0;min-height:54px;padding:6px 8px}header{gap:5px;row-gap:0;justify-content:flex-start;min-height:54px;padding:6px 9px}#openchat-floating-nav{order:0;flex:0 0 auto;gap:0;width:auto;min-height:44px;margin:0 0 0 auto;padding:0;border:0;border-radius:0;background:transparent!important;box-shadow:none!important;backdrop-filter:none;-webkit-backdrop-filter:none;isolation:auto;overflow:visible}#openchat-floating-nav:before{display:none}.openchat-nav-item{width:44px;min-width:44px;height:44px;min-height:44px;gap:0;padding:0;border-radius:8px;background:transparent!important;color:var(--muted,#98968f);box-shadow:none!important;transition:none!important}.openchat-nav-item:hover{background:rgba(255,255,255,.05)!important;color:var(--text,#f2f0ed)}.openchat-nav-item[aria-current=page]{background:transparent!important;color:var(--nav-accent,var(--accent,#d97757));box-shadow:none!important}.openchat-nav-item[aria-current=page]:after{content:'';position:absolute;right:13px;bottom:2px;left:13px;height:2px;border-radius:2px;background:currentColor}.openchat-nav-label{display:none}#openchat-mobile-brand{display:inline-flex;flex:1 1 auto;align-items:center;gap:7px;min-width:0;overflow:hidden;color:var(--text,#f2f0ed);font-size:14px;font-weight:600;letter-spacing:-.01em;text-decoration:none;white-space:nowrap}#openchat-mobile-brand .openchat-mobile-logo{color:var(--accent,#d97757);font-size:20px;line-height:1}#openchat-mobile-brand .openchat-mobile-area{color:var(--muted,#98968f);font-size:12px;font-weight:500}#menuBtn,#sidebarToggle{display:flex;flex:0 0 40px;align-items:center;justify-content:center;width:40px;height:40px;min-height:40px;padding:8px;border-radius:9px}#topbar .spacer{display:none}header .brand{flex:1 1 auto;min-width:0}header .brand-mark{flex:0 0 auto;margin-right:0}header .brand-mark svg{width:19px;height:19px}header h1{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px}header .sub{display:none}header #learnSidebarToggle,header .header-controls:empty{display:none}#logo{display:flex;flex:0 0 18px;align-items:center;justify-content:center;margin:0}#logo svg{width:17px;height:17px}#areaTitle{display:block;flex:0 0 auto;max-width:52px;overflow:hidden;color:var(--muted,#98968f);font-size:12px;text-overflow:ellipsis;white-space:nowrap}#chatTitle{display:none}#status{display:block;flex:0 1 54px;max-width:54px;min-width:0;margin-left:auto;font-size:10px}}" +
      "@media(max-width:900px){.openchat-nav-indicator{width:44px;height:44px;border-radius:9px}}" +
      "@media(max-width:900px){body.openchat-ui-enabled .openchat-sidebar-tools .openchat-sidebar-action{min-height:44px}}" +
      "@media(max-width:380px){#topbar{gap:2px;padding-right:5px;padding-left:5px}header{gap:3px;padding-right:6px;padding-left:6px}#openchat-floating-nav .openchat-nav-item{width:42px;min-width:42px}#openchat-mobile-brand{gap:5px;font-size:13px}#openchat-mobile-brand .openchat-mobile-logo{font-size:18px}#areaTitle{max-width:40px}#status{flex-basis:42px;max-width:42px}}" +
      "@media(max-width:380px){#openchat-floating-nav .openchat-nav-item{width:44px;min-width:44px}}" +
      ".openchat-nav-preview{position:relative!important;width:100%!important;max-width:390px;margin:0 auto;display:flex!important}" +
      "@media(prefers-reduced-motion:reduce){#openchat-floating-nav,.openchat-nav-item{scroll-behavior:auto!important;transition:none!important;animation:none!important}}" +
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
    if (target === "settings" || target === "account" || target === "chat") {
      if (target === "settings") {
        return "/?view=settings";
      }
      if (target === "account") {
        return "/?view=account";
      }
      return routePaths.chat;
    }
    return routePaths[target] || "#";
  }

  function targetIsCurrent(target) {
    var query = window.location.search;
    if (target === "settings") {
      return currentPage === "chat" && query.indexOf("view=account") === -1;
    }
    if (target === "account") {
      return currentPage === "chat" && query.indexOf("view=account") !== -1;
    }
    return target === currentPage;
  }

  function hexRgb(hex) {
    return {
      r: parseInt(hex.slice(1, 3), 16),
      g: parseInt(hex.slice(3, 5), 16),
      b: parseInt(hex.slice(5, 7), 16)
    };
  }

  function applyDesign(element, config) {
    var design = config.design;
    var rgb = hexRgb(design.accent);
    var themes = {
      midnight: {
        first: "31,42,58",
        second: "14,20,30",
        reflection: "radial-gradient(ellipse at 82% 0%,rgba(122,167,216,.16),transparent 58%),linear-gradient(145deg,rgba(255,255,255,.10),transparent 46%)",
        border: "rgba(191,211,232,.22)"
      },
      rose: {
        first: "58,42,47",
        second: "27,20,23",
        reflection: "radial-gradient(ellipse at 82% 0%,rgba(212,138,147,.16),transparent 58%),linear-gradient(145deg,rgba(255,255,255,.10),transparent 46%)",
        border: "rgba(238,200,205,.22)"
      },
      forest: {
        first: "38,58,45",
        second: "17,29,21",
        reflection: "radial-gradient(ellipse at 82% 0%,rgba(103,173,121,.16),transparent 58%),linear-gradient(145deg,rgba(255,255,255,.10),transparent 46%)",
        border: "rgba(191,220,199,.22)"
      },
      warm: {
        first: "82,57,38",
        second: "33,27,24",
        reflection: "radial-gradient(ellipse at 16% 0%,rgba(230,173,120,.2),transparent 58%),linear-gradient(145deg,rgba(255,255,255,.13),transparent 48%)",
        border: "rgba(255,226,194,.28)"
      },
      frost: {
        first: "47,52,58",
        second: "24,27,31",
        reflection: "linear-gradient(145deg,rgba(255,255,255,.11),transparent 52%)",
        border: "rgba(240,245,249,.24)"
      }
    };
    var theme = themes[design.variant] || themes.forest;
    var opacity = Number(design.opacity);
    element.dataset.variant = design.variant;
    element.style.setProperty("--nav-glass",
      "linear-gradient(145deg,rgba(" + theme.first + "," + opacity + "),rgba(" +
      theme.second + "," + Math.min(.98, opacity + .1) + "))");
    element.style.setProperty("--nav-fallback",
      "linear-gradient(145deg,rgba(" + theme.first + ",.98),rgba(" +
      theme.second + ",.99))");
    element.style.setProperty("--nav-reflection", theme.reflection);
    element.style.setProperty("--nav-blur", design.blur + "px");
    element.style.setProperty("--nav-border-width", design.borderWidth + "px");
    element.style.setProperty("--nav-border-color", theme.border);
    element.style.setProperty("--nav-accent", design.accent);
    element.style.setProperty("--nav-accent-rgb", rgb.r + "," + rgb.g + "," + rgb.b);
    element.style.setProperty("--nav-pill-bg", "rgba(" + rgb.r + "," + rgb.g + "," +
      rgb.b + ",.18)");
    element.style.setProperty("--nav-pill-scale", design.pillScale);
    element.style.setProperty("--openchat-motion-duration",
      config.motion.enabled ? config.motion.duration + "ms" : "0ms");
    element.style.setProperty("--openchat-motion-easing", config.motion.easing);
    var supported = !window.matchMedia ||
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.classList.toggle("openchat-no-motion", !config.motion.enabled || !supported);
  }

  function desiredActiveId(config, activeId) {
    if (activeId) {
      return activeId;
    }
    for (var i = 0; i < config.navigation.length; i += 1) {
      if (targetIsCurrent(config.navigation[i].target)) {
        return config.navigation[i].id;
      }
    }
    return "";
  }

  function updateNavigationState(container, config, activeId) {
    var items = container._openChatItems || [];
    for (var i = 0; i < items.length; i += 1) {
      var entry = items[i];
      var active = entry.item.id === activeId;
      if (active) {
        entry.element.setAttribute("aria-current", "page");
        if (container.getAttribute("role") === "group") {
          entry.element.setAttribute("aria-pressed", "true");
        }
      } else {
        entry.element.removeAttribute("aria-current");
        if (container.getAttribute("role") === "group") {
          entry.element.setAttribute("aria-pressed", "false");
        }
      }
      var indicator = container._openChatIndicator;
      if (indicator) {
        var activeEntry = null;
        for (var activeIndex = 0; activeIndex < items.length; activeIndex += 1) {
          if (items[activeIndex].item.id === activeId) {
            activeEntry = items[activeIndex];
            break;
          }
        }
        if (activeEntry) {
          indicator.style.opacity = "1";
          indicator.style.transform =
            "translate3d(" + activeEntry.element.offsetLeft + "px,0,0)";
        } else {
          indicator.style.opacity = "0";
        }
      }
      var source = active ? entry.item.filledSvg : entry.item.outlineSvg;
      while (entry.icon.firstChild) {
        entry.icon.removeChild(entry.icon.firstChild);
      }
      try {
        var cleanIcon = createSvg(source, "openchat-nav-icon");
        while (cleanIcon.firstChild) {
          entry.icon.appendChild(cleanIcon.firstChild);
        }
        var rootAttributes = [
          "viewBox", "fill", "fill-rule", "clip-rule", "stroke", "stroke-width",
          "stroke-linecap", "stroke-linejoin"
        ];
        for (var attrIndex = 0; attrIndex < rootAttributes.length; attrIndex += 1) {
          entry.icon.removeAttribute(rootAttributes[attrIndex]);
        }
        for (var attr = 0; attr < cleanIcon.attributes.length; attr += 1) {
          var attribute = cleanIcon.attributes[attr];
          if (rootAttributes.indexOf(attribute.name) !== -1) {
            entry.icon.setAttribute(attribute.name, attribute.value);
          }
        }
      } catch (error) {
        entry.icon.textContent = entry.item.label.charAt(0);
      }
    }
  }

  function renderNavigation(container, config, activeId, options) {
    if (!container || !config || !config.navigation) {
      return;
    }
    options = options || {};
    appendStyle();
    var isPreview = Boolean(options.preview);
    container.classList.add("openchat-navigation");
    if (isPreview) {
      container.classList.add("openchat-nav-preview");
    }
    container.setAttribute("aria-label", options.label || "OpenChat Navigation");
    container.setAttribute("role", isPreview ? "group" : "navigation");
    applyDesign(container, config);
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
    container._openChatItems = [];
    var indicator = document.createElement("span");
    indicator.className = "openchat-nav-indicator";
    indicator.setAttribute("aria-hidden", "true");
    container.appendChild(indicator);
    container._openChatIndicator = indicator;
    var selected = desiredActiveId(config, activeId);
    for (var i = 0; i < config.navigation.length; i += 1) {
      var item = config.navigation[i];
      if (!item.visible) {
        continue;
      }
      var element = document.createElement(isPreview ? "button" : "a");
      element.className = "openchat-nav-item";
      if (isPreview) {
        element.type = "button";
      } else {
        element.href = routeUrl(item.target);
      }
      element.setAttribute("aria-label", item.label);
      element.title = item.label;
      if (isPreview) {
        element.setAttribute("aria-pressed", item.id === selected ? "true" : "false");
      }
      if (item.id === selected) {
        element.setAttribute("aria-current", "page");
      }
      var icon = document.createElementNS(svgNamespace, "svg");
      icon.setAttribute("class", "openchat-nav-icon");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("aria-hidden", "true");
      var label = make("span", "openchat-nav-label", item.label);
      element.appendChild(icon);
      element.appendChild(label);
      container.appendChild(element);
      container._openChatItems.push({ item: item, element: element, icon: icon });
      if (isPreview) {
        (function (id, currentContainer, currentConfig, entry) {
          entry.addEventListener("click", function () {
            updateNavigationState(currentContainer, currentConfig, id);
            if (typeof options.onActiveChange === "function") {
              options.onActiveChange(id);
            }
          });
        }(item.id, container, config, element));
      }
    }
    updateNavigationState(container, config, selected);
  }

  function rebuildNavigation() {
    if (navElement && currentConfig) {
      renderNavigation(navElement, currentConfig, null, { label: "OpenChat Navigation" });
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
    var paletteLabel = make("strong", "", "Farbwelt");
    paletteLabel.style.display = "block";
    paletteLabel.style.marginTop = "18px";
    card.appendChild(paletteLabel);
    var palettes = make("div", "openchat-theme-options");
    var paletteChoices = [
      { id: "midnight", label: "Midnight Blue" },
      { id: "rose", label: "Rose" },
      { id: "forest", label: "Forest Green" },
      { id: "warm", label: "Warm Brown" }
    ];
    for (var paletteIndex = 0; paletteIndex < paletteChoices.length; paletteIndex += 1) {
      (function (choice) {
        var button = make("button", "openchat-theme-option", choice.label);
        button.type = "button";
        button.addEventListener("click", function () {
          applyPalette(choice.id);
        });
        palettes.appendChild(button);
      }(paletteChoices[paletteIndex]));
    }
    card.appendChild(palettes);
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

  function openFormDialog(options, onSubmit) {
    options = options || {};
    var previousFocus = document.activeElement;
    var backdrop = make("div", "openchat-form-backdrop");
    var card = make("section", "openchat-form-card");
    var titleId = "openchat-form-title";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", titleId);

    var head = make("div", "openchat-form-head");
    var title = make("h2", "", options.title || "OpenChat");
    title.id = titleId;
    head.appendChild(title);
    var closeButton = make("button", "openchat-form-close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Dialog schließen");
    head.appendChild(closeButton);
    card.appendChild(head);

    if (options.description) {
      card.appendChild(make("p", "openchat-form-description", options.description));
    }

    var form = make("form", "openchat-form");
    var fields = options.fields || [];
    var controls = {};
    for (var i = 0; i < fields.length; i += 1) {
      (function (field) {
        var group = make("div", "openchat-form-field");
        var control;
        if (field.type === "checkbox") {
          var checkLabel = make("label", "openchat-form-check");
          control = make("input");
          control.type = "checkbox";
          control.checked = Boolean(field.value);
          control.name = field.id;
          checkLabel.appendChild(control);
          var checkCopy = make("span", "openchat-form-check-copy");
          checkCopy.appendChild(make("strong", "", field.label));
          if (field.help) {
            checkCopy.appendChild(make("small", "", field.help));
          }
          checkLabel.appendChild(checkCopy);
          group.appendChild(checkLabel);
        } else {
          var label = make("label", "openchat-form-label", field.label);
          label.htmlFor = "openchat-form-" + field.id;
          group.appendChild(label);
          if (field.type === "textarea") {
            control = make("textarea", "openchat-form-control");
            control.rows = field.rows || 4;
          } else if (field.type === "select") {
            control = make("select", "openchat-form-control");
            var choices = field.options || [];
            for (var j = 0; j < choices.length; j += 1) {
              var option = make("option", "", choices[j].label);
              option.value = choices[j].value;
              control.appendChild(option);
            }
          } else {
            control = make("input", "openchat-form-control");
            control.type = field.type || "text";
          }
          control.id = "openchat-form-" + field.id;
          control.name = field.id;
          if (field.type !== "select" || field.value !== undefined) {
            control.value = field.value || "";
          }
          if (field.placeholder) {
            control.placeholder = field.placeholder;
          }
          if (field.maxLength) {
            control.maxLength = field.maxLength;
          }
          if (field.required) {
            control.required = true;
          }
          group.appendChild(control);
          if (field.help) {
            group.appendChild(make("small", "openchat-form-help", field.help));
          }
        }
        controls[field.id] = control;
        form.appendChild(group);
      }(fields[i]));
    }

    var status = make("p", "openchat-form-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.hidden = true;
    form.appendChild(status);

    var actions = make("div", "openchat-form-actions");
    var cancelButton = null;
    if (options.cancelLabel !== false) {
      cancelButton = make("button", "openchat-form-secondary",
        options.cancelLabel || "Abbrechen");
      cancelButton.type = "button";
      actions.appendChild(cancelButton);
    }
    var submitButton = make("button", "openchat-form-primary",
      options.submitLabel || "Speichern");
    submitButton.type = "submit";
    actions.appendChild(submitButton);
    form.appendChild(actions);
    card.appendChild(form);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    var busy = false;
    function close() {
      if (busy) {
        return;
      }
      document.removeEventListener("keydown", onKeyDown);
      if (backdrop.parentNode) {
        backdrop.parentNode.removeChild(backdrop);
      }
      if (previousFocus && previousFocus.focus) {
        previousFocus.focus();
      }
    }
    function setBusy(value) {
      busy = Boolean(value);
      submitButton.disabled = busy;
      if (cancelButton) {
        cancelButton.disabled = busy;
      }
      closeButton.disabled = busy;
      form.setAttribute("aria-busy", busy ? "true" : "false");
    }
    function setStatus(message, kind) {
      status.textContent = message || "";
      status.hidden = !message;
      status.className = "openchat-form-status" + (kind ? " " + kind : "");
    }
    function onKeyDown(event) {
      if (event.key === "Escape") {
        close();
      }
    }
    card.addEventListener("keydown", function (event) {
      if (event.key !== "Tab") {
        return;
      }
      var focusable = card.querySelectorAll(
        "button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)"
      );
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    closeButton.addEventListener("click", close);
    if (cancelButton) {
      cancelButton.addEventListener("click", close);
    }
    backdrop.addEventListener("click", function (event) {
      if (event.target === backdrop) {
        close();
      }
    });
    document.addEventListener("keydown", onKeyDown);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      setStatus("");
      var values = {};
      for (var fieldId in controls) {
        if (Object.prototype.hasOwnProperty.call(controls, fieldId)) {
          values[fieldId] = controls[fieldId].type === "checkbox"
            ? controls[fieldId].checked : controls[fieldId].value;
        }
      }
      if (typeof onSubmit !== "function") {
        close();
        return;
      }
      try {
        onSubmit(values, {
          close: close,
          setBusy: setBusy,
          setError: function (message) { setStatus(message, "error"); },
          setStatus: setStatus
        });
      } catch (error) {
        setBusy(false);
        setStatus(error && error.message ? error.message : "Die Aktion ist fehlgeschlagen.", "error");
      }
    });

    var firstControl = fields.length ? controls[fields[0].id] : submitButton;
    if (firstControl && firstControl.focus) {
      firstControl.focus();
    } else {
      closeButton.focus();
    }
    return {
      close: close,
      setBusy: setBusy,
      setError: function (message) { setStatus(message, "error"); },
      setStatus: setStatus
    };
  }

  function openProfileDialog(profile, onSave) {
    profile = profile || {};
    return openFormDialog({
      title: "Profil und Antwortweise",
      description: "Lege fest, wie OpenChat dir antworten soll. Deine Antwortweise gilt in Chat, Lernen und Code.",
      fields: [
        {
          id: "display_name",
          label: "Anzeigename",
          type: "text",
          value: profile.display_name || "",
          placeholder: "Leer lassen für deinen Benutzernamen",
          maxLength: 40
        },
        {
          id: "response_instructions",
          label: "So soll die KI antworten",
          type: "textarea",
          value: profile.response_instructions || "",
          placeholder: "Zum Beispiel: Antworte auf Deutsch, klar und eher kurz. Erkläre Fachbegriffe einfach.",
          maxLength: 2000,
          rows: 4,
          help: "Bis zu 2.000 Zeichen. Dieser Stilwunsch kann deine konkrete Frage nicht überstimmen."
        },
        {
          id: "memory_text",
          label: "Persönliche Notiz",
          type: "textarea",
          value: profile.memory_text || "",
          placeholder: "Optional: Kontext, der bei Antworten hilfreich ist",
          maxLength: 2000,
          rows: 3,
          help: "Wird nur genutzt, wenn die optionale Personalisierung eingeschaltet ist."
        },
        {
          id: "personalization_enabled",
          label: "Antwortbewertungen zur Personalisierung verwenden",
          type: "checkbox",
          value: profile.personalization_enabled,
          help: "Wenn du dies ausschaltest, werden Memory-Notiz und gespeicherte Bewertungen gelöscht. Deine Antwortweise bleibt aktiv."
        }
      ],
      submitLabel: "Änderungen speichern"
    }, onSave);
  }

  function openPromptDialog(options, callback) {
    var field = {
      id: "value",
      label: options.label || "Eingabe",
      type: options.type || "text",
      value: options.value || "",
      placeholder: options.placeholder || "",
      required: options.required !== false,
      maxLength: options.maxLength || 1000
    };
    if (options.help) {
      field.help = options.help;
    }
    if (options.options) {
      field.options = options.options;
    }
    return openFormDialog({
      title: options.title || "Eingabe",
      description: options.description || "",
      fields: [field],
      submitLabel: options.submitLabel || "Weiter"
    }, function (values, dialog) {
      callback(values.value, dialog);
    });
  }

  function openConfirmDialog(options, onConfirm) {
    return openFormDialog({
      title: options.title || "Bitte bestätigen",
      description: options.description || "",
      fields: [],
      submitLabel: options.confirmLabel || "Bestätigen"
    }, function (values, dialog) {
      onConfirm(dialog);
    });
  }

  var noticeTimer = null;
  function showNotice(message, kind) {
    var previous = document.getElementById("openchat-notice");
    if (previous && previous.parentNode) {
      previous.parentNode.removeChild(previous);
    }
    var notice = make("div", "openchat-notice" + (kind ? " " + kind : ""), message);
    notice.id = "openchat-notice";
    notice.setAttribute("role", kind === "error" ? "alert" : "status");
    document.body.appendChild(notice);
    if (noticeTimer) {
      window.clearTimeout(noticeTimer);
    }
    noticeTimer = window.setTimeout(function () {
      if (notice.parentNode) {
        notice.parentNode.removeChild(notice);
      }
      noticeTimer = null;
    }, 3600);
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

      function systemTheme() {
        return window.matchMedia &&
          window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      }

      function applyPalette(palette) {
        var allowed = { midnight: true, rose: true, forest: true, warm: true };
        var selected = allowed[palette] ? palette : "forest";
        try {
          window.localStorage.setItem("pi_palette", selected);
        } catch (error) {}
        document.documentElement.setAttribute("data-palette", selected);
      }

      function initializeAppearance() {
        var storedMode = "";
        var storedPalette = "";
        try {
          storedMode = window.localStorage.getItem("pi_theme") || "";
          storedPalette = window.localStorage.getItem("pi_palette") || "";
        } catch (error) {}
        var mode = storedMode === "dark" || storedMode === "light" ? storedMode : systemTheme();
        document.documentElement.setAttribute("data-theme", mode);
        applyPalette(storedPalette);

        if (!storedMode && window.matchMedia) {
          var media = window.matchMedia("(prefers-color-scheme: dark)");
          var onSystemChange = function () {
            try {
              if (!window.localStorage.getItem("pi_theme")) {
                document.documentElement.setAttribute("data-theme", systemTheme());
              }
            } catch (error) {}
          };
          if (media.addEventListener) { media.addEventListener("change", onSystemChange); }
          else if (media.addListener) { media.addListener(onSystemChange); }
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
    document.body.classList.toggle("openchat-no-motion",
      !motion.enabled || (window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches));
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
    if (!config || !config.navigation || !config.motion || !config.design) {
      return;
    }
    currentConfig = config;
    applyMotion(config);
    rebuildNavigation();
    if (navElement) {
      applyDesign(navElement, config);
    }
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
      routePaths = payload.routes || routePaths;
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
    brand.setAttribute("aria-label", "Zum OpenChat Chat");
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

  function wireLearnSidebar() {
    var layout = document.getElementById("layout");
    var toggle = document.getElementById("learnSidebarToggle");
    if (currentPage !== "learn" || !layout || !toggle) {
      return;
    }
    var storageKey = "openchat_learn_sidebar_collapsed";
    var collapsed = false;
    try { collapsed = localStorage.getItem(storageKey) === "1"; } catch (error) {}
    function updateButton() {
      var isCollapsed = layout.classList.contains("learn-sidebar-collapsed");
      var label = isCollapsed ? "Seitenleiste erweitern" : "Seitenleiste einklappen";
      toggle.setAttribute("aria-label", label);
      toggle.setAttribute("title", label);
      toggle.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
    }
    function setCollapsed(value, persist) {
      var shouldCollapse = value && window.innerWidth > 600;
      layout.classList.toggle("learn-sidebar-collapsed", shouldCollapse);
      updateButton();
      if (persist) {
        collapsed = shouldCollapse;
        try { localStorage.setItem(storageKey, collapsed ? "1" : "0"); } catch (error) {}
      }
    }
    setCollapsed(collapsed, false);
    toggle.addEventListener("click", function () {
      setCollapsed(!layout.classList.contains("learn-sidebar-collapsed"), true);
    });
    window.addEventListener("resize", function () {
      if (window.innerWidth <= 600) {
        layout.classList.remove("learn-sidebar-collapsed");
      } else {
        layout.classList.toggle("learn-sidebar-collapsed", collapsed);
      }
      updateButton();
    });
  }

  function mountSidebarActions(page) {
    var sidebar = document.getElementById("sidebar");
    if (!sidebar) {
      return;
    }
    var actionIds = page === "chat"
      ? ["themeBtn"]
      : page === "learn"
        ? ["skillPickerBtn", "skillsBtn", "profileBtn", "artifactsBtn", "themeBtn"]
        : page === "code" ? ["skillPickerBtn", "skillImportBtn"] : [];
    if (!actionIds.length) {
      return;
    }
    var insertionPoint = page === "chat"
      ? sidebar.querySelector(".sidebar-recent-heading")
      : page === "learn"
        ? document.getElementById("chatList")
        : sidebar.querySelector(".side-section");
    if (!insertionPoint) {
      return;
    }
    var tools = make("div", "openchat-sidebar-tools");
    if (page !== "chat") {
      tools.appendChild(make("div", "sidebar-section-heading", "Werkzeuge"));
    }
    var labels = {
      skillPickerBtn: "Skills für diesen Chat",
      skillsBtn: "GitHub-Skill importieren",
      profileBtn: "Profil bearbeiten",
      artifactsBtn: "Meine Artefakte",
      skillImportBtn: "GitHub-Skill importieren",
      themeBtn: "Darstellung wechseln"
    };
    for (var i = 0; i < actionIds.length; i += 1) {
      var action = document.getElementById(actionIds[i]);
      if (!action) {
        continue;
      }
      action.classList.add("openchat-sidebar-action");
      action.setAttribute("data-openchat-action", actionIds[i]);
      if (!action.getAttribute("aria-label")) {
        action.setAttribute("aria-label", labels[actionIds[i]]);
      }
      if (!action.title) {
        action.title = labels[actionIds[i]];
      }
      tools.appendChild(action);
    }
    sidebar.insertBefore(tools, insertionPoint);
    if (page === "learn") {
      var headerControls = document.querySelector("header .header-controls");
      if (headerControls && headerControls.children.length === 0 && headerControls.parentNode) {
        headerControls.parentNode.removeChild(headerControls);
      }
      sidebar.insertBefore(
        make("div", "sidebar-section-heading sidebar-recent-heading", "Letzte Lernchats"),
        insertionPoint
      );
    }
  }

  function mountResponsiveSidebarControls(page) {
    var ids = page === "chat"
      ? ["modelBtn"]
      : page === "code" ? ["modelBtn", "modeBtn"] : [];
    var sidebar = document.getElementById("sidebar");
    var tools = sidebar && sidebar.querySelector(".openchat-sidebar-tools");
    if (!ids.length || !tools) {
      return;
    }
    var labels = {
      modelBtn: "Modell auswählen",
      modeBtn: "Code-Bearbeitungsmodus auswählen"
    };
    var controls = [];
    for (var i = 0; i < ids.length; i += 1) {
      var node = document.getElementById(ids[i]);
      if (node && node.parentNode) {
        controls.push({
          node: node,
          parent: node.parentNode,
          nextSibling: node.nextSibling,
          label: labels[ids[i]]
        });
      }
    }
    function syncPlacement() {
      if (window.innerWidth <= 900) {
        var firstAction = tools.querySelector("[data-openchat-action]");
        for (var controlIndex = 0; controlIndex < controls.length; controlIndex += 1) {
          var control = controls[controlIndex];
          control.node.classList.add("openchat-sidebar-action");
          if (!control.node.getAttribute("aria-label")) {
            control.node.setAttribute("aria-label", control.label);
          }
          if (!control.node.title) {
            control.node.title = control.label;
          }
          if (control.node.parentNode !== tools) {
            tools.insertBefore(control.node, firstAction || null);
          }
        }
        return;
      }
      for (var restoreIndex = controls.length - 1; restoreIndex >= 0; restoreIndex -= 1) {
        var saved = controls[restoreIndex];
        saved.node.classList.remove("openchat-sidebar-action");
        if (saved.node.parentNode !== saved.parent) {
          var reference = saved.nextSibling && saved.nextSibling.parentNode === saved.parent
            ? saved.nextSibling : null;
          saved.parent.insertBefore(saved.node, reference);
        }
      }
    }
    syncPlacement();
    window.addEventListener("resize", syncPlacement);
  }

  function mountResponsiveNavigationPlacement(page) {
    if (!navElement || !navHomeParent) {
      return;
    }
    var sidebar = document.getElementById("sidebar");
    if (page === "learn" && sidebar && !learnSidebarNavRow) {
      learnSidebarNavRow = make("div", "openchat-sidebar-nav-row");
      learnSidebarNavRow.appendChild(make("span", "openchat-sidebar-nav-brand", "OpenChat Lernen"));
      sidebar.insertBefore(learnSidebarNavRow, sidebar.firstChild);
    }
    function sidebarIsCollapsed() {
      if (page === "chat") {
        var chatView = document.getElementById("appView");
        return !!(chatView && chatView.classList.contains("sidebar-collapsed"));
      }
      if (page === "code") {
        return document.body.classList.contains("sidebar-collapsed");
      }
      var learnLayout = document.getElementById("layout");
      return !!(learnLayout && learnLayout.classList.contains("learn-sidebar-collapsed"));
    }
    function updatePlacement() {
      var desktopSidebar = window.innerWidth > 900 && !sidebarIsCollapsed();
      var destination = null;
      var before = null;
      if (desktopSidebar && page === "chat") {
        destination = sidebar && sidebar.querySelector(".sb-head");
        before = document.getElementById("sidebarCollapseBtn") ||
          document.getElementById("sbClose");
      } else if (desktopSidebar && page === "code") {
        destination = sidebar && sidebar.querySelector(".side-head");
        before = document.getElementById("sidebarCollapse");
      } else if (desktopSidebar && page === "learn") {
        if (learnSidebarNavRow && !learnSidebarNavRow.parentNode && sidebar) {
          sidebar.insertBefore(learnSidebarNavRow, sidebar.firstChild);
        }
        destination = learnSidebarNavRow;
      }
      if (destination) {
        navElement.classList.add("openchat-sidebar-navigation");
        if (page === "learn" && learnSidebarNavRow && !learnSidebarNavRow.contains(navElement)) {
          learnSidebarNavRow.appendChild(navElement);
        } else if (navElement.parentNode !== destination) {
          destination.insertBefore(navElement, before && before.parentNode === destination ? before : null);
        }
        return;
      }
      navElement.classList.remove("openchat-sidebar-navigation");
      if (page === "learn" && learnSidebarNavRow && learnSidebarNavRow.parentNode) {
        learnSidebarNavRow.parentNode.removeChild(learnSidebarNavRow);
      }
      if (navElement.parentNode !== navHomeParent) {
        var reference = navHomeNextSibling && navHomeNextSibling.parentNode === navHomeParent
          ? navHomeNextSibling : null;
        navHomeParent.insertBefore(navElement, reference);
      }
    }
    updatePlacement();
    window.addEventListener("resize", updatePlacement);
    var collapseTarget = page === "chat"
      ? document.getElementById("appView")
      : page === "code" ? document.body : document.getElementById("layout");
    if (window.MutationObserver && collapseTarget) {
      var observer = new MutationObserver(updatePlacement);
      observer.observe(collapseTarget, { attributes: true, attributeFilter: ["class"] });
    }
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
      var attempts = 0;
      var openAccount = window.setInterval(function () {
        attempts += 1;
        var profile = document.getElementById("userName");
        if (profile && profile.textContent && window.getComputedStyle(profile).display !== "none") {
          window.clearInterval(openAccount);
          profile.click();
        } else if (attempts >= 80) {
          window.clearInterval(openAccount);
        }
      }, 50);
    }
  }

  function initExpandingSearch() {
    var topbar = document.getElementById("topbar");
    var wrap = document.getElementById("chatSearchWrap");
    var trigger = document.getElementById("chatSearchTrigger");
    var shell = document.getElementById("chatSearchShell");
    var input = document.getElementById("chatSearch");
    var close = document.getElementById("chatSearchClose");
    if (!topbar || !wrap || !trigger || !shell || !input || !close ||
        wrap.getAttribute("data-openchat-initialized") === "true") {
      return;
    }
    wrap.setAttribute("data-openchat-initialized", "true");

    function openSearch() {
      topbar.classList.add("toolbar-search-open");
      wrap.classList.add("open");
      trigger.setAttribute("aria-expanded", "true");
      shell.setAttribute("aria-hidden", "false");
      window.setTimeout(function () {
        input.focus();
        input.select();
      }, 190);
    }

    function closeSearch(returnFocus) {
      topbar.classList.remove("toolbar-search-open");
      wrap.classList.remove("open");
      trigger.setAttribute("aria-expanded", "false");
      shell.setAttribute("aria-hidden", "true");
      if (returnFocus) {
        trigger.focus();
      }
    }

    trigger.addEventListener("click", openSearch);
    close.addEventListener("click", function () {
      closeSearch(true);
    });
    input.addEventListener("keydown", function (event) {
      var key = event.key || event.keyCode;
      if (key === "Escape" || key === 27) {
        event.preventDefault();
        closeSearch(true);
      }
      if (key === "Enter" || key === 13) {
        event.preventDefault();
        input.blur();
        if (window.innerWidth <= 768) {
          var menu = document.getElementById("menuBtn");
          if (menu) {
            menu.click();
          }
        }
      }
    });
    document.addEventListener("click", function (event) {
      if (!topbar.classList.contains("toolbar-search-open")) {
        return;
      }
      if (!wrap.contains(event.target)) {
        closeSearch(false);
      }
    });
    document.addEventListener("keydown", function (event) {
      if ((event.ctrlKey || event.metaKey) &&
          (event.key === "k" || event.key === "K" || event.keyCode === 75)) {
        event.preventDefault();
        openSearch();
      }
    });
  }

  function start(page) {
    currentPage = page;
    initializeAppearance();
    document.body.setAttribute("data-openchat-page", page);
    document.body.classList.add("openchat-ui-enabled");
    mountSidebarActions(page);
    appendStyle();
    if (page === "chat") {
      initExpandingSearch();
    }
    scanStaticIcons();
    navElement = make("nav");
    navElement.id = "openchat-floating-nav";
    navElement.setAttribute("aria-label", "OpenChat Navigation");
    if (page === "learn") {
      var header = document.querySelector("header");
      var controls = header && header.querySelector(".header-controls");
      if (header) {
        navHomeParent = header;
        navHomeNextSibling = controls || null;
        header.insertBefore(navElement, controls || null);
      } else {
        navHomeParent = document.body;
        navHomeNextSibling = document.body.firstChild;
        document.body.insertBefore(navElement, navHomeNextSibling);
      }
    } else {
      var topbar = document.getElementById("topbar");
      var anchor = topbar && (document.getElementById("modelBtn") ||
        document.getElementById("modeBtn") || document.getElementById("status"));
      if (topbar) {
        navHomeParent = topbar;
        navHomeNextSibling = anchor || null;
        topbar.insertBefore(navElement, anchor || null);
      } else {
        navHomeParent = document.body;
        navHomeNextSibling = document.body.firstChild;
        document.body.insertBefore(navElement, navHomeNextSibling);
      }
    }
    applyConfig(currentConfig);
    mountResponsiveNavigationPlacement(page);
    mountResponsiveSidebarControls(page);
    wireChatHome();
    wireLearnSidebar();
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
    getRoutes: function () { return clone(routePaths); },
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
    openSettings: buildSettingsModal,
    openFormDialog: openFormDialog,
    openProfileDialog: openProfileDialog,
    prompt: openPromptDialog,
    confirm: openConfirmDialog,
    showNotice: showNotice,
    renderNavigation: renderNavigation,
    mountPreview: function (container, config, activeId, options) {
      options = options || {};
      options.preview = true;
      renderNavigation(container, config || clone(currentConfig), activeId, options);
      return container;
    }
  };
}(window, document));
