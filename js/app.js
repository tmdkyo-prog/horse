import { TrackRenderer } from "./track_renderer.js";
import {
  enrichMeetingClient,
  simulateRaceClient,
  buildTicketsForMode,
  buildParlayRecommendations,
  calcTicketStakeInfo,
  PLAYSTYLE_PRESETS,
  buildPlaystylePresetPick,
} from "./engine.js";
import { parseHkjcPdfFile } from "./pdf_parser.js";
import { exportBettingPlanPdf } from "./pdf_exporter.js";
import {
  loadOddsHistory,
  saveOddsHistory,
  clearOddsHistory,
  fetchHkjcMeetingOdds,
  generateDemoOddsTimeline,
  analyzeRaceOddsTrend,
  renderOddsMovementChart,
} from "./odds_tracker.js";
import {
  parseRacePostTime,
  formatCountdown,
  computeRaceSchedule,
  resolveExpertMood,
  renderExpertAvatarSvg,
  buildExpertBriefing,
  answerExpertQuestion,
  playReminderChime,
  speakExpertVoice,
  stopExpertVoice,
  sendBrowserNotification,
  getAdaptiveOddsIntervalInfo,
  buildLiveUpdateDiff,
} from "./betting_expert.js";
import {
  loadLedgerEntries,
  saveLedgerEntries,
  loadLedgerTombstones,
  saveLedgerTombstones,
  recordLedgerDeletion,
  mergeLedgerData,
  exportSyncBackupJson,
  parseSyncBackupJson,
  findLedgerBySourceKey,
  toggleTicketInLedger,
  addManualLedgerEntry,
  settleLedgerEntry,
  settleRaceRemainingAsLose,
  deleteLedgerEntry,
  computeLedgerStats,
  exportLedgerCsv,
} from "./betting_ledger.js";
import {
  DEFAULT_GROK_CFG,
  loadGrokConfig,
  saveGrokConfig,
  testGrokConnection,
  askGrokDeepAnalysis,
  askGrokFreeQuestion,
} from "./grok_advisor.js";
import {
  makeRaceResultKey,
  loadRaceResults,
  saveRaceResults,
  mergeRaceResults,
  fetchHkjcOfficialResult,
  evaluateLedgerEntryWithResult,
  computeMeetingScorecard,
} from "./race_results.js";

const state = {
  sampleTemplate: null,
  meeting: null,
  simulations: {},
  raceModeOverrides: {},
  oddsHistory: { mode: "none", snapshots: [], lastCheckMsg: "" },
  oddsTrendsByRace: {},
  oddsAutoIntervalMin: 10,
  oddsTimerId: null,
  lastOddsFetchTs: 0,
  isFetchingOdds: false,
  isSavedUpload: false,
  activeRaceNo: 1,
  activeTab: "tabSim",
  risk: "balanced",
  bankroll: 1800,
  // Expert Persona & Pre-Race Reminder state
  reminderLeadMin: 10,
  reminderSoundOn: true,
  demoCountdown: null, // { raceNo, targetMs }
  alertedStages: {},
  dismissedStages: {},
  activeToast: null, // { raceNo, stageKey }
  expertChatByRace: {},
  placedTickets: {}, // key: `${meetingId}_R${raceNo}_${idx}` -> true
  ledgerEntries: [],
  ledgerFilterDate: "all",
  ledgerFilterStatus: "all",
  ledgerSettlingId: null,
  activePresetId: "qpl_1",
  presetUnitStake: 10,
  extSyncConnected: false,
  lastSyncAt: 0,
  liveDiffByRace: {},
  grokCfg: { ...DEFAULT_GROK_CFG },
  grokAnalysisByRace: {},
  grokBusy: false,
  raceResults: {},
  resSelectedRaceNo: 1,
  isSpeaking: false,
  lastVoiceText: "",
  scheduleTimerId: null,
  lastSchedule: null,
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
  betModeBadge: $("betModeBadge"),
  raceSummary: $("raceSummary"),
  ticketsList: $("ticketsList"),
  horseCards: $("horseCards"),
  dBankroll: $("dBankroll"),
  dTotalStake: $("dTotalStake"),
  dRisk: $("dRisk"),
  statusNote: $("statusNote"),
  bestBetsBox: $("bestBetsBox"),
  dailyRacesBox: $("dailyRacesBox"),
  parlayBox: $("parlayBox"),
  parlayStakeBadge: $("parlayStakeBadge"),
  goParlayBtn: $("goParlayBtn"),
  exportPdfBetBtn: $("exportPdfBetBtn"),
  exportPdfDailyBtn: $("exportPdfDailyBtn"),
  clearSavedBtn: $("clearSavedBtn"),
  rbOddsStatus: $("rbOddsStatus"),
  quickOddsBtn: $("quickOddsBtn"),
  oddsStatusLine: $("oddsStatusLine"),
  oddsAlertsBox: $("oddsAlertsBox"),
  oddsChartCanvas: $("oddsChartCanvas"),
  fetchOddsBtn: $("fetchOddsBtn"),
  oddsAutoSel: $("oddsAutoSel"),
  demoOddsBtn: $("demoOddsBtn"),
  clearOddsBtn: $("clearOddsBtn"),
  // Expert Persona & Pre-Race Alert DOM
  expertHeroCard: $("expertHeroCard"),
  expertAvatar: $("expertAvatar"),
  expertTitle: $("expertTitle"),
  expertMoodBadge: $("expertMoodBadge"),
  expertClockLine: $("expertClockLine"),
  expertVoiceBtn: $("expertVoiceBtn"),
  expertFetchOddsBtn: $("expertFetchOddsBtn"),
  expertLiveStatus: $("expertLiveStatus"),
  expertDiffBanner: $("expertDiffBanner"),
  expertHeadline: $("expertHeadline"),
  expertSpeechBody: $("expertSpeechBody"),
  expertAskChips: $("expertAskChips"),
  expertChatLog: $("expertChatLog"),
  reminderStatusTxt: $("reminderStatusTxt"),
  demoAlertBtn: $("demoAlertBtn"),
  reminderLeadSel: $("reminderLeadSel"),
  reminderSoundBtn: $("reminderSoundBtn"),
  notifyPermBtn: $("notifyPermBtn"),
  placedSummary: $("placedSummary"),
  ticketsCountHint: $("ticketsCountHint"),
  expertAlertToast: $("expertAlertToast"),
  eatAvatar: $("eatAvatar"),
  eatTitle: $("eatTitle"),
  eatCountdown: $("eatCountdown"),
  eatMsg: $("eatMsg"),
  eatCloseBtn: $("eatCloseBtn"),
  eatGoBtn: $("eatGoBtn"),
  eatOddsBtn: $("eatOddsBtn"),
  eatVoiceBtn: $("eatVoiceBtn"),
  navExpertBadge: $("navExpertBadge"),
  navLedgerBadge: $("navLedgerBadge"),
  // Betting Ledger DOM
  lTotalStake: $("lTotalStake"),
  lTotalPayout: $("lTotalPayout"),
  lNetProfit: $("lNetProfit"),
  lRoiWin: $("lRoiWin"),
  lPendingLine: $("lPendingLine"),
  toggleManualBetBtn: $("toggleManualBetBtn"),
  exportLedgerCsvBtn: $("exportLedgerCsvBtn"),
  manualBetForm: $("manualBetForm"),
  mbRaceNo: $("mbRaceNo"),
  mbPool: $("mbPool"),
  mbLines: $("mbLines"),
  mbUnit: $("mbUnit"),
  mbSelection: $("mbSelection"),
  mbCalcTotal: $("mbCalcTotal"),
  saveManualBetBtn: $("saveManualBetBtn"),
  ledgerDateFilter: $("ledgerDateFilter"),
  ledgerStatusFilter: $("ledgerStatusFilter"),
  ledgerList: $("ledgerList"),
  presetChips: $("presetChips"),
  presetUnitBar: $("presetUnitBar"),
  presetResultBox: $("presetResultBox"),
  syncStatusPill: $("syncStatusPill"),
  exportSyncBtn: $("exportSyncBtn"),
  importSyncBtn: $("importSyncBtn"),
  importSyncFile: $("importSyncFile"),
  // Grok AI DOM
  grokDeepBtn: $("grokDeepBtn"),
  grokCfgToggleBtn: $("grokCfgToggleBtn"),
  grokConfigPanel: $("grokConfigPanel"),
  grokConnBadge: $("grokConnBadge"),
  grokApiKeyInput: $("grokApiKeyInput"),
  grokModelSel: $("grokModelSel"),
  grokCustomModelInput: $("grokCustomModelInput"),
  grokBaseUrlInput: $("grokBaseUrlInput"),
  grokSaveCfgBtn: $("grokSaveCfgBtn"),
  grokTestConnBtn: $("grokTestConnBtn"),
  grokCfgStatus: $("grokCfgStatus"),
  grokAnalysisBox: $("grokAnalysisBox"),
  grokAskInput: $("grokAskInput"),
  grokAskBtn: $("grokAskBtn"),
  // Race Results & Settlement DOM
  resRaceSel: $("resRaceSel"),
  fetchHkjcResBtn: $("fetchHkjcResBtn"),
  res1: $("res1"),
  res2: $("res2"),
  res3: $("res3"),
  res4: $("res4"),
  saveResBtn: $("saveResBtn"),
  autoSettleRaceBtn: $("autoSettleRaceBtn"),
  resStatusTxt: $("resStatusTxt"),
  resSettlePreview: $("resSettlePreview"),
  scorecardBox: $("scorecardBox"),
};

// Persistent Storage Helpers (localStorage + IndexedDB dual-layer for mobile Safari/Chrome)
const STORAGE_MEETING_KEY = "hkjc_uploaded_meeting_v2";
const STORAGE_PREFS_KEY = "hkjc_user_prefs_v2";
const STORAGE_PLACED_KEY = "hkjc_placed_tickets_v1";
const STORAGE_SYNC_META_KEY = "hkjc_sync_meta_v1";
const SYNC_CHANNEL = "SHENGOR_SYNC_V1";

