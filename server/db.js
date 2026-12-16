'use strict';
/**
 * Embedded persistence layer.
 *
 * Uses sql.js (SQLite compiled to WebAssembly) so the app runs identically on
 * Node 20 (sandbox) and Node 26 (deployment image) with no native build step.
 * The database file lives on local disk (DB_PATH). On hosts without a persistent
 * disk the data survives restarts of the same container but not redeploys; set
 * up Supabase/PostgreSQL for durable production storage (docs/SUPABASE.md).
 */
const fs = require('fs');
const path = require('path');

let SQL = null;
let raw = null;
let dbPath = null;
let persistTimer = null;
let dirty = false;
const listeners = [];

function nowIso() {
  return new Date().toISOString();
}

function markDirty() {
  dirty = true;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistNow();
  }, 120);
  if (persistTimer.unref) persistTimer.unref();
}

function persistNow() {
  if (!raw || !dbPath) return;
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  try {
    const data = raw.export();
    const tmp = dbPath + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, dbPath);
    dirty = false;
  } catch (err) {
    console.error('[db] persist failed:', err.message);
  }
}

function all(sql, params = []) {
  const stmt = raw.prepare(sql);
  try {
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function get(sql, params = []) {
  const rows = all(sql, params);
  return rows.length ? rows[0] : null;
}

function run(sql, params = []) {
  raw.run(sql, params);
  const changes = raw.getRowsModified();
  const idRow = get('SELECT last_insert_rowid() AS id');
  markDirty();
  return { changes, lastInsertRowid: idRow ? idRow.id : null };
}

/** Runs fn inside an atomic transaction; rolls back on error. */
function tx(fn) {
  raw.run('BEGIN IMMEDIATE');
  try {
    const result = fn();
    raw.run('COMMIT');
    persistNow();
    emit('commit');
    return result;
  } catch (err) {
    try { raw.run('ROLLBACK'); } catch (_) { /* ignore */ }
    throw err;
  }
}

function emit(evt, payload) {
  for (const fn of listeners) {
    try { fn(evt, payload); } catch (_) { /* ignore */ }
  }
}

function on(evt, fn) {
  listeners.push((e, p) => { if (e === evt) fn(p); });
}

function getSetting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch (_) { return row.value; }
}

function setSetting(key, value) {
  const json = JSON.stringify(value);
  if (get('SELECT key FROM settings WHERE key = ?', [key])) {
    run('UPDATE settings SET value = ?, updated_at = ? WHERE key = ?', [json, nowIso(), key]);
  } else {
    run('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)', [key, json, nowIso()]);
  }
  return value;
}

async function initDb() {
  if (raw) return api;
  const initSqlJs = require('sql.js');
  const distDir = path.dirname(require.resolve('sql.js'));
  SQL = await initSqlJs({ locateFile: (file) => path.join(distDir, file) });
  dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'trade-raka.sqlite');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  if (fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0) {
    raw = new SQL.Database(new Uint8Array(fs.readFileSync(dbPath)));
  } else {
    raw = new SQL.Database();
  }
  raw.run('PRAGMA foreign_keys = ON');
  raw.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  persistNow();

  for (const sig of ['SIGINT', 'SIGTERM', 'beforeExit']) {
    process.on(sig, () => { if (dirty) persistNow(); });
  }
  return api;
}

const api = {
  initDb, all, get, run, tx, on, persistNow, nowIso,
  getSetting, setSetting,
  raw: () => raw,
  path: () => dbPath,
};

module.exports = api;
