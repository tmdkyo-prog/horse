/**
 * 100% Client-Side HKJC Monte Carlo Simulation Engine (v2.0 Pro),
 * Calibrated Market Odds Enricher, Adaptive Banker/Boxed-Quinella Advisor & All-Up Parlay Recommender.
 * Runs natively on iPhone/Android browsers in < 15ms per race — zero server needed!
 */

const STANDARD_TIMES = {
  1000: 56.95, 1200: 69.85, 1400: 81.90, 1600: 94.60,
  1650: 99.65, 1800: 109.45, 2000: 121.80, 2200: 137.80,
};

const BASE_LAST_400 = {
  1000: 22.95, 1200: 23.25, 1400: 23.20, 1600: 23.45,
  1650: 23.85, 1800: 23.95, 2000: 24.10, 2200: 24.25,
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seed) {
  const next = mulberry32(seed);
  return {
    random: next,
    uniform(lo, hi) {
      return lo + next() * (hi - lo);
    },
    gauss(mean = 0, std = 1) {
      let u = 0, v = 0;
      while (u === 0) u = next();
      while (v === 0) v = next();
      return mean + std * Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
    },
  };
}

function formatRaceTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const rem = (seconds - mins * 60).toFixed(2).padStart(5, "0");
  return mins > 0 ? `${mins}.${rem}` : `0.${rem}`;
}

function formatMargin(gapSec) {
  const lengths = gapSec / 0.165;
  if (lengths <= 0.04) return "鼻位";
  if (lengths <= 0.10) return "短馬頭位";
  if (lengths <= 0.18) return "頭位";
  if (lengths <= 0.30) return "頸位";
  if (lengths <= 0.62) return "½馬位";
  if (lengths <= 0.88) return "¾馬位";
  const whole = Math.floor(lengths);
  const frac = lengths - whole;
  if (frac < 0.18) return `${whole}馬位`;
  if (frac < 0.40) return `${whole}¼馬位`;
  if (frac < 0.65) return `${whole}½馬位`;
  if (frac < 0.88) return `${whole}¾馬位`;
  return `${whole + 1}馬位`;
}

function formatHkjcOdds(raw) {
  const clamped = Math.max(1.6, Math.min(99.0, raw));
  if (clamped < 10.0) return Math.round(clamped * 10) / 10;
  if (clamped < 30.0) return Math.round(clamped);
  return Math.min(99, Math.round(clamped / 2) * 2);
}

function isShaTinStraight(race) {
  return race.venue === "沙田" && race.distance === 1000 && !(race.surface || "").includes("全天候");
}

function isAwtRace(race) {
  return Boolean(race.surface && race.surface.includes("全天候"));
}

function raceClassNum(race) {
  if (typeof race.class_num === "number") return race.class_num;
  const s = String(race.race_class || "");
  if (s.includes("第一班")) return 1;
  if (s.includes("第二班")) return 2;
  if (s.includes("第三班")) return 3;
  if (s.includes("第四班")) return 4;
  if (s.includes("第五班")) return 5;
  return 4;
}

function estimateMarketStrength(h, race) {
  const runs = h.recent_runs || [];
  const validOdds = runs
    .slice(0, 3)
    .map((r) => r.odds)
    .filter((o) => o && o > 1.0);
  let marketBase = 0.13;
  if (validOdds.length) {
    const weights = [0.55, 0.30, 0.15].slice(0, validOdds.length);
    const wSum = weights.reduce((a, b) => a + b, 0);
    const avgLog =
      validOdds.reduce((acc, o, i) => acc + Math.log(o) * weights[i], 0) / wSum;
    marketBase = Math.exp(-0.70 * avgLog);
  }

  let formBoost = 1.0;
  if (runs.length) {
    const r0 = runs[0];
    if (r0.time_beaten !== null && r0.time_beaten !== undefined) {
      if (r0.pos === 1) formBoost *= 1.42;
      else if (r0.time_beaten <= 0.25) formBoost *= 1.36;
      else if (r0.time_beaten <= 0.55) formBoost *= 1.18;
      else if (r0.time_beaten >= 1.40) formBoost *= 0.74;
    } else {
      if (r0.pos === 1) formBoost *= 1.45;
      else if (r0.pos === 2) formBoost *= 1.30;
      else if (r0.pos === 3) formBoost *= 1.16;
      else if (r0.pos >= 10) formBoost *= 0.74;
    }
  }

  const jtFactor = 0.84 + (h.jockey_win_rate || 0.06) * 1.4 + (h.trainer_win_rate || 0.08) * 1.0;
  let drawFactor = 1.0;
  if (isShaTinStraight(race)) {
    drawFactor = h.draw >= 10 ? 1.14 : h.draw >= 6 ? 1.0 : 0.88;
  } else {
    drawFactor = h.draw <= 5 ? 1.05 : h.draw <= 9 ? 0.99 : 0.91;
  }
  const tdFactor = h.trk_dist_wins >= 2 ? 1.14 : h.trk_dist_wins === 1 ? 1.07 : (h.trk_dist_places >= 2 ? 1.04 : 0.97);
  const clsFactor = h.class_change === "↓" ? 1.10 : h.class_change === "↑" ? 0.96 : 1.0;
  let ppFactor = 1.0;
  if (!runs.length && (h.pre_import_starts || 0) > 0) {
    const ovWr = (h.pre_import_wins || 0) / Math.max(1, h.pre_import_starts);
    const ovPr = (h.pre_import_places || 0) / Math.max(1, h.pre_import_starts);
    ppFactor = 0.96 + Math.min(0.32, ovWr * 0.45 + ovPr * 0.22);
  }

  return Math.max(0.015, marketBase * formBoost * jtFactor * drawFactor * tdFactor * clsFactor * ppFactor);
}

export function enrichMeetingClient(meeting, oddsTrendsByRace = null) {
  let liveCount = 0;
  let demoCount = 0;
  for (const race of meeting.races) {
    const strengths = {};
    let total = 0;
    for (const h of race.horses) {
      const s = estimateMarketStrength(h, race);
      strengths[h.number] = s;
      total += s;
    }
    const overround = 1.175;
    const trend = oddsTrendsByRace?.[race.race_no];
    const hasTrend = Boolean(trend?.hasData && Object.keys(trend.byHorse || {}).length >= 3);
    if (hasTrend) {
      if (trend.isDemo) demoCount++;
      else liveCount++;
    }

    for (const h of race.horses) {
      const imp = (strengths[h.number] / (total || 1)) * overround;
      const estOdds = formatHkjcOdds(1.0 / Math.max(0.01, imp));
      const hTrend = hasTrend ? trend.byHorse[h.number] : null;
      if (hTrend && hTrend.cur_win > 1.0) {
        h.market_odds = hTrend.cur_win;
        h.open_odds = hTrend.open_win;
        h.place_odds = hTrend.cur_pla;
        h.odds_drop_pct = hTrend.drop_pct;
        h.odds_signal = hTrend.signal;
        h.odds_signal_type = hTrend.signal_type;
        h.odds_power_delta = hTrend.power_delta;
        h.odds_sigma_delta = hTrend.sigma_delta;
        h.odds_source = trend.isDemo ? "走勢演練" : "HKJC即時";
      } else {
        h.market_odds = estOdds;
        h.open_odds = null;
        h.place_odds = null;
        h.odds_drop_pct = 0;
        h.odds_signal = "";
        h.odds_signal_type = "flat";
        h.odds_power_delta = 0;
        h.odds_sigma_delta = 0;
        h.odds_source = "模型估算";
      }
    }
  }
  const oddsTag =
    liveCount > 0
      ? `🟢 已接入 ${liveCount} 場 HKJC 即時賠率及走勢分析`
      : demoCount > 0
      ? `🧪 已套用 ${demoCount} 場開盤→臨場賠率走勢演練分析`
      : `賠率採用盤口校準模型（可點擊抓取馬會即時賠率）`;
  meeting.enrichment_status = `v4.0 校準引擎已整合往績締速、海外班底、實際負磅與大戶盤口｜${oddsTag}`;
  return meeting;
}

function scoreSingleRun(run, race, horse = null) {
  const awt = isAwtRace(race);
  const targetTrk = awt ? "泥" : race.venue === "跑馬地" ? "谷" : "田";

  // 1. Relevance weight by surface & distance match (v4.0: forgive poor turf prep when returning to proven AWT!)
  let surfMult = 1.0;
  if (run.track) {
    if (awt) {
      if (run.track === "泥") {
        surfMult = 1.65;
      } else {
        const provenAwt = horse && ((horse.track_wins || 0) >= 1 || (horse.track_places || 0) >= 2);
        surfMult = provenAwt && run.pos >= 7 ? 0.26 : 0.48;
      }
    } else {
      if (run.track === targetTrk) surfMult = 1.15;
      else if (run.track === "泥") {
        // Sharp AWT form (top-3 or close beaten <=0.35s) still signals peak fitness on Turf!
        surfMult = run.pos <= 3 || (run.time_beaten !== null && run.time_beaten <= 0.35) ? 0.88 : 0.55;
      } else {
        surfMult = 0.88;
      }
    }
  }
  let distMult = 1.0;
  if (run.distance) {
    const dDiff = Math.abs(run.distance - race.distance);
    distMult = dDiff <= 50 ? 1.25 : dDiff <= 250 ? 1.02 : dDiff <= 450 ? 0.85 : 0.68;
  }

  // 2. Performance score combining GOING-ADJUSTED time_beaten + field-size normalized rank
  const fieldSz = Math.max(6, run.field_size || 12);
  const rankNorm = 1 - (Math.min(fieldSz, run.pos) - 1) / (fieldSz - 1); // 1.0 for 1st, 0.0 for last
  let rankPts = -3.8 + rankNorm * 11.8; // [-3.8 .. +8.0]

  let tbPts = rankPts;
  if (run.time_beaten !== null && run.time_beaten !== undefined) {
    // Normalize time_beaten for wet/slow/soft ground where fields spread 1.4-1.6x wider!
    const goingStr = String(run.going || "").toUpperCase();
    const goingDiv = /^(WS|SL|S|H|WF)$/.test(goingStr) ? 1.45 : /^(GY|Y|SE)$/.test(goingStr) ? 1.15 : 1.0;
    const tb = run.time_beaten / goingDiv;
    if (run.pos === 1) {
      tbPts = 8.4 + Math.min(1.3, Math.max(0, (run.win_margin_lengths || 0) - 0.75) * 0.35);
    } else if (tb <= 0.15) tbPts = 7.4;
    else if (tb <= 0.35) tbPts = 6.0;
    else if (tb <= 0.60) tbPts = 4.1;
    else if (tb <= 0.90) tbPts = 1.9;
    else if (tb <= 1.25) tbPts = -0.3;
    else if (tb <= 1.75) tbPts = -2.2;
    else tbPts = -4.0;
  }

  // Blend 68% time-beaten (most truthful!) + 32% field-normalized rank
  let pts = tbPts * 0.68 + rankPts * 0.32;

  // 3. Class differential adjustment (running close in a HIGHER class is huge!)
  const todayCls = raceClassNum(race);
  if (typeof run.class_num === "number") {
    const clsDiff = todayCls - run.class_num; // >0 means past run was in HIGHER class!
    if (clsDiff >= 0.8 && (run.pos <= 6 || (run.time_beaten !== null && run.time_beaten <= 0.85))) {
      pts += Math.min(3.2, clsDiff * 2.1);
    } else if (clsDiff <= -0.8 && run.pos <= 3) {
      // Won/placed in a WEAKER class -> discount slightly unless won easily
      const easyWin = run.pos === 1 && (run.win_margin_lengths || 0) >= 2.0;
      if (!easyWin) pts -= Math.min(1.6, Math.abs(clsDiff) * 0.9);
    }
  }

  // 4. Market-backed close run (HKJC smart money confirmation)
  if (run.odds && run.odds <= 6.5 && (run.pos <= 5 || (run.time_beaten !== null && run.time_beaten <= 0.65))) {
    pts += 1.2;
  } else if (run.odds && run.odds >= 45 && run.pos <= 3) {
    pts -= 0.8;
  }

  return { pts, relWeight: surfMult * distMult };
}