function idbOpen() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no idb"));
    const req = indexedDB.open("hkjc_sim_store", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, val) {
  try {
    const db = await idbOpen();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(val, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

async function idbGet(key) {
  try {
    const db = await idbOpen();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readonly");
      const req = tx.objectStore("kv").get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbDel(key) {
  try {
    const db = await idbOpen();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").delete(key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

function loadLocalSyncMeta() {
  try {
    const raw = localStorage.getItem(STORAGE_SYNC_META_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveLocalSyncMeta(patch) {
  const next = { ...loadLocalSyncMeta(), ...(patch || {}), lastSyncAt: Date.now() };
  try {
    localStorage.setItem(STORAGE_SYNC_META_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

function updateSyncStatusUI(customMsg = "") {
  if (!els.syncStatusPill) return;
  if (customMsg) {
    els.syncStatusPill.textContent = customMsg;
    els.syncStatusPill.classList.toggle("connected", state.extSyncConnected);
    return;
  }
  if (state.extSyncConnected) {
    const tStr = state.lastSyncAt
      ? new Date(state.lastSyncAt).toLocaleTimeString("zh-HK", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" })
      : "即時";
    els.syncStatusPill.textContent = `🔗 已自動同步桌面 eWin 插件（${tStr}）`;
    els.syncStatusPill.classList.add("connected");
  } else {
    els.syncStatusPill.textContent = "📱 跨裝置同步：同電腦裝 eWin 插件即自動同步（手機可用匯出／匯入）";
    els.syncStatusPill.classList.remove("connected");
  }
}

function pushStateToExtBridge(payload) {
  if (!state.extSyncConnected) return;
  try {
    window.postMessage({ channel: SYNC_CHANNEL, dir: "web->ext", type: "PUSH_STATE", payload }, "*");
  } catch {}
}

async function persistAndSyncLedger(nextEntries, { deletedId = null } = {}) {
  let tombstones = await loadLedgerTombstones();
  if (deletedId) {
    tombstones = (await recordLedgerDeletion(deletedId)) || tombstones;
  }
  state.ledgerEntries = await saveLedgerEntries(nextEntries);
  pushStateToExtBridge({ ledger: state.ledgerEntries, tombstones });
  return state.ledgerEntries;
}

async function saveUploadedMeeting(meeting, { fromSync = false, savedAt = null } = {}) {
  const ts = savedAt || Date.now();
  const payload = { savedAt: ts, meeting };
  try {
    localStorage.setItem(STORAGE_MEETING_KEY, JSON.stringify(payload));
  } catch (e) {
    console.warn("localStorage quota warning, using IndexedDB:", e);
  }
  await idbSet(STORAGE_MEETING_KEY, payload);
  const meta = saveLocalSyncMeta({ meetingUpdatedAt: ts });
  if (!fromSync) {
    pushStateToExtBridge({ meeting, meta });
  }
}

async function loadSavedMeeting() {
  try {
    const raw = localStorage.getItem(STORAGE_MEETING_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.meeting?.races?.length) return parsed.meeting;
    }
  } catch {}
  const fromIdb = await idbGet(STORAGE_MEETING_KEY);
  if (fromIdb?.meeting?.races?.length) return fromIdb.meeting;
  return null;
}

async function clearSavedMeeting({ fromSync = false, clearedAt = null } = {}) {
  const ts = clearedAt || Date.now();
  try {
    localStorage.removeItem(STORAGE_MEETING_KEY);
  } catch {}
  await idbDel(STORAGE_MEETING_KEY);
  const meta = saveLocalSyncMeta({ meetingClearedAt: ts });
  if (!fromSync) {
    pushStateToExtBridge({ meeting: null, meta });
  }
}

function saveUserPrefs({ fromSync = false, updatedAt = null } = {}) {
  const prefsObj = {
    bankroll: state.bankroll,
    risk: state.risk,
    activeRaceNo: state.activeRaceNo,
    oddsAutoIntervalMin: state.oddsAutoIntervalMin,
    reminderLeadMin: state.reminderLeadMin,
    reminderSoundOn: state.reminderSoundOn,
    activePresetId: state.activePresetId,
    presetUnitStake: state.presetUnitStake,
  };
  try {
    localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefsObj));
  } catch {}
  const meta = saveLocalSyncMeta({ prefsUpdatedAt: updatedAt || Date.now() });
  if (!fromSync) {
    pushStateToExtBridge({ prefs: prefsObj, meta });
  }
}

async function applyRemoteSyncSnapshot(remote, { pushMergedBack = false } = {}) {
  if (!remote || typeof remote !== "object") return;
  const localMeta = loadLocalSyncMeta();
  const rMeta = remote.meta || {};
  let needBetRender = false;

  // 1. Merge Ledger + Tombstones (only persist if actually changed!)
  const localTomb = await loadLedgerTombstones();
  const prevLedgerJson = JSON.stringify(state.ledgerEntries || []);
  const prevTombJson = JSON.stringify(localTomb || {});
  const merged = mergeLedgerData(state.ledgerEntries, localTomb, remote.ledger || [], remote.tombstones || {});
  if (JSON.stringify(merged.entries) !== prevLedgerJson) {
    state.ledgerEntries = await saveLedgerEntries(merged.entries);
    needBetRender = true;
  } else {
    state.ledgerEntries = merged.entries;
  }
  if (JSON.stringify(merged.tombstones) !== prevTombJson) {
    await saveLedgerTombstones(merged.tombstones);
  }

  // 2. Sync Uploaded PDF Meeting (newest timestamp wins)
  const localUpd = Number(localMeta.meetingUpdatedAt || 0);
  const localClr = Number(localMeta.meetingClearedAt || 0);
  const remUpd = Number(rMeta.meetingUpdatedAt || 0);
  const remClr = Number(rMeta.meetingClearedAt || 0);
  const localSavedMeeting = state.isSavedUpload ? state.meeting : await loadSavedMeeting();

  if (remote.meeting?.races?.length && remUpd > localUpd && remUpd >= remClr && remUpd >= localClr) {
    await saveUploadedMeeting(remote.meeting, { fromSync: true, savedAt: remUpd });
    if (state.sampleTemplate) {
      runAllSimulations(remote.meeting, { preferredRaceNo: state.activeRaceNo, isSavedUpload: true });
    }
  } else if (!remote.meeting && remClr > localUpd && remClr > localClr && state.isSavedUpload) {
    await clearSavedMeeting({ fromSync: true, clearedAt: remClr });
    if (state.sampleTemplate) {
      runAllSimulations(structuredClone(state.sampleTemplate), { isSavedUpload: false });
    }
  }

  // 3. Sync Shared Prefs (newest timestamp wins)
  const localPrefsTs = Number(localMeta.prefsUpdatedAt || 0);
  const remPrefsTs = Number(rMeta.prefsUpdatedAt || 0);
  if (remote.prefs && remPrefsTs > localPrefsTs) {
    const p = remote.prefs;
    if (p.bankroll >= 100) {
      state.bankroll = p.bankroll;
      if (els.bankrollInput) els.bankrollInput.value = p.bankroll;
    }
    if (["conservative", "balanced", "aggressive"].includes(p.risk)) {
      state.risk = p.risk;
      document.querySelectorAll(".risk-btn").forEach((x) => x.classList.toggle("active", x.dataset.risk === state.risk));
    }
    if (typeof p.reminderLeadMin === "number") state.reminderLeadMin = p.reminderLeadMin;
    if (typeof p.reminderSoundOn === "boolean") state.reminderSoundOn = p.reminderSoundOn;
    if (p.activePresetId) state.activePresetId = p.activePresetId;
    if (p.presetUnitStake >= 10) state.presetUnitStake = p.presetUnitStake;
    saveUserPrefs({ fromSync: true, updatedAt: remPrefsTs });
    updateReminderControlsUI();
    needBetRender = true;
  }

  // 4. Sync Grok Config (newest timestamp wins, preserve local key if remote omitted)
  if (remote.grokCfg && typeof remote.grokCfg === "object") {
    const remGrokTs = Number(remote.grokCfg.updatedAt || 0);
    const locGrokTs = Number(state.grokCfg?.updatedAt || 0);
    if (remGrokTs > locGrokTs) {
      const nextCfg = {
        ...state.grokCfg,
        ...remote.grokCfg,
        apiKey: remote.grokCfg.apiKey || state.grokCfg?.apiKey || "",
      };
      state.grokCfg = await saveGrokConfig(nextCfg);
      updateGrokConfigUI();
    }
  }

  // 5. Sync Official Race Results (per-race newest timestamp wins)
  if (remote.raceResults && typeof remote.raceResults === "object") {
    const prevResJson = JSON.stringify(state.raceResults || {});
    const mergedRes = mergeRaceResults(state.raceResults, remote.raceResults);
    if (JSON.stringify(mergedRes) !== prevResJson) {
      state.raceResults = await saveRaceResults(mergedRes);
    }
  }

  renderLedger();
  const sim = state.simulations[state.activeRaceNo];
  if (sim) renderBetting(sim);
  if (needBetRender) renderDailyPlan();

  state.lastSyncAt = Date.now();
  updateSyncStatusUI();

  // Push merged superset back on initial handshake so both sides match identically
  if (pushMergedBack) {
    const finalMeta = loadLocalSyncMeta();
    const activeSaved = state.isSavedUpload ? state.meeting : localSavedMeeting;
    pushStateToExtBridge({
      ledger: state.ledgerEntries,
      tombstones: merged.tombstones,
      meeting: activeSaved || null,
      prefs: {
        bankroll: state.bankroll,
        risk: state.risk,
        reminderLeadMin: state.reminderLeadMin,
        reminderSoundOn: state.reminderSoundOn,
        activePresetId: state.activePresetId,
        presetUnitStake: state.presetUnitStake,
      },
      grokCfg: state.grokCfg,
      raceResults: state.raceResults,
      meta: finalMeta,
    });
  }
}

function loadUserPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function loadPlacedTickets() {
  try {
    const raw = localStorage.getItem(STORAGE_PLACED_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function savePlacedTickets() {
  try {
    localStorage.setItem(STORAGE_PLACED_KEY, JSON.stringify(state.placedTickets));
  } catch {}
}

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

function getStakeInfo(ticket) {
  return calcTicketStakeInfo(ticket, state.bankroll, state.risk);
}

function getStake(ticket) {
  return getStakeInfo(ticket).totalStake;
}

function tagClass(tag) {
  if (tag.includes("重心")) return "tag-top";
  if (tag.includes("黑馬")) return "tag-dark";
  if (tag.includes("值搏")) return "tag-value";
  if (tag.includes("次選")) return "tag-steady";
  return "tag-watch";
}

function computeAllOddsTrends(meeting, historyObj) {
  const map = {};
  for (const r of meeting.races || []) {
    map[r.race_no] = analyzeRaceOddsTrend(r.race_no, historyObj);
  }
  return map;
}

function runAllSimulations(meeting, { preferredRaceNo = null, isSavedUpload = false, keepOverrides = false } = {}) {
  if (!keepOverrides) state.raceModeOverrides = {};
  state.isSavedUpload = isSavedUpload;
  state.oddsHistory = loadOddsHistory(meeting.meeting_id);
  state.oddsTrendsByRace = computeAllOddsTrends(meeting, state.oddsHistory);

  const enriched = enrichMeetingClient(meeting, state.oddsTrendsByRace);
  const sims = {};
  for (const r of enriched.races) {
    sims[r.race_no] = simulateRaceClient(r, { numSimulations: 800, bankrollPerRace: 200 });
  }
  state.meeting = enriched;
  state.simulations = sims;
  els.meetingSub.textContent = `${enriched.date} · ${enriched.venue} · ${enriched.races.length}場${isSavedUpload ? "（已儲存）" : ""}`;
  els.statusNote.textContent = `${enriched.source}｜${enriched.enrichment_status}${isSavedUpload ? "｜✅ 已自動記住，重開免重傳" : ""}`;
  if (els.clearSavedBtn) els.clearSavedBtn.classList.toggle("hidden", !isSavedUpload);
  renderRaceStrip();
  const targetRace =
    preferredRaceNo && enriched.races.some((r) => r.race_no === preferredRaceNo)
      ? preferredRaceNo
      : enriched.races[0].race_no;
  state.resSelectedRaceNo = targetRace;
  selectRace(targetRace);
  renderResultsPanel();
}

function renderRaceStrip() {
  const sched = computeRaceSchedule(state.meeting, { demoOverride: state.demoCountdown });
  state.lastSchedule = sched;
  els.raceStrip.innerHTML = state.meeting.races
    .map((r, idx) => {
      const pt = parseRacePostTime(r, state.meeting, idx);
      const item = sched.byRace[r.race_no];
      const urgCls =
        item?.phase === "urgent" || item?.phase === "post"
          ? "is-urgent"
          : item?.phase === "soon"
          ? "is-soon"
          : "";
      return `
    <button class="r-pill ${r.race_no === state.activeRaceNo ? "active" : ""} ${urgCls}" data-rno="${r.race_no}">
      <strong>第 ${r.race_no} 場</strong>
      <span>${r.surface && r.surface.includes("全天候") ? "泥 " : ""}${r.distance}m</span>
      <span class="r-time">${pt.label}${item?.isDemo ? " 🔔" : ""}</span>
    </button>`;
    })
    .join("");
  els.raceStrip.querySelectorAll(".r-pill").forEach((b) => {
    b.addEventListener("click", () => selectRace(Number(b.dataset.rno)));
  });
}

function selectRace(rno) {
  state.activeRaceNo = rno;
  saveUserPrefs();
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
  const surfTag = sim.surface && sim.surface.includes("全天候") ? "全天候泥地" : "草地";
  els.rbMeta.textContent = `${sim.venue} · ${sim.race_class} · ${sim.distance}米 ${surfTag} · ${sim.going} · ${sim.num_simulations}次模擬`;
  els.timeTot.textContent = fmtClock(sim.replay_duration);
  els.timeCur.textContent = "0:00.00";
  els.scrubber.value = 0;

  renderer.loadSimulation(sim);
  renderBetting(sim);
  renderHorseCards(sim);
  renderOddsPanel(sim);
  renderDailyPlan();
}

function renderOddsPanel(sim) {
  if (!sim || !state.meeting) return;
  const race = state.meeting.races.find((r) => r.race_no === sim.race_no);
  const trend = state.oddsTrendsByRace[sim.race_no] || { hasData: false, snapCount: 0, alerts: [] };
  const sched = state.lastSchedule || computeRaceSchedule(state.meeting, { demoOverride: state.demoCountdown });
  const adaptInfo = getAdaptiveOddsIntervalInfo(sched, state.oddsAutoIntervalMin, sim.race_no);
  const autoTxt = adaptInfo.enabled ? `｜${adaptInfo.shortLabel || `每${state.oddsAutoIntervalMin}分`}自動更新` : "｜定時關";

  if (els.clearOddsBtn) els.clearOddsBtn.classList.toggle("hidden", !trend.hasData);

  if (trend.hasData) {
    const modeTag = trend.isDemo ? "🧪 走勢演練" : "🟢 HKJC即時";
    const poolStr = trend.winPool > 0 ? `｜獨贏池 HK$${(trend.winPool / 1e6).toFixed(1)}M` : "";
    if (els.rbOddsStatus) {
      els.rbOddsStatus.textContent = `${modeTag}（已記 ${trend.snapCount} 次｜${trend.openTime}→${trend.latestTime}）`;
    }
    if (els.oddsStatusLine) {
      els.oddsStatusLine.textContent = `${modeTag}：已記錄 ${trend.snapCount} 個時段（${trend.openTime} → ${trend.latestTime}）${poolStr}${autoTxt}`;
    }
  } else {
    if (els.rbOddsStatus) {
      els.rbOddsStatus.textContent = `⚪ 賠率：模型估算${state.oddsAutoIntervalMin > 0 ? `（定時監控開）` : ""}`;
    }
    if (els.oddsStatusLine) {
      els.oddsStatusLine.textContent =
        state.oddsHistory?.lastCheckMsg ||
        `⚪ 尚未抓取馬會即時賠率${autoTxt}。賽日開盤後撳「抓馬會即時賠率」，或撳「🧪 走勢演練」體驗落飛分析！`;
    }
  }

  if (els.oddsAlertsBox) {
    const metaMap = new Map(sim.standings.map((s) => [s.number, s]));
    if (trend.alerts?.length) {
      els.oddsAlertsBox.innerHTML = trend.alerts
        .map((al) => {
          const m = metaMap.get(al.number);
          const cls =
            al.signal_type === "hot"
              ? "odds-hot"
              : al.signal_type === "warm"
              ? "odds-warm"
              : al.signal_type === "place"
              ? "odds-place"
              : "odds-cold";
          const pctStr =
            al.drop_pct > 0 ? `-${al.drop_pct}%` : al.drop_pct < 0 ? `+${Math.abs(al.drop_pct)}%` : "";
          return `<span class="odds-chip ${cls}">${al.signal} ${al.number}號${m?.name_zh || ""} ${al.open_win}→${al.cur_win}x ${pctStr}</span>`;
        })
        .join("");
    } else {
      els.oddsAlertsBox.innerHTML = "";
    }
  }

  if (els.oddsChartCanvas && state.activeTab === "tabData") {
    renderOddsMovementChart(els.oddsChartCanvas, race, sim.standings, trend);
  }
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

function getTicketRoleInfo(ticket, idx) {
  if (ticket.pool.includes("保險")) return { label: "🛡️ 神哥保險飛", cls: "role-ins" };
  if (ticket.pool.includes("單T")) return { label: "🏆 單T精選", cls: "role-fun" };
  if (ticket.pool.includes("四連環")) return { label: "🎯 四連環精選", cls: "role-fun" };
  if (ticket.pool.includes("三重彩") || ticket.confidence?.includes("搏冷")) {
    return { label: "🎲 刀仔鋸大樹", cls: "role-fun" };
  }
  if (idx <= 1) return { label: "👍 神哥主力", cls: "" };
  return { label: "💡 輔助部署", cls: "role-ins" };
}

function renderExpertChat(raceNo) {
  if (!els.expertChatLog) return;
  const turns = state.expertChatByRace[raceNo] || [];
  if (!turns.length) {
    els.expertChatLog.classList.add("hidden");
    els.expertChatLog.innerHTML = "";
    return;
  }
  els.expertChatLog.classList.remove("hidden");
  els.expertChatLog.innerHTML =
    turns
      .map(
        (t) => `
      <div class="chat-turn">
        <div class="chat-user">你問：${t.q}</div>
        <div class="chat-expert"><span class="chat-expert-tag">🎩 神哥回覆：</span>${t.a}</div>
      </div>`
      )
      .join("") +
    `<div class="chat-clear-row"><button id="clearChatBtn" class="odds-mini-btn">🧹 清空本場對話</button></div>`;

  const clr = document.getElementById("clearChatBtn");
  if (clr) {
    clr.addEventListener("click", () => {
      state.expertChatByRace[raceNo] = [];
      renderExpertChat(raceNo);
    });
  }
}

function updateExpertLiveStatusUI(sim, sched) {
  if (!els.expertLiveStatus || !sim || !state.meeting) return;
  const info = getAdaptiveOddsIntervalInfo(sched, state.oddsAutoIntervalMin, sim.race_no);
  els.expertLiveStatus.classList.toggle("is-fast", info.mode === "fast");
  els.expertLiveStatus.classList.toggle("is-turbo", info.mode === "turbo");

  const trend = state.oddsTrendsByRace[sim.race_no];
  const lastStr = trend?.hasData ? `上次抓飛 ${trend.latestTime}` : "尚未抓即時飛";
  if (!info.enabled) {
    els.expertLiveStatus.innerHTML = `<span>⏸️ 自動睇飛已關（可隨時按「🔄 幫我睇飛數」更新）</span><span class="mono">${lastStr}</span>`;
    return;
  }
  const nextSec =
    state.lastOddsFetchTs > 0
      ? Math.max(0, Math.ceil(info.intervalSec - (Date.now() - state.lastOddsFetchTs) / 1000))
      : info.intervalSec;
  const nextTxt = state.isFetchingOdds
    ? "⏳ 抓取更新中..."
    : nextSec <= 0
    ? "即將自動更新..."
    : `下次約 ${nextSec >= 60 ? `${Math.floor(nextSec / 60)}分${String(nextSec % 60).padStart(2, "0")}秒` : `${nextSec}秒`}`;
  els.expertLiveStatus.innerHTML = `<span>${info.label}</span><span class="mono">${lastStr} · ${nextTxt}</span>`;
}

function renderExpertDiffBanner(raceNo) {
  if (!els.expertDiffBanner) return;
  const diff = state.liveDiffByRace[raceNo];
  if (!diff) {
    els.expertDiffBanner.classList.add("hidden");
    return;
  }
  els.expertDiffBanner.classList.remove("hidden");
  els.expertDiffBanner.classList.toggle("has-change", Boolean(diff.hasMajorChange));
  const bulletsHtml = (diff.bullets || []).map((b) => `<li>${b}</li>`).join("");
  els.expertDiffBanner.innerHTML = `<div class="exp-diff-head">${diff.headline}</div>${bulletsHtml ? `<ul class="exp-diff-list">${bulletsHtml}</ul>` : ""}`;
}

function updateExpertClockUI(sim) {
  if (!sim || !state.meeting || !els.expertClockLine) return;
  const sched = state.lastSchedule || computeRaceSchedule(state.meeting, { demoOverride: state.demoCountdown });
  updateExpertLiveStatusUI(sim, sched);
  const item = sched.byRace[sim.race_no];
  if (!item) return;

  const isUrgent = item.phase === "urgent" || item.phase === "post";
  els.expertClockLine.classList.toggle("urgent", isUrgent);
  if (els.expertHeroCard) {
    els.expertHeroCard.classList.toggle("is-urgent", isUrgent);
  }

  if (item.isDemo) {
    const cd = item.diffSec > 0 ? formatCountdown(item.diffSec) : "開閘中！";
    els.expertClockLine.innerHTML = `🧪 臨場提醒演練｜距離第 ${sim.race_no} 場開跑仲有 <strong class="mono">${cd}</strong>`;
  } else if (sched.isRaceDay) {
    if (item.phase === "finished") {
      els.expertClockLine.innerHTML = `🏁 第 ${sim.race_no} 場（${item.postLabel}）已開跑／完賽`;
    } else if (item.phase === "post") {
      els.expertClockLine.innerHTML = `🚨 第 ${sim.race_no} 場（${item.postLabel}）<strong>正在入閘開跑！</strong>`;
    } else {
      els.expertClockLine.innerHTML = `🕒 ${item.postLabel} 開跑｜距離開閘仲有 <strong class="mono">${formatCountdown(item.diffSec)}</strong>`;
    }
  } else {
    els.expertClockLine.innerHTML = `📅 ${sched.meetingDate} 賽期 · 第 ${sim.race_no} 場原定 <strong>${item.postLabel}</strong> 開跑${item.estimated ? "（估算）" : ""}`;
  }
}

function renderPresetPlaystyles(sim) {
  if (!sim || !els.presetChips || !els.presetResultBox) return;

  if (els.presetUnitBar) {
    els.presetUnitBar.querySelectorAll(".preset-unit-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.unit) === state.presetUnitStake);
    });
  }

  els.presetChips.innerHTML = PLAYSTYLE_PRESETS.map(
    (p) =>
      `<button class="preset-chip ${p.id === state.activePresetId ? "active" : ""}" data-pid="${p.id}">${p.label}</button>`
  ).join("");

  els.presetChips.querySelectorAll(".preset-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activePresetId = btn.dataset.pid;
      saveUserPrefs();
      renderPresetPlaystyles(sim);
    });
  });

  const pick = buildPlaystylePresetPick(sim, state.activePresetId, state.presetUnitStake);
  if (!pick) {
    els.presetResultBox.innerHTML = `<div class="muted-xs">賽事資料不足，暫未能生成預設玩法推薦。</div>`;
    return;
  }

  const meetingId = state.meeting?.meeting_id || "default";
  const srcKey = `${meetingId}_R${sim.race_no}_preset_${pick.presetId}_${pick.unitStake}`;
  const ledgerRec = findLedgerBySourceKey(state.ledgerEntries, srcKey);
  const isPlaced = Boolean(ledgerRec);
  const isExotic = pick.pool.includes("單T") || pick.pool.includes("四連環");
  const stakeLabel =
    pick.lines > 1
      ? `${pick.lines}注×$${pick.unitStake} = HK$${pick.totalStake}`
      : `1注×$${pick.unitStake} = HK$${pick.totalStake}`;
  const btnText = !isPlaced
    ? `📝 直接落飛入賬 (HK$${pick.totalStake})`
    : ledgerRec.status === "win"
    ? `🎉 已中 +$${Math.round(ledgerRec.payout - ledgerRec.stake)}`
    : ledgerRec.status === "lose"
    ? "❌ 已結算未中"
    : ledgerRec.status === "refund"
    ? "↩️ 已退款"
    : "✅ 已入賬（點此取消）";

  els.presetResultBox.className = `preset-result ${isPlaced ? "is-placed" : ""}`;
  els.presetResultBox.innerHTML = `
    <div class="pr-top">
      <div class="t-badges-left">
        <span class="pool-tag ${isExotic ? "exotic" : ""}">${pick.pool}</span>
        <span class="exp-role-pill">${pick.tag}</span>
      </div>
      <span class="t-stake">${stakeLabel}</span>
    </div>
    <div class="pr-sel">第 ${sim.race_no} 場：${pick.selection}</div>
    <div class="pr-comment">🎩 神哥貼士：${pick.comment}</div>
    ${pick.altText ? `<div class="pr-alt">💡 ${pick.altText}</div>` : ""}
    <div class="pr-foot">
      <span class="pr-hit">📊 800場模擬命中率：${pick.hitProb}%</span>
      <button id="presetLedgerBtn" class="place-check-btn ${isPlaced ? "placed" : ""}">${btnText}</button>
    </div>
  `;

  const pBtn = document.getElementById("presetLedgerBtn");
  if (pBtn) {
    pBtn.addEventListener("click", async () => {
      const res = toggleTicketInLedger(state.ledgerEntries, {
        date: state.meeting?.date || "",
        venue: state.meeting?.venue || "沙田",
        raceNo: sim.race_no,
        raceName: sim.race_name_zh,
        pool: `${pick.pool}（預設）`,
        selection: pick.selection,
        lines: pick.lines,
        unitStake: pick.unitStake,
        stake: pick.totalStake,
        sourceKey: srcKey,
      });
      if (res.action === "already_settled") {
        switchTab("tabLedger");
        return;
      }
      await persistAndSyncLedger(res.entries, { deletedId: res.action === "removed" ? res.removedId : null });
      renderPresetPlaystyles(sim);
      renderLedger();
    });
  }
}

function renderBetting(sim) {
  const race = state.meeting?.races.find((r) => r.race_no === sim.race_no);
  const trend = state.oddsTrendsByRace[sim.race_no] || { hasData: false, alerts: [] };
  const sched = computeRaceSchedule(state.meeting, { demoOverride: state.demoCountdown });
  state.lastSchedule = sched;
  const schedItem = sched.byRace[sim.race_no];

  // 1. Update Expert Persona (神哥) Avatar, Mood & Humanized Briefing
  const moodInfo = resolveExpertMood(sim, trend, schedItem);
  if (els.expertAvatar) els.expertAvatar.innerHTML = renderExpertAvatarSvg(moodInfo.mood);
  if (els.expertTitle) els.expertTitle.textContent = moodInfo.title;
  if (els.expertMoodBadge) {
    els.expertMoodBadge.textContent = moodInfo.badge;
    els.expertMoodBadge.className = `exp-mood-badge ${moodInfo.badgeClass}`;
  }
  updateExpertClockUI(sim);

  const briefing = buildExpertBriefing({
    sim,
    race,
    trend,
    scheduleItem: schedItem,
    risk: state.risk,
    getStakeFn: getStake,
    hkHour: sched.hkNow.hour,
  });
  state.lastVoiceText = briefing.voiceText;

  if (els.expertHeadline) els.expertHeadline.textContent = briefing.headline;
  if (els.expertSpeechBody) {
    els.expertSpeechBody.innerHTML = briefing.paragraphs.map((p) => `<p>${p}</p>`).join("");
  }
  renderExpertDiffBanner(sim.race_no);
  renderGrokAnalysisBox(sim.race_no);
  renderExpertChat(sim.race_no);
  renderPresetPlaystyles(sim);

  // 2. Mode badge & controls
  const modeInfo = sim.bet_mode_info || { mode: "hybrid", tag: "⚖️ 折衷雙膽", title: "" };
  const override = state.raceModeOverrides[sim.race_no] || "auto";
  if (els.betModeBadge) {
    els.betModeBadge.textContent = modeInfo.title || modeInfo.tag;
    els.betModeBadge.className = `mode-pill ${
      modeInfo.mode === "banker" ? "mode-banker" : modeInfo.mode === "box" ? "mode-box-tag" : "mode-hybrid"
    }`;
  }
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === override);
  });

  if (els.raceSummary) els.raceSummary.textContent = sim.summary_zh;

  // 3. Tickets List with Expert Role & "已落飛" tracker
  const meetingId = state.meeting?.meeting_id || "default";
  let total = 0;
  let placedCount = 0;
  let placedStake = 0;
  let activeCount = 0;

  els.ticketsList.innerHTML = sim.tickets
    .map((t, idx) => {
      const sInfo = getStakeInfo(t);
      const stake = sInfo.totalStake;
      total += stake;
      if (stake > 0) activeCount++;
      const tKey = `${meetingId}_R${sim.race_no}_${idx}`;
      const ledgerRec = findLedgerBySourceKey(state.ledgerEntries, tKey);
      const isPlaced = Boolean(ledgerRec || state.placedTickets[tKey]) && stake > 0;
      if (isPlaced) {
        placedCount++;
        placedStake += ledgerRec ? ledgerRec.stake : stake;
      }
      const evStr = `${t.expected_ev >= 0 ? "+" : ""}${(t.expected_ev * 100).toFixed(1)}%`;
      const isIns = t.pool.includes("保險");
      const isExotic = t.pool.includes("單T") || t.pool.includes("四連環");
      const role = getTicketRoleInfo(t, idx);
      const stakeLabel =
        stake > 0
          ? sInfo.lines > 1
            ? `${sInfo.lines}注×$${sInfo.unitStake} = HK$${stake}`
            : `HK$${stake}`
          : "保守略過";
      const btnText = !isPlaced
        ? "📝 落飛入賬"
        : ledgerRec?.status === "win"
        ? `🎉 已中 +$${Math.round(ledgerRec.payout - ledgerRec.stake)}`
        : ledgerRec?.status === "lose"
        ? "❌ 已結算未中"
        : ledgerRec?.status === "refund"
        ? "↩️ 已退款"
        : "✅ 已入賬（點此取消）";
      return `
      <div class="ticket-card ${stake === 0 ? "skipped" : ""} ${isPlaced ? "is-placed" : ""}">
        <div class="t-top">
          <div class="t-badges-left">
            <span class="pool-tag ${isIns ? "insurance" : isExotic ? "exotic" : ""}">${t.pool}</span>
            <span class="exp-role-pill ${role.cls}">${role.label}</span>
          </div>
          <span class="t-stake">${stakeLabel}</span>
        </div>
        <div class="t-sel">${t.selection}</div>
        <div class="t-rat">💬 神哥點評：${t.rationale}</div>
        <div class="t-foot">
          <span class="muted-xs">信心：${t.confidence}｜期望值 EV ${evStr}</span>
          ${
            stake > 0
              ? `<button class="place-check-btn ${isPlaced ? "placed" : ""}" data-tidx="${idx}" data-tkey="${tKey}">${btnText}</button>`
              : ""
          }
        </div>
      </div>`;
    })
    .join("");

  els.ticketsList.querySelectorAll(".place-check-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const k = btn.dataset.tkey;
      const idx = Number(btn.dataset.tidx);
      const t = sim.tickets[idx];
      if (!t) return;
      const sInfo = getStakeInfo(t);
      const res = toggleTicketInLedger(state.ledgerEntries, {
        date: state.meeting?.date || "",
        venue: state.meeting?.venue || "沙田",
        raceNo: sim.race_no,
        raceName: sim.race_name_zh,
        pool: t.pool,
        selection: t.selection,
        lines: sInfo.lines,
        unitStake: sInfo.unitStake,
        stake: sInfo.totalStake,
        sourceKey: k,
      });
      if (res.action === "already_settled") {
        switchTab("tabLedger");
        return;
      }
      await persistAndSyncLedger(res.entries, { deletedId: res.action === "removed" ? res.removedId : null });
      if (res.action === "added") state.placedTickets[k] = true;
      else delete state.placedTickets[k];
      savePlacedTickets();
      renderBetting(sim);
      renderLedger();
    });
  });

  els.raceStakeTotal.textContent = `HK$${total.toLocaleString()}`;
  if (els.ticketsCountHint) {
    els.ticketsCountHint.textContent = `共 ${activeCount} 張建議飛（含單T／四連環）`;
  }
  if (els.placedSummary) {
    els.placedSummary.textContent =
      placedCount > 0
        ? `✅ 已入賬 ${placedCount}/${activeCount} 張（已買 HK$${placedStake.toLocaleString()}）`
        : "點選下方「📝 落飛入賬」自動記入賬簿並支援結算";
  }
}

function renderHorseCards(sim) {
  els.horseCards.innerHTML = sim.standings
    .map((s, idx) => {
      const evStr = `${s.ev >= 0 ? "+" : ""}${(s.ev * 100).toFixed(0)}%`;
      const hasMove = s.open_odds && (s.odds_source === "HKJC即時" || s.odds_source === "走勢演練");
      const moveChipCls =
        s.odds_signal_type === "hot"
          ? "odds-hot"
          : s.odds_signal_type === "warm"
          ? "odds-warm"
          : s.odds_signal_type === "place"
          ? "odds-place"
          : s.odds_signal_type === "cold" || s.odds_signal_type === "cool"
          ? "odds-cold"
          : "";
      const pctStr =
        s.odds_drop_pct > 0
          ? `跌${s.odds_drop_pct}%`
          : s.odds_drop_pct < 0
          ? `升${Math.abs(s.odds_drop_pct)}%`
          : "平穩";
      const oddsMoveHtml = hasMove
        ? `<div class="odds-move-row">
            <span class="mono">開盤 <strong>${s.open_odds}x</strong> → 現時 <strong style="color:#facc15">${s.market_odds}x</strong>（${pctStr}）${s.place_odds ? `｜位置 <strong>${s.place_odds}x</strong>` : ""}</span>
            ${moveChipCls ? `<span class="odds-chip ${moveChipCls}">${s.odds_signal}</span>` : `<span class="muted-xs">${s.odds_source}</span>`}
          </div>`
        : "";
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
        ${oddsMoveHtml}
        <div class="h-metrics">
          <div><span>勝率</span><strong style="color:#facc15">${s.win_prob}%</strong></div>
          <div><span>入Q / 上名</span><strong>${s.q_prob}% / ${s.place_prob}%</strong></div>
          <div><span>${s.odds_source === "HKJC即時" ? "HKJC即時" : "盤口賠率"}</span><strong>${s.market_odds}x</strong></div>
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
    const modeTag = sim.bet_mode_info?.tag || "⚖️ 折衷雙膽";
    rows.push(`
      <div class="daily-race-row" data-jump="${r.race_no}">
        <div>
          <span class="rb-badge" style="margin-right:6px;">R${r.race_no}</span>
          <strong>${top1.number}號 ${top1.name_zh}</strong>
          <span class="muted-xs" style="margin-left:5px;">${modeTag}</span>
          <div class="muted-xs">${r.distance}m · 勝率 ${top1.win_prob}% · 上名 ${top1.place_prob}% · 盤口 ${top1.market_odds}x</div>
        </div>
        <div style="text-align:right;">
          <strong class="mono" style="color:#facc15">HK$${rStake}</strong>
          <div class="muted-xs">點此觀看 →</div>
        </div>
      </div>`);
  }

  const parlays = buildParlayRecommendations(state.meeting, state.simulations, {
    bankroll: state.bankroll,
    risk: state.risk,
  });
  const parlayTotal = parlays.reduce((acc, p) => acc + (p.total_stake || 0), 0);

  els.dTotalStake.textContent = `HK$${(grand + parlayTotal).toLocaleString()}`;
  if (els.parlayStakeBadge) {
    els.parlayStakeBadge.textContent = `過關建議合計 HK$${parlayTotal.toLocaleString()}`;
  }
  if (els.parlayBox) {
    els.parlayBox.innerHTML = parlays.length
      ? parlays
          .map((p) => {
            const stakeStr =
              p.total_stake > 0
                ? p.lines > 1
                  ? `${p.lines}注×$${p.unit_stake} = HK$${p.total_stake}`
                  : `HK$${p.total_stake}`
                : "保守略過";
            const legsHtml = p.legs
              .map(
                (l) => `
              <div class="parlay-leg" data-jump="${l.race_no}">
                <div class="p-leg-left">
                  <span class="p-race-tag">R${l.race_no}</span>
                  <strong>${l.horse_no}號 ${l.name_zh}</strong>
                  <span class="muted-xs">(${l.jockey})</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="p-pool-mini">${l.pool === "PLA" ? "位置" : "獨贏"}</span>
                  <span class="mono" style="color:#facc15;font-weight:800;">${l.odds}x</span>
                </div>
              </div>`
              )
              .join("");
            return `
            <div class="parlay-card ${p.total_stake === 0 ? "skipped" : ""}">
              <div class="p-head">
                <div class="p-title-wrap">
                  <span class="p-title">${p.title}</span>
                  <span class="p-formula">${p.formula}</span>
                </div>
                <span class="t-stake">${stakeStr}</span>
              </div>
              <div class="parlay-legs">${legsHtml}</div>
              <div class="p-metrics">
                <div><span>過關命中率</span><strong style="color:#4ade80">${p.hit_prob}%</strong></div>
                <div><span>預計組合賠率</span><strong style="color:#facc15">${p.est_odds}x</strong></div>
                <div><span>預計最高派彩</span><strong>${p.total_stake > 0 ? `HK$${p.est_return.toLocaleString()}` : "-"}</strong></div>
              </div>
              <div class="t-rat">${p.rationale}</div>
            </div>`;
          })
          .join("")
      : `<div class="panel-card muted-xs">需要至少 2 場賽事方可生成過關推薦。</div>`;

    els.parlayBox.querySelectorAll(".parlay-leg").forEach((el) => {
      el.addEventListener("click", () => {
        selectRace(Number(el.dataset.jump));
        switchTab("tabSim");
      });
    });
  }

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

function renderLedger() {
  renderResultsPanel();
  if (!els.ledgerList) return;
  const stats = computeLedgerStats(state.ledgerEntries, {
    filterDate: state.ledgerFilterDate,
    filterStatus: state.ledgerFilterStatus,
  });

  // Update bottom-nav pending count badge
  if (els.navLedgerBadge) {
    const allStats = computeLedgerStats(state.ledgerEntries);
    els.navLedgerBadge.classList.toggle("hidden", allStats.pendingCount === 0);
    els.navLedgerBadge.textContent = String(allStats.pendingCount);
  }

  // Update Date Filter Dropdown options
  if (els.ledgerDateFilter) {
    const curVal = state.ledgerFilterDate;
    const opts = [`<option value="all">📅 全部賽日（${state.ledgerEntries.length}筆）</option>`].concat(
      stats.uniqueDates.map((d) => `<option value="${d}" ${d === curVal ? "selected" : ""}>📅 ${d}</option>`)
    );
    els.ledgerDateFilter.innerHTML = opts.join("");
    els.ledgerDateFilter.value = stats.uniqueDates.includes(curVal) ? curVal : "all";
  }

  // Update KPI numbers
  if (els.lTotalStake) els.lTotalStake.textContent = `HK$${stats.totalStake.toLocaleString()}`;
  if (els.lTotalPayout) els.lTotalPayout.textContent = `HK$${stats.totalPayout.toLocaleString()}`;
  if (els.lNetProfit) {
    const sign = stats.netProfit > 0 ? "+" : stats.netProfit < 0 ? "-" : "";
    els.lNetProfit.textContent = `${sign}HK$${Math.abs(stats.netProfit).toLocaleString()}`;
    els.lNetProfit.className = `mono ${stats.netProfit > 0 ? "pnl-pos" : stats.netProfit < 0 ? "pnl-neg" : ""}`;
  }
  if (els.lRoiWin) {
    const roiSign = stats.roiPct > 0 ? "+" : "";
    els.lRoiWin.textContent = `${roiSign}${stats.roiPct}% / ${stats.winRatePct}%`;
  }
  if (els.lPendingLine) {
    els.lPendingLine.textContent = `⏳ 待結算：${stats.pendingCount} 筆（HK$${stats.pendingStake.toLocaleString()}）｜已結算：${stats.winCount} 中 / ${stats.loseCount} 負${stats.refundCount ? ` / ${stats.refundCount} 退` : ""}`;
  }

  if (!stats.byDay.length) {
    els.ledgerList.innerHTML = `
      <div class="panel-card" style="text-align:center;padding:22px 14px;">
        <div style="font-size:1.6rem;margin-bottom:6px;">📒</div>
        <strong style="color:#fef08a;">暫時未有投注記錄</strong>
        <p class="muted-xs" style="margin-top:6px;line-height:1.5;">喺「🎩 專家神哥」頁面撳任何飛單嘅「📝 落飛入賬」，或者撳上面「➕ 手動記飛」，就會自動幫你記帳同結算盈虧！</p>
      </div>`;
    return;
  }

  els.ledgerList.innerHTML = stats.byDay
    .map((day) => {
      const dSign = day.netProfit > 0 ? "+" : day.netProfit < 0 ? "-" : "";
      const dCls = day.netProfit > 0 ? "pnl-pos" : day.netProfit < 0 ? "pnl-neg" : "";
      const cardsHtml = day.entries
        .map((e) => {
          const stLabel =
            e.status === "win"
              ? "🎉 中彩"
              : e.status === "lose"
              ? "❌ 未中"
              : e.status === "refund"
              ? "↩️ 退款"
              : "⏳ 未結算";
          const net = Math.round(((e.payout || 0) - e.stake) * 10) / 10;
          const stakeStr = e.lines > 1 ? `${e.lines}注×$${e.unitStake} = HK$${e.stake}` : `HK$${e.stake}`;
          const isSettling = state.ledgerSettlingId === e.id;
          const sameRacePending = day.entries.filter(
            (x) => x.status === "pending" && x.raceNo === e.raceNo && x.id !== e.id
          ).length;

          return `
          <div class="ledger-card st-${e.status}">
            <div class="lc-top">
              <div class="lc-left">
                <span class="rb-badge">${e.raceNo > 0 ? `R${e.raceNo}` : "過關"}</span>
                <span class="pool-tag ${e.pool.includes("單T") || e.pool.includes("四連環") ? "exotic" : ""}">${e.pool}</span>
                <span class="muted-xs">${e.raceName || ""}</span>
              </div>
              <span class="lc-status lc-st-${e.status}">${stLabel}</span>
            </div>
            <div class="lc-sel">${e.selection}</div>
            <div class="lc-meta">
              <span class="mono">注碼：<strong>${stakeStr}</strong></span>
              ${
                e.status === "pending"
                  ? `<span class="muted-xs">待開彩結算</span>`
                  : `<span class="mono ${net >= 0 ? "pnl-pos" : "pnl-neg"}">派彩 HK$${e.payout}（${net >= 0 ? "+" : ""}$${net}）</span>`
              }
            </div>
            <div class="lc-actions">
              ${
                e.status === "pending"
                  ? `
                    <button class="lc-btn win" data-act="open-win" data-id="${e.id}">🎉 中彩結算</button>
                    <button class="lc-btn lose" data-act="lose" data-id="${e.id}">❌ 未中</button>
                    <button class="lc-btn" data-act="refund" data-id="${e.id}">↩️ 退款</button>
                    ${
                      sameRacePending > 0 && e.raceNo > 0
                        ? `<button class="lc-btn" data-act="batch-lose" data-date="${e.date}" data-rno="${e.raceNo}">⚡ 同場其餘未中</button>`
                        : ""
                    }
                  `
                  : `<button class="lc-btn" data-act="undo" data-id="${e.id}">↺ 改返未結算</button>`
              }
              <button class="lc-btn" style="margin-left:auto;" data-act="del" data-id="${e.id}">🗑️</button>
            </div>
            ${
              isSettling
                ? `
              <div class="lc-win-box">
                <span class="muted-xs" style="color:#d1fae5;">實收派彩 HK$</span>
                <input type="number" min="0" step="0.5" class="lc-payout-input" data-id="${e.id}" value="${Math.round(e.stake * 3)}" />
                <button class="btn btn-emerald" style="padding:5px 10px;" data-act="confirm-win" data-id="${e.id}">確認結算</button>
                <button class="lc-btn" data-act="cancel-win" data-id="${e.id}">取消</button>
              </div>`
                : ""
            }
          </div>`;
        })
        .join("");

      return `
      <div class="ledger-day-group">
        <div class="ledger-day-head">
          <span>📅 ${day.date} · ${day.venue}（${day.entries.length} 筆）</span>
          <span class="mono ${dCls}">盈虧 ${dSign}HK$${Math.abs(day.netProfit).toLocaleString()}</span>
        </div>
        ${cardsHtml}
      </div>`;
    })
    .join("");

  // Bind Ledger Card Actions
  els.ledgerList.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.act;
      const id = btn.dataset.id;
      if (act === "open-win") {
        state.ledgerSettlingId = id;
        renderLedger();
        els.ledgerList.querySelector(`.lc-payout-input[data-id="${id}"]`)?.focus();
        return;
      }
      if (act === "cancel-win") {
        state.ledgerSettlingId = null;
        renderLedger();
        return;
      }
      if (act === "confirm-win") {
        const inp = els.ledgerList.querySelector(`.lc-payout-input[data-id="${id}"]`);
        const payout = Number(inp?.value || 0);
        state.ledgerSettlingId = null;
        await persistAndSyncLedger(settleLedgerEntry(state.ledgerEntries, id, { status: "win", payout }));
      } else if (act === "lose") {
        await persistAndSyncLedger(settleLedgerEntry(state.ledgerEntries, id, { status: "lose" }));
      } else if (act === "refund") {
        await persistAndSyncLedger(settleLedgerEntry(state.ledgerEntries, id, { status: "refund" }));
      } else if (act === "undo") {
        await persistAndSyncLedger(settleLedgerEntry(state.ledgerEntries, id, { status: "pending" }));
      } else if (act === "batch-lose") {
        const res = settleRaceRemainingAsLose(state.ledgerEntries, {
          date: btn.dataset.date,
          raceNo: Number(btn.dataset.rno),
        });
        await persistAndSyncLedger(res.entries);
      } else if (act === "del") {
        const target = state.ledgerEntries.find((x) => x.id === id);
        if (target?.sourceKey) {
          delete state.placedTickets[target.sourceKey];
          savePlacedTickets();
        }
        await persistAndSyncLedger(deleteLedgerEntry(state.ledgerEntries, id), { deletedId: id });
      }
      renderLedger();
      const sim = state.simulations[state.activeRaceNo];
      if (sim) renderBetting(sim);
    });
  });
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === tabId));
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.tab === tabId));
  els.raceBanner.classList.toggle("hidden", tabId === "tabDaily" || tabId === "tabLedger");
  if (tabId === "tabSim") {
    setTimeout(() => renderer.render(), 40);
  } else if (tabId === "tabData") {
    const sim = state.simulations[state.activeRaceNo];
    if (sim) setTimeout(() => renderOddsPanel(sim), 30);
  } else if (tabId === "tabBet") {
    const sim = state.simulations[state.activeRaceNo];
    if (sim) renderBetting(sim);
  } else if (tabId === "tabLedger") {
    renderLedger();
  }
}

