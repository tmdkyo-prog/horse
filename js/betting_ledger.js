/**
 * 📒 HKJC 投注賬簿與結算管理模組 (v3.2 — Mobile Web + Desktop eWin Extension Shared)
 * Supports:
 * - Persistent storage (chrome.storage.local in Extension, localStorage in Web/Mobile App)
 * - 1-tap recording from 神哥 recommended tickets & parlays + manual custom bet entry
 * - Full settlement workflow: 🎉 中彩 (with exact HK$ payout), ❌ 未中, ↩️ 退款, ↺ 改返未結算
 * - 1-click batch settle ("同場其餘未結算一鍵標為未中")
 * - Live P&L, ROI %, Win Rate %, Pending Stake & per-race-day grouping
 * - UTF-8 BOM CSV export (Excel-friendly Traditional Chinese)
 */

const LEDGER_STORAGE_KEY = "hkjc_bet_ledger_v1";

function _hasChromeLedgerStore() {
  return typeof chrome !== "undefined" && Boolean(chrome?.storage?.local);
}

export async function loadLedgerEntries() {
  if (_hasChromeLedgerStore()) {
    return new Promise((resolve) => {
      chrome.storage.local.get([LEDGER_STORAGE_KEY], (res) => {
        const list = res?.[LEDGER_STORAGE_KEY];
        resolve(Array.isArray(list) ? list : []);
      });
    });
  }
  try {
    const raw = localStorage.getItem(LEDGER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveLedgerEntries(entries) {
  const safe = Array.isArray(entries) ? entries.slice(0, 600) : [];
  if (_hasChromeLedgerStore()) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [LEDGER_STORAGE_KEY]: safe }, () => resolve(safe));
    });
  }
  try {
    localStorage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(safe));
  } catch (e) {
    console.warn("Failed saving ledger:", e);
  }
  return safe;
}

