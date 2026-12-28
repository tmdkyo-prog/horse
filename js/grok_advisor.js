/**
 * 🤖 Grok API Integration Module for 🎩 專家神哥 (v4.1 — Shared by Mobile Web App + Desktop eWin Extension)
 * - OpenAI-compatible xAI Grok API (/v1/chat/completions & /v1/models)
 * - Zero-CORS automatic routing via Extension Background Worker when running in eWin Extension
 *   OR in Desktop Web App with our sync_bridge.js installed; direct fetch fallback on mobile/proxy!
 * - API key is stored ONLY locally on user's device (localStorage / chrome.storage.local), never committed.
 */

const GROK_CFG_STORAGE_KEY = "hkjc_grok_cfg_v1";
const GROK_SYNC_CHANNEL = "SHENGOR_SYNC_V1";

export const GROK_MODEL_PRESETS = [
  { id: "grok-4.7", label: "Grok 4.7（旗艦最強）" },
  { id: "grok-4.6", label: "Grok 4.6（高階推理）" },
  { id: "grok-4.3", label: "Grok 4.3（均衡極速）" },
  { id: "grok-4.20-reasoning", label: "Grok 4.20 Reasoning（深度思考）" },
  { id: "grok-3", label: "Grok 3（經典穩定）" },
  { id: "grok-3-mini", label: "Grok 3 Mini（慳額快速）" },
];

export const DEFAULT_GROK_CFG = {
  apiKey: "",
  model: "grok-3",
  baseUrl: "https://api.x.ai/v1",
  updatedAt: 0,
};

function _hasExtStorageGrok() {
  return typeof chrome !== "undefined" && Boolean(chrome?.storage?.local);
}

function _hasExtRuntimeGrok() {
  return typeof chrome !== "undefined" && Boolean(chrome?.runtime?.sendMessage);
}

export async function loadGrokConfig() {
  if (_hasExtStorageGrok()) {
    return new Promise((resolve) => {
      chrome.storage.local.get([GROK_CFG_STORAGE_KEY], (res) => {
        resolve({ ...DEFAULT_GROK_CFG, ...(res?.[GROK_CFG_STORAGE_KEY] || {}) });
      });
    });
  }
  try {
    const raw = localStorage.getItem(GROK_CFG_STORAGE_KEY);
    if (raw) return { ...DEFAULT_GROK_CFG, ...JSON.parse(raw) };
  } catch {}
  return { ...DEFAULT_GROK_CFG };
}

export async function saveGrokConfig(cfg) {
  const clean = {
    apiKey: String(cfg?.apiKey || "").trim(),
    model: String(cfg?.model || DEFAULT_GROK_CFG.model).trim() || DEFAULT_GROK_CFG.model,
    baseUrl: String(cfg?.baseUrl || DEFAULT_GROK_CFG.baseUrl).trim().replace(/\/+$/, "") || DEFAULT_GROK_CFG.baseUrl,
    updatedAt: Number(cfg?.updatedAt || Date.now()),
  };
  if (_hasExtStorageGrok()) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [GROK_CFG_STORAGE_KEY]: clean }, () => resolve(clean));
    });
  }
  try {
    localStorage.setItem(GROK_CFG_STORAGE_KEY, JSON.stringify(clean));
  } catch {}
  return clean;
}

/**
 * Send HTTP request via:
 * 1) chrome.runtime.sendMessage (inside eWin Extension -> background.js, zero CORS)
 * 2) window.postMessage -> sync_bridge.js -> background.js (inside Web App when extension installed, zero CORS)
 * 3) Direct browser fetch (when using CORS-enabled proxy / gateway or direct xAI access)
 */
