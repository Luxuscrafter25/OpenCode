(function () {
  "use strict";
  window.onerror = function (msg, src, line) {
    showErr(String(msg) + " @ " + (line || 0));
    return false;
  };
  function showErr(text) {
    var box = document.getElementById("errbox");
    box.style.display = "block";
    var item = document.createElement("div");
    item.className = "erritem";
    item.appendChild(document.createTextNode("Fehler: " + text));
    var btn = document.createElement("button");
    btn.textContent = "\u00d7";
    btn.onclick = function () { box.removeChild(item); if (!box.childNodes.length) box.style.display = "none"; };
    item.appendChild(btn);
    box.appendChild(item);
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  var uploadedFiles = [];
  var streaming = false;
  var dictationSession = null;
  var dictationStarting = false;
  var currentChatId = null;
  var currentChatFormat = null;
  var currentChatTitle = "";
  var emptyStateHTML = $("emptyState").outerHTML;

  function setEmptyStateVisible(visible) {
    var emptyState = $("emptyState");
    if (!emptyState && visible) {
      $("chat").insertAdjacentHTML("afterbegin", emptyStateHTML);
      emptyState = $("emptyState");
    }
    if (emptyState) emptyState.style.display = visible ? "" : "none";
  }

  function showLoginRequired() {
    $("authText").textContent = "Bitte melde dich mit deinem Pi-Konto an, um Lernchats zu speichern.";
    var loginLink = $("loginLink");
    loginLink.href = "/";
    loginLink.style.display = "";
  }
  function apiRequest(method, path, payload, callback) {
    var request = new XMLHttpRequest();
    request.open(method, path, true);
    request.timeout = 20000;
    if (payload !== undefined) request.setRequestHeader("Content-Type", "application/json");
    request.onload = function () {
      var data = {};
      try { data = JSON.parse(request.responseText || "{}"); } catch (e) {}
      if (request.status === 401) showLoginRequired();
      callback(request.status >= 200 && request.status < 300 ? null :
        (data.error || "Anfrage fehlgeschlagen (HTTP " + request.status + ")."), data, request.status);
    };
    request.onerror = function () { callback("Verbindung zum Lernserver fehlgeschlagen.", null, 0); };
    request.ontimeout = function () { callback("Zeitüberschreitung beim Lernserver.", null, 0); };
    request.send(payload === undefined ? null : JSON.stringify(payload));
  }
  var me = null, profile = null;
  var skillCatalog = [], selectedSkillIds = [];
  function loadProfile() {
    apiRequest("GET", "/api/user/profile", undefined, function (error, data) {
      if (error || !data || !data.profile) return;
      profile = data.profile;
      $("authText").textContent = (profile.display_name || me.username) + " · Lernverläufe und Profil";
      $("profileBtnLabel").textContent = profile.display_name || me.username;
    });
  }
  function editProfile() {
    apiRequest("GET", "/api/user/profile", undefined, function (error, data) {
      if (error || !data || !data.profile) { setStatus(error || "Profil konnte nicht geladen werden.", "error"); return; }
      profile = data.profile;
      window.OpenChatUI.openProfileDialog(profile, function (values, dialog) {
        dialog.setBusy(true);
        apiRequest("POST", "/api/user/profile", values, function (saveError, saved) {
          dialog.setBusy(false);
          if (saveError) { dialog.setError(saveError); return; }
          profile = saved.profile;
          $("authText").textContent = (profile.display_name || me.username) + " · Lernverläufe und Profil";
          $("profileBtnLabel").textContent = profile.display_name || me.username;
          dialog.setStatus("Profil gespeichert.", "success");
          window.setTimeout(dialog.close, 650);
        });
      });
    });
  }
  function loadSkills() {
    if (!me) return;
    apiRequest("GET", "/api/user/skills?surface=learn", undefined, function (error, data) {
      if (error || !data) { setStatus(error || "Skills konnten nicht geladen werden.", "error"); return; }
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
    $("skillPickerLabel").textContent = "Skills · " + selectedSkillIds.length;
    button.setAttribute("aria-label", "Skills für diesen Chat: " + selectedSkillIds.length);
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
              setStatus("Die ausgewählten Skills dürfen zusammen höchstens 64 KB Anweisungen enthalten.", "error");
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
    if (!shown) list.appendChild(el("div", "sidebar-empty", skillCatalog.length
      ? "Keine passenden Skills gefunden." : "Für diesen Bereich sind keine Skills verfügbar."));
    updateSkillPickerButton();
  }
  function saveChatSkillSelection() {
    if (!currentChatId) return;
    var chatId = currentChatId;
    apiRequest("POST", "/api/lern/chats/" + encodeURIComponent(chatId) + "/skills",
      { skill_ids: selectedSkillIds.slice() }, function (error) {
        if (error) { setStatus(error, "error"); return; }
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
        apiRequest("POST", "/api/user/skills/import", {
          github_url: repo, skill_path: path || ""
        }, function (error, data) {
          if (error) {
            var choices = error.match(/Mehrere Skills gefunden\. Bitte einen Pfad auswählen: (.+)/);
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
            activeDialog.setError(error);
            return;
          }
          activeDialog.setBusy(false);
          var skillId = "user:" + data.skill.id;
          if (selectedSkillIds.indexOf(skillId) < 0) selectedSkillIds.push(skillId);
          loadSkills();
          closeSkillPicker();
          activeDialog.close();
          window.OpenChatUI.showNotice(data.message || "Skill importiert.");
        });
      }
      submit("", dialog);
    });
  }
  function saveLearningArtifact(chatId, messageId, title, kind, url, callback) {
    apiRequest("POST", "/api/user/artifacts", {
      surface: "learn", chat_id: chatId, message_id: messageId,
      title: title, kind: kind || "answer", url: url || ""
    }, function (error) {
      if (error) { setStatus(error, "error"); return; }
      if (callback) callback();
    });
  }
  function openArtifacts() {
    $("artifactModal").hidden = false;
    var list = $("artifactList");
    list.textContent = "Lade gespeicherte Antworten und Quellen …";
    apiRequest("GET", "/api/user/artifacts", undefined, function (error, data) {
      if (error) { list.textContent = error; return; }
      list.innerHTML = "";
      var items = (data && data.artifacts) || [];
      if (!items.length) { list.textContent = "Noch keine Artefakte. Speichere Antworten oder Quellen über „Merken“."; return; }
      for (var i = 0; i < items.length; i++) {
        (function (item) {
          var row = el("div", "artifact-row");
          var link = el("a", "", item.title || "Gespeichertes Ergebnis");
          link.href = item.url || ("/lernen?chat=" + encodeURIComponent(item.chat_id));
          if (item.url) { link.target = "_blank"; link.rel = "noopener noreferrer"; }
          link.appendChild(el("span", "artifact-sub", item.surface + " · " + item.kind));
          row.appendChild(link);
          var remove = el("button", "artifact-delete", "Löschen");
          remove.type = "button";
          remove.onclick = function () {
            apiRequest("DELETE", "/api/user/artifacts/" + item.id, undefined, function (deleteError) {
              if (deleteError) { setStatus(deleteError, "error"); return; }
              openArtifacts();
            });
          };
          row.appendChild(remove);
          list.appendChild(row);
        })(items[i]);
      }
    });
  }
  function addLearningFeedback(ctx, messageId, chatId, savedRating) {
    if (!messageId || !chatId) return;
    var controls = el("div", "learning-feedback");
    var choices = [[1, "👍"], [-1, "👎"]];
    for (var i = 0; i < choices.length; i++) {
      (function (rating, label) {
        var button = el("button", "", label);
        button.type = "button";
        if (savedRating === rating) button.classList.add("selected");
        button.title = "Bewertung wird nur bei aktivierter Personalisierung gespeichert";
        button.onclick = function () {
          if (!profile || !profile.personalization_enabled) {
            setStatus("Aktiviere die optionale Personalisierung zuerst über Profil.", "error");
            return;
          }
          apiRequest("POST", "/api/user/feedback", {
            surface: "learn", chat_id: chatId, message_id: messageId, rating: rating
          }, function (error) {
            if (error) { setStatus(error, "error"); return; }
            button.classList.add("selected");
            var siblings = controls.querySelectorAll("button");
            for (var j = 0; j < siblings.length; j++) if (siblings[j] !== button) siblings[j].classList.remove("selected");
          });
        };
        controls.appendChild(button);
      })(choices[i][0], choices[i][1]);
    }
    var save = el("button", "", "Antwort merken");
    save.type = "button";
    save.onclick = function () {
      saveLearningArtifact(chatId, messageId,
        ctx.artifactTitle || "Antwort in der Lern-KI",
        ctx.exportFormat ? ctx.exportFormat : "answer", "", function () {
        save.textContent = "Gespeichert";
      });
    };
    controls.appendChild(save);
    ctx.msg.appendChild(controls);
  }
  function renderChatList(chats) {
    var list = $("chatList");
    list.innerHTML = "";
    if (!chats.length) {
      list.appendChild(el("div", "sidebar-empty", "Noch keine gespeicherten Lernchats."));
      return;
    }
    for (var i = 0; i < chats.length; i++) {
      (function (chat) {
        var row = el("div", "learn-chat-item" + (Number(currentChatId) === Number(chat.id) ? " active" : ""));
        var title = chat.title || "Neuer Lernchat";
        var open = el("button", "learn-chat-open");
        open.type = "button";
        open.title = title;
        open.setAttribute("aria-label", title);
        open.appendChild(el("span", "learn-chat-icon", title.charAt(0).toUpperCase()));
        open.appendChild(el("span", "learn-chat-label", title));
        open.onclick = function () { openLearnChat(chat.id); };
        var remove = el("button", "learn-chat-delete", "×");
        remove.type = "button";
        remove.title = "Lernchat löschen";
        remove.setAttribute("aria-label", "Lernchat löschen: " + (chat.title || "Neuer Lernchat"));
        remove.onclick = function (event) {
          event.stopPropagation();
          window.OpenChatUI.confirm({
            title: "Lernchat löschen?",
            description: "„" + (chat.title || "Neuer Lernchat") + "“ wird dauerhaft gelöscht.",
            confirmLabel: "Lernchat löschen"
          }, function (dialog) {
            dialog.setBusy(true);
            apiRequest("DELETE", "/api/lern/chats/" + encodeURIComponent(chat.id), undefined, function (error) {
              dialog.setBusy(false);
              if (error) { dialog.setError(error); return; }
              dialog.close();
              if (Number(currentChatId) === Number(chat.id)) startNewChat();
              loadLearnChats();
            });
          });
        };
        row.appendChild(open);
        row.appendChild(remove);
        list.appendChild(row);
      })(chats[i]);
    }
  }
  function loadLearnChats() {
    apiRequest("GET", "/api/lern/chats", undefined, function (error, data) {
      if (error) {
        if (error.indexOf("Nicht angemeldet") >= 0) {
          $("chatList").innerHTML = "";
          $("chatList").appendChild(el("div", "sidebar-empty", "Anmelden, um Lernchats zu laden."));
        } else {
          $("chatList").innerHTML = "";
          $("chatList").appendChild(el("div", "sidebar-empty", error));
        }
        return;
      }
      renderChatList(data.chats || []);
    });
  }
  function closeMobileSidebar() {
    $("layout").classList.remove("sidebar-open");
    $("menuBtn").setAttribute("aria-expanded", "false");
  }
  function startNewChat() {
    if (streaming || dictationSession || dictationStarting) return;
    currentChatId = null;
    selectedSkillIds = [];
    renderSkillPicker();
    currentChatFormat = null;
    currentChatTitle = "";
    uploadedFiles = [];
    renderFileList();
    $("chat").innerHTML = emptyStateHTML;
    setEmptyStateVisible(true);
    setStatus("");
    closeMobileSidebar();
    loadLearnChats();
  }
  function openLearnChat(chatId) {
    if (streaming || dictationSession || dictationStarting) return;
    apiRequest("GET", "/api/lern/chats/" + encodeURIComponent(chatId), undefined, function (error, data) {
      if (error) { setStatus(error, "error"); return; }
      currentChatId = data.chat.id;
      setChatSkillSelection(data.chat.skill_ids);
      currentChatFormat = null;
      currentChatTitle = "";
      $("chat").innerHTML = emptyStateHTML;
      setEmptyStateVisible(true);
      uploadedFiles = [];
      renderFileList();
      var messages = data.messages || [];
      for (var i = 0; i < messages.length; i++) {
        var message = messages[i];
        var meta = message.meta || {};
        if (message.role === "user") {
          addUserMsg(meta.display || message.content || "");
        } else if (message.role === "assistant") {
          if (meta.export_format) {
            currentChatFormat = meta.export_format;
            currentChatTitle = meta.title || currentChatTitle;
          }
          var ctx = addAssistantMsg();
          ctx.chatId = currentChatId;
          ctx.messageId = message.id;
          ctx.artifactTitle = meta.title || currentChatTitle;
          ctx.exportFormat = meta.export_format || "";
          ctx.sourcePresentationMode = meta.presentation_mode === "restyle-existing";
          ctx.contentText = message.content || "";
          ctx.reasoningText = message.reasoning || "";
          if (ctx.reasoningText) {
            ctx.rBody.textContent = ctx.reasoningText;
            ctx.reason.style.display = "";
            ctx.rHead.textContent = "Nachgedacht";
            ctx.rHead.setAttribute("aria-label", "Nachdenken anzeigen oder ausblenden");
          }
          if (meta.export_format) {
            ctx.content.style.display = "none";
            addSavedDocumentCard(ctx, meta.title || "Lerndokument", meta.export_format, message.id);
          } else {
            ctx.content.innerHTML = renderMD(ctx.contentText);
          }
          addInternetSources(ctx, meta.sources, meta.search_errors);
          addLearningFeedback(ctx, message.id, currentChatId, message.feedback);
        }
      }
      closeMobileSidebar();
      setStatus("");
      loadLearnChats();
      $("chat").scrollTop = $("chat").scrollHeight;
    });
  }

  /* Theme */
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    $("iconSun").style.display = t === "dark" ? "" : "none";
    $("iconMoon").style.display = t === "dark" ? "none" : "";
  }
  (function () {
    var themeKey = "pi_theme";
    var paletteKey = "pi_palette";
    var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    function systemTheme() { return media && media.matches ? "dark" : "light"; }
    function storedTheme() {
      try {
        var stored = localStorage.getItem(themeKey);
        return stored === "dark" || stored === "light" ? stored : "";
      } catch (e) { return ""; }
    }
    var storedPalette = "";
    try { storedPalette = localStorage.getItem(paletteKey) || ""; } catch (e) {}
    document.documentElement.setAttribute(
      "data-palette",
      /^(midnight|rose|forest|warm)$/.test(storedPalette) ? storedPalette : "forest"
    );
    applyTheme(storedTheme() || systemTheme());
    $("themeBtn").onclick = function () {
      var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      try { localStorage.setItem(themeKey, next); } catch (e) {}
      applyTheme(next);
    };
    if (media) {
      var onSystemThemeChange = function () {
        if (!storedTheme()) applyTheme(systemTheme());
      };
      if (media.addEventListener) media.addEventListener("change", onSystemThemeChange);
      else if (media.addListener) media.addListener(onSystemThemeChange);
    }
    window.addEventListener("storage", function (event) {
      if (event.key === themeKey) applyTheme(storedTheme() || systemTheme());
    });
  })();

  /* Upload */
  var fileInput = $("fileInput");
  var composer = $("composer");
  $("attachBtn").addEventListener("click", function () {
    if (!streaming && !dictationSession && !dictationStarting) fileInput.click();
  });
  $("dictationBtn").addEventListener("click", function () {
    if (dictationSession) stopDictation();
    else if (!dictationStarting) startDictation();
  });
  composer.addEventListener("dragover", function (e) {
    e.preventDefault();
    composer.classList.add("dragover");
  });
  composer.addEventListener("dragleave", function (e) {
    if (!e.relatedTarget || !composer.contains(e.relatedTarget)) composer.classList.remove("dragover");
  });
  composer.addEventListener("drop", function (e) {
    e.preventDefault();
    composer.classList.remove("dragover");
    if (e.dataTransfer && e.dataTransfer.files) {
      handleFiles(e.dataTransfer.files);
    }
  });
  fileInput.addEventListener("change", function () { handleFiles(fileInput.files); fileInput.value = ""; });

  function handleFiles(fileList) {
    if (streaming || dictationSession) return;
    for (var i = 0; i < fileList.length; i++) {
      uploadedFiles.push(fileList[i]);
    }
    renderFileList();
  }
  function renderFileList() {
    var container = $("fileList");
    container.innerHTML = "";
    for (var i = 0; i < uploadedFiles.length; i++) {
      (function (idx) {
        var f = uploadedFiles[idx];
        var chip = el("span", "file-chip");
        var name = el("span", "", f.name);
        name.title = f.name;
        chip.appendChild(name);
        var del = document.createElement("button");
        del.type = "button";
        del.textContent = "\u00d7";
        del.setAttribute("aria-label", "Datei entfernen: " + f.name);
        del.onclick = function (ev) {
          ev.stopPropagation();
          uploadedFiles.splice(idx, 1);
          renderFileList();
        };
        chip.appendChild(del);
        container.appendChild(chip);
      })(i);
    }
    $("attachHint").textContent = uploadedFiles.length
      ? uploadedFiles.length + (uploadedFiles.length === 1 ? " Datei ausgewählt" : " Dateien ausgewählt")
      : "Dateien anhängen";
  }

  function dictationRequest(path, method, body, contentType) {
    var headers = {};
    if (contentType) headers["Content-Type"] = contentType;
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

  function downsampleAudio(input, inputRate) {
    var ratio = inputRate / 16000;
    var outputLength = Math.floor(input.length / ratio);
    if (!outputLength) return new Uint8Array(0);
    var bytes = new Uint8Array(outputLength * 2);
    var view = new DataView(bytes.buffer);
    for (var i = 0; i < outputLength; i++) {
      var first = Math.floor(i * ratio);
      var last = Math.min(input.length, Math.max(first + 1, Math.floor((i + 1) * ratio)));
      var sum = 0;
      for (var j = first; j < last; j++) sum += input[j];
      var sample = Math.max(-1, Math.min(1, sum / (last - first)));
      view.setInt16(i * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
    }
    return bytes;
  }

  function queueDictationAudio(session, bytes) {
    if (!bytes.length || session.stopping || session.networkError) return;
    session.pendingAudio.push(bytes);
    session.pendingBytes += bytes.length;
    if (session.pendingBytes >= 8000) flushDictationAudio(session);
  }

  function flushDictationAudio(session) {
    if (!session.pendingBytes || session.networkError) return;
    var bytes = new Uint8Array(session.pendingBytes), offset = 0;
    for (var i = 0; i < session.pendingAudio.length; i++) {
      bytes.set(session.pendingAudio[i], offset);
      offset += session.pendingAudio[i].length;
    }
    session.pendingAudio = [];
    session.pendingBytes = 0;
    session.audioSendChain = session.audioSendChain.then(function () {
      if (session.networkError) return;
      return dictationRequest(
        "/api/lern/dictation/audio/" + encodeURIComponent(session.id),
        "POST", bytes.buffer, "application/octet-stream"
      );
    }).catch(function (error) {
      session.networkError = error;
      setStatus(error.message || "Audiodaten konnten nicht übertragen werden.", "error");
      if (!session.stopping) window.setTimeout(stopDictation, 0);
    });
  }

  function updateDictationPreview(session, state) {
    var text = [state.transcript, state.partial].filter(Boolean).join(" ").trim();
    $("dictationPreview").textContent = text ? "Live-Transkript: " + text : "Sprich jetzt – das Transkript erscheint hier.";
    if (state.error) {
      setStatus(state.error, "error");
      if (!session.stopping) window.setTimeout(stopDictation, 0);
    } else if (session.stopping && !state.done) {
      setStatus("Transkription wird abgeschlossen …", "loading");
    } else if (!session.stopping) {
      setStatus("Diktat läuft · zum Beenden erneut auf das Mikrofon tippen.", "loading");
    }
  }

  function pollDictation(session) {
    if (session.polling || !dictationSession || dictationSession !== session) return;
    session.polling = true;
    dictationRequest(
      "/api/lern/dictation/state/" + encodeURIComponent(session.id),
      "GET"
    ).then(function (state) {
      updateDictationPreview(session, state);
    }).catch(function (error) {
      if (!session.stopping) {
        session.networkError = error;
        setStatus(error.message || "Diktatstatus konnte nicht geladen werden.", "error");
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
        "/api/lern/dictation/state/" + encodeURIComponent(session.id),
        "GET"
      ).then(function (state) {
        updateDictationPreview(session, state);
        if (state.done) return state;
        if (Date.now() >= deadline) {
          throw new Error("Die Transkription dauert zu lange. Bitte versuche es erneut.");
        }
        return new Promise(function (resolve) { window.setTimeout(resolve, 300); }).then(check);
      });
    }
    return check();
  }

  function resetDictationButton() {
    var button = $("dictationBtn");
    button.classList.remove("recording");
    button.disabled = streaming;
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", "Diktieren");
    button.title = "Diktieren";
  }

  function stopDictation() {
    var session = dictationSession;
    if (!session) return Promise.resolve();
    if (session.stopPromise) return session.stopPromise;
    session.stopping = true;
    if (session.flushTimer) window.clearInterval(session.flushTimer);
    if (session.pollTimer) window.clearInterval(session.pollTimer);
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
      var input = $("input");
      if (state.transcript) {
        if (input.value && !/\s$/.test(input.value)) input.value += "\n";
        input.value += state.transcript;
        input.style.height = "auto";
        input.style.height = Math.min(input.scrollHeight, 180) + "px";
      }
      if (state.error) setStatus(state.error, "error");
      else if (state.transcript) setStatus("Diktat wurde in das Eingabefeld übernommen.");
      else setStatus("Es wurde kein verständlicher Text erkannt.", "error");
    }).catch(function (error) {
      setStatus(error.message || "Diktat konnte nicht abgeschlossen werden.", "error");
    }).then(function () {
      dictationSession = null;
      $("dictationPreview").textContent = "";
      resetDictationButton();
    });
    return session.stopPromise;
  }

  function startDictation() {
    if (streaming || dictationStarting || dictationSession) return;
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("Dein Browser blockiert das Mikrofon über HTTP im LAN. Wenn der Browser auf demselben Gerät wie der Server läuft, öffne die Lernseite über localhost. Bei Zugriff von einem anderen Gerät ist HTTPS mit einem dort vertrauenswürdigen Zertifikat nötig.", "error");
      return;
    }
    var AudioContextType = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextType || !window.MediaStream) {
      setStatus("Dein Browser unterstützt keine Audioaufnahme für das Diktat.", "error");
      return;
    }
    dictationStarting = true;
    $("dictationBtn").disabled = true;
    var stream = null;
    var sessionId = null;
    setStatus("Mikrofon wird freigegeben …", "loading");
    navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    }).then(function (mediaStream) {
      stream = mediaStream;
      return dictationRequest("/api/lern/dictation/start", "POST");
    }).then(function (result) {
      sessionId = result.session_id;
      if (!sessionId) throw new Error("Der Diktatserver hat keine Sitzungs-ID zurückgegeben.");
      var audioContext = new AudioContextType();
      var processor = audioContext.createScriptProcessor(4096, 1, 1);
      var source = audioContext.createMediaStreamSource(stream);
      var silentGain = audioContext.createGain();
      silentGain.gain.value = 0;
      var session = {
        id: result.session_id,
        stream: stream,
        audioContext: audioContext,
        processor: processor,
        source: source,
        silentGain: silentGain,
        pendingAudio: [],
        pendingBytes: 0,
        audioSendChain: Promise.resolve(),
        polling: false,
        stopping: false,
        networkError: null,
        flushTimer: null,
        pollTimer: null,
        stopPromise: null
      };
      dictationSession = session;
      dictationStarting = false;
      processor.onaudioprocess = function (event) {
        if (!session.stopping) {
          queueDictationAudio(
            session,
            downsampleAudio(event.inputBuffer.getChannelData(0), audioContext.sampleRate)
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
      if (dictationSession) pollDictation(dictationSession);
    }).catch(function (error) {
      if (dictationSession) {
        stopDictation().then(function () {
          setStatus(error.message || "Mikrofon konnte nicht gestartet werden.", "error");
        });
      } else {
        dictationStarting = false;
        if (stream) stream.getTracks().forEach(function (track) { track.stop(); });
        if (sessionId) {
          dictationRequest(
            "/api/lern/dictation/stop/" + encodeURIComponent(sessionId), "POST"
          ).catch(function () {});
        }
        resetDictationButton();
        setStatus(error.message || "Mikrofon konnte nicht gestartet werden.", "error");
      }
    });
  }

  /* Markdown-Renderer (einfach, ES5) */
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function renderMD(src) {
    src = String(src || "").replace(/\r\n?/g, "\n");
    var lines = src.split("\n"), html = "", inCode = false, codeBuf = [], codeLang = "", para = [];
    function flushPara() {
      if (para.length) {
        var t = para.join("\n")
          .replace(/`([^`]+)`/g, "<code>$1</code>")
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
          .replace(/\n/g, "<br>");
        html += "<p>" + t + "</p>";
        para = [];
      }
    }
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var fm = ln.match(/^```(.*)$/);
      if (fm) {
        if (!inCode) { flushPara(); inCode = true; codeLang = fm[1].trim(); codeBuf = []; }
        else { inCode = false; html += "<pre><code>" + esc(codeBuf.join("\n")) + "</code></pre>"; }
        continue;
      }
      if (inCode) { codeBuf.push(ln); continue; }
      if (/^\s*$/.test(ln)) { flushPara(); continue; }
      var hm = ln.match(/^(#{1,6})\s+(.*)$/);
      if (hm) { flushPara(); html += "<h" + hm[1].length + ">" + hm[2] + "</h" + hm[1].length + ">"; continue; }
      if (/^\|.*\|$/.test(ln)) {
        flushPara();
        var rows = [ln]; var j = i + 1;
        while (j < lines.length && /^\|.*\|$/.test(lines[j])) { rows.push(lines[j]); j++; }
        i = j - 1;
        var tableHtml = "<table>";
        for (var r = 0; r < rows.length; r++) {
          var cells = rows[r].split("|").slice(1, -1);
          var tag = r === 0 ? "th" : "td";
          tableHtml += "<tr>";
          for (var c = 0; c < cells.length; c++) {
            tableHtml += "<" + tag + ">" + cells[c].trim() + "</" + tag + ">";
          }
          tableHtml += "</tr>";
        }
        tableHtml += "</table>";
        html += tableHtml;
        continue;
      }
      para.push(ln);
    }
    flushPara();
    if (inCode) { html += "<pre><code>" + esc(codeBuf.join("\n")) + "</code></pre>"; }
    return html;
  }

  /* Nachrichten */
  function addUserMsg(text) {
    var chat = $("chat");
    setEmptyStateVisible(false);
    var m = el("div", "msg user", text);
    chat.appendChild(m);
    chat.scrollTop = chat.scrollHeight;
  }
  function addAssistantMsg() {
    var chat = $("chat");
    setEmptyStateVisible(false);
    var m = el("div", "msg assistant");
    var reason = el("div", "reasoning");
    reason.style.display = "none";
    var rHead = el("div", "reasoning-head", "Denkt nach …");
    rHead.setAttribute("role", "button");
    rHead.setAttribute("tabindex", "0");
    rHead.setAttribute("aria-expanded", "false");
    var rBody = el("div", "reasoning-body");
    rBody.style.display = "none";
    reason.appendChild(rHead);
    reason.appendChild(rBody);
    function toggleReasoning() {
      var expanded = rBody.style.display === "none";
      rBody.style.display = expanded ? "" : "none";
      rHead.setAttribute("aria-expanded", String(expanded));
    }
    rHead.onclick = toggleReasoning;
    rHead.onkeydown = function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        toggleReasoning();
      }
    };
    m.appendChild(reason);
    var content = el("div");
    m.appendChild(content);
    chat.appendChild(m);
    chat.scrollTop = chat.scrollHeight;
    return { msg: m, reason: reason, rHead: rHead, rBody: rBody, content: content, reasoningText: "", contentText: "" };
  }
  function addInternetSources(ctx, sources, errors) {
    sources = Array.isArray(sources) ? sources : [];
    errors = Array.isArray(errors) ? errors : [];
    if (!sources.length && !errors.length) return;
    var details = el("details", "web-sources");
    var summary = document.createElement("summary");
    summary.appendChild(document.createTextNode("Internet-Quellen"));
    var count = el("span", "web-source-count", String(sources.length));
    summary.appendChild(count);
    details.appendChild(summary);
    var list = el("div", "web-source-list");
    for (var i = 0; i < sources.length; i++) {
      var source = sources[i] || {};
      var url;
      try { url = new URL(String(source.url || ""), window.location.href); } catch (e) { continue; }
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      var link = el("a", "web-source");
      link.href = url.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.appendChild(el("span", "web-source-title", source.title || url.hostname));
      var domain = source.domain || url.hostname;
      if (source.license) domain += " · " + source.license;
      link.appendChild(el("span", "web-source-domain", domain));
      var sourceRow = el("div", "web-source-row");
      sourceRow.appendChild(link);
      var saveSource = el("button", "web-source-save", "Merken");
      saveSource.type = "button";
      saveSource.disabled = !ctx.messageId;
      saveSource.onclick = (function (currentSource, currentUrl, button) {
        return function () {
          if (!ctx.chatId || !ctx.messageId) {
            setStatus("Die Antwort wird noch gespeichert. Bitte gleich erneut versuchen.", "error");
            return;
          }
          var artifactUrl = currentSource.kind === "image" && currentSource.image_url
            ? currentSource.image_url : currentUrl.href;
          var artifactKind = currentSource.kind === "image" ? "image" : "source";
          saveLearningArtifact(ctx.chatId, ctx.messageId,
            currentSource.title || currentUrl.hostname, artifactKind, artifactUrl, function () {
              button.textContent = "Gespeichert";
            });
        };
      })(source, url, saveSource);
      sourceRow.appendChild(saveSource);
      list.appendChild(sourceRow);
    }
    for (var j = 0; j < errors.length; j++) {
      list.appendChild(el("div", "web-source-error", errors[j]));
    }
    details.appendChild(list);
    ctx.msg.appendChild(details);
  }
  function setStatus(text, state) {
    var status = $("status");
    status.textContent = text || "";
    status.className = text ? (state || "") : "";
  }

  function requestedExportFormat(text) {
    var creationIntent = /\b(?:erst(?:elle|ellt|ellen)?|mach(?:e|en)?|schreib(?:e|en)?|generier(?:e|en)?|erzeug(?:e|en)?|bau(?:e|en)?|create|make)\b/i.test(text);
    if (!creationIntent) return "";
    if (/\bpdf\b/i.test(text)) return "pdf";
    if (/\b(?:word(?:[- ](?:dokument|datei))?|docx)\b/i.test(text)) return "docx";
    return /\b(?:power\s*point|pptx?|präsentation|praesentation|folien)\b/i.test(text) ? "pptx" : "";
  }
  function isPresentationRevisionPrompt(text) {
    return /\b(?:überarbeit(?:e|en)|bearbeit(?:e|en)|änder(?:e|n)|gestalt(?:e|en)|ergänz(?:e|en)|kürz(?:e|en)|erweiter(?:e|n)|design\w*|farb\w*|hintergrund|layout|animation\w*|übergang\w*|folie?n?|moderner|professioneller|übersichtlicher|besser)\b/i.test(text);
  }
  function documentTitle(text, format) {
    var title = String(text || "")
      .replace(/\b(?:erst(?:elle|ellt|ellen)?|mach(?:e|en)?|schreib(?:e|en)?|generier(?:e|en)?|erzeug(?:e|en)?|bau(?:e|en)?|create|make|bitte|mir|eine?|über|zum?|zur|thema|als|datei|pdf|word(?:[- ](?:dokument|datei))?|docx|power\s*point|pptx?|präsentation|praesentation|folien)\b/gi, " ")
      .replace(/über/gi, " ")
      .replace(/\s+/g, " ").trim();
    var prefix = format === "pdf" ? "PDF" : (format === "docx" ? "Word" : "PowerPoint");
    return title ? prefix + ": " + title.slice(0, 70) : (format === "pdf" ? "Lern-PDF" : (format === "docx" ? "Lern-Word-Dokument" : "Lern-Präsentation"));
  }
  function elapsedText(progress) {
    var totalSeconds = Math.floor((Date.now() - progress.startedAt) / 1000);
    var minutes = Math.floor(totalSeconds / 60);
    var seconds = totalSeconds % 60;
    return minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
  }
  function addDocumentProgress(ctx, title, format) {
    var label = format === "pdf" ? "PDF" : (format === "docx" ? "Word" : "PowerPoint");
    var card = el("div", "ppt-card");
    card.setAttribute("data-step", "0");
    var head = el("div", "ppt-head");
    var iconClass = format === "pdf" ? "pdf-file" : (format === "docx" ? "word-file" : "ppt-file");
    var iconText = format === "pdf" ? "PDF" : (format === "docx" ? "W" : "PPT");
    head.appendChild(el("div", "ppt-icon " + iconClass, iconText));
    var meta = el("div", "ppt-meta");
    meta.appendChild(el("div", "ppt-title", title));
    var state = el("div", "ppt-state", label + "-Datei wird erstellt · 0:00");
    meta.appendChild(state);
    head.appendChild(meta);
    card.appendChild(head);
    card.appendChild(el("div", "ppt-track")).appendChild(el("div", "ppt-fill"));
    var steps = el("div", "ppt-steps");
    var labels = format === "pdf"
      ? ["Inhalte werden erstellt", "PDF wird formatiert", "PDF-Datei wird erstellt"]
      : (format === "docx"
        ? ["Inhalte werden erstellt", "Word-Dokument wird formatiert", "Word-Datei wird erstellt"]
        : ["Inhalte werden erstellt", "Folien werden strukturiert", "PowerPoint-Datei wird erstellt"]);
    var stepNodes = [];
    for (var i = 0; i < labels.length; i++) {
      var step = el("div", "ppt-step");
      step.appendChild(el("span", "ppt-mark"));
      step.appendChild(el("span", "", labels[i]));
      steps.appendChild(step);
      stepNodes.push(step);
    }
    card.appendChild(steps);
    ctx.msg.appendChild(card);
    $("chat").scrollTop = $("chat").scrollHeight;
    var progress = {
      card: card, state: state, steps: stepNodes, format: format,
      label: label, startedAt: Date.now(), activeStep: 0, finished: false
    };
    progress.timer = setInterval(function () {
      if (!progress.finished) state.textContent = label + "-Datei wird erstellt · " + elapsedText(progress);
    }, 1000);
    return progress;
  }
  function updateDocumentProgress(progress, activeStep, complete, errorText) {
    if (!progress) return;
    progress.card.classList.remove("error");
    for (var i = 0; i < progress.steps.length; i++) {
      progress.steps[i].className = "ppt-step" + (i < activeStep || complete ? " done" : (i === activeStep ? " active" : ""));
    }
    progress.card.setAttribute("data-step", complete ? "done" : String(activeStep));
    progress.activeStep = activeStep;
    if (complete || errorText) {
      progress.finished = true;
      clearInterval(progress.timer);
    }
    if (errorText) {
      progress.card.classList.add("error");
      progress.state.textContent = errorText;
      progress.card.removeAttribute("data-step");
    }
  }
  function addSavedDocumentCard(ctx, title, format, messageId) {
    var progress = addDocumentProgress(ctx, title, format);
    ctx.exportMessageId = messageId || null;
    updateDocumentProgress(progress, 2, true);
    progress.state.textContent = "Fertig · Inhalt im Lernchat gespeichert";
    if (format === "pptx" && !ctx.sourcePresentationMode) addPptPreviewButton(progress, ctx, title);
    var button = el("button", "ppt-download",
      (format === "pdf" ? "PDF" : (format === "docx" ? "Word-Datei" : "PowerPoint")) + " erneut erstellen");
    button.type = "button";
    button.onclick = function () {
      if (progress.card.contains(button)) progress.card.removeChild(button);
      progress.startedAt = Date.now();
      progress.finished = false;
      progress.timer = setInterval(function () {
        if (!progress.finished) progress.state.textContent =
          progress.label + "-Datei wird erstellt · " + elapsedText(progress);
      }, 1000);
      exportDocument(ctx, progress, title, format);
    };
    progress.card.appendChild(button);
  }
  function addPptPreviewButton(progress, ctx, title) {
    if (ctx.sourcePresentationMode) return;
    var button = progress.card.querySelector(".ppt-preview-button");
    if (!button) {
      button = el("button", "ppt-download ppt-preview-button", "Präsentation ansehen");
      button.type = "button";
      progress.card.appendChild(button);
    }
    button.onclick = function () { openPptPreview(ctx.contentText, title); };
  }
  function parsePptPreviewSlides(content) {
    var lines = String(content || "").replace(/\r\n?/g, "\n").split("\n");
    var slides = [];
    var current = null;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var heading = line.match(/^(#{1,2})\s+(.*)$/);
      if (heading && (heading[1].length === 2 || /^Folie(?:\s+\d+)?\s*:/i.test(heading[2]))) {
        if (current) slides.push(current);
        current = {
          title: heading[2].replace(/^Folie(?:\s+\d+)?\s*:\s*/i, "").trim(),
          lines: []
        };
      } else if (current) {
        current.lines.push(line);
      }
    }
    if (current) slides.push(current);
    if (!slides.length) slides.push({ title: "Präsentation", lines: lines });
    for (var slideIndex = 0; slideIndex < slides.length; slideIndex++) {
      slides[slideIndex].body = slides[slideIndex].lines.filter(function (line) {
        return !/^\s*(?:\*\*\s*)?(?:Design|Layout|Theme|Bild|Notizen?|Sprechernotiz|Übergang|Uebergang)\s*:.*$/i.test(line);
      }).join("\n").trim();
      delete slides[slideIndex].lines;
    }
    return slides;
  }
  var pptPreviewSlides = [];
  var pptPreviewIndex = 0;
  function renderPptPreviewSlide() {
    if (!pptPreviewSlides.length) return;
    var slide = pptPreviewSlides[pptPreviewIndex];
    $("pptPreviewCount").textContent = "Folie " + (pptPreviewIndex + 1) + " von " + pptPreviewSlides.length + " · vereinfachte Browseransicht";
    $("pptPreviewPrevious").disabled = pptPreviewIndex === 0;
    $("pptPreviewNext").disabled = pptPreviewIndex >= pptPreviewSlides.length - 1;
    var preview = $("pptPreviewSlide");
    preview.innerHTML = "";
    preview.appendChild(el("div", "ppt-preview-kicker", "Lernpräsentation"));
    preview.appendChild(el("h2", "", slide.title || "Folie"));
    preview.appendChild(el("div", "ppt-preview-rule"));
    var body = el("div", "ppt-preview-content");
    body.innerHTML = renderMD(esc(slide.body || ""));
    preview.appendChild(body);
    preview.appendChild(el("div", "ppt-preview-footer", (pptPreviewIndex + 1 < 10 ? "0" : "") + (pptPreviewIndex + 1)));
  }
  function openPptPreview(content, title) {
    pptPreviewSlides = parsePptPreviewSlides(content);
    pptPreviewIndex = 0;
    $("pptPreviewTitle").textContent = title || "Folienvorschau";
    $("pptPreviewModal").hidden = false;
    renderPptPreviewSlide();
    $("pptPreviewClose").focus();
  }
  function closePptPreview() {
    $("pptPreviewModal").hidden = true;
  }
  $("pptPreviewPrevious").onclick = function () {
    if (pptPreviewIndex > 0) { pptPreviewIndex--; renderPptPreviewSlide(); }
  };
  $("pptPreviewNext").onclick = function () {
    if (pptPreviewIndex < pptPreviewSlides.length - 1) { pptPreviewIndex++; renderPptPreviewSlide(); }
  };
  $("pptPreviewClose").onclick = closePptPreview;
  $("pptPreviewModal").addEventListener("click", function (event) {
    if (event.target === this) closePptPreview();
  });
  document.addEventListener("keydown", function (event) {
    if ($("pptPreviewModal").hidden) return;
    if (event.key === "Escape") closePptPreview();
    else if (event.key === "ArrowLeft" && pptPreviewIndex > 0) {
      pptPreviewIndex--;
      renderPptPreviewSlide();
    } else if (event.key === "ArrowRight" && pptPreviewIndex < pptPreviewSlides.length - 1) {
      pptPreviewIndex++;
      renderPptPreviewSlide();
    }
  });
  function exportDocument(ctx, progress, title, format) {
    var label = format === "pdf" ? "PDF" : (format === "docx" ? "Word" : "PowerPoint");
    if (!ctx.contentText.trim()) {
      updateDocumentProgress(progress, 2, false, "Keine Antwort erhalten – " + label + " konnte nicht erstellt werden.");
      return;
    }
    updateDocumentProgress(progress, 2, false);
    progress.state.textContent = label + "-Datei wird erstellt · " + elapsedText(progress);
    setStatus(label + "-Datei wird erstellt …", "loading");
    var request = new XMLHttpRequest();
    request.open("POST", "/api/lern/export", true);
    request.responseType = "blob";
    request.timeout = 120000;
    request.onload = function () {
      if (request.status < 200 || request.status >= 300) {
        if (request.status === 401) showLoginRequired();
        var reader = new FileReader();
        reader.onload = function () {
          var message = label + "-Erstellung fehlgeschlagen (HTTP " + request.status + ").";
          try {
            var errorData = JSON.parse(reader.result);
            if (errorData.error) message = errorData.error;
          } catch (e) {}
          updateDocumentProgress(progress, 2, false, message);
          setStatus(message, "error");
        };
        reader.readAsText(request.response);
        return;
      }
      var url = URL.createObjectURL(request.response);
      if (format === "pptx" && !ctx.sourcePresentationMode) addPptPreviewButton(progress, ctx, title);
      var link = el("a", "ppt-download", label + " herunterladen");
      link.href = url;
      link.download = format === "pdf" ? "pi-lern.pdf" : (format === "docx" ? "pi-lern.docx" : "pi-lern-praesentation.pptx");
      progress.card.appendChild(link);
      updateDocumentProgress(progress, 2, true);
      var countHeader = format === "pdf" ? "X-Page-Count" : (format === "pptx" ? "X-Slide-Count" : null);
      var itemCount = countHeader ? request.getResponseHeader(countHeader) : null;
      var itemLabel = format === "pdf" ? (itemCount === "1" ? "Seite" : "Seiten") : (itemCount === "1" ? "Folie" : "Folien");
      progress.state.textContent = "Fertig" + (itemCount ? " · " + itemCount + " " + itemLabel : "") + " · " + elapsedText(progress);
      if (request.getResponseHeader("X-Presentation-Mode") === "restyled-existing") {
        progress.state.textContent = "Fertig · " + (itemCount || "Präsentation")
          + " Folien · Inhalte und editierbare Elemente erhalten";
      }
      setStatus("");
      $("chat").scrollTop = $("chat").scrollHeight;
    };
    request.onerror = function () {
      var message = "Verbindung beim " + label + "-Export fehlgeschlagen.";
      updateDocumentProgress(progress, 2, false, message);
      setStatus(message, "error");
    };
    request.ontimeout = function () {
      var message = "Zeitüberschreitung beim " + label + "-Export.";
      updateDocumentProgress(progress, 2, false, message);
      setStatus(message, "error");
    };
    var exportData = {
      format: format, title: title, content: ctx.contentText,
      chat_id: currentChatId, message_id: ctx.exportMessageId || null
    };
    request.send(JSON.stringify(exportData));
  }

  /* Senden */
  function send() {
    if (streaming || dictationSession || dictationStarting) return;
    var q = $("input").value.trim();
    if (!q && !uploadedFiles.length) return;
    if (!q) q = "Fasse die angehängten Unterlagen verständlich zusammen und erkläre die wichtigsten Punkte.";
    $("input").value = "";
    $("input").style.height = "auto";
    streaming = true;
    $("sendBtn").disabled = true;
    $("attachBtn").disabled = true;
    $("dictationBtn").disabled = true;
    var shownQuestion = q;
    if (uploadedFiles.length) {
      var names = [];
      for (var f = 0; f < uploadedFiles.length; f++) names.push(uploadedFiles[f].name);
      shownQuestion += "\n\nDateien: " + names.join(", ");
    }
    addUserMsg(shownQuestion);
    var ctx = addAssistantMsg();
    var explicitExportFormat = requestedExportFormat(q);
    var presentationRevision = !explicitExportFormat
      && currentChatFormat === "pptx"
      && isPresentationRevisionPrompt(q);
    var exportFormat = explicitExportFormat || (presentationRevision ? "pptx" : "");
    var exportTitle = exportFormat
      ? (presentationRevision && currentChatTitle
        ? currentChatTitle : documentTitle(q, exportFormat))
      : "";
    var exportProgress = exportFormat ? addDocumentProgress(ctx, exportTitle, exportFormat) : null;
    if (exportProgress) ctx.content.style.display = "none";
    setStatus("Verbinde mit dem Lernmodell …", "loading");

    var fd = new FormData();
    for (var i = 0; i < uploadedFiles.length; i++) {
      fd.append("file", uploadedFiles[i], uploadedFiles[i].name);
    }

    var uploadDone = function (fileRefs) {
      setStatus("Verbinde mit dem Lernmodell …", "loading");
      var xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/lern/ask", true);
      xhr.setRequestHeader("Content-Type", "application/json");
      xhr.timeout = 360000;
      var consumed = 0, pending = "", failed = false, done = false;
      function handleEvent(block) {
        var lines = block.split(/\r?\n/), dataLines = [];
        for (var i = 0; i < lines.length; i++) {
          if (lines[i].indexOf("data:") === 0) dataLines.push(lines[i].slice(5).replace(/^\s/, ""));
        }
        if (!dataLines.length) return;
        var jsonStr = dataLines.join("\n");
        if (jsonStr === "[DONE]") return;
        var obj;
        try { obj = JSON.parse(jsonStr); } catch (e) {
          failed = true;
          setStatus("Ungültige Antwort vom Lernserver erhalten.", "error");
          if (exportProgress) updateDocumentProgress(exportProgress, 0, false, "Ungültige Antwort vom Lernserver.");
          return;
        }
        if (!obj || typeof obj !== "object") {
          failed = true;
          setStatus("Ungültige Antwort vom Lernserver erhalten.", "error");
          if (exportProgress) updateDocumentProgress(exportProgress, 0, false, "Ungültige Antwort vom Lernserver.");
          return;
        }
        if (obj.type === "delta") {
          if (obj.r) {
            ctx.reasoningText += obj.r;
            ctx.rBody.textContent = ctx.reasoningText;
            ctx.reason.style.display = "";
          }
          if (obj.c) {
            ctx.contentText += obj.c;
            if (!exportProgress) ctx.content.innerHTML = renderMD(ctx.contentText);
            if (exportProgress && exportProgress.activeStep === 0) {
              updateDocumentProgress(exportProgress, 1, false);
              exportProgress.state.textContent = exportProgress.label + "-Inhalte werden strukturiert · " + elapsedText(exportProgress);
            }
          }
          if (obj.r || obj.c) {
            if (exportProgress) {
              setStatus(exportProgress.label + "-Datei wird erstellt · " + elapsedText(exportProgress), "loading");
            } else {
              setStatus("Antwort wird gestreamt …", "loading");
            }
          }
          $("chat").scrollTop = $("chat").scrollHeight;
        } else if (obj.type === "chat") {
          currentChatId = obj.chat_id;
          ctx.chatId = obj.chat_id;
          ctx.artifactTitle = obj.title || "";
          ctx.exportFormat = obj.format || "";
          ctx.sourcePresentationMode = obj.presentation_mode === "restyle-existing";
          if (obj.format) {
            currentChatFormat = obj.format;
            currentChatTitle = obj.title || currentChatTitle;
          }
          loadLearnChats();
        } else if (obj.type === "status") {
          if (exportProgress) {
            exportProgress.state.textContent =
              (obj.text || (exportProgress.label + "-Datei wird vorbereitet")) +
              " · " + elapsedText(exportProgress);
            setStatus(exportProgress.state.textContent, "loading");
          } else {
            setStatus(obj.text || "Antwort wird vorbereitet …", "loading");
          }
        } else if (obj.type === "sources") {
          addInternetSources(ctx, obj.sources, obj.errors);
        } else if (obj.type === "done") {
          done = true;
          ctx.exportMessageId = obj.message_id || null;
          ctx.messageId = obj.message_id || null;
          var sourceButtons = ctx.msg.querySelectorAll(".web-source-save");
          for (var sourceIndex = 0; sourceIndex < sourceButtons.length; sourceIndex++) {
            sourceButtons[sourceIndex].disabled = false;
          }
          addLearningFeedback(ctx, ctx.messageId, ctx.chatId || currentChatId);
          loadLearnChats();
        } else if (obj.type === "error") {
          failed = true;
          setStatus(obj.message || "Die Verbindung zum Modell ist fehlgeschlagen.", "error");
          if (exportProgress) updateDocumentProgress(exportProgress, 0, false, obj.message || "Dokument konnte nicht erstellt werden.");
        }
      }
      function consumeEvents(finalChunk) {
        var text = xhr.responseText.slice(consumed);
        consumed = xhr.responseText.length;
        pending += text;
        var events = pending.split(/\r?\n\r?\n/);
        pending = events.pop();
        for (var i = 0; i < events.length; i++) handleEvent(events[i]);
        if (finalChunk && pending.trim()) {
          handleEvent(pending);
          pending = "";
        }
      }
      xhr.onprogress = function () { consumeEvents(false); };
      xhr.onload = function () {
        if (xhr.status < 200 || xhr.status >= 300) {
          var message = "Lernanfrage fehlgeschlagen (HTTP " + xhr.status + ").";
          if (xhr.status === 401) showLoginRequired();
          try {
            var errorData = JSON.parse(xhr.responseText);
            if (errorData.error) message = errorData.error;
          } catch (e) {}
          setStatus(message, "error");
          if (exportProgress) updateDocumentProgress(exportProgress, 0, false, message);
          finish(true);
          return;
        }
        consumeEvents(true);
        if (!done && !failed) {
          var message = "Verbindung beendet, ohne Antwortdaten zu erhalten.";
          failed = true;
          setStatus(message, "error");
          if (exportProgress) updateDocumentProgress(exportProgress, 0, false, message);
        }
        finish(Boolean(failed || (done && exportFormat)));
        if (done && !failed && exportFormat) exportDocument(ctx, exportProgress, exportTitle, exportFormat);
      };
      xhr.onerror = function () {
        var message = "Verbindung zum Lernserver fehlgeschlagen.";
        setStatus(message, "error");
        if (exportProgress) updateDocumentProgress(exportProgress, 0, false, message);
        finish(true);
      };
      xhr.ontimeout = function () {
        var message = "Zeitüberschreitung beim Verbinden mit dem Lernmodell.";
        setStatus(message, "error");
        if (exportProgress) updateDocumentProgress(exportProgress, 0, false, message);
        finish(true);
      };
      xhr.send(JSON.stringify({
        question: q,
        files: fileRefs,
        chat_id: currentChatId,
        export_title: exportTitle || q,
        export_format: exportFormat,
        presentation_revision: presentationRevision,
        skill_ids: selectedSkillIds.slice()
      }));
    };

    if (uploadedFiles.length > 0) {
      var upXhr = new XMLHttpRequest();
      upXhr.open("POST", "/api/lern/upload", true);
      upXhr.timeout = 180000;
      setStatus("Lade " + uploadedFiles.length + (uploadedFiles.length === 1 ? " Datei hoch …" : " Dateien hoch …"), "loading");
      upXhr.upload.onprogress = function (event) {
        if (event.lengthComputable) {
          setStatus("Lade Dateien hoch: " + Math.round(event.loaded / event.total * 100) + "%", "loading");
        }
      };
      upXhr.onload = function () {
        if (upXhr.status < 200 || upXhr.status >= 300) {
          if (upXhr.status === 401) showLoginRequired();
          var message = "Datei-Upload fehlgeschlagen (HTTP " + upXhr.status + ").";
          try {
            var errorData = JSON.parse(upXhr.responseText);
            if (errorData.error) message = errorData.error;
          } catch (e) {}
          setStatus(message, "error");
          if (exportProgress) updateDocumentProgress(exportProgress, 0, false, message);
          finish(true);
          return;
        }
        var uploadData;
        try { uploadData = JSON.parse(upXhr.responseText); } catch (e) {
          var parseMessage = "Ungültige Antwort beim Datei-Upload.";
          setStatus(parseMessage, "error");
          if (exportProgress) updateDocumentProgress(exportProgress, 0, false, parseMessage);
          finish(true);
          return;
        }
        if (!uploadData || !Array.isArray(uploadData.files)) {
          var refsMessage = "Der Lernserver hat keine Dateiverweise zurückgegeben.";
          setStatus(refsMessage, "error");
          if (exportProgress) updateDocumentProgress(exportProgress, 0, false, refsMessage);
          finish(true);
          return;
        }
        uploadDone(uploadData.files);
      };
      upXhr.onerror = function () {
        var message = "Verbindung beim Datei-Upload fehlgeschlagen.";
        setStatus(message, "error");
        if (exportProgress) updateDocumentProgress(exportProgress, 0, false, message);
        finish(true);
      };
      upXhr.ontimeout = function () {
        var message = "Zeitüberschreitung beim Datei-Upload.";
        setStatus(message, "error");
        if (exportProgress) updateDocumentProgress(exportProgress, 0, false, message);
        finish(true);
      };
      upXhr.send(fd);
    } else {
      uploadDone([]);
    }

    function finish(keepStatus) {
      streaming = false;
      $("sendBtn").disabled = false;
      $("attachBtn").disabled = false;
      resetDictationButton();
      if (!keepStatus) setStatus("");
      if (ctx.reasoningText) {
        ctx.rHead.textContent = "Nachgedacht";
        ctx.rHead.setAttribute("aria-label", "Nachdenken anzeigen oder ausblenden");
      }
      if (!exportProgress && ctx.reasoningText && !ctx.contentText) {
        ctx.content.innerHTML = "<p class=\"muted\" style=\"color:var(--muted)\">(Keine Antwort erhalten.)</p>";
      }
    }
  }

  $("sendBtn").onclick = send;
  $("newChatBtn").onclick = startNewChat;
  $("menuBtn").onclick = function () {
    var open = $("layout").classList.toggle("sidebar-open");
    $("menuBtn").setAttribute("aria-expanded", String(open));
  };
  $("sidebarBackdrop").onclick = closeMobileSidebar;
  $("profileBtn").onclick = editProfile;
  $("skillsBtn").onclick = importSkill;
  $("skillPickerBtn").onclick = openSkillPicker;
  $("skillClose").onclick = closeSkillPicker;
  $("skillDone").onclick = closeSkillPicker;
  $("skillSearch").addEventListener("input", renderSkillPicker);
  $("skillModal").onclick = function (event) {
    if (event.target === $("skillModal")) closeSkillPicker();
  };
  $("artifactsBtn").onclick = openArtifacts;
  $("artifactClose").onclick = function () { $("artifactModal").hidden = true; };
  $("artifactModal").onclick = function (event) {
    if (event.target === $("artifactModal")) $("artifactModal").hidden = true;
  };
  apiRequest("GET", "/api/me", undefined, function (error, data) {
    if (error || !data || !data.user) return;
    me = data.user;
    loadProfile();
    loadSkills();
  });
  loadLearnChats();
  var initialChat = new URLSearchParams(window.location.search).get("chat");
  if (initialChat && /^\d+$/.test(initialChat)) openLearnChat(Number(initialChat));
  $("input").addEventListener("keydown", function (ev) {
    if (ev.keyCode === 13 && !ev.shiftKey) {
      ev.preventDefault();
      send();
    }
  });
  $("input").addEventListener("input", function () {
    this.style.height = "auto";
    this.style.height = Math.min(this.scrollHeight, 150) + "px";
  });
})();