// =========================================================================
// Expert 神哥 Pre-Race Reminder Scheduler, Alert Toast & Interactive Voice
// =========================================================================
function updateReminderControlsUI() {
  if (els.reminderLeadSel) els.reminderLeadSel.value = String(state.reminderLeadMin);
  if (els.reminderSoundBtn) {
    els.reminderSoundBtn.textContent = state.reminderSoundOn ? "🔔 提示音：開" : "🔕 提示音：關";
  }
  if (els.reminderStatusTxt) {
    if (state.demoCountdown) {
      els.reminderStatusTxt.textContent = `🧪 正在演練第 ${state.demoCountdown.raceNo} 場臨開賽提醒（再撳右邊掣可結束演練）`;
    } else if (state.reminderLeadMin > 0) {
      els.reminderStatusTxt.textContent = `賽日開跑前 ${state.reminderLeadMin} 分鐘及最後 3 分鐘，神哥會自動彈出提你落飛`;
    } else {
      els.reminderStatusTxt.textContent = "已關閉自動提醒（你仍可隨時手動睇神哥貼士）";
    }
  }
  if (els.demoAlertBtn) {
    els.demoAlertBtn.textContent = state.demoCountdown ? "⏹️ 結束演練" : "⏱️ 試睇臨場提醒";
  }
  if (els.notifyPermBtn && typeof Notification !== "undefined") {
    els.notifyPermBtn.classList.toggle("hidden", Notification.permission !== "default");
  }
}

