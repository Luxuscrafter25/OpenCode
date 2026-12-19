"use strict";

const path = require("path");
const express = require("express");
const apiRouter = require("./routes/api");

const app = express();
const port = Number(process.env.PORT || 8001);

app.locals.dataset = null;
app.use(express.json({ limit: "10mb" }));
app.use("/api", apiRouter);

app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/style.css", (_req, res) => res.sendFile(path.join(__dirname, "style.css")));
app.get("/app.js", (_req, res) => res.sendFile(path.join(__dirname, "app.js")));
app.get("/visualization.js", (_req, res) =>
  res.sendFile(path.join(__dirname, "visualization.js")));
app.get("/filters.js", (_req, res) =>
  res.sendFile(path.join(__dirname, "filters.js")));
app.get("/export.js", (_req, res) =>
  res.sendFile(path.join(__dirname, "export.js")));
app.get("/vendor/chart.js", (_req, res) =>
  res.sendFile(path.join(path.dirname(require.resolve("chart.js")), "chart.umd.js")));

app.use((_req, res) => res.status(404).json({ error: "Unbekannter Endpunkt." }));

if (require.main === module) {
  app.listen(port, "0.0.0.0", () => {
    console.log(`Data-Analysis-Server läuft auf http://0.0.0.0:${port}`);
  });
}

module.exports = app;
