/**
 * 神哥 — HKJC 人性化投注專家人物模組 (v3.1)
 * Features:
 * - Expressive SVG Character Portrait (動態表情：駐場睇飛 / 穩膽信心 / 混戰謹慎 / 落飛驚喜 / 臨開賽急Call)
 * - Smart HK Post-Time Parser & Real-Time Pre-Race Reminder Scheduler (支援 HKJC PDF 12小時制及 24小時制)
 * - Humanized Hong Kong Cantonese Commentary (結合步速、檔位、騎練、配備、值搏率、即時落飛／暗飛、風險偏好)
 * - Interactive Q&A Dialogue Engine ("問神哥" 即時追問：點買最穩 / 冷門黑馬 / 步速檔位 / 大戶落飛 / 伏位避雷)
 * - Gentle Web Audio Bell Chime + Optional Cantonese TTS Voice (zh-HK)
 */

const HK_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Parse HKJC post_time strings like "18:40", "19.10", "1.00 P.M.", "12.30 P.M.", "下午7時15分"
 * into { hour, minute, label, estimated }.
 */
export function parseRacePostTime(race, meeting, raceIdx = 0) {
  const raw = String(race?.post_time || "").trim();
  let hour = null;
  let minute = null;
  let estimated = false;

  // Format 1: 24h "18:40" or "18.40"
  const m24 = raw.match(/^(\d{1,2})[:.](\d{2})$/);
  if (m24) {
    hour = Number(m24[1]);
    minute = Number(m24[2]);
  }

  // Format 2: "1.00 P.M." / "12:30 PM" / "11.45 A.M."
  if (hour === null) {
    const m12 = raw.match(/(\d{1,2})[:.](\d{2})\s*([AP])\.?M\.?/i);
    if (m12) {
      let h = Number(m12[1]);
      const min = Number(m12[2]);
      const ap = m12[3].toUpperCase();
      if (ap === "P" && h < 12) h += 12;
      if (ap === "A" && h === 12) h = 0;
      hour = h;
      minute = min;
    }
  }

  // Format 3: Chinese "下午1時00分" / "晚上7時15分"
  if (hour === null) {
    const mZh = raw.match(/(上午|下午|晚上)?\s*(\d{1,2})[時點](\d{1,2})/);
    if (mZh) {
      let h = Number(mZh[2]);
      const min = Number(mZh[3]);
      if ((mZh[1] === "下午" || mZh[1] === "晚上") && h < 12) h += 12;
      hour = h;
      minute = min;
    }
  }

  // Fallback estimate if PDF lacked post_time
  if (hour === null || minute === null || hour > 23 || minute > 59) {
    estimated = true;
    const isNight =
      (meeting?.meeting_title || "").includes("夜") ||
      meeting?.venue === "跑馬地";
    const startTotal = isNight ? 18 * 60 + 40 : 13 * 60;
    const step = isNight ? 30 : 30;
    const totalMin = startTotal + Math.max(0, (race?.race_no || raceIdx + 1) - 1) * step;
    hour = Math.floor(totalMin / 60) % 24;
    minute = totalMin % 60;
  }

  const label = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return { hour, minute, label, estimated };
}

/**
 * Get current HK date string ("YYYY-MM-DD") and timestamp helper.
 */
function getHkNowInfo(nowMs = Date.now()) {
  const hkDate = new Date(nowMs + HK_OFFSET_MS);
  const y = hkDate.getUTCFullYear();
  const m = String(hkDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(hkDate.getUTCDate()).padStart(2, "0");
  const hh = hkDate.getUTCHours();
  const mm = hkDate.getUTCMinutes();
  const ss = hkDate.getUTCSeconds();
  return {
    dateStr: `${y}-${m}-${d}`,
    hour: hh,
    minute: mm,
    second: ss,
    nowMs,
  };
}

/**
 * Convert a HK local date + hour/minute into UTC epoch ms.
 */
function hkLocalToEpochMs(dateStr, hour, minute) {
  const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const utcMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour, minute, 0, 0);
  return utcMs - HK_OFFSET_MS;
}

/**
 * Format seconds remaining as "MM:SS" or "X小時YY分".
 */