function computeHorsePower(h, race, avgRating) {
  let score = 65.0;
  const reasons = [];
  const awt = isAwtRace(race);
  const runs = h.recent_runs || [];
  const ovRuns = h.overseas_runs || [];
  const isLiveMkt = h.odds_source === "HKJC即時" || h.odds_source === "走勢演練";

  // 1. TRUE Effective Carried Weight (v4.0 FIX: subtract apprentice allowance from header handicap weight!)
  const claimLbs = Math.abs(h.jockey_allowance || 0);
  const effWeight = Math.max(103, (h.weight || 125) - claimLbs);
  const weightEdge = Math.max(-2.1, Math.min(2.8, (124 - effWeight) * 0.16));
  score += weightEdge;
  if (claimLbs >= 7) {
    reasons.push(`減${claimLbs}磅實負${effWeight}磅着數`);
  } else if (effWeight <= 118) {
    reasons.push(`輕磅${effWeight}磅有利`);
  }

  // Rating drop from recent peak (well-handicapped improver!)
  const recentRatings = runs.slice(0, 5).map((r) => r.rating).filter((x) => x > 10);
  if (recentRatings.length) {
    const peakRtg = Math.max(...recentRatings);
    const drop = peakRtg - h.rating;
    if (drop >= 4) {
      score += Math.min(2.4, drop * 0.30);
      reasons.push(`評分回落${drop}分有利`);
    }
  }

  // Post-win handicap logic (v4.0: reward dominant winners unless slapped with >=9pt huge penalty + big step-up/rider drop)
  if (runs.length && runs[0].pos === 1) {
    const winMargin = runs[0].win_margin_lengths || 0;
    const rtgJump = runs[0].rating ? h.rating - runs[0].rating : 0;
    const domKick = (runs[0].sectional_edge !== null && runs[0].sectional_edge >= 0.45) || winMargin >= 1.75;
    if (domKick && rtgJump <= 8) {
      score += 1.1;
      if (winMargin >= 1.75) reasons.push(`上仗大勝${winMargin}馬位氣勢強`);
    } else if (rtgJump >= 9 && !domKick) {
      score -= 1.4;
    } else if (rtgJump >= 6 && !domKick) {
      score -= 1.2;
    }
  }

  // Filtered Class-Drop bonus (v4.0 FIX: don't blindly reward heavy top-weights beaten 6L+ in higher class!)
  if (h.class_change === "↓") {
    const ranCloseUp = runs.slice(0, 2).some((r) => r.pos <= 6 || (r.time_beaten !== null && r.time_beaten <= 0.85));
    if (ranCloseUp) {
      score += 2.3;
      reasons.push("降班有力反彈");
    } else {
      score += 0.65;
      reasons.push("降班作戰");
    }
  } else if (h.class_change === "↑") {
    const domLast = runs[0]?.pos === 1 && ((runs[0].win_margin_lengths || 0) >= 1.75 || (runs[0].sectional_edge || 0) >= 0.4);
    if (!domLast) {
      score -= 0.9;
      reasons.push("升班考驗");
    }
  }

  // 2. Time-Beaten + Surface/Distance/Class-Weighted Recent Form (plus Overseas PP Credentials!)
  let goodRecentCount = 0;
  let volatilityPenalty = 0;
  if (runs.length) {
    const recencyW = [0.36, 0.25, 0.17, 0.12, 0.10];
    let weightedPts = 0;
    let wSum = 0;
    const runScores = [];

    runs.slice(0, 5).forEach((run, idx) => {
      const { pts, relWeight } = scoreSingleRun(run, race, h);
      const w = recencyW[idx] * relWeight;
      weightedPts += pts * w;
      wSum += w;
      runScores.push(pts);
      if (run.pos <= 4 || (run.time_beaten !== null && run.time_beaten <= 0.55)) {
        goodRecentCount++;
      }
    });

    const avgForm = weightedPts / Math.max(0.01, wSum);
    score += avgForm * 1.15;

    // Best-of-last-5 Peak Ability floor (prevents 1 bad class-up/wrong-surface blowout from burying a recent winner!)
    if (runScores.length >= 3) {
      const bestRecent = Math.max(...runScores);
      if (bestRecent >= 7.5 && avgForm < 3.5) {
        score += Math.min(1.8, (bestRecent - avgForm) * 0.22);
      }
    }

    // 2nd/3rd-start sharp improver bonus (e.g. debut 2nd/3rd/4th with strong kick like 牽旺富星, 非凡節拍, 王者無雙!)
    if (runs.length <= 2 && (runs[0].pos <= 4 || (runs[0].time_beaten !== null && runs[0].time_beaten <= 0.45))) {
      score += 1.65;
      reasons.push(`初出即近(第${runs[0].pos})進度極佳`);
    }

    // Consistency bonus
    if (runs.length >= 3 && goodRecentCount >= 3) {
      score += 1.9;
      reasons.push(`近${Math.min(5, runs.length)}仗${goodRecentCount}次接近極穩健`);
    } else if (runs[0].pos <= 2 || (runs[0].time_beaten !== null && runs[0].time_beaten <= 0.25)) {
      reasons.push(`上仗僅負/跑第${runs[0].pos}狀態勇銳`);
    } else if (runs.length >= 2 && runs[0].pos <= 4 && runs[1].pos <= 4) {
      reasons.push("近兩仗走勢準繩");
    }

    // Measure run-to-run score dispersion for horse-specific Monte Carlo sigma!
    if (runScores.length >= 2) {
      const meanS = runScores.reduce((a, b) => a + b, 0) / runScores.length;
      const variance = runScores.reduce((a, b) => a + (b - meanS) ** 2, 0) / runScores.length;
      volatilityPenalty = Math.min(2.2, Math.sqrt(variance) * 0.32);
    }

    // Relative Sectional Kick (Going-Adjusted: race_last_400m - horse_last_400m)
    const edges = runs.slice(0, 3).map((r) => r.sectional_edge).filter((v) => v !== null && v !== undefined);
    if (edges.length) {
      const avgEdge = edges.reduce((a, b) => a + b, 0) / edges.length;
      const kick = Math.max(-2.6, Math.min(4.2, avgEdge * 4.0));
      score += kick;
      if (kick >= 1.3) reasons.push("末段相對締速強橫");
    } else {
      const l400 = runs.slice(0, 3).map((r) => r.last_400m).filter(Boolean);
      if (l400.length) {
        const avg400 = l400.reduce((a, b) => a + b, 0) / l400.length;
        const base400 = BASE_LAST_400[race.distance] || 23.4;
        const kick = Math.max(-2.6, Math.min(3.6, (base400 - avg400) * 1.9));
        score += kick;
        if (kick >= 1.3) reasons.push("末段締速強橫");
      }
    }

    // Past wide-draw excuse -> inside/middle draw upgrade!
    if (!isShaTinStraight(race) && runs[0].draw && runs[0].draw >= 10 && h.draw <= 6) {
      if (runs[0].pos <= 6 || (runs[0].time_beaten !== null && runs[0].time_beaten <= 0.75)) {
        score += 1.4;
        reasons.push(`外檔蝕位轉內檔(${h.draw}檔)`);
      }
    }

    // Fitness / Freshness cycle
    const dAgo = runs[0].days_ago;
    if (dAgo !== null && dAgo !== undefined) {
      if (dAgo >= 14 && dAgo <= 35) score += 0.6;
      else if (dAgo > 90) {
        score -= 1.0;
        volatilityPenalty += 1.1;
      }
    }

    // Lightly-raced PP (1-2 HK starts) still carries strong overseas class upside (e.g. 領創優勢 AUS G3 winner!)
    if (runs.length <= 2 && (h.pre_import_starts || 0) >= 2) {
      const ovPr = (h.pre_import_places || 0) / Math.max(1, h.pre_import_starts);
      const ovWr = (h.pre_import_wins || 0) / Math.max(1, h.pre_import_starts);
      if (ovWr >= 0.18 || ovPr >= 0.55) {
        score += 1.4;
        reasons.push("海外高班底自購馬");
      }
    }
  } else {
    // v4.0 FIX: Distinguish imported PPs with strong overseas form from unraced PPG maidens!
    const preStarts = h.pre_import_starts || 0;
    if (preStarts > 0) {
      const ovWr = (h.pre_import_wins || 0) / preStarts;
      const ovPr = (h.pre_import_places || 0) / preStarts;
      let ppBonus = -0.2 + Math.min(2.6, ovWr * 3.2 + ovPr * 1.6);
      const hasStrongWin = ovRuns.slice(0, 3).some((r) => r.pos === 1 && (r.is_strong_class || (r.margin_lengths || 0) >= 1.5));
      if (hasStrongWin) {
        ppBonus += 1.1;
        reasons.push("海外強組頭馬初出");
      } else {
        reasons.push(`海外${preStarts}戰${h.pre_import_wins || 0}勝自購馬`);
      }
      score += ppBonus;
      volatilityPenalty = 1.6;
    } else {
      // Unraced PPG maiden: modest uncertainty; live market prior will carry trial intelligence!
      score += isLiveMkt ? -0.35 : -0.9;
      volatilityPenalty = 2.0;
      reasons.push("初出新馬留意臨場飛數");
    }
  }

  // 3. Track / Distance / Surface Proof (v4.0: slightly moderated so exposed veterans don't drown out improvers)
  if (h.trk_dist_wins >= 2) {
    score += awt ? 3.8 : 2.9;
    reasons.push(`同場同程${h.trk_dist_wins}捷專家`);
  } else if (h.trk_dist_wins === 1) {
    score += awt ? 2.5 : 1.9;
    reasons.push("曾勝同場同程");
  } else if (h.trk_dist_places >= 2) {
    score += awt ? 1.8 : 1.4;
    reasons.push("同程上名穩健");
  } else if (h.track_wins >= 1) {
    score += awt ? 1.9 : 0.9;
    const surfLabel = awt ? "泥地跑道" : race.venue === "沙田" ? "沙田草地" : "谷草場地";
    reasons.push(`適應${surfLabel}`);
  } else if (awt && h.track_starts === 0 && runs.length >= 4) {
    score -= 1.0;
    volatilityPenalty += 1.0;
  }

  if ((h.dist_wins || 0) >= 1 && h.trk_dist_wins === 0) {
    score += 0.8;
  }
  if ((h.same_class_wins || 0) >= 1) {
    score += 0.65;
  }

  // 4. Jockey-Horse & Jockey-Trainer Synergy + First-Time / Re-Applied Gear (B1 / B2!)
  if ((h.same_jockey_wins || 0) >= 1) {
    score += 1.25;
    reasons.push(`${h.jockey}騎過贏馬合拍`);
  } else if ((h.same_jockey_places || 0) >= 2) {
    score += 0.65;
  }

  if ((h.jt_combo_starts || 0) >= 8) {
    const comboWr = (h.jt_combo_wins || 0) / h.jt_combo_starts;
    const comboPr = (h.jt_combo_places || 0) / h.jt_combo_starts;
    if (comboWr >= 0.18) {
      score += 1.8;
      reasons.push("騎練黃金組合");
    } else if (comboWr >= 0.14 || comboPr >= 0.36) {
      score += 1.0;
      reasons.push("騎練合拍");
    }
  }

  const gStr = String(h.gear || "");
  if (/\bB[12]\b/.test(gStr)) {
    score += 1.3;
    reasons.push(gStr.includes("B2") ? "重戴眼罩(B2)留意" : "初戴眼罩(B1)留意");
  } else if (/\b(?:TT1|CP1|P1|XB1|V1)\b/.test(gStr)) {
    score += 0.7;
  }

  // 5. Accurate Track-Specific Draw Bias (v4.0 FIX: never let tiny-sample C1 <18 starts override ST 1000m Straight!)
  const ds = (race.draw_stats || []).find((d) => d.draw === h.draw);
  const fieldLen = Math.max(8, (race.horses || []).length);
  const expectedWr = 100 / fieldLen;
  const expectedPr = 300 / fieldLen;
  const minSampleForC1 = isShaTinStraight(race) ? 18 : 10;

  if (ds && ds.starts >= minSampleForC1) {
    const shrink = ds.starts / (ds.starts + 22);
    const adjWr = ds.win_rate * shrink + expectedWr * (1 - shrink);
    const adjPr = ds.place_rate * shrink + expectedPr * (1 - shrink);
    const edge = Math.max(-2.6, Math.min(2.5, (adjWr - expectedWr) * 0.14 + (adjPr - expectedPr) * 0.07));
    score += edge;
    if (edge >= 1.0) reasons.push(`${h.draw}檔數據有利`);
    else if (edge <= -1.3) reasons.push(`排${h.draw}檔檔位吃虧`);
  } else if (isShaTinStraight(race)) {
    // Sha Tin 1000m straight: outside stands-side rail (10-14) is a proven major edge!
    if (h.draw >= 11) {
      score += 2.0;
      reasons.push(`直路賽外檔(${h.draw}檔)佔優`);
    } else if (h.draw >= 8) {
      score += 0.9;
    } else if (h.draw <= 4) {
      score -= 1.2;
      reasons.push(`直路賽內檔(${h.draw}檔)吃虧`);
    }
  } else {
    if (h.draw <= 4) score += 0.9;
    else if (h.draw >= 11) score -= 1.2;
  }

  // 6. De-Biased Venue/Surface Jockey & Trainer Power + 30-Day Hot Streak (v4.0: stops over-punishing mid-tier riders!)
  const jScore = Math.max(-1.5, Math.min(2.8, (h.jockey_win_rate - 0.075) * 14 + (h.jockey_place_rate - 0.22) * 7.5));
  const tScore = Math.max(-1.2, Math.min(2.2, (h.trainer_win_rate - 0.08) * 12 + (h.trainer_place_rate - 0.23) * 5.5));
  let hotForm = 0;
  if (typeof h.jockey_recent30_rate === "number") {
    hotForm += Math.max(-0.6, Math.min(1.1, (h.jockey_recent30_rate - h.jockey_win_rate) * 6.5));
  }
  if (typeof h.trainer_recent30_rate === "number") {
    hotForm += Math.max(-0.5, Math.min(0.9, (h.trainer_recent30_rate - h.trainer_win_rate) * 5.5));
  }
  score += jScore + tScore + hotForm;
  if (h.jockey_win_rate >= 0.13) reasons.push(`${h.jockey}此場地手風順`);

  // 7. Pace Scenario Fit
  const pace = race.pace_forecast || "中等";
  if (pace === "快" || pace === "中等偏快") {
    if (h.running_style === "後上") {
      score += 1.3;
      reasons.push("快步速利後上");
    } else if (h.running_style === "居中") score += 0.6;
    else if (h.running_style === "領放") score -= 0.9;
  } else if (pace === "慢" || pace === "中等偏慢") {
    if (h.running_style === "領放" || h.running_style === "前置") {
      score += 1.4;
      reasons.push("慢步速佔先機");
    } else if (h.running_style === "後上") score -= 1.0;
  }

  // 8. Conghua & Veterinary Health Flags
  if (h.conghua_trained) score += 0.65;
  if (h.vet_flag) {
    if (h.vet_flag.includes("流鼻血") || h.vet_flag.includes("大量血液") || h.vet_flag.includes("喘鳴")) {
      score -= 2.4;
      volatilityPenalty += 1.4;
      reasons.push("曾有氣管/健康紀錄");
    } else if (h.vet_flag.includes("不良於行") || h.vet_flag.includes("受傷") || h.vet_flag.includes("心律")) {
      score -= 1.5;
      volatilityPenalty += 0.9;
    } else if (h.vet_flag.includes("表現難以接受") || h.vet_flag.includes("並無出賽")) {
      score -= 1.3;
      volatilityPenalty += 1.2;
    }
  }

  // 9. Calibrated Bayesian Live HKJC Market Wisdom Blend & Smart-Money Trend (v4.0!)
  // HKJC pari-mutuel market encodes barrier trials, trackwork & paddock intelligence invisible in PDFs!
  let oddsSigmaDelta = 0;
  if (isLiveMkt) {
    const invSum = (race.horses || []).reduce(
      (acc, x) => acc + (x.market_odds > 1 ? 1 / x.market_odds : 0.05),
      0
    );
    const nHorses = Math.max(4, (race.horses || []).length);
    const pMkt = (1 / Math.max(1.2, h.market_odds)) / Math.max(0.01, invSum);
    // Lightly-raced / first-starters rely more heavily on live market trial intelligence!
    const isLightlyRaced = runs.length <= 2;
    const mktMult = isLightlyRaced ? 5.2 : 3.6;
    const mktLo = isLightlyRaced ? -6.5 : -5.5;
    const mktHi = isLightlyRaced ? 8.5 : 6.5;
    const mktWisdom = Math.max(mktLo, Math.min(mktHi, Math.log(Math.max(0.04, pMkt * nHorses)) * mktMult));
    score += mktWisdom;

    // Live Place-pool confirmation (tight place odds vs win odds signals sharp place syndicates)
    if (h.place_odds && h.place_odds > 1.0 && h.market_odds >= 4.0) {
      const expPla = 1 + (h.market_odds - 1) * 0.24;
      const plaRatio = expPla / h.place_odds;
      if (plaRatio >= 1.15) {
        score += Math.min(1.8, (plaRatio - 1.05) * 4.5);
      } else if (plaRatio <= 0.82) {
        score -= 0.8;
      }
    }

    if (typeof h.odds_power_delta === "number" && h.odds_power_delta !== 0) {
      score += h.odds_power_delta;
    }
    if (typeof h.odds_sigma_delta === "number") {
      oddsSigmaDelta = h.odds_sigma_delta;
    }
    if (h.odds_signal && h.odds_signal !== "平穩") {
      const moveNote =
        h.open_odds && h.open_odds !== h.market_odds
          ? `${h.odds_signal}(${h.open_odds}→${h.market_odds}x)`
          : h.odds_signal;
      reasons.unshift(moveNote);
    }
  }

  // Class-aware consistency sigma (v4.0: realistic variance in C4/C5 14-runner handicaps!)
  const clsNum = raceClassNum(race);
  const classSigmaAdj = clsNum >= 5 ? 1.2 : clsNum === 4 ? 0.55 : clsNum <= 2 ? -0.6 : 0;
  const baseSigma = 9.6 + classSigmaAdj - Math.min(1.4, goodRecentCount * 0.32) + volatilityPenalty + oddsSigmaDelta;
  const horseSigma = Math.max(7.6, Math.min(13.8, Math.round(baseSigma * 100) / 100));

  const comment = reasons.length
    ? reasons.slice(0, 3).join("；")
    : `${h.running_style}跑法，評分${h.rating}分具競爭力`;
  return { score: Math.round(score * 100) / 100, sigma: horseSigma, comment };
}

