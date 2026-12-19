"use strict";

const express = require("express");
const multer = require("multer");
const PDFDocument = require("pdfkit");
const { Parser } = require("json2csv");
const processor = require("../dataProcessor");

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
});

function dataset(req) {
  return req.app.locals.dataset;
}

function requireDataset(req, res) {
  const current = dataset(req);
  if (!current) {
    res.status(400).json({ error: "Zuerst eine CSV- oder JSON-Datei hochladen." });
    return null;
  }
  return current;
}

router.post("/upload", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "Keine Datei hochgeladen." });
    }
    const rows = await processor.parseDataFile(req.file.buffer, req.file.originalname);
    if (!rows.length) {
      return res.status(400).json({ error: "Die Datei enthält keine Datensätze." });
    }
    const current = {
      rows,
      columns: processor.columnsForRows(rows),
      filename: req.file.originalname,
      uploadedAt: new Date().toISOString(),
    };
    req.app.locals.dataset = current;
    res.json({
      ok: true,
      filename: current.filename,
      rows: rows.length,
      columns: current.columns,
      preview: rows.slice(0, 50),
      stats: processor.calculateStats(rows),
    });
  } catch (error) {
    res.status(400).json({ error: error.message || "Die Datei konnte nicht verarbeitet werden." });
  }
});

router.get("/preview", (req, res) => {
  const current = requireDataset(req, res);
  if (!current) {
    return;
  }
  res.json({
    filename: current.filename,
    rows: current.rows.length,
    columns: current.columns,
    preview: current.rows.slice(0, 50),
  });
});

router.get("/stats", (req, res) => {
  const current = requireDataset(req, res);
  if (!current) {
    return;
  }
  res.json(processor.calculateStats(current.rows));
});

router.post("/filter", (req, res) => {
  const current = requireDataset(req, res);
  if (!current) {
    return;
  }
  try {
    const rows = processor.filterRows(current.rows, req.body || {});
    res.json({
      rows,
      count: rows.length,
      columns: current.columns,
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post("/aggregate", (req, res) => {
  const current = requireDataset(req, res);
  if (!current) {
    return;
  }
  try {
    const rows = req.body && Array.isArray(req.body.rows)
      ? req.body.rows
      : current.rows;
    const data = processor.aggregateRows(rows, req.body || {});
    res.json({ data });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post("/export/csv", (req, res) => {
  const rows = req.body && Array.isArray(req.body.rows) ? req.body.rows : [];
  if (!rows.length) {
    return res.status(400).json({ error: "Keine Daten zum Exportieren." });
  }
  try {
    const parser = new Parser({ fields: processor.columnsForRows(rows) });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename=\"openchat-data.csv\"");
    res.send(parser.parse(rows));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post("/export/pdf", (req, res) => {
  const rows = req.body && Array.isArray(req.body.rows) ? req.body.rows : [];
  if (!rows.length) {
    return res.status(400).json({ error: "Keine Daten zum Exportieren." });
  }
  const columns = processor.columnsForRows(rows);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", "attachment; filename=\"openchat-data.pdf\"");
  const doc = new PDFDocument({ margin: 36, size: "A4", layout: "landscape" });
  doc.pipe(res);
  doc.fontSize(18).text("OpenChat Datenanalyse", { align: "left" });
  doc.moveDown(0.5);
  doc.fontSize(9).text(`${rows.length} Datensätze · ${columns.length} Spalten`);
  doc.moveDown();
  const limit = Math.min(rows.length, 1000);
  for (let index = 0; index < limit; index += 1) {
    const row = rows[index];
    doc.fontSize(8).fillColor("#111827").text(
      columns.map((column) => `${column}: ${String(row[column] ?? "")}`).join(" · "),
      { width: 760 },
    );
    doc.moveDown(0.25);
  }
  if (rows.length > limit) {
    doc.moveDown().text(`Weitere ${rows.length - limit} Datensätze wurden aus Platzgründen ausgelassen.`);
  }
  doc.end();
});

module.exports = router;