export function formatCountdown(sec) {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}小時${String(mins).padStart(2, "0")}分`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

/**
 * Compute live schedule & countdown status for all races in the meeting.
 * Supports optional demoCountdownOverride { raceNo, targetMs } for instant live preview!
 */
export function computeRaceSchedule(meeting, { nowMs = Date.now(), demoOverride = null } = {}) {
  const hkNow = getHkNowInfo(nowMs);
  const races = meeting?.races || [];
  const meetingDate = meeting?.date || hkNow.dateStr;
  const isRaceDay = meetingDate === hkNow.dateStr;

  const items = races.map((r, idx) => {
    const pt = parseRacePostTime(r, meeting, idx);
    let targetMs = hkLocalToEpochMs(meetingDate, pt.hour, pt.minute);
    let isDemo = false;

    if (demoOverride && demoOverride.raceNo === r.race_no && demoOverride.targetMs) {
      targetMs = demoOverride.targetMs;
      isDemo = true;
    }

    const diffSec = targetMs !== null ? Math.round((targetMs - nowMs) / 1000) : null;
    let phase = "scheduled"; // scheduled | soon | urgent | post | finished | non_raceday
    if (isDemo || isRaceDay) {
      if (diffSec === null) phase = "scheduled";
      else if (diffSec <= -180) phase = "finished";
      else if (diffSec <= 0) phase = "post";
      else if (diffSec <= 180) phase = "urgent";
      else if (diffSec <= 900) phase = "soon";
      else phase = "scheduled";
    } else {
      phase = "non_raceday";
    }

    return {
      race_no: r.race_no,
      race_name_zh: r.race_name_zh,
      postLabel: pt.label,
      estimated: pt.estimated,
      targetMs,
      diffSec,
      phase,
      isDemo,
    };
  });

  // Pick the most relevant upcoming race (prioritizing demo override, then soonest future race)
  const demoItem = items.find((x) => x.isDemo && x.diffSec > -120);
  const nextUpcoming =
    demoItem ||
    items.find((x) => (x.phase === "urgent" || x.phase === "soon" || x.phase === "post") && x.diffSec > -90) ||
    items.find((x) => isRaceDay && x.diffSec !== null && x.diffSec > 0) ||
    null;

  return {
    hkNow,
    isRaceDay,
    meetingDate,
    items,
    byRace: Object.fromEntries(items.map((x) => [x.race_no, x])),
    nextUpcoming,
  };
}

/**
 * Determine 神哥's current emotional mood based on race timing, betting pattern, and odds steam.
 */
export function resolveExpertMood(sim, trend, scheduleItem) {
  if (scheduleItem && (scheduleItem.phase === "urgent" || scheduleItem.phase === "post")) {
    return {
      mood: "urgent",
      badge: "🚨 臨開閘急Call",
      badgeClass: "exp-badge-urgent",
      title: "神哥 · 臨場督飛中",
    };
  }
  if (scheduleItem && scheduleItem.phase === "soon") {
    return {
      mood: "alert",
      badge: "⏰ 臨場睇盤",
      badgeClass: "exp-badge-soon",
      title: "神哥 · 準備落飛",
    };
  }
  const hasHotSteam = (trend?.alerts || []).some((a) => a.signal_type === "hot");
  if (hasHotSteam) {
    return {
      mood: "excited",
      badge: "🔥 捉到大戶飛",
      badgeClass: "exp-badge-hot",
      title: "神哥 · 實戰睇飛",
    };
  }
  if (sim?.bet_mode === "banker") {
    return {
      mood: "confident",
      badge: "💪 有心水穩膽",
      badgeClass: "exp-badge-confident",
      title: "神哥 · 重心拆局",
    };
  }
  if (sim?.bet_mode === "box") {
    return {
      mood: "cautious",
      badge: "🤔 混戰小心部署",
      badgeClass: "exp-badge-cautious",
      title: "神哥 · 混戰教路",
    };
  }
  return {
    mood: "steady",
    badge: "🟢 駐場分析中",
    badgeClass: "exp-badge-steady",
    title: "神哥 · 資深馬評專家",
  };
}

/**
 * Render an expressive, custom SVG character portrait for 「神哥」 (veteran HK racing pundit).
 * Changes facial expression, glasses glint, tie glow, and badge prop by mood!
 */
export function renderExpertAvatarSvg(mood = "steady") {
  const bgMap = {
    urgent: ["#7f1d1d", "#dc2626"],
    alert: ["#78350f", "#d97706"],
    excited: ["#7c2d12", "#ea580c"],
    confident: ["#064e3b", "#059669"],
    cautious: ["#1e293b", "#475569"],
    steady: ["#064e3b", "#0f766e"],
  };
  const [bg1, bg2] = bgMap[mood] || bgMap.steady;

  // Dynamic eyebrows & mouth
  let browL = "M30 37 Q35 35 40 37";
  let browR = "M48 37 Q53 35 58 37";
  let mouth = "M38 56 Q44 61 50 56";
  let propSvg = "";

  if (mood === "urgent" || mood === "alert") {
    browL = "M30 35 Q35 32 40 36";
    browR = "M48 36 Q53 32 58 35";
    mouth = "M39 57 Q44 54 49 57 Q44 62 39 57 Z"; // speaking urgently
    propSvg = `
      <g transform="translate(62, 12)">
        <circle cx="8" cy="8" r="8" fill="#ef4444" stroke="#fef08a" stroke-width="1.5"/>
        <path d="M8 4 L8 9 L11 11" stroke="#fff" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      </g>`;
  } else if (mood === "excited") {
    browL = "M30 35 Q35 32 40 35";
    browR = "M48 35 Q53 32 58 35";
    mouth = "M36 55 Q44 63 52 55";
    propSvg = `<text x="64" y="24" font-size="14">🔥</text>`;
  } else if (mood === "confident") {
    browL = "M30 36 Q35 34 40 36";
    browR = "M48 35 Q53 32 58 35";
    mouth = "M37 55 Q44 62 52 54";
    propSvg = `<text x="63" y="24" font-size="13">✨</text>`;
  } else if (mood === "cautious") {
    browL = "M30 37 Q35 35 40 37";
    browR = "M48 35 Q53 37 58 35";
    mouth = "M39 57 Q44 56 49 58";
    propSvg = `<text x="64" y="24" font-size="13">🧐</text>`;
  }

  return `
  <svg viewBox="0 0 88 88" class="exp-avatar-svg" aria-label="投注專家神哥">
    <defs>
      <linearGradient id="expBg_${mood}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
      <linearGradient id="expSuit" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1e293b"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
    </defs>
    <!-- Circular Backdrop -->
    <circle cx="44" cy="44" r="42" fill="url(#expBg_${mood})" stroke="#facc15" stroke-width="2.4"/>
    <!-- Smart Blazer Shoulders -->
    <path d="M14 82 C16 66 28 62 44 62 C60 62 72 66 74 82 Z" fill="url(#expSuit)"/>
    <!-- White Shirt Collar & Gold HKJC Tie -->
    <polygon points="36,63 44,75 52,63" fill="#f8fafc"/>
    <polygon points="42,67 46,67 47,80 44,83 41,80" fill="#eab308"/>
    <polygon points="41.5,64 46.5,64 45.5,68 42.5,68" fill="#ca8a04"/>
    <!-- Pocket Square -->
    <polygon points="55,73 62,71 61,76" fill="#10b981"/>
    <!-- Neck -->
    <rect x="38.5" y="55" width="11" height="10" rx="4" fill="#f2c49b"/>
    <!-- Ears -->
    <ellipse cx="24" cy="45" rx="3.4" ry="4.6" fill="#ebb58a"/>
    <ellipse cx="64" cy="45" rx="3.4" ry="4.6" fill="#ebb58a"/>
    <!-- Headset Mic (Broadcast Pundit Style!) -->
    <path d="M23 44 C20 30 30 18 44 18 C58 18 68 30 65 44" fill="none" stroke="#94a3b8" stroke-width="2.2"/>
    <rect x="20.5" y="40" width="4.5" height="9" rx="2" fill="#334155" stroke="#facc15" stroke-width="0.9"/>
    <path d="M22.5 49 Q24 58 35 58" fill="none" stroke="#475569" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="35.5" cy="58" r="2.2" fill="#0f172a" stroke="#facc15" stroke-width="0.8"/>
    <!-- Face -->
    <path d="M26 39 C26 24 62 24 62 39 C62 54 54 62 44 62 C34 62 26 54 26 39 Z" fill="#f6cca6"/>
    <!-- Subtle Cheek Warmth -->
    <ellipse cx="32" cy="50" rx="3.6" ry="2" fill="#f43f5e" opacity="0.16"/>
    <ellipse cx="56" cy="50" rx="3.6" ry="2" fill="#f43f5e" opacity="0.16"/>
    <!-- Hair (Stylish Veteran Salt-and-Pepper Quiff) -->
    <path d="M25 38 C24 24 33 17 45 18 C56 18 64 25 63 38 C60 31 55 27 46 27 C36 27 29 30 25 38 Z" fill="#1e293b"/>
    <path d="M31 23 Q40 20 50 23" fill="none" stroke="#94a3b8" stroke-width="1.4" stroke-linecap="round" opacity="0.65"/>
    <!-- Eyebrows -->
    <path d="${browL}" stroke="#1e293b" stroke-width="2.1" stroke-linecap="round" fill="none"/>
    <path d="${browR}" stroke="#1e293b" stroke-width="2.1" stroke-linecap="round" fill="none"/>
    <!-- Smart Gold-Rim Glasses -->
    <rect x="29" y="39.5" width="12.5" height="8.5" rx="3" fill="rgba(255,255,255,0.16)" stroke="#facc15" stroke-width="1.4"/>
    <rect x="46.5" y="39.5" width="12.5" height="8.5" rx="3" fill="rgba(255,255,255,0.16)" stroke="#facc15" stroke-width="1.4"/>
    <line x1="41.5" y1="43.5" x2="46.5" y2="43.5" stroke="#facc15" stroke-width="1.4"/>
    <!-- Eyes -->
    <circle cx="35.3" cy="43.8" r="2.1" fill="#0f172a"/>
    <circle cx="52.7" cy="43.8" r="2.1" fill="#0f172a"/>
    <circle cx="36" cy="43" r="0.7" fill="#ffffff"/>
    <circle cx="53.4" cy="43" r="0.7" fill="#ffffff"/>
    <!-- Nose -->
    <path d="M44 45 L42.8 51 Q44 52 45.4 51" fill="none" stroke="#c89469" stroke-width="1.4" stroke-linecap="round"/>
    <!-- Light Stubble / Goatee Smile -->
    <path d="${mouth}" stroke="#7c2d12" stroke-width="2" stroke-linecap="round" fill="${mood === "urgent" || mood === "alert" ? "#991b1b" : "none"}"/>
    ${propSvg}
  </svg>`;
}

function getTimeGreeting(hkHour) {
  if (hkHour < 12) return "早晨老友";
  if (hkHour < 17) return "午安老友";
  return "夜晚好老友";
}

function pickKeyHorses(sim, trend) {
  const st = sim?.standings || [];
  const p1 = st[0];
  const p2 = st[1];
  const p3 = st[2];
  const p4 = st[3];
  const dark =
    st.slice(1, 8).find((s) => s.tag === "冷門黑馬" || (s.ev >= 0.12 && s.market_odds >= 8 && s.place_prob >= 22)) ||
    st.slice(1, 8).find((s) => s.tag === "半冷值搏") ||
    p3;
  const alerts = trend?.alerts || [];
  const metaMap = new Map(st.map((s) => [s.number, s]));
  const steamers = alerts
    .filter((a) => a.signal_type === "hot" || a.signal_type === "warm")
    .map((a) => ({ ...a, meta: metaMap.get(a.number) }))
    .filter((a) => a.meta);
  const placeSneaks = alerts
    .filter((a) => a.place_stealth)
    .map((a) => ({ ...a, meta: metaMap.get(a.number) }))
    .filter((a) => a.meta);
  const drifters = alerts
    .filter((a) => a.signal_type === "cold" || a.signal_type === "cool")
    .map((a) => ({ ...a, meta: metaMap.get(a.number) }))
    .filter((a) => a.meta);

  return { p1, p2, p3, p4, dark, steamers, placeSneaks, drifters };
}

function getTicketLineCount(t) {
  if (t?.lines && t.lines >= 1) return Math.round(t.lines);
  const m = String(t?.selection || "").match(/[（(]\s*(\d+)\s*注/);
  return m ? Math.max(1, Number(m[1])) : 1;
}

function formatStakeDetail(t, totalStake) {
  const lines = getTicketLineCount(t);
  if (lines > 1) {
    const unit = Math.max(10, Math.round(totalStake / lines));
    return `每注 $${unit} × ${lines}注 = HK$${totalStake}`;
  }
  return `HK$${totalStake}`;
}

function formatTicketActionPhrase(tickets, getStakeFn) {
  const active = (tickets || [])
    .map((t) => ({ ...t, stake: getStakeFn(t) }))
    .filter((t) => t.stake > 0);
  if (!active.length) return "今場以觀望為主，唔好勉強落注。";
  const top2 = active.slice(0, 2);
  return top2
    .map((t) => {
      const lines = getTicketLineCount(t);
      const stTxt = lines > 1 ? `${lines}注×$${Math.round(t.stake / lines)}=$${t.stake}` : `$${t.stake}`;
      return `【${t.pool.split("（")[0]}】${t.selection}（${stTxt}）`;
    })
    .join(" ＋ ");
}

/**
 * Generate 神哥's main humanized Cantonese briefing for the selected race!
 * Returns { headline, paragraphs[], quickCallText, voiceText, actionChecklist[] }.
 */
export function buildExpertBriefing({
  sim,
  race,
  trend,
  scheduleItem,
  risk = "balanced",
  getStakeFn,
  hkHour = 19,
}) {
  if (!sim || !sim.standings?.length) {
    return {
      headline: "神哥幫緊你睇排位表...",
      paragraphs: ["等我計埋數據先，陣間同你慢慢拆局！"],
      quickCallText: "",
      voiceText: "",
      actionChecklist: [],
    };
  }

  const { p1, p2, p3, p4, dark, steamers, placeSneaks, drifters } = pickKeyHorses(sim, trend);
  const mode = sim.bet_mode || "hybrid";
  const greet = getTimeGreeting(hkHour);
  const surfTxt = sim.surface && sim.surface.includes("全天候") ? "泥地" : "草地";
  const postLbl = scheduleItem?.postLabel ? `${scheduleItem.postLabel}開跑` : "";
  const isUrgent = scheduleItem && (scheduleItem.phase === "urgent" || scheduleItem.phase === "post");
  const isSoon = scheduleItem && scheduleItem.phase === "soon";

  const activeTickets = (sim.tickets || [])
    .map((t) => ({ ...t, stake: getStakeFn(t) }))
    .filter((t) => t.stake > 0);
  const totalStake = activeTickets.reduce((a, b) => a + b.stake, 0);

  // 1) Opening Hook (Humanized based on countdown urgency!)
  let headline = "";
  let opening = "";
  if (isUrgent) {
    const cd = scheduleItem.diffSec > 0 ? `仲有 ${formatCountdown(scheduleItem.diffSec)}` : "隨時入閘";
    headline = `🚨 臨開閘喇！第 ${sim.race_no} 場（${cd}）神哥最後拍板！`;
    opening = `老友快手喇！第 ${sim.race_no} 場《${sim.race_name_zh}》${cd}就開跑！我幫你最後覆核晒數據同飛數，下面呢份就係今場最終落飛方案，總注碼約 HK$${totalStake}，跟住買就唔會手忙腳亂。`;
  } else if (isSoon) {
    const mins = Math.max(1, Math.ceil(scheduleItem.diffSec / 60));
    headline = `⏰ 仲有 ${mins} 分鐘開跑！第 ${sim.race_no} 場神哥臨場提水`;
    opening = `${greet}！第 ${sim.race_no} 場《${sim.race_name_zh}》（${postLbl}）仲有大概 ${mins} 分鐘開閘，而家啱啱好係最黃金嘅落飛時機，等我同你講清楚點部署：`;
  } else {
    headline = `第 ${sim.race_no} 場《${sim.race_name_zh}》神哥拆局${postLbl ? ` · ${postLbl}` : ""}`;
    opening = `${greet}！睇完呢場 ${sim.venue}${sim.race_class} ${sim.distance}米${surfTxt}（預計步速${sim.pace_forecast}），等神哥用最貼地嘅角度同你拆一拆：`;
  }

  // 2) Core Pattern & Horse Read (Banker vs Hybrid vs Box)
  let patternPara = "";
  if (mode === "banker") {
    patternPara =
      `今場係好靚嘅「🎯 有膽格」！${p1.number}號「${p1.name_zh}」（${p1.jockey}，${p1.draw}檔）喺模擬入面勝率高達 ${p1.win_prob}%、上名率 ${p1.place_prob}%，實力同形勢明顯彈離對手一截。有咁穩嘅膽唔使諗複雜，直接用 ${p1.number}號 做主力膽拖 ${p2.number}號「${p2.name_zh}」、${p3.number}號「${p3.name_zh}」` +
      (p4 ? ` 同 ${p4.number}號「${p4.name_zh}」` : "") +
      `，再配返少少副腳互串保險，就唔怕萬一熱膽跑第 3 走漏眼。`;
  } else if (mode === "box") {
    patternPara =
      `坦白講，呢場屬於「⚔️ 大混戰格」，前列幾隻實力貼到實，任何一隻做單膽都好易「中腳唔中膽」！神哥真心勸你千祈唔好盲衝單膽，用 ${p1.number}、${p2.number}、${p3.number}` +
      (p4 ? `、${p4.number}` : "") +
      ` 號「四駒複式互串」連贏同位置Q先係皇道——只要頭四心水入面任何兩隻夾到出嚟就即刻收錢！`;
  } else {
    patternPara =
      `今場唔算一面倒，但又未去到亂晒大籠，屬於「⚖️ 折衷雙膽格」。我最睇好 ${p1.number}號「${p1.name_zh}」（上名 ${p1.place_prob}%）同 ${p2.number}號「${p2.name_zh}」（${p2.jockey}）呢對孖寶，再加上 ${p3.number}號「${p3.name_zh}」做三駒互串主攻，萬一有冷門插花仲可以靠半冷腳補飛。`;
  }

  // 3) Smart Money / Odds Movement / Dark Horse Insight
  let oddsPara = "";
  if (trend?.hasData) {
    const bits = [];
    if (steamers.length) {
      const topS = steamers[0];
      bits.push(
        `🔥 盤口有大動作！${topS.number}號「${topS.meta.name_zh}」由開盤 ${topS.open_win}倍 插落 ${topS.cur_win}倍（跌 ${topS.drop_pct}%），明顯有大戶落飛收貨，飛數企得硬，一定要放落心水！`
      );
    }
    if (placeSneaks.length) {
      const ps = placeSneaks[0];
      bits.push(
        `💎 仲捉到隻鬼馬「位置暗飛」：${ps.number}號「${ps.meta.name_zh}」獨贏 ${ps.cur_win}倍 看似冷門，但位置只得 ${ps.cur_pla}倍，明顯有人暗中掃位置，擺腳博冷一流！`
      );
    }
    if (drifters.length) {
      const dr = drifters[0];
      bits.push(
        `🧊 提提你避雷：${dr.number}號「${dr.meta.name_zh}」由 ${dr.open_win}倍 回飛上到 ${dr.cur_win}倍，臨場飛數走弱，唔好太重手買佢獨贏。`
      );
    }
    if (!bits.length) {
      bits.push(
        `📈 啱啱睇過馬會即時賠率（${trend.openTime}→${trend.latestTime}），暫時飛數都算四平八穩，未見極端異常落飛，可以安心跟返模型數據部署。`
      );
    }
    oddsPara = bits.join(" ");
  } else {
    oddsPara = `💡 貼心提提：而家仲係用模型估算賠率，臨開跑前 10 分鐘記得撳一下「抓最新賠率」，等我幫你睇埋有冇大戶臨場落飛！另外值搏半冷要吼實 ${dark.number}號「${dark.name_zh}」（約 ${dark.market_odds}倍，${dark.jockey}）。`;
  }

  // 4) Personalized Strategy Closing (Adapts to conservative / balanced / aggressive)
  const riskTail =
    risk === "conservative"
      ? `見你揀咗【保守策略】，今場總注碼控制在 HK$${totalStake} 左右，我幫你集中火力喺高命中率嘅位置／位置Q，穩穩陣陣贏粒糖先！`
      : risk === "aggressive"
      ? `見你開咗【進取策略】，今場預咗 HK$${totalStake} 彈藥，除咗主力 Q/PQ，我都留咗注碼比你進攻獨贏同三重彩，博一鋪過肥年！`
      : `以你揀嘅【穩健策略】（總注碼 HK$${totalStake}），我幫你主力打連贏／位置Q，再留少少彈藥做保險同小注搏冷，進可攻退可守。`;

  const quickCallText = `老友！第 ${sim.race_no} 場《${sim.race_name_zh}》就快開跑！神哥建議：${formatTicketActionPhrase(
    sim.tickets,
    getStakeFn
  )}（共 HK$${totalStake}）`;

  const voiceText = `${opening} ${patternPara} ${oddsPara} 總結點買：${formatTicketActionPhrase(
    sim.tickets,
    getStakeFn
  )}。祝你馬到功成！`;

  return {
    headline,
    paragraphs: [opening, patternPara, oddsPara, riskTail],
    quickCallText,
    voiceText,
    totalStake,
    activeTickets,
  };
}

/**
 * Interactive Q&A ("問神哥") — generates authentic, specific Cantonese answers for quick-ask topics.
 */
export function answerExpertQuestion(topic, { sim, race, trend, getStakeFn, risk = "balanced" }) {
  if (!sim || !sim.standings?.length) {
    return "等我載入晒今場數據先再答你呀老友！";
  }
  const { p1, p2, p3, p4, dark, steamers, placeSneaks, drifters } = pickKeyHorses(sim, trend);
  const activeTickets = (sim.tickets || [])
    .map((t) => ({ ...t, stake: getStakeFn(t) }))
    .filter((t) => t.stake > 0);
  const totalStake = activeTickets.reduce((a, b) => a + b.stake, 0);

  if (topic === "how_to_bet") {
    const lines = activeTickets.map(
      (t, i) => `${i + 1}. 【${t.pool.split("（")[0]}】${t.selection} → 落 ${formatStakeDetail(t, t.stake)}`
    );
    return (
      `最簡單直接嘅買法，跟住我張飛單順序落就得（合計 HK$${totalStake}）：\n` +
      lines.join("\n") +
      `\n\n神哥心得：如果你預算想再慳啲，就淨係跟頭兩張主力飛（${activeTickets
        .slice(0, 2)
        .map((t) => t.pool.split("（")[0])
        .join("、")}），已經包晒今場最值搏嘅核心組合！`
    );
  }

  if (topic === "dark_horse") {
    const candidates = sim.standings
      .slice(1, 9)
      .filter((s) => s.market_odds >= 7.0 && s.place_prob >= 18)
      .sort((a, b) => b.ev - a.ev || b.place_prob - a.place_prob);
    const best = candidates[0] || dark;
    const second = candidates[1];
    let msg = `想刀仔鋸大樹？今場我最留意 ${best.number}號「${best.name_zh}」（${best.jockey} / ${best.trainer}，排 ${best.draw} 檔）！佢盤口去到 ${best.market_odds}倍，但我個 800 次模擬計出佢有 ${best.place_prob}% 上名率（值搏 EV ${best.ev >= 0 ? "+" : ""}${(best.ev * 100).toFixed(0)}%），跑法係「${best.running_style}」${best.comment_zh ? `，亮點係：${best.comment_zh}` : ""}。`;
    if (second) {
      msg += `\n\n如果想再拖多隻冷腳，${second.number}號「${second.name_zh}」（${second.market_odds}倍，上名率 ${second.place_prob}%）都可以擺落位置Q或者三重彩腳博爆冷！`;
    }
    msg += `\n\n記住呀：冷馬千祈唔好孤注買獨贏，買「位置」或者拖「位置Q」先係最聰明嘅收錢方法！`;
    return msg;
  }

  if (topic === "pace_draw") {
    const leaders = sim.standings.filter((s) => s.running_style === "領放");
    const closers = sim.standings.filter((s) => s.running_style === "後上").slice(0, 3);
    const paceAdvice =
      sim.pace_forecast.includes("快")
        ? `今場有 ${leaders.length} 隻領放馬（${leaders.map((h) => `${h.number}號${h.name_zh}`).join("、") || "前領群"}），前面隨時搶到火星撞地球！步速偏快最著數就係留前鬥後嘅「居中／後上」馬，例如 ${closers.map((h) => `${h.number}號「${h.name_zh}」`).join("、") || `${p1.number}號`} 末段有機會一湧而上！`
        : sim.pace_forecast.includes("慢")
        ? `今場步速偏慢，前領馬少，排內檔又有前速嘅馬極有著數，容易一放到底或者賺盡形勢，後上馬追起上嚟會好蝕底。`
        : `今場步速預計四平八穩（中等），唔會太極端，最關鍵反而係「檔位」同「沿途慳唔慳到腳」——排好檔跟到靚位嘅馬最著數！`;

    const wideContenders = sim.standings.slice(0, 5).filter((s) => s.draw >= 10);
    const wideNote =
      sim.venue === "沙田" && sim.distance === 1000 && !(sim.surface || "").includes("全天候")
        ? `留意！沙田直路 1000 米係「外檔有著數」，高檔位反而貼近外欄易跑！`
        : wideContenders.length
        ? `要扣少少分嘅係 ${wideContenders.map((h) => `${h.number}號「${h.name_zh}」(${h.draw}檔)`).join("、")}，排外檔轉彎隨時要走蝕位，要靠騎師留放搭救。`
        : `前列大熱今場檔位都算理想，冇咩大阻滯。`;

    return `【步速拆解】${paceAdvice}\n\n【檔位關鍵】${wideNote}`;
  }

  if (topic === "odds_money") {
    if (!trend?.hasData) {
      return `老友，我哋仲未抓取今場馬會即時賠率呀！\n\n如果今日係賽馬日（或者已經開盤），你可以直接撳上面「🔄 幫我睇最新飛數」，我即刻連線馬會幫你 check 下邊隻有大戶重飛落飛、邊隻有位置暗飛！如果今日未開盤，亦可以去「模擬數據」分頁撳「🧪 走勢演練」睇下我點捉落飛。`;
    }
    const lines = [];
    if (steamers.length) {
      lines.push(
        `🔥 【落飛重點】` +
          steamers
            .map((s) => `${s.number}號「${s.meta.name_zh}」(${s.open_win}→${s.cur_win}倍, 跌${s.drop_pct}%)`)
            .join("；")
      );
    }
    if (placeSneaks.length) {
      lines.push(
        `💎 【位置暗飛】` +
          placeSneaks
            .map((s) => `${s.number}號「${s.meta.name_zh}」(獨贏${s.cur_win}x 但位置僅${s.cur_pla}x)`)
            .join("；")
      );
    }
    if (drifters.length) {
      lines.push(
        `🧊 【回飛走弱】` +
          drifters
            .map((s) => `${s.number}號「${s.meta.name_zh}」(${s.open_win}→${s.cur_win}倍)`)
            .join("；")
      );
    }
    if (!lines.length) {
      lines.push(`暫時由 ${trend.openTime} 到 ${trend.latestTime} 賠率都幾穩定，未有明顯莊家急落飛，照正路數據買就得。`);
    }
    return `我啱啱幫你𥄫實咗第 ${sim.race_no} 場盤口（已追蹤 ${trend.snapCount} 個時段）：\n\n${lines.join("\n")}`;
  }

  if (topic === "exotic_trio_f4") {
    const ex = sim.exotic_analysis;
    const trioTicket = (sim.tickets || []).find((t) => t.pool.includes("單T"));
    const f4Ticket = (sim.tickets || []).find((t) => t.pool.includes("四連環"));
    const metaMap = new Map(sim.standings.map((s) => [s.number, s]));
    const fmtCombo = (arr) => arr.map((n) => `${n}號${metaMap.get(n)?.name_zh || ""}`).join(" + ");

    const trioStake = trioTicket ? getStakeFn(trioTicket) : 0;
    const f4Stake = f4Ticket ? getStakeFn(f4Ticket) : 0;
    const topTrioTxt = (ex?.trio?.top_combos || [])
      .slice(0, 2)
      .map((c, i) => `  • 熱門組合${i + 1}：${fmtCombo(c.horses)}（${c.prob}%）`)
      .join("\n");
    const topF4Txt = (ex?.first4?.top_combos || [])
      .slice(0, 2)
      .map((c, i) => `  • 前四組合${i + 1}：${fmtCombo(c.horses)}（${c.prob}%）`)
      .join("\n");

    return (
      `🏆 【單T 實戰拆局】\n` +
      `推薦買法：${trioTicket?.selection || "暫無"}（${trioStake > 0 ? formatStakeDetail(trioTicket, trioStake) : "保守略過"}）\n` +
      `800次模擬命中率：約 ${ex?.trio?.hit_prob ?? "--"}%（唔使計次序，容錯率比三重彩高 6 倍！）\n` +
      (topTrioTxt ? `${topTrioTxt}\n` : "") +
      `\n🎯 【四連環 實戰拆局】\n` +
      `推薦買法：${f4Ticket?.selection || "暫無"}（${f4Stake > 0 ? formatStakeDetail(f4Ticket, f4Stake) : "保守略過"}）\n` +
      `800次模擬命中率：約 ${ex?.first4?.hit_prob ?? "--"}%（4–5 注本小利大，專捉冷門第四名！）\n` +
      (topF4Txt ? `${topF4Txt}\n` : "") +
      `\n神哥心得：單T同四連環最忌淨揀大熱，我已經幫你配咗最值搏半冷腳落去，一中就有靚分紅！`
    );
  }

  if (topic === "traps") {
    const traps = [];
    const vetHorses = sim.standings.slice(0, 7).filter((s) => s.vet_flag);
    if (vetHorses.length) {
      traps.push(
        `🏥 健康隱憂：${vetHorses.map((h) => `${h.number}號「${h.name_zh}」(${h.vet_flag})`).join("、")} 有傷患／獸醫紀錄，狀態始終有暗湧。`
      );
    }
    const overbet = sim.standings.filter((s) => s.market_odds <= 5.5 && s.ev <= -0.18).slice(0, 2);
    if (overbet.length) {
      traps.push(
        `💸 過熱唔抵買：${overbet
          .map((h) => `${h.number}號「${h.name_zh}」得 ${h.market_odds}倍 但計落勝率只係 ${h.win_prob}%`)
          .join("、")}，熱得有啲唔值搏，唔好重注買佢獨贏！`
      );
    }
    if (drifters.length) {
      traps.push(
        `📉 臨場回飛：${drifters
          .map((d) => `${d.number}號「${d.meta.name_zh}」由 ${d.open_win}倍 升到 ${d.cur_win}倍`)
          .join("、")}，大戶似係縮手，要提高警覺。`
      );
    }
    if (sim.bet_mode === "box") {
      traps.push(`⚔️ 場次陷阱：今場係混戰場，最大伏位就係「買死一隻單膽」，一走樣就全軍覆沒，記住要複式互串！`);
    }
    if (!traps.length) {
      traps.push(`今場暫時未見太大明伏，唯一提提你唔好因為上鋪贏咗就越買越大，跟返預算 HK$${totalStake} 慢慢磨先長贏！`);
    }
    return `神哥幫你掃完今場嘅「避雷清單」：\n\n${traps.join("\n\n")}`;
  }

  return `收到老友！第 ${sim.race_no} 場重心依然係 ${p1.number}號「${p1.name_zh}」，有咩想知再隨時問我！`;
}

/**
 * Play a pleasant HKJC-style twin chime using Web Audio API (zero external audio files!).
 */
export function playReminderChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [659.25, 880.0, 1046.5]; // E5 -> A5 -> C6 crisp racing bell chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.45);
    });
    setTimeout(() => ctx.close().catch(() => {}), 1200);
  } catch {}
}

/**
 * Speak Cantonese voice commentary using Web Speech API (zh-HK fallback zh-TW/zh-CN).
 */
export function speakExpertVoice(text, { onStart, onEnd } = {}) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    if (onEnd) onEnd();
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices() || [];
    const hkVoice =
      voices.find((v) => /zh[-_]HK/i.test(v.lang)) ||
      voices.find((v) => /yue|cantonese|香港/i.test(`${v.lang} ${v.name}`)) ||
      voices.find((v) => /zh[-_]TW/i.test(v.lang)) ||
      voices.find((v) => /zh/i.test(v.lang));
    if (hkVoice) utter.voice = hkVoice;
    utter.lang = hkVoice?.lang || "zh-HK";
    utter.rate = 1.04;
    utter.pitch = 0.96;
    utter.onstart = () => onStart && onStart();
    utter.onend = () => onEnd && onEnd();
    utter.onerror = () => onEnd && onEnd();
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    if (onEnd) onEnd();
    return false;
  }
}

export function stopExpertVoice() {
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  } catch {}
}

/**
 * Optional native browser Notification (gracefully skipped if denied or unsupported).
 */
export function sendBrowserNotification(title, body) {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification(title, { body, icon: "./icon.svg" });
    }
  } catch {}
}

/**
 * Compute smart adaptive live-odds refresh cadence:
 * - <= 5 min before post time: every 60s (1 min) — final plunge monitoring
 * - <= 15 min before post time: every 120s (2 min) — pre-race acceleration
 * - Otherwise: user-configured interval (default 10 min)
 */
export function getAdaptiveOddsIntervalInfo(schedule, baseIntervalMin = 10, activeRaceNo = null) {
  if (!baseIntervalMin || baseIntervalMin <= 0) {
    return { enabled: false, intervalSec: 0, mode: "off", label: "定時睇飛：關" };
  }
  const normalSec = baseIntervalMin * 60;
  if (!schedule) {
    return { enabled: true, intervalSec: normalSec, mode: "normal", label: `定時睇飛：每 ${baseIntervalMin} 分鐘` };
  }
  const activeItem = activeRaceNo ? schedule.byRace?.[activeRaceNo] : null;
  const candidate =
    activeItem && activeItem.diffSec !== null && activeItem.diffSec > -30 && activeItem.diffSec <= 900
      ? activeItem
      : schedule.nextUpcoming;

  if (candidate && (candidate.isDemo || schedule.isRaceDay) && candidate.diffSec !== null && candidate.diffSec > -30) {
    if (candidate.diffSec <= 300) {
      return {
        enabled: true,
        intervalSec: 60,
        mode: "turbo",
        raceNo: candidate.race_no,
        label: `⚡ 臨場極速監控：每 1 分鐘自動更新（R${candidate.race_no} 最後衝刺）`,
        shortLabel: "⚡ 極速每1分",
      };
    }
    if (candidate.diffSec <= 900) {
      return {
        enabled: true,
        intervalSec: 120,
        mode: "fast",
        raceNo: candidate.race_no,
        label: `⚡ 臨場加速監控：每 2 分鐘自動更新（R${candidate.race_no} 開跑前）`,
        shortLabel: "⚡ 加速每2分",
      };
    }
  }
  return {
    enabled: true,
    intervalSec: normalSec,
    mode: "normal",
    label: `🕒 駐場定時監控：每 ${baseIntervalMin} 分鐘自動更新（開跑前 15 分自動加速）`,
    shortLabel: `每${baseIntervalMin}分`,
  };
}

/**
 * Compare previous vs freshly-recomputed simulation for the same race and generate
 * a concise, humanized Cantonese change bulletin ("神哥臨場更新快報").
 */
export function buildLiveUpdateDiff(prevSim, nextSim, { timeLabel = "" } = {}) {
  if (!nextSim?.standings?.length) return null;
  const stamp =
    timeLabel ||
    new Date().toLocaleTimeString("zh-HK", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const nextTop1 = nextSim.standings[0];
  const nextTop2 = nextSim.standings[1];

  if (!prevSim?.standings?.length || prevSim.race_no !== nextSim.race_no) {
    return {
      timeLabel: stamp,
      hasMajorChange: false,
      headline: `✅ ${stamp} 已同步最新馬會飛數並重跑 800 場模擬`,
      bullets: [
        `目前首選重心：${nextTop1.number}號「${nextTop1.name_zh}」（勝率 ${nextTop1.win_prob}%・盤口 ${nextTop1.market_odds}x）`,
      ],
    };
  }

  const bullets = [];
  let hasMajorChange = false;

  const prevTop1 = prevSim.standings[0];
  if (prevTop1 && nextTop1 && prevTop1.number !== nextTop1.number) {
    hasMajorChange = true;
    bullets.push(
      `🔄 神哥首選轉軚：由 ${prevTop1.number}號「${prevTop1.name_zh}」改推 ${nextTop1.number}號「${nextTop1.name_zh}」（勝率升至 ${nextTop1.win_prob}%・${nextTop1.market_odds}x）`
    );
  }

  if (prevSim.bet_mode && nextSim.bet_mode && prevSim.bet_mode !== nextSim.bet_mode) {
    hasMajorChange = true;
    const prevTag = prevSim.bet_mode_info?.tag || prevSim.bet_mode;
    const nextTag = nextSim.bet_mode_info?.tag || nextSim.bet_mode;
    bullets.push(`⚖️ 陣式格局調整：由「${prevTag}」轉為「${nextTag}」`);
  }

  // Detect sudden live odds drops / drifts since last refresh
  const prevByNo = new Map(prevSim.standings.map((s) => [s.number, s]));
  const drops = [];
  const drifts = [];
  for (const cur of nextSim.standings) {
    const old = prevByNo.get(cur.number);
    if (!old || !old.market_odds || !cur.market_odds) continue;
    const pct = Math.round(((old.market_odds - cur.market_odds) / old.market_odds) * 100);
    if (pct >= 10) {
      drops.push({ cur, old, pct });
    } else if (pct <= -15 && nextSim.standings.indexOf(cur) < 6) {
      drifts.push({ cur, old, pct: Math.abs(pct) });
    }
  }
  drops.sort((a, b) => b.pct - a.pct);
  drifts.sort((a, b) => b.pct - a.pct);

  if (drops.length) {
    hasMajorChange = true;
    for (const d of drops.slice(0, 2)) {
      bullets.push(
        `🔥 突發落飛：${d.cur.number}號「${d.cur.name_zh}」剛由 ${d.old.market_odds}→${d.cur.market_odds}x（急跌 ${d.pct}%）`
      );
    }
  }
  if (drifts.length) {
    hasMajorChange = true;
    const dr = drifts[0];
    bullets.push(
      `🧊 臨場回飛：${dr.cur.number}號「${dr.cur.name_zh}」由 ${dr.old.market_odds}→${dr.cur.market_odds}x（回升 ${dr.pct}%）`
    );
  }

  // Check if top 1-line Place Quinella pair changed
  const topQplKey = (sim) => {
    const entries = Object.entries(sim.pair_qpl || {});
    if (!entries.length) return "";
    entries.sort((a, b) => b[1] - a[1]);
    return entries[0][0];
  };
  const oldQpl = topQplKey(prevSim);
  const newQpl = topQplKey(nextSim);
  if (oldQpl && newQpl && oldQpl !== newQpl) {
    hasMajorChange = true;
    const [a, b] = newQpl.split("-").map(Number);
    const ha = nextSim.standings.find((s) => s.number === a);
    const hb = nextSim.standings.find((s) => s.number === b);
    if (ha && hb) {
      bullets.push(`🎯 1注位置Q首選更新：改配 ${ha.number}號「${ha.name_zh}」＋ ${hb.number}號「${hb.name_zh}」`);
    }
  }

  if (!bullets.length) {
    const topPairNote = nextTop2 ? `，次選 ${nextTop2.number}號「${nextTop2.name_zh}」` : "";
    return {
      timeLabel: stamp,
      hasMajorChange: false,
      headline: `✅ ${stamp} 已覆核最新馬會飛數・大局穩定維持原判`,
      bullets: [`重心仍為 ${nextTop1.number}號「${nextTop1.name_zh}」（勝率 ${nextTop1.win_prob}%・${nextTop1.market_odds}x）${topPairNote}`],
    };
  }

  return {
    timeLabel: stamp,
    hasMajorChange,
    headline: `🚨 ${stamp} 臨場最新變動快報（神哥已重算飛單！）`,
    bullets: bullets.slice(0, 3),
  };
}
