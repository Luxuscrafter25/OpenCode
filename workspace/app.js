"use strict";

(function () {
  const state = {
    rows: [],
    columns: [],
    filteredRows: [],
    page: 1,
    pageSize: 50,
    sortColumn: "",
    sortDirection: 1,
    chart: null,
  };

  const elements = {
    status: document.getElementById("status"),
    dropZone: document.getElementById("drop-zone"),
    fileInput: document.getElementById("file-input"),
    workspace: document.getElementById("workspace"),
    datasetName: document.getElementById("dataset-name"),
    metricRows: document.getElementById("metric-rows"),
    metricColumns: document.getElementById("metric-columns"),
    metricMissing: document.getElementById("metric-missing"),
    metricNumeric: document.getElementById("metric-numeric"),
    columnStats: document.getElementById("column-stats"),
    searchFilter: document.getElementById("search-filter"),
    columnFilter: document.getElementById("column-filter"),
    valueFilter: document.getElementById("value-filter"),
    minFilter: document.getElementById("min-filter"),
    maxFilter: document.getElementById("max-filter"),
    applyFilters: document.getElementById("apply-filters"),
    resetFilters: document.getElementById("reset-filters"),
    xAxis: document.getElementById("x-axis"),
    yAxis: document.getElementById("y-axis"),
    aggregation: document.getElementById("aggregation"),
    chartType: document.getElementById("chart-type"),
    chartCanvas: document.getElementById("chart"),
    saveChart: document.getElementById("save-chart"),
    table: document.getElementById("data-table"),
    tableCount: document.getElementById("table-count"),
    prevPage: document.getElementById("prev-page"),
    nextPage: document.getElementById("next-page"),
    pageLabel: document.getElementById("page-label"),
    exportCsv: document.getElementById("export-csv"),
    exportAnalysis: document.getElementById("export-analysis"),
  };

  function setStatus(message, isError) {
    elements.status.textContent = message;
    elements.status.className = isError ? "status error" : "status";
  }

  function isMissing(value) {
    return value === "" || value === null || value === undefined;
  }

  function cleanValue(value) {
    const trimmed = String(value).trim();
    if (trimmed === "") {
      return "";
    }
    if (/^-?(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) {
      const number = Number(trimmed);
      if (Number.isFinite(number)) {
        return number;
      }
    }
    if (/^(true|false)$/i.test(trimmed)) {
      return trimmed.toLowerCase() === "true";
    }
    return trimmed;
  }

  function detectDelimiter(text) {
    const firstLine = text.split(/\r?\n/, 1)[0];
    const candidates = [",", ";", "\t"];
    let best = ",";
    let bestCount = -1;
    for (const candidate of candidates) {
      let count = 0;
      let quoted = false;
      for (let index = 0; index < firstLine.length; index += 1) {
        const char = firstLine[index];
        if (char === "\"") {
          quoted = !quoted;
        } else if (!quoted && char === candidate) {
          count += 1;
        }
      }
      if (count > bestCount) {
        best = candidate;
        bestCount = count;
      }
    }
    return best;
  }

  function parseCsv(text) {
    const value = String(text || "").replace(/^\uFEFF/, "");
    if (!value.trim()) {
      throw new Error("Die CSV-Datei ist leer.");
    }
    const delimiter = detectDelimiter(value);
    const matrix = [];
    let row = [];
    let field = "";
    let quoted = false;

    for (let index = 0; index < value.length; index += 1) {
      const char = value[index];
      if (quoted) {
        if (char === "\"" && value[index + 1] === "\"") {
          field += "\"";
          index += 1;
        } else if (char === "\"") {
          quoted = false;
        } else {
          field += char;
        }
      } else if (char === "\"") {
        quoted = true;
      } else if (char === delimiter) {
        row.push(field);
        field = "";
      } else if (char === "\n" || char === "\r") {
        if (char === "\r" && value[index + 1] === "\n") {
          index += 1;
        }
        row.push(field);
        matrix.push(row);
        row = [];
        field = "";
      } else {
        field += char;
      }
    }

    if (quoted) {
      throw new Error("Die CSV-Datei enthält ein nicht geschlossenes Anführungszeichen.");
    }
    row.push(field);
    matrix.push(row);

    while (matrix.length && matrix[matrix.length - 1].every((item) => item === "")) {
      matrix.pop();
    }
    if (matrix.length < 2) {
      throw new Error("Die CSV-Datei enthält keine Datensätze.");
    }

    const headers = matrix[0].map((header, index) =>
      header.trim() || "Spalte " + (index + 1));
    const seen = new Map();
    const uniqueHeaders = headers.map((header) => {
      const count = seen.get(header) || 0;
      seen.set(header, count + 1);
      return count ? header + " (" + (count + 1) + ")" : header;
    });

    const rows = [];
    for (let rowIndex = 1; rowIndex < matrix.length; rowIndex += 1) {
      const values = matrix[rowIndex];
      if (values.every((item) => item === "")) {
        continue;
      }
      const record = {};
      uniqueHeaders.forEach((header, columnIndex) => {
        record[header] = cleanValue(values[columnIndex] || "");
      });
      rows.push(record);
    }
    if (!rows.length) {
      throw new Error("Die CSV-Datei enthält keine verwendbaren Datensätze.");
    }
    return { rows, columns: uniqueHeaders };
  }

  function inferType(values) {
    const present = values.filter((value) => !isMissing(value));
    if (!present.length) {
      return "leer";
    }
    if (present.every((value) => typeof value === "number" && Number.isFinite(value))) {
      return "number";
    }
    if (present.every((value) => typeof value === "boolean")) {
      return "boolean";
    }
    if (present.every((value) =>
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}(?:[Tt ].*)?$/.test(value))) {
      return "date";
    }
    return "string";
  }

  function numericValues(rows, column) {
    return rows
      .map((row) => row[column])
      .filter((value) => typeof value === "number" && Number.isFinite(value));
  }

  function median(values) {
    if (!values.length) {
      return null;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function calculateStats(rows) {
    const columnStats = {};
    let missing = 0;
    let numericColumns = 0;
    for (const column of state.columns) {
      const values = rows.map((row) => row[column]);
      const missingCount = values.filter(isMissing).length;
      missing += missingCount;
      const numbers = numericValues(rows, column);
      const entry = {
        type: inferType(values),
        values: values.length - missingCount,
        missing: missingCount,
        unique: new Set(values.filter((value) => !isMissing(value)).map(String)).size,
      };
      if (numbers.length) {
        numericColumns += 1;
        entry.mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
        entry.median = median(numbers);
        entry.min = Math.min(...numbers);
        entry.max = Math.max(...numbers);
        entry.count = numbers.length;
      }
      columnStats[column] = entry;
    }
    return {
      rows: rows.length,
      columns: state.columns.length,
      missing,
      numericColumns,
      columnStats,
    };
  }

  function escapeHtml(value) {
    const element = document.createElement("div");
    element.textContent = String(value);
    return element.innerHTML;
  }

  function renderStats(rows) {
    const stats = calculateStats(rows);
    elements.metricRows.textContent = stats.rows;
    elements.metricColumns.textContent = stats.columns;
    elements.metricMissing.textContent = stats.missing;
    elements.metricNumeric.textContent = stats.numericColumns;
    elements.columnStats.innerHTML = "";
    for (const [column, values] of Object.entries(stats.columnStats)) {
      const card = document.createElement("div");
      card.className = "column-stat";
      const details = [
        "Typ: " + values.type,
        "Werte: " + values.values,
        "Fehlend: " + values.missing,
        "Eindeutig: " + values.unique,
      ];
      if (values.mean !== undefined) {
        details.push("Mittel: " + values.mean.toFixed(2));
        details.push("Median: " + values.median.toFixed(2));
        details.push("Min: " + values.min);
        details.push("Max: " + values.max);
      }
      card.innerHTML =
        "<strong>" + escapeHtml(column) + "</strong>" +
        "<span>" + escapeHtml(details.join(" · ")) + "</span>";
      elements.columnStats.appendChild(card);
    }
  }

  function populateSelect(select, columns, includeAll) {
    select.innerHTML = "";
    if (includeAll) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "Alle Spalten";
      select.appendChild(option);
    }
    for (const column of columns) {
      const option = document.createElement("option");
      option.value = column;
      option.textContent = column;
      select.appendChild(option);
    }
  }

  function readFilterState() {
    return {
      search: elements.searchFilter.value.trim().toLowerCase(),
      column: elements.columnFilter.value,
      value: elements.valueFilter.value.trim().toLowerCase(),
      min: elements.minFilter.value === "" ? null : Number(elements.minFilter.value),
      max: elements.maxFilter.value === "" ? null : Number(elements.maxFilter.value),
    };
  }

  function applyFilters() {
    const filters = readFilterState();
    state.filteredRows = state.rows.filter((row) => {
      if (filters.search) {
        const found = state.columns.some((column) =>
          String(row[column] ?? "").toLowerCase().includes(filters.search));
        if (!found) {
          return false;
        }
      }
      if (filters.column && filters.value) {
        if (!String(row[filters.column] ?? "").toLowerCase().includes(filters.value)) {
          return false;
        }
      }
      if (filters.column && (filters.min !== null || filters.max !== null)) {
        const number = Number(row[filters.column]);
        if (!Number.isFinite(number)) {
          return false;
        }
        if (filters.min !== null && number < filters.min) {
          return false;
        }
        if (filters.max !== null && number > filters.max) {
          return false;
        }
      }
      return true;
    });
    state.page = 1;
    renderStats(state.filteredRows);
    renderTable();
    updateChart();
  }

  function sortRows(rows) {
    if (!state.sortColumn) {
      return rows;
    }
    return [...rows].sort((a, b) => {
      const left = a[state.sortColumn];
      const right = b[state.sortColumn];
      if (left === right) {
        return 0;
      }
      if (typeof left === "number" && typeof right === "number") {
        return (left - right) * state.sortDirection;
      }
      return String(left ?? "").localeCompare(String(right ?? ""), "de") *
        state.sortDirection;
    });
  }

  function renderTable() {
    const sorted = sortRows(state.filteredRows);
    const pageCount = Math.max(1, Math.ceil(sorted.length / state.pageSize));
    state.page = Math.min(state.page, pageCount);
    const start = (state.page - 1) * state.pageSize;
    const visible = sorted.slice(start, start + state.pageSize);
    elements.table.innerHTML = "";

    if (!visible.length) {
      elements.table.innerHTML =
        '<tr><td class="empty">Keine Daten entsprechen den Filtern.</td></tr>';
      elements.tableCount.textContent = "0 Datensätze";
      elements.pageLabel.textContent = "Seite 1 / 1";
      elements.prevPage.disabled = true;
      elements.nextPage.disabled = true;
      return;
    }

    const head = document.createElement("tr");
    for (const column of state.columns) {
      const cell = document.createElement("th");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = column;
      button.dataset.column = column;
      button.addEventListener("click", () => {
        if (state.sortColumn === column) {
          state.sortDirection *= -1;
        } else {
          state.sortColumn = column;
          state.sortDirection = 1;
        }
        renderTable();
      });
      cell.appendChild(button);
      head.appendChild(cell);
    }
    elements.table.appendChild(head);

    for (const row of visible) {
      const tr = document.createElement("tr");
      for (const column of state.columns) {
        const cell = document.createElement("td");
        cell.textContent = String(row[column] ?? "");
        tr.appendChild(cell);
      }
      elements.table.appendChild(tr);
    }

    elements.tableCount.textContent =
      state.filteredRows.length + " von " + state.rows.length + " Datensätzen";
    elements.pageLabel.textContent =
      "Seite " + state.page + " / " + pageCount;
    elements.prevPage.disabled = state.page <= 1;
    elements.nextPage.disabled = state.page >= pageCount;
  }

  function aggregate(rows, column, operation) {
    const groups = new Map();
    for (const row of rows) {
      const label = String(row[elements.xAxis.value] ?? "Unbekannt");
      if (!groups.has(label)) {
        groups.set(label, []);
      }
      groups.get(label).push(row[column]);
    }
    const labels = [];
    const values = [];
    for (const [label, items] of groups) {
      const present = items.filter((value) => !isMissing(value));
      let value;
      if (operation === "count") {
        value = present.length;
      } else {
        const numbers = present
          .map((item) => typeof item === "number" ? item : Number(item))
          .filter(Number.isFinite);
        if (!numbers.length) {
          value = null;
        } else if (operation === "sum") {
          value = numbers.reduce((sum, item) => sum + item, 0);
        } else if (operation === "avg") {
          value = numbers.reduce((sum, item) => sum + item, 0) / numbers.length;
        } else if (operation === "min") {
          value = Math.min(...numbers);
        } else {
          value = Math.max(...numbers);
        }
      }
      labels.push(label);
      values.push(value);
    }
    return { labels, values };
  }

  function updateChart() {
    if (!window.Chart) {
      setStatus("Chart.js konnte nicht geladen werden.", true);
      return;
    }
    const xColumn = elements.xAxis.value;
    const yColumn = elements.yAxis.value;
    if (!xColumn || !yColumn) {
      return;
    }
    const operation = elements.aggregation.value;
    const result = aggregate(state.filteredRows, yColumn, operation);
    if (state.chart) {
      state.chart.destroy();
    }
    const type = elements.chartType.value;
    const colors = [
      "#4f8cff", "#34d399", "#f59e0b", "#fb7185",
      "#a78bfa", "#22d3ee", "#84cc16", "#f97316",
    ];
    state.chart = new Chart(elements.chartCanvas, {
      type,
      data: {
        labels: result.labels,
        datasets: [{
          label: operation.toUpperCase() + " · " + yColumn,
          data: result.values,
          backgroundColor: type === "pie"
            ? result.labels.map((_label, index) => colors[index % colors.length])
            : "rgba(79, 140, 255, .25)",
          borderColor: type === "pie" ? "#0d1117" : "#4f8cff",
          borderWidth: type === "pie" ? 2 : 1,
          tension: .25,
          fill: type === "line",
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: type === "pie", labels: { color: "#cbd5e1" } },
          title: {
            display: true,
            text: operation.toUpperCase() + " · " + yColumn,
            color: "#f8fafc",
          },
        },
        scales: type === "pie" ? {} : {
          x: { ticks: { color: "#94a3b8" }, grid: { color: "#263241" } },
          y: { ticks: { color: "#94a3b8" }, grid: { color: "#263241" } },
        },
      },
    });
  }

  function toCsv(rows) {
    if (!rows.length) {
      return "";
    }
    const escape = (value) => {
      let text = String(value ?? "");
      if (/[",\r\n]/.test(text)) {
        text = '"' + text.replace(/"/g, '""') + '"';
      }
      return text;
    };
    const header = state.columns.map(escape).join(",");
    const body = rows.map((row) =>
      state.columns.map((column) => escape(row[column])).join(","));
    return [header, ...body].join("\r\n");
  }

  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function exportCsv() {
    if (!state.filteredRows.length) {
      setStatus("Keine Daten zum Exportieren.", true);
      return;
    }
    download("openchat-filtered.csv", toCsv(state.filteredRows), "text/csv;charset=utf-8");
    setStatus("Gefilterte CSV exportiert.", false);
  }

  function exportAnalysis() {
    if (!state.filteredRows.length) {
      setStatus("Keine Analyse zum Exportieren.", true);
      return;
    }
    const stats = calculateStats(state.filteredRows);
    const rows = Object.entries(stats.columnStats).map(([column, values]) => ({
      Spalte: column,
      Typ: values.type,
      Werte: values.values,
      Fehlend: values.missing,
      Mittelwert: values.mean ?? "",
      Median: values.median ?? "",
      Minimum: values.min ?? "",
      Maximum: values.max ?? "",
    }));
    const previousColumns = state.columns;
    state.columns = [
      "Spalte", "Typ", "Werte", "Fehlend",
      "Mittelwert", "Median", "Minimum", "Maximum",
    ];
    download("openchat-analysis.csv", toCsv(rows), "text/csv;charset=utf-8");
    state.columns = previousColumns;
    setStatus("Analyse exportiert.", false);
  }

  function saveChart() {
    if (!state.chart) {
      setStatus("Noch kein Diagramm vorhanden.", true);
      return;
    }
    elements.chartCanvas.toBlob((blob) => {
      if (!blob) {
        setStatus("Diagramm konnte nicht als PNG erstellt werden.", true);
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "openchat-chart.png";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setStatus("Diagramm als PNG gespeichert.", false);
    }, "image/png");
  }

  function loadDataset(file) {
    if (!file || !file.name.toLowerCase().endsWith(".csv")) {
      setStatus("Bitte eine CSV-Datei auswählen.", true);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setStatus("Die Datei konnte nicht gelesen werden.", true);
    reader.onload = () => {
      try {
        const parsed = parseCsv(reader.result);
        state.rows = parsed.rows;
        state.columns = parsed.columns;
        state.filteredRows = parsed.rows;
        state.page = 1;
        state.sortColumn = "";
        populateSelect(elements.columnFilter, parsed.columns, true);
        populateSelect(elements.xAxis, parsed.columns, false);
        populateSelect(elements.yAxis, parsed.columns, false);
        elements.datasetName.textContent = file.name;
        elements.workspace.hidden = false;
        renderStats(state.filteredRows);
        renderTable();
        updateChart();
        setStatus("CSV erfolgreich geladen.", false);
      } catch (error) {
        setStatus(error.message, true);
      }
    };
    reader.readAsText(file, "utf-8");
  }

  elements.fileInput.addEventListener("change", () => {
    loadDataset(elements.fileInput.files[0]);
  });

  ["dragenter", "dragover"].forEach((eventName) => {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.add("dragging");
    });
  });

  ["dragleave", "drop"].forEach((eventName) => {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.remove("dragging");
    });
  });

  elements.dropZone.addEventListener("drop", (event) => {
    loadDataset(event.dataTransfer.files[0]);
  });

  elements.applyFilters.addEventListener("click", applyFilters);
  elements.resetFilters.addEventListener("click", () => {
    elements.searchFilter.value = "";
    elements.columnFilter.value = "";
    elements.valueFilter.value = "";
    elements.minFilter.value = "";
    elements.maxFilter.value = "";
    applyFilters();
  });
  elements.searchFilter.addEventListener("input", applyFilters);
  elements.xAxis.addEventListener("change", updateChart);
  elements.yAxis.addEventListener("change", updateChart);
  elements.aggregation.addEventListener("change", updateChart);
  elements.chartType.addEventListener("change", updateChart);
  elements.prevPage.addEventListener("click", () => {
    state.page -= 1;
    renderTable();
  });
  elements.nextPage.addEventListener("click", () => {
    state.page += 1;
    renderTable();
  });
  elements.exportCsv.addEventListener("click", exportCsv);
  elements.exportAnalysis.addEventListener("click", exportAnalysis);
  elements.saveChart.addEventListener("click", saveChart);
})();