function toggleExpertVoice(textOverride = null) {
  if (state.isSpeaking) {
    stopExpertVoice();
    state.isSpeaking = false;
    if (els.expertVoiceBtn) {
      els.expertVoiceBtn.textContent = "🔊 聽神哥講";
      els.expertVoiceBtn.classList.remove("speaking");
    }
    return;
  }
  const speechText = textOverride || state.lastVoiceText;
  if (!speechText) return;
  const ok = speakExpertVoice(speechText, {
    onStart: () => {
      state.isSpeaking = true;
      if (els.expertVoiceBtn) {
        els.expertVoiceBtn.textContent = "⏹️ 停播語音";
        els.expertVoiceBtn.classList.add("speaking");
      }
    },
    onEnd: () => {
      state.isSpeaking = false;
      if (els.expertVoiceBtn) {
        els.expertVoiceBtn.textContent = "🔊 聽神哥講";
        els.expertVoiceBtn.classList.remove("speaking");
      }
    },
  });
  if (!ok) {
    alert("此瀏覽器暫未支援粵語語音播放。");
  }
}

function showExpertAlertToast(raceNo, stageKey, item, { chime = true } = {}) {
  const sim = state.simulations[raceNo];
  const race = state.meeting?.races.find((r) => r.race_no === raceNo);
  if (!sim || !els.expertAlertToast) return;

  const trend = state.oddsTrendsByRace[raceNo] || { hasData: false, alerts: [] };
  const briefing = buildExpertBriefing({
    sim,
    race,
    trend,
    scheduleItem: item,
    risk: state.risk,
    getStakeFn: getStake,
  });

  const isUrgent = item.phase === "urgent" || item.phase === "post";
  state.activeToast = { raceNo, stageKey, voiceText: briefing.voiceText };

  els.expertAlertToast.classList.remove("hidden");
  els.expertAlertToast.classList.toggle("is-urgent", isUrgent);
  if (els.eatAvatar) els.eatAvatar.innerHTML = renderExpertAvatarSvg(isUrgent ? "urgent" : "alert");
  if (els.eatTitle) {
    els.eatTitle.textContent = isUrgent
      ? `🚨 神哥急Call：第 ${raceNo} 場就開閘！`
      : `⏰ 神哥提水：第 ${raceNo} 場就快開跑`;
  }
  if (els.eatCountdown) {
    els.eatCountdown.textContent = item.diffSec > 0 ? formatCountdown(item.diffSec) : "開閘！";
  }
  if (els.eatMsg) {
    els.eatMsg.textContent = briefing.quickCallText;
  }

  if (chime && state.reminderSoundOn) {
    playReminderChime();
  }
  if (chime && !item.isDemo) {
    sendBrowserNotification(
      `🎩 神哥提醒：第 ${raceNo} 場仲有 ${Math.max(1, Math.ceil(item.diffSec / 60))} 分鐘開跑`,
      briefing.quickCallText
    );
  }
}