function _callViaWebBridge(url, { method = "POST", headers = {}, body = null, timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const reqId = `grok_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let acked = false;
    const ackTimer = setTimeout(() => {
      if (!acked) {
        clearTimeout(timer);
        window.removeEventListener("message", onMsg);
        const e = new Error("BRIDGE_NO_ACK");
        e.code = "BRIDGE_NO_ACK";
        reject(e);
      }
    }, 1800);

    const timer = setTimeout(() => {
      clearTimeout(ackTimer);
      window.removeEventListener("message", onMsg);
      reject(
        new Error(
          `連線 Grok API 逾時（${Math.round(timeoutMs / 1000)}秒）。請檢查網絡連線（香港或部分網絡連 api.x.ai 可能需要開啟 VPN），或稍後再試。`
        )
      );
    }, timeoutMs + 2000);

    function onMsg(ev) {
      if (ev.source !== window) return;
      const msg = ev.data;
      if (!msg || msg.channel !== GROK_SYNC_CHANNEL || msg.dir !== "ext->web") return;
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
      if (msg.ok) resolve({ status: msg.status, text: msg.text });
      else reject(new Error(msg.error || "插件代理連線失敗"));
    }

    window.addEventListener("message", onMsg);
    window.postMessage(
      {
        channel: GROK_SYNC_CHANNEL,
        dir: "web->ext",
        type: "PROXY_FETCH_REQ",
        reqId,
        payload: { url, method, headers, body, timeoutMs },
      },
      "*"
    );
  });
}

async function _directBrowserFetch(url, { method = "POST", headers = {}, body = null, timeoutMs = 60000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method,
      headers,
      body: method === "GET" ? undefined : body,
      signal: controller.signal,
    });
    clearTimeout(timer);
    return { status: resp.status, text: await resp.text() };
  } catch (netErr) {
    clearTimeout(timer);
    if (netErr?.name === "AbortError") {
      throw new Error(
        `直連 Grok API 逾時（${Math.round(timeoutMs / 1000)}秒），請檢查網絡連線或確認地區是否需要開 VPN 連接 api.x.ai。`
      );
    }
    const hasOldExt =
      typeof window !== "undefined" && window.__SHENGOR_EXT_BRIDGE_READY__ && !window.__SHENGOR_EXT_PROXY_READY__;
    if (hasOldExt) {
      throw new Error(
        "偵測到你電腦仍運行舊版「神哥 eWin 插件」！請到 edge://extensions 或 chrome://extensions 按「重新載入 ↻」升級到 v4.1.1，然後按 F5 刷新此網頁，即可自動免 CORS 連線 Grok！"
      );
    }
    throw new Error(
      `瀏覽器直連 Grok API 失敗（CORS 跨網域限制或網絡封鎖：${netErr.message || netErr}）。建議喺電腦安裝／重新載入「神哥 eWin 插件 v4.1.1」後按 F5 刷新（自動免 CORS），或於下方填入支援 CORS 嘅代理 Base URL。`
    );
  }
}

async function _grokFetchJson(cfg, path, { method = "POST", bodyObj = null, timeoutMs = 90000 } = {}) {
  const apiKey = String(cfg?.apiKey || "").trim();
  if (!apiKey) {
    throw new Error("未設定 Grok API Key！請先輸入你嘅 xAI API Key（xai-...）。");
  }
  const baseUrl = String(cfg?.baseUrl || DEFAULT_GROK_CFG.baseUrl).trim().replace(/\/+$/, "");
  const url = `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;

  let resStatus = 0;
  let resText = "";

  if (_hasExtRuntimeGrok()) {
    const res = await new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(
          { type: "PROXY_FETCH", payload: { url, method, headers, body: bodyStr, timeoutMs } },
          (reply) => {
            if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
            resolve(reply);
          }
        );
      } catch (e) {
        reject(new Error("插件剛更新，請按 F5 刷新頁面再試！"));
      }
    });
    if (!res?.ok) throw new Error(res?.error || "插件連線 Grok API 失敗");
    resStatus = res.status;
    resText = res.text || "";
  } else if (typeof window !== "undefined" && window.__SHENGOR_EXT_PROXY_READY__) {
    try {
      const res = await _callViaWebBridge(url, { method, headers, body: bodyStr, timeoutMs });
      resStatus = res.status;
      resText = res.text || "";
    } catch (bridgeErr) {
      if (bridgeErr?.code === "BRIDGE_NO_ACK") {
        // Bridge stopped responding (extension reloaded without page refresh) -> try direct fetch or guide user
        window.__SHENGOR_EXT_PROXY_READY__ = false;
        const res = await _directBrowserFetch(url, { method, headers, body: bodyStr, timeoutMs });
        resStatus = res.status;
        resText = res.text || "";
      } else {
        throw bridgeErr;
      }
    }
  } else {
    // If user has old v3.2 extension & default api.x.ai URL, give instant actionable upgrade hint!
    const hasOldExt =
      typeof window !== "undefined" && window.__SHENGOR_EXT_BRIDGE_READY__ && !window.__SHENGOR_EXT_PROXY_READY__;
    if (hasOldExt && /^https:\/\/api\.x\.ai\b/i.test(url)) {
      throw new Error(
        "你電腦嘅「神哥 eWin 插件」未更新到 v4.1.1（舊版未支援免 CORS 代理）！請先喺 edge://extensions 或 chrome://extensions 按「重新載入 ↻」，再按 F5 刷新此網頁即可即時連線！"
      );
    }
    const res = await _directBrowserFetch(url, { method, headers, body: bodyStr, timeoutMs });
    resStatus = res.status;
    resText = res.text || "";
  }

  let parsed = null;
  try {
    parsed = resText ? JSON.parse(resText) : null;
  } catch {}

  if (resStatus < 200 || resStatus >= 300) {
    const errMsg = parsed?.error?.message || parsed?.error || resText.slice(0, 220) || `HTTP ${resStatus}`;
    if (resStatus === 401) throw new Error(`API Key 無效或已過期（HTTP 401）：${errMsg}`);
    if (resStatus === 404) throw new Error(`模型名稱「${cfg.model}」無效或帳戶未開通（HTTP 404），可按「🔍 測試連線」查看可用模型。`);
    if (resStatus === 429) throw new Error(`Grok API 額度不足或請求過頻（HTTP 429）：${errMsg}`);
    throw new Error(`Grok API 錯誤（HTTP ${resStatus}）：${errMsg}`);
  }
  return parsed;
}