function roundStake(amt, min = 10) {
  if (amt <= 0) return 0;
  return Math.max(min, Math.round(amt / 10) * 10);
}

function classifyRaceBetMode(race, standings) {
  if (!standings || standings.length < 4) {
    return {
      mode: "banker",
      tag: "🎯 有膽膽拖",
      title: "級數超班・有膽（膽拖＋保險）",
      reason: "出馬較少，可主力用重心膽拖腳。",
    };
  }
  const byRel = [...standings].sort(
    (a, b) => (b.place_prob * 0.58 + b.q_prob * 0.42) - (a.place_prob * 0.58 + a.q_prob * 0.42)
  );
  const [top1, top2, top3, top4] = standings;
  const banker = byRel[0];
  const clsNum = raceClassNum(race);
  const isLowerClass = clsNum >= 4; // 四、五班賽較易爆冷混戰
  const isFastPace = race.pace_forecast === "快" || race.pace_forecast === "中等偏快";
  const winGap = Math.round((top1.win_prob - top2.win_prob) * 10) / 10;
  const top13Span = Math.round((top1.win_prob - top3.win_prob) * 10) / 10;
  const fieldSize = standings.length;

  // 1. 「有膽（膽拖）」：明顯級數超班或形勢極佳（且主膽無出現大幅回飛！）
  const bankerDrifting = banker.odds_signal_type === "cold" || (banker.odds_drop_pct || 0) <= -30;
  const isSuperBanker =
    !bankerDrifting &&
    ((top1.win_prob >= 28.0 && banker.place_prob >= 58.0 && winGap >= 7.0) ||
      (!isLowerClass && !isFastPace && banker.place_prob >= 56.0 && winGap >= 5.5) ||
      (top1.win_prob >= 34.0 && banker.place_prob >= 62.0));

  if (isSuperBanker) {
    const steamNote =
      banker.odds_signal_type === "hot" || banker.odds_signal_type === "warm"
        ? `兼獲資金落飛支持（${banker.odds_signal}），`
        : "";
    return {
      mode: "banker",
      tag: "🎯 有膽膽拖",
      title: "級數超班／形勢極佳・主力有膽（膽拖＋腳保險）",
      reason: `${banker.number}號「${banker.name_zh}」優勢明顯（勝率 ${top1.win_prob}%、上名率 ${banker.place_prob}%，拋離次選 ${winGap}%），${steamNote}適合買大啲主膽拖半冷腳，再小注買腳互串做保險。`,
    };
  }

  // 2. 「冇膽（3–4 駒互串複式）」：四五班混戰、步速難測、實力相若或主熱門大幅回飛
  const isChaoticBox =
    banker.place_prob < 48.0 ||
    (bankerDrifting && top1.win_prob < 28.0) ||
    (isLowerClass && top1.win_prob < 23.0 && winGap < 6.0) ||
    (isFastPace && top1.win_prob < 24.0 && top13Span < 11.0) ||
    (fieldSize >= 14 && top1.win_prob < 21.5 && winGap < 5.0);

  if (isChaoticBox) {
    const whyParts = [];
    if (bankerDrifting) whyParts.push(`主熱門 ${banker.number}號大幅回飛（${banker.open_odds}→${banker.market_odds}x）`);
    if (isLowerClass) whyParts.push(`${race.race_class || "四/五班"}易現混戰`);
    if (isFastPace) whyParts.push(`步速${race.pace_forecast}變數大`);
    if (winGap < 5.5) whyParts.push(`前四實力相若（頭次選僅差 ${winGap}%）`);
    if (!whyParts.length) whyParts.push(`無單一馬匹穩包三甲（最高上名率 ${banker.place_prob}%）`);
    return {
      mode: "box",
      tag: "⚔️ 冇膽互串",
      title: "混戰場・冇膽（4 駒複式互串搏冷）",
      reason: `${whyParts.join("、")}，唔好硬買單膽！改用 4 駒（兼顧值搏半冷）複式互串，唔怕熱門走樣而輸晒。`,
    };
  }

  // 3. 「進階折衷玩法」：兩強並立／雙膽・3 駒互串（3 注）＋主膽拖半冷＋腳互串保險
  return {
    mode: "hybrid",
    tag: "⚖️ 折衷雙膽",
    title: "進階折衷・3 駒互串（3注）＋主膽拖半冷＋腳保險",
    reason: `前兩三駒（${byRel[0].number}、${byRel[1].number}、${byRel[2].number}號）心水較重但仍怕單膽走樣，採用「3 駒互串（僅 3 注）」配「主膽拖半冷＋其餘腳小注互串保險」最平衡！`,
  };
}