function hideExpertAlertToast({ markDismissed = false } = {}) {
  if (markDismissed && state.activeToast?.stageKey) {
    state.dismissedStages[state.activeToast.stageKey] = true;
  }
  state.activeToast = null;
  if (els.expertAlertToast) els.expertAlertToast.classList.add("hidden");
}

function tickRaceReminders() {
  if (!state.meeting) return;
  const sched = computeRaceSchedule(state.meeting, { demoOverride: state.demoCountdown });
  state.lastSchedule = sched;

  // Auto-clear expired demo countdown
  if (state.demoCountdown && sched.byRace[state.demoCountdown.raceNo]?.diffSec < -45) {
    state.demoCountdown = null;
    updateReminderControlsUI();
    renderRaceStrip();
  }

  // Update active race clock line
  const activeSim = state.simulations[state.activeRaceNo];
  if (activeSim) updateExpertClockUI(activeSim);

  // Update nav badge for soonest upcoming race
  const next = sched.nextUpcoming;
  const leadSec = state.reminderLeadMin * 60;
  if (els.navExpertBadge) {
    if (next && next.diffSec > -30 && (next.isDemo || (leadSec > 0 && next.diffSec <= leadSec))) {
      els.navExpertBadge.classList.remove("hidden");
      els.navExpertBadge.textContent =
        next.diffSec <= 0 ? "GO" : `${Math.max(1, Math.ceil(next.diffSec / 60))}m`;
    } else {
      els.navExpertBadge.classList.add("hidden");
    }
  }

  // Update active toast live countdown
  if (state.activeToast) {
    const tItem = sched.byRace[state.activeToast.raceNo];
    if (tItem && els.eatCountdown) {
      els.eatCountdown.textContent = tItem.diffSec > 0 ? formatCountdown(tItem.diffSec) : "開閘！";
    }
    if (!tItem || tItem.diffSec < -60) {
      hideExpertAlertToast();
    }
  }

  // Check alert triggers across all races
  const meetingKey = state.meeting.meeting_id || state.meeting.date || "m";
  for (const item of sched.items) {
    if (!item.isDemo && (state.reminderLeadMin <= 0 || !sched.isRaceDay)) continue;
    if (item.diffSec === null || item.diffSec <= -10) continue;

    let stage = null;
    if (item.diffSec <= 180) stage = "urgent";
    else if (item.isDemo || item.diffSec <= leadSec) stage = "lead";

    if (!stage) continue;
    const stageKey = `${meetingKey}_R${item.race_no}_${stage}${item.isDemo ? "_demo" : ""}`;
    if (state.alertedStages[stageKey] || state.dismissedStages[stageKey]) continue;

    state.alertedStages[stageKey] = true;
    showExpertAlertToast(item.race_no, stageKey, item, { chime: true });

    // If entering pre-race window on real race day, silently check freshest live HKJC odds
    if (!item.isDemo && Date.now() - state.lastOddsFetchTs > 180000) {
      handleFetchLiveOdds({ silent: true });
    }
    // Re-render Expert tab if user is currently viewing that race
    if (state.activeRaceNo === item.race_no && activeSim) {
      renderBetting(activeSim);
    }
    break;
  }
}

function startRaceReminderClock() {
  if (state.scheduleTimerId) clearInterval(state.scheduleTimerId);
  state.scheduleTimerId = setInterval(tickRaceReminders, 1000);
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
    saveUserPrefs();
    document.querySelectorAll(".risk-btn").forEach((x) => x.classList.toggle("active", x === b));
    const sim = state.simulations[state.activeRaceNo];
    if (sim) renderBetting(sim);
    renderDailyPlan();
  });
});

document.querySelectorAll(".mode-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.dataset.mode;
    const sim = state.simulations[state.activeRaceNo];
    const race = state.meeting?.races.find((r) => r.race_no === state.activeRaceNo);
    if (!sim || !race) return;
    state.raceModeOverrides[race.race_no] = mode;
    const res = buildTicketsForMode(
      sim.standings,
      sim.pair_q,
      sim.num_simulations,
      200,
      race,
      mode,
      { trioCounts: sim.trio_counts, f4Counts: sim.f4_counts }
    );
    sim.tickets = res.tickets;
    sim.bet_mode = res.activeMode;
    sim.bet_mode_info = res.modeInfo;
    sim.exotic_analysis = res.exoticAnalysis;
    sim.is_tight_race = res.activeMode === "box";
    const p1 = sim.standings[0], p2 = sim.standings[1], p3 = sim.standings[2];
    const dark = sim.standings.slice(1, 8).find((s) => s.tag === "冷門黑馬" || s.tag === "半冷值搏") || p3;
    sim.summary_zh = `【${res.modeInfo.tag}】${res.modeInfo.reason} 首選 ${p1.number}號「${p1.name_zh}」（勝率 ${p1.win_prob}%、上名率 ${p1.place_prob}%），對手留意 ${p2.number}號「${p2.name_zh}」及 ${p3.number}號「${p3.name_zh}」；值搏半冷留意 ${dark.number}號「${dark.name_zh}」（${dark.market_odds}倍）。`;
    renderBetting(sim);
    renderDailyPlan();
  });
});

els.bankrollInput.addEventListener("change", (e) => {
  state.bankroll = Math.max(100, Math.min(500000, Number(e.target.value) || 1800));
  e.target.value = state.bankroll;
  saveUserPrefs();
  const sim = state.simulations[state.activeRaceNo];
  if (sim) renderBetting(sim);
  renderDailyPlan();
});

async function handleExportPdf() {
  if (!state.meeting) return;
  setLoading(true, "正在生成高清中文投注建議 PDF（含過關推薦及全部場次）...");
  await new Promise((r) => setTimeout(r, 40));
  try {
    const parlays = buildParlayRecommendations(state.meeting, state.simulations, {
      bankroll: state.bankroll,
      risk: state.risk,
    });
    const res = await exportBettingPlanPdf({
      meeting: state.meeting,
      simulations: state.simulations,
      parlays,
      bankroll: state.bankroll,
      risk: state.risk,
      getStakeFn: getStake,
    });
    els.statusNote.textContent = `已導出 PDF：${res.fileName}（共 ${res.pageCount} 頁，${Math.round(res.sizeBytes / 1024)} KB）`;
  } catch (err) {
    console.error("PDF export error:", err);
    alert(`導出 PDF 失敗：${err.message || err}`);
  } finally {
    setLoading(false);
  }
}

