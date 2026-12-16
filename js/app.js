import { TrackRenderer } from "./track_renderer.js";
import { enrichMeetingClient, simulateRaceClient } from "./engine.js";
import { parseHkjcPdfFile } from "./pdf_parser.js";

const state = {
  sampleTemplate: null,
  meeting: null,
  simulations: {},
  activeRaceNo: 1,
  activeTab: "tabSim",
  risk: "balanced",
  bankroll: 1800,
};

const $ = (id) => document.getElementById(id);
const els = {
  meetingSub: $("meetingSub"),
  pdfInput: $("pdfInput"),
  raceStrip: $("raceStrip"),
  loadingMask: $("loadingMask"),
  loadingText: $("loadingText"),
  raceBanner: $("raceBanner"),
  rbNo: $("rbNo"),
  rbName: $("rbName"),
  rbPace: $("rbPace"),
  rbMeta: $("rbMeta"),
  playBtn: $("playBtn"),
  resetBtn: $("resetBtn"),
  zoomBtn: $("zoomBtn"),
  resimBtn: $("resimBtn"),
  speedSel: $("speedSel"),
  scrubber: $("scrubber"),
  timeCur: $("timeCur"),
  timeTot: $("timeTot"),
  lbTitle: $("lbTitle"),
  liveList: $("liveList"),
  bankrollInput: $("bankrollInput"),
  raceStakeTotal: $("raceStakeTotal"),
  raceSummary: $("raceSummary"),
  ticketsList: $("ticketsList"),
  horseCards: $("horseCards"),
  dBankroll: $("dBankroll"),
  dTotalStake: $("dTotalStake"),
  dRisk: $("dRisk"),
  statusNote: $("statusNote"),
  bestBetsBox: $("bestBetsBox"),
  dailyRacesBox: $("dailyRacesBox"),
};

const renderer = new TrackRenderer($("trackCanvas"));

function setLoading(show, text = "") {
  els.loadingMask.classList.toggle("hidden", !show);
  if (text) els.loadingText.textContent = text;
}

function fmtClock(sec) {
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(2).padStart(5, "0");
  return `${m}:${s}`;
}

function getStake(ticket) {
  const scale = state.bankroll / 1800;
  const raw =
    state.risk === "conservative"
      ? ticket.stake_conservative
      : state.risk === "aggressive"
      ? ticket.stake_aggressive
      : ticket.stake_balanced;
  if (!raw) return 0;
  return Math.max(10, Math.round((raw * scale) / 10) * 10);
}

function tagClass(tag) {
  if (tag.includes("重心")) return "tag-top";
  if (tag.includes("黑馬")) return "tag-dark";
  if (tag.includes("值搏")) return "tag-value";
  if (tag.includes("次選")) return "tag-steady";
  return "tag-watch";
}

function runAllSimulations(meeting) {
  const enriched = enrichMeetingClient(meeting);
  const perRace = Math.max(100, Math.floor(state.bankroll / Math.max(1, enriched.races.length)));
  const sims = {};
  for (const r of enriched.races) {
    sims[r.race_no] = simulateRaceClient(r, { numSimulations: 800, bankrollPerRace: perRace });
  }
  state.meeting = enriched;
  state.simulations = sims;
  els.meetingSub.textContent = `${enriched.date} · ${enriched.venue} · ${enriched.races.length}場`;
  els.statusNote.textContent = `${enriched.source}｜${enriched.enrichment_status}`;
  renderRaceStrip();
  selectRace(enriched.races[0].race_no);
}

function renderRaceStrip() {
  els.raceStrip.innerHTML = state.meeting.races
    .map(
      (r) => `
    <button class="r-pill ${r.race_no === state.activeRaceNo ? "active" : ""}" data-rno="${r.race_no}">
      <strong>第 ${r.race_no} 場</strong>
      <span>${r.distance}m</span>
    </button>`
    )
    .join("");
  els.raceStrip.querySelectorAll(".r-pill").forEach((b) => {
    b.addEventListener("click", () => selectRace(Number(b.dataset.rno)));
  });
}

