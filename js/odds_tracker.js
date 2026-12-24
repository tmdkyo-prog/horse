/**
 * HKJC Live Odds Fetcher (Direct Browser GraphQL — CORS Verified),
 * Periodic Opening-to-Post-Time Snapshot Recorder (localStorage + IndexedDB),
 * Smart-Money Trend Analyzer & Mobile Canvas Odds-Movement Chart Renderer.
 */

const HKJC_GQL_URL = "https://info.cld.hkjc.com/graphql/base/";

// Exact whitelisted HKJC GraphQL queries (verified 200 OK + Access-Control-Allow-Origin: *)
const HKJC_ODDS_QUERY = `
query racing($date: String, $venueCode: String, $oddsTypes: [OddsType], $raceNo: Int) {
  raceMeetings(date: $date, venueCode: $venueCode) {
    pmPools(oddsTypes: $oddsTypes, raceNo: $raceNo) {
      id
      status
      sellStatus
      oddsType
      lastUpdateTime
      guarantee
      minTicketCost
      name_en
      name_ch
      leg {
        number
        races
      }
      cWinSelections {
        composite
        name_ch
        name_en
        starters
      }
      oddsNodes {
        combString
        oddsValue
        hotFavourite
        oddsDropValue
        bankerOdds {
          combString
          oddsValue
        }
      }
    }
  }
}`;

const HKJC_POOL_QUERY = `
query racing($date: String, $venueCode: String, $oddsTypes: [OddsType], $raceNo: Int) {
  raceMeetings(date: $date, venueCode: $venueCode) {
    totalInvestment
    poolInvs: pmPools(oddsTypes: $oddsTypes, raceNo: $raceNo) {
      id
      leg {
        number
        races
      }
      status
      sellStatus
      oddsType
      investment
      mergedPoolId
      lastUpdateTime
    }
  }
}`;

const ODDS_STORE_PREFIX = "hkjc_odds_hist_v1_";

function fmtHkClock(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function loadOddsHistory(meetingId) {
  if (!meetingId) return { mode: "none", snapshots: [], lastCheckMsg: "" };
  try {
    const raw = localStorage.getItem(ODDS_STORE_PREFIX + meetingId);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.snapshots)) return parsed;
    }
  } catch {}
  return { mode: "none", snapshots: [], lastCheckMsg: "" };
}

export function saveOddsHistory(meetingId, historyObj) {
  if (!meetingId || !historyObj) return;
  try {
    // Cap at 60 snapshots per meeting (~10 hours at 10-min intervals) to stay lean
    const trimmed = {
      ...historyObj,
      snapshots: (historyObj.snapshots || []).slice(-60),
    };
    localStorage.setItem(ODDS_STORE_PREFIX + meetingId, JSON.stringify(trimmed));
  } catch (e) {
    console.warn("Failed saving odds history:", e);
  }
}

export function clearOddsHistory(meetingId) {
  if (!meetingId) return;
  try {
    localStorage.removeItem(ODDS_STORE_PREFIX + meetingId);
  } catch {}
}

async function postHkjcGql(query, variables) {
  const resp = await fetch(HKJC_GQL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      operationName: "racing",
      variables,
      query,
    }),
  });
  if (!resp.ok) throw new Error(`HKJC HTTP ${resp.status}`);
  const data = await resp.json();
  if (data.errors?.length) {
    throw new Error(data.errors[0].message || "HKJC GraphQL error");
  }
  return data.data;
}

/**
 * Fetch live WIN & PLA odds + pool sizes from HKJC for all races of a meeting.
 * If the uploaded meeting's date isn't currently selling, also checks active meeting status
 * so we give the user an exact, honest status message.
 */