export function buildTicketsForMode(standings, pairQ, numSim, bankrollPerRace, race, modeOverride = "auto", exoticStats = null) {
  const autoInfo = classifyRaceBetMode(race, standings);
  if (!standings || standings.length < 4) {
    return { tickets: [], modeInfo: autoInfo, activeMode: autoInfo.mode, banker: standings?.[0] || null };
  }

  const activeMode =
    ["banker", "hybrid", "box"].includes(modeOverride) ? modeOverride : autoInfo.mode;

  const modeMetaMap = {
    banker: {
      mode: "banker",
      tag: "🎯 有膽膽拖",
      title: "級數超班・有膽（膽拖＋防走膽腳保險）",
    },
    hybrid: {
      mode: "hybrid",
      tag: "⚖️ 折衷雙膽",
      title: "進階折衷・3 駒互串（3注）＋主膽拖半冷＋腳保險",
    },
    box: {
      mode: "box",
      tag: "⚔️ 冇膽互串",
      title: "混戰場・冇膽（4 駒複式互串防走膽）",
    },
  };
  const modeInfo = {
    ...modeMetaMap[activeMode],
    auto_mode: autoInfo.mode,
    reason:
      activeMode === autoInfo.mode
        ? autoInfo.reason
        : `已手動切換至「${modeMetaMap[activeMode].tag}」模式（模型原建議：${autoInfo.tag}）。`,
  };

  const byRel = [...standings].sort(
    (a, b) => (b.place_prob * 0.58 + b.q_prob * 0.42) - (a.place_prob * 0.58 + a.q_prob * 0.42)
  );
  const byPlace = [...standings].sort((a, b) => b.place_prob - a.place_prob || b.q_prob - a.q_prob);

  const [top1, top2, top3, top4] = standings;
  const banker = byRel[0];
  const coBanker = byRel[1];
  const bestPlace = byPlace[0];

  // Best value/dark horse for semi-longshot legs (半冷腳)
  const darkHorse =
    [...standings.slice(1, 9)]
      .filter((s) => s.number !== banker.number && s.market_odds >= 7.5 && s.place_prob >= 18)
      .sort((a, b) => b.ev - a.ev || b.place_prob - a.place_prob)[0] || byRel[3];

  const secondDark =
    [...standings.slice(2, 10)]
      .filter((s) => s.number !== banker.number && s.number !== darkHorse.number && s.market_odds >= 7.0 && s.place_prob >= 16)
      .sort((a, b) => b.ev - a.ev || b.place_prob - a.place_prob)[0] || byRel[2];

  // Build 3 legs for banker (2 core legs + 1 value/dark horse!)
  const legs3 = [
    ...new Set([
      ...byRel.filter((s) => s.number !== banker.number).slice(0, 2).map((s) => s.number),
      darkHorse.number,
      ...byRel.filter((s) => s.number !== banker.number).slice(2, 4).map((s) => s.number),
    ]),
  ].slice(0, 3);

  // Build 3-horse box (top 3 core contenders — only 3 bets!)
  const box3Nums = byRel.slice(0, 3).map((s) => s.number);

  // Build 4-horse box (top 2-3 core + 1-2 value/dark horses — 6 bets!)
  const box4Nums = [
    ...new Set([
      byRel[0].number,
      byRel[1].number,
      byRel[2].number,
      darkHorse.number,
      byRel[3].number,
    ]),
  ].slice(0, 4);

  // Build 4 legs for Trio / First-4 banker formulas (3 core legs + best dark/top4 horse!)
  const byTop4 = [...standings].sort((a, b) => b.top4_prob - a.top4_prob || b.place_prob - a.place_prob);
  const legs4 = [
    ...new Set([
      ...legs3,
      ...byTop4.filter((s) => s.number !== banker.number).map((s) => s.number),
    ]),
  ].slice(0, 4);

  // Build 5-horse box for Trio / First-4 (top 4 box + best top4 / secondDark horse!)
  const box5Nums = [
    ...new Set([
      ...box4Nums,
      secondDark?.number,
      ...byTop4.map((s) => s.number),
    ].filter(Boolean)),
  ].slice(0, 5);

  // Exact Monte Carlo hit-rate evaluator for Trio (單T) and First-4 (四連環)
  const evalExoticHitProb = (countsMap, poolSet, reqSize, bankerNum = null) => {
    if (!countsMap || !Object.keys(countsMap).length) {
      // Fallback analytic estimate if countsMap not provided
      const members = [...poolSet].map((n) => standings.find((s) => s.number === n)).filter(Boolean);
      const avgP = members.reduce((a, m) => a + (reqSize === 3 ? m.place_prob : m.top4_prob), 0) / Math.max(1, members.length);
      return Math.round(Math.min(48, Math.max(4, avgP * (reqSize === 3 ? 0.55 : 0.32))) * 10) / 10;
    }
    let hits = 0;
    for (const [key, cnt] of Object.entries(countsMap)) {
      const nums = key.split("-").map(Number);
      if (nums.length < reqSize) continue;
      if (bankerNum !== null && !nums.includes(bankerNum)) continue;
      if (nums.every((n) => poolSet.has(n))) hits += cnt;
    }
    return Math.round((hits / Math.max(1, numSim || 800)) * 1000) / 10;
  };

  const getTopExoticCombos = (countsMap, topN = 3) => {
    if (!countsMap) return [];
    return Object.entries(countsMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, topN)
      .map(([k, cnt]) => ({
        horses: k.split("-").map(Number),
        prob: Math.round((cnt / Math.max(1, numSim || 800)) * 1000) / 10,
      }));
  };

  const trioPoolSet = new Set(activeMode === "banker" ? [banker.number, ...legs4] : activeMode === "hybrid" ? box4Nums : box5Nums);
  const f4PoolSet = new Set(activeMode === "banker" ? [banker.number, ...legs4] : box5Nums);
  const trioHitProb = evalExoticHitProb(exoticStats?.trioCounts, trioPoolSet, 3, activeMode === "banker" ? banker.number : null);
  const f4HitProb = evalExoticHitProb(exoticStats?.f4Counts, f4PoolSet, 4, activeMode === "banker" ? banker.number : null);
  const trioEv = Math.round(((trioHitProb / 100) * (activeMode === "box" ? 6.8 : 5.4) - 1) * 1000) / 1000;
  const f4Ev = Math.round(((f4HitProb / 100) * 10.5 - 1) * 1000) / 1000;

  let bestQProb = 0.08;
  for (const cnt of Object.values(pairQ || {})) {
    const p = cnt / Math.max(1, numSim || 800);
    if (p > bestQProb) bestQProb = p;
  }

  // Always build base stakes on a standard HK$200/race reference unit (= $20) so UI bankroll scaling never double-scales!
  const unit = 20;
  const winPick =
    top2.win_prob >= top1.win_prob - 3.0 && top2.ev > top1.ev + 0.12 ? top2 : top1;
  const plaPick = bestPlace;
  const plaEv =
    Math.round(((plaPick.place_prob / 100) * Math.max(1.25, 1 + (plaPick.market_odds - 1) * 0.24) - 1) * 1000) / 1000;
  const qEv = Math.round((bestQProb * Math.max(4.5, top1.market_odds * top2.market_odds * 0.38) - 1) * 1000) / 1000;
  const qplEv = Math.round(((bestPlace.place_prob / 100) * (byPlace[1].place_prob / 100) * 4.5 - 1) * 1000) / 1000;
  const tceEv = Math.round(Math.max(0.05, (top1.win_prob / 100) * 1.6 - 0.10) * 1000) / 1000;

  let tickets = [];

  if (activeMode === "banker") {
    // 模式 1：級數超班／形勢極佳 -> 買大啲主膽拖半冷腳 + 小注「其餘腳互串」做防走膽保險！
    tickets = [
      {
        pool: "獨贏 WIN（主攻）",
        selection: `${winPick.number}號 ${winPick.name_zh}`,
        horses: [winPick.number],
        lines: 1,
        min_unit: 10,
        confidence: "高",
        expected_ev: winPick.ev,
        stake_conservative: roundStake(unit * 1.5),
        stake_balanced: roundStake(unit * 2.5),
        stake_aggressive: roundStake(unit * 4.0),
        rationale: `本場級數／形勢明顯佔優，模擬勝率 ${winPick.win_prob}%（盤口 ${winPick.market_odds} 倍），主力出擊。`,
      },
      {
        pool: "位置 PLA（穩膽）",
        selection: `${plaPick.number}號 ${plaPick.name_zh}`,
        horses: [plaPick.number],
        lines: 1,
        min_unit: 10,
        confidence: "高",
        expected_ev: plaEv,
        stake_conservative: roundStake(unit * 2.5),
        stake_balanced: roundStake(unit * 2.0),
        stake_aggressive: roundStake(unit * 1.5),
        rationale: `全場最高三甲上名率（${plaPick.place_prob}%），屬於最穩陣重心膽材。`,
      },
      {
        pool: "連贏 QIN（主力膽拖）",
        selection: `${banker.number}號 ${banker.name_zh} 穩膽拖 ${legs3.join(", ")} 號（3注）`,
        horses: [banker.number, ...legs3],
        lines: 3,
        min_unit: 10,
        confidence: "高",
        expected_ev: qEv,
        stake_conservative: roundStake(unit * 1.0) * 3,
        stake_balanced: roundStake(unit * 2.0) * 3,
        stake_aggressive: roundStake(unit * 3.0) * 3,
        rationale: `買大啲重心膽 ${banker.number}號（入Q率 ${banker.q_prob}%），拖次選及半冷腳 ${darkHorse.number}號「${darkHorse.name_zh}」（${darkHorse.market_odds}倍）。`,
      },
      {
        pool: "位置Q QPL（膽拖）",
        selection: `${bestPlace.number}號 ${bestPlace.name_zh} 膽拖 ${legs3.join(", ")} 號（3注）`,
        horses: [bestPlace.number, ...legs3],
        lines: 3,
        min_unit: 10,
        confidence: "高",
        expected_ev: qplEv,
        stake_conservative: roundStake(unit * 1.0) * 3,
        stake_balanced: roundStake(unit * 1.5) * 3,
        stake_aggressive: roundStake(unit * 1.0) * 3,
        rationale: `上名穩膽 ${bestPlace.number}號（${bestPlace.place_prob}%）配半冷腳，容錯率高。`,
      },
      {
        pool: "🛡️ 防走膽保險（腳互串）",
        selection: `${legs3.join(", ")} 號 其餘 3 腳位置Q／連贏互串（3注小注）`,
        horses: legs3,
        lines: 3,
        min_unit: 10,
        confidence: "保險防走膽",
        expected_ev: Math.max(0.02, qplEv * 0.7),
        stake_conservative: 30,
        stake_balanced: 30,
        stake_aggressive: roundStake(unit * 1.0) * 3,
        rationale: `「保險飛」策略：用少少注碼互串其餘 3 隻腳（${legs3.join(", ")}號），萬一隻熱門膽走樣、兩隻腳包辦前名都唔會全軍覆沒！`,
      },
      {
        pool: "單T TRI（穩膽拖4腳）",
        selection: `${banker.number}號 ${banker.name_zh} 膽拖 ${legs4.join(", ")} 號（6注）`,
        horses: [banker.number, ...legs4],
        lines: 6,
        min_unit: 10,
        confidence: "高（單T穩陣）",
        expected_ev: trioEv,
        stake_conservative: 0,
        stake_balanced: 60,
        stake_aggressive: 120,
        rationale: `單T唔使計名次順序！以穩膽 ${banker.number}號 拖 4 隻實力＋半冷腳（${legs4.join(", ")}號），800次模擬命中率達 ${trioHitProb}%，C(4,2) 僅 6 注高性價比。`,
      },
      {
        pool: "四連環 F-F（穩膽拖4腳）",
        selection: `${banker.number}號 ${banker.name_zh} 膽拖 ${legs4.join(", ")} 號（4注）`,
        horses: [banker.number, ...legs4],
        lines: 4,
        min_unit: 10,
        confidence: "中高（小注搏大）",
        expected_ev: f4Ev,
        stake_conservative: 0,
        stake_balanced: 40,
        stake_aggressive: 80,
        rationale: `四連環只需前四名中晒（唔計順序）！1 膽拖 4 腳 C(4,3) 只需 4 注（$40起），模擬命中率 ${f4HitProb}%，包含冷門第四名腳博靚派彩。`,
      },
      {
        pool: "三重彩 TCE",
        selection: `${banker.number}號 單膽複式拖 ${legs3.join(", ")} 號（6注）`,
        horses: [banker.number, ...legs3],
        lines: 6,
        min_unit: 10,
        confidence: "搏冷",
        expected_ev: tceEv,
        stake_conservative: 0,
        stake_balanced: 60,
        stake_aggressive: 120,
        rationale: `看好穩膽 ${banker.number}號勝出，配 ${legs3.join(", ")} 號爭亞季軍。`,
      },
    ];
  } else if (activeMode === "hybrid") {
    // 模式 2：進階折衷玩法 -> 「3 駒互串（只係 3 注）」＋「主膽拖半冷腳」＋「腳互串保險」＋「雙膽三重彩」！
    tickets = [
      {
        pool: "獨贏 WIN（適度注碼）",
        selection: `${winPick.number}號 ${winPick.name_zh}`,
        horses: [winPick.number],
        lines: 1,
        min_unit: 10,
        confidence: "中",
        expected_ev: winPick.ev,
        stake_conservative: roundStake(unit * 1.0),
        stake_balanced: roundStake(unit * 2.0),
        stake_aggressive: roundStake(unit * 3.0),
        rationale: `兩三駒實力較近，首選 ${winPick.number}號勝率 ${winPick.win_prob}%（盤口 ${winPick.market_odds} 倍），獨贏注碼適度控制。`,
      },
      {
        pool: "連贏 QIN（3駒互串・僅3注）",
        selection: `${box3Nums.join(", ")} 號 三駒互串複式（3注）`,
        horses: box3Nums,
        lines: 3,
        min_unit: 10,
        confidence: "高（進階折衷）",
        expected_ev: qEv,
        stake_conservative: roundStake(unit * 1.0) * 3,
        stake_balanced: roundStake(unit * 2.0) * 3,
        stake_aggressive: roundStake(unit * 3.0) * 3,
        rationale: `兩隻心水（${byRel[0].number}、${byRel[1].number}號）特別重但怕單膽唔穩？用「3 隻互串」只係 3 注，注碼夠集中又唔怕任何一隻走樣！`,
      },
      {
        pool: "位置Q QPL（主膽買大拖半冷）",
        selection: `${bestPlace.number}號 ${bestPlace.name_zh} 膽拖 ${legs3.join(", ")} 號（3注）`,
        horses: [bestPlace.number, ...legs3],
        lines: 3,
        min_unit: 10,
        confidence: "高",
        expected_ev: qplEv,
        stake_conservative: roundStake(unit * 1.0) * 3,
        stake_balanced: roundStake(unit * 1.5) * 3,
        stake_aggressive: roundStake(unit * 2.0) * 3,
        rationale: `喺有膽基礎上，以最高上名率 ${bestPlace.number}號（${bestPlace.place_prob}%）買大啲拖半冷腳 ${darkHorse.number}號（${darkHorse.market_odds}倍）。`,
      },
      {
        pool: "🛡️ 防走膽保險（腳互串）",
        selection: `${legs3.join(", ")} 號 其餘 3 腳位置Q互串（3注小注）`,
        horses: legs3,
        lines: 3,
        min_unit: 10,
        confidence: "保險防走膽",
        expected_ev: Math.max(0.04, qplEv * 0.8),
        stake_conservative: 30,
        stake_balanced: 30,
        stake_aggressive: roundStake(unit * 1.0) * 3,
        rationale: `折衷保險機制：用小注買其餘 3 隻腳（${legs3.join(", ")}號）互串，即使主膽失準、「中腳唔中膽」依然有保險派彩回本！`,
      },
      {
        pool: "單T TRI（4駒複式）",
        selection: `${box4Nums.join(", ")} 號 四駒複式互串（4注）`,
        horses: box4Nums,
        lines: 4,
        min_unit: 10,
        confidence: "高（只需4注）",
        expected_ev: trioEv,
        stake_conservative: 40,
        stake_balanced: 40,
        stake_aggressive: 80,
        rationale: `折衷場最抵買單T陣式！4 隻心水任中 3 隻入三甲即收錢，C(4,3) 只需 4 注（$40起），模擬命中率 ${trioHitProb}%。`,
      },
      {
        pool: "四連環 F-F（5駒複式）",
        selection: `${box5Nums.join(", ")} 號 五駒複式互串（5注）`,
        horses: box5Nums,
        lines: 5,
        min_unit: 10,
        confidence: "中（高值搏）",
        expected_ev: f4Ev,
        stake_conservative: 0,
        stake_balanced: 50,
        stake_aggressive: 100,
        rationale: `5 駒複式買四連環 C(5,4) 竟然只需 5 注（$50起）！5 隻入面有 4 隻跑入前四即中，模擬命中率 ${f4HitProb}%，最啱防冷馬攝第四。`,
      },
      {
        pool: "三重彩 TCE（雙膽複式）",
        selection: `${banker.number}, ${coBanker.number}號 雙膽拖 ${box4Nums.filter((n) => n !== banker.number && n !== coBanker.number).join(", ")} 號（12注）`,
        horses: box4Nums,
        lines: 12,
        min_unit: 10,
        confidence: "搏冷",
        expected_ev: tceEv,
        stake_conservative: 0,
        stake_balanced: 120,
        stake_aggressive: 240,
        rationale: `雙膽折衷策略：只要 ${banker.number}、${coBanker.number} 號同入三甲再配一隻半冷腳即中三重彩（12注每注$10起）。`,
      },
    ];
  } else {
    // 模式 3：混戰場（四/五班賽、步速難測、無穩膽）-> 冇膽 4 駒複式互串（兼顧 1-2 隻值搏半冷）！
    const darkNote =
      secondDark && secondDark.number !== darkHorse.number
        ? `${darkHorse.number}號（${darkHorse.market_odds}倍）`
        : `${darkHorse.number}號（${darkHorse.market_odds}倍）`;
    tickets = [
      {
        pool: "位置 PLA（小注保底）",
        selection: `${plaPick.number}號 ${plaPick.name_zh}`,
        horses: [plaPick.number],
        lines: 1,
        min_unit: 10,
        confidence: "中",
        expected_ev: plaEv,
        stake_conservative: roundStake(unit * 1.5),
        stake_balanced: roundStake(unit * 1.5),
        stake_aggressive: roundStake(unit * 1.0),
        rationale: `混戰場次減低獨贏風險，先以全場最高上名率 ${plaPick.number}號（${plaPick.place_prob}%）小注位置保底。`,
      },
      {
        pool: "連贏 QIN（冇膽・4駒複式）",
        selection: `${box4Nums.join(", ")} 號 四駒複式互串（6注）`,
        horses: box4Nums,
        lines: 6,
        min_unit: 10,
        confidence: "中（混戰防走膽）",
        expected_ev: qEv,
        stake_conservative: 60,
        stake_balanced: roundStake(unit * 0.5) * 6,
        stake_aggressive: roundStake(unit * 1.0) * 6,
        rationale: `混戰場冇一隻敢包穩入三甲，用 4 駒互串複式（包含半冷 ${darkNote}），任何兩隻包辦頭二名即中，唔怕熱門膽走樣輸晒！`,
      },
      {
        pool: "位置Q QPL（冇膽・4駒複式）",
        selection: `${box4Nums.join(", ")} 號 四駒位置Q互串（6注）`,
        horses: box4Nums,
        lines: 6,
        min_unit: 10,
        confidence: "高（高容錯搏冷）",
        expected_ev: qplEv,
        stake_conservative: 60,
        stake_balanced: roundStake(unit * 1.0) * 6,
        stake_aggressive: roundStake(unit * 1.5) * 6,
        rationale: `四駒中任何兩駒入三甲即收錢！最適合四、五班混戰搏冷馬，徹底杜絕「中腳唔中膽」。`,
      },
      {
        pool: "獨贏 WIN（冷搏小注）",
        selection: `${darkHorse.ev > winPick.ev + 0.15 && darkHorse.place_prob >= 25 ? darkHorse.number : winPick.number}號 ${darkHorse.ev > winPick.ev + 0.15 && darkHorse.place_prob >= 25 ? darkHorse.name_zh : winPick.name_zh}`,
        horses: [darkHorse.ev > winPick.ev + 0.15 && darkHorse.place_prob >= 25 ? darkHorse.number : winPick.number],
        lines: 1,
        min_unit: 10,
        confidence: "搏冷",
        expected_ev: winPick.ev,
        stake_conservative: 0,
        stake_balanced: roundStake(unit * 1.0),
        stake_aggressive: roundStake(unit * 2.0),
        rationale: `混戰場次獨贏僅作小注冷搏，主力資金集中喺上面 4 駒互串複式。`,
      },
      {
        pool: "單T TRI（5駒複式防冷）",
        selection: `${box5Nums.join(", ")} 號 五駒複式互串（10注）`,
        horses: box5Nums,
        lines: 10,
        min_unit: 10,
        confidence: "中（混戰包冷）",
        expected_ev: trioEv,
        stake_conservative: 0,
        stake_balanced: 100,
        stake_aggressive: 100,
        rationale: `混戰場單T用 5 駒複式（C(5,3)=10注）覆蓋前列＋兩隻半冷腳，任何 3 隻入三甲即贏（模擬命中率 ${trioHitProb}%），派彩往往相當肥美！`,
      },
      {
        pool: "四連環 F-F（5駒複式搏冷）",
        selection: `${box5Nums.join(", ")} 號 五駒複式互串（5注）`,
        horses: box5Nums,
        lines: 5,
        min_unit: 10,
        confidence: "搏冷（僅5注）",
        expected_ev: f4Ev,
        stake_conservative: 0,
        stake_balanced: 50,
        stake_aggressive: 100,
        rationale: `四連環 5 駒互串只需 5 注（$50起）！模擬命中率 ${f4HitProb}%，混戰場爆冷派彩極具爆發力，刀仔鋸大樹首選。`,
      },
      {
        pool: "三重彩 TCE（4駒複式小額）",
        selection: `${box4Nums.join(", ")} 號 雙膽／四駒互串覆蓋（12注）`,
        horses: box4Nums,
        lines: 12,
        min_unit: 10,
        confidence: "搏冷",
        expected_ev: tceEv,
        stake_conservative: 0,
        stake_balanced: 120,
        stake_aggressive: 240,
        rationale: `混戰三重彩分注覆蓋前四心水（12注每注$10起），博冷門爆出高派彩。`,
      },
    ];
  }

  const exoticAnalysis = {
    trio: {
      mode: activeMode,
      banker: activeMode === "banker" ? banker.number : null,
      horses: [...trioPoolSet],
      lines: activeMode === "banker" ? 6 : activeMode === "hybrid" ? 4 : 10,
      hit_prob: trioHitProb,
      top_combos: getTopExoticCombos(exoticStats?.trioCounts, 3),
    },
    first4: {
      mode: activeMode,
      banker: activeMode === "banker" ? banker.number : null,
      horses: [...f4PoolSet],
      lines: activeMode === "banker" ? 4 : 5,
      hit_prob: f4HitProb,
      top_combos: getTopExoticCombos(exoticStats?.f4Counts, 3),
    },
  };

  return { tickets, modeInfo, activeMode, banker, exoticAnalysis };
}