export async function testGrokConnection(cfg) {
  const data = await _grokFetchJson(cfg, "/models", { method: "GET", timeoutMs: 18000 });
  const ids = (data?.data || [])
    .map((m) => m.id)
    .filter((id) => typeof id === "string" && !/image|video|voice|embed/i.test(id))
    .sort();
  return {
    ok: true,
    models: ids,
    message: ids.length
      ? `🟢 連線成功！帳戶可用 ${ids.length} 個 Grok 模型（推薦：${ids.slice(0, 4).join("、")}）`
      : "🟢 連線成功！Grok API Key 有效。",
  };
}

/**
 * Build a rich, compact Traditional-Chinese racing dossier for Grok from our v4.0 engine data.
 */
export function buildGrokRaceContext({ sim, race, trend, risk = "balanced", bankroll = 1800, raceResult = null } = {}) {
  if (!sim?.standings?.length) return "暫無賽事資料。";
  const surf = sim.surface && sim.surface.includes("全天候") ? "全天候泥地" : "草地";
  const riskZh = risk === "conservative" ? "保守" : risk === "aggressive" ? "進取" : "穩健";
  const lines = [];
  lines.push(
    `【賽事】第${sim.race_no}場《${sim.race_name_zh}》｜${sim.venue} ${sim.race_class} ${sim.distance}米${surf}（${sim.going || "好地"}）｜預期步速：${sim.pace_forecast}｜模型格局：${sim.bet_mode_info?.tag || sim.bet_mode}｜用戶全日總本金 HK$${bankroll}（${riskZh}策略）`
  );

  if (race?.draw_stats?.length) {
    const topDraws = [...race.draw_stats]
      .filter((d) => d.starts >= 5)
      .sort((a, b) => b.place_rate - a.place_rate)
      .slice(0, 4)
      .map((d) => `${d.draw}檔(上名${d.place_rate}%)`);
    if (topDraws.length) lines.push(`【過去12個月有利檔位】${topDraws.join("、")}`);
  }

  if (trend?.hasData) {
    const alertsStr = (trend.alerts || [])
      .slice(0, 5)
      .map((a) => `${a.number}號${a.signal}(${a.open_win}→${a.cur_win}x)`)
      .join("；");
    lines.push(
      `【馬會即時賠率走勢】已記${trend.snapCount}次（${trend.openTime}→${trend.latestTime}）${alertsStr ? `｜異動：${alertsStr}` : "｜整體平穩"}`
    );
  }

  const horseMap = new Map((race?.horses || []).map((h) => [h.number, h]));
  lines.push("【全部出賽馬匹深度數據（按 v4.0 模型勝率排序）】");
  for (const s of sim.standings) {
    const h = horseMap.get(s.number) || {};
    const claim = Math.abs(h.jockey_allowance || 0);
    const effW = Math.max(103, (s.weight || 125) - claim);
    const runsSummary = (h.recent_runs || [])
      .slice(0, 3)
      .map((r) => `${r.pos}/${r.field_size}(${r.track}${r.distance}m,負${r.time_beaten ?? "?"}s,末${r.last_400m ?? "?"})`)
      .join(" > ");
    const ovStr =
      !h.recent_runs?.length && (h.pre_import_starts || 0) > 0
        ? `｜海外${h.pre_import_starts}戰${h.pre_import_wins}勝${h.pre_import_places}上名`
        : "";
    const flags = [
      s.class_change ? `班次${s.class_change}` : "",
      s.gear ? `配備(${s.gear})` : "",
      s.conghua_trained ? "從化" : "",
      s.vet_flag ? `傷患:${s.vet_flag}` : "",
      s.odds_signal && s.odds_signal !== "平穩" ? `${s.odds_signal}(${s.open_odds}→${s.market_odds}x)` : "",
    ]
      .filter(Boolean)
      .join(",");

    lines.push(
      `- ${s.number}號「${s.name_zh}」[${s.tag}] ${s.draw}檔｜實負${effW}磅(評${s.rating})｜${s.jockey}/${s.trainer}｜${s.running_style}｜賠率${s.market_odds}x${s.place_odds ? `(位${s.place_odds}x)` : ""}｜模擬勝${s.win_prob}%/上名${s.place_prob}%/EV${(s.ev * 100).toFixed(0)}%｜同場同程${h.trk_dist_starts || 0}戰${h.trk_dist_wins || 0}冠${h.trk_dist_places || 0}位${ovStr}${flags ? `｜${flags}` : ""}${runsSummary ? `｜近績:${runsSummary}` : ""}`
    );
  }

  if (sim.tickets?.length) {
    lines.push("【v4.0 系統基礎建議飛單】");
    for (const t of sim.tickets.slice(0, 5)) {
      lines.push(`- ${t.pool}：${t.selection}（${t.lines || 1}注）`);
    }
  }

  if (raceResult?.top4?.length) {
    const names = raceResult.top4.map((n, i) => `第${i + 1}名 ${n}號${horseMap.get(n)?.name_zh || ""}`).join("、");
    lines.push(`【本場已開彩正式賽果】${names}`);
  }

  return lines.join("\n");
}