function selectRace(rno) {
  state.activeRaceNo = rno;
  renderer.pause();
  els.playBtn.textContent = "▶ 開跑";
  els.raceStrip.querySelectorAll(".r-pill").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.rno) === rno);
  });

  const sim = state.simulations[rno];
  if (!sim) return;

  els.rbNo.textContent = `R${sim.race_no}`;
  els.rbName.textContent = sim.race_name_zh;
  els.rbPace.textContent = `步速：${sim.pace_forecast}`;
  els.rbMeta.textContent = `${sim.venue} · ${sim.race_class} · ${sim.distance}米 · ${sim.going} · ${sim.num_simulations}次模擬`;
  els.timeTot.textContent = fmtClock(sim.replay_duration);
  els.timeCur.textContent = "0:00.00";
  els.scrubber.value = 0;

  renderer.loadSimulation(sim);
  renderBetting(sim);
  renderHorseCards(sim);
  renderDailyPlan();
}

function renderLiveList(frameState, sim) {
  if (!frameState || !sim) return;
  const isFinished = frameState.t >= sim.replay_duration - 0.05;
  const metaMap = new Map(sim.standings.map((s) => [s.number, s]));

  if (isFinished) {
    els.lbTitle.textContent = "🏁 模擬衝線賽果";
    els.liveList.innerHTML = sim.replay_finish
      .map(
        (f) => `
      <div class="lb-row ${f.rank === 1 ? "rank-1" : ""}" data-h="${f.number}">
        <strong class="mono">${f.rank}</strong>
        <span class="silk-dot" style="background:${f.silk_primary};border-color:${f.silk_secondary}">${f.number}</span>
        <div><strong>${f.name_zh}</strong> <span class="muted-xs">${f.jockey}</span></div>
        <span class="mono muted-xs">${f.finish_time}</span>
        <span class="mono" style="text-align:right;color:#facc15;font-size:0.74rem;">${f.margin}</span>
      </div>`
      )
      .join("");
  } else {
    els.lbTitle.textContent = "📡 實時走位與體力";
    const sorted = [...frameState.horses].sort((a, b) => a.rank - b.rank);
    const lProg = sorted[0]?.progress || 0;
    els.liveList.innerHTML = sorted
      .map((fh) => {
        const m = metaMap.get(fh.number);
        const pct = Math.round(fh.stamina * 100);
        const col = fh.stamina > 0.55 ? "#22c55e" : fh.stamina > 0.28 ? "#f59e0b" : "#ef4444";
        const gapL = (((lProg - fh.progress) * sim.distance) / 2.4).toFixed(1);
        return `
      <div class="lb-row ${fh.rank === 1 ? "rank-1" : ""}" data-h="${fh.number}">
        <strong class="mono">${fh.rank}</strong>
        <span class="silk-dot" style="background:${m?.silk_primary || "#10b981"};border-color:${m?.silk_secondary || "#fff"}">${fh.number}</span>
        <div><strong>${m?.name_zh || ""}</strong> <span class="muted-xs">${m?.running_style || ""}</span></div>
        <div class="stam-bar"><div class="stam-fill" style="width:${pct}%;background:${col}"></div></div>
        <span class="mono" style="text-align:right;color:#facc15;font-size:0.74rem;">${fh.rank === 1 ? "領先" : `-${gapL}L`}</span>
      </div>`;
      })
      .join("");
  }

  els.liveList.querySelectorAll(".lb-row").forEach((row) => {
    row.addEventListener("click", () => {
      const n = Number(row.dataset.h);
      renderer.setHighlightHorse(renderer.highlightHorse === n ? null : n);
    });
  });
}

function renderBetting(sim) {
  els.raceSummary.textContent = sim.summary_zh;
  let total = 0;
  els.ticketsList.innerHTML = sim.tickets
    .map((t) => {
      const stake = getStake(t);
      total += stake;
      const evStr = `${t.expected_ev >= 0 ? "+" : ""}${(t.expected_ev * 100).toFixed(1)}%`;
      return `
      <div class="ticket-card ${stake === 0 ? "skipped" : ""}">
        <div class="t-top">
          <span class="pool-tag">${t.pool}</span>
          <span class="t-stake">${stake > 0 ? `HK$${stake}` : "保守略過"}</span>
        </div>
        <div class="t-sel">${t.selection}</div>
        <div class="t-rat">${t.rationale}（信心：${t.confidence}｜EV ${evStr}）</div>
      </div>`;
    })
    .join("");
  els.raceStakeTotal.textContent = `HK$${total.toLocaleString()}`;
}