/**
 * Compute HKJC-valid per-line & total stake for any ticket.
 * Guarantees: unitStake is a multiple of HK$10 >= min_unit (HK$10), and totalStake === unitStake * lines!
 */
export function calcTicketStakeInfo(ticket, bankroll = 1800, risk = "balanced") {
  if (!ticket) return { lines: 1, unitStake: 0, totalStake: 0 };
  const raw =
    risk === "conservative"
      ? ticket.stake_conservative
      : risk === "aggressive"
      ? ticket.stake_aggressive
      : ticket.stake_balanced;
  const inferLines = () => {
    if (ticket.lines && ticket.lines >= 1) return Math.round(ticket.lines);
    const m = String(ticket.selection || "").match(/[（(]\s*(\d+)\s*注/);
    return m ? Math.max(1, Number(m[1])) : 1;
  };
  const lines = inferLines();
  if (!raw || raw <= 0) return { lines, unitStake: 0, totalStake: 0 };

  const minUnit = ticket.min_unit || 10;
  const scale = Math.max(0.1, Number(bankroll || 1800) / 1800);
  const baseUnit = raw / lines;
  const unitStake = Math.max(minUnit, Math.round((baseUnit * scale) / 10) * 10);
  return { lines, unitStake, totalStake: unitStake * lines };
}

function generateReplayFrames(race, finishOrder, finishGaps, seed) {
  const rng = makeRng(seed + 7919);
  const dist = race.distance;
  const stdTime = STANDARD_TIMES[dist] || 70.0;
  const paceDelta = { 快: -0.55, 中等偏快: -0.25, 中等: 0, 中等偏慢: 0.35, 慢: 0.65 }[race.pace_forecast] || 0;
  const winnerTime = stdTime + paceDelta + rng.uniform(-0.25, 0.25);

  const horseMap = new Map(race.horses.map((h) => [h.number, h]));
  const finishTimes = {};
  let maxFinish = 0;
  for (const num of finishOrder) {
    finishTimes[num] = winnerTime + finishGaps[num];
    if (finishTimes[num] > maxFinish) maxFinish = finishTimes[num];
  }

  const styleOffset = { 領放: 0.5, 前置: 4.5, 居中: 10.5, 後上: 17.5 };
  const earlyOffset = {};
  const midLane = {};
  const finLane = {};

  finishOrder.forEach((num, rankIdx) => {
    const h = horseMap.get(num);
    const distScale = dist <= 1000 ? 0.85 : dist <= 1200 ? 1.0 : 1.25;
    earlyOffset[num] = Math.max(
      0,
      ((styleOffset[h.running_style] ?? 10) + ((h.predicted_early_pos || 6) - 6) * 0.65 + rng.uniform(-1.5, 1.5)) * distScale
    );
    const drawNorm = (h.draw - 1) / Math.max(1, race.horses.length - 1);
    if (h.running_style === "領放") midLane[num] = 0.08 + drawNorm * 0.22;
    else if (h.running_style === "前置") midLane[num] = 0.14 + drawNorm * 0.36;
    else midLane[num] = 0.16 + drawNorm * 0.52;

    if (h.running_style === "後上" || (rankIdx <= 3 && midLane[num] > 0.35)) {
      finLane[num] = Math.min(0.92, midLane[num] + rng.uniform(0.18, 0.38));
    } else if (h.running_style === "領放") {
      finLane[num] = Math.max(0.06, midLane[num] + rng.uniform(-0.04, 0.10));
    } else {
      finLane[num] = Math.min(0.85, Math.max(0.10, midLane[num] + rng.uniform(0.04, 0.24)));
    }
  });

  const minEarly = Math.min(...Object.values(earlyOffset));
  for (const k of Object.keys(earlyOffset)) earlyOffset[k] -= minEarly;

  const numFrames = 140;
  const duration = Math.round((maxFinish + 0.35) * 100) / 100;
  const frames = [];
  const timeAtMinus400 = {};
  const avgSpeed = dist / winnerTime;

  for (let f = 0; f <= numFrames; f++) {
    const t = (f / numFrames) * duration;
    const fHorses = [];
    let maxDist = 0;

    finishOrder.forEach((num, rankIdx) => {
      const h = horseMap.get(num);
      const ft = finishTimes[num];
      const s = Math.min(1.03, t / ft);
      let prog = 0;
      if (s >= 1.0) {
        prog = 1.0 + (s - 1.0) * 0.65;
      } else if (s > 0) {
        const accel = s - 0.014 * Math.sin(Math.PI * Math.min(1, s / 0.18)) * (1 - s);
        let tacM = (8.5 - earlyOffset[num]) * Math.pow(Math.sin(Math.PI * Math.pow(s, 0.88)), 1.35);
        if (s > 0.70) {
          const lu = (s - 0.70) / 0.30;
          if (h.running_style === "後上") tacM -= 2.2 * Math.sin(Math.PI * lu);
          else if (h.running_style === "領放") tacM += 1.4 * Math.sin(Math.PI * lu);
        }
        prog = Math.max(0, Math.min(1, accel + tacM / dist));
      }

      const dM = prog * dist;
      if (dM > maxDist) maxDist = dM;
      if (timeAtMinus400[num] === undefined && dM >= dist - 400) timeAtMinus400[num] = t;

      const drawLane = (h.draw - 1) / Math.max(1, race.horses.length - 1);
      let lane = midLane[num];
      if (s < 0.16) {
        const a = s / 0.16;
        lane = drawLane * (1 - a) + midLane[num] * a;
      } else if (s < 0.72) {
        const a = (s - 0.16) / 0.56;
        lane = midLane[num] + Math.sin(a * Math.PI) * 0.03;
      } else {
        const a = Math.min(1, (s - 0.72) / 0.28);
        lane = midLane[num] * (1 - a) + finLane[num] * a;
      }

      const endStam = Math.max(0.08, 0.36 - rankIdx * 0.022);
      const earlyBurn = h.running_style === "領放" ? 1.22 : h.running_style === "後上" ? 0.82 : 1.0;
      const stamina = Math.max(endStam, 1 - (1 - endStam) * Math.pow(Math.min(1, s), 1 / earlyBurn));

      fHorses.push({
        number: num,
        progress: Math.round(prog * 100000) / 100000,
        lane: Math.round(Math.max(0.04, Math.min(0.96, lane)) * 10000) / 10000,
        speed: Math.round(avgSpeed * 100) / 100,
        stamina: Math.round(stamina * 1000) / 1000,
        rank: 1,
      });
    });

    const ordered = [...fHorses].sort((a, b) => b.progress - a.progress);
    ordered.forEach((fh, i) => {
      fh.rank = i + 1;
    });

    frames.push({
      t: Math.round(t * 100) / 100,
      leader_dist: Math.round(Math.min(dist, maxDist) * 10) / 10,
      horses: fHorses,
    });
  }

  const replayFinish = finishOrder.map((num, idx) => {
    const h = horseMap.get(num);
    const ft = finishTimes[num];
    const l400 = Math.max(21.4, Math.min(26.5, Math.round((ft - (timeAtMinus400[num] ?? ft - 23.4)) * 100) / 100));
    return {
      rank: idx + 1,
      number: num,
      name_zh: h.name_zh,
      jockey: h.jockey,
      draw: h.draw,
      finish_time: formatRaceTime(ft),
      margin: idx === 0 ? "-" : formatMargin(finishGaps[num]),
      last_400m: l400,
      silk_primary: h.silk_primary,
      silk_secondary: h.silk_secondary,
    };
  });

  return { duration, frames, replayFinish };
}

export function simulateRaceClient(race, { numSimulations = 800, bankrollPerRace = 200, scenarioSeed = null } = {}) {
  let nameHash = 0;
  const seedStr = `${race.venue || ""}|${race.race_name_zh || ""}|${race.distance || 1200}|${race.horses?.length || 0}`;
  for (let c = 0; c < seedStr.length; c++) {
    nameHash = (nameHash * 31 + seedStr.charCodeAt(c)) >>> 0;
  }
  const baseSeed = (20261222 + race.race_no * 137 + (nameHash % 100000)) >>> 0;
  const rng = makeRng(baseSeed);
  const horses = race.horses || [];
  const avgRating = horses.reduce((a, h) => a + h.rating, 0) / Math.max(1, horses.length);

  const powerMap = {};
  const sigmaMap = {};
  const commentMap = {};
  for (const h of horses) {
    const res = computeHorsePower(h, race, avgRating);
    powerMap[h.number] = res.score;
    sigmaMap[h.number] = res.sigma;
    commentMap[h.number] = res.comment;
  }

  const wins = {}, top2 = {}, top3 = {}, top4 = {}, pairQ = {}, pairQpl = {}, trioCounts = {}, f4Counts = {};
  for (const h of horses) {
    wins[h.number] = 0;
    top2[h.number] = 0;
    top3[h.number] = 0;
    top4[h.number] = 0;
  }

  const straight1000 = isShaTinStraight(race);
  const wideDrawThreshold = race.venue === "沙田" && race.distance >= 1400 ? 12 : 10;

  const sampledRuns = [];
  for (let i = 0; i < numSimulations; i++) {
    const paceShock = rng.gauss(0, 1.4);
    const perf = horses.map((h) => {
      const sens =
        h.running_style === "領放" ? -0.85 : h.running_style === "前置" ? -0.35 : h.running_style === "居中" ? 0.35 : 0.90;
      const noise = rng.gauss(0, sigmaMap[h.number] || 9.8);
      const trouble = h.running_style === "後上" && rng.random() < 0.13 ? -2.6 : 0;
      const wide = !straight1000 && h.draw >= wideDrawThreshold && rng.random() < 0.22 ? -1.8 : 0;
      return { val: powerMap[h.number] + paceShock * sens + noise + trouble + wide, num: h.number };
    });

    perf.sort((a, b) => b.val - a.val);
    const order = perf.map((p) => p.num);
    const best = perf[0].val;

    wins[order[0]]++;
    top2[order[0]]++;
    top2[order[1]]++;
    for (let k = 0; k < Math.min(3, order.length); k++) top3[order[k]]++;
    for (let k = 0; k < Math.min(4, order.length); k++) top4[order[k]]++;

    const qKey = `${Math.min(order[0], order[1])}-${Math.max(order[0], order[1])}`;
    pairQ[qKey] = (pairQ[qKey] || 0) + 1;
    if (order.length >= 3) {
      const top3Arr = order.slice(0, 3);
      for (let a = 0; a < 3; a++) {
        for (let b = a + 1; b < 3; b++) {
          const pKey = `${Math.min(top3Arr[a], top3Arr[b])}-${Math.max(top3Arr[a], top3Arr[b])}`;
          pairQpl[pKey] = (pairQpl[pKey] || 0) + 1;
        }
      }
      const tKey = [...top3Arr].sort((a, b) => a - b).join("-");
      trioCounts[tKey] = (trioCounts[tKey] || 0) + 1;
    }
    if (order.length >= 4) {
      const f4Key = order.slice(0, 4).sort((a, b) => a - b).join("-");
      f4Counts[f4Key] = (f4Counts[f4Key] || 0) + 1;
    }

    if (i < 120) {
      const gaps = {};
      for (const p of perf) gaps[p.num] = Math.round(Math.max(0, (best - p.val) * 0.036) * 1000) / 1000;
      sampledRuns.push({ order, gaps });
    }
  }

  const standings = horses.map((h) => {
    const wp = wins[h.number] / numSimulations;
    const qp = top2[h.number] / numSimulations;
    const pp = top3[h.number] / numSimulations;
    const t4p = top4[h.number] / numSimulations;
    const fairOdds = Math.round((1 / Math.max(0.008, wp)) * 10) / 10;
    const ev = Math.round((wp * h.market_odds - 1) * 1000) / 1000;
    return {
      number: h.number,
      name_zh: h.name_zh,
      name_en: h.name_en,
      draw: h.draw,
      jockey: h.jockey,
      trainer: h.trainer,
      weight: h.weight,
      rating: h.rating,
      gear: h.gear || "",
      running_style: h.running_style,
      silk_primary: h.silk_primary,
      silk_secondary: h.silk_secondary,
      silk_pattern: h.silk_pattern,
      market_odds: h.market_odds,
      open_odds: h.open_odds || null,
      place_odds: h.place_odds || null,
      odds_drop_pct: h.odds_drop_pct || 0,
      odds_signal: h.odds_signal || "",
      odds_signal_type: h.odds_signal_type || "flat",
      odds_source: h.odds_source,
      power_score: powerMap[h.number],
      win_prob: Math.round(wp * 1000) / 10,
      q_prob: Math.round(qp * 1000) / 10,
      place_prob: Math.round(pp * 1000) / 10,
      top4_prob: Math.round(t4p * 1000) / 10,
      fair_odds: fairOdds,
      ev,
      tag: "觀察",
      comment_zh: commentMap[h.number],
      conghua_trained: Boolean(h.conghua_trained),
      vet_flag: h.vet_flag || null,
      class_change: h.class_change || "",
    };
  });

  standings.sort((a, b) => b.win_prob - a.win_prob || b.place_prob - a.place_prob || b.power_score - a.power_score);
  standings.forEach((st, idx) => {
    if (idx === 0) st.tag = st.market_odds <= 6.0 ? "大熱重心" : "首選重心";
    else if (idx === 1) st.tag = st.ev < 0.15 ? "穩健次選" : "半冷值搏";
    else if (st.ev >= 0.20 && st.market_odds >= 10 && st.place_prob >= 22) st.tag = "冷門黑馬";
    else if (st.ev >= 0.08 && st.place_prob >= 25) st.tag = "半冷值搏";
    else if (idx <= 3) st.tag = "穩健次選";
    else st.tag = "觀察";
  });

  let repRun = sampledRuns[0];
  let replaySeed = baseSeed;
  if (scenarioSeed === null) {
    const t1 = standings[0].number;
    const t2 = standings[1]?.number;
    repRun =
      sampledRuns.find((r) => r.order[0] === t1 && r.order.slice(0, 3).includes(t2)) ||
      sampledRuns.find((r) => r.order[0] === t1) ||
      sampledRuns[0];
  } else {
    const scRng = makeRng(scenarioSeed);
    repRun = sampledRuns[Math.floor(scRng.random() * sampledRuns.length)];
    replaySeed = scenarioSeed;
  }

  const { duration, frames, replayFinish } = generateReplayFrames(race, repRun.order, repRun.gaps, replaySeed);
  const { tickets, modeInfo, activeMode, banker, exoticAnalysis } = buildTicketsForMode(
    standings,
    pairQ,
    numSimulations,
    bankrollPerRace,
    race,
    "auto",
    { trioCounts, f4Counts }
  );
  const isTightRace = activeMode === "box";
  const p1 = standings[0], p2 = standings[1], p3 = standings[2];
  const dark = standings.slice(1, 8).find((s) => s.tag === "冷門黑馬" || s.tag === "半冷值搏") || p3;
  const summary_zh = `【${modeInfo.tag}】${modeInfo.reason} 首選 ${p1.number}號「${p1.name_zh}」（勝率 ${p1.win_prob}%、上名率 ${p1.place_prob}%），對手留意 ${p2.number}號「${p2.name_zh}」及 ${p3.number}號「${p3.name_zh}」；值搏半冷留意 ${dark.number}號「${dark.name_zh}」（${dark.market_odds}倍）。`;

  return {
    race_no: race.race_no,
    race_name_zh: race.race_name_zh,
    race_class: race.race_class,
    class_num: raceClassNum(race),
    distance: race.distance,
    surface: race.surface || "草地",
    venue: race.venue,
    course: race.course,
    going: race.going,
    pace_forecast: race.pace_forecast,
    is_tight_race: isTightRace,
    bet_mode: activeMode,
    bet_mode_info: modeInfo,
    pair_q: pairQ,
    pair_qpl: pairQpl,
    trio_counts: trioCounts,
    f4_counts: f4Counts,
    exotic_analysis: exoticAnalysis,
    bankroll_per_race: bankrollPerRace,
    num_simulations: numSimulations,
    seed: replaySeed,
    standings,
    replay_duration: duration,
    replay_frames: frames,
    replay_finish: replayFinish,
    tickets,
    summary_zh,
  };
}

function estPlaceOdds(winOdds) {
  return Math.max(1.2, Math.round((1 + (Math.max(1.4, winOdds) - 1) * 0.24) * 10) / 10);
}

/**
 * Generate HKJC All-Up (過關) Parlay Recommendations prioritized by Banker Dominance & Place Consistency
 * (avoids fragile coin-flip races for bankers!).
 */
export function buildParlayRecommendations(meeting, simulations, { bankroll = 1800, risk = "balanced" } = {}) {
  const races = (meeting?.races || []).filter((r) => simulations[r.race_no]?.standings?.length >= 3);
  if (races.length < 2) return [];

  const raceMeta = races.map((r) => {
    const sim = simulations[r.race_no];
    const top1 = sim.standings[0];
    const top2 = sim.standings[1];
    const bestPlace = [...sim.standings].sort((a, b) => b.place_prob - a.place_prob || b.q_prob - a.q_prob)[0];
    const valuePick =
      [...sim.standings.slice(0, 6)]
        .filter((s) => s.place_prob >= 24 && s.market_odds >= 5.0)
        .sort((a, b) => b.ev - a.ev || b.place_prob - a.place_prob)[0] || top2;
    const winDominance = top1.win_prob + (top1.win_prob - top2.win_prob) * 0.8 + (sim.is_tight_race ? -4.0 : 2.0);
    const placeDominance = bestPlace.place_prob + (sim.is_tight_race ? -3.0 : 2.5);
    return { race: r, sim, top1, top2, bestPlace, valuePick, winDominance, placeDominance };
  });

  const byPlace = [...raceMeta].sort((a, b) => b.placeDominance - a.placeDominance);
  const byWin = [...raceMeta].sort((a, b) => b.winDominance - a.winDominance);
  const byValue = [...raceMeta].sort((a, b) => b.valuePick.ev - a.valuePick.ev);

  const scale = Math.max(0.2, bankroll / 1800);
  const calcStake = (baseCon, baseBal, baseAgg, lines = 1) => {
    const raw = risk === "conservative" ? baseCon : risk === "aggressive" ? baseAgg : baseBal;
    if (!raw) return { unitStake: 0, totalStake: 0 };
    const unitStake = Math.max(10, Math.round((raw * scale) / 10) * 10);
    return { unitStake, totalStake: unitStake * lines };
  };

  const makeLeg = (item, horse, poolType) => {
    const odds = poolType === "PLA" ? estPlaceOdds(horse.market_odds) : horse.market_odds;
    const prob = poolType === "PLA" ? horse.place_prob : horse.win_prob;
    return {
      race_no: item.race.race_no,
      distance: item.race.distance,
      surface: item.race.surface || "草地",
      horse_no: horse.number,
      name_zh: horse.name_zh,
      jockey: horse.jockey,
      pool: poolType,
      prob,
      odds,
      win_odds: horse.market_odds,
    };
  };

  const parlays = [];

  // 1. 穩陣位置過關 PLA 2x1
  {
    const picked = byPlace.slice(0, 2).sort((a, b) => a.race.race_no - b.race.race_no);
    const legs = picked.map((p) => makeLeg(p, p.bestPlace, "PLA"));
    const combProb = Math.round(legs.reduce((acc, l) => acc * (l.prob / 100), 1) * 1000) / 10;
    const combOdds = Math.round(legs.reduce((acc, l) => acc * l.odds, 1) * 10) / 10;
    const { unitStake, totalStake } = calcStake(80, 60, 40, 1);
    parlays.push({
      id: "pla-2x1",
      title: "穩陣位置過關",
      formula: "位置 2×1（1注）",
      badge: "高命中率",
      badge_type: "steady",
      lines: 1,
      legs,
      hit_prob: combProb,
      est_odds: combOdds,
      unit_stake: unitStake,
      total_stake: totalStake,
      est_return: Math.round(unitStake * combOdds),
      rationale: `專揀全日最具穩膽優勢且上名率最高嘅 2 匹馬串關，避開混戰場次，過關命中率達 ${combProb}%。`,
    });
  }

  // 2. 重心獨贏過關 WIN 2x1
  {
    const picked = byWin.slice(0, 2).sort((a, b) => a.race.race_no - b.race.race_no);
    const legs = picked.map((p) => makeLeg(p, p.top1, "WIN"));
    const combProb = Math.round(legs.reduce((acc, l) => acc * (l.prob / 100), 1) * 1000) / 10;
    const combOdds = Math.round(legs.reduce((acc, l) => acc * l.odds, 1) * 10) / 10;
    const { unitStake, totalStake } = calcStake(30, 50, 80, 1);
    parlays.push({
      id: "win-2x1",
      title: "重心獨贏過關",
      formula: "獨贏 2×1（1注）",
      badge: "核心精選",
      badge_type: "top",
      lines: 1,
      legs,
      hit_prob: combProb,
      est_odds: combOdds,
      unit_stake: unitStake,
      total_stake: totalStake,
      est_return: Math.round(unitStake * combOdds),
      rationale: `篩選全日優勢最明顯兩匹頭馬重心互串，預計過關賠率 ${combOdds} 倍，一注過博高倍回報。`,
    });
  }

  if (races.length >= 3) {
    // 3. 三關位置穩陣串 PLA 3x1
    {
      const picked = byPlace.slice(0, 3).sort((a, b) => a.race.race_no - b.race.race_no);
      const legs = picked.map((p) => makeLeg(p, p.bestPlace, "PLA"));
      const combProb = Math.round(legs.reduce((acc, l) => acc * (l.prob / 100), 1) * 1000) / 10;
      const combOdds = Math.round(legs.reduce((acc, l) => acc * l.odds, 1) * 10) / 10;
      const { unitStake, totalStake } = calcStake(40, 50, 50, 1);
      parlays.push({
        id: "pla-3x1",
        title: "三關位置穩陣串",
        formula: "位置 3×1（1注）",
        badge: "進可攻退可守",
        badge_type: "value",
        lines: 1,
        legs,
        hit_prob: combProb,
        est_odds: combOdds,
        unit_stake: unitStake,
        total_stake: totalStake,
        est_return: Math.round(unitStake * combOdds),
        rationale: `三匹高上名率穩膽作 3 關位置過關，預計合併賠率 ${combOdds} 倍，命中率 ${combProb}%。`,
      });
    }

    // 4. 經典重心 3x4 混合過關
    {
      const picked = byWin.slice(0, 3).sort((a, b) => a.race.race_no - b.race.race_no);
      const legs = picked.map((p) => makeLeg(p, p.top1, "WIN"));
      const [l0, l1, l2] = legs;
      const p0 = l0.prob / 100, p1 = l1.prob / 100, p2 = l2.prob / 100;
      const probAtLeast2 = Math.round((p0 * p1 + p0 * p2 + p1 * p2 - 2 * p0 * p1 * p2) * 1000) / 10;
      const all3Odds = Math.round(l0.odds * l1.odds * l2.odds * 10) / 10;
      const totalOddsSum =
        l0.odds * l1.odds + l0.odds * l2.odds + l1.odds * l2.odds + l0.odds * l1.odds * l2.odds;
      const { unitStake, totalStake } = calcStake(0, 20, 40, 4);
      parlays.push({
        id: "win-3x4",
        title: "經典重心 3×4 過關",
        formula: "獨贏 3×4（4注：3個2×1 + 1個3×1）",
        badge: "中2關即收錢",
        badge_type: "top",
        lines: 4,
        legs,
        hit_prob: probAtLeast2,
        est_odds: Math.round(totalOddsSum * 10) / 10,
        unit_stake: unitStake,
        total_stake: totalStake,
        est_return: Math.round(unitStake * totalOddsSum),
        rationale: `容錯過關王牌！只要 3 關中是但中 2 關就有派彩（至少中2關機率 ${probAtLeast2}%），全中 3 關單計 3×1 已有 ${all3Odds} 倍。`,
      });
    }

    // 5. 刀仔鋸大樹搏冷 3x1
    {
      const topTwo = byWin.slice(0, 2);
      const usedNos = new Set(topTwo.map((x) => x.race.race_no));
      const darkRace = byValue.find((x) => !usedNos.has(x.race.race_no)) || byWin[2];
      const legObjs = [
        makeLeg(topTwo[0], topTwo[0].top1, "WIN"),
        makeLeg(topTwo[1], topTwo[1].top1, "WIN"),
        makeLeg(darkRace, darkRace.valuePick, "WIN"),
      ].sort((a, b) => a.race_no - b.race_no);
      const combProb = Math.round(legObjs.reduce((acc, l) => acc * (l.prob / 100), 1) * 1000) / 10;
      const combOdds = Math.round(legObjs.reduce((acc, l) => acc * l.odds, 1) * 10) / 10;
      const { unitStake, totalStake } = calcStake(0, 20, 40, 1);
      parlays.push({
        id: "dark-3x1",
        title: "刀仔鋸大樹搏冷過關",
        formula: "獨贏 3×1（2重心 + 1值搏冷門）",
        badge: "高倍搏冷",
        badge_type: "dark",
        lines: 1,
        legs: legObjs,
        hit_prob: combProb,
        est_odds: combOdds,
        unit_stake: unitStake,
        total_stake: totalStake,
        est_return: Math.round(unitStake * combOdds),
        rationale: `以兩匹全日重心配搭第 ${darkRace.race.race_no} 場值搏半冷「${darkRace.valuePick.name_zh}」（${darkRace.valuePick.market_odds}倍），小注博高達 ${combOdds} 倍回報！`,
      });
    }
  }

  return parlays;
}

export const PLAYSTYLE_PRESETS = [
  { id: "qpl_1", label: "🎯 1注 位置Q", short: "1注位置Q", pool: "位置Q QPL", lines: 1, tag: "小注最穩" },
  { id: "qpl_value", label: "💎 1注 冷門位置Q", short: "1注冷QPL", pool: "位置Q QPL", lines: 1, tag: "刀仔搏冷" },
  { id: "win_1", label: "🥇 1注 獨贏", short: "1注獨贏", pool: "獨贏 WIN", lines: 1, tag: "一槍過" },
  { id: "pla_1", label: "🛡️ 1注 位置", short: "1注位置", pool: "位置 PLA", lines: 1, tag: "穩收三甲" },
  { id: "qin_1", label: "⚔️ 1注 連贏", short: "1注連贏", pool: "連贏 QIN", lines: 1, tag: "精選Q" },
  { id: "wp_2", label: "💰 獨贏+位置", short: "WP 2注", pool: "獨贏+位置 WP", lines: 2, tag: "進可攻退可守" },
  { id: "qpl_box3", label: "🔗 位置Q 3駒串", short: "3駒位置Q", pool: "位置Q QPL", lines: 3, tag: "高命中" },
  { id: "qin_banker3", label: "🔥 連贏 1膽拖3", short: "連贏膽拖3", pool: "連贏 QIN", lines: 3, tag: "重心拖冷" },
  { id: "trio_box4", label: "🏆 單T 4駒複式", short: "單T 4駒", pool: "單T TRIO", lines: 4, tag: "中三甲" },
  { id: "f4_box5", label: "🎲 四連環 5駒複式", short: "四連環 5駒", pool: "四連環 F4", lines: 5, tag: "高派彩" },
];

/**
 * Build a targeted, exact-line recommendation for a user-chosen quick playstyle preset
 * (e.g. "只買 1 注 $10 位置Q" on any race). Enforces HKJC >= $10/line rule strictly.
 */
export function buildPlaystylePresetPick(sim, presetId = "qpl_1", unitStake = 10) {
  const preset = PLAYSTYLE_PRESETS.find((p) => p.id === presetId) || PLAYSTYLE_PRESETS[0];
  const cleanUnit = Math.max(10, Math.round((Number(unitStake) || 10) / 10) * 10);
  const standings = sim?.standings || [];
  if (standings.length < 2) return null;

  const numSim = Math.max(1, sim.num_simulations || 800);
  const byNo = new Map(standings.map((s) => [s.number, s]));
  const byRel = [...standings].sort(
    (a, b) => (b.place_prob * 0.58 + b.q_prob * 0.42) - (a.place_prob * 0.58 + a.q_prob * 0.42)
  );
  const byPlace = [...standings].sort((a, b) => b.place_prob - a.place_prob || b.q_prob - a.q_prob);
  const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const pairQpl = sim.pair_qpl || {};
  const pairQ = sim.pair_q || {};
  const trioCounts = sim.trio_counts || {};
  const f4Counts = sim.f4_counts || {};

  const getQplProb = (a, b) => {
    const cnt = pairQpl[pairKey(a, b)] || 0;
    if (cnt > 0) return Math.round((cnt / numSim) * 1000) / 10;
    const ha = byNo.get(a);
    const hb = byNo.get(b);
    return ha && hb ? Math.round(((ha.place_prob / 100) * (hb.place_prob / 100) * 0.9) * 1000) / 10 : 0;
  };
  const getQinProb = (a, b) => {
    const cnt = pairQ[pairKey(a, b)] || 0;
    return Math.round((cnt / numSim) * 1000) / 10;
  };
  const fmtH = (h) => `${h.number}號「${h.name_zh}」`;

  const topPairsFromMap = (mapObj) =>
    Object.entries(mapObj)
      .map(([k, cnt]) => {
        const [a, b] = k.split("-").map(Number);
        return { a, b, cnt, prob: Math.round((cnt / numSim) * 1000) / 10 };
      })
      .filter((x) => byNo.has(x.a) && byNo.has(x.b))
      .sort((x, y) => y.cnt - x.cnt);

  const banker = byRel[0];
  const darkHorse =
    standings
      .slice(1, 9)
      .filter((s) => s.number !== banker.number && s.market_odds >= 7.0 && s.place_prob >= 18)
      .sort((a, b) => b.ev - a.ev || b.place_prob - a.place_prob)[0] ||
    standings.slice(1, 6).find((s) => s.number !== banker.number && s.number !== byRel[1]?.number) ||
    byRel[2] ||
    byRel[1];

  let lines = preset.lines;
  let selection = "";
  let horses = [];
  let hitProb = 0;
  let comment = "";
  let altText = "";

  if (preset.id === "qpl_1") {
    const sorted = topPairsFromMap(pairQpl);
    const best = sorted[0] || { a: byRel[0].number, b: byRel[1].number, prob: getQplProb(byRel[0].number, byRel[1].number) };
    const alt = sorted.find((x) => !(x.a === best.a && x.b === best.b));
    const h1 = byNo.get(best.a);
    const h2 = byNo.get(best.b);
    // Order stronger horse first
    const [pA, pB] = (h1.place_prob >= h2.place_prob) ? [h1, h2] : [h2, h1];
    horses = [pA.number, pB.number];
    selection = `${pA.number}號 ${pA.name_zh} ＋ ${pB.number}號 ${pB.name_zh}（單式 1注）`;
    hitProb = best.prob;
    comment = `只想落 1 注位置Q，神哥首推 ${fmtH(pA)}（${pA.draw}檔・上名率 ${pA.place_prob}%）拍 ${fmtH(pB)}（${pB.draw}檔・上名率 ${pB.place_prob}%）！800場模擬入面，佢哋兩隻齊入三甲機率最高（${hitProb}%），只要兩隻一齊上名就收錢，最啱小注穩陣！`;
    if (alt) {
      const a1 = byNo.get(alt.a);
      const a2 = byNo.get(alt.b);
      altText = `次選備用：${a1.number}號 ${a1.name_zh} ＋ ${a2.number}號 ${a2.name_zh}（模擬同入三甲 ${alt.prob}%）`;
    }
  } else if (preset.id === "qpl_value") {
    const h1 = banker;
    const h2 = darkHorse;
    horses = [h1.number, h2.number];
    hitProb = getQplProb(h1.number, h2.number);
    selection = `${h1.number}號 ${h1.name_zh} ＋ ${h2.number}號 ${h2.name_zh}（冷門單式 1注）`;
    comment = `想 $10 刀仔搏分頭好啲嘅位置Q？用最穩重心 ${fmtH(h1)}（上名率 ${h1.place_prob}%）配值搏半冷 ${fmtH(h2)}（盤口 ${h2.market_odds}倍・上名率 ${h2.place_prob}%），模擬齊入三甲有 ${hitProb}%，一入三甲派彩隨時好過熱門 QPL 一大截！`;
    const altDark = standings
      .slice(1, 10)
      .filter((s) => s.number !== h1.number && s.number !== h2.number && s.place_prob >= 15)
      .sort((a, b) => b.ev - a.ev)[0];
    if (altDark) {
      altText = `另類冷腳配搭：${h1.number}號 ${h1.name_zh} ＋ ${altDark.number}號 ${altDark.name_zh}（${altDark.market_odds}倍・模擬 ${getQplProb(h1.number, altDark.number)}%）`;
    }
  } else if (preset.id === "win_1") {
    const top1 = standings[0];
    const altWin = standings.slice(1, 6).sort((a, b) => b.ev - a.ev)[0] || standings[1];
    horses = [top1.number];
    hitProb = top1.win_prob;
    selection = `${top1.number}號 ${top1.name_zh}（獨贏 1注）`;
    comment = `買 1 注獨贏要一槍過，今場首選 ${fmtH(top1)}（${top1.draw}檔・${top1.jockey}），模擬勝率全場最高 ${top1.win_prob}%（盤口 ${top1.market_odds}倍），${top1.comment_zh || "實力最佔優"}！`;
    if (altWin) {
      altText = `想搏高倍獨贏可改揀：${altWin.number}號 ${altWin.name_zh}（${altWin.market_odds}倍・勝率 ${altWin.win_prob}%）`;
    }
  } else if (preset.id === "pla_1") {
    const bp = byPlace[0];
    const altP = byPlace[1];
    const pOdds = bp.place_odds || estPlaceOdds(bp.market_odds);
    horses = [bp.number];
    hitProb = bp.place_prob;
    selection = `${bp.number}號 ${bp.name_zh}（位置 1注）`;
    comment = `淨買 1 注位置求穩收，${fmtH(bp)} 上名率高達 ${bp.place_prob}%（估算位置 ${pOdds}倍），${bp.draw}檔跑法夠穩陣，入到前三位即收錢！`;
    if (altP) {
      altText = `次穩位置選擇：${altP.number}號 ${altP.name_zh}（上名率 ${altP.place_prob}%・盤口 ${altP.market_odds}倍）`;
    }
  } else if (preset.id === "qin_1") {
    const sorted = topPairsFromMap(pairQ);
    const best = sorted[0] || { a: byRel[0].number, b: byRel[1].number, prob: getQinProb(byRel[0].number, byRel[1].number) };
    const alt = sorted.find((x) => !(x.a === best.a && x.b === best.b));
    const h1 = byNo.get(best.a);
    const h2 = byNo.get(best.b);
    const [pA, pB] = (h1.win_prob >= h2.win_prob) ? [h1, h2] : [h2, h1];
    horses = [pA.number, pB.number];
    hitProb = best.prob;
    selection = `${pA.number}號 ${pA.name_zh} ＋ ${pB.number}號 ${pB.name_zh}（單式 1注）`;
    comment = `精選 1 注連贏（包頭二名），模擬入面 ${fmtH(pA)} 拍 ${fmtH(pB)} 串Q次數全場第一（命中率 ${hitProb}%），兩駒形勢最夾，一注過性價比最高！`;
    if (alt) {
      const a1 = byNo.get(alt.a);
      const a2 = byNo.get(alt.b);
      altText = `次選單式連贏：${a1.number}號 ${a1.name_zh} ＋ ${a2.number}號 ${a2.name_zh}（模擬串Q ${alt.prob}%）`;
    }
  } else if (preset.id === "wp_2") {
    const top1 = standings[0];
    horses = [top1.number];
    lines = 2;
    hitProb = top1.place_prob;
    selection = `${top1.number}號 ${top1.name_zh}（1注獨贏 + 1注位置，共2注）`;
    comment = `最經典進可攻退可守玩法！${fmtH(top1)} 勝率 ${top1.win_prob}%、上名率 ${top1.place_prob}%（盤口 ${top1.market_odds}倍），贏馬雙收，跑二三名都有位置打和或微利！`;
    if (standings[1]) {
      altText = `如果嫌頭馬偏熱，可改買半冷 WP：${darkHorse.number}號 ${darkHorse.name_zh}（${darkHorse.market_odds}倍）`;
    }
  } else if (preset.id === "qpl_box3") {
    const picks = byRel.slice(0, Math.min(3, byRel.length));
    horses = picks.map((h) => h.number);
    lines = horses.length >= 3 ? 3 : 1;
    if (horses.length === 3) {
      const [a, b, c] = horses;
      const tKey = [...horses].sort((x, y) => x - y).join("-");
      const unionCnt =
        (pairQpl[pairKey(a, b)] || 0) +
        (pairQpl[pairKey(a, c)] || 0) +
        (pairQpl[pairKey(b, c)] || 0) -
        2 * (trioCounts[tKey] || 0);
      hitProb = Math.max(0, Math.min(99, Math.round((unionCnt / numSim) * 1000) / 10));
    } else {
      hitProb = getQplProb(horses[0], horses[1]);
    }
    selection = `${horses.join(", ")} 號 三駒位置Q互串（${lines}注）`;
    comment = `怕買死 1 注位置Q走漏一隻？揀 ${picks.map((h) => `${h.number}號「${h.name_zh}」`).join("、")} 互串 3 注，三隻入面只要有兩隻上名就收錢（模擬最少中一注機率高達 ${hitProb}%），中齊三隻更一口氣收足 3 條 QPL！`;
    altText = `如果想加少少分頭，可用 ${darkHorse.number}號 ${darkHorse.name_zh}（${darkHorse.market_odds}倍）頂替第 3 駒`;
  } else if (preset.id === "qin_banker3") {
    const legs = [
      ...new Set([
        ...byRel.filter((s) => s.number !== banker.number).slice(0, 2).map((s) => s.number),
        darkHorse.number,
        ...byRel.filter((s) => s.number !== banker.number).slice(2, 4).map((s) => s.number),
      ]),
    ].slice(0, Math.min(3, standings.length - 1));
    horses = [banker.number, ...legs];
    lines = legs.length;
    const hitCnt = legs.reduce((acc, l) => acc + (pairQ[pairKey(banker.number, l)] || 0), 0);
    hitProb = Math.round((hitCnt / numSim) * 1000) / 10;
    selection = `${banker.number}號 ${banker.name_zh} 膽 拖 ${legs.join(", ")} 號（${lines}注）`;
    comment = `有心水穩膽想慳注碼？用 ${fmtH(banker)}（上名率 ${banker.place_prob}%）做膽，拖兩匹主力加一匹值搏冷腳 ${fmtH(darkHorse)}，只係 ${lines} 注，模擬命中連贏 ${hitProb}%！`;
    altText = `各腳：${legs.map((n) => `${n}號${byNo.get(n)?.name_zh || ""}(${byNo.get(n)?.market_odds || "-"}x)`).join("、")}`;
  } else if (preset.id === "trio_box4") {
    const pick4 = [
      ...new Set([
        ...byRel.slice(0, 3).map((s) => s.number),
        darkHorse.number,
        ...byRel.slice(3, 5).map((s) => s.number),
      ]),
    ].slice(0, Math.min(4, standings.length));
    horses = pick4;
    lines = pick4.length >= 4 ? 4 : 1;
    let cnt = 0;
    for (let i = 0; i < pick4.length; i++) {
      for (let j = i + 1; j < pick4.length; j++) {
        for (let k = j + 1; k < pick4.length; k++) {
          const tk = [pick4[i], pick4[j], pick4[k]].sort((a, b) => a - b).join("-");
          cnt += trioCounts[tk] || 0;
        }
      }
    }
    hitProb = Math.round((cnt / numSim) * 1000) / 10;
    selection = `${pick4.join(", ")} 號 四駒單T複式（${lines}注）`;
    comment = `4 駒單T複式只係 4 注（$${lines * cleanUnit}），揀齊三強配值搏冷腳 ${fmtH(darkHorse)}，無論頭三名邊個排先後都中（模擬命中率 ${hitProb}%），博高倍單T最抵玩！`;
    altText = `入選馬匹：${pick4.map((n) => `${n}號${byNo.get(n)?.name_zh || ""}`).join("、")}`;
  } else if (preset.id === "f4_box5") {
    const pick5 = [
      ...new Set([
        ...byRel.slice(0, 4).map((s) => s.number),
        darkHorse.number,
        ...byRel.slice(4, 6).map((s) => s.number),
      ]),
    ].slice(0, Math.min(5, standings.length));
    horses = pick5;
    lines = pick5.length >= 5 ? 5 : 1;
    let cnt = 0;
    for (let i = 0; i < pick5.length; i++) {
      for (let j = i + 1; j < pick5.length; j++) {
        for (let k = j + 1; k < pick5.length; k++) {
          for (let l = k + 1; l < pick5.length; l++) {
            const fk = [pick5[i], pick5[j], pick5[k], pick5[l]].sort((a, b) => a - b).join("-");
            cnt += f4Counts[fk] || 0;
          }
        }
      }
    }
    hitProb = Math.round((cnt / numSim) * 1000) / 10;
    selection = `${pick5.join(", ")} 號 五駒四連環複式（${lines}注）`;
    comment = `5 駒四連環複式只須 5 注（$${lines * cleanUnit}），包頭四名不分次序！模擬命中率 ${hitProb}%，一有冷腳殺入第四名派彩即刻倍增！`;
    altText = `入選馬匹：${pick5.map((n) => `${n}號${byNo.get(n)?.name_zh || ""}`).join("、")}`;
  }

  return {
    presetId: preset.id,
    label: preset.label,
    short: preset.short,
    tag: preset.tag,
    pool: preset.pool,
    selection,
    horses,
    lines,
    unitStake: cleanUnit,
    totalStake: cleanUnit * lines,
    hitProb,
    comment,
    altText,
  };
}
