/**
 * 2D Cinematic Tactical Track Renderer for HKJC (Happy Valley & Sha Tin)
 * Features:
 * - Animated top-down/3/4 galloping horse silhouettes (coat colors, striding legs, bobbing neck, flowing tail)
 * - Jockey in silk jersey + helmet + crisp saddlecloth number
 * - Night-race stadium floodlights, grandstand, mowed turf, distance poles, turf kick particles
 * - Dynamic Finish-Sprint Close-Up Camera (smoothly zooms 2.35x onto the leading pack in final 350m)
 * - Picture-in-Picture mini track radar during close-up
 * - Photo-Finish shutter flash & Top-3 broadcast podium overlay at the wire
 */

const COAT_COLORS = [
  { body: "#6b3a1e", mane: "#231208" }, // Bay (棗)
  { body: "#8c4a22", mane: "#4a250d" }, // Chestnut (栗)
  { body: "#3f2414", mane: "#140b06" }, // Dark Bay / Brown (棕)
  { body: "#94a3b8", mane: "#475569" }, // Grey (灰)
  { body: "#5c2e16", mane: "#1c0e07" }, // Rich Bay
  { body: "#7c3f1c", mane: "#2b1509" }, // Copper Bay
  { body: "#2c1d15", mane: "#0d0907" }, // Black/Dark Brown
  { body: "#a1582a", mane: "#5e2f12" }, // Light Chestnut
];