export async function fetchHkjcMeetingOdds(meeting, onProgress = null) {
  const venueCode = meeting.venue === "跑馬地" ? "HV" : "ST";
  const races = meeting.races || [];
  const raceData = {};
  let liveRaceCount = 0;
  let detectedStatus = "";
  let activeMeetingId = "";

  // First probe Race 1 with exact meeting date/venue
  const tryFetchRace = async (rno, dateArg, venueArg) => {
    const vars = { oddsTypes: ["WIN", "PLA"], raceNo: rno };
    if (dateArg) vars.date = dateArg;
    if (venueArg) vars.venueCode = venueArg;
    const [oddsRes, poolRes] = await Promise.all([
      postHkjcGql(HKJC_ODDS_QUERY, vars),
      postHkjcGql(HKJC_POOL_QUERY, vars).catch(() => null),
    ]);
    const mtg = oddsRes?.raceMeetings?.[0];
    const pools = mtg?.pmPools || [];
    const poolInvs = poolRes?.raceMeetings?.[0]?.poolInvs || [];
    const win = {}, pla = {}, hotFav = {}, hkjcDrop = {};
    let winPool = 0, plaPool = 0, status = "", sellStatus = "", poolId = "";

    for (const p of pools) {
      if (!poolId && p.id) poolId = p.id;
      if (p.status) status = p.status;
      if (p.sellStatus) sellStatus = p.sellStatus;
      const nodes = p.oddsNodes || [];
      for (const n of nodes) {
        const num = Number(String(n.combString || "").trim());
        const val = Number(n.oddsValue);
        if (!num || !val || Number.isNaN(val)) continue;
        if (p.oddsType === "WIN") {
          win[num] = val;
          if (n.hotFavourite) hotFav[num] = true;
          if (n.oddsDropValue && Number(n.oddsDropValue) > 0) hkjcDrop[num] = Number(n.oddsDropValue);
        } else if (p.oddsType === "PLA") {
          pla[num] = val;
        }
      }
    }
    for (const pi of poolInvs) {
      if (pi.oddsType === "WIN" && pi.investment) winPool = Number(pi.investment) || 0;
      if (pi.oddsType === "PLA" && pi.investment) plaPool = Number(pi.investment) || 0;
    }
    return { win, pla, hotFav, hkjcDrop, winPool, plaPool, status, sellStatus, poolId };
  };

  // Probe race 1 with meeting date+venue first
  const probe1 = await tryFetchRace(races[0]?.race_no || 1, meeting.date, venueCode);
  let useDate = meeting.date;
  let useVenue = venueCode;

  if (!Object.keys(probe1.win).length) {
    // Also probe active meeting (no date filter) to see what's currently active on HKJC
    const activeProbe = await tryFetchRace(1, null, null).catch(() => null);
    if (activeProbe?.poolId) {
      activeMeetingId = activeProbe.poolId;
      detectedStatus = `${activeProbe.status || ""}/${activeProbe.sellStatus || ""}`;
      // If active meeting's poolId matches our uploaded date (YYYYMMDD), use active endpoint!
      const compactDate = (meeting.date || "").replace(/-/g, "");
      if (Object.keys(activeProbe.win).length && compactDate && activeProbe.poolId.includes(compactDate)) {
        useDate = null;
        useVenue = null;
      }
    }
  }

  // Fetch all races in small parallel batches of 3 (respects HKJC rate limits)
  for (let i = 0; i < races.length; i += 3) {
    const batch = races.slice(i, i + 3);
    if (onProgress) {
      onProgress(`正在向馬會抓取第 ${batch[0].race_no}–${batch[batch.length - 1].race_no} 場即時賠率...`);
    }
    const results = await Promise.all(
      batch.map((r) =>
        tryFetchRace(r.race_no, useDate, useVenue).catch(() => ({
          win: {}, pla: {}, hotFav: {}, hkjcDrop: {}, winPool: 0, plaPool: 0, status: "ERR", sellStatus: "", poolId: "",
        }))
      )
    );
    batch.forEach((r, idx) => {
      const res = results[idx];
      if (!activeMeetingId && res.poolId) activeMeetingId = res.poolId;
      if (!detectedStatus && res.sellStatus) detectedStatus = `${res.status}/${res.sellStatus}`;
      if (Object.keys(res.win).length >= 3) {
        liveRaceCount++;
        raceData[r.race_no] = {
          win: res.win,
          pla: res.pla,
          hotFav: res.hotFav,
          hkjcDrop: res.hkjcDrop,
          winPool: res.winPool,
          plaPool: res.plaPool,
        };
      }
    });
  }

  const now = Date.now();
  if (liveRaceCount > 0) {
    return {
      ok: true,
      liveRaceCount,
      snapshot: {
        ts: now,
        timeLabel: fmtHkClock(now),
        source: "HKJC即時",
        races: raceData,
      },
      message: `🟢 成功從馬會即時抓取 ${liveRaceCount}/${races.length} 場獨贏及位置賠率（${fmtHkClock(now)}）`,
    };
  }

  // Extract active date from poolId like MTG_20261226_0001WIN1
  const mDate = activeMeetingId.match(/MTG_(\d{4})(\d{2})(\d{2})/);
  const nextDateStr = mDate ? `${mDate[1]}-${mDate[2]}-${mDate[3]}` : "";
  const reason =
    nextDateStr && nextDateStr !== meeting.date
      ? `馬會現正載入賽日為 ${nextDateStr}（目前狀態：${detectedStatus || "未開售"}），與你目前排位表（${meeting.date}）唔同或未開盤。`
      : `馬會目前尚未開售 ${meeting.date} 即時賠率（狀態：${detectedStatus || "未開售"}，一般於賽日前一日中午 12:00 開盤）。`;

  return {
    ok: false,
    liveRaceCount: 0,
    snapshot: null,
    message: `⚪ 已接通馬會伺服器，但暫無開售賠率：${reason}`,
  };
}

