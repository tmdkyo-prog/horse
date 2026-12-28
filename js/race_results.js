/**
 * 🏁 HKJC 賽果結算與神哥命中率覆盤模組 (v4.1 — Shared by Mobile Web App + Desktop eWin Extension)
 * Features:
 * - Persistent official race results store (1st-4th + HKJC per-$10 dividends for WIN/PLA/QIN/QPL/TRI/F-F/TCE)
 * - Auto-fetch official HKJC LocalResults page via Extension Background Worker (zero CORS!) + manual fallback
 * - Exact HKJC ticket matching & payout engine (Single, Boxed, Banker+Legs across ALL HKJC pools!)
 * - 1-click batch settlement of all pending ledger bets in a race
 * - Automated 神哥 prediction scorecard (Top-1 Win / Top-3 Win / Top-4 QPL coverage across settled races)
 */

const RACE_RESULTS_STORAGE_KEY = "hkjc_race_results_v1";
const RESULTS_SYNC_CHANNEL = "SHENGOR_SYNC_V1";

function _hasExtStorageRes() {
  return typeof chrome !== "undefined" && Boolean(chrome?.storage?.local);
}

function _hasExtRuntimeRes() {
  return typeof chrome !== "undefined" && Boolean(chrome?.runtime?.sendMessage);
}

export function makeRaceResultKey(date, venue, raceNo) {
  const vCode = venue === "跑馬地" || venue === "HV" ? "HV" : "ST";
  return `${date || "unknown"}_${vCode}_R${Number(raceNo) || 0}`;
}

export async function loadRaceResults() {
  if (_hasExtStorageRes()) {
    return new Promise((resolve) => {
      chrome.storage.local.get([RACE_RESULTS_STORAGE_KEY], (res) => {
        const obj = res?.[RACE_RESULTS_STORAGE_KEY];
        resolve(obj && typeof obj === "object" ? obj : {});
      });
    });
  }
  try {
    const raw = localStorage.getItem(RACE_RESULTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {}
  return {};
}

export async function saveRaceResults(mapObj) {
  const clean = mapObj && typeof mapObj === "object" ? mapObj : {};
  if (_hasExtStorageRes()) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [RACE_RESULTS_STORAGE_KEY]: clean }, () => resolve(clean));
    });
  }
  try {
    localStorage.setItem(RACE_RESULTS_STORAGE_KEY, JSON.stringify(clean));
  } catch {}
  return clean;
}

export function mergeRaceResults(localMap, remoteMap) {
  const merged = { ...(localMap || {}) };
  for (const [k, v] of Object.entries(remoteMap || {})) {
    if (!v || !Array.isArray(v.top4) || !v.top4.length) continue;
    const prev = merged[k];
    if (!prev || Number(v.updatedAt || 0) > Number(prev.updatedAt || 0)) {
      merged[k] = v;
    }
  }
  return merged;
}