const SHENGOR_GROK_SYSTEM_PROMPT = `你係香港資深實戰賽馬專家「🎩 神哥」，擁有超過 25 年沙田同跑馬地臨場拆局經驗，亦精通統計模擬、步速形勢、段速締速、負磅減磅同馬會大戶盤口資金流。
請遵守以下原則回答：
1. 全程使用地道、自然、貼地嘅香港廣東話（繁體中文），像真專家同老友喺馬場傾偈咁講重點，唔好講廢話或機械式翻譯腔。
2. 必須根據提供嘅真實馬匹數據（實負磅、檔位、近績時間差、末段締速、同場同程、馬會即時賠率異動、從化/傷患/配備）作深入交叉分析，指出數據背後嘅勝負關鍵，唔好只係照讀數字。
3. 所有投注建議必須嚴格遵守香港賽馬會實戰規則：**每注最低 HK$10（$10 倍數），總額 = 注數 × 每注金額**（例如 4 駒互串係 6 注，每注 $10 即係 HK$60，絕不能寫錯注碼）。
4. 回答結構清晰簡潔（用分段與 emoji 標示），方便用戶喺開跑前 30 秒內一眼睇明並決定落飛。`;

export async function askGrokDeepAnalysis(cfg, ctx) {
  const dossier = buildGrokRaceContext(ctx);
  const userPrompt = ctx.raceResult?.top4?.length
    ? `以下是本場數據及正式賽果，請以「神哥」身份做一個精簡嘅【賽後覆盤】，指出頭三名贏出關鍵、今場有冇爆冷原因，以及下場/日後同類場次嘅啟示：\n\n${dossier}`
    : `以下是今場最新賽事數據與 v4.0 模擬結果，請以「神哥」身份用 Grok 深度推理做一份實戰拆局，必須包含：
1. 🎯【神哥核心判斷與步速劇本】（點出邊隻真係最穩、邊隻熱門有暗湧/負磅或檔位伏位）
2. 💎【最值搏冷腳／黑馬】（揀 1–2 隻有賠率分頭又合形勢嘅馬）
3. 🎫【精準落飛方案】（分別俾一個「$10–$30 細注精選（例如 1注位置Q）」同一個「主力連贏／單T／四連環部署」，列明準確注數 × 每注金額）
4. ⚠️【臨場避雷重點】

${dossier}`;

  const data = await _grokFetchJson(cfg, "/chat/completions", {
    method: "POST",
    bodyObj: {
      model: cfg.model || DEFAULT_GROK_CFG.model,
      temperature: 0.45,
      max_tokens: 950,
      messages: [
        { role: "system", content: SHENGOR_GROK_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
    },
  });

  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Grok 回覆空白，請稍後再試。");
  return {
    text,
    model: data?.model || cfg.model,
    usage: data?.usage || null,
    ts: Date.now(),
  };
}

export async function askGrokFreeQuestion(cfg, question, ctx, prevTurns = []) {
  const dossier = buildGrokRaceContext(ctx);
  const messages = [
    { role: "system", content: `${SHENGOR_GROK_SYSTEM_PROMPT}\n\n以下是當前場次最新完整資料：\n${dossier}` },
  ];
  for (const turn of (prevTurns || []).slice(-4)) {
    if (turn?.q) messages.push({ role: "user", content: String(turn.q) });
    if (turn?.a) messages.push({ role: "assistant", content: String(turn.a) });
  }
  messages.push({ role: "user", content: String(question || "").trim() });

  const data = await _grokFetchJson(cfg, "/chat/completions", {
    method: "POST",
    bodyObj: {
      model: cfg.model || DEFAULT_GROK_CFG.model,
      temperature: 0.5,
      max_tokens: 750,
      messages,
    },
  });

  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Grok 回覆空白，請稍後再試。");
  return {
    text,
    model: data?.model || cfg.model,
    ts: Date.now(),
  };
}