/**
 * Generate a realistic 6-point Opening -> Pre-Post simulated odds timeline
 * so the user can preview & test odds-movement charts and smart-money alerts on non-race days!
 */
export function generateDemoOddsTimeline(meeting) {
  const now = Date.now();
  const labels = ["開盤 11:00", "11:45", "12:15", "12:45", "13:05", "臨場 13:25"];
  const offsetsMin = [-145, -100, -70, -40, -20, 0];

  const snapshots = labels.map((lbl, idx) => ({
    ts: now + offsetsMin[idx] * 60000,
    timeLabel: lbl,
    source: "演練走勢",
    races: {},
  }));

  for (const r of meeting.races || []) {
    const horses = r.horses || [];
    if (!horses.length) continue;
    // Deterministic seeded behavior per race
    let seed = (r.race_no * 2654435761 + (r.distance || 1200) * 97) >>> 0;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Pick 1 heavy steamer (重飛), 1 late steamer/place dark horse (位置暗飛), and 1 drifter (回飛)
    const sorted = [...horses].sort((a, b) => (a.market_odds || 10) - (b.market_odds || 10));
    const steamerIdx = Math.min(sorted.length - 1, 1 + Math.floor(rnd() * Math.min(4, sorted.length - 1)));
    const placeSneakIdx = Math.min(sorted.length - 1, 3 + Math.floor(rnd() * Math.min(4, sorted.length - 3)));
    const drifterIdx = Math.floor(rnd() * Math.min(2, sorted.length));
    const steamerNo = sorted[steamerIdx]?.number;
    const placeSneakNo = sorted[placeSneakIdx]?.number !== steamerNo ? sorted[placeSneakIdx]?.number : sorted[0]?.number;
    const drifterNo = sorted[drifterIdx]?.number !== steamerNo ? sorted[drifterIdx]?.number : sorted[sorted.length - 1]?.number;

    const roundOdds = (v) => {
      const c = Math.max(1.5, Math.min(99, v));
      return c < 10 ? Math.round(c * 10) / 10 : Math.round(c);
    };

    const openWin = {};
    for (const h of horses) {
      let base = h.market_odds || 10;
      if (h.number === steamerNo) base = Math.min(28, base * 1.48);
      if (h.number === drifterNo) base = Math.max(2.2, base * 0.72);
      openWin[h.number] = roundOdds(base);
    }

    snapshots.forEach((snap, sIdx) => {
      const frac = sIdx / (snapshots.length - 1);
      const win = {}, pla = {}, hotFav = {}, hkjcDrop = {};
      for (const h of horses) {
        let cur = openWin[h.number];
        const jitter = (rnd() - 0.5) * 0.06;
        if (h.number === steamerNo) {
          // Steady drop + sharp late steam
          const dropMult = 1 - 0.24 * frac - (sIdx >= 4 ? 0.14 * ((sIdx - 3) / 2) : 0);
          cur = openWin[h.number] * dropMult;
          if (sIdx >= 4) hkjcDrop[h.number] = 20;
        } else if (h.number === drifterNo) {
          cur = openWin[h.number] * (1 + 0.44 * frac);
        } else if (h.number === placeSneakNo) {
          cur = openWin[h.number] * (1 - 0.14 * frac + jitter);
        } else {
          cur = openWin[h.number] * (1 + jitter * (0.5 + frac));
        }
        const wVal = roundOdds(cur);
        win[h.number] = wVal;
        let pVal = Math.max(1.2, Math.round((1 + (wVal - 1) * 0.24) * 10) / 10);
        if (h.number === placeSneakNo && sIdx >= 3) {
          // Disproportionately tight Place odds (位置暗飛!)
          pVal = Math.max(1.2, Math.round(pVal * 0.70 * 10) / 10);
        }
        pla[h.number] = pVal;
      }
      // Mark favourite
      let minO = 999, favNo = null;
      for (const [n, o] of Object.entries(win)) {
        if (o < minO) { minO = o; favNo = Number(n); }
      }
      if (favNo) hotFav[favNo] = true;
      snap.races[r.race_no] = {
        win,
        pla,
        hotFav,
        hkjcDrop,
        winPool: Math.round((1800000 + frac * 14500000) / 1000) * 1000,
        plaPool: Math.round((1200000 + frac * 9800000) / 1000) * 1000,
      };
    });
  }

  return {
    mode: "demo",
    snapshots,
    lastCheckMsg: "🧪 已生成 6 個時段（開盤 11:00 → 臨場 13:25）賠率演練走勢，模擬實戰落飛／位置暗飛／回飛分析。",
  };
}

