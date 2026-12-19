/* App-Logik – strikt ES5 (altes iPad/Safari). */
(function () {
  "use strict";
  window.onerror = function (msg, src, line, col) {
    showErr(String(msg) + "  @ " + (src || "inline") + ":" + (line || 0) + ":" + (col || 0));
    return false;
  };
  function showErr(text) {
    var box = document.getElementById("errbox");
    if (!box) { return; }
    box.style.display = "block";
    while (box.childNodes.length >= 5) { box.removeChild(box.firstChild); }
    var item = document.createElement("div");
    item.className = "erritem";
    item.appendChild(document.createTextNode("JS-Fehler: " + text));
    var btn = document.createElement("button");
    btn.type = "button";
    btn.appendChild(document.createTextNode("\u00d7"));
    btn.onclick = function () {
      box.removeChild(item);
      if (!box.childNodes.length) { box.style.display = "none"; }
    };
    item.appendChild(btn);
    box.appendChild(item);
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }
  var ICONS = {
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5z"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>'
  };
  var LS = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
  };
  function xhr(method, url, data, cb, timeout) {
    var x = new XMLHttpRequest();
    x.open(method, url, true);
    x.timeout = timeout || 60000;
    if (data !== null && data !== undefined) { x.setRequestHeader("Content-Type", "application/json"); }
    x.onreadystatechange = function () {
      if (x.readyState !== 4) { return; }
      var body = null;
      try { body = JSON.parse(x.responseText); } catch (e) {}
      if (x.status === 401 && url.indexOf("/api/me") < 0 && url.indexOf("/api/login") < 0 && url.indexOf("/api/register") < 0) {
        window.location.reload();
        return;
      }
      if (x.status >= 200 && x.status < 300) { cb(null, body); }
      else { cb((body && body.error) || ("Netzwerk-/Serverfehler (HTTP " + x.status + ")"), body); }
    };
    x.onerror = function () { cb("Netzwerkfehler \u2013 ist der Pi erreichbar?"); };
    x.ontimeout = function () { cb("Zeit\u00fcberschreitung \u2013 der Pi antwortet nicht."); };
    x.send(data !== null && data !== undefined ? JSON.stringify(data) : null);
  }

  var me = null, profile = null, chats = [], currentChat = null, models = [], modelId = LS.get("pi_model");
  var skillCatalog = [], selectedSkillIds = [];
  var streaming = false, dictationSession = null, dictationStarting = false;
  var es = null, streamCtx = null, modelsPolls = 0, authMode = "login";
  var attachments = [], maxAttachmentBytes = 16 * 1024 * 1024;
  var creationMode = null;
  var toolMode = null;
  var toolModeLabels = {
    web_search: "Websuche",
    deep_research: "Gründliche Recherche",
    travel_mode: "Reiseplaner",
    agent_mode: "Agent-Modus"
  };
  var creationModeLabels = {
    artifact: "Artefakt",
    website: "Webseite",
    code_project: "Code-Projekt",
    document: "Dokument",
    presentation: "Präsentation",
    spreadsheet: "Tabelle",
    diagram: "Diagramm"
  };
  var LEVELS = [["low", "Niedrig"], ["medium", "Mittel"], ["high", "Hoch"], ["very_high", "Sehr hoch"], ["ultra", "Ultra"]];
  var effort = { thinking: true, level: "medium" };
  (function () {
    try {
      var raw = LS.get("pi_effort");
      if (raw) {
        var p = JSON.parse(raw);
        if (typeof p.thinking === "boolean") { effort.thinking = p.thinking; }
        if (typeof p.level === "string") {
          for (var i = 0; i < LEVELS.length; i++) { if (LEVELS[i][0] === p.level) { effort.level = p.level; } }
        }
      }
    } catch (e) {}
  })();
  function saveEffort() { LS.set("pi_effort", JSON.stringify(effort)); }

  /* Theme */
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    $("iconSun").style.display = t === "dark" ? "" : "none";
    $("iconMoon").style.display = t === "dark" ? "none" : "";
    document.querySelector('meta[name="theme-color"]').setAttribute("content", t === "dark" ? "#000000" : "#FAF9F5");
  }
  function initTheme() {
    var stored = LS.get("pi_theme");
    applyTheme(stored || "dark");
    $("themeBtn").onclick = function () {
      var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      LS.set("pi_theme", next);
      applyTheme(next);
    };
  }

  /* Scroll */
  function isNearBottom() {
    var s = $("scroll");
    return s.scrollHeight - s.scrollTop - s.clientHeight < 90;
  }
  function scrollBottom() { var s = $("scroll"); s.scrollTop = s.scrollHeight; }

  /* Kopieren (funktioniert auch auf altem iOS) */
  function copyText(t, btn) {
    var ta = document.createElement("textarea");
    ta.value = t;
    ta.readOnly = true;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    var ok = false;
    try {
      ta.focus();
      ta.select();
      if (ta.setSelectionRange) { ta.setSelectionRange(0, t.length); }
      ok = document.execCommand("copy");
    } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (btn) {
      var spans = btn.getElementsByTagName("span");
      var labelEl = spans.length ? spans[0] : btn;
      var old = labelEl.textContent;
      labelEl.textContent = ok ? "Kopiert!" : "Fehler";
      window.setTimeout(function () { labelEl.textContent = old; }, 1500);
    }
  }
    function loadProfile() {
      xhr("GET", "/api/user/profile", null, function (err, data) {
        if (err || !data || !data.profile) { return; }
        profile = data.profile;
        $("userNameLabel").textContent = profile.display_name || (me ? me.username : "");
        updateGreeting();
      });
    }
    function editProfile() {
      xhr("GET", "/api/user/profile", null, function (err, data) {
        if (err || !data || !data.profile) { showErr(err || "Profil konnte nicht geladen werden."); return; }
        profile = data.profile;
        window.OpenChatUI.openProfileDialog(profile, function (values, dialog) {
          dialog.setBusy(true);
          xhr("POST", "/api/user/profile", values, function (saveErr, saved) {
            dialog.setBusy(false);
            if (saveErr) { dialog.setError(saveErr); return; }
            profile = saved.profile;
            $("userNameLabel").textContent = profile.display_name || me.username;
            updateGreeting();
            dialog.setStatus("Profil gespeichert.", "success");
            window.setTimeout(dialog.close, 650);
          });
        });
      });
    }
    function loadSkills() {
      if (!me) { return; }
      xhr("GET", "/api/user/skills?surface=index", null, function (err, data) {
        if (err || !data) { showErr(err || "Skills konnten nicht geladen werden."); return; }
        skillCatalog = data.skills || [];
        var available = {};
        for (var i = 0; i < skillCatalog.length; i++) available[skillCatalog[i].id] = true;
        var previous = selectedSkillIds.length;
        selectedSkillIds = selectedSkillIds.filter(function (id) { return available[id]; });
        renderSkillPicker();
        if (selectedSkillIds.length !== previous) saveChatSkillSelection();
      });
    }
    function updateSkillPickerButton() {
      var button = $("skillPickerBtn");
      if (!button) { return; }
      var title = button.querySelector(".plus-menu-title");
      var description = button.querySelector(".plus-menu-description");
      if (title) {
        title.textContent = selectedSkillIds.length
          ? "Skills · " + selectedSkillIds.length + " aktiv"
          : "Skills für diesen Chat";
      } else {
        button.textContent = "Skills · " + selectedSkillIds.length;
      }
      if (description && selectedSkillIds.length) {
        description.textContent = "Auswahl für diesen Chat verwalten";
      }
      button.setAttribute("aria-label", title ? title.textContent : "Skills auswählen");
      button.classList.toggle("has-skills", selectedSkillIds.length > 0);
      $("skillCount").textContent = selectedSkillIds.length
        + (selectedSkillIds.length === 1 ? " Skill aktiv" : " Skills aktiv");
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
        checkbox.checked = selectedSkillIds.indexOf(skill.id) >= 0;
        checkbox.onchange = (function (item, input) {
          return function () {
            var next = selectedSkillIds.slice();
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
                showErr("Die ausgewählten Skills dürfen zusammen höchstens 64 KB Anweisungen enthalten.");
                return;
              }
              next.push(item.id);
            } else if (!input.checked && position >= 0) {
              next.splice(position, 1);
            }
            selectedSkillIds = next;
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
      if (!shown) list.appendChild(el("div", "ci-empty", skillCatalog.length
        ? "Keine passenden Skills gefunden." : "Für diesen Bereich sind keine Skills verfügbar."));
      updateSkillPickerButton();
    }
    function saveChatSkillSelection() {
      if (!currentChat) return;
      xhr("POST", "/api/chats/" + encodeURIComponent(currentChat) + "/skills",
        { skill_ids: selectedSkillIds.slice() }, function (err) {
          if (err) { showErr(err); return; }
        });
    }
    function setChatSkillSelection(skillIds) {
      selectedSkillIds = Array.isArray(skillIds) ? skillIds.slice() : [];
      renderSkillPicker();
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
                }, function (selectedPath, pathDialog) {
                  submit(selectedPath.trim(), pathDialog);
                });
                return;
              }
              activeDialog.setBusy(false);
              activeDialog.setError(message);
              return;
            }
            activeDialog.setBusy(false);
            if (selectedSkillIds.indexOf("user:" + data.skill.id) < 0) {
              selectedSkillIds.push("user:" + data.skill.id);
            }
            loadSkills();
            closeSkillPicker();
            activeDialog.close();
            window.OpenChatUI.showNotice(data.message || "Skill importiert.");
          });
        }
        submit("", dialog);
      });
    }
    function manageSkills() {
      xhr("GET", "/api/user/skills?surface=index", null, function (err, data) {
        if (err || !data) { showErr(err || "Skills konnten nicht geladen werden."); return; }
        var custom = (data.skills || []).filter(function (skill) {
          return String(skill.id).indexOf("user:") === 0;
        });
        if (!custom.length) {
          window.OpenChatUI.showNotice("Deine Bibliothek enthält noch keine importierten Skills.");
          return;
        }
        var choices = [];
        for (var i = 0; i < custom.length; i++) {
          choices.push({
            value: custom[i].id.replace("user:", ""),
            label: custom[i].name
          });
        }
        window.OpenChatUI.openFormDialog({
          title: "Skills verwalten",
          description: "Wähle einen importierten Skill aus, den du aus deiner Bibliothek entfernen möchtest.",
          fields: [{ id: "skill_id", label: "Importierter Skill", type: "select", options: choices }],
          submitLabel: "Weiter"
        }, function (values, dialog) {
          var selected = values.skill_id;
          var skillName = "";
          for (var index = 0; index < custom.length; index++) {
            if (custom[index].id.replace("user:", "") === selected) {
              skillName = custom[index].name;
              break;
            }
          }
          dialog.close();
          window.OpenChatUI.confirm({
            title: "Skill löschen?",
            description: "„" + skillName + "“ wird aus deiner Skill-Bibliothek entfernt.",
            confirmLabel: "Skill löschen"
          }, function (confirmDialog) {
            confirmDialog.setBusy(true);
            xhr("DELETE", "/api/user/skills/" + encodeURIComponent(selected), null, function (deleteErr) {
              confirmDialog.setBusy(false);
              if (deleteErr) { confirmDialog.setError(deleteErr); return; }
              selectedSkillIds = selectedSkillIds.filter(function (id) {
                return id !== "user:" + selected;
              });
              saveChatSkillSelection();
              loadSkills();
              confirmDialog.close();
              window.OpenChatUI.showNotice("Skill gelöscht.");
            });
          });
        });
      });
    }
    function saveArtifact(surface, chatId, messageId, title, kind, url, callback) {
      xhr("POST", "/api/user/artifacts", {
        surface: surface, chat_id: chatId, message_id: messageId,
        title: title, kind: kind || "answer", url: url || ""
      }, function (err) {
        if (err) { showErr(err); return; }
        if (callback) { callback(); }
      });
    }
    function openArtifacts() {
      $("artifactModal").hidden = false;
      $("artifactList").textContent = "Lade Artefakte …";
      xhr("GET", "/api/artifacts", null, function (err, data) {
        if (err) { $("artifactList").textContent = err; return; }
        var list = $("artifactList");
        list.innerHTML = "";
        var items = (data && data.artifacts) || [];
        if (!items.length) { list.textContent = "Noch keine gespeicherten Artefakte."; return; }
        for (var i = 0; i < items.length; i++) {
          (function (item) {
            var row = el("div", "artifact-row");
            var link = el("a", "", item.title || "Unbenanntes Artefakt");
            var entry = item.metadata && item.metadata.entry
              ? item.metadata.entry : "index.html";
            link.href = "/api/artifacts/" + encodeURIComponent(item.id) + "/" +
              item.current_version + "/files/" + encodeURIComponent(entry).replace(/%2F/g, "/");
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.appendChild(el("span", "artifact-sub",
              item.type + " · Version " + item.current_version));
            row.appendChild(link);

            var download = el("button", "artifact-delete", "Download");
            download.type = "button";
            download.onclick = function () {
              window.location.href = "/api/artifacts/" +
                encodeURIComponent(item.id) + "/download";
            };
            row.appendChild(download);

            var duplicate = el("button", "artifact-delete", "Duplizieren");
            duplicate.type = "button";
            duplicate.onclick = function () {
              xhr("POST", "/api/artifacts/" + encodeURIComponent(item.id) +
                "/duplicate", {}, function (duplicateErr) {
                  if (duplicateErr) { showErr(duplicateErr); return; }
                  openArtifacts();
                });
            };
            row.appendChild(duplicate);

            var del = el("button", "artifact-delete", "Löschen");
            del.type = "button";
            del.onclick = function () {
              window.OpenChatUI.confirm({
                title: "Artefakt löschen?",
                description: "„" + item.title + "“ und alle Versionen werden dauerhaft gelöscht.",
                confirmLabel: "Artefakt löschen"
              }, function (dialog) {
                dialog.setBusy(true);
                xhr("DELETE", "/api/artifacts/" + encodeURIComponent(item.id),
                  null, function (deleteErr) {
                    dialog.setBusy(false);
                    if (deleteErr) { dialog.setError(deleteErr); return; }
                    dialog.close();
                    openArtifacts();
                  });
              });
            };
            row.appendChild(del);
            list.appendChild(row);
          })(items[i]);
        }
      });
    }
    function appendFeedbackControls(foot, messageId, chatId, rating, content) {
      if (!messageId || !chatId) { return; }
      var values = [[1, "👍"], [-1, "👎"]];
      for (var i = 0; i < values.length; i++) {
        (function (value, label) {
          var button = el("button", "copybtn", label);
          button.type = "button";
          button.title = "Antwort bewerten (nur mit aktivierter Personalisierung gespeichert)";
          if (rating === value) { button.style.color = "var(--accent)"; }
          button.onclick = function () {
            if (!profile || !profile.personalization_enabled) {
              showErr("Aktiviere die optionale Personalisierung zuerst über deinen Namen unten links.");
              return;
            }
            xhr("POST", "/api/user/feedback", {
              surface: "index", chat_id: chatId, message_id: messageId, rating: value
            }, function (err) {
              if (err) { showErr(err); return; }
              button.style.color = "var(--accent)";
              var other = foot.querySelectorAll(".feedback-choice");
              for (var j = 0; j < other.length; j++) { other[j].style.color = ""; }
            });
          };
          button.className += " feedback-choice";
          foot.appendChild(button);
        })(values[i][0], values[i][1]);
      }
      var save = el("button", "copybtn", "Merken");
      save.type = "button";
      save.onclick = function () {
        saveArtifact("index", chatId, messageId, "Antwort in OpenChat", "answer", "", function () {
          save.textContent = "Gespeichert";
        });
      };
      foot.appendChild(save);
      if (content) {
        var artifact = el("button", "copybtn", "Als Artefakt");
        artifact.type = "button";
        artifact.onclick = function () {
          artifact.disabled = true;
          xhr("POST", "/api/artifacts", {
            chat_id: chatId,
            title: "Antwort in OpenChat",
            type: "document",
            summary: "Aus einer Chatantwort erstellt",
            metadata: { entry: "antwort.md" },
            files: [{ path: "antwort.md", content: content }]
          }, function (artifactErr) {
            artifact.disabled = false;
            if (artifactErr) { showErr(artifactErr); return; }
            artifact.textContent = "Artefakt gespeichert";
            window.OpenChatUI.showNotice("Artefakt wurde unabhängig vom Chat gespeichert.");
          });
        };
        foot.appendChild(artifact);
      }
    }
    function appendSourceArtifactControls(foot, sources, chatId, messageId) {
      if (!Array.isArray(sources) || !sources.length || !messageId || !chatId) { return; }
      var details = el("details", "source-artifact-list");
      var summary = el("summary", "", "Quellen merken (" + sources.length + ")");
      details.appendChild(summary);
      for (var i = 0; i < sources.length; i++) {
        (function (source) {
          if (!source || !/^https?:\/\//i.test(String(source.url || ""))) { return; }
          var row = el("div", "artifact-row");
          var link = el("a", "", source.title || source.domain || source.url);
          link.href = source.url; link.target = "_blank"; link.rel = "noopener noreferrer";
          row.appendChild(link);
          var button = el("button", "artifact-delete", "Merken");
          button.type = "button";
          button.onclick = function () {
            saveArtifact("index", chatId, messageId, source.title || source.url,
              source.kind === "image" ? "image" : "source", source.url, function () {
                button.textContent = "Gespeichert";
              });
          };
          row.appendChild(button);
          details.appendChild(row);
        })(sources[i]);
      }
      foot.appendChild(details);
  }
  function bindCodeCopies(root) {
    var btns = root.querySelectorAll(".cb-copy");
    for (var i = 0; i < btns.length; i++) {
      (function (btn) {
        btn.onclick = function () {
          var block = btn.parentNode.parentNode;
          var codes = block.getElementsByTagName("code");
          if (codes.length) { copyText(codes[0].textContent, btn); }
        };
      })(btns[i]);
    }
  }

  /* Reasoning-Box */
  function setThinkingShimmer(element, active) {
    if (element) {
      element.classList.toggle("thinking-shimmer", !!active);
    }
  }
  function stopThinkingShimmer(container) {
    if (!container) { return; }
    var elements = container.querySelectorAll(".thinking-shimmer");
    for (var i = 0; i < elements.length; i++) {
      elements[i].classList.remove("thinking-shimmer");
    }
  }
  function buildReasoning(text, live) {
    var node = el("div", "reasoning");
    var head = el("div", "reasoning-head");
    head.innerHTML = ICONS.chev + "<span></span>";
    var label = head.getElementsByTagName("span")[0];
    label.textContent = live ? "Denkt nach \u2026" : "Denkprozess";
    if (live) {
      setThinkingShimmer(label, true);
    }
    var body = el("div", "reasoning-body");
    body.textContent = text;
    node.appendChild(head);
    node.appendChild(body);
    var r = { node: node, head: head, label: label, body: body, expanded: false, userToggled: false };
    r.setExpanded = function (v) {
      r.expanded = v;
      body.style.display = v ? "" : "none";
      head.className = v ? "reasoning-head open" : "reasoning-head";
    };
    head.onclick = function () { r.userToggled = true; r.setExpanded(!r.expanded); };
    r.setExpanded(!!live);
    return r;
  }

  /* Nachrichten */
  function appendImagePreviews(parent, images) {
    if (!images || !images.length) { return; }
    var previews = el("div", "user-images");
    for (var i = 0; i < images.length; i++) {
      var image = images[i];
      if (!image) { continue; }
      if (!image.data && image.name) {
        previews.appendChild(el("span", "file-chip", image.name));
        continue;
      }
      if (!/^image\/(jpeg|png|webp)$/.test(image.mime || "") ||
          typeof image.data !== "string" || image.data.indexOf("data:" + image.mime + ";base64,") !== 0) { continue; }
      var img = document.createElement("img");
      img.src = image.data;
      img.alt = image.name || "Angehängtes Bild";
      img.loading = "lazy";
      previews.appendChild(img);
    }
    if (previews.childNodes.length) { parent.appendChild(previews); }
  }
  function addUserMsg(text, images, mode) {
    var wrap = el("div", "msg user");
    if (mode && creationModeLabels[mode]) {
      wrap.appendChild(el("div", "creation-mode-label", creationModeLabels[mode]));
    }
    if (text) { wrap.appendChild(el("div", "bubble", text)); }
    appendImagePreviews(wrap, images);
    $("messages").appendChild(wrap);
    scrollBottom();
  }
  function exportOffice(content, fileFormat, button) {
    var oldText = button.textContent;
    button.disabled = true;
    button.textContent = "Erstelle …";
    var request = new XMLHttpRequest();
    request.open("POST", "/api/chat/export", true);
    request.timeout = 120000;
    request.responseType = "blob";
    request.setRequestHeader("Content-Type", "application/json");
    request.onload = function () {
      button.disabled = false;
      button.textContent = oldText;
      if (request.status < 200 || request.status >= 300) {
        var reader = new FileReader();
        reader.onload = function () {
          var message = "Office-Export fehlgeschlagen (HTTP " + request.status + ").";
          try {
            var error = JSON.parse(reader.result);
            if (error.error) { message = error.error; }
          } catch (e) {}
          showErr(message);
        };
        reader.onerror = function () { showErr("Office-Export fehlgeschlagen (HTTP " + request.status + ")."); };
        reader.readAsText(request.response);
        return;
      }
      var extensions = { docx: "docx", pptx: "pptx", xlsx: "xlsx" };
      var url = window.URL.createObjectURL(request.response);
      var link = document.createElement("a");
      link.href = url;
      link.download = "pi-chat." + extensions[fileFormat];
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(function () { window.URL.revokeObjectURL(url); }, 1000);
    };
    request.onerror = function () {
      button.disabled = false;
      button.textContent = oldText;
      showErr("Verbindung beim Office-Export fehlgeschlagen.");
    };
    request.ontimeout = function () {
      button.disabled = false;
      button.textContent = oldText;
      showErr("Zeitüberschreitung beim Office-Export.");
    };
    request.send(JSON.stringify({ format: fileFormat, title: "OpenChat", content: content }));
  }
  function appendOfficeButtons(foot, content) {
    var formats = [["docx", "Word"], ["pptx", "PowerPoint"], ["xlsx", "Excel"]];
    for (var i = 0; i < formats.length; i++) {
      (function (format, label) {
        var button = el("button", "exportbtn", label);
        button.type = "button";
        button.title = label + "-Datei herunterladen";
        button.onclick = function () { exportOffice(content, format, button); };
        foot.appendChild(button);
      })(formats[i][0], formats[i][1]);
    }
  }
  function addAssistantMsg(content, reasoning, meta) {
    var wrap = el("div", "msg assistant");
    if (reasoning) { wrap.appendChild(buildReasoning(reasoning, false).node); }
    var md = el("div", "md");
    md.innerHTML = PiMD.render(content);
    bindCodeCopies(md);
    wrap.appendChild(md);
    var foot = el("div", "msg-foot");
    var copy = el("button", "copybtn");
    copy.type = "button";
    copy.innerHTML = ICONS.copy + "<span>Kopieren</span>";
    copy.onclick = function () { copyText(content, copy); };
    foot.appendChild(copy);
    appendFeedbackControls(foot, meta && meta.message_id, currentChat,
      meta && meta.feedback, content);
    appendSourceArtifactControls(foot, meta && meta.sources, currentChat, meta && meta.message_id);
    if (meta && meta.tokens > 0) {
      foot.appendChild(el("span", "stats", "\u00d8 " + PiMD.fmtRate(meta.tps) + " tok/s"));
    }
    if (content) { appendOfficeButtons(foot, content); }
    wrap.appendChild(foot);
    $("messages").appendChild(wrap);
  }
  function addErrorBubble(msg) {
    var wrap = el("div", "msg assistant");
    wrap.appendChild(el("div", "msg-error", msg));
    $("messages").appendChild(wrap);
    scrollBottom();
  }

  /* Chat-Liste */
  function renderChatList() {
    var list = $("chatList");
    list.innerHTML = "";
    var query = $("chatSearch").value.toLowerCase().replace(/^\s+|\s+$/g, "");
    var matchingChats = [];
    for (var c = 0; c < chats.length; c++) {
      if (!query || String(chats[c].title || "").toLowerCase().indexOf(query) !== -1) {
        matchingChats.push(chats[c]);
      }
    }
    if (!matchingChats.length) {
      list.appendChild(el("div", "ci-empty",
        query ? "Keine passenden Chats." : "Noch keine Chats."));
      return;
    }
    for (var i = 0; i < matchingChats.length; i++) {
      (function (chat) {
        var item = el("div", "ci" + (chat.id === currentChat ? " active" : ""));
        item.setAttribute("role", "button");
        item.setAttribute("tabindex", "0");
        item.setAttribute("aria-current", chat.id === currentChat ? "page" : "false");
        item.setAttribute("aria-label", "Chat öffnen: " + (chat.title || "Unbenannt"));
        var icon = el("span", "ci-icon");
        icon.innerHTML = ICONS.chat;
        item.appendChild(icon);
        var title = el("span", "ci-title", chat.title);
        item.appendChild(title);
        var del = el("button", "ci-del");
        del.type = "button";
        del.title = "Chat l\u00f6schen";
        del.innerHTML = ICONS.x;
        del.onclick = function (ev) {
          if (ev && ev.stopPropagation) { ev.stopPropagation(); }
          window.OpenChatUI.confirm({
            title: "Chat löschen?",
            description: "„" + chat.title + "“ wird dauerhaft gelöscht.",
            confirmLabel: "Chat löschen"
          }, function (dialog) {
            dialog.setBusy(true);
            if (streaming && currentChat === chat.id) { stopStream(); }
            xhr("DELETE", "/api/chats/" + chat.id, null, function (err) {
              dialog.setBusy(false);
              if (err) { dialog.setError(err); return; }
              dialog.close();
              if (currentChat === chat.id) { newChatView(); }
              loadChats();
            });
          });
        };
        item.appendChild(del);
        item.onclick = function () { openChat(chat.id); };
        item.onkeydown = function (event) {
          if (event.target !== item) { return; }
          if (event.key === "Enter" || event.key === " " ||
              event.keyCode === 13 || event.keyCode === 32) {
            event.preventDefault();
            openChat(chat.id);
          }
        };
        list.appendChild(item);
      })(matchingChats[i]);
    }
  }
  function loadChats() {
    xhr("GET", "/api/chats", null, function (err, data) {
      if (err) { return; }
      chats = (data && data.chats) || [];
      renderChatList();
    });
  }
  function openChat(id) {
    if (streaming) { stopStream(); }
    setCreationMode(null);
    setToolMode(null);
    closePlusMenu(false);
    xhr("GET", "/api/chats/" + id, null, function (err, data) {
      if (err) { showErr(err); return; }
      currentChat = id;
      setChatSkillSelection(data.chat && data.chat.skill_ids);
      clearAttachments();
      $("messages").innerHTML = "";
      $("emptyState").style.display = "none";
      var msgs = (data && data.messages) || [];
      for (var i = 0; i < msgs.length; i++) {
        if (msgs[i].role === "user") {
          var userMeta = msgs[i].meta || {};
          addUserMsg(msgs[i].content, userMeta.images || [], userMeta.creation_mode);
        }
        else {
          var assistantMeta = msgs[i].meta || {};
          assistantMeta.message_id = msgs[i].id;
          assistantMeta.feedback = msgs[i].feedback;
          addAssistantMsg(msgs[i].content, msgs[i].reasoning, assistantMeta);
        }
      }
      renderChatList();
      scrollBottom();
      closeSidebar();
    });
  }
  function newChatView() {
    if (streaming) { stopStream(); }
    currentChat = null;
    setCreationMode(null);
    setToolMode(null);
    closePlusMenu(false);
    selectedSkillIds = [];
    renderSkillPicker();
    clearAttachments();
    $("messages").innerHTML = "";
    $("emptyState").style.display = "";
    updateGreeting();
    renderChatList();
    closeSidebar();
  }
  function updateGreeting() {
    var h = new Date().getHours();
    var g = h < 5 ? "Gute Nacht" : h < 11 ? "Guten Morgen" : h < 14 ? "Guten Mittag" : h < 18 ? "Guten Nachmittag" : "Guten Abend";
    $("greeting").textContent = g + (me ? ", " + ((profile && profile.display_name) || me.username) : "");
  }

  /* Sidebar mobil */
  function openSidebar() { $("sidebar").className = "open"; $("backdrop").style.display = "block"; }
  function closeSidebar() { $("sidebar").className = ""; $("backdrop").style.display = "none"; }
  function updateSidebarCollapseButton() {
    var collapsed = $("appView").classList.contains("sidebar-collapsed");
    var label = collapsed ? "Seitenleiste erweitern" : "Seitenleiste einklappen";
    $("sidebarCollapseBtn").setAttribute("aria-label", label);
    $("sidebarCollapseBtn").title = label;
    $("sidebarCollapseBtn").setAttribute("aria-expanded", collapsed ? "false" : "true");
  }
  function toggleSidebarCollapsed() {
    if (window.innerWidth <= 768) { return; }
    var collapsed = $("appView").classList.toggle("sidebar-collapsed");
    LS.set("openchat_sidebar_collapsed", collapsed ? "1" : "0");
    updateSidebarCollapseButton();
  }

  /* Modelle */
  function findModel(id) {
    for (var i = 0; i < models.length; i++) { if (models[i].id === id) { return models[i]; } }
    return null;
  }
  function updateModelBtn() {
    var m = findModel(modelId);
    $("modelBtnName").textContent = m ? m.name : (models.length ? "Modell w\u00e4hlen" : "Modelle werden gepr\u00fcft \u2026");
  }
  function showBanner(text) { $("bannerText").textContent = text; $("banner").style.display = "block"; }
  function hideBanner() { $("banner").style.display = "none"; }
  function loadModels(refresh) {
    if (refresh) { modelsPolls = 0; }
    xhr("GET", "/api/models" + (refresh ? "?refresh=1" : ""), null, function (err, data) {
      if (err) { showBanner(err); return; }
      if (data.status === "no_key") {
        models = [];
        showBanner("Kein API-Key konfiguriert. Trage einen neuen NVIDIA_API_KEY in config.json ein und pr\u00fcfe erneut.");
        updateModelBtn();
        renderModelPanel();
        return;
      }
      models = data.models || [];
      if (models.length) {
        if (!modelId || !findModel(modelId)) {
          modelId = data.default || models[0].id;
          LS.set("pi_model", modelId);
        }
        hideBanner();
      } else if (data.status === "error") {
        showBanner(data.error || "Modellliste konnte nicht geladen werden.");
      } else {
        showBanner("Modelle werden live mit deinem Key verifiziert (Mini-Chat-Test) \u2026");
      }
      updateModelBtn();
      renderModelPanel();
      if (data.status === "pending" && modelsPolls < 60) {
        modelsPolls++;
        window.setTimeout(function () { loadModels(false); }, 3000);
      }
    });
  }
  function renderModelPanel() {
    var p = $("modelPanel");
    p.innerHTML = "";
    var groups = ["Empfohlen", "Coding", "Allround", "Schnell", "Weitere"];
    var gi, i, shown = 0;
    for (gi = 0; gi < groups.length; gi++) {
      var label = null;
      for (i = 0; i < models.length; i++) {
        (function (m) {
          if (m.group !== groups[gi]) { return; }
          if (!label) { label = el("div", "mg", groups[gi]); p.appendChild(label); }
          var item = el("div", "mi");
          var txt = el("div", "mi-txt");
          txt.appendChild(el("div", "mi-name", m.name));
          txt.appendChild(el("div", "mi-desc", m.desc));
          item.appendChild(txt);
          if (m.size) { item.appendChild(el("span", "badge", m.size)); }
          var check = el("span", "mi-check");
          if (m.id === modelId) { check.innerHTML = ICONS.check; }
          item.appendChild(check);
          item.onclick = function () {
            modelId = m.id;
            LS.set("pi_model", modelId);
            updateModelBtn();
            renderModelPanel();
            p.style.display = "none";
          };
          p.appendChild(item);
          shown++;
        })(models[i]);
      }
    }
    if (!shown) {
      var hint = el("div", "mi-desc", "Modelle werden live gepr\u00fcft \u2026");
      hint.style.padding = "10px 16px";
      p.appendChild(hint);
    }
    p.appendChild(el("div", "mi-sep"));
    var refresh = el("div", "mi");
    var rtxt = el("div", "mi-txt");
    rtxt.appendChild(el("div", "mi-name", "Modelle aktualisieren"));
    rtxt.appendChild(el("div", "mi-desc", "Katalog erneut live pr\u00fcfen"));
    refresh.appendChild(rtxt);
    refresh.onclick = function () { loadModels(true); };
    p.appendChild(refresh);
  }
  function placePanel(panel, btn, above) {
    panel.style.display = "block";
    var r = btn.getBoundingClientRect();
    var left = Math.max(8, Math.min(r.left, window.innerWidth - panel.offsetWidth - 8));
    var top;
    if (above) {
      top = r.top - panel.offsetHeight - 8;
      if (top < 8) { top = r.bottom + 8; }
    } else { top = r.bottom + 8; }
    panel.style.left = left + "px";
    panel.style.top = top + "px";
  }

  /* Aufwand-Men\u00fc */
  var effortRows = [];
  function buildEffortPanel() {
    var p = $("effortPanel");
    p.innerHTML = "";
    effortRows = [];
    var row = el("div", "mi");
    row.innerHTML = '<div class="mi-txt"><div class="mi-name">Denken</div><div class="mi-desc">Modell erst nachdenken lassen</div></div><span class="switch" id="thinkSwitch"></span>';
    row.onclick = function () {
      effort.thinking = !effort.thinking;
      saveEffort();
      updateEffortUI();
    };
    p.appendChild(row);
    p.appendChild(el("div", "mi-sep"));
    for (var i = 0; i < LEVELS.length; i++) {
      (function (key, name) {
        var r = el("div", "mi");
        var txt = el("div", "mi-txt");
        txt.appendChild(el("div", "mi-name", name));
        r.appendChild(txt);
        var check = el("span", "mi-check");
        r.appendChild(check);
        r.onclick = function () {
          effort.level = key;
          saveEffort();
          updateEffortUI();
        };
        effortRows.push({ node: r, check: check, key: key });
        p.appendChild(r);
      })(LEVELS[i][0], LEVELS[i][1]);
    }
    updateEffortUI();
  }
  function updateEffortUI() {
    var sw = $("thinkSwitch");
    if (sw) { sw.className = effort.thinking ? "switch on" : "switch"; }
    var levelName = "Mittel";
    for (var i = 0; i < LEVELS.length; i++) { if (LEVELS[i][0] === effort.level) { levelName = LEVELS[i][1]; } }
    $("effortLabel").textContent = effort.thinking ? "Denken \u00b7 " + levelName : "Denken aus";
    for (var j = 0; j < effortRows.length; j++) {
      var r = effortRows[j];
      r.node.className = "mi";
      r.check.innerHTML = (r.key === effort.level) ? ICONS.check : "";
    }
  }

  /* Streaming */
  function setSendIcon(stop) {
    $("iconSend").style.display = stop ? "none" : "";
    $("iconStop").style.display = stop ? "" : "none";
    $("sendBtn").className = stop ? "stopping" : "";
    $("sendBtn").title = stop ? "Stoppen" : "Senden";
    $("dictationBtn").disabled = stop || dictationStarting;
  }
  function startAssistantStream(mode) {
    var wrap = el("div", "msg assistant");
    var status = el("div", "msg-status", "Verbinde mit NVIDIA \u2026");
    setThinkingShimmer(status, true);
    wrap.appendChild(status);
    var reason = buildReasoning("", true);
    reason.node.style.display = "none";
    wrap.appendChild(reason.node);
    var md = el("div", "md");
    md.className = "md streaming";
    var caret = el("span", "stream-caret");
    md.appendChild(caret);
    wrap.appendChild(md);
    var err = el("div", "msg-error");
    err.style.display = "none";
    wrap.appendChild(err);
    var foot = el("div", "msg-foot");
    foot.style.display = "none";
    wrap.appendChild(foot);
    $("messages").appendChild(wrap);
    scrollBottom();
    return { wrap: wrap, status: status, reason: reason, md: md, err: err, foot: foot,
             content: "", reasoning: "", deltaTimes: [], t0: 0, tLast: 0, finished: false,
             liveTimer: null, paintFrame: null, pendingContent: "",
             contentStarted: false, streamId: null, toolMode: mode || null };
  }
  function liveStats(ctx) {
    var now = Date.now(), cutoff = now - 1000;
    while (ctx.deltaTimes.length && ctx.deltaTimes[0] < cutoff) { ctx.deltaTimes.shift(); }
    var sampleMs = now - Math.max(ctx.t0, cutoff);
    var tps = sampleMs > 0 ? ctx.deltaTimes.length * 1000 / sampleMs : 0;
    return { tps: tps, exact: false };
  }
  function scheduleLive(ctx) {
    if (ctx.liveTimer) { return; }
    function update() {
      if (ctx.finished) { return; }
      var s = liveStats(ctx);
      $("liveStats").textContent = "\u2248 " + PiMD.fmtRate(s.tps) + " tok/s";
      $("liveStats").style.visibility = "visible";
    }
    update();
    ctx.liveTimer = window.setInterval(update, 100);
  }
  function scheduleStreamPaint(ctx) {
    if (ctx.paintFrame) { return; }
    ctx.paintFrame = window.requestAnimationFrame(function () {
      ctx.paintFrame = null;
      if (ctx.finished || !ctx.pendingContent) { return; }
      var text = ctx.pendingContent;
      ctx.pendingContent = "";
      var chars = text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || [];
      var run = el("span", "stream-run");
      for (var i = 0; i < chars.length; i++) {
        var char = el("span", "stream-char", chars[i]);
        char.style.animationDelay = Math.min(i * 2, 24) + "ms";
        run.appendChild(char);
      }
      ctx.md.insertBefore(run, ctx.md.lastChild);
      if (run.lastChild) {
        run.lastChild.addEventListener("animationend", function () {
          if (run.parentNode) {
            run.parentNode.replaceChild(document.createTextNode(run.textContent), run);
          }
        });
      }
    });
  }
  function finishStream(stats, stopped, errMsg, messageId) {
    var ctx = streamCtx;
    if (!ctx || ctx.finished) { return; }
    ctx.finished = true;
    if (es) { try { es.close(); } catch (e) {} es = null; }
    if (ctx.liveTimer) { window.clearInterval(ctx.liveTimer); ctx.liveTimer = null; }
    if (ctx.paintFrame) { window.cancelAnimationFrame(ctx.paintFrame); ctx.paintFrame = null; }
    ctx.pendingContent = "";
    if (errMsg) { ctx.err.textContent = errMsg; ctx.err.style.display = ""; }
    ctx.status.style.display = "none";
    setThinkingShimmer(ctx.status, false);
    setThinkingShimmer(ctx.reason.label, false);
    stopThinkingShimmer(ctx.wrap);
    ctx.md.className = "md";
    ctx.md.innerHTML = PiMD.render(ctx.content);
    bindCodeCopies(ctx.md);
    if (ctx.reasoning) {
      ctx.reason.label.textContent = "Denkprozess";
      if (!ctx.reason.userToggled) { ctx.reason.setExpanded(false); }
    } else { ctx.reason.node.style.display = "none"; }
    ctx.foot.style.display = "";
    var copy = el("button", "copybtn");
    copy.type = "button";
    copy.innerHTML = ICONS.copy + "<span>Kopieren</span>";
    var content = ctx.content;
    copy.onclick = function () { copyText(content, copy); };
    ctx.foot.appendChild(copy);
    appendFeedbackControls(ctx.foot, messageId, currentChat, null, ctx.content);
    appendSourceArtifactControls(ctx.foot, ctx.sources, currentChat, messageId);
    if (content && !errMsg) { appendOfficeButtons(ctx.foot, content); }
    if (ctx.toolMode === "travel_mode" && content && !errMsg) {
      xhr("POST", "/api/artifacts", {
        chat_id: currentChat,
        title: "Reiseplan",
        type: "document",
        summary: "Aus dem Reiseplan-Modus erstellt",
        metadata: { entry: "reiseplan.md", kind: "travel_plan" },
        files: [{ path: "reiseplan.md", content: content }]
      }, function (travelErr) {
        if (!travelErr) {
          var notice = el("span", "stats", "Als Reiseplan-Artefakt gespeichert");
          ctx.foot.appendChild(notice);
        }
      });
    }
    if (stats && stats.tps > 0) {
      var ratePrefix = stats.exact === false ? "\u2248 " : "\u00d8 ";
      ctx.foot.appendChild(el("span", "stats", ratePrefix + PiMD.fmtRate(stats.tps) + " tok/s"));
    }
    if (!ctx.content && !ctx.reasoning && ctx.err.style.display === "none") {
      ctx.md.innerHTML = '<p class="muted">' + (stopped ? "(Gestoppt.)" : "(Keine Antwort erhalten.)") + "</p>";
    }
    $("liveStats").style.visibility = "hidden";
    $("liveStats").textContent = "";
    streaming = false;
    $("attachBtn").disabled = false;
    streamCtx = null;
    setSendIcon(false);
    if (isNearBottom()) { scrollBottom(); }
    loadChats();
  }
  function handleEvent(d) {
    var ctx = streamCtx;
    if (!ctx || ctx.finished) { return; }
    if (d.type === "agent_state") {
      ctx.status.textContent = d.state === "COMPLETED"
        ? "Agent abgeschlossen"
        : d.state === "FAILED"
          ? "Agent fehlgeschlagen"
          : "Agent: " + d.state;
      ctx.status.style.display = "";
      setThinkingShimmer(ctx.status, d.state !== "COMPLETED" &&
        d.state !== "FAILED");
      return;
    }
    if (d.type === "agent_status") {
      ctx.status.textContent = d.text;
      ctx.status.style.display = "";
      setThinkingShimmer(ctx.status, true);
      return;
    }
    if (d.type === "status") {
      ctx.status.textContent = d.text;
      setThinkingShimmer(ctx.status, !!d.text);
      return;
    }
    if (d.type === "sources") { ctx.sources = Array.isArray(d.sources) ? d.sources : []; return; }
    if (d.type === "delta") {
      var near = isNearBottom();
      if (d.r) {
        ctx.reasoning += d.r;
        ctx.reason.node.style.display = "";
        ctx.reason.body.textContent = ctx.reasoning;
        ctx.reason.label.textContent = "Denkt nach \u2026";
        setThinkingShimmer(ctx.status, false);
        setThinkingShimmer(ctx.reason.label, true);
        if (!ctx.reason.userToggled) { ctx.reason.setExpanded(true); }
        ctx.reason.body.scrollTop = ctx.reason.body.scrollHeight;
      }
      if (d.c) {
        ctx.content += d.c;
        ctx.pendingContent += d.c;
        scheduleStreamPaint(ctx);
        if (!ctx.contentStarted) {
          ctx.contentStarted = true;
          setThinkingShimmer(ctx.status, false);
          setThinkingShimmer(ctx.reason.label, false);
          if (!ctx.reason.userToggled) { ctx.reason.setExpanded(false); }
        }
      }
      if (d.r || d.c) {
        if (!ctx.t0) { ctx.t0 = Date.now(); ctx.status.style.display = "none"; }
        ctx.deltaTimes.push(ctx.tLast);
        ctx.tLast = Date.now();
        scheduleLive(ctx);
      }
      if (near) { scrollBottom(); }
      return;
    }
    if (d.type === "done") { finishStream(d.stats, d.stopped, null, d.message_id); return; }
    if (d.type === "error") { finishStream(liveStats(ctx), false, d.message); return; }
  }
  function openES(sid) {
    es = new EventSource("/api/stream?id=" + encodeURIComponent(sid));
    es.onmessage = function (ev) {
      var d = null;
      try { d = JSON.parse(ev.data); } catch (e) { return; }
      handleEvent(d);
    };
    es.onerror = function () {
      if (streamCtx && !streamCtx.finished) {
        finishStream(liveStats(streamCtx), false, "Verbindung zum Server unterbrochen.");
      }
    };
  }
  function stopStream() {
    if (!streaming || !streamCtx) { return; }
    var ctx = streamCtx;
    xhr("POST", "/api/stop", { stream_id: ctx.streamId }, function () {});
    window.setTimeout(function () {
      if (streamCtx === ctx && !ctx.finished) { finishStream(liveStats(ctx), true, null); }
    }, 6000);
  }
  function send() {
    if (streaming) { return; }
    if (dictationSession) {
      stopDictation().then(send);
      return;
    }
    if (dictationStarting) {
      setDictationStatus("Mikrofon wird gerade freigegeben …");
      return;
    }
    var text = $("input").value.replace(/^\s+|\s+$/g, "");
    if (!text && !attachments.length) { return; }
    for (var imageIndex = 0; imageIndex < attachments.length; imageIndex++) {
      if (!attachments[imageIndex].data) {
        showErr("Bitte warte, bis alle Bilder geladen sind.");
        return;
      }
    }
    if (!modelId || !findModel(modelId)) {
      $("emptyState").style.display = "none";
      addErrorBubble("Die Modellliste wird noch live gepr\u00fcft. Bitte warte einen Moment und sende erneut.");
      return;
    }
    streaming = true;
    setSendIcon(true);
    $("attachBtn").disabled = true;
    var sentAttachments = attachments.slice();
    var imagePayload = [];
    var documentPayload = [];
    for (var i = 0; i < sentAttachments.length; i++) {
      if (sentAttachments[i].kind === "document") {
        documentPayload.push({
          name: sentAttachments[i].name,
          mime: sentAttachments[i].mime,
          data: sentAttachments[i].data
        });
      } else {
        imagePayload.push({
          name: sentAttachments[i].name,
          mime: sentAttachments[i].mime,
          data: sentAttachments[i].data
        });
      }
    }
    var payload = {
      chat_id: currentChat, text: text, model: modelId, thinking: effort.thinking,
      level: effort.level, images: imagePayload, documents: documentPayload,
      skill_ids: selectedSkillIds.slice(), creation_mode: creationMode,
      web_search: toolMode === "web_search",
      deep_research: toolMode === "deep_research",
      travel_mode: toolMode === "travel_mode",
      agent_mode: toolMode === "agent_mode"
    };
    var sentCreationMode = creationMode;
    var sentToolMode = toolMode;
    xhr("POST", "/api/chat/send", payload, function (err, data) {
      if (err) {
        streaming = false;
        setSendIcon(false);
        $("attachBtn").disabled = false;
        $("emptyState").style.display = "none";
        addErrorBubble(err);
        return;
      }
      currentChat = data.chat_id;
      if (data.model && data.model !== modelId && findModel(data.model)) {
        modelId = data.model;
        LS.set("pi_model", modelId);
        updateModelBtn();
        renderModelPanel();
      }
      $("emptyState").style.display = "none";
      addUserMsg(text || "Bitte analysiere die angehängten Bilder.",
        sentAttachments, sentCreationMode);
      $("input").value = "";
      autosize();
      clearAttachments();
      setCreationMode(null);
      setToolMode(null);
      var ctx = startAssistantStream(sentToolMode);
      ctx.streamId = data.stream_id;
      streamCtx = ctx;
      openES(data.stream_id);
      loadChats();
    }, 180000);
  }

  function setDictationStatus(text, state) {
    var status = $("dictationStatus");
    status.textContent = text || "";
    status.className = state ? "dictation-status " + state : "dictation-status";
  }
  function dictationRequest(path, method, body, contentType) {
    var headers = {};
    if (contentType) { headers["Content-Type"] = contentType; }
    return fetch(path, { method: method, headers: headers, body: body })
      .then(function (response) {
        return response.text().then(function (text) {
          var data = {};
          try { data = text ? JSON.parse(text) : {}; } catch (e) {}
          if (!response.ok) {
            throw new Error(data.error || ("Diktat-Anfrage fehlgeschlagen (HTTP " + response.status + ")."));
          }
          return data;
        });
      });
  }
  function downsampleDictationAudio(input, inputRate) {
    var ratio = inputRate / 16000;
    var outputLength = Math.floor(input.length / ratio);
    if (!outputLength) { return new Uint8Array(0); }
    var bytes = new Uint8Array(outputLength * 2);
    var view = new DataView(bytes.buffer);
    for (var i = 0; i < outputLength; i++) {
      var first = Math.floor(i * ratio);
      var last = Math.min(input.length, Math.max(first + 1, Math.floor((i + 1) * ratio)));
      var sum = 0;
      for (var j = first; j < last; j++) { sum += input[j]; }
      var sample = Math.max(-1, Math.min(1, sum / (last - first)));
      view.setInt16(i * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
    }
    return bytes;
  }
  function flushDictationAudio(session) {
    if (!session.pendingBytes || session.networkError) { return; }
    var bytes = new Uint8Array(session.pendingBytes), offset = 0;
    for (var i = 0; i < session.pendingAudio.length; i++) {
      bytes.set(session.pendingAudio[i], offset);
      offset += session.pendingAudio[i].length;
    }
    session.pendingAudio = [];
    session.pendingBytes = 0;
    session.audioSendChain = session.audioSendChain.then(function () {
      if (session.networkError) { return; }
      return dictationRequest(
        "/api/lern/dictation/audio/" + encodeURIComponent(session.id),
        "POST", bytes.buffer, "application/octet-stream"
      );
    }).catch(function (error) {
      session.networkError = error;
      setDictationStatus(error.message || "Audiodaten konnten nicht übertragen werden.", "error");
      if (!session.stopping) { window.setTimeout(stopDictation, 0); }
    });
  }
  function queueDictationAudio(session, bytes) {
    if (!bytes.length || session.stopping || session.networkError) { return; }
    session.pendingAudio.push(bytes);
    session.pendingBytes += bytes.length;
    if (session.pendingBytes >= 8000) { flushDictationAudio(session); }
  }
  function updateDictationPreview(session, state) {
    var text = [state.transcript, state.partial].filter(Boolean).join(" ").trim();
    $("dictationPreview").textContent = text
      ? "Live-Transkript: " + text
      : "Sprich jetzt – das Transkript erscheint hier.";
    if (state.error) {
      setDictationStatus(state.error, "error");
      if (!session.stopping) { window.setTimeout(stopDictation, 0); }
    } else if (session.stopping && !state.done) {
      setDictationStatus("Transkription wird abgeschlossen …");
    } else if (!session.stopping) {
      setDictationStatus("Diktat läuft · zum Beenden erneut auf das Mikrofon tippen.");
    }
  }
  function pollDictation(session) {
    if (session.polling || !dictationSession || dictationSession !== session) { return; }
    session.polling = true;
    dictationRequest(
      "/api/lern/dictation/state/" + encodeURIComponent(session.id), "GET"
    ).then(function (state) {
      updateDictationPreview(session, state);
    }).catch(function (error) {
      if (!session.stopping) {
        session.networkError = error;
        setDictationStatus(error.message || "Diktatstatus konnte nicht geladen werden.", "error");
        window.setTimeout(stopDictation, 0);
      }
    }).then(function () {
      session.polling = false;
    });
  }
  function waitForDictation(session) {
    var deadline = Date.now() + 20000;
    function check() {
      return dictationRequest(
        "/api/lern/dictation/state/" + encodeURIComponent(session.id), "GET"
      ).then(function (state) {
        updateDictationPreview(session, state);
        if (state.done) { return state; }
        if (Date.now() >= deadline) {
          throw new Error("Die Transkription dauert zu lange. Bitte versuche es erneut.");
        }
        return new Promise(function (resolve) {
          window.setTimeout(resolve, 300);
        }).then(check);
      });
    }
    return check();
  }
  function resetDictationButton() {
    var button = $("dictationBtn");
    button.classList.remove("recording");
    button.disabled = streaming || dictationStarting;
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", "Diktieren");
    button.title = "Diktieren";
  }
  function stopDictation() {
    var session = dictationSession;
    if (!session) { return Promise.resolve(); }
    if (session.stopPromise) { return session.stopPromise; }
    session.stopping = true;
    if (session.flushTimer) { window.clearInterval(session.flushTimer); }
    if (session.pollTimer) { window.clearInterval(session.pollTimer); }
    if (session.processor) {
      session.processor.onaudioprocess = null;
      try { session.processor.disconnect(); } catch (e) {}
    }
    if (session.source) {
      try { session.source.disconnect(); } catch (e) {}
    }
    if (session.silentGain) {
      try { session.silentGain.disconnect(); } catch (e) {}
    }
    if (session.stream) {
      session.stream.getTracks().forEach(function (track) { track.stop(); });
    }
    if (session.audioContext && session.audioContext.state !== "closed") {
      session.audioContext.close().catch(function () {});
    }
    flushDictationAudio(session);
    session.stopPromise = session.audioSendChain.then(function () {
      return dictationRequest(
        "/api/lern/dictation/stop/" + encodeURIComponent(session.id), "POST"
      );
    }).then(function () {
      return waitForDictation(session);
    }).then(function (state) {
      if (state.transcript) {
        if ($("input").value && !/\s$/.test($("input").value)) { $("input").value += "\n"; }
        $("input").value += state.transcript;
        autosize();
      }
      if (state.error) { setDictationStatus(state.error, "error"); }
      else if (state.transcript) { setDictationStatus("Diktat wurde in das Eingabefeld übernommen."); }
      else { setDictationStatus("Es wurde kein verständlicher Text erkannt.", "error"); }
    }).catch(function (error) {
      setDictationStatus(error.message || "Diktat konnte nicht abgeschlossen werden.", "error");
    }).then(function () {
      dictationSession = null;
      $("dictationPreview").textContent = "";
      resetDictationButton();
    });
    return session.stopPromise;
  }
  function startDictation() {
    if (streaming || dictationStarting || dictationSession) { return; }
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setDictationStatus("Der Browser blockiert das Mikrofon. Öffne diese Seite über HTTPS oder auf demselben Gerät über localhost.", "error");
      return;
    }
    var AudioContextType = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextType || !window.MediaStream) {
      setDictationStatus("Dein Browser unterstützt keine Audioaufnahme für das Diktat.", "error");
      return;
    }
    dictationStarting = true;
    $("dictationBtn").disabled = true;
    var stream = null;
    var sessionId = null;
    setDictationStatus("Mikrofon wird freigegeben …");
    navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    }).then(function (mediaStream) {
      stream = mediaStream;
      return dictationRequest("/api/lern/dictation/start", "POST");
    }).then(function (result) {
      sessionId = result.session_id;
      if (!sessionId) { throw new Error("Der Diktatserver hat keine Sitzungs-ID zurückgegeben."); }
      var audioContext = new AudioContextType();
      var processor = audioContext.createScriptProcessor(4096, 1, 1);
      var source = audioContext.createMediaStreamSource(stream);
      var silentGain = audioContext.createGain();
      silentGain.gain.value = 0;
      var session = {
        id: sessionId, stream: stream, audioContext: audioContext, processor: processor,
        source: source, silentGain: silentGain, pendingAudio: [], pendingBytes: 0,
        audioSendChain: Promise.resolve(), polling: false, stopping: false,
        networkError: null, flushTimer: null, pollTimer: null, stopPromise: null
      };
      dictationSession = session;
      dictationStarting = false;
      processor.onaudioprocess = function (event) {
        if (!session.stopping) {
          queueDictationAudio(
            session,
            downsampleDictationAudio(event.inputBuffer.getChannelData(0), audioContext.sampleRate)
          );
        }
      };
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioContext.destination);
      var button = $("dictationBtn");
      button.classList.add("recording");
      button.disabled = false;
      button.setAttribute("aria-pressed", "true");
      button.setAttribute("aria-label", "Diktat beenden");
      button.title = "Diktat beenden";
      session.flushTimer = window.setInterval(function () { flushDictationAudio(session); }, 250);
      session.pollTimer = window.setInterval(function () { pollDictation(session); }, 500);
      return audioContext.resume();
    }).then(function () {
      if (dictationSession) { pollDictation(dictationSession); }
    }).catch(function (error) {
      dictationStarting = false;
      if (dictationSession) {
        stopDictation().then(function () {
          setDictationStatus(error.message || "Mikrofon konnte nicht gestartet werden.", "error");
        });
        return;
      }
      if (stream) { stream.getTracks().forEach(function (track) { track.stop(); }); }
      if (sessionId) {
        dictationRequest(
          "/api/lern/dictation/stop/" + encodeURIComponent(sessionId), "POST"
        ).catch(function () {});
      }
      resetDictationButton();
      setDictationStatus(error.message || "Mikrofon konnte nicht gestartet werden.", "error");
    });
  }

  /* Composer */
  function autosize() {
    var t = $("input");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 180) + "px";
  }
  function closePlusMenu(restoreFocus) {
    var menu = $("plusMenu");
    if (!menu) { return; }
    menu.hidden = true;
    $("composerPlusBtn").setAttribute("aria-expanded", "false");
    if (restoreFocus) { $("composerPlusBtn").focus(); }
  }
  function openPlusMenu() {
    var menu = $("plusMenu");
    var button = $("composerPlusBtn");
    if (!menu || streaming) { return; }
    var opening = menu.hidden;
    $("modelPanel").style.display = "none";
    $("effortPanel").style.display = "none";
    menu.hidden = !opening;
    button.setAttribute("aria-expanded", opening ? "true" : "false");
    if (opening) {
      var firstItem = menu.querySelector('[role="menuitem"],[role="menuitemradio"]');
      if (firstItem) { firstItem.focus(); }
    }
  }
  function setToolMode(mode) {
    toolMode = mode && toolModeLabels[mode] ? mode : null;
    var chip = $("toolModeChip");
    chip.hidden = !toolMode;
    $("toolModeName").textContent = toolMode ? toolModeLabels[toolMode] : "";
    var items = document.querySelectorAll(".tool-mode");
    for (var i = 0; i < items.length; i++) {
      items[i].setAttribute("aria-checked",
        items[i].getAttribute("data-tool-mode") === toolMode ? "true" : "false");
    }
  }
  function setCreationMode(mode) {
    creationMode = mode && creationModeLabels[mode] ? mode : null;
    var chip = $("creationModeChip");
    chip.hidden = !creationMode;
    $("creationModeName").textContent = creationMode
      ? creationModeLabels[creationMode] : "";
    var items = document.querySelectorAll(".plus-mode");
    for (var i = 0; i < items.length; i++) {
      items[i].setAttribute("aria-checked",
        items[i].getAttribute("data-creation-mode") === creationMode ? "true" : "false");
    }
  }
  function renderFileList() {
    var list = $("fileList");
    list.innerHTML = "";
    for (var i = 0; i < attachments.length; i++) {
      (function (attachment) {
        var chip = el("span", "file-chip");
        var label = el("span", "", attachment.name);
        label.title = attachment.name;
        chip.appendChild(label);
        var remove = el("button", "", "\u00d7");
        remove.type = "button";
        remove.setAttribute("aria-label", "Datei entfernen: " + attachment.name);
        remove.onclick = function () {
          var index = attachments.indexOf(attachment);
          if (index >= 0) { attachments.splice(index, 1); }
          renderFileList();
        };
        chip.appendChild(remove);
        list.appendChild(chip);
      })(attachments[i]);
    }
    $("attachHint").textContent = attachments.length
      ? attachments.length + (attachments.length === 1 ? " Datei ausgewählt" : " Dateien ausgewählt")
      : "Datei oder Bild anhängen";
  }
  function clearAttachments() {
    attachments = [];
    renderFileList();
  }
  function handleImageFiles(files) {
    if (streaming) { return; }
    var totalBytes = 0;
    for (var i = 0; i < attachments.length; i++) { totalBytes += attachments[i].size; }
    for (var j = 0; j < files.length; j++) {
      var file = files[j];
      var extension = String(file.name || "").toLowerCase().match(/(\.[^.]+)$/);
      extension = extension ? extension[1] : "";
      var imageMime = ["image/jpeg", "image/png", "image/webp"].indexOf(file.type) >= 0;
      var documentExtensions = [".pdf", ".docx", ".xlsx", ".pptx", ".txt", ".md", ".csv", ".json"];
      if (!imageMime && documentExtensions.indexOf(extension) < 0) {
        showErr(file.name + ": Dieses Dateiformat wird nicht unterstützt.");
        continue;
      }
      if (!file.size) {
        showErr(file.name + ": Die Datei ist leer.");
        continue;
      }
      var limit = imageMime ? maxAttachmentBytes : 50 * 1024 * 1024;
      if (totalBytes + file.size > limit) {
        showErr(imageMime
          ? "Bilder dürfen zusammen höchstens 16 MB groß sein."
          : "Eine Datei darf höchstens 50 MB groß sein.");
        continue;
      }
      totalBytes += file.size;
      var mime = file.type;
      if (!mime) {
        mime = extension === ".pdf" ? "application/pdf" :
          extension === ".docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" :
          extension === ".xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" :
          extension === ".pptx" ? "application/vnd.openxmlformats-officedocument.presentationml.presentation" :
          extension === ".md" ? "text/markdown" :
          extension === ".csv" ? "text/csv" :
          extension === ".json" ? "application/json" : "text/plain";
      }
      var attachment = {
        name: file.name, mime: mime, size: file.size, data: "",
        kind: imageMime ? "image" : "document"
      };
      attachments.push(attachment);
      renderFileList();
      var reader = new FileReader();
      reader.onload = (function (item, currentReader) {
        return function () {
          item.data = String(currentReader.result || "");
          renderFileList();
        };
      })(attachment, reader);
      reader.onerror = (function (item) {
        return function () {
          var index = attachments.indexOf(item);
          if (index >= 0) { attachments.splice(index, 1); }
          renderFileList();
          showErr("Bild konnte nicht gelesen werden: " + item.name);
        };
      })(attachment);
      try { reader.readAsDataURL(file); }
      catch (e) {
        attachments.pop();
        totalBytes -= file.size;
        renderFileList();
        showErr("Bild konnte nicht gelesen werden: " + file.name);
      }
    }
  }

  /* Auth */
  function setAuthMode(mode) {
    authMode = mode;
    $("tabLogin").className = mode === "login" ? "active" : "";
    $("tabRegister").className = mode === "register" ? "active" : "";
    $("authSubmit").textContent = mode === "login" ? "Anmelden" : "Registrieren";
    $("authPass").setAttribute("autocomplete", mode === "login" ? "current-password" : "new-password");
    $("authError").textContent = "";
  }
  function enterApp(user) {
    me = user;
    $("authView").style.display = "none";
    $("appView").style.display = "flex";
    $("appView").classList.toggle("sidebar-collapsed",
      window.innerWidth > 768 && LS.get("openchat_sidebar_collapsed") === "1");
    updateSidebarCollapseButton();
    $("userNameLabel").textContent = user.username;
    $("avatar").textContent = user.username.charAt(0).toUpperCase();
    updateGreeting();
    loadChats();
    loadModels(false);
    loadProfile();
    loadSkills();
    var initialChat = new URLSearchParams(window.location.search).get("chat");
    if (initialChat && /^\d+$/.test(initialChat)) { openChat(Number(initialChat)); }
  }
  function showAuth() {
    $("appView").style.display = "none";
    $("authView").style.display = "flex";
  }

  function init() {
    initTheme();
    buildEffortPanel();
    renderModelPanel();
    $("tabLogin").onclick = function () { setAuthMode("login"); };
    $("tabRegister").onclick = function () { setAuthMode("register"); };
    $("authForm").onsubmit = function (ev) {
      ev.preventDefault();
      var u = $("authUser").value.replace(/^\s+|\s+$/g, "");
      var p = $("authPass").value;
      if (!u) { $("authError").textContent = "Bitte einen Benutzernamen eingeben."; return; }
      if (!p) { $("authError").textContent = "Bitte ein Passwort eingeben (auch 1 Zeichen ist erlaubt)."; return; }
      $("authSubmit").disabled = true;
      xhr("POST", "/api/" + (authMode === "login" ? "login" : "register"), { username: u, password: p }, function (err) {
        $("authSubmit").disabled = false;
        if (err) { $("authError").textContent = err; return; }
        window.location.reload();
      });
    };
    $("newChatBtn").onclick = newChatView;
    $("sidebarCollapseBtn").onclick = toggleSidebarCollapsed;
    $("chatSearch").addEventListener("input", renderChatList);
    $("userName").onclick = editProfile;
    $("artifactBtn").onclick = openArtifacts;
    $("skillsBtn").onclick = importSkill;
    $("manageSkillsBtn").onclick = manageSkills;
    if ($("skillPickerBtn")) {
      $("skillPickerBtn").onclick = openSkillPicker;
    }
    $("skillClose").onclick = closeSkillPicker;
    $("skillDone").onclick = closeSkillPicker;
    $("skillSearch").addEventListener("input", renderSkillPicker);
    $("skillModal").onclick = function (event) {
      if (event.target === $("skillModal")) closeSkillPicker();
    };
    $("artifactClose").onclick = function () { $("artifactModal").hidden = true; };
    $("artifactModal").onclick = function (event) {
      if (event.target === $("artifactModal")) { $("artifactModal").hidden = true; }
    };
    $("logoutBtn").onclick = function () {
      xhr("POST", "/api/logout", {}, function () { window.location.reload(); });
    };
    $("menuBtn").onclick = openSidebar;
    $("sbClose").onclick = closeSidebar;
    $("backdrop").onclick = closeSidebar;
    $("bannerBtn").onclick = function () { loadModels(true); };
    $("modelBtn").onclick = function () {
      var p = $("modelPanel");
      if (p.style.display === "block") { p.style.display = "none"; return; }
      $("effortPanel").style.display = "none";
      renderModelPanel();
      placePanel(p, $("modelBtn"), false);
    };
    $("effortBtn").onclick = function () {
      var p = $("effortPanel");
      if (p.style.display === "block") { p.style.display = "none"; return; }
      $("modelPanel").style.display = "none";
      updateEffortUI();
      placePanel(p, $("effortBtn"), true);
    };
    $("composerPlusBtn").onclick = openPlusMenu;
    $("plusMenu").addEventListener("click", function (event) {
      var target = event.target;
      while (target && target !== $("plusMenu") && target.tagName !== "BUTTON") {
        target = target.parentNode;
      }
      if (!target || target === $("plusMenu")) { return; }
      if (target.id === "attachBtn") {
        closePlusMenu(false);
        return;
      }
      if (target.id === "skillPickerBtn") {
        closePlusMenu(false);
        return;
      }
      var toolModeValue = target.getAttribute("data-tool-mode");
      if (toolModeValue && toolModeLabels[toolModeValue]) {
        setToolMode(toolModeValue);
        closePlusMenu(false);
        $("input").focus();
        return;
      }
      var mode = target.getAttribute("data-creation-mode");
      if (mode && creationModeLabels[mode]) {
        setCreationMode(mode);
        closePlusMenu(false);
        $("input").focus();
      }
    });
    $("creationModeClear").onclick = function () {
      setCreationMode(null);
      $("input").focus();
    };
    $("toolModeClear").onclick = function () {
      setToolMode(null);
      $("input").focus();
    };
    $("plusMenu").addEventListener("keydown", function (event) {
      var key = event.key || event.keyCode;
      if (key === "Escape" || key === 27) {
        event.preventDefault();
        closePlusMenu(true);
        return;
      }
      if (key !== "ArrowDown" && key !== "ArrowUp" &&
          key !== "Home" && key !== "End" &&
          key !== 40 && key !== 38 && key !== 36 && key !== 35) {
        return;
      }
      var items = $("plusMenu").querySelectorAll('[role="menuitem"],[role="menuitemradio"]');
      if (!items.length) { return; }
      event.preventDefault();
      var current = 0;
      for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
        if (items[itemIndex] === document.activeElement) { current = itemIndex; break; }
      }
      if (key === "Home" || key === 36) { current = 0; }
      else if (key === "End" || key === 35) { current = items.length - 1; }
      else if (key === "ArrowDown" || key === 40) { current = (current + 1) % items.length; }
      else { current = (current + items.length - 1) % items.length; }
      items[current].focus();
    });
    document.addEventListener("click", function (ev) {
      var t = ev.target;
      var mp = $("modelPanel"), ep = $("effortPanel");
      if (mp.style.display === "block" && !mp.contains(t) && !$("modelBtn").contains(t)) { mp.style.display = "none"; }
      if (ep.style.display === "block" && !ep.contains(t) && !$("effortBtn").contains(t)) { ep.style.display = "none"; }
      if (!$("plusMenu").hidden &&
          !$("plusMenu").contains(t) && !$("composerPlusBtn").contains(t)) {
        closePlusMenu(false);
      }
    });
    document.addEventListener("keydown", function (ev) {
      if ((ev.key === "Escape" || ev.keyCode === 27) && !$("plusMenu").hidden) {
        closePlusMenu(true);
      }
    });
    $("sendBtn").onclick = function () { if (streaming) { stopStream(); } else { send(); } };
    $("dictationBtn").onclick = function () {
      if (dictationSession) { stopDictation(); }
      else if (!dictationStarting && !streaming) { startDictation(); }
    };
    $("attachBtn").onclick = function () { if (!streaming) { $("fileInput").click(); } };
    $("fileInput").onchange = function () {
      handleImageFiles(this.files || []);
      this.value = "";
    };
    var composer = $("composer");
    composer.addEventListener("dragover", function (ev) {
      ev.preventDefault();
      composer.classList.add("dragover");
    });
    composer.addEventListener("dragleave", function (ev) {
      if (!ev.relatedTarget || !composer.contains(ev.relatedTarget)) { composer.classList.remove("dragover"); }
    });
    composer.addEventListener("drop", function (ev) {
      ev.preventDefault();
      composer.classList.remove("dragover");
      if (ev.dataTransfer && ev.dataTransfer.files) { handleImageFiles(ev.dataTransfer.files); }
    });
    $("input").addEventListener("input", autosize);
    $("input").addEventListener("keydown", function (ev) {
      if (ev.keyCode === 13 && !ev.shiftKey) {
        ev.preventDefault();
        if (!streaming) { send(); }
      }
    });
    xhr("GET", "/api/me", null, function (err, data) {
      if (!err && data && data.user) { enterApp(data.user); }
      else { showAuth(); }
    });
  }
  try { init(); } catch (e) { showErr((e && e.message) ? e.message : String(e)); }
})();