if (els.goParlayBtn) {
  els.goParlayBtn.addEventListener("click", () => {
    switchTab("tabDaily");
    setTimeout(() => {
      els.parlayBox?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  });
}
if (els.exportPdfBetBtn) els.exportPdfBetBtn.addEventListener("click", handleExportPdf);
if (els.exportPdfDailyBtn) els.exportPdfDailyBtn.addEventListener("click", handleExportPdf);

// Expert 神哥 Interactive Event Handlers
if (els.expertVoiceBtn) {
  els.expertVoiceBtn.addEventListener("click", () => toggleExpertVoice());
}
if (els.expertFetchOddsBtn) {
  els.expertFetchOddsBtn.addEventListener("click", () => handleFetchLiveOdds({ silent: false }));
}
if (els.expertAskChips) {
  els.expertAskChips.querySelectorAll(".ask-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const topic = chip.dataset.topic;
      const sim = state.simulations[state.activeRaceNo];
      const race = state.meeting?.races.find((r) => r.race_no === state.activeRaceNo);
      if (!sim) return;
      const trend = state.oddsTrendsByRace[sim.race_no] || { hasData: false, alerts: [] };
      const reply = answerExpertQuestion(topic, {
        sim,
        race,
        trend,
        getStakeFn: getStake,
        risk: state.risk,
      });
      if (!state.expertChatByRace[sim.race_no]) state.expertChatByRace[sim.race_no] = [];
      state.expertChatByRace[sim.race_no].push({
        q: chip.textContent.trim(),
        a: reply,
      });
      // Keep last 5 turns per race to stay crisp on mobile
      state.expertChatByRace[sim.race_no] = state.expertChatByRace[sim.race_no].slice(-5);
      renderExpertChat(sim.race_no);
      els.expertChatLog?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  });
}
if (els.reminderLeadSel) {
  els.reminderLeadSel.addEventListener("change", (e) => {
    state.reminderLeadMin = Number(e.target.value) || 0;
    saveUserPrefs();
    updateReminderControlsUI();
    tickRaceReminders();
  });
}
if (els.reminderSoundBtn) {
  els.reminderSoundBtn.addEventListener("click", () => {
    state.reminderSoundOn = !state.reminderSoundOn;
    saveUserPrefs();
    updateReminderControlsUI();
    if (state.reminderSoundOn) playReminderChime();
  });
}
if (els.notifyPermBtn) {
  els.notifyPermBtn.addEventListener("click", async () => {
    if (typeof Notification === "undefined") return;
    try {
      const res = await Notification.requestPermission();
      updateReminderControlsUI();
      if (res === "granted") {
        sendBrowserNotification("🎩 神哥已就位！", "臨開賽前會準時通知你落飛同心水建議！");
      }
    } catch {}
  });
}
if (els.demoAlertBtn) {
  els.demoAlertBtn.addEventListener("click", () => {
    if (state.demoCountdown) {
      state.demoCountdown = null;
      hideExpertAlertToast();
      updateReminderControlsUI();
      renderRaceStrip();
      const sim = state.simulations[state.activeRaceNo];
      if (sim) renderBetting(sim);
      return;
    }
    const rno = state.activeRaceNo;
    // Set a realistic 2m 45s live countdown so user feels the urgent pre-race call immediately!
    state.demoCountdown = { raceNo: rno, targetMs: Date.now() + 165 * 1000 };
    const mKey = state.meeting?.meeting_id || state.meeting?.date || "m";
    delete state.alertedStages[`${mKey}_R${rno}_urgent_demo`];
    delete state.dismissedStages[`${mKey}_R${rno}_urgent_demo`];
    updateReminderControlsUI();
    renderRaceStrip();
    const sim = state.simulations[rno];
    if (sim) renderBetting(sim);
    tickRaceReminders();
  });
}
if (els.eatCloseBtn) {
  els.eatCloseBtn.addEventListener("click", () => hideExpertAlertToast({ markDismissed: true }));
}
if (els.eatGoBtn) {
  els.eatGoBtn.addEventListener("click", () => {
    const rno = state.activeToast?.raceNo;
    hideExpertAlertToast();
    if (rno && rno !== state.activeRaceNo) selectRace(rno);
    switchTab("tabBet");
    els.expertHeroCard?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}
if (els.eatOddsBtn) {
  els.eatOddsBtn.addEventListener("click", () => handleFetchLiveOdds({ silent: false }));
}
if (els.eatVoiceBtn) {
  els.eatVoiceBtn.addEventListener("click", () => {
    toggleExpertVoice(state.activeToast?.voiceText || state.lastVoiceText);
  });
}

// Ledger Interactive Event Handlers
if (els.toggleManualBetBtn) {
  els.toggleManualBetBtn.addEventListener("click", () => {
    els.manualBetForm?.classList.toggle("hidden");
    if (els.mbRaceNo) els.mbRaceNo.value = String(state.activeRaceNo || 1);
  });
}
const updateManualCalc = () => {
  const ln = Math.max(1, Number(els.mbLines?.value || 1));
  const u = Math.max(10, Number(els.mbUnit?.value || 10));
  if (els.mbCalcTotal) els.mbCalcTotal.textContent = `HK$${(ln * u).toLocaleString()}`;
};
if (els.mbLines) els.mbLines.addEventListener("input", updateManualCalc);
if (els.mbUnit) els.mbUnit.addEventListener("input", updateManualCalc);
if (els.saveManualBetBtn) {
  els.saveManualBetBtn.addEventListener("click", async () => {
    const sel = (els.mbSelection?.value || "").trim();
    if (!sel) {
      alert("請輸入投注組合（例如：2號 萬里雲 或 1, 2, 3, 7 號四駒複式）");
      return;
    }
    const rno = Number(els.mbRaceNo?.value || 0);
    const raceObj = state.meeting?.races?.find((r) => r.race_no === rno);
    const lines = Math.max(1, Math.round(Number(els.mbLines?.value || 1)));
    const unit = Math.max(10, Math.round(Number(els.mbUnit?.value || 10) / 10) * 10);
    const res = addManualLedgerEntry(state.ledgerEntries, {
      date: state.meeting?.date || "",
      venue: state.meeting?.venue || "沙田",
      raceNo: rno,
      raceName: raceObj?.race_name_zh || "",
      pool: els.mbPool?.value || "連贏 QIN",
      selection: sel,
      lines,
      unitStake: unit,
      stake: lines * unit,
    });
    await persistAndSyncLedger(res.entries);
    if (els.mbSelection) els.mbSelection.value = "";
    els.manualBetForm?.classList.add("hidden");
    renderLedger();
  });
}
if (els.exportLedgerCsvBtn) {
  els.exportLedgerCsvBtn.addEventListener("click", () => {
    if (!state.ledgerEntries.length) {
      alert("暫時未有投注記錄可匯出。");
      return;
    }
    exportLedgerCsv(state.ledgerEntries);
  });
}
if (els.ledgerDateFilter) {
  els.ledgerDateFilter.addEventListener("change", (e) => {
    state.ledgerFilterDate = e.target.value || "all";
    renderLedger();
  });
}
if (els.presetUnitBar) {
  els.presetUnitBar.querySelectorAll(".preset-unit-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.presetUnitStake = Math.max(10, Number(btn.dataset.unit) || 10);
      saveUserPrefs();
      const sim = state.simulations[state.activeRaceNo];
      if (sim) renderPresetPlaystyles(sim);
    });
  });
}

// Cross-Device Sync Backup Export / Import (Phone <-> PC)
if (els.exportSyncBtn) {
  els.exportSyncBtn.addEventListener("click", async () => {
    const [tombstones, savedMeeting] = await Promise.all([loadLedgerTombstones(), loadSavedMeeting()]);
    const meta = loadLocalSyncMeta();
    exportSyncBackupJson({
      ledger: state.ledgerEntries,
      tombstones,
      meeting: state.isSavedUpload ? state.meeting : savedMeeting || null,
      prefs: {
        bankroll: state.bankroll,
        risk: state.risk,
        reminderLeadMin: state.reminderLeadMin,
        reminderSoundOn: state.reminderSoundOn,
        activePresetId: state.activePresetId,
        presetUnitStake: state.presetUnitStake,
      },
      // Exclude secret API key from exported backup files
      grokCfg: { ...state.grokCfg, apiKey: "" },
      raceResults: state.raceResults,
      meta,
    });
    updateSyncStatusUI("✅ 已匯出同步備份檔（含賬簿＋賽果；API Key 不會寫入檔案以策安全）");
  });
}
if (els.importSyncBtn && els.importSyncFile) {
  els.importSyncBtn.addEventListener("click", () => els.importSyncFile.click());
  els.importSyncFile.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const parsed = parseSyncBackupJson(await f.text());
      await applyRemoteSyncSnapshot(parsed, { pushMergedBack: state.extSyncConnected });
      updateSyncStatusUI(`✅ 已成功合併同步檔（現有 ${state.ledgerEntries.length} 筆賬簿記錄）`);
    } catch (err) {
      alert(`匯入同步檔失敗：${err.message || err}`);
    } finally {
      e.target.value = "";
    }
  });
}

// =========================================================================
// 🤖 Grok AI Advisor UI, Deep Analysis & Free-Text Q&A
// =========================================================================
function updateGrokConfigUI() {
  const cfg = state.grokCfg || DEFAULT_GROK_CFG;
  const hasKey = Boolean(cfg.apiKey && cfg.apiKey.trim().length > 4);
  if (els.grokConnBadge) {
    els.grokConnBadge.textContent = hasKey ? `🟢 已設定（${cfg.model}）` : "⚪ 未設定 Key";
    els.grokConnBadge.style.color = hasKey ? "#4ade80" : "#94a3b8";
  }
  if (els.grokCfgToggleBtn) {
    els.grokCfgToggleBtn.textContent = hasKey ? `🤖 ${cfg.model}` : "⚙️ Grok設定";
  }
  if (els.grokApiKeyInput && document.activeElement !== els.grokApiKeyInput) {
    els.grokApiKeyInput.value = cfg.apiKey || "";
  }
  if (els.grokBaseUrlInput && document.activeElement !== els.grokBaseUrlInput) {
    els.grokBaseUrlInput.value = cfg.baseUrl || DEFAULT_GROK_CFG.baseUrl;
  }
  if (els.grokModelSel) {
    const optVals = [...els.grokModelSel.options].map((o) => o.value);
    if (optVals.includes(cfg.model)) {
      els.grokModelSel.value = cfg.model;
      if (els.grokCustomModelInput && document.activeElement !== els.grokCustomModelInput) {
        els.grokCustomModelInput.value = "";
      }
    } else if (els.grokCustomModelInput && document.activeElement !== els.grokCustomModelInput) {
      els.grokCustomModelInput.value = cfg.model || "";
    }
  }
}

function readGrokFormConfig() {
  const customModel = (els.grokCustomModelInput?.value || "").trim();
  return {
    apiKey: (els.grokApiKeyInput?.value || "").trim(),
    model: customModel || els.grokModelSel?.value || DEFAULT_GROK_CFG.model,
    baseUrl: (els.grokBaseUrlInput?.value || DEFAULT_GROK_CFG.baseUrl).trim(),
    updatedAt: Date.now(),
  };
}

function escapeHtmlLite(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderGrokAnalysisBox(raceNo) {
  if (!els.grokAnalysisBox) return;
  const item = state.grokAnalysisByRace[raceNo];
  if (!item) {
    els.grokAnalysisBox.classList.add("hidden");
    els.grokAnalysisBox.innerHTML = "";
    return;
  }
  els.grokAnalysisBox.classList.remove("hidden");
  if (item.loading) {
    els.grokAnalysisBox.innerHTML = `
      <div class="grok-box-head">
        <span class="grok-box-title">🤖 Grok AI × 神哥深度拆局中...</span>
        <span class="muted-xs">${escapeHtmlLite(state.grokCfg?.model || "")}</span>
      </div>
      <div class="muted-xs">正在分析今場全部馬匹實負磅、檔位、段速、近績同即時賠率異動，請等幾秒...</div>`;
    return;
  }
  if (item.error) {
    els.grokAnalysisBox.innerHTML = `
      <div class="grok-box-head">
        <span class="grok-box-title" style="color:#fca5a5;">⚠️ Grok 連線提示</span>
        <button id="closeGrokBoxBtn" class="odds-mini-btn">✕</button>
      </div>
      <div class="grok-box-body" style="color:#fecaca;">${escapeHtmlLite(item.error)}</div>`;
    document.getElementById("closeGrokBoxBtn")?.addEventListener("click", () => {
      delete state.grokAnalysisByRace[raceNo];
      renderGrokAnalysisBox(raceNo);
    });
    return;
  }
  const tStr = new Date(item.ts || Date.now()).toLocaleTimeString("zh-HK", { hour12: false, hour: "2-digit", minute: "2-digit" });
  els.grokAnalysisBox.innerHTML = `
    <div class="grok-box-head">
      <span class="grok-box-title">🤖 Grok AI × 神哥實戰深度拆局</span>
      <div style="display:flex;gap:5px;align-items:center;">
        <span class="muted-xs">${escapeHtmlLite(item.model)} · ${tStr}</span>
        <button id="rerunGrokBtn" class="odds-mini-btn">🔄 重拆</button>
        <button id="closeGrokBoxBtn" class="odds-mini-btn">✕</button>
      </div>
    </div>
    <div class="grok-box-body">${escapeHtmlLite(item.text)}</div>`;
  document.getElementById("rerunGrokBtn")?.addEventListener("click", () => runGrokDeepAnalysisForActiveRace());
  document.getElementById("closeGrokBoxBtn")?.addEventListener("click", () => {
    delete state.grokAnalysisByRace[raceNo];
    renderGrokAnalysisBox(raceNo);
  });
}

async function runGrokDeepAnalysisForActiveRace() {
  const rno = state.activeRaceNo;
  const sim = state.simulations[rno];
  const race = state.meeting?.races?.find((r) => r.race_no === rno);
  if (!sim || !race) return;
  if (!state.grokCfg?.apiKey) {
    els.grokConfigPanel?.classList.remove("hidden");
    if (els.grokCfgStatus) {
      els.grokCfgStatus.textContent = "⚠️ 請先喺上方填入你嘅 xAI Grok API Key 再按「💾 儲存設定」。";
      els.grokCfgStatus.style.color = "#fde047";
    }
    els.grokApiKeyInput?.focus();
    return;
  }
  if (state.grokBusy) return;
  state.grokBusy = true;
  state.grokAnalysisByRace[rno] = { loading: true };
  renderGrokAnalysisBox(rno);
  try {
    const resKey = makeRaceResultKey(state.meeting.date, state.meeting.venue, rno);
    const res = await askGrokDeepAnalysis(state.grokCfg, {
      sim,
      race,
      trend: state.oddsTrendsByRace[rno],
      risk: state.risk,
      bankroll: state.bankroll,
      raceResult: state.raceResults[resKey] || null,
    });
    state.grokAnalysisByRace[rno] = res;
  } catch (err) {
    state.grokAnalysisByRace[rno] = { error: err?.message || String(err) };
  } finally {
    state.grokBusy = false;
    renderGrokAnalysisBox(rno);
  }
}

async function handleGrokFreeQuestion() {
  const q = (els.grokAskInput?.value || "").trim();
  if (!q) return;
  const rno = state.activeRaceNo;
  const sim = state.simulations[rno];
  const race = state.meeting?.races?.find((r) => r.race_no === rno);
  if (!sim || !race) return;
  if (!state.grokCfg?.apiKey) {
    els.grokConfigPanel?.classList.remove("hidden");
    if (els.grokCfgStatus) {
      els.grokCfgStatus.textContent = "⚠️ 請先輸入你嘅 xAI Grok API Key，神哥先可以用 Grok AI 自由答你問題！";
      els.grokCfgStatus.style.color = "#fde047";
    }
    els.grokApiKeyInput?.focus();
    return;
  }
  if (state.grokBusy) return;
  state.grokBusy = true;
  if (els.grokAskBtn) {
    els.grokAskBtn.disabled = true;
    els.grokAskBtn.textContent = "思考中...";
  }
  try {
    const prevTurns = state.expertChatByRace[rno] || [];
    const resKey = makeRaceResultKey(state.meeting.date, state.meeting.venue, rno);
    const ans = await askGrokFreeQuestion(
      state.grokCfg,
      q,
      {
        sim,
        race,
        trend: state.oddsTrendsByRace[rno],
        risk: state.risk,
        bankroll: state.bankroll,
        raceResult: state.raceResults[resKey] || null,
      },
      prevTurns
    );
    state.expertChatByRace[rno] = [...prevTurns, { q: `🤖 ${q}`, a: `[Grok ${ans.model}]\n${ans.text}` }].slice(-8);
    if (els.grokAskInput) els.grokAskInput.value = "";
    renderExpertChat(rno);
  } catch (err) {
    const prevTurns = state.expertChatByRace[rno] || [];
    state.expertChatByRace[rno] = [...prevTurns, { q: `🤖 ${q}`, a: `⚠️ ${err?.message || err}` }].slice(-8);
    renderExpertChat(rno);
  } finally {
    state.grokBusy = false;
    if (els.grokAskBtn) {
      els.grokAskBtn.disabled = false;
      els.grokAskBtn.textContent = "問神哥";
    }
  }
}

if (els.grokCfgToggleBtn) {
  els.grokCfgToggleBtn.addEventListener("click", () => {
    els.grokConfigPanel?.classList.toggle("hidden");
    updateGrokConfigUI();
  });
}
if (els.grokSaveCfgBtn) {
  els.grokSaveCfgBtn.addEventListener("click", async () => {
    const cfg = readGrokFormConfig();
    state.grokCfg = await saveGrokConfig(cfg);
    pushStateToExtBridge({ grokCfg: state.grokCfg });
    updateGrokConfigUI();
    if (els.grokCfgStatus) {
      els.grokCfgStatus.textContent = cfg.apiKey
        ? `✅ 已儲存 Grok 設定（模型：${cfg.model}），而家可以撳「🤖 Grok 深度拆局」！`
        : "✅ 已清除 API Key。";
      els.grokCfgStatus.style.color = "#4ade80";
    }
  });
}
if (els.grokTestConnBtn) {
  els.grokTestConnBtn.addEventListener("click", async () => {
    const cfg = readGrokFormConfig();
    if (els.grokCfgStatus) {
      els.grokCfgStatus.textContent = "🔄 正在測試 Grok API 連線...";
      els.grokCfgStatus.style.color = "#fde047";
    }
    try {
      const res = await testGrokConnection(cfg);
      // Populate live models into select if returned
      if (res.models?.length && els.grokModelSel) {
        const curVal = cfg.model;
        const existing = new Set([...els.grokModelSel.options].map((o) => o.value));
        for (const mid of res.models) {
          if (!existing.has(mid)) {
            const opt = document.createElement("option");
            opt.value = mid;
            opt.textContent = `${mid}（帳戶可用）`;
            els.grokModelSel.appendChild(opt);
          }
        }
        if (res.models.includes(curVal)) els.grokModelSel.value = curVal;
      }
      state.grokCfg = await saveGrokConfig(cfg);
      pushStateToExtBridge({ grokCfg: state.grokCfg });
      updateGrokConfigUI();
      if (els.grokCfgStatus) {
        els.grokCfgStatus.textContent = res.message;
        els.grokCfgStatus.style.color = "#4ade80";
      }
    } catch (err) {
      if (els.grokCfgStatus) {
        els.grokCfgStatus.textContent = `❌ ${err?.message || err}`;
        els.grokCfgStatus.style.color = "#fca5a5";
      }
    }
  });
}
if (els.grokDeepBtn) {
  els.grokDeepBtn.addEventListener("click", () => runGrokDeepAnalysisForActiveRace());
}
if (els.grokAskBtn) {
  els.grokAskBtn.addEventListener("click", () => handleGrokFreeQuestion());
}
if (els.grokAskInput) {
  els.grokAskInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleGrokFreeQuestion();
    }
  });
}