function easeInOutCubic(x) {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export class TrackRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.sim = null;
    this.horseMeta = new Map();
    this.currentTime = 0;
    this.isPlaying = false;
    this.speed = 1.5;
    this.autoZoom = true;
    this.lastRafTs = null;
    this.rafId = null;
    this.highlightHorse = null;
    this.onFrameUpdate = null;
    this.onFinish = null;
    this._finishedNotified = false;
    this._trackPoints = [];
    this._particles = [];
    this._photoFlash = 0;
    this._crossedWire = false;

    // Smooth camera state
    this._camX = 0;
    this._camY = 0;
    this._camZoom = 1.0;

    this._setupResize();
  }

  _setupResize() {
    const resize = () => {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = parent.clientWidth;
      const h = Math.max(400, Math.min(520, Math.round(w * 0.6)));
      this.canvas.width = w * dpr;
      this.canvas.height = h * dpr;
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.w = w;
      this.h = h;
      this._camX = w * 0.5;
      this._camY = h * 0.5;
      this._buildTrackGeometry();
      this.render();
    };
    this._resizeHandler = resize;
    window.addEventListener("resize", resize);
    resize();
  }

  loadSimulation(simResult) {
    this.pause();
    this.sim = simResult;
    this.horseMeta.clear();
    for (const st of simResult.standings) {
      this.horseMeta.set(st.number, st);
    }
    this.currentTime = 0;
    this._finishedNotified = false;
    this._crossedWire = false;
    this._photoFlash = 0;
    this._particles = [];
    this._camZoom = 1.0;
    this._camX = (this.w || 760) * 0.5;
    this._camY = (this.h || 440) * 0.5;
    this._buildTrackGeometry();
    this.render();
    if (this.onFrameUpdate) {
      this.onFrameUpdate(this.getInterpolatedState(0));
    }
  }

  setHighlightHorse(num) {
    this.highlightHorse = num;
    if (!this.isPlaying) this.render();
  }

  setSpeed(mult) {
    this.speed = mult;
  }

  setAutoZoom(enabled) {
    this.autoZoom = enabled;
    if (!this.isPlaying) this.render();
  }

  play() {
    if (!this.sim) return;
    if (this.currentTime >= this.sim.replay_duration) {
      this.currentTime = 0;
      this._finishedNotified = false;
      this._crossedWire = false;
      this._photoFlash = 0;
      this._particles = [];
    }
    this.isPlaying = true;
    this.lastRafTs = null;

    const step = (ts) => {
      if (!this.isPlaying) return;
      if (this.lastRafTs === null) this.lastRafTs = ts;
      const dt = Math.min(0.06, (ts - this.lastRafTs) / 1000);
      this.lastRafTs = ts;

      // Dramatic slight slow-motion right before the wire when autoZoom is active
      const stateNow = this.getInterpolatedState(this.currentTime);
      const leaderProg = stateNow
        ? Math.max(...stateNow.horses.map((h) => h.progress))
        : 0;
      let effectiveSpeed = this.speed;
      if (this.autoZoom && leaderProg > 0.94 && leaderProg < 1.005) {
        effectiveSpeed *= 0.58;
      }

      this.currentTime += dt * effectiveSpeed;

      // Photo finish shutter flash when leader hits 1.0
      if (!this._crossedWire && leaderProg >= 1.0) {
        this._crossedWire = true;
        this._photoFlash = 1.0;
      }
      if (this._photoFlash > 0) {
        this._photoFlash = Math.max(0, this._photoFlash - dt * 2.6);
      }

      // Update turf kick particles
      this._updateParticles(dt);

      if (this.currentTime >= this.sim.replay_duration) {
        this.currentTime = this.sim.replay_duration;
        this.render();
        if (this.onFrameUpdate) {
          this.onFrameUpdate(this.getInterpolatedState(this.currentTime));
        }
        this.isPlaying = false;
        if (!this._finishedNotified && this.onFinish) {
          this._finishedNotified = true;
          this.onFinish();
        }
        return;
      }

      this.render();
      if (this.onFrameUpdate) {
        this.onFrameUpdate(this.getInterpolatedState(this.currentTime));
      }
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  pause() {
    this.isPlaying = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  reset() {
    this.pause();
    this.currentTime = 0;
    this._finishedNotified = false;
    this._crossedWire = false;
    this._photoFlash = 0;
    this._particles = [];
    this._camZoom = 1.0;
    this._camX = this.w * 0.5;
    this._camY = this.h * 0.5;
    this.render();
    if (this.onFrameUpdate && this.sim) {
      this.onFrameUpdate(this.getInterpolatedState(0));
    }
  }

  seek(fraction) {
    if (!this.sim) return;
    this.currentTime = Math.max(
      0,
      Math.min(this.sim.replay_duration, fraction * this.sim.replay_duration)
    );
    this._finishedNotified = this.currentTime >= this.sim.replay_duration;
    this._crossedWire = fraction > 0.98;
    this._photoFlash = 0;
    this.render();
    if (this.onFrameUpdate) {
      this.onFrameUpdate(this.getInterpolatedState(this.currentTime));
    }
  }

  _updateParticles(dt) {
    for (let i = this._particles.length - 1; i >= 0; i--) {
      const p = this._particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) this._particles.splice(i, 1);
    }
  }

  _spawnTurfKick(pos, isSprint) {
    if (this._particles.length > 160) return;
    if (Math.random() > (isSprint ? 0.55 : 0.28)) return;
    const spread = (Math.random() - 0.5) * 18;
    this._particles.push({
      x: pos.x - pos.tx * 9 + (Math.random() - 0.5) * 3,
      y: pos.y - pos.ty * 9 + (Math.random() - 0.5) * 3,
      vx: -pos.tx * (22 + Math.random() * 18) + pos.nx * spread,
      vy: -pos.ty * (22 + Math.random() * 18) + pos.ny * spread,
      r: isSprint ? 1.8 + Math.random() * 1.4 : 1.2 + Math.random() * 1.0,
      life: 0.28 + Math.random() * 0.22,
      maxLife: 0.5,
      color: Math.random() > 0.4 ? "#4ade80" : "#854d0e",
    });
  }

  _buildTrackGeometry() {
    const w = this.w || 760;
    const h = this.h || 440;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = Math.min(w * 0.39, 330);
    const ry = Math.min(h * 0.34, 160);
    const isHV = !this.sim || this.sim.venue === "跑馬地";

    const N = 360;
    const pts = [];
    let totalLen = 0;

    for (let i = 0; i <= N; i++) {
      const frac = i / N;
      const theta = Math.PI * 0.5 + 0.22 + frac * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const p = isHV ? 2.45 : 2.8;
      let sx = Math.sign(cosT) * Math.pow(Math.abs(cosT), 2 / p);
      let sy = Math.sign(sinT) * Math.pow(Math.abs(sinT), 2 / p);

      if (isHV) {
        if (sx > 0) sy *= 0.90 + 0.10 * (1 - sx);
        if (sy < 0) sx *= 1.03;
      }

      const x = cx + sx * rx;
      const y = cy + sy * ry;
      if (i > 0) totalLen += Math.hypot(x - pts[i - 1].x, y - pts[i - 1].y);
      pts.push({ x, y, s: totalLen });
    }

    for (let i = 0; i <= N; i++) {
      pts[i].u = pts[i].s / totalLen;
      const prev = pts[(i - 1 + N) % N];
      const next = pts[(i + 1) % N];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const tLen = Math.hypot(tx, ty) || 1;
      pts[i].nx = ty / tLen;
      pts[i].ny = -tx / tLen;
      pts[i].tx = tx / tLen;
      pts[i].ty = ty / tLen;
    }

    this._trackPoints = pts;
    this._trackWidth = Math.max(36, Math.min(54, h * 0.12));
  }

  _sampleTrack(u, lane = 0.5) {
    const wrapped = ((u % 1) + 1) % 1;
    const pts = this._trackPoints;
    const N = pts.length - 1;
    let lo = 0, hi = N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].u < wrapped) lo = mid + 1;
      else hi = mid;
    }
    const i1 = Math.min(N, lo);
    const i0 = Math.max(0, i1 - 1);
    const p0 = pts[i0];
    const p1 = pts[i1];
    const span = p1.u - p0.u || 1;
    const a = Math.max(0, Math.min(1, (wrapped - p0.u) / span));

    const x = p0.x + (p1.x - p0.x) * a;
    const y = p0.y + (p1.y - p0.y) * a;
    const nx = p0.nx + (p1.nx - p0.nx) * a;
    const ny = p0.ny + (p1.ny - p0.ny) * a;
    const tx = p0.tx + (p1.tx - p0.tx) * a;
    const ty = p0.ty + (p1.ty - p0.ty) * a;

    const offset = (lane - 0.5) * this._trackWidth;
    return { x: x + nx * offset, y: y + ny * offset, nx, ny, tx, ty };
  }

  _progressToLoopU(progress) {
    const dist = this.sim ? this.sim.distance : 1200;
    const lapLen = !this.sim || this.sim.venue === "跑馬地" ? 1420 : 1900;
    const raceLaps = dist / lapLen;
    return 1.0 - raceLaps * (1.0 - progress);
  }

  getInterpolatedState(t) {
    if (!this.sim || !this.sim.replay_frames.length) return null;
    const frames = this.sim.replay_frames;
    if (t <= frames[0].t) return frames[0];
    if (t >= frames[frames.length - 1].t) return frames[frames.length - 1];

    let lo = 0, hi = frames.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const f0 = frames[lo];
    const f1 = frames[hi];
    const span = f1.t - f0.t || 1;
    const alpha = Math.max(0, Math.min(1, (t - f0.t) / span));

    const map1 = new Map(f1.horses.map((h) => [h.number, h]));
    const horses = f0.horses.map((h0) => {
      const h1 = map1.get(h0.number) || h0;
      return {
        number: h0.number,
        progress: h0.progress + (h1.progress - h0.progress) * alpha,
        lane: h0.lane + (h1.lane - h0.lane) * alpha,
        speed: h0.speed + (h1.speed - h0.speed) * alpha,
        stamina: h0.stamina + (h1.stamina - h0.stamina) * alpha,
        rank: alpha < 0.5 ? h0.rank : h1.rank,
      };
    });

    const sorted = [...horses].sort((a, b) => b.progress - a.progress);
    sorted.forEach((h, i) => {
      h.rank = i + 1;
    });

    return {
      t,
      leader_dist: f0.leader_dist + (f1.leader_dist - f0.leader_dist) * alpha,
      horses,
      sorted,
    };
  }

  /**
   * Draw an animated galloping horse silhouette + jockey in silks + bold saddlecloth number!
   */
  _drawGallopingHorse(ctx, fh, pos, meta, zoomLevel) {
    const angle = Math.atan2(pos.ty, pos.tx);
    const isHighlight = this.highlightHorse === fh.number;
    const isLeader = fh.rank === 1;
    const coat = COAT_COLORS[(fh.number - 1) % COAT_COLORS.length];

    // Gallop stride cycle (faster when sprinting!)
    const isSprint = fh.progress > 0.72 && fh.progress < 1.01;
    const strideFreq = isSprint ? 24 : 18;
    const phase = this.isPlaying
      ? this.currentTime * strideFreq + fh.number * 1.7
      : fh.number * 1.1;
    const stride = Math.sin(phase);
    const strideCos = Math.cos(phase);

    // Base scale in world coordinates (looks crisp both at 1x overview and 2.4x close-up!)
    const scale = isHighlight ? 1.18 : 1.0;

    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    // 1. Speed wake / golden sprint aura behind horse in final 400m
    if (isSprint && this.isPlaying) {
      const grad = ctx.createLinearGradient(-26, 0, 2, 0);
      grad.addColorStop(0, "rgba(250, 204, 21, 0)");
      grad.addColorStop(
        1,
        isLeader ? "rgba(250, 204, 21, 0.55)" : "rgba(52, 211, 153, 0.32)"
      );
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-26, -4.5);
      ctx.lineTo(2, -2);
      ctx.lineTo(2, 2);
      ctx.lineTo(-26, 4.5);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Ground drop shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.beginPath();
    ctx.ellipse(-1, 3.2, 11.5, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // 3. Top-3 or Highlight ring around horse
    if (isHighlight || fh.rank <= 3) {
      ctx.strokeStyle = isHighlight
        ? "#38bdf8"
        : fh.rank === 1
        ? "#facc15"
        : fh.rank === 2
        ? "#e2e8f0"
        : "#d97706";
      ctx.lineWidth = isHighlight ? 1.8 : 1.1;
      ctx.beginPath();
      ctx.ellipse(0, 0, 15.5, 8.2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 4. Animated Galloping Legs (4 hooves reaching forward & back)
    ctx.strokeStyle = coat.mane;
    ctx.lineWidth = 2.0;
    ctx.lineCap = "round";
    // Front legs
    ctx.beginPath();
    ctx.moveTo(6, -2.5);
    ctx.lineTo(10.5 + stride * 3.8, -3.5 - strideCos * 1.1);
    ctx.moveTo(6, 2.5);
    ctx.lineTo(10.5 - stride * 3.8, 3.5 + strideCos * 1.1);
    // Hind legs
    ctx.moveTo(-6.5, -2.6);
    ctx.lineTo(-11.0 - stride * 3.6, -3.4 + strideCos * 1.0);
    ctx.moveTo(-6.5, 2.6);
    ctx.lineTo(-11.0 + stride * 3.6, 3.4 - strideCos * 1.0);
    ctx.stroke();

    // 5. Flowing Tail
    ctx.strokeStyle = coat.mane;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(-9.5, 0);
    ctx.quadraticCurveTo(-14, stride * 2.2, -16.5, -stride * 1.4);
    ctx.stroke();

    // 6. Horse Torso (sleek athletic thoroughbred body)
    ctx.fillStyle = coat.body;
    ctx.beginPath();
    ctx.ellipse(-0.5, 0, 10.2, 4.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // 7. Extended Neck & Head (bobbing slightly with stride)
    const headBob = stride * 0.9;
    ctx.fillStyle = coat.body;
    ctx.beginPath();
    ctx.moveTo(7.5, -2.3);
    ctx.lineTo(14.5 + headBob * 0.5, -1.7);
    ctx.lineTo(16.2 + headBob * 0.6, 0);
    ctx.lineTo(14.5 + headBob * 0.5, 1.7);
    ctx.lineTo(7.5, 2.3);
    ctx.closePath();
    ctx.fill();

    // Mane stripe along neck
    ctx.strokeStyle = coat.mane;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(7.2, 0);
    ctx.lineTo(13.5 + headBob * 0.5, 0);
    ctx.stroke();

    // Blinkers / white bridle noseband accent
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(14.4 + headBob * 0.5, 0, 1.0, 0, Math.PI * 2);
    ctx.fill();

    // 8. Saddlecloth (鞍布) in Silk Primary Color
    const pCol = meta ? meta.silk_primary : "#10b981";
    const sCol = meta ? meta.silk_secondary : "#facc15";
    ctx.fillStyle = pCol;
    ctx.beginPath();
    ctx.roundRect(-5.2, -4.1, 8.8, 8.2, 2);
    ctx.fill();
    ctx.strokeStyle = sCol;
    ctx.lineWidth = 1.0;
    ctx.stroke();

    // 9. Jockey crouched on top (shoulders + silk helmet)
    ctx.fillStyle = pCol;
    ctx.beginPath();
    ctx.ellipse(1.2, 0, 3.6, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
    // Jockey silk stripe
    ctx.strokeStyle = sCol;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-0.8, -2.1);
    ctx.lineTo(3.2, 2.1);
    ctx.stroke();
    // Helmet
    ctx.fillStyle = sCol;
    ctx.beginPath();
    ctx.arc(4.8, 0, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 0.6;
    ctx.stroke();

    ctx.restore();

    // 10. Crisp Upright Number Badge (always horizontal & readable!)
    ctx.save();
    const badgeR = zoomLevel > 1.5 ? 6.4 : 7.8;
    const bx = pos.x;
    const by = pos.y - (zoomLevel > 1.5 ? 11.5 : 13);

    // Mini stamina bar underneath horse in close-up
    if (zoomLevel > 1.35 || isHighlight) {
      const barW = 16;
      const barH = 2.6;
      const stamCol =
        fh.stamina > 0.55 ? "#22c55e" : fh.stamina > 0.28 ? "#f59e0b" : "#ef4444";
      ctx.fillStyle = "rgba(0,0,0,0.65)";
      ctx.fillRect(pos.x - barW / 2, pos.y + 8.5, barW, barH);
      ctx.fillStyle = stamCol;
      ctx.fillRect(pos.x - barW / 2, pos.y + 8.5, barW * Math.max(0.05, fh.stamina), barH);
    }

    // Number pill (colored by silk)
    ctx.beginPath();
    ctx.arc(bx, by, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = pCol;
    ctx.fill();
    ctx.strokeStyle = isLeader ? "#facc15" : sCol;
    ctx.lineWidth = isLeader ? 1.6 : 1.1;
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = `900 ${zoomLevel > 1.5 ? 8 : 9}px 'Inter', sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.9)";
    ctx.shadowBlur = 2;
    ctx.fillText(String(fh.number), bx, by + 0.4);
    ctx.shadowBlur = 0;

    // In Close-Up mode (zoom > 1.45), show horse Chinese name for Top 4 & highlighted horse!
    const showName =
      isHighlight ||
      (zoomLevel > 1.45 && fh.rank <= 4) ||
      (isLeader && fh.progress > 0.04);
    if (showName && meta) {
      const label = `${fh.number} ${meta.name_zh}`;
      const fontSize = zoomLevel > 1.5 ? 7.5 : 9.5;
      ctx.font = `700 ${fontSize}px 'Noto Sans TC', sans-serif`;
      const twText = ctx.measureText(label).width + 7;
      const pillH = fontSize + 4;
      const px = bx - twText / 2;
      const py = by - badgeR - pillH - 2;
      ctx.fillStyle = isHighlight
        ? "rgba(14, 165, 233, 0.92)"
        : isLeader
        ? "rgba(202, 138, 4, 0.92)"
        : "rgba(10, 20, 16, 0.86)";
      ctx.strokeStyle = isHighlight ? "#7dd3fc" : isLeader ? "#fef08a" : "rgba(255,255,255,0.3)";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.roundRect(px, py, twText, pillH, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, bx, py + pillH / 2 + 0.3);
    }

    ctx.restore();
  }

  _computeCamera(state) {
    const w = this.w;
    const h = this.h;
    if (!this.autoZoom || !this.sim || !state) {
      this._camZoom += (1.0 - this._camZoom) * 0.14;
      this._camX += (w * 0.5 - this._camX) * 0.14;
      this._camY += (h * 0.5 - this._camY) * 0.14;
      return { zoom: this._camZoom, x: this._camX, y: this._camY, isSprintCam: false };
    }

    const sorted = [...state.horses].sort((a, b) => b.progress - a.progress);
    const leader = sorted[0];
    const leaderProg = leader ? leader.progress : 0;

    // Trigger close-up zoom in the final 28% (home straight sprint!)
    let targetZoom = 1.0;
    let targetX = w * 0.5;
    let targetY = h * 0.5;
    let isSprintCam = false;

    if (leaderProg > 0.70) {
      isSprintCam = true;
      const ramp = Math.min(1, (leaderProg - 0.70) / 0.14);
      targetZoom = 1.0 + easeInOutCubic(ramp) * 1.45; // Smoothly zooms to 2.45x!

      // Focus slightly ahead of the top-3 battle centroid toward the finish line
      const topN = sorted.slice(0, Math.min(3, sorted.length));
      let avgX = 0;
      let avgY = 0;
      for (const hObj of topN) {
        const u = this._progressToLoopU(Math.min(1.01, hObj.progress));
        const p = this._sampleTrack(u, hObj.lane);
        avgX += p.x;
        avgY += p.y;
      }
      avgX /= topN.length;
      avgY /= topN.length;

      // Blend slightly toward the Finish Line as they approach the wire
      if (leaderProg > 0.90) {
        const finP = this._sampleTrack(0, 0.45);
        const finBlend = Math.min(1, (leaderProg - 0.90) / 0.10) * 0.45;
        avgX = avgX * (1 - finBlend) + finP.x * finBlend;
        avgY = avgY * (1 - finBlend) + finP.y * finBlend;
      }

      targetX = avgX;
      targetY = avgY;
    }

    // Smooth camera damping (instant if seeking/paused)
    const lerp = this.isPlaying ? 0.11 : 1.0;
    this._camZoom += (targetZoom - this._camZoom) * lerp;
    this._camX += (targetX - this._camX) * lerp;
    this._camY += (targetY - this._camY) * lerp;

    return { zoom: this._camZoom, x: this._camX, y: this._camY, isSprintCam };
  }

  _drawMiniRadar(ctx, state) {
    const rw = 138;
    const rh = 82;
    const rx = 14;
    const ry = 14;

    ctx.save();
    ctx.fillStyle = "rgba(6, 15, 11, 0.85)";
    ctx.strokeStyle = "rgba(250, 204, 21, 0.45)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, 8);
    ctx.fill();
    ctx.stroke();

    const scaleX = (rw - 24) / this.w;
    const scaleY = (rh - 18) / this.h;
    const sc = Math.min(scaleX, scaleY);
    const ox = rx + rw / 2 - (this.w * sc) / 2;
    const oy = ry + rh / 2 - (this.h * sc) / 2;

    // Mini track outline
    ctx.beginPath();
    this._trackPoints.forEach((p, i) => {
      const mx = ox + p.x * sc;
      const my = oy + p.y * sc;
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    });
    ctx.closePath();
    ctx.strokeStyle = "#15803d";
    ctx.lineWidth = 6;
    ctx.stroke();

    // Finish mark on radar
    const fp = this._sampleTrack(0, 0.5);
    ctx.fillStyle = "#facc15";
    ctx.fillRect(ox + fp.x * sc - 1.5, oy + fp.y * sc - 4, 3, 8);

    // Horse dots on radar
    for (const fh of state.horses) {
      const u = this._progressToLoopU(fh.progress);
      const p = this._sampleTrack(u, fh.lane);
      const meta = this.horseMeta.get(fh.number);
      ctx.beginPath();
      ctx.arc(ox + p.x * sc, oy + p.y * sc, fh.rank === 1 ? 3.2 : 2.1, 0, Math.PI * 2);
      ctx.fillStyle = fh.rank === 1 ? "#facc15" : meta ? meta.silk_primary : "#34d399";
      ctx.fill();
    }

    ctx.fillStyle = "rgba(250, 204, 21, 0.9)";
    ctx.font = "700 9px 'Noto Sans TC', sans-serif";
    ctx.fillText("全場雷達", rx + 8, ry + 13);
    ctx.restore();
  }

  _drawBroadcastOverlays(ctx, state, cam) {
    const w = this.w;
    const h = this.h;
    if (!this.sim || !state) return;

    const leaderProg = Math.max(...state.horses.map((fh) => fh.progress));
    const remDist = Math.max(0, Math.round(this.sim.distance - state.leader_dist));
    const isFinished = state.t >= this.sim.replay_duration - 0.05;

    // 1. Exciting Sprint Vignette + Live Broadcast Banner during Close-Up
    if (cam.zoom > 1.2) {
      const vig = ctx.createRadialGradient(w / 2, h / 2, h * 0.25, w / 2, h / 2, w * 0.65);
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.48)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      // Picture-in-Picture radar
      this._drawMiniRadar(ctx, state);

      // Top-right broadcast telemetry pill
      const mins = Math.floor(state.t / 60);
      const secs = (state.t % 60).toFixed(2).padStart(5, "0");
      ctx.save();
      ctx.fillStyle = "rgba(6, 15, 11, 0.88)";
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(w - 210, 14, 196, 52, 9);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isFinished ? "#facc15" : "#ef4444";
      ctx.font = "800 11px 'Noto Sans TC', sans-serif";
      ctx.fillText(
        isFinished ? "📸 終點衝線 PHOTO FINISH" : `🔥 終點衝刺特寫 · 餘 ${remDist}m`,
        w - 198,
        32
      );
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 17px 'JetBrains Mono', monospace";
      ctx.fillText(`${mins}:${secs}`, w - 198, 55);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 10px 'Noto Sans TC', sans-serif";
      ctx.fillText(`R${this.sim.race_no} ${this.sim.distance}m`, w - 102, 54);
      ctx.restore();
    }

    // 2. Photo-Finish Camera Shutter Flash
    if (this._photoFlash > 0.01) {
      ctx.fillStyle = `rgba(255, 255, 255, ${this._photoFlash * 0.65})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 3. Finish Podium Banner when race ends
    if (isFinished && this.sim.replay_finish.length >= 3) {
      const top3 = this.sim.replay_finish.slice(0, 3);
      const bw = Math.min(w - 28, 430);
      const bh = 66;
      const bx = (w - bw) / 2;
      const by = h - bh - 14;

      ctx.save();
      ctx.fillStyle = "rgba(6, 18, 13, 0.92)";
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#facc15";
      ctx.font = "800 11px 'Noto Sans TC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🏆 模擬終點影相賽果 (頭馬 / 亞軍 / 季軍)", w / 2, by + 18);

      const medals = ["🥇", "🥈", "🥉"];
      const colW = bw / 3;
      top3.forEach((f, idx) => {
        const cx = bx + colW * idx + colW / 2;
        ctx.fillStyle = idx === 0 ? "#fef08a" : "#e2e8f0";
        ctx.font = "700 12px 'Noto Sans TC', sans-serif";
        ctx.fillText(`${medals[idx]} ${f.number}號 ${f.name_zh}`, cx, by + 39);
        ctx.fillStyle = "#94a3b8";
        ctx.font = "500 10px 'JetBrains Mono', monospace";
        ctx.fillText(idx === 0 ? f.finish_time : f.margin, cx, by + 55);
      });
      ctx.restore();
    }
  }

  render() {
    const ctx = this.ctx;
    if (!ctx || !this._trackPoints.length) return;
    const w = this.w;
    const h = this.h;
    const state = this.getInterpolatedState(this.currentTime);
    const cam = this._computeCamera(state);

    // 1. Night-race stadium background
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.5, 40, w * 0.5, h * 0.5, w * 0.72);
    bg.addColorStop(0, "#0e271e");
    bg.addColorStop(0.65, "#081410");
    bg.addColorStop(1, "#040a08");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Apply cinematic camera transform
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    // Subtle stadium floodlight cones at corners
    const corners = [
      [w * 0.12, h * 0.12],
      [w * 0.88, h * 0.12],
      [w * 0.12, h * 0.88],
      [w * 0.88, h * 0.88],
    ];
    for (const [lx, ly] of corners) {
      const lg = ctx.createRadialGradient(lx, ly, 4, lx, ly, 160);
      lg.addColorStop(0, "rgba(254, 249, 195, 0.10)");
      lg.addColorStop(1, "rgba(254, 249, 195, 0)");
      ctx.fillStyle = lg;
      ctx.fillRect(lx - 160, ly - 160, 320, 320);
    }

    const pts = this._trackPoints;
    const tw = this._trackWidth;

    // 2. Outer track apron & shadow
    ctx.save();
    ctx.beginPath();
    pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.lineWidth = tw + 22;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.58)";
    ctx.stroke();

    // Lush two-tone HKJC turf bands
    ctx.lineWidth = tw + 4;
    ctx.strokeStyle = "#14532d";
    ctx.stroke();

    ctx.lineWidth = tw - 2;
    ctx.strokeStyle = "#15803d";
    ctx.stroke();

    // Inner turf mowing stripe
    ctx.lineWidth = tw * 0.48;
    ctx.strokeStyle = "rgba(34, 197, 94, 0.16)";
    ctx.stroke();

    // Dashed mid-track guide
    ctx.save();
    ctx.setLineDash([7, 9]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.stroke();
    ctx.restore();

    // Inner & Outer Running Rails
    const drawRail = (laneVal, color, width) => {
      ctx.beginPath();
      for (let i = 0; i <= 180; i++) {
        const s = this._sampleTrack(i / 180, laneVal);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      }
      ctx.closePath();
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    drawRail(0.0, "#f1f5f9", 2.4);
    drawRail(1.0, "rgba(226,232,240,0.48)", 1.5);
    ctx.restore();

    // 3. Distance Poles & Grandstand accent near Finish Line
    const dist = this.sim ? this.sim.distance : 1200;
    const poles = [200, 400, 800, 1200].filter((d) => d < dist);
    for (const rem of poles) {
      const prog = (dist - rem) / dist;
      const u = this._progressToLoopU(prog);
      const pIn = this._sampleTrack(u, 0.0);
      const pOut = this._sampleTrack(u, 1.0);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pIn.x, pIn.y);
      ctx.lineTo(pOut.x, pOut.y);
      ctx.strokeStyle =
        rem <= 400 ? "rgba(250, 204, 21, 0.55)" : "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = rem === 400 ? 1.8 : 1;
      ctx.setLineDash([4, 4]);
      ctx.stroke();

      const lbl = this._sampleTrack(u, 1.32);
      ctx.fillStyle = rem <= 400 ? "#facc15" : "rgba(203, 213, 225, 0.65)";
      ctx.font = "700 9.5px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${rem}m`, lbl.x, lbl.y);
      ctx.restore();
    }

    // Starting Gate
    const startU = this._progressToLoopU(0);
    const sIn = this._sampleTrack(startU, -0.04);
    const sOut = this._sampleTrack(startU, 1.04);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(sIn.x, sIn.y);
    ctx.lineTo(sOut.x, sOut.y);
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 3.2;
    ctx.stroke();
    const sLbl = this._sampleTrack(startU, 1.38);
    ctx.fillStyle = "#38bdf8";
    ctx.font = "700 10px 'Noto Sans TC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("起步閘廂", sLbl.x, sLbl.y);
    ctx.restore();

    // Checkered Finish Line & Red/Gold Winning Post
    const fIn = this._sampleTrack(0, -0.06);
    const fOut = this._sampleTrack(0, 1.06);
    ctx.save();
    // Draw checkered squares across track width
    const segs = 10;
    for (let i = 0; i < segs; i++) {
      const a0 = i / segs;
      const a1 = (i + 1) / segs;
      ctx.beginPath();
      ctx.moveTo(fIn.x + (fOut.x - fIn.x) * a0, fIn.y + (fOut.y - fIn.y) * a0);
      ctx.lineTo(fIn.x + (fOut.x - fIn.x) * a1, fIn.y + (fOut.y - fIn.y) * a1);
      ctx.strokeStyle = i % 2 === 0 ? "#ffffff" : "#ef4444";
      ctx.lineWidth = 4.2;
      ctx.stroke();
    }
    // Winning Post Marker
    ctx.beginPath();
    ctx.arc(fIn.x - fIn.nx * 7, fIn.y - fIn.ny * 7, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#ef4444";
    ctx.fill();
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 1.8;
    ctx.stroke();

    const fLbl = this._sampleTrack(0, 1.38);
    ctx.fillStyle = "#facc15";
    ctx.font = "800 10.5px 'Noto Sans TC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("🏁 終點 FINISH", fLbl.x, fLbl.y);
    ctx.restore();

    // 4. Infield Stadium HUD (shown clearly when not zoomed in)
    if (cam.zoom < 1.35) {
      const cx = w * 0.5;
      const cy = h * 0.5;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - (cam.zoom - 1.0) * 3);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (this.sim) {
        ctx.fillStyle = "rgba(250, 204, 21, 0.92)";
        ctx.font = "700 13px 'Noto Sans TC', sans-serif";
        ctx.fillText(
          `${this.sim.venue} · 第 ${this.sim.race_no} 場 ${this.sim.race_name_zh}`,
          cx,
          cy - 34
        );
        ctx.fillStyle = "rgba(148, 163, 184, 0.85)";
        ctx.font = "500 11px 'Noto Sans TC', sans-serif";
        ctx.fillText(
          `${this.sim.race_class} · ${this.sim.distance}米 · ${this.sim.going} · 步速：${this.sim.pace_forecast}`,
          cx,
          cy - 15
        );

        const tVal = state ? state.t : 0;
        const mins = Math.floor(tVal / 60);
        const secs = (tVal % 60).toFixed(2).padStart(5, "0");
        ctx.fillStyle = "#f8fafc";
        ctx.font = "700 26px 'JetBrains Mono', Consolas, monospace";
        ctx.fillText(`${mins}:${secs}`, cx, cy + 14);

        const remDist = state
          ? Math.max(0, Math.round(this.sim.distance - state.leader_dist))
          : this.sim.distance;
        ctx.fillStyle = remDist === 0 ? "#fbbf24" : "#34d399";
        ctx.font = "600 12px 'Noto Sans TC', sans-serif";
        ctx.fillText(
          remDist === 0 ? "🏁 衝線完成！" : `距離終點 ${remDist} 米`,
          cx,
          cy + 38
        );
      }
      ctx.restore();
    }

    // 5. Render Turf Kick Particles
    for (const p of this._particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife) * 0.75;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 6. Render Animated Galloping Horses (back-to-front so leaders draw on top)
    if (state) {
      const drawOrder = [...state.horses].sort((a, b) => a.progress - b.progress);
      for (const fh of drawOrder) {
        const meta = this.horseMeta.get(fh.number);
        const u = this._progressToLoopU(fh.progress);
        const pos = this._sampleTrack(u, fh.lane);
        if (this.isPlaying && fh.progress > 0.01 && fh.progress < 1.02) {
          this._spawnTurfKick(pos, fh.progress > 0.72);
        }
        this._drawGallopingHorse(ctx, fh, pos, meta, cam.zoom);
      }
    }

    ctx.restore(); // End camera transform

    // 7. Screen-space Broadcast Overlays (PiP Radar, Sprint Telemetry, Photo Flash, Top-3 Podium)
    this._drawBroadcastOverlays(ctx, state, cam);
  }
}
