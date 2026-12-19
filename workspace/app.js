"use strict";

(function () {
  const state = {
    rows: [], totalRows: 0, columns: [], stats: null, filteredRows: [],
  };

  function setStatus(message, isError) {
    const status = document.getElementById("status");
    status.textContent = message;
    status.className = isError ? "status error" : "status";
  }

  async function api(path, options) {
    const response = await fetch(path, options);
    const data = await response.json().catch(() => ({ error: "Ungültige Serverantwort." }));
    if (!response.ok) {
      throw new Error(data.error || "Serverfehler.");
    }
    return data;
  }

  function renderStats(stats) {
    document.getElementById("stat-rows").textContent = stats.rows;
    document.getElementById("stat-columns").textContent = stats.columns;
    const container = document.getElementById("column-stats");
    container.innerHTML = "";
    for (const [column, values] of Object.entries(stats.columnStats)) {
      const row = document.createElement("div");
      row.className = "column-stat";
      const details = [
        `Typ: ${values.type}`,
        `Werte: ${values.values}`,
        `Fehlend: ${values.missing}`,
      ];
      if (values.mean !== undefined) {
        details.push(`Mittel: ${values.mean.toFixed(2)}`);
        details.push(`Median: ${values.median.toFixed(2)}`);
        details.push(`Min: ${values.min}`);
        details.push(`Max: ${values.max}`);
      }
      row.innerHTML = `<strong>${escapeHtml(column)}</strong><span>${escapeHtml(details.join(" · "))}</span>`;
      container.appendChild(row);
    }
  }

  function escapeHtml(value) {
    const element = document.createElement("div");
    element.textContent = value;
    return element.innerHTML;
  }

  function renderTable(rows) {
    const table = document.getElementById("data-table");
    table.innerHTML = "";
    if (!rows.length) {
      table.innerHTML = '<tr><td class="empty">Keine Daten entsprechen den Filtern.</td></tr>';
      return;
    }
    const columns = state.columns;
    const head = document.createElement("tr");
    for (const column of columns) {
      const cell = document.createElement("th");
      cell.textContent = column;
      head.appendChild(cell);
    }
    table.appendChild(head);
    for (const row of rows.slice(0, 100)) {
      const tr = document.createElement("tr");
      for (const column of columns) {
        const cell = document.createElement("td");
        cell.textContent = String(row[column] ?? "");
        tr.appendChild(cell);
      }
      table.appendChild(tr);
    }
  }

  async function applyFilters() {
    const filters = DataFilters.readFilterState();
    const result = await api("/api/filter", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(filters),
    });
    state.filteredRows = result.rows;
    renderTable(result.rows);
    document.getElementById("filtered-count").textContent =
      `${result.count} von ${state.totalRows} Datensätzen`;
    await updateCharts();
  }

  async function updateCharts() {
    const column = document.getElementById("chart-column").value;
    const operation = document.getElementById("aggregation-select").value;
    const chartType = document.getElementById("chart-type").value;
    if (!column) {
      return;
    }
    const result = await api("/api/aggregate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        column,
        operation,
        groupBy: document.getElementById("group-column").value,
        rows: state.filteredRows,
      }),
    });
    const labels = result.data.map((item) => item.label);
    const values = result.data.map((item) => item.value);
    DataVisualization.renderChart(
      "main-chart", chartType, labels, values,
      `${operation.toUpperCase()} · ${column}`,
    );
  }

  async function loadDataset(upload) {
    const form = new FormData();
    form.append("file", upload);
    const result = await api("/api/upload", { method: "POST", body: form });
    state.rows = result.preview;
    state.totalRows = result.rows;
    state.columns = result.columns;
    state.stats = result.stats;
    state.filteredRows = result.preview;
    DataFilters.populateColumns(document.getElementById("column-select"), result.columns);
    DataFilters.populateColumns(document.getElementById("chart-column"), result.columns);
    DataFilters.populateColumns(document.getElementById("group-column"), result.columns);
    document.getElementById("chart-column").value = result.columns[0] || "";
    document.getElementById("group-column").value = result.columns[0] || "";
    renderStats(result.stats);
    renderTable(result.preview);
    document.getElementById("filtered-count").textContent =
      `${result.rows} Datensätze geladen`;
    document.getElementById("dataset-name").textContent = result.filename;
    document.getElementById("workspace").hidden = false;
    await applyFilters();
  }

  document.getElementById("upload-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = document.getElementById("file-input").files[0];
    if (!file) {
      setStatus("Bitte eine CSV- oder JSON-Datei auswählen.", true);
      return;
    }
    try {
      setStatus("Datei wird verarbeitet…", false);
      await loadDataset(file);
      setStatus("Daten erfolgreich geladen.", false);
    } catch (error) {
      setStatus(error.message, true);
    }
  });

  document.getElementById("apply-filters").addEventListener("click", async () => {
    try {
      await applyFilters();
      setStatus("Filter angewendet.", false);
    } catch (error) {
      setStatus(error.message, true);
    }
  });

  document.getElementById("aggregation-select").addEventListener("change", updateCharts);
  document.getElementById("chart-column").addEventListener("change", updateCharts);
  document.getElementById("group-column").addEventListener("change", updateCharts);
  document.getElementById("chart-type").addEventListener("change", updateCharts);

  document.getElementById("export-csv").addEventListener("click", async () => {
    try {
      await DataExport.csv(state.filteredRows);
      setStatus("CSV-Export erstellt.", false);
    } catch (error) {
      setStatus(error.message, true);
    }
  });

  document.getElementById("export-pdf").addEventListener("click", async () => {
    try {
      await DataExport.pdf(state.filteredRows);
      setStatus("PDF-Export erstellt.", false);
    } catch (error) {
      setStatus(error.message, true);
    }
  });
})();