// =========================================================================
// 🏁 Race Results Input, 1-Click Auto-Settlement & 神哥 Accuracy Scorecard
// =========================================================================
const DIV_KEYS = ["WIN", "PLA1", "PLA2", "PLA3", "QIN", "QPL12", "QPL13", "QPL23", "TRI", "FF", "TCE"];

function _readResFormData() {
  const rno = Number(els.resRaceSel?.value || state.resSelectedRaceNo || state.activeRaceNo || 1);
  const top4 = [els.res1, els.res2, els.res3, els.res4].map((s) => Number(s?.value || 0)).filter((n) => n > 0);
  const dividends = {};
  for (const k of DIV_KEYS) {
    const val = Number(document.getElementById(`div${k}`)?.value || 0);
    if (val > 0) dividends[k] = val;
  }
  const race = state.meeting?.races?.find((r) => r.race_no === rno);
  return {
    date: state.meeting?.date || "",
    venue: state.meeting?.venue || "沙田",
    raceNo: rno,
    raceName: race?.race_name_zh || "",
    top4,
    dividends,
    updatedAt: Date.now(),
  };
}

function _fillResFormFromRecord(rno) {
  if (!state.meeting) return;
  const race = state.meeting.races.find((r) => r.race_no === rno) || state.meeting.races[0];
  if (!race) return;

  const optsHtml =
    `<option value="0">-- 選擇馬匹 --</option>` +
    race.horses
      .map((h) => `<option value="${h.number}">${h.number}號 ${h.name_zh}</option>`)
      .join("");
  for (const sel of [els.res1, els.res2, els.res3, els.res4]) {
    if (sel) sel.innerHTML = optsHtml;
  }

  const key = makeRaceResultKey(state.meeting.date, state.meeting.venue, race.race_no);
  const saved = state.raceResults[key];
  const top4 = saved?.top4 || [];
  if (els.res1) els.res1.value = String(top4[0] || 0);
  if (els.res2) els.res2.value = String(top4[1] || 0);
  if (els.res3) els.res3.value = String(top4[2] || 0);
  if (els.res4) els.res4.value = String(top4[3] || 0);

  for (const k of DIV_KEYS) {
    const inp = document.getElementById(`div${k}`);
    if (inp) inp.value = saved?.dividends?.[k] > 0 ? String(saved.dividends[k]) : "";
  }
}

function renderResSettlePreview() {
  if (!els.resSettlePreview || !state.meeting) return;
  const draft = _readResFormData();
  const rno = draft.raceNo;
  const pending = state.ledgerEntries.filter(
    (e) => e.status === "pending" && Number(e.raceNo) === rno && (!state.meeting.date || e.date === state.meeting.date)
  );

  if (draft.top4.length < 3) {
    els.resSettlePreview.classList.add("hidden");
    return;
  }
  const sim = state.simulations[rno];
  const race = state.meeting.races.find((r) => r.race_no === rno);
  const fieldSize = race?.horses?.length || 12;

  if (!pending.length) {
    els.resSettlePreview.classList.remove("hidden");
    els.resSettlePreview.innerHTML = `<span class="muted-xs">✅ 第 ${rno} 場目前冇待結算注項（賽果：${draft.top4.join("-")}）</span>`;
    return;
  }

  let estWinCount = 0;
  let estPayout = 0;
  const rowsHtml = pending
    .map((e) => {
      const ev = evaluateLedgerEntryWithResult(e, draft, sim?.standings || [], fieldSize);
      if (ev.status === "win") {
        estWinCount++;
        estPayout += ev.payout || 0;
      }
      return `<div class="res-prev-row">
        <span><strong>${escapeHtmlLite(e.pool)}</strong> ${escapeHtmlLite(e.selection)}</span>
        <span class="mono" style="color:${ev.status === "win" ? "#4ade80" : "#fca5a5"};white-space:nowrap;">${escapeHtmlLite(ev.detailZh)}</span>
      </div>`;
    })
    .join("");

  els.resSettlePreview.classList.remove("hidden");
  els.resSettlePreview.innerHTML = `
    <div style="font-weight:800;color:#fef08a;margin-bottom:4px;">📋 第 ${rno} 場待結算預覽（共 ${pending.length} 筆｜預計中 ${estWinCount} 筆，合共派彩 HK$${Math.round(estPayout * 10) / 10}）</div>
    ${rowsHtml}`;
}

function renderScorecard() {
  if (!els.scorecardBox || !state.meeting) return;
  const sc = computeMeetingScorecard(state.meeting, state.simulations, state.raceResults);
  if (!sc.settledRaces) {
    els.scorecardBox.classList.add("hidden");
    return;
  }
  const pct = (n) => `${Math.round((n / sc.settledRaces) * 100)}%`;
  els.scorecardBox.classList.remove("hidden");
  els.scorecardBox.innerHTML = `
    <div class="sc-head">📊 神哥賽果覆盤計分板（${state.meeting.date} ${state.meeting.venue}｜已錄 ${sc.settledRaces} 場）</div>
    <div class="sc-kpis">
      <div class="sc-kpi"><span>頭馬 Top-1</span><strong>${sc.top1Win}/${sc.settledRaces} (${pct(sc.top1Win)})</strong></div>
      <div class="sc-kpi"><span>頭馬 Top-3</span><strong>${sc.top3Win}/${sc.settledRaces} (${pct(sc.top3Win)})</strong></div>
      <div class="sc-kpi"><span>Top-4 涵蓋位置Q</span><strong>${sc.top4QplHits}/${sc.settledRaces} (${pct(sc.top4QplHits)})</strong></div>
    </div>
    ${sc.rows
      .map(
        (r) => `<div class="sc-row">
        <span><strong>R${r.raceNo}</strong> 實際 ${r.actualTop4.join("-")}</span>
        <span class="muted-xs">神哥Top4：${r.top4Pick.join(",")} ${r.hitWinTop1 ? "🥇中頭馬" : r.hitQpl ? "✅中QPL" : `頭馬排#${r.winRank || "?"}`}</span>
      </div>`
      )
      .join("")}`;
}

function renderResultsPanel() {
  if (!els.resRaceSel || !state.meeting?.races?.length) return;
  const validNos = state.meeting.races.map((r) => r.race_no);
  if (!validNos.includes(state.resSelectedRaceNo)) {
    state.resSelectedRaceNo = validNos.includes(state.activeRaceNo) ? state.activeRaceNo : validNos[0];
  }
  els.resRaceSel.innerHTML = state.meeting.races
    .map((r) => {
      const k = makeRaceResultKey(state.meeting.date, state.meeting.venue, r.race_no);
      const hasRes = Boolean(state.raceResults[k]?.top4?.length);
      return `<option value="${r.race_no}" ${r.race_no === state.resSelectedRaceNo ? "selected" : ""}>${hasRes ? "✅ " : ""}R${r.race_no} ${r.race_name_zh}</option>`;
    })
    .join("");
  _fillResFormFromRecord(state.resSelectedRaceNo);
  renderResSettlePreview();
  renderScorecard();
}

if (els.resRaceSel) {
  els.resRaceSel.addEventListener("change", () => {
    state.resSelectedRaceNo = Number(els.resRaceSel.value) || 1;
    _fillResFormFromRecord(state.resSelectedRaceNo);
    if (els.resStatusTxt) els.resStatusTxt.textContent = "";
    renderResSettlePreview();
  });
}
for (const sel of [els.res1, els.res2, els.res3, els.res4]) {
  if (sel) sel.addEventListener("change", () => renderResSettlePreview());
}
for (const k of DIV_KEYS) {
  const inp = document.getElementById(`div${k}`);
  if (inp) inp.addEventListener("input", () => renderResSettlePreview());
}
if (els.fetchHkjcResBtn) {
  els.fetchHkjcResBtn.addEventListener("click", async () => {
    if (!state.meeting) return;
    const rno = Number(els.resRaceSel?.value || state.resSelectedRaceNo || 1);
    const race = state.meeting.races.find((r) => r.race_no === rno);
    if (els.resStatusTxt) {
      els.resStatusTxt.textContent = `🔄 正在從馬會抓取第 ${rno} 場官方賽果及派彩...`;
      els.resStatusTxt.style.color = "#fde047";
    }
    try {
      const fetched = await fetchHkjcOfficialResult({
        date: state.meeting.date,
        venue: state.meeting.venue,
        raceNo: rno,
        raceName: race?.race_name_zh || "",
      });
      const key = makeRaceResultKey(state.meeting.date, state.meeting.venue, rno);
      state.raceResults = await saveRaceResults({ ...state.raceResults, [key]: fetched });
      pushStateToExtBridge({ raceResults: state.raceResults });
      renderResultsPanel();
      if (els.resStatusTxt) {
        els.resStatusTxt.textContent = `✅ 已抓到第 ${rno} 場官方賽果：${fetched.top4.join("-")}！請核對後按「⚡ 一鍵結算本場注項」。`;
        els.resStatusTxt.style.color = "#4ade80";
      }
    } catch (err) {
      if (els.resStatusTxt) {
        els.resStatusTxt.textContent = `⚠️ ${err?.message || err}`;
        els.resStatusTxt.style.color = "#fca5a5";
      }
    }
  });
}
if (els.saveResBtn) {
  els.saveResBtn.addEventListener("click", async () => {
    if (!state.meeting) return;
    const rec = _readResFormData();
    if (rec.top4.length < 3 || new Set(rec.top4).size !== rec.top4.length) {
      if (els.resStatusTxt) {
        els.resStatusTxt.textContent = "⚠️ 請至少選擇唔重複嘅冠、亞、季軍馬匹！";
        els.resStatusTxt.style.color = "#fca5a5";
      }
      return;
    }
    const key = makeRaceResultKey(rec.date, rec.venue, rec.raceNo);
    state.raceResults = await saveRaceResults({ ...state.raceResults, [key]: rec });
    pushStateToExtBridge({ raceResults: state.raceResults });
    renderResultsPanel();
    if (els.resStatusTxt) {
      els.resStatusTxt.textContent = `✅ 已儲存第 ${rec.raceNo} 場賽果（${rec.top4.join("-")}）並更新神哥覆盤！`;
      els.resStatusTxt.style.color = "#4ade80";
    }
  });
}
if (els.autoSettleRaceBtn) {
  els.autoSettleRaceBtn.addEventListener("click", async () => {
    if (!state.meeting) return;
    const rec = _readResFormData();
    if (rec.top4.length < 3 || new Set(rec.top4).size !== rec.top4.length) {
      if (els.resStatusTxt) {
        els.resStatusTxt.textContent = "⚠️ 請先選擇唔重複嘅冠、亞、季軍馬匹！";
        els.resStatusTxt.style.color = "#fca5a5";
      }
      return;
    }
    const key = makeRaceResultKey(rec.date, rec.venue, rec.raceNo);
    state.raceResults = await saveRaceResults({ ...state.raceResults, [key]: rec });
    pushStateToExtBridge({ raceResults: state.raceResults });

    const sim = state.simulations[rec.raceNo];
    const race = state.meeting.races.find((r) => r.race_no === rec.raceNo);
    const fieldSize = race?.horses?.length || 12;

    let settledCount = 0;
    let winCount = 0;
    let totalPay = 0;
    let nextEntries = state.ledgerEntries;

    for (const entry of state.ledgerEntries) {
      if (entry.status !== "pending") continue;
      if (Number(entry.raceNo) !== rec.raceNo) continue;
      if (rec.date && entry.date && entry.date !== rec.date) continue;

      const ev = evaluateLedgerEntryWithResult(entry, rec, sim?.standings || [], fieldSize);
      if (!ev.matched) continue;
      nextEntries = settleLedgerEntry(nextEntries, entry.id, {
        status: ev.status,
        payout: ev.payout,
      });
      settledCount++;
      if (ev.status === "win") {
        winCount++;
        totalPay += ev.payout || 0;
      }
    }

    if (settledCount > 0) {
      await persistAndSyncLedger(nextEntries);
    }
    renderLedger();
    const activeSim = state.simulations[state.activeRaceNo];
    if (activeSim) renderBetting(activeSim);
    if (els.resStatusTxt) {
      els.resStatusTxt.textContent =
        settledCount > 0
          ? `🎉 第 ${rec.raceNo} 場結算完成！共結算 ${settledCount} 筆（中 ${winCount} 筆，合共派彩 HK$${Math.round(totalPay * 10) / 10}）`
          : `✅ 已儲存第 ${rec.raceNo} 場賽果（${rec.top4.join("-")}），本場暫無待結算注項。`;
      els.resStatusTxt.style.color = "#4ade80";
    }
  });
}