function renderHorseCards(sim) {
  els.horseCards.innerHTML = sim.standings
    .map((s, idx) => {
      const evStr = `${s.ev >= 0 ? "+" : ""}${(s.ev * 100).toFixed(0)}%`;
      return `
      <div class="h-card">
        <div class="h-top">
          <span class="silk-dot" style="background:${s.silk_primary};border-color:${s.silk_secondary}">${s.number}</span>
          <div class="h-title">
            <strong>#${idx + 1} ${s.name_zh}</strong>
            <div class="muted-xs">${s.draw}檔 · ${s.jockey} / ${s.trainer} · ${s.weight}磅(${s.rating}分) · ${s.running_style}</div>
          </div>
          <span class="tag-badge ${tagClass(s.tag)}">${s.tag}</span>
        </div>
        <div class="h-metrics">
          <div><span>勝率</span><strong style="color:#facc15">${s.win_prob}%</strong></div>
          <div><span>入Q / 上名</span><strong>${s.q_prob}% / ${s.place_prob}%</strong></div>
          <div><span>盤口賠率</span><strong>${s.market_odds}x</strong></div>
          <div><span>值搏 EV</span><strong class="${s.ev >= 0 ? "ev-pos" : ""}">${evStr}</strong></div>
        </div>
        <div class="muted-xs">${s.comment_zh}${s.conghua_trained ? " · 🟦從化" : ""}${s.vet_flag ? ` · ⚠️${s.vet_flag}` : ""}</div>
      </div>`;
    })
    .join("");
}

function renderDailyPlan() {
  if (!state.meeting) return;
  const riskLabel = { conservative: "保守", balanced: "穩健", aggressive: "進取" }[state.risk];
  els.dBankroll.textContent = `HK$${state.bankroll.toLocaleString()}`;
  els.dRisk.textContent = riskLabel;

  let grand = 0;
  const topList = [];
  const rows = [];

  for (const r of state.meeting.races) {
    const sim = state.simulations[r.race_no];
    if (!sim) continue;
    const rStake = sim.tickets.reduce((acc, t) => acc + getStake(t), 0);
    grand += rStake;
    const top1 = sim.standings[0];
    topList.push({ rno: r.race_no, dist: r.distance, h: top1 });
    rows.push(`
      <div class="daily-race-row" data-jump="${r.race_no}">
        <div>
          <span class="rb-badge" style="margin-right:6px;">R${r.race_no}</span>
          <strong>${top1.number}號 ${top1.name_zh}</strong>
          <div class="muted-xs">${r.distance}m · 勝率 ${top1.win_prob}% · 盤口 ${top1.market_odds}x</div>
        </div>
        <div style="text-align:right;">
          <strong class="mono" style="color:#facc15">HK$${rStake}</strong>
          <div class="muted-xs">點此觀看 →</div>
        </div>
      </div>`);
  }

  els.dTotalStake.textContent = `HK$${grand.toLocaleString()}`;
  els.dailyRacesBox.innerHTML = rows.join("");

  topList.sort((a, b) => b.h.win_prob - a.h.win_prob);
  els.bestBetsBox.innerHTML = topList
    .slice(0, 3)
    .map(
      (x, i) => `
    <div class="best-card">
      <div class="muted-xs">⭐ 全日第 ${i + 1} 重心 · 第 ${x.rno} 場 (${x.dist}m)</div>
      <strong style="display:block;margin:4px 0;color:#fef08a;font-size:1rem;">${x.h.number}號 ${x.h.name_zh}（${x.h.jockey}）</strong>
      <div class="muted-xs">勝率 <strong style="color:#4ade80">${x.h.win_prob}%</strong> ｜ 入Q ${x.h.q_prob}% ｜ 盤口 ${x.h.market_odds}倍</div>
    </div>`
    )
    .join("");

  els.dailyRacesBox.querySelectorAll(".daily-race-row").forEach((el) => {
    el.addEventListener("click", () => {
      selectRace(Number(el.dataset.jump));
      switchTab("tabSim");
    });
  });
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === tabId));
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.tab === tabId));
  els.raceBanner.classList.toggle("hidden", tabId === "tabDaily");
  if (tabId === "tabSim") {
    setTimeout(() => renderer.render(), 40);
  }
}