export function createLedgerEntry({
  date = "",
  venue = "沙田",
  raceNo = 1,
  raceName = "",
  pool = "連贏 QIN",
  selection = "",
  lines = 1,
  unitStake = 10,
  stake = 10,
  sourceKey = "",
  note = "",
}) {
  const cleanLines = Math.max(1, Math.round(Number(lines) || 1));
  const cleanStake = Math.max(10, Math.round(Number(stake) || cleanLines * 10));
  const cleanUnit = Math.max(10, Math.round(Number(unitStake) || cleanStake / cleanLines));
  return {
    id: `bet_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    settledAt: null,
    date: date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10),
    venue: venue || "沙田",
    raceNo: Number(raceNo) || 0,
    raceName: raceName || "",
    pool: String(pool || "投注").split("（")[0].trim(),
    poolFull: String(pool || "投注"),
    selection: String(selection || "").trim(),
    lines: cleanLines,
    unitStake: cleanUnit,
    stake: cleanStake,
    status: "pending", // pending | win | lose | refund
    payout: 0,
    sourceKey: sourceKey || "",
    note: note || "",
  };
}

export function findLedgerBySourceKey(entries, sourceKey) {
  if (!sourceKey || !Array.isArray(entries)) return null;
  return entries.find((e) => e.sourceKey === sourceKey) || null;
}

export function toggleTicketInLedger(entries, payload) {
  const list = [...(entries || [])];
  const existingIdx = payload.sourceKey
    ? list.findIndex((e) => e.sourceKey === payload.sourceKey)
    : -1;
  if (existingIdx >= 0) {
    // Only toggle-remove if still unsettled; if already settled, keep record safe!
    if (list[existingIdx].status === "pending") {
      list.splice(existingIdx, 1);
      return { entries: list, action: "removed" };
    }
    return { entries: list, action: "already_settled", entry: list[existingIdx] };
  }
  const entry = createLedgerEntry(payload);
  list.unshift(entry);
  return { entries: list, action: "added", entry };
}

export function addManualLedgerEntry(entries, payload) {
  const list = [...(entries || [])];
  const entry = createLedgerEntry(payload);
  list.unshift(entry);
  return { entries: list, entry };
}

export function settleLedgerEntry(entries, id, { status, payout = 0 }) {
  return (entries || []).map((e) => {
    if (e.id !== id) return e;
    if (status === "win") {
      const cleanPayout = Math.max(0, Math.round(Number(payout) * 10) / 10);
      return { ...e, status: "win", payout: cleanPayout, settledAt: Date.now() };
    }
    if (status === "lose") {
      return { ...e, status: "lose", payout: 0, settledAt: Date.now() };
    }
    if (status === "refund") {
      return { ...e, status: "refund", payout: e.stake, settledAt: Date.now() };
    }
    return { ...e, status: "pending", payout: 0, settledAt: null };
  });
}

export function settleRaceRemainingAsLose(entries, { date, raceNo }) {
  let count = 0;
  const next = (entries || []).map((e) => {
    if (e.status === "pending" && e.date === date && Number(e.raceNo) === Number(raceNo)) {
      count++;
      return { ...e, status: "lose", payout: 0, settledAt: Date.now() };
    }
    return e;
  });
  return { entries: next, settledCount: count };
}

export function deleteLedgerEntry(entries, id) {
  return (entries || []).filter((e) => e.id !== id);
}

export function computeLedgerStats(entries, { filterDate = "all", filterStatus = "all" } = {}) {
  const all = Array.isArray(entries) ? entries : [];
  const dateFiltered = filterDate && filterDate !== "all" ? all.filter((e) => e.date === filterDate) : all;
  const visible =
    filterStatus && filterStatus !== "all"
      ? dateFiltered.filter((e) => e.status === filterStatus)
      : dateFiltered;

  let totalStake = 0;
  let settledStake = 0;
  let pendingStake = 0;
  let totalPayout = 0;
  let winCount = 0;
  let loseCount = 0;
  let refundCount = 0;
  let pendingCount = 0;

  for (const e of dateFiltered) {
    totalStake += e.stake || 0;
    if (e.status === "pending") {
      pendingStake += e.stake || 0;
      pendingCount++;
    } else {
      settledStake += e.stake || 0;
      totalPayout += e.payout || 0;
      if (e.status === "win") winCount++;
      else if (e.status === "lose") loseCount++;
      else if (e.status === "refund") refundCount++;
    }
  }

  const settledCount = winCount + loseCount + refundCount;
  const netProfit = Math.round((totalPayout - settledStake) * 10) / 10;
  const roiPct = settledStake > 0 ? Math.round((netProfit / settledStake) * 1000) / 10 : 0;
  const decidedCount = winCount + loseCount;
  const winRatePct = decidedCount > 0 ? Math.round((winCount / decidedCount) * 1000) / 10 : 0;

  // Group visible entries by Date -> RaceNo
  const dayMap = new Map();
  for (const e of visible) {
    const dk = `${e.date}|${e.venue}`;
    if (!dayMap.has(dk)) {
      dayMap.set(dk, {
        date: e.date,
        venue: e.venue,
        totalStake: 0,
        settledStake: 0,
        totalPayout: 0,
        pendingCount: 0,
        entries: [],
      });
    }
    const g = dayMap.get(dk);
    g.entries.push(e);
    g.totalStake += e.stake || 0;
    if (e.status === "pending") g.pendingCount++;
    else {
      g.settledStake += e.stake || 0;
      g.totalPayout += e.payout || 0;
    }
  }

  const byDay = [...dayMap.values()]
    .map((g) => ({
      ...g,
      netProfit: Math.round((g.totalPayout - g.settledStake) * 10) / 10,
      entries: g.entries.sort((a, b) => (a.raceNo || 99) - (b.raceNo || 99) || b.createdAt - a.createdAt),
    }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const uniqueDates = [...new Set(all.map((e) => e.date).filter(Boolean))].sort((a, b) => b.localeCompare(a));

  return {
    count: dateFiltered.length,
    visibleCount: visible.length,
    settledCount,
    pendingCount,
    winCount,
    loseCount,
    refundCount,
    totalStake,
    settledStake,
    pendingStake,
    totalPayout: Math.round(totalPayout * 10) / 10,
    netProfit,
    roiPct,
    winRatePct,
    byDay,
    uniqueDates,
  };
}

export function exportLedgerCsv(entries) {
  const statusMap = { pending: "未結算", win: "中彩", lose: "未中", refund: "退款" };
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const headers = ["日期", "馬場", "場次", "賽事名稱", "彩池", "投注組合", "注數", "每注(HK$)", "總注碼(HK$)", "狀態", "派彩(HK$)", "淨盈虧(HK$)"];
  const rows = (entries || []).map((e) => {
    const net = e.status === "pending" ? "" : Math.round(((e.payout || 0) - (e.stake || 0)) * 10) / 10;
    return [
      e.date,
      e.venue,
      e.raceNo > 0 ? `R${e.raceNo}` : "過關",
      e.raceName,
      e.pool,
      e.selection,
      e.lines,
      e.unitStake,
      e.stake,
      statusMap[e.status] || e.status,
      e.status === "pending" ? "" : e.payout || 0,
      net,
    ]
      .map(esc)
      .join(",");
  });
  const csv = "\uFEFF" + [headers.map(esc).join(","), ...rows].join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  a.href = url;
  a.download = `HKJC_神哥投注賬簿_${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}
