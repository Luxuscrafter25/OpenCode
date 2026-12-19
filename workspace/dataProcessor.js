"use strict";

const { Readable } = require("stream");
const csvParser = require("csv-parser");

function cleanValue(value) {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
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

function normalizeRows(rows) {
  if (!Array.isArray(rows)) {
    throw new Error("Die Daten müssen eine Liste von Datensätzen sein.");
  }
  return rows.map((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("Jeder Datensatz muss ein Objekt sein.");
    }
    const normalized = {};
    for (const [key, value] of Object.entries(row)) {
      normalized[String(key).trim()] = cleanValue(value);
    }
    return normalized;
  });
}

function columnsForRows(rows) {
  const columns = [];
  const seen = new Set();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        columns.push(key);
      }
    }
  }
  return columns;
}

function parseCsv(buffer) {
  return new Promise((resolve, reject) => {
    const rows = [];
    Readable.from(buffer)
      .pipe(csvParser({ mapHeaders: ({ header }) => header.trim() }))
      .on("data", (row) => rows.push(row))
      .on("end", () => resolve(normalizeRows(rows)))
      .on("error", reject);
  });
}

function parseJson(buffer) {
  const parsed = JSON.parse(buffer.toString("utf8"));
  const rows = Array.isArray(parsed)
    ? parsed
    : parsed && Array.isArray(parsed.data)
      ? parsed.data
      : parsed && Array.isArray(parsed.rows)
        ? parsed.rows
        : parsed && typeof parsed === "object"
          ? [parsed]
          : [];
  return normalizeRows(rows);
}

async function parseDataFile(buffer, filename) {
  const extension = String(filename || "").toLowerCase().split(".").pop();
  if (extension === "csv") {
    return parseCsv(buffer);
  }
  if (extension === "json") {
    return parseJson(buffer);
  }
  throw new Error("Nur CSV- und JSON-Dateien werden unterstützt.");
}

function inferType(values) {
  const present = values.filter((value) => value !== "" && value !== null && value !== undefined);
  if (!present.length) {
    return "leer";
  }
  if (present.every((value) => typeof value === "number" && Number.isFinite(value))) {
    return "number";
  }
  if (present.every((value) => typeof value === "boolean")) {
    return "boolean";
  }
  if (present.every((value) => {
    if (typeof value !== "string") {
      return false;
    }
    return /^\d{4}-\d{2}-\d{2}(?:[Tt ].*)?$/.test(value);
  })) {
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
  const columns = columnsForRows(rows);
  const columnStats = {};
  for (const column of columns) {
    const values = rows.map((row) => row[column]);
    const missing = values.filter((value) =>
      value === "" || value === null || value === undefined).length;
    const numbers = numericValues(rows, column);
    const entry = {
      type: inferType(values),
      values: values.length - missing,
      missing,
    };
    if (numbers.length) {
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
    columns: columns.length,
    columnNames: columns,
    columnStats,
  };
}

function filterRows(rows, options) {
  const search = String(options.search || "").trim().toLowerCase();
  const column = String(options.column || "").trim();
  const value = String(options.value || "").trim().toLowerCase();
  return rows.filter((row) => {
    if (search) {
      const matchesSearch = Object.values(row).some((item) =>
        String(item ?? "").toLowerCase().includes(search));
      if (!matchesSearch) {
        return false;
      }
    }
    if (column && value) {
      return String(row[column] ?? "").toLowerCase().includes(value);
    }
    return true;
  });
}

function aggregateRows(rows, options) {
  const column = String(options.column || "").trim();
  const operation = String(options.operation || "count").toLowerCase();
  const groupBy = String(options.groupBy || "").trim();
  if (!column) {
    throw new Error("Für die Aggregation ist eine Spalte erforderlich.");
  }
  if (!["count", "sum", "avg", "min", "max"].includes(operation)) {
    throw new Error("Die Aggregationsfunktion ist ungültig.");
  }

  const groups = new Map();
  for (const row of rows) {
    const group = groupBy ? String(row[groupBy] ?? "Unbekannt") : "Gesamt";
    if (!groups.has(group)) {
      groups.set(group, []);
    }
    groups.get(group).push(row[column]);
  }

  const results = [];
  for (const [label, values] of groups) {
    const present = values.filter((value) =>
      value !== "" && value !== null && value !== undefined);
    let aggregate;
    if (operation === "count") {
      aggregate = present.length;
    } else {
      const numbers = present
        .map((value) => typeof value === "number" ? value : Number(value))
        .filter(Number.isFinite);
      if (!numbers.length) {
        aggregate = null;
      } else if (operation === "sum") {
        aggregate = numbers.reduce((sum, value) => sum + value, 0);
      } else if (operation === "avg") {
        aggregate = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
      } else if (operation === "min") {
        aggregate = Math.min(...numbers);
      } else {
        aggregate = Math.max(...numbers);
      }
    }
    results.push({ label, value: aggregate });
  }
  return results;
}

module.exports = {
  parseDataFile,
  normalizeRows,
  columnsForRows,
  calculateStats,
  filterRows,
  aggregateRows,
};