// Renderer hooks
renderer.onFrameUpdate = (fs) => {
  const sim = state.simulations[state.activeRaceNo];
  if (!sim || !fs) return;
  els.timeCur.textContent = fmtClock(fs.t);
  els.scrubber.value = Math.round(Math.min(1, fs.t / sim.replay_duration) * 1000);
  renderLiveList(fs, sim);
};
renderer.onFinish = () => {
  els.playBtn.textContent = "▶ 重播";
};

// Events
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

els.playBtn.addEventListener("click", () => {
  if (renderer.isPlaying) {
    renderer.pause();
    els.playBtn.textContent = "▶ 繼續";
  } else {
    renderer.play();
    els.playBtn.textContent = "⏸ 暫停";
  }
});

els.resetBtn.addEventListener("click", () => {
  renderer.reset();
  els.playBtn.textContent = "▶ 開跑";
});

els.zoomBtn.addEventListener("click", () => {
  const next = !renderer.autoZoom;
  renderer.setAutoZoom(next);
  els.zoomBtn.textContent = next ? "🎥 特寫：開" : "🎥 特寫：關";
});

els.speedSel.addEventListener("change", (e) => renderer.setSpeed(parseFloat(e.target.value)));

els.scrubber.addEventListener("input", (e) => {
  renderer.pause();
  els.playBtn.textContent = "▶ 繼續";
  renderer.seek(Number(e.target.value) / 1000);
});

els.resimBtn.addEventListener("click", () => {
  const race = state.meeting?.races.find((r) => r.race_no === state.activeRaceNo);
  if (!race) return;
  const perRace = Math.max(100, Math.floor(state.bankroll / state.meeting.races.length));
  const seed = Math.floor(Math.random() * 9000000) + 100000;
  state.simulations[race.race_no] = simulateRaceClient(race, {
    numSimulations: 800,
    bankrollPerRace: perRace,
    scenarioSeed: seed,
  });
  selectRace(race.race_no);
  renderer.play();
  els.playBtn.textContent = "⏸ 暫停";
});

document.querySelectorAll(".risk-btn").forEach((b) => {
  b.addEventListener("click", () => {
    state.risk = b.dataset.risk;
    document.querySelectorAll(".risk-btn").forEach((x) => x.classList.toggle("active", x === b));
    const sim = state.simulations[state.activeRaceNo];
    if (sim) renderBetting(sim);
    renderDailyPlan();
  });
});

els.bankrollInput.addEventListener("change", (e) => {
  state.bankroll = Math.max(100, Math.min(500000, Number(e.target.value) || 1800));
  e.target.value = state.bankroll;
  const sim = state.simulations[state.activeRaceNo];
  if (sim) renderBetting(sim);
  renderDailyPlan();
});

els.pdfInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  setLoading(true, `手機正在解析 ${file.name} 並模擬全部場次...`);
  try {
    const parsed = await parseHkjcPdfFile(file, state.sampleTemplate);
    runAllSimulations(parsed);
    switchTab("tabSim");
  } catch (err) {
    alert(`解析失敗：${err.message}`);
  } finally {
    setLoading(false);
    e.target.value = "";
  }
});

// Register PWA Service Worker
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// Startup: load built-in 2026-12-16 9-race meeting JSON
(async () => {
  setLoading(true, "正在載入 2026-12-16 跑馬地夜賽 (9場) 並執行蒙地卡羅模擬...");
  try {
    const resp = await fetch("./data/sample_meeting.json");
    const data = await resp.json();
    state.sampleTemplate = structuredClone(data);
    runAllSimulations(data);
  } catch (err) {
    els.meetingSub.textContent = `載入失敗：${err.message}`;
  } finally {
    setLoading(false);
  }
})();
