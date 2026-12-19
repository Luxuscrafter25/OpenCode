/* Agent Library interface; renders only project and deployment data returned by the server. */
(function () {
  "use strict";

  function $(id) { return document.getElementById(id); }
  function node(tag, className, text) {
    var item = document.createElement(tag);
    if (className) { item.className = className; }
    if (text !== undefined && text !== null) { item.textContent = String(text); }
    return item;
  }
  function button(label, className, handler) {
    var item = node("button", className || "agent-library-button", label);
    item.type = "button";
    item.onclick = handler;
    return item;
  }
  function option(label, value) {
    var item = node("option", "", label);
    item.value = value;
    return item;
  }
  function bytesLabel(value) {
    var size = Number(value) || 0;
    if (size < 1024) { return size + " B"; }
    if (size < 1024 * 1024) { return (size / 1024).toFixed(1).replace(".", ",") + " KB"; }
    return (size / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
  }
  function dateLabel(value) {
    var date = new Date((Number(value) || 0) * 1000);
    if (!value || isNaN(date.getTime())) { return "Zeitpunkt nicht verfügbar"; }
    return date.toLocaleString();
  }
  function statusLabel(value) {
    var labels = {
      draft: "Entwurf",
      in_progress: "In Arbeit",
      ready: "Bereit",
      stopped: "Gestoppt",
      error: "Fehler",
      publication_pending: "Veröffentlichung ausstehend"
    };
    return labels[value] || "Unbekannt";
  }
  function typeLabel(value) {
    var labels = {
      website: "Webseite",
      code_project: "Code-Projekt",
      data_analysis: "Datenanalyse",
      document: "Dokument",
      presentation: "Präsentation",
      spreadsheet: "Tabelle",
      diagram: "Diagramm",
      other: "Artefakt"
    };
    return labels[value] || "Projekt";
  }
  function setText(el, value) {
    el.textContent = value === undefined || value === null ? "" : String(value);
  }

  var app = null;
  var initialized = false;
  var timer = null;
  var state = {
    query: "",
    type: "",
    status: "",
    visibility: "",
    sort: "updated_at",
    archived: false,
    offset: 0,
    hasMore: false,
    loading: false
  };
  var pageSize = 30;

  function showError(message) {
    var error = $("agentLibraryError");
    setText(error, message || "");
    error.hidden = !message;
  }
  function notify(message, kind) {
    if (window.OpenChatUI && window.OpenChatUI.showNotice) {
      window.OpenChatUI.showNotice(message, kind || "");
    }
  }
  function request(method, url, data, callback) {
    app.request(method, url, data, callback);
  }
  function buildQuery(offset) {
    var values = {
      q: state.query,
      type: state.type,
      status: state.status,
      visibility: state.visibility,
      sort: state.sort,
      limit: pageSize,
      offset: offset,
      archived: state.archived ? "1" : "0"
    };
    var parts = [];
    var key;
    for (key in values) {
      if (Object.prototype.hasOwnProperty.call(values, key)) {
        parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(values[key]));
      }
    }
    return "/api/agent/library?" + parts.join("&");
  }
  function load(append) {
    if (!app || state.loading) { return; }
    var offset = append ? state.offset : 0;
    state.loading = true;
    $("agentLibraryMore").disabled = true;
    showError("");
    request("GET", buildQuery(offset), null, function (error, data) {
      state.loading = false;
      $("agentLibraryMore").disabled = false;
      if (error) {
        showError(error);
        if (!append) {
          renderProjects([]);
          $("agentLibraryMore").hidden = true;
          setText($("agentLibraryCount"), "");
        }
        return;
      }
      var projects = data && data.projects;
      if (!Array.isArray(projects)) {
        showError("Der Server hat keine gültige Projektliste zurückgegeben.");
        return;
      }
      state.hasMore = !!data.has_more;
      state.offset = offset + projects.length;
      renderProjects(projects, append);
      $("agentLibraryMore").hidden = !state.hasMore;
      setText($("agentLibraryCount"),
        state.offset + (state.hasMore ? "+" : "") +
        (state.offset === 1 ? " Projekt" : " Projekte"));
    });
  }
  function artifactFiles(artifact) {
    return Array.isArray(artifact.files) ? artifact.files : [];
  }
  function deploymentFor(project, artifact) {
    var list = Array.isArray(project.deployments) ? project.deployments : [];
    var i;
    for (i = 0; i < list.length; i++) {
      if (String(list[i].artifact_id) === String(artifact.id)) { return list[i]; }
    }
    return null;
  }
  function chooseEntrypoint(artifact, files) {
    var select = node("select", "agent-library-entrypoint");
    select.setAttribute("aria-label", "Website-Einstiegsdatei");
    var metadata = artifact.metadata || {};
    var preferred = metadata.entrypoint || metadata.entry || metadata.index || "index.html";
    var htmlFiles = [];
    var i;
    for (i = 0; i < files.length; i++) {
      if (/\.html?$/i.test(String(files[i].path || ""))) {
        htmlFiles.push(String(files[i].path));
      }
    }
    for (i = 0; i < htmlFiles.length; i++) {
      select.appendChild(option(htmlFiles[i], htmlFiles[i]));
    }
    if (htmlFiles.length) {
      var found = false;
      for (i = 0; i < htmlFiles.length; i++) {
        if (htmlFiles[i] === preferred) { found = true; break; }
      }
      select.value = found ? preferred : htmlFiles[0];
    }
    return select;
  }
  function deploymentUrl(deployment) {
    return window.location.origin + "/" + encodeURIComponent(deployment.deployment_uuid) + "/";
  }
  function performDeploymentAction(deployment, payload, label, onSuccess, onFailure) {
    var action = String(payload.action || "");
    var actionPayload = action === "stop" ? null : payload;
    request("POST", "/api/agent/deployments/" +
      encodeURIComponent(deployment.deployment_uuid) + "/" + encodeURIComponent(action),
      actionPayload, function (error) {
      if (error) {
        if (onFailure) { onFailure(error); }
        else { showError(error); }
        return;
      }
      notify(label || "Website aktualisiert.");
      if (onSuccess) { onSuccess(); }
      load(false);
    });
  }
  function confirmAction(title, description, label, callback) {
    if (window.OpenChatUI && window.OpenChatUI.confirm) {
      window.OpenChatUI.confirm({
        title: title,
        description: description,
        confirmLabel: label
      }, callback);
      return;
    }
    if (window.confirm(description)) { callback({ close: function () {} }); }
  }
  function copyUrl(url) {
    function done() { notify("Website-Adresse kopiert."); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () {
        showError("Die Website-Adresse konnte nicht in die Zwischenablage kopiert werden.");
      });
      return;
    }
    var field = node("textarea", "");
    field.value = url;
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    var copied = false;
    try { copied = document.execCommand("copy"); } catch (ignore) {}
    document.body.removeChild(field);
    if (copied) { done(); }
    else { showError("Die Website-Adresse konnte nicht in die Zwischenablage kopiert werden."); }
  }
  function publicVisibility(deployment, makePublic) {
    function update(dialog) {
      if (dialog && dialog.setBusy) { dialog.setBusy(true); }
      performDeploymentAction(deployment, {
        action: "visibility",
        visibility: makePublic ? "public" : "private",
        confirmed: !!makePublic
      }, makePublic ? "Website ist jetzt public." : "Website ist jetzt privat.",
      dialog ? function () {
        if (dialog.setBusy) { dialog.setBusy(false); }
        if (dialog.close) { dialog.close(); }
      } : null,
      dialog && dialog.setError ? function (error) {
        dialog.setBusy(false);
        dialog.setError(error);
      } : null);
    }
    if (!makePublic) { update(null); return; }
    confirmAction(
      "Website public schalten?",
      "Adresse: " + deploymentUrl(deployment) +
      "\nDie ausgewählte Website-Version ist anschließend ohne OpenChat-Anmeldung erreichbar, sofern die URL und dieser Host aus dem jeweiligen Netzwerk erreichbar sind. Der zugehörige Chat bleibt privat. Es werden keine Router- oder Firewallfreigaben eingerichtet.",
      "Public schalten",
      update
    );
  }
  function openDeployment(deployment) {
    var anchor = node("a", "agent-library-button agent-library-button-primary", "Website öffnen");
    anchor.href = deploymentUrl(deployment);
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    return anchor;
  }
  function renderDeployment(project, artifact, host) {
    var files = artifactFiles(artifact);
    var deployment = deploymentFor(project, artifact);
    var section = node("div", "agent-library-deployment");
    var heading = node("div", "agent-library-deployment-heading");
    heading.appendChild(node("span", "agent-library-deployment-label",
      deployment ? "Website · Version " + deployment.current_version : "Website noch nicht gestartet"));
    if (deployment) {
      heading.appendChild(node("span",
        "agent-library-status agent-library-status-" + deployment.status,
        deployment.status === "running" ? "Läuft" : "Gestoppt"));
      heading.appendChild(node("span", "agent-library-visibility",
        deployment.visibility === "public" ? "Public" : "Privat"));
    }
    section.appendChild(heading);
    var select = chooseEntrypoint(artifact, files);
    var controls = node("div", "agent-library-actions");
    if (files.some(function (file) { return /\.html?$/i.test(String(file.path || "")); })) {
      controls.appendChild(select);
    }
    if (!deployment) {
      controls.appendChild(button("Website starten", "agent-library-button agent-library-button-primary", function () {
        if (!select.value) {
          showError("Dieses Website-Artefakt enthält keine HTML-Einstiegsdatei.");
          return;
        }
        request("POST", "/api/agent/sessions/" + encodeURIComponent(project.agent_uuid) + "/deployments/start", {
          artifact_id: artifact.id,
          entrypoint: select.value
        }, function (error) {
          if (error) { showError(error); return; }
          notify("Website-Version wurde gestartet.");
          load(false);
        });
      }));
    } else {
      if (deployment.status === "running") {
        controls.appendChild(openDeployment(deployment));
        controls.appendChild(button("Adresse kopieren", "agent-library-button", function () {
          copyUrl(deploymentUrl(deployment));
        }));
        controls.appendChild(button("Stoppen", "agent-library-button", function () {
          performDeploymentAction(deployment, { action: "stop" }, "Website wurde gestoppt.");
        }));
      } else {
        controls.appendChild(button("Starten", "agent-library-button agent-library-button-primary", function () {
          request("POST", "/api/agent/sessions/" + encodeURIComponent(project.agent_uuid) + "/deployments/start", {
            artifact_id: artifact.id,
            entrypoint: deployment.entrypoint
          }, function (error) {
            if (error) { showError(error); return; }
            notify("Website wurde gestartet.");
            load(false);
          });
        }));
      }
      controls.appendChild(button("Neue Version veröffentlichen", "agent-library-button", function () {
        var entrypoint = select.value || deployment.entrypoint;
        performDeploymentAction(deployment, {
          action: "publish",
          entrypoint: entrypoint
        }, "Neue Website-Version wurde veröffentlicht.");
      }));
      controls.appendChild(button(deployment.visibility === "public" ? "Privat schalten" : "Public schalten",
        "agent-library-button", function () {
          publicVisibility(deployment, deployment.visibility !== "public");
        }));
      if (Array.isArray(deployment.versions) && deployment.versions.length > 1) {
        var versions = node("details", "agent-library-versions");
        var summary = node("summary", "", "Versionen und Rollback");
        var versionList = node("div", "agent-library-version-list");
        versions.appendChild(summary);
        versions.appendChild(versionList);
        deployment.versions.forEach(function (version) {
          var versionRow = node("div", "agent-library-version-row");
          var versionText = "Version " + version.version + " · Artefakt v" +
            version.artifact_version + " · " + dateLabel(version.created_at);
          versionRow.appendChild(node("span", "", versionText));
          if (Number(version.version) !== Number(deployment.current_version)) {
            versionRow.appendChild(button("Wiederherstellen", "agent-library-button", function () {
              confirmAction("Website-Version wiederherstellen?",
                "Version " + version.version + " wird als aktive Version geschaltet.",
                "Wiederherstellen", function (dialog) {
                  if (dialog && dialog.setBusy) { dialog.setBusy(true); }
                  performDeploymentAction(deployment, {
                    action: "rollback",
                    version: version.version
                  }, "Website-Version wurde wiederhergestellt.",
                  function () {
                    if (dialog && dialog.setBusy) { dialog.setBusy(false); }
                    if (dialog && dialog.close) { dialog.close(); }
                  },
                  function (error) {
                    if (dialog && dialog.setBusy) { dialog.setBusy(false); }
                    if (dialog && dialog.setError) { dialog.setError(error); }
                  });
                });
            }));
          }
          versionList.appendChild(versionRow);
        });
        section.appendChild(versions);
      }
      controls.appendChild(button("Deployment löschen", "agent-library-button agent-library-button-danger", function () {
        confirmAction("Deployment löschen?",
          "Die gespeicherten Deployment-Versionen und ihre URL werden entfernt. Das Agent-Projekt und das Artefakt bleiben erhalten.",
          "Deployment löschen", function (dialog) {
            if (dialog && dialog.setBusy) { dialog.setBusy(true); }
            request("DELETE", "/api/agent/deployments/" +
              encodeURIComponent(deployment.deployment_uuid), null, function (error) {
              if (error) {
                if (dialog && dialog.setBusy) { dialog.setBusy(false); }
                if (dialog && dialog.setError) { dialog.setError(error); }
                else { showError(error); }
                return;
              }
              notify("Deployment wurde gelöscht.");
              if (dialog && dialog.setBusy) { dialog.setBusy(false); }
              if (dialog && dialog.close) { dialog.close(); }
              load(false);
            });
          });
      }));
    }
    section.appendChild(controls);
    host.appendChild(section);
  }
  function renderArtifact(project, artifact, host) {
    var row = node("div", "agent-library-artifact");
    var main = node("div", "agent-library-artifact-main");
    var title = String(artifact.title || typeLabel(artifact.type));
    main.appendChild(node("span", "agent-library-artifact-title", title));
    main.appendChild(node("span", "agent-library-artifact-meta",
      typeLabel(artifact.type) + " · " +
      (Number(artifact.file_count) || 0) + " Dateien · Version " +
      (Number(artifact.current_version) || 1)));
    if (artifact.summary) {
      main.appendChild(node("span", "agent-library-artifact-summary", artifact.summary));
    }
    row.appendChild(main);
    var actions = node("div", "agent-library-actions");
    var download = node("a", "agent-library-button", "Artefakt herunterladen");
    download.href = "/api/artifacts/" + encodeURIComponent(artifact.id) + "/download";
    download.rel = "noopener";
    actions.appendChild(download);
    row.appendChild(actions);
    host.appendChild(row);
    if (artifact.type === "website") { renderDeployment(project, artifact, host); }
  }
  function renderProject(project) {
    var card = node("article", "agent-library-project");
    var header = node("div", "agent-library-project-header");
    var titleBlock = node("div", "agent-library-project-title-block");
    titleBlock.appendChild(node("h2", "", project.title || "Unbenanntes Agent-Projekt"));
    titleBlock.appendChild(node("p", "agent-library-project-description",
      project.description || "Noch keine Zusammenfassung verfügbar."));
    header.appendChild(titleBlock);
    var status = node("span", "agent-library-status agent-library-status-" + project.status,
      statusLabel(project.status));
    header.appendChild(status);
    card.appendChild(header);
    var metadata = node("div", "agent-library-project-meta");
    metadata.appendChild(node("span", "", typeLabel(project.project_type)));
    metadata.appendChild(node("span", "", project.artifact_count + " Artefakte"));
    metadata.appendChild(node("span", "", project.file_count + " Dateien"));
    metadata.appendChild(node("span", "", "Aktualisiert " + dateLabel(project.updated_at)));
    card.appendChild(metadata);
    var artifacts = Array.isArray(project.artifacts) ? project.artifacts : [];
    if (artifacts.length) {
      var artifactList = node("div", "agent-library-artifacts");
      artifacts.forEach(function (artifact) { renderArtifact(project, artifact, artifactList); });
      card.appendChild(artifactList);
    } else {
      card.appendChild(node("p", "agent-library-empty-artifacts",
        "Für dieses Projekt sind noch keine Artefakte gespeichert."));
    }
    var footer = node("div", "agent-library-project-footer");
    footer.appendChild(node("span", "agent-library-uuid",
      "Agent-ID · " + project.agent_uuid));
    footer.appendChild(button("Chat öffnen", "agent-library-button", function () {
      app.openChat(project.chat_id);
    }));
    if (state.archived) {
      footer.appendChild(button("Wiederherstellen", "agent-library-button", function () {
        request("POST", "/api/agent/sessions/" + encodeURIComponent(project.agent_uuid) + "/restore", {},
          function (error) {
            if (error) { showError(error); return; }
            notify("Agent-Projekt wurde wiederhergestellt.");
            load(false);
          });
      }));
    } else {
      footer.appendChild(button("Archivieren", "agent-library-button", function () {
        request("POST", "/api/agent/sessions/" + encodeURIComponent(project.agent_uuid) + "/archive", {},
          function (error) {
            if (error) { showError(error); return; }
            notify("Agent-Projekt wurde archiviert.");
            load(false);
          });
      }));
    }
    card.appendChild(footer);
    return card;
  }
  function renderProjects(projects, append) {
    var grid = $("agentLibraryGrid");
    if (!append) { grid.innerHTML = ""; }
    if (!projects.length && !append) {
      grid.appendChild(node("p", "agent-library-empty",
        state.archived ? "Keine archivierten Agent-Projekte gefunden." :
          "Noch keine Agent-Projekte vorhanden. Im Agent-Modus erstellte Projekte erscheinen hier."));
      return;
    }
    projects.forEach(function (project) { grid.appendChild(renderProject(project)); });
  }
  function readControls() {
    state.query = $("agentLibrarySearch").value.replace(/^\s+|\s+$/g, "");
    state.type = $("agentLibraryType").value;
    state.status = $("agentLibraryStatus").value;
    state.visibility = $("agentLibraryVisibility").value;
    state.sort = $("agentLibrarySort").value;
    state.offset = 0;
  }
  function open() {
    if (!app) { return; }
    app.setVisible(true);
    load(false);
  }
  function init(options) {
    if (initialized) { return; }
    app = options;
    initialized = true;
    $("agentLibrarySearch").addEventListener("input", function () {
      if (timer) { window.clearTimeout(timer); }
      timer = window.setTimeout(function () { readControls(); load(false); }, 220);
    });
    ["agentLibraryType", "agentLibraryStatus", "agentLibraryVisibility", "agentLibrarySort"]
      .forEach(function (id) {
        $(id).addEventListener("change", function () { readControls(); load(false); });
      });
    $("agentLibraryArchived").onclick = function () {
      state.archived = !state.archived;
      $("agentLibraryArchived").setAttribute("aria-pressed", state.archived ? "true" : "false");
      $("agentLibraryArchived").textContent = state.archived ? "Aktive Projekte anzeigen" : "Archiv anzeigen";
      readControls();
      load(false);
    };
    $("agentLibraryMore").onclick = function () { load(true); };
  }

  window.OpenChatAgentLibrary = {
    init: init,
    open: open
  };
})();
