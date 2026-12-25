/**
 * 100% Client-Side Zero-Dependency Traditional Chinese A4 PDF Exporter.
 * Renders crisp multi-page A4 reports using native browser CJK fonts onto high-DPI canvases,
 * then packs the JPEG pages into a standards-compliant PDF 1.4 binary (works offline on iOS/Android/Desktop!).
 */

function dataUrlToBytes(dataUrl) {
  const b64 = dataUrl.split(",")[1];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function buildMultiPagePdfBlob(pageCanvases) {
  const enc = new TextEncoder();
  const chunks = [];
  let offset = 0;

  const pushStr = (s) => {
    const b = enc.encode(s);
    chunks.push(b);
    offset += b.length;
  };
  const pushBytes = (b) => {
    chunks.push(b);
    offset += b.length;
  };

  // PDF 1.4 Header + binary comment
  pushStr("%PDF-1.4\n");
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const pageCount = pageCanvases.length;
  const totalObjs = 2 + pageCount * 3;
  const offsets = new Array(totalObjs + 1).fill(0);

  // 1: Catalog
  offsets[1] = offset;
  pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  // 2: Pages tree
  const kidRefs = [];
  for (let i = 0; i < pageCount; i++) kidRefs.push(`${3 + i * 3} 0 R`);
  offsets[2] = offset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kidRefs.join(" ")}] /Count ${pageCount} >>\nendobj\n`);

  // Each A4 page (595.28 x 841.89 pt)
  const A4_W = "595.28";
  const A4_H = "841.89";
  for (let i = 0; i < pageCount; i++) {
    const c = pageCanvases[i];
    const jpgBytes = dataUrlToBytes(c.toDataURL("image/jpeg", 0.9));
    const pageId = 3 + i * 3;
    const imgId = 4 + i * 3;
    const cntId = 5 + i * 3;

    offsets[pageId] = offset;
    pushStr(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_W} ${A4_H}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${cntId} 0 R >>\nendobj\n`
    );

    offsets[imgId] = offset;
    pushStr(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgBytes.length} >>\nstream\n`
    );
    pushBytes(jpgBytes);
    pushStr("\nendstream\nendobj\n");

    const contentStream = `q\n${A4_W} 0 0 ${A4_H} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets[cntId] = offset;
    pushStr(
      `${cntId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );
  }

  // XRef table
  const xrefPos = offset;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= totalObjs; id++) {
    pushStr(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  return new Blob(chunks, { type: "application/pdf" });
}

function wrapLines(ctx, text, maxW) {
  const lines = [];
  let cur = "";
  for (const ch of String(text || "")) {
    if (ch === "\n") {
      lines.push(cur);
      cur = "";
      continue;
    }
    const next = cur + ch;
    if (ctx.measureText(next).width > maxW && cur.length > 0) {
      lines.push(cur);
      cur = ch;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function exportBettingPlanPdf({ meeting, simulations, parlays, bankroll, risk, getStakeFn }) {
  const PW = 1240; // A4 @ 150 DPI
  const PH = 1754;
  const M = 56;
  const CW = PW - M * 2;
  const FONT = '"PingFang HK", "Noto Sans TC", "Microsoft JhengHei", -apple-system, sans-serif';
  const MONO = 'ui-monospace, "SF Mono", Consolas, monospace';

  const riskLabel = { conservative: "保守策略", balanced: "穩健策略", aggressive: "進取策略" }[risk] || "穩健策略";
  const pages = [];
  let ctx = null;
  let y = 0;

  const newPage = (isFirst = false) => {
    const canvas = document.createElement("canvas");
    canvas.width = PW;
    canvas.height = PH;
    ctx = canvas.getContext("2d");
    pages.push(canvas);

    // Clean white page background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PW, PH);

    if (isFirst) {
      // Rich HKJC Dark Emerald Header Banner
      const grad = ctx.createLinearGradient(0, 0, PW, 168);
      grad.addColorStop(0, "#064e3b");
      grad.addColorStop(1, "#0f2f24");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, PW, 168);

      // Gold accent bar
      ctx.fillStyle = "#eab308";
      ctx.fillRect(0, 164, PW, 5);

      ctx.fillStyle = "#fef08a";
      ctx.font = `800 38px ${FONT}`;
      ctx.fillText(`HKJC 賽馬模擬 · 全日投注及過關建議書`, M, 68);

      ctx.fillStyle = "#e2e8f0";
      ctx.font = `600 22px ${FONT}`;
      ctx.fillText(
        `${meeting.date} ｜ ${meeting.meeting_title || meeting.venue} ｜ 共 ${meeting.races.length} 場賽事`,
        M,
        112
      );

      ctx.fillStyle = "#a7f3d0";
      ctx.font = `500 18px ${FONT}`;
      ctx.fillText(
        `策略：${riskLabel} ｜ 全日本金：HK$${bankroll.toLocaleString()} ｜ 800 次蒙地卡羅模擬校準`,
        M,
        146
      );
      y = 198;
    } else {
      // Compact continuation header
      ctx.fillStyle = "#064e3b";
      ctx.fillRect(0, 0, PW, 58);
      ctx.fillStyle = "#fef08a";
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText(`HKJC 賽馬模擬投注建議書 · ${meeting.date} ${meeting.venue}`, M, 37);
      ctx.fillStyle = "#cbd5e1";
      ctx.font = `500 17px ${FONT}`;
      ctx.textAlign = "right";
      ctx.fillText(`${riskLabel} · 總本金 HK$${bankroll.toLocaleString()}`, PW - M, 37);
      ctx.textAlign = "left";
      y = 84;
    }
  };

  const ensureSpace = (neededH) => {
    if (y + neededH > PH - 68) {
      newPage(false);
    }
  };

  const drawSectionTitle = (title) => {
    ensureSpace(56);
    ctx.fillStyle = "#064e3b";
    ctx.fillRect(M, y, 7, 30);
    ctx.fillStyle = "#0f172a";
    ctx.font = `800 25px ${FONT}`;
    ctx.fillText(title, M + 18, y + 24);
    y += 42;
  };

  // Start Page 1
  newPage(true);

  // Calculate Totals
  let singleTotal = 0;
  for (const r of meeting.races) {
    const sim = simulations[r.race_no];
    if (!sim) continue;
    singleTotal += sim.tickets.reduce((a, t) => a + getStakeFn(t), 0);
  }
  const parlayTotal = (parlays || []).reduce((a, p) => a + (p.total_stake || 0), 0);

  // KPI Summary Strip
  const kpis = [
    ["全日總本金", `HK$${bankroll.toLocaleString()}`, "#0f172a"],
    ["單場建議總注碼", `HK$${singleTotal.toLocaleString()}`, "#047857"],
    ["過關建議總注碼", `HK$${parlayTotal.toLocaleString()}`, "#b45309"],
    ["全日合計投入", `HK$${(singleTotal + parlayTotal).toLocaleString()}`, "#be123c"],
  ];
  const kpiW = (CW - 36) / 4;
  kpis.forEach(([label, val, col], idx) => {
    const kx = M + idx * (kpiW + 12);
    drawRoundedRect(ctx, kx, y, kpiW, 82, 10);
    ctx.fillStyle = "#f8fafc";
    ctx.fill();
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#64748b";
    ctx.font = `600 17px ${FONT}`;
    ctx.fillText(label, kx + 16, y + 28);

    ctx.fillStyle = col;
    ctx.font = `800 26px ${MONO}`;
    ctx.fillText(val, kx + 16, y + 64);
  });
  y += 106;

  // Section 1: 全日三大重心馬
  drawSectionTitle("全日三大重心精選");
  const topRaces = meeting.races
    .map((r) => ({ r, h: simulations[r.race_no]?.standings?.[0] }))
    .filter((x) => x.h)
    .sort((a, b) => b.h.win_prob - a.h.win_prob)
    .slice(0, 3);

  const bW = (CW - 24) / 3;
  topRaces.forEach((item, idx) => {
    const bx = M + idx * (bW + 12);
    drawRoundedRect(ctx, bx, y, bW, 114, 10);
    ctx.fillStyle = "#ecfdf5";
    ctx.fill();
    ctx.strokeStyle = "#10b981";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = "#047857";
    ctx.font = `700 16px ${FONT}`;
    ctx.fillText(`第 ${idx + 1} 重心 · 第 ${item.r.race_no} 場 (${item.r.distance}m)`, bx + 14, y + 28);

    ctx.fillStyle = "#0f172a";
    ctx.font = `800 23px ${FONT}`;
    ctx.fillText(`${item.h.number}號 ${item.h.name_zh}（${item.h.jockey}）`, bx + 14, y + 62);

    ctx.fillStyle = "#334155";
    ctx.font = `600 16px ${FONT}`;
    ctx.fillText(
      `勝率 ${item.h.win_prob}% ｜ 上名 ${item.h.place_prob}% ｜ ${item.h.market_odds}倍`,
      bx + 14,
      y + 94
    );
  });
  y += 136;

  // Section 2: 過關推薦建議
  if (parlays && parlays.length) {
    drawSectionTitle("精選過關推薦建議（All-Up Parlays）");
    for (const p of parlays) {
      const legsText = p.legs
        .map(
          (l) =>
            `第${l.race_no}場 ${l.horse_no}號${l.name_zh}(${l.pool === "PLA" ? "位置" : "獨贏"} ${l.odds}x)`
        )
        .join("  ×  ");
      ctx.font = `600 18px ${FONT}`;
      const legLines = wrapLines(ctx, legsText, CW - 36);
      ctx.font = `500 16px ${FONT}`;
      const ratLines = wrapLines(ctx, p.rationale, CW - 36);
      const cardH = 56 + legLines.length * 26 + ratLines.length * 22 + 22;

      ensureSpace(cardH + 12);
      drawRoundedRect(ctx, M, y, CW, cardH, 10);
      ctx.fillStyle = p.total_stake > 0 ? "#fffbeb" : "#f8fafc";
      ctx.fill();
      ctx.strokeStyle = p.total_stake > 0 ? "#f59e0b" : "#cbd5e1";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Header line
      ctx.fillStyle = "#92400e";
      ctx.font = `800 21px ${FONT}`;
      ctx.fillText(`【${p.title}】 ${p.formula}`, M + 16, y + 32);

      // Right-aligned stake & expected return
      ctx.textAlign = "right";
      ctx.fillStyle = p.total_stake > 0 ? "#b45309" : "#64748b";
      ctx.font = `800 20px ${MONO}`;
      const stakeTxt =
        p.total_stake > 0
          ? `建議 HK$${p.total_stake}（預計派彩 HK$${p.est_return.toLocaleString()}）`
          : "保守策略略過";
      ctx.fillText(stakeTxt, PW - M - 16, y + 32);
      ctx.textAlign = "left";

      // Legs
      let cy = y + 60;
      ctx.fillStyle = "#0f172a";
      ctx.font = `700 18px ${FONT}`;
      for (const ln of legLines) {
        ctx.fillText(ln, M + 16, cy);
        cy += 26;
      }

      // Rationale + Stats
      ctx.fillStyle = "#475569";
      ctx.font = `500 16px ${FONT}`;
      for (const ln of ratLines) {
        ctx.fillText(ln, M + 16, cy + 4);
        cy += 22;
      }

      y += cardH + 12;
    }
  }

  // Section 3: 逐場詳細投注建議 (R1 .. Rn)
  drawSectionTitle(`逐場詳細投注建議（共 ${meeting.races.length} 場）`);

  for (const r of meeting.races) {
    const sim = simulations[r.race_no];
    if (!sim) continue;
    const activeTickets = sim.tickets.filter((t) => getStakeFn(t) > 0);
    const raceTotal = activeTickets.reduce((a, t) => a + getStakeFn(t), 0);
    const top4 = sim.standings.slice(0, 4);
    const surfLabel = r.surface && r.surface.includes("全天候") ? "全天候泥地" : "草地";
    const movers = sim.standings
      .filter((s) => s.odds_signal && s.odds_signal !== "平穩")
      .slice(0, 3);
    const moverText = movers.length
      ? "賠率異動：" +
        movers
          .map(
            (m) =>
              `${m.number}號${m.name_zh} ${m.open_odds ? `${m.open_odds}→` : ""}${m.market_odds}x(${m.odds_signal.replace(/[^\u4e00-\u9fff0-9A-Za-z·+]/g, "")})`
          )
          .join(" ｜ ")
      : "";

    // Measure race block height
    ctx.font = `500 16px ${FONT}`;
    const sumLines = wrapLines(ctx, sim.summary_zh, CW - 32);
    const moverH = moverText ? 28 : 0;
    const ticketRowsH = activeTickets.length * 46;
    const blockH = 54 + 44 + moverH + sumLines.length * 22 + ticketRowsH + 28;

    ensureSpace(blockH + 16);

    // Outer card
    drawRoundedRect(ctx, M, y, CW, blockH, 10);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Race dark header bar
    drawRoundedRect(ctx, M, y, CW, 46, 10);
    ctx.fillStyle = "#064e3b";
    ctx.fill();
    // Square off bottom corners of header bar
    ctx.fillRect(M, y + 36, CW, 10);

    ctx.fillStyle = "#fef08a";
    ctx.font = `800 19px ${FONT}`;
    const modeTag = sim.bet_mode_info?.tag ? `[${sim.bet_mode_info.tag.replace(/^[^\u4e00-\u9fff]+/, "")}] ` : "";
    ctx.fillText(
      `第 ${r.race_no} 場 · ${modeTag}${r.race_name_zh}（${r.race_class} · ${r.distance}米 ${surfLabel}）`,
      M + 14,
      y + 30
    );

    ctx.textAlign = "right";
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 19px ${MONO}`;
    ctx.fillText(`本場 HK$${raceTotal.toLocaleString()}`, PW - M - 14, y + 30);
    ctx.textAlign = "left";

    // Top-4 Picks bar
    let ry = y + 72;
    ctx.fillStyle = "#f1f5f9";
    ctx.fillRect(M + 12, y + 52, CW - 24, 34);
    ctx.fillStyle = "#0f172a";
    ctx.font = `700 16px ${FONT}`;
    const top4Txt =
      "模擬前四：" +
      top4
        .map(
          (s, i) =>
            `(${i + 1}) ${s.number}號${s.name_zh}[${s.jockey}] 勝${s.win_prob}%/${s.market_odds}x`
        )
        .join("   ");
    ctx.fillText(top4Txt.slice(0, 86), M + 20, ry + 2);
    ry += 28;

    if (moverText) {
      ctx.fillStyle = "#fef3c7";
      ctx.fillRect(M + 12, ry - 4, CW - 24, 26);
      ctx.fillStyle = "#92400e";
      ctx.font = `700 14.5px ${FONT}`;
      ctx.fillText(moverText.slice(0, 90), M + 20, ry + 14);
      ry += 28;
    }

    // Summary text
    ctx.fillStyle = "#334155";
    ctx.font = `500 16px ${FONT}`;
    for (const ln of sumLines) {
      ctx.fillText(ln, M + 16, ry + 8);
      ry += 22;
    }
    ry += 10;

    // Active Tickets
    for (const t of activeTickets) {
      const stake = getStakeFn(t);
      const tLines = t.lines && t.lines > 1 ? t.lines : 1;
      const stakeLabel = tLines > 1 ? `${tLines}注×$${Math.round(stake / tLines)} = HK$${stake}` : `HK$${stake}`;
      const evStr = `${t.expected_ev >= 0 ? "+" : ""}${(t.expected_ev * 100).toFixed(1)}%`;

      const isIns = t.pool.includes("保險");
      const cleanPool = t.pool.replace(/^[^\u4e00-\u9fffA-Za-z]+/, "");
      ctx.fillStyle = isIns ? "#fef3c7" : "#ecfdf5";
      drawRoundedRect(ctx, M + 14, ry, 188, 28, 6);
      ctx.fill();
      ctx.fillStyle = isIns ? "#b45309" : "#047857";
      ctx.font = `800 14px ${FONT}`;
      ctx.fillText(cleanPool.slice(0, 14), M + 22, ry + 20);

      ctx.fillStyle = "#0f172a";
      ctx.font = `800 17px ${FONT}`;
      ctx.fillText(t.selection, M + 212, ry + 20);

      ctx.textAlign = "right";
      ctx.fillStyle = "#b45309";
      ctx.font = `800 16px ${MONO}`;
      ctx.fillText(stakeLabel, PW - M - 16, ry + 20);
      ctx.textAlign = "left";

      ctx.fillStyle = "#64748b";
      ctx.font = `500 14px ${FONT}`;
      ctx.fillText(`${t.rationale.slice(0, 62)}（信心：${t.confidence}｜EV ${evStr}）`, M + 212, ry + 39);
      ry += 46;
    }

    y += blockH + 14;
  }

  // Stamp footer & page numbers on all pages
  const nowStr = new Date().toLocaleString("zh-HK", { hour12: false });
  pages.forEach((canvas, idx) => {
    const pctx = canvas.getContext("2d");
    pctx.strokeStyle = "#e2e8f0";
    pctx.lineWidth = 1;
    pctx.beginPath();
    pctx.moveTo(M, PH - 46);
    pctx.lineTo(PW - M, PH - 46);
    pctx.stroke();

    pctx.fillStyle = "#64748b";
    pctx.font = `500 15px ${FONT}`;
    pctx.fillText(
      `⚠️ 本報告由 HKJC 賽馬模擬 App 生成（${nowStr}），模擬與期望值分析僅供參考，請理性投注。`,
      M,
      PH - 22
    );
    pctx.textAlign = "right";
    pctx.fillText(`第 ${idx + 1} / ${pages.length} 頁`, PW - M, PH - 22);
    pctx.textAlign = "left";
  });

  const blob = buildMultiPagePdfBlob(pages);
  const safeVenue = (meeting.venue || "HKJC").replace(/\s+/g, "");
  const fileName = `HKJC_投注建議_${meeting.date}_${safeVenue}.pdf`;

  // Mobile-friendly download / share trigger
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 4000);

  return { fileName, pageCount: pages.length, sizeBytes: blob.size };
}
