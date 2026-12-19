"use strict";

(function () {
  const charts = {};

  function renderChart(canvasId, type, labels, values, title) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) {
      return;
    }
    if (charts[canvasId]) {
      charts[canvasId].destroy();
    }
    const colors = [
      "#4f8cff", "#34d399", "#f59e0b", "#fb7185", "#a78bfa",
      "#22d3ee", "#84cc16", "#f97316",
    ];
    charts[canvasId] = new Chart(canvas, {
      type,
      data: {
        labels,
        datasets: [{
          label: title,
          data: values,
          backgroundColor: type === "pie"
            ? labels.map((_label, index) => colors[index % colors.length])
            : "rgba(79, 140, 255, 0.25)",
          borderColor: type === "pie"
            ? "#0d1117"
            : "#4f8cff",
          borderWidth: type === "pie" ? 2 : 1,
          tension: 0.25,
          fill: type === "line",
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: type === "pie", labels: { color: "#cbd5e1" } },
          title: { display: true, text: title, color: "#f8fafc" },
        },
        scales: type === "pie" ? {} : {
          x: { ticks: { color: "#94a3b8" }, grid: { color: "#263241" } },
          y: { ticks: { color: "#94a3b8" }, grid: { color: "#263241" } },
        },
      },
    });
  }

  window.DataVisualization = { renderChart };
})();