// Live Two-Way Bridge Listener with Desktop eWin Extension (sync_bridge.js)
window.addEventListener("message", async (ev) => {
  if (ev.source !== window) return;
  const msg = ev.data;
  if (!msg || msg.channel !== SYNC_CHANNEL || msg.dir !== "ext->web") return;
  state.extSyncConnected = true;
  window.__SHENGOR_EXT_BRIDGE_READY__ = true;
  if (msg.capabilities?.proxyFetch) {
    window.__SHENGOR_EXT_PROXY_READY__ = true;
    if (els.grokCfgStatus && /舊版|重載|刷新/.test(els.grokCfgStatus.textContent || "")) {
      els.grokCfgStatus.textContent = `🟢 已連線桌面插件免 CORS 代理（v${msg.capabilities.version || "4.1"}），隨時可測試 Grok！`;
      els.grokCfgStatus.style.color = "#4ade80";
    }
  }
  if (msg.type === "BRIDGE_READY") {
    await applyRemoteSyncSnapshot(msg.payload, { pushMergedBack: true });
    if (!window.__SHENGOR_EXT_PROXY_READY__ && els.grokCfgStatus) {
      els.grokCfgStatus.textContent =
        "⚠️ 偵測到桌面插件仍係舊版（未有 Grok 代理）：請喺擴充功能頁按「重新載入 ↻」升級到 v4.1.1，再按 F5 刷新此頁！";
      els.grokCfgStatus.style.color = "#fde047";
    }
  } else if (msg.type === "SYNC_SNAPSHOT") {
    await applyRemoteSyncSnapshot(msg.payload, { pushMergedBack: false });
  } else if (msg.type === "SYNC_ACK") {
    state.lastSyncAt = msg.payload?.lastSyncAt || Date.now();
    updateSyncStatusUI();
  }
});

if (els.ledgerStatusFilter) {
  els.ledgerStatusFilter.querySelectorAll(".lf-btn").forEach((b) => {
    b.addEventListener("click", () => {
      state.ledgerFilterStatus = b.dataset.st || "all";
      els.ledgerStatusFilter.querySelectorAll(".lf-btn").forEach((x) => x.classList.toggle("active", x === b));
      renderLedger();
    });
  });
}

async function handleFetchLiveOdds({ silent = false } = {}) {
  if (!state.meeting || state.isFetchingOdds) return;
  state.isFetchingOdds = true;
  state.lastOddsFetchTs = Date.now();
  const prevSims = { ...state.simulations };
  const curSimBefore = state.simulations[state.activeRaceNo];
  if (curSimBefore && state.lastSchedule) updateExpertLiveStatusUI(curSimBefore, state.lastSchedule);
  if (!silent) setLoading(true, "正在連線馬會伺服器抓取即時獨贏及位置賠率...");
  try {
    const res = await fetchHkjcMeetingOdds(state.meeting, (msg) => {
      if (!silent) setLoading(true, msg);
    });
    const hist = loadOddsHistory(state.meeting.meeting_id);
    if (res.ok && res.snapshot) {
      // If previous snapshots were demo, start clean live timeline!
      const baseSnaps = hist.mode === "live" ? hist.snapshots || [] : [];
      baseSnaps.push(res.snapshot);
      const updated = {
        mode: "live",
        snapshots: baseSnaps,
        lastCheckMsg: res.message,
      };
      saveOddsHistory(state.meeting.meeting_id, updated);
      runAllSimulations(state.meeting, {
        preferredRaceNo: state.activeRaceNo,
        isSavedUpload: state.isSavedUpload,
        keepOverrides: true,
      });
      // Compute live change diffs ("神哥臨場更新快報") for every race
      const tLabel = res.snapshot.timeLabel || new Date().toLocaleTimeString("zh-HK", { hour12: false, hour: "2-digit", minute: "2-digit" });
      for (const r of state.meeting.races || []) {
        const diff = buildLiveUpdateDiff(prevSims[r.race_no], state.simulations[r.race_no], { timeLabel: tLabel });
        if (diff) state.liveDiffByRace[r.race_no] = diff;
      }
      renderExpertDiffBanner(state.activeRaceNo);
    } else {
      hist.lastCheckMsg = res.message;
      saveOddsHistory(state.meeting.meeting_id, hist);
      state.oddsHistory = hist;
      const sim = state.simulations[state.activeRaceNo];
      if (sim) renderOddsPanel(sim);
    }
  } catch (err) {
    const msg = `⚠️ 連線馬會失敗（${err.message || "網絡錯誤"}），目前沿用已記錄／估算賠率。`;
    state.oddsHistory.lastCheckMsg = msg;
    const sim = state.simulations[state.activeRaceNo];
    if (sim) renderOddsPanel(sim);
  } finally {
    state.isFetchingOdds = false;
    const curSimAfter = state.simulations[state.activeRaceNo];
    if (curSimAfter && state.lastSchedule) updateExpertLiveStatusUI(curSimAfter, state.lastSchedule);
    if (!silent) setLoading(false);
  }
}

function tickAdaptiveOddsAutoFetch() {
  if (!state.meeting || state.isFetchingOdds || document.visibilityState !== "visible") return;
  const sched = computeRaceSchedule(state.meeting, { demoOverride: state.demoCountdown });
  state.lastSchedule = sched;
  const info = getAdaptiveOddsIntervalInfo(sched, state.oddsAutoIntervalMin, state.activeRaceNo);
  const sim = state.simulations[state.activeRaceNo];
  if (sim) updateExpertLiveStatusUI(sim, sched);
  if (!info.enabled) return;

  // On non-race-day (unless demo countdown is active), still respect normal user timer gently
  const elapsedSec = (Date.now() - state.lastOddsFetchTs) / 1000;
  if (state.lastOddsFetchTs === 0) {
    state.lastOddsFetchTs = Date.now();
    return;
  }
  if (elapsedSec >= info.intervalSec) {
    handleFetchLiveOdds({ silent: true });
  }
}

function scheduleOddsAutoRecorder() {
  if (state.oddsTimerId) {
    clearInterval(state.oddsTimerId);
    state.oddsTimerId = null;
  }
  if (state.oddsAutoIntervalMin > 0) {
    if (!state.lastOddsFetchTs) state.lastOddsFetchTs = Date.now();
    // 15s lightweight heartbeat dynamically adapts to 2-min (<=15m) & 1-min (<=5m) pre-race cadence!
    state.oddsTimerId = setInterval(tickAdaptiveOddsAutoFetch, 15000);
  }
}

// Auto catch-up when user unlocks phone & returns to tab after >= adaptive interval
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.oddsAutoIntervalMin > 0 && state.meeting) {
    const sched = computeRaceSchedule(state.meeting, { demoOverride: state.demoCountdown });
    const info = getAdaptiveOddsIntervalInfo(sched, state.oddsAutoIntervalMin, state.activeRaceNo);
    const elapsedSec = (Date.now() - state.lastOddsFetchTs) / 1000;
    if (info.enabled && elapsedSec >= info.intervalSec) {
      handleFetchLiveOdds({ silent: true });
    }
  }
});

if (els.quickOddsBtn) {
  els.quickOddsBtn.addEventListener("click", () => switchTab("tabData"));
}
if (els.fetchOddsBtn) {
  els.fetchOddsBtn.addEventListener("click", () => handleFetchLiveOdds({ silent: false }));
}
if (els.oddsAutoSel) {
  els.oddsAutoSel.addEventListener("change", (e) => {
    state.oddsAutoIntervalMin = Number(e.target.value) || 0;
    saveUserPrefs();
    scheduleOddsAutoRecorder();
    const sim = state.simulations[state.activeRaceNo];
    if (sim) renderOddsPanel(sim);
  });
}
if (els.demoOddsBtn) {
  els.demoOddsBtn.addEventListener("click", () => {
    if (!state.meeting) return;
    const prevSims = { ...state.simulations };
    const demoHist = generateDemoOddsTimeline(state.meeting);
    saveOddsHistory(state.meeting.meeting_id, demoHist);
    runAllSimulations(state.meeting, {
      preferredRaceNo: state.activeRaceNo,
      isSavedUpload: state.isSavedUpload,
      keepOverrides: true,
    });
    const tLabel = new Date().toLocaleTimeString("zh-HK", { hour12: false, hour: "2-digit", minute: "2-digit" });
    for (const r of state.meeting.races || []) {
      const diff = buildLiveUpdateDiff(prevSims[r.race_no], state.simulations[r.race_no], { timeLabel: `演練 ${tLabel}` });
      if (diff) state.liveDiffByRace[r.race_no] = diff;
    }
    renderExpertDiffBanner(state.activeRaceNo);
  });
}
if (els.clearOddsBtn) {
  els.clearOddsBtn.addEventListener("click", () => {
    if (!state.meeting) return;
    state.liveDiffByRace = {};
    clearOddsHistory(state.meeting.meeting_id);
    runAllSimulations(state.meeting, {
      preferredRaceNo: state.activeRaceNo,
      isSavedUpload: state.isSavedUpload,
      keepOverrides: true,
    });
    renderExpertDiffBanner(state.activeRaceNo);
  });
}

els.pdfInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  setLoading(true, `手機正在讀取 ${file.name}...`);
  try {
    const parsed = await parseHkjcPdfFile(file, state.sampleTemplate, (msg) =>
      setLoading(true, msg)
    );
    setLoading(true, `已解析 ${parsed.races.length} 場賽事，正在執行 v2.0 深度模擬並自動儲存...`);
    await new Promise((r) => setTimeout(r, 30));
    await saveUploadedMeeting(parsed);
    runAllSimulations(parsed, { isSavedUpload: true });
    switchTab("tabSim");
  } catch (err) {
    console.error("PDF parse error:", err);
    alert(`解析失敗：${err.message || err}`);
  } finally {
    setLoading(false);
    e.target.value = "";
  }
});

if (els.clearSavedBtn) {
  els.clearSavedBtn.addEventListener("click", async () => {
    await clearSavedMeeting();
    if (state.sampleTemplate) {
      runAllSimulations(structuredClone(state.sampleTemplate), { isSavedUpload: false });
      switchTab("tabSim");
    }
  });
}

// Register PWA Service Worker
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// Startup: restore saved user prefs & last uploaded meeting (fallback to built-in meeting)
(async () => {
  state.placedTickets = loadPlacedTickets();
  state.ledgerEntries = await loadLedgerEntries();
  state.grokCfg = await loadGrokConfig();
  state.raceResults = await loadRaceResults();
  updateGrokConfigUI();
  renderLedger();
  const prefs = loadUserPrefs();
  if (prefs) {
    if (prefs.bankroll >= 100) {
      state.bankroll = prefs.bankroll;
      els.bankrollInput.value = prefs.bankroll;
    }
    if (["conservative", "balanced", "aggressive"].includes(prefs.risk)) {
      state.risk = prefs.risk;
      document.querySelectorAll(".risk-btn").forEach((x) => x.classList.toggle("active", x.dataset.risk === state.risk));
    }
    if (typeof prefs.oddsAutoIntervalMin === "number") {
      state.oddsAutoIntervalMin = prefs.oddsAutoIntervalMin;
      if (els.oddsAutoSel) els.oddsAutoSel.value = String(prefs.oddsAutoIntervalMin);
    }
    if (typeof prefs.reminderLeadMin === "number") {
      state.reminderLeadMin = prefs.reminderLeadMin;
    }
    if (typeof prefs.reminderSoundOn === "boolean") {
      state.reminderSoundOn = prefs.reminderSoundOn;
    }
    if (prefs.activePresetId) state.activePresetId = prefs.activePresetId;
    if (prefs.presetUnitStake >= 10) state.presetUnitStake = prefs.presetUnitStake;
  }
  updateReminderControlsUI();
  updateSyncStatusUI();
  scheduleOddsAutoRecorder();
  startRaceReminderClock();

  setLoading(true, "正在載入賽事並執行 v2.0 蒙地卡羅深度模擬...");
  try {
    const resp = await fetch("./data/sample_meeting.json");
    const data = await resp.json();
    state.sampleTemplate = structuredClone(data);

    const savedMeeting = await loadSavedMeeting();
    if (savedMeeting) {
      setLoading(true, `正在恢復已儲存嘅 ${savedMeeting.date} ${savedMeeting.venue} (${savedMeeting.races.length}場)...`);
      await new Promise((r) => setTimeout(r, 20));
      runAllSimulations(savedMeeting, { preferredRaceNo: prefs?.activeRaceNo, isSavedUpload: true });
    } else {
      runAllSimulations(data, { preferredRaceNo: prefs?.activeRaceNo, isSavedUpload: false });
    }
    // Request immediate two-way sync if Desktop eWin Extension (sync_bridge.js) is installed
    try {
      window.postMessage({ channel: SYNC_CHANNEL, dir: "web->ext", type: "REQUEST_SYNC" }, "*");
    } catch {}
  } catch (err) {
    els.meetingSub.textContent = `載入失敗：${err.message}`;
  } finally {
    setLoading(false);
  }
})();