/**
 * Analyze opening-to-current odds movement for a specific race.
 * Returns per-horse smart-money metrics & race-level alerts!
 */
export function analyzeRaceOddsTrend(raceNo, historyObj) {
  const snaps = (historyObj?.snapshots || []).filter((s) => s.races?.[raceNo]?.win);
  if (!snaps.length) {
    return { hasData: false, isDemo: false, snapCount: 0, byHorse: {}, alerts: [], timeline: [] };
  }

  const first = snaps[0].races[raceNo];
  const latest = snaps[snaps.length - 1].races[raceNo];
  const prev = snaps.length >= 2 ? snaps[snaps.length - 2].races[raceNo] : first;
  const isDemo = historyObj.mode === "demo" || snaps[snaps.length - 1].source === "演練走勢";

  const byHorse = {};
  const alerts = [];

  for (const numStr of Object.keys(latest.win)) {
    const num = Number(numStr);
    const curWin = latest.win[num];
    const openWin = first.win[num] ?? curWin;
    const prevWin = prev.win[num] ?? openWin;
    const curPla = latest.pla?.[num] ?? null;
    const openPla = first.pla?.[num] ?? curPla;

    // Positive dropPct = odds shortened (落飛!); Negative = odds drifted (回飛!)
    const dropPct = openWin > 0 ? Math.round(((openWin - curWin) / openWin) * 1000) / 10 : 0;
    const lateDropPct = prevWin > 0 ? Math.round(((prevWin - curWin) / prevWin) * 1000) / 10 : 0;
    const hkjcDrop = latest.hkjcDrop?.[num] || 0;

    // Smart Place Money (位置暗飛): Place odds unusually tight relative to Win odds
    let placeStealth = false;
    if (curWin >= 5.5 && curPla && curPla > 1.0) {
      const expectedPla = 1 + (curWin - 1) * 0.24;
      if (curPla <= expectedPla * 0.78) placeStealth = true;
    }

    let signal = "平穩";
    let signalType = "flat";
    let powerDelta = 0;
    let sigmaDelta = 0;

    if (dropPct >= 28 || hkjcDrop >= 20) {
      signal = lateDropPct >= 14 ? "🔥⚡ 重飛＋臨場急跌" : "🔥 重飛落飛";
      signalType = "hot";
      powerDelta += 3.0;
      sigmaDelta -= 1.1;
    } else if (dropPct >= 16) {
      signal = lateDropPct >= 12 ? "⚡ 臨場落飛" : "🟢 穩步落飛";
      signalType = "warm";
      powerDelta += 1.8;
      sigmaDelta -= 0.6;
    } else if (dropPct <= -35) {
      signal = "🧊 大幅回飛";
      signalType = "cold";
      powerDelta -= 2.6;
      sigmaDelta += 1.4;
    } else if (dropPct <= -20) {
      signal = "❄️ 回飛走弱";
      signalType = "cool";
      powerDelta -= 1.5;
      sigmaDelta += 0.8;
    }

    if (lateDropPct >= 15 && signalType !== "hot") {
      powerDelta += 1.2;
      if (signalType === "flat") {
        signal = "⚡ 臨場急落飛";
        signalType = "warm";
      }
    }

    if (placeStealth) {
      powerDelta += 1.6;
      sigmaDelta -= 0.7;
      signal = signal === "平穩" ? "💎 位置暗飛" : `${signal} · 💎暗位`;
      if (signalType === "flat") signalType = "place";
    }

    const series = snaps.map((s) => ({
      timeLabel: s.timeLabel,
      win: s.races[raceNo]?.win?.[num] ?? null,
      pla: s.races[raceNo]?.pla?.[num] ?? null,
    }));

    byHorse[num] = {
      number: num,
      open_win: openWin,
      cur_win: curWin,
      open_pla: openPla,
      cur_pla: curPla,
      drop_pct: dropPct,
      late_drop_pct: lateDropPct,
      hkjc_drop: hkjcDrop,
      place_stealth: placeStealth,
      hot_fav: Boolean(latest.hotFav?.[num]),
      signal,
      signal_type: signalType,
      power_delta: Math.round(powerDelta * 100) / 100,
      sigma_delta: Math.round(sigmaDelta * 100) / 100,
      series,
    };

    if (signalType !== "flat") {
      alerts.push(byHorse[num]);
    }
  }

  alerts.sort((a, b) => Math.abs(b.power_delta) - Math.abs(a.power_delta));

  return {
    hasData: true,
    isDemo,
    snapCount: snaps.length,
    openTime: snaps[0].timeLabel,
    latestTime: snaps[snaps.length - 1].timeLabel,
    winPool: latest.winPool || 0,
    plaPool: latest.plaPool || 0,
    byHorse,
    alerts: alerts.slice(0, 5),
    timeline: snaps.map((s) => s.timeLabel),
  };
}

