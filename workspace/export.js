"use strict";

(function () {
  async function download(endpoint, filename, rows) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rows }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: "Export fehlgeschlagen." }));
      throw new Error(error.error || "Export fehlgeschlagen.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  window.DataExport = {
    csv(rows) {
      return download("/api/export/csv", "openchat-data.csv", rows);
    },
    pdf(rows) {
      return download("/api/export/pdf", "openchat-data.pdf", rows);
    },
  };
})();
