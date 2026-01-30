const DB_NAME = "havi_osszesito_db";
const STORE = "records";
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: "id" });
        os.createIndex("ts", "ts");
        os.createIndex("ym", "ym");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function nowISO() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const ts = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const ym = `${d.getFullYear()}-${pad(d.getMonth()+1)}`;
  return { ts, ym, epoch: d.getTime() };
}

function parseNumber(s) {
  const normalized = String(s).trim().replace(",", ".");
  if (!normalized) return null;
  const v = Number(normalized);
  return Number.isFinite(v) ? v : null;
}

function tx(db, mode="readonly") {
  return db.transaction(STORE, mode).objectStore(STORE);
}

async function getAllRecords(db) {
  return new Promise((resolve, reject) => {
    const store = tx(db);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function addRecord(db, value) {
  const { ts, ym, epoch } = nowISO();
  const rec = { id: crypto.randomUUID(), ts, ym, epoch, value };
  return new Promise((resolve, reject) => {
    const store = tx(db, "readwrite");
    const req = store.add(rec);
    req.onsuccess = () => resolve(rec);
    req.onerror = () => reject(req.error);
  });
}

async function clearAll(db) {
  return new Promise((resolve, reject) => {
    const store = tx(db, "readwrite");
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function deleteByMonth(db, ym) {
  const records = await getAllRecords(db);
  const toDelete = records.filter(r => r.ym === ym).map(r => r.id);
  await Promise.all(toDelete.map(id => new Promise((resolve, reject) => {
    const store = tx(db, "readwrite");
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  })));
}

function uniqueMonths(records) {
  const set = new Set(records.map(r => r.ym));
  const { ym } = nowISO();
  set.add(ym);
  return Array.from(set).sort();
}

function monthSum(records, ym) {
  return records.filter(r => r.ym === ym).reduce((a, r) => a + Number(r.value), 0);
}

function toCSV(records) {
  const lines = ["timestamp,value"];
  records.slice().sort((a,b) => a.epoch - b.epoch).forEach(r => {
    lines.push(`${r.ts},${r.value}`);
  });
  return lines.join("\n") + "\n";
}

function downloadText(filename, text, mime="text/csv") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function $(id){ return document.getElementById(id); }

let db;
let state = { records: [], month: null };

function render() {
  const records = state.records;
  const months = uniqueMonths(records);

  const sel = $("monthSelect");
  sel.innerHTML = "";
  months.forEach(m => {
    const opt = document.createElement("option");
    opt.value = m;
    opt.textContent = m;
    sel.appendChild(opt);
  });

  if (!state.month || !months.includes(state.month)) {
    state.month = months[months.length - 1];
  }
  sel.value = state.month;

  const filtered = records.filter(r => r.ym === state.month).slice().sort((a,b) => a.epoch - b.epoch);

  $("sumValue").textContent = monthSum(records, state.month).toLocaleString("hu-HU");
  $("countValue").textContent = String(filtered.length);

  const list = $("list");
  list.innerHTML = "";
  filtered.forEach(r => {
    const div = document.createElement("div");
    div.className = "item";
    div.innerHTML = `<div>${r.ts}</div><div class="right">${Number(r.value).toLocaleString("hu-HU")}</div>`;
    list.appendChild(div);
  });
}

async function refresh() {
  state.records = await getAllRecords(db);
  if (!state.month) state.month = nowISO().ym;
  render();
}

async function main() {
  if ("serviceWorker" in navigator) {
    try { await navigator.serviceWorker.register("./sw.js"); } catch {}
  }

  db = await openDB();
  await refresh();

  $("btnAdd").addEventListener("click", async () => {
    const v = parseNumber($("valueInput").value);
    if (v === null) return;
    await addRecord(db, v);
    $("valueInput").value = "";
    await refresh();
    $("valueInput").focus();
  });

  $("valueInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("btnAdd").click();
  });

  $("monthSelect").addEventListener("change", (e) => {
    state.month = e.target.value;
    render();
  });

  $("btnExport").addEventListener("click", async () => {
    const records = await getAllRecords(db);
    const csv = toCSV(records);
    const name = `havi_osszesito_${nowISO().ym}.csv`;
    downloadText(name, csv, "text/csv");
  });

  $("btnSave").addEventListener("click", async () => {
    await refresh();
    alert("Mentve (helyi tároló).");
  });

  $("btnClearAll").addEventListener("click", async () => {
    if (!confirm("Biztosan törölsz MINDENT?")) return;
    await clearAll(db);
    state.month = nowISO().ym;
    await refresh();
  });

  $("btnClearMonth").addEventListener("click", async () => {
    const ym = state.month;
    if (!confirm(`Biztosan törlöd a(z) ${ym} hónapot?`)) return;
    await deleteByMonth(db, ym);
    state.month = nowISO().ym;
    await refresh();
  });

  document.addEventListener("visibilitychange", async () => {
    if (!document.hidden) await refresh();
  });
}

main();