/**
 * Draw crisp mobile Canvas line chart of Opening -> Latest WIN odds movement
 * for top 6 horses (top contenders + biggest steamers/drifters).
 */
export function renderOddsMovementChart(canvas, race, standings, trendObj) {
  if (!canvas) return;
  const parent = canvas.parentElement;
  if (!parent) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(280, parent.clientWidth - 2);
  const h = 210;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Dark emerald background
  ctx.fillStyle = "#07130e";
  ctx.fillRect(0, 0, w, h);

  if (!trendObj?.hasData || trendObj.snapCount < 2) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 12px 'Noto Sans TC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      trendObj?.snapCount === 1
        ? "已記錄第 1 次開盤賠率，等下次定時記錄即可顯示走勢曲線"
        : "撳上方「🔄 立即抓馬會賠率」或「🧪 走勢演練」即可繪製開盤至臨場賠率曲線",
      w / 2,
      h / 2
    );
    ctx.textAlign = "left";
    return;
  }

  // Pick top 5-6 horses to plot (top 3 standings + biggest movers)
  const metaMap = new Map((standings || []).map((s) => [s.number, s]));
  const pickedNums = new Set((standings || []).slice(0, 3).map((s) => s.number));
  for (const al of trendObj.alerts || []) {
    if (pickedNums.size < 6) pickedNums.add(al.number);
  }
  const horsesToPlot = [...pickedNums]
    .map((n) => ({ num: n, meta: metaMap.get(n), info: trendObj.byHorse[n] }))
    .filter((x) => x.info && x.info.series.length >= 2);

  const padL = 36, padR = 78, padT = 18, padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  // Use log scale for odds so 2x->5x and 10x->25x are equally readable!
  let minLog = Infinity, maxLog = -Infinity;
  for (const hp of horsesToPlot) {
    for (const pt of hp.info.series) {
      if (pt.win && pt.win > 1) {
        const lg = Math.log(pt.win);
        if (lg < minLog) minLog = lg;
        if (lg > maxLog) maxLog = lg;
      }
    }
  }
  if (!Number.isFinite(minLog)) return;
  minLog = Math.max(Math.log(1.4), minLog - 0.18);
  maxLog = Math.max(minLog + 0.5, maxLog + 0.18);

  // Note: INVERTED Y-axis (LOWER odds = HOTTER = HIGHER UP on chart — standard trading/racing intuition!)
  const yOf = (odds) => {
    const lg = Math.log(Math.max(1.4, odds));
    const norm = (lg - minLog) / (maxLog - minLog);
    return padT + norm * plotH;
  };
  const nPts = trendObj.timeline.length;
  const xOf = (idx) => padL + (idx / Math.max(1, nPts - 1)) * plotW;

  // Grid lines (2x, 4x, 8x, 15x, 30x)
  ctx.font = "600 9.5px ui-monospace, monospace";
  for (const tick of [2, 3, 5, 8, 12, 20, 35]) {
    const lg = Math.log(tick);
    if (lg < minLog || lg > maxLog) continue;
    const yy = yOf(tick);
    ctx.strokeStyle = "rgba(52, 211, 153, 0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(padL + plotW, yy);
    ctx.stroke();

    ctx.fillStyle = "#64748b";
    ctx.textAlign = "right";
    ctx.fillText(`${tick}x`, padL - 5, yy + 3);
  }
  ctx.textAlign = "left";

  // X-axis time labels
  ctx.fillStyle = "#64748b";
  ctx.font = "600 9px 'Noto Sans TC', sans-serif";
  ctx.textAlign = "center";
  const stepX = Math.max(1, Math.ceil(nPts / 5));
  for (let i = 0; i < nPts; i += stepX) {
    ctx.fillText(trendObj.timeline[i].replace("開盤 ", "").replace("臨場 ", ""), xOf(i), h - 8);
  }
  if ((nPts - 1) % stepX !== 0) {
    ctx.fillText(trendObj.timeline[nPts - 1].replace("臨場 ", ""), xOf(nPts - 1), h - 8);
  }
  ctx.textAlign = "left";

  // Hint: higher = lower odds (落飛向上)
  ctx.fillStyle = "rgba(250, 204, 21, 0.72)";
  ctx.font = "700 9px 'Noto Sans TC', sans-serif";
  ctx.fillText("▲ 向上 = 落飛（賠率變熱）", padL + 4, padT + 9);

  // Plot each horse's odds curve
  const lineColors = ["#facc15", "#34d399", "#38bdf8", "#f472b6", "#fb923c", "#a78bfa"];
  const labelSlots = [];

  horsesToPlot.forEach((hp, idx) => {
    const col = lineColors[idx % lineColors.length];
    const pts = hp.info.series;
    ctx.strokeStyle = col;
    ctx.lineWidth = hp.info.signal_type === "hot" ? 2.6 : 1.9;
    ctx.beginPath();
    let started = false;
    let lastX = padL, lastY = padT;
    pts.forEach((pt, pIdx) => {
      if (!pt.win) return;
      const px = xOf(pIdx);
      const py = yOf(pt.win);
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
      lastX = px;
      lastY = py;
    });
    ctx.stroke();

    // Dots on endpoints
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(lastX, lastY, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Non-overlapping right-side label
    let ly = lastY;
    for (const usedY of labelSlots) {
      if (Math.abs(ly - usedY) < 13) ly = usedY + 13;
    }
    ly = Math.max(padT + 8, Math.min(h - padB - 4, ly));
    labelSlots.push(ly);

    ctx.fillStyle = col;
    ctx.font = "700 9.5px 'Noto Sans TC', sans-serif";
    const nameShort = (hp.meta?.name_zh || `${hp.num}號`).slice(0, 4);
    const arrow = hp.info.drop_pct >= 16 ? "🔥" : hp.info.drop_pct <= -20 ? "❄️" : "";
    ctx.fillText(`${hp.num}${nameShort} ${hp.info.cur_win}x${arrow}`, padL + plotW + 5, ly + 3);
  });
}