function _parseMoneyVal(str) {
  const clean = String(str || "").replace(/,/g, "").trim();
  const m = clean.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

/**
 * Parse HKJC LocalResults.aspx HTML into official top4 horse numbers & per-$10 dividends.
 */
export function parseHkjcResultsHtml(htmlText, { date, venue, raceNo, raceName = "" } = {}) {
  const doc = new DOMParser().parseFromString(htmlText, "text/html");
  const top4 = [];

  // 1. Extract 1st-4th horse numbers from performance table
  const perfRows = doc.querySelectorAll("table.table_bd tr, table.draggable tr, .performance table tr");
  for (const tr of perfRows) {
    const tds = [...tr.querySelectorAll("td")].map((td) => td.textContent.replace(/\s+/g, " ").trim());
    if (tds.length < 3) continue;
    const rankStr = tds[0].replace(/DH/gi, "").trim();
    const horseNo = Number(tds[1]);
    if (/^[1-4]$/.test(rankStr) && horseNo >= 1 && horseNo <= 14) {
      const idx = Number(rankStr) - 1;
      if (!top4[idx]) top4[idx] = horseNo;
    }
  }

  // 2. Extract dividends (per HK$10 unit)
  const dividends = {
    WIN: 0,
    PLA1: 0,
    PLA2: 0,
    PLA3: 0,
    QIN: 0,
    QPL12: 0,
    QPL13: 0,
    QPL23: 0,
    TRI: 0,
    FF: 0,
    TCE: 0,
  };

  const pairNorm = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const p12 = top4[0] && top4[1] ? pairNorm(top4[0], top4[1]) : "";
  const p13 = top4[0] && top4[2] ? pairNorm(top4[0], top4[2]) : "";
  const p23 = top4[1] && top4[2] ? pairNorm(top4[1], top4[2]) : "";

  let curPool = "";
  const divRows = doc.querySelectorAll(".dividend_tab table tr, table.table_bd tr");
  for (const tr of divRows) {
    const tds = [...tr.querySelectorAll("td")].map((td) => td.textContent.replace(/\s+/g, " ").trim());
    if (tds.length < 2) continue;

    let poolCell = "";
    let combCell = "";
    let divCell = "";

    if (tds.length >= 3 && /獨贏|位置Q|位置|連贏|單T|四連環|三重彩|WIN|PLACE|QUINELLA|TRIO|FIRST 4|TIERCE/i.test(tds[0])) {
      poolCell = tds[0];
      combCell = tds[1];
      divCell = tds[2];
      curPool = poolCell;
    } else if (tds.length === 2 && curPool) {
      poolCell = curPool;
      combCell = tds[0];
      divCell = tds[1];
    } else {
      continue;
    }

    const amt = _parseMoneyVal(divCell);
    if (!amt) continue;
    const nums = (combCell.match(/\d{1,2}/g) || []).map(Number).filter((n) => n >= 1 && n <= 14);

    if (/^獨贏|^WIN$/i.test(poolCell)) {
      dividends.WIN = amt;
    } else if (/位置Q|QUINELLA PLACE/i.test(poolCell)) {
      if (nums.length >= 2) {
        const pk = pairNorm(nums[0], nums[1]);
        if (pk === p12) dividends.QPL12 = amt;
        else if (pk === p13) dividends.QPL13 = amt;
        else if (pk === p23) dividends.QPL23 = amt;
      }
    } else if (/^位置|^PLACE$/i.test(poolCell)) {
      if (nums.length >= 1) {
        if (nums[0] === top4[0]) dividends.PLA1 = amt;
        else if (nums[0] === top4[1]) dividends.PLA2 = amt;
        else if (nums[0] === top4[2]) dividends.PLA3 = amt;
      }
    } else if (/^連贏|^QUINELLA$/i.test(poolCell)) {
      dividends.QIN = amt;
    } else if (/單T|TRIO/i.test(poolCell) && !/孖T|三T|DOUBLE|TRIPLE/i.test(poolCell)) {
      dividends.TRI = amt;
    } else if (/四連環|FIRST 4/i.test(poolCell)) {
      dividends.FF = amt;
    } else if (/三重彩|TIERCE/i.test(poolCell)) {
      dividends.TCE = amt;
    }
  }

  const cleanTop4 = top4.filter((n) => n >= 1 && n <= 14);
  if (cleanTop4.length < 3) {
    throw new Error("未找到正式頭三名賽果（賽事可能尚未開跑或尚未派彩）。");
  }

  return {
    date,
    venue: venue === "跑馬地" || venue === "HV" ? "跑馬地" : "沙田",
    raceNo: Number(raceNo),
    raceName,
    top4: cleanTop4,
    dividends,
    source: "HKJC官方賽果",
    updatedAt: Date.now(),
  };
}

function _proxyFetchText(url) {
  if (_hasExtRuntimeRes()) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { type: "PROXY_FETCH", payload: { url, method: "GET", headers: {} } },
        (reply) => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          if (!reply?.ok) return reject(new Error(reply?.error || "無法連線馬會賽果頁"));
          resolve(reply.text || "");
        }
      );
    });
  }
  if (typeof window !== "undefined" && window.__SHENGOR_EXT_PROXY_READY__) {
    return new Promise((resolve, reject) => {
      const reqId = `res_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let acked = false;
      const ackTimer = setTimeout(() => {
        if (!acked) {
          clearTimeout(timer);
          window.removeEventListener("message", onMsg);
          reject(new Error("插件未回應，請重新載入 v4.1.1 插件並按 F5 刷新網頁"));
        }
      }, 1800);
      const timer = setTimeout(() => {
        clearTimeout(ackTimer);
        window.removeEventListener("message", onMsg);
        reject(new Error("抓取馬會賽果逾時（20秒）"));
      }, 20000);
      function onMsg(ev) {
        if (ev.source !== window) return;
        const msg = ev.data;
        if (!msg || msg.channel !== RESULTS_SYNC_CHANNEL || msg.dir !== "ext->web") return;
        if (msg.reqId !== reqId) return;
        if (msg.type === "PROXY_FETCH_ACK") {
          acked = true;
          clearTimeout(ackTimer);
          return;
        }
        if (msg.type !== "PROXY_FETCH_RES") return;
        clearTimeout(ackTimer);
        clearTimeout(timer);
        window.removeEventListener("message", onMsg);
        if (msg.ok) resolve(msg.text || "");
        else reject(new Error(msg.error || "抓取馬會賽果失敗"));
      }
      window.addEventListener("message", onMsg);
      window.postMessage(
        {
          channel: RESULTS_SYNC_CHANNEL,
          dir: "web->ext",
          type: "PROXY_FETCH_REQ",
          reqId,
          payload: { url, method: "GET", headers: {}, timeoutMs: 18000 },
        },
        "*"
      );
    });
  }
  return fetch(url).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  });
}

/**
 * Fetch official HKJC race result & dividends (1st-4th + WIN/PLA/QIN/QPL/TRI/F-F/TCE).
 * Works zero-CORS inside Extension or Desktop Web App with Extension installed!
 */
export async function fetchHkjcOfficialResult({ date, venue, raceNo, raceName = "" }) {
  const vCode = venue === "跑馬地" || venue === "HV" ? "HV" : "ST";
  const slashDate = String(date || "").replace(/-/g, "/");
  const url = `https://racing.hkjc.com/racing/information/Chinese/Racing/LocalResults.aspx?RaceDate=${encodeURIComponent(
    slashDate
  )}&Racecourse=${vCode}&RaceNo=${Number(raceNo)}`;
  try {
    const html = await _proxyFetchText(url);
    return parseHkjcResultsHtml(html, { date, venue, raceNo, raceName });
  } catch (err) {
    throw new Error(
      `未能自動抓取馬會賽果（${err.message || err}）。你可直接喺下方選擇冠亞季殿軍，系統一樣會自動幫你結算全場注項！`
    );
  }
}

/**
 * Estimate fallback HK$10 dividends from runner odds if user didn't enter exact official dividends.
 */
export function estimateFallbackDividends(top4, standings = []) {
  const byNo = new Map((standings || []).map((s) => [s.number, s]));
  const o = (n) => Math.max(1.5, Number(byNo.get(n)?.market_odds || 8.0));
  const p = (n) => {
    const st = byNo.get(n);
    if (st?.place_odds && st.place_odds > 1.0) return st.place_odds;
    return Math.max(1.2, Math.round((1 + (o(n) - 1) * 0.24) * 10) / 10);
  };
  const [n1, n2, n3, n4] = top4 || [];
  const win = n1 ? Math.round(o(n1) * 10 * 10) / 10 : 0;
  const pla1 = n1 ? Math.round(p(n1) * 10 * 10) / 10 : 0;
  const pla2 = n2 ? Math.round(p(n2) * 10 * 10) / 10 : 0;
  const pla3 = n3 ? Math.round(p(n3) * 10 * 10) / 10 : 0;
  const qin = n1 && n2 ? Math.max(20, Math.round(o(n1) * o(n2) * 4.2)) : 0;
  const qpl12 = n1 && n2 ? Math.max(15, Math.round(o(n1) * o(n2) * 1.45)) : 0;
  const qpl13 = n1 && n3 ? Math.max(15, Math.round(o(n1) * o(n3) * 1.45)) : 0;
  const qpl23 = n2 && n3 ? Math.max(15, Math.round(o(n2) * o(n3) * 1.45)) : 0;
  const tri = n1 && n2 && n3 ? Math.max(40, Math.round(o(n1) * o(n2) * o(n3) * 1.8)) : 0;
  const ff = n1 && n2 && n3 && n4 ? Math.max(60, Math.round(o(n1) * o(n2) * o(n3) * o(n4) * 0.65)) : 0;
  const tce = tri ? Math.round(tri * 4.5) : 0;
  return { WIN: win, PLA1: pla1, PLA2: pla2, PLA3: pla3, QIN: qin, QPL12: qpl12, QPL13: qpl13, QPL23: qpl23, TRI: tri, FF: ff, TCE: tce };
}

/**
 * Parse a ledger entry's pool + selection string into structured horse numbers & ticket type.
 */
export function parseBetSelection(entry) {
  const poolRaw = `${entry?.poolFull || ""} ${entry?.pool || ""}`;
  const selRaw = String(entry?.selection || "");

  // Normalize pool code
  let poolType = "OTHER";
  if (/獨贏\+位置|\bWP\b/i.test(poolRaw)) poolType = "WP";
  else if (/位置Q|\bQPL\b/i.test(poolRaw)) poolType = "QPL";
  else if (/連贏|\bQIN\b|防走膽保險/i.test(poolRaw)) poolType = "QIN";
  else if (/單T|\bTRI\b|\bTRIO\b/i.test(poolRaw)) poolType = "TRI";
  else if (/四連環|\bF-F\b|\bF4\b/i.test(poolRaw)) poolType = "FF";
  else if (/三重彩|\bTCE\b/i.test(poolRaw)) poolType = "TCE";
  else if (/獨贏|\bWIN\b/i.test(poolRaw)) poolType = "WIN";
  else if (/位置|\bPLA\b/i.test(poolRaw)) poolType = "PLA";

  // Remove parenthetical line counts like "（6注）", "（單式 1注）", "(1注獨贏 + 1注位置，共2注)"
  const cleaned = selRaw
    .replace(/[（(][^）)]*注[^）)]*[）)]/g, " ")
    .replace(/[（(][^）)]*膽[^）)]*[）)]/g, " ");

  const extractNums = (str) => {
    const out = [];
    const seen = new Set();
    for (const m of String(str || "").matchAll(/\b(\d{1,2})\b/g)) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 14 && !seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
    return out;
  };

  // Detect Banker + Legs pattern ("X號 ... 膽 拖 A, B, C 號" or "X, Y 膽 拖 A, B, C")
  const bankerSplit = cleaned.match(/^(.+?)\s*(?:雙膽|膽)\s*(?:拖|配)\s*(.+)$/);
  if (bankerSplit) {
    const bankers = extractNums(bankerSplit[1]);
    const legs = extractNums(bankerSplit[2]).filter((n) => !bankers.includes(n));
    return { poolType, isBanker: true, bankers, legs, horses: [...bankers, ...legs] };
  }

  const horses = extractNums(cleaned);
  return { poolType, isBanker: false, bankers: [], legs: [], horses };
}

function _combinations(arr, k) {
  const res = [];
  const helper = (start, cur) => {
    if (cur.length === k) {
      res.push([...cur]);
      return;
    }
    for (let i = start; i < arr.length; i++) {
      cur.push(arr[i]);
      helper(i + 1, cur);
      cur.pop();
    }
  };
  helper(0, []);
  return res;
}

function _genLines(parsed, k) {
  if (parsed.isBanker && parsed.bankers.length > 0 && parsed.bankers.length < k) {
    const need = k - parsed.bankers.length;
    return _combinations(parsed.legs, need).map((tail) => [...parsed.bankers, ...tail].sort((a, b) => a - b));
  }
  if (parsed.horses.length < k) return [];
  return _combinations(parsed.horses, k).map((c) => c.sort((a, b) => a - b));
}

/**
 * Evaluate a single betting ledger entry against an official race result.
 * Returns { matched, status: "win"|"lose", payout, winningLines, usedEstimate, detailZh }!
 */
export function evaluateLedgerEntryWithResult(entry, raceResult, standings = [], fieldSize = 12) {
  const top4 = raceResult?.top4 || [];
  if (top4.length < 3) return { matched: false, detailZh: "賽果資料不足" };

  const parsed = parseBetSelection(entry);
  if (parsed.poolType === "OTHER" || !parsed.horses.length) {
    return { matched: false, detailZh: "未能自動識別投注組合，請手動結算" };
  }

  const estDivs = estimateFallbackDividends(top4, standings);
  const off = raceResult.dividends || {};
  const divOf = (key) => {
    if (Number(off[key]) > 0) return { val: Number(off[key]), isEst: false };
    return { val: Number(estDivs[key] || 0), isEst: true };
  };

  const unitMult = Math.max(1, (Number(entry.unitStake) || 10) / 10);
  const [n1, n2, n3, n4] = top4;
  const placeSlots = (fieldSize || standings?.length || 12) <= 7 ? 2 : 3;

  let totalPayout = 0;
  let usedEstimate = false;
  const hits = [];

  if (parsed.poolType === "WIN") {
    if (parsed.horses.includes(n1)) {
      const d = divOf("WIN");
      totalPayout += Math.round(d.val * unitMult * 10) / 10;
      usedEstimate = usedEstimate || d.isEst;
      hits.push(`獨贏中 ${n1}號`);
    }
  } else if (parsed.poolType === "PLA") {
    const placeRanks = top4.slice(0, placeSlots);
    placeRanks.forEach((hn, idx) => {
      if (parsed.horses.includes(hn)) {
        const d = divOf(`PLA${idx + 1}`);
        totalPayout += Math.round(d.val * unitMult * 10) / 10;
        usedEstimate = usedEstimate || d.isEst;
        hits.push(`位置中第${idx + 1}名 ${hn}號`);
      }
    });
  } else if (parsed.poolType === "WP") {
    const target = parsed.horses[0];
    if (target === n1) {
      const dw = divOf("WIN");
      const dp = divOf("PLA1");
      totalPayout += Math.round((dw.val + dp.val) * unitMult * 10) / 10;
      usedEstimate = usedEstimate || dw.isEst || dp.isEst;
      hits.push(`獨贏＋位置雙收（${n1}號）`);
    } else {
      const pIdx = top4.slice(0, placeSlots).indexOf(target);
      if (pIdx >= 0) {
        const dp = divOf(`PLA${pIdx + 1}`);
        totalPayout += Math.round(dp.val * unitMult * 10) / 10;
        usedEstimate = usedEstimate || dp.isEst;
        hits.push(`中位置第${pIdx + 1}名（${target}號）`);
      }
    }
  } else if (parsed.poolType === "QIN") {
    const winKey = [n1, n2].sort((a, b) => a - b).join("-");
    const lines = _genLines(parsed, 2);
    if (lines.some((l) => l.join("-") === winKey)) {
      const d = divOf("QIN");
      totalPayout += Math.round(d.val * unitMult * 10) / 10;
      usedEstimate = usedEstimate || d.isEst;
      hits.push(`中連贏 ${n1}-${n2}`);
    }
  } else if (parsed.poolType === "QPL") {
    const lines = new Set(_genLines(parsed, 2).map((l) => l.join("-")));
    const qplPairs = [
      { key: [n1, n2].sort((a, b) => a - b).join("-"), divKey: "QPL12", lbl: `${n1}-${n2}` },
      { key: [n1, n3].sort((a, b) => a - b).join("-"), divKey: "QPL13", lbl: `${n1}-${n3}` },
      { key: [n2, n3].sort((a, b) => a - b).join("-"), divKey: "QPL23", lbl: `${n2}-${n3}` },
    ];
    for (const qp of qplPairs) {
      if (lines.has(qp.key)) {
        const d = divOf(qp.divKey);
        totalPayout += Math.round(d.val * unitMult * 10) / 10;
        usedEstimate = usedEstimate || d.isEst;
        hits.push(`中位置Q ${qp.lbl}`);
      }
    }
  } else if (parsed.poolType === "TRI") {
    const winKey = [n1, n2, n3].sort((a, b) => a - b).join("-");
    const lines = _genLines(parsed, 3);
    if (lines.some((l) => l.join("-") === winKey)) {
      const d = divOf("TRI");
      totalPayout += Math.round(d.val * unitMult * 10) / 10;
      usedEstimate = usedEstimate || d.isEst;
      hits.push(`中單T ${n1}-${n2}-${n3}`);
    }
  } else if (parsed.poolType === "FF") {
    if (n4) {
      const winKey = [n1, n2, n3, n4].sort((a, b) => a - b).join("-");
      const lines = _genLines(parsed, 4);
      if (lines.some((l) => l.join("-") === winKey)) {
        const d = divOf("FF");
        totalPayout += Math.round(d.val * unitMult * 10) / 10;
        usedEstimate = usedEstimate || d.isEst;
        hits.push(`中四連環 ${n1}-${n2}-${n3}-${n4}`);
      }
    }
  } else if (parsed.poolType === "TCE") {
    // Boxed/複式 TCE covers all permutations of chosen triples
    const winKey = [n1, n2, n3].sort((a, b) => a - b).join("-");
    const lines = _genLines(parsed, 3);
    if (lines.some((l) => l.join("-") === winKey)) {
      const d = divOf("TCE");
      totalPayout += Math.round(d.val * unitMult * 10) / 10;
      usedEstimate = usedEstimate || d.isEst;
      hits.push(`中三重彩 ${n1}-${n2}-${n3}`);
    }
  }

  totalPayout = Math.round(totalPayout * 10) / 10;
  if (hits.length > 0) {
    return {
      matched: true,
      status: "win",
      payout: totalPayout,
      winningLines: hits.length,
      usedEstimate,
      detailZh: `🎉 ${hits.join("＋")} → ${usedEstimate ? "估算派彩" : "官方派彩"} HK$${totalPayout}`,
    };
  }
  return {
    matched: true,
    status: "lose",
    payout: 0,
    winningLines: 0,
    usedEstimate: false,
    detailZh: `❌ 未中（賽果：${top4.join("-")}）`,
  };
}

/**
 * Compute 神哥's live accuracy scorecard across all settled races for the current meeting.
 */
export function computeMeetingScorecard(meeting, simulations, raceResultsMap) {
  const rows = [];
  let settledRaces = 0;
  let top1Win = 0;
  let top3Win = 0;
  let top4Win = 0;
  let top4QplHits = 0;

  for (const r of meeting?.races || []) {
    const key = makeRaceResultKey(meeting.date, meeting.venue, r.race_no);
    const res = raceResultsMap?.[key];
    const sim = simulations?.[r.race_no];
    if (!res?.top4?.length || !sim?.standings?.length) continue;

    settledRaces++;
    const top4Pick = sim.standings.slice(0, 4).map((s) => s.number);
    const act = res.top4;
    const winRank = sim.standings.findIndex((s) => s.number === act[0]) + 1;
    const top3InTop4 = act.slice(0, 3).filter((n) => top4Pick.includes(n)).length;

    if (winRank === 1) top1Win++;
    if (winRank <= 3) top3Win++;
    if (winRank <= 4) top4Win++;
    if (top3InTop4 >= 2) top4QplHits++;

    rows.push({
      raceNo: r.race_no,
      raceName: r.race_name_zh,
      top4Pick,
      actualTop4: act,
      winRank,
      top3InTop4,
      hitQpl: top3InTop4 >= 2,
      hitWinTop1: winRank === 1,
    });
  }

  return {
    settledRaces,
    top1Win,
    top3Win,
    top4Win,
    top4QplHits,
    rows,
  };
}
