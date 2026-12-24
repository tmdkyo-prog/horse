/**
 * 2.5D 45-Degree Perspective Plush Racing Horse Simulator & HKJC TV Finish-Line Close-Up Renderer
 * Features:
 * - Adorable SK Japan style chibi plush thoroughbred dolls (plump head, button eyes, stitched muzzle,
 *   fluffy mane/tail, silver bridle bit rings or plush hoods/blinkers matching real HKJC gear,
 *   bold numbered saddlecloths, and red-gold fringed champion sash for the race leader!)
 * - True 45-degree perspective stadium view with upright 3D rails, distance poles, starting gate,
 *   grandstand, mowed turf / All Weather dirt track, and depth-scaled plush horses
 * - Authentic HKJC TV Broadcast Side-View Finish-Line Close-Up (final 28% sprint):
 *   yellow-orange marigold flowerbed arch, white race banners, vertical white photo-finish wire,
 *   large right-to-left sprinting plush dolls sorted by lane depth, slow-mo wire finish,
 *   camera flash, PiP mini-radar, and Top-3 broadcast podium!
 */

const PLUSH_COATS = [
  { body: "#8d4925", dark: "#5c2b12", light: "#b5693d", snout: "#c9855a", mane: "#1c1310" }, // Warm Bay (經典棗色)
  { body: "#a65628", dark: "#6e3312", light: "#cb7a46", snout: "#d99a6c", mane: "#3d1d0c" }, // Chestnut (栗色)
  { body: "#59321c", dark: "#361c0e", light: "#7d4b2d", snout: "#9c6b4b", mane: "#120c09" }, // Dark Bay (深棗)
  { body: "#9aa3b2", dark: "#647082", light: "#cbd5e1", snout: "#e2e8f0", mane: "#334155" }, // Dapple Grey (灰馬)
  { body: "#7a3e1d", dark: "#4b230e", light: "#a15c34", snout: "#be7d54", mane: "#18100c" }, // Rich Bay
  { body: "#352620", dark: "#1b1310", light: "#574137", snout: "#735a4e", mane: "#0d0908" }, // Black/Dark Brown (黑棕)
  { body: "#b86b35", dark: "#7d431b", light: "#d68d56", snout: "#e5ae80", mane: "#4a250d" }, // Golden Chestnut
  { body: "#6b381b", dark: "#42200d", light: "#8f522e", snout: "#b0744e", mane: "#1a110d" }, // Mahogany Bay
];

const BRIDLE_COLORS = [
  "#18181b", "#0d9488", "#dc2626", "#2563eb", "#7c3aed",
  "#d97706", "#059669", "#db2777", "#0284c7", "#ea580c",
  "#4f46e5", "#15803d", "#b91c1c", "#0f172a",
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
    this._closeUpBlend = 0;

    this._setupResize();
  }

  _setupResize() {
    const resize = () => {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(300, parent.clientWidth);
      const h = Math.max(360, Math.min(480, Math.round(w * 0.62)));
      this.canvas.width = w * dpr;
      this.canvas.height = h * dpr;
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.w = w;
      this.h = h;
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
    this._closeUpBlend = 0;
    this._particles = [];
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
      this._closeUpBlend = 0;
      this._particles = [];
    }
    this.isPlaying = true;
    this.lastRafTs = null;

    const step = (ts) => {
      if (!this.isPlaying) return;
      if (this.lastRafTs === null) this.lastRafTs = ts;
      const dt = Math.min(0.06, (ts - this.lastRafTs) / 1000);
      this.lastRafTs = ts;

      const stateNow = this.getInterpolatedState(this.currentTime);
      const leaderProg = stateNow
        ? Math.max(...stateNow.horses.map((h) => h.progress))
        : 0;

      // Dramatic broadcast slow-motion right across the finish wire!
      let effectiveSpeed = this.speed;
      if (this.autoZoom && leaderProg > 0.935 && leaderProg < 1.008) {
        effectiveSpeed *= 0.48;
      }

      this.currentTime += dt * effectiveSpeed;

      if (!this._crossedWire && leaderProg >= 1.0) {
        this._crossedWire = true;
        this._photoFlash = 1.0;
      }
      if (this._photoFlash > 0) {
        this._photoFlash = Math.max(0, this._photoFlash - dt * 2.5);
      }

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
    this._closeUpBlend = 0;
    this._particles = [];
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

  _isAwt() {
    return Boolean(this.sim && this.sim.surface && this.sim.surface.includes("全天候"));
  }

  _updateParticles(dt) {
    for (let i = this._particles.length - 1; i >= 0; i--) {
      const p = this._particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 45 * dt; // subtle gravity arc for kicked grass/dirt!
      p.life -= dt;
      if (p.life <= 0) this._particles.splice(i, 1);
    }
  }

  _spawnKickParticle(x, y, dirX, isSprint, scale = 1.0) {
    if (this._particles.length > 140) return;
    if (Math.random() > (isSprint ? 0.55 : 0.25)) return;
    const awt = this._isAwt();
    this._particles.push({
      x: x + dirX * 12 * scale + (Math.random() - 0.5) * 4,
      y: y + 8 * scale + (Math.random() - 0.5) * 3,
      vx: dirX * (28 + Math.random() * 28) * scale,
      vy: -(16 + Math.random() * 26) * scale,
      r: (isSprint ? 2.2 : 1.5) * scale,
      life: 0.28 + Math.random() * 0.2,
      maxLife: 0.48,
      color: awt
        ? Math.random() > 0.4 ? "#d6a56e" : "#8c5f38"
        : Math.random() > 0.35 ? "#4ade80" : "#713f12",
    });
  }

  /**
   * Project normalized 2D oval coordinates (wx, wy) onto a 45-degree 3D-tilted broadcast plane!
   * wy = -1 is far back straight (smaller perspective), wy = +1 is near home straight (closer & larger).
   */
  _project45(wx, wy) {
    const w = this.w || 760;
    const h = this.h || 420;
    const cx = w * 0.5;
    const cy = h * 0.57;
    const depth = (wy + 1) * 0.5; // 0 = far back, 1 = near front
    const persp = 0.72 + depth * 0.36; // 45-degree trapezoidal foreshortening!
    const rx = Math.min(w * 0.41, 340);
    const ry = Math.min(h * 0.28, 130);
    const x = cx + wx * rx * persp;
    const y = cy + wy * ry * (0.88 + depth * 0.14);
    return { x, y, persp, depth };
  }

  _buildTrackGeometry() {
    const isHV = !this.sim || this.sim.venue === "跑馬地";
    const N = 360;
    const pts = [];
    let totalLen = 0;

    for (let i = 0; i <= N; i++) {
      const frac = i / N;
      // Start at bottom-left-center (Finish Line on near home straight) going clockwise (right-to-left on front straight!)
      const theta = Math.PI * 0.5 + 0.16 + frac * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const p = isHV ? 2.5 : 2.9;
      let wx = Math.sign(cosT) * Math.pow(Math.abs(cosT), 2 / p);
      let wy = Math.sign(sinT) * Math.pow(Math.abs(sinT), 2 / p);

      if (isHV) {
        if (wx > 0) wy *= 0.90 + 0.10 * (1 - wx);
        if (wy < 0) wx *= 1.03;
      }

      const proj = this._project45(wx, wy);
      if (i > 0) totalLen += Math.hypot(wx - pts[i - 1].wx, wy - pts[i - 1].wy);
      pts.push({ wx, wy, x: proj.x, y: proj.y, persp: proj.persp, depth: proj.depth, s: totalLen });
    }

    for (let i = 0; i <= N; i++) {
      pts[i].u = pts[i].s / (totalLen || 1);
      const prev = pts[(i - 1 + N) % N];
      const next = pts[(i + 1) % N];
      const dtx = next.wx - prev.wx;
      const dty = next.wy - prev.wy;
      const len = Math.hypot(dtx, dty) || 1;
      // Outward normal in world coords (lane 0 = inner rail, lane 1 = outer rail)
      pts[i].twx = dtx / len;
      pts[i].twy = dty / len;
      pts[i].nwx = dty / len;
      pts[i].nwy = -dtx / len;
    }

    this._trackPoints = pts;
    this._trackHalfW = 0.175; // world-space track width
  }

  _sampleTrack45(u, lane = 0.5) {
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

    const wx = p0.wx + (p1.wx - p0.wx) * a;
    const wy = p0.wy + (p1.wy - p0.wy) * a;
    const nwx = p0.nwx + (p1.nwx - p0.nwx) * a;
    const nwy = p0.nwy + (p1.nwy - p0.nwy) * a;
    const twx = p0.twx + (p1.twx - p0.twx) * a;
    const twy = p0.twy + (p1.twy - p0.twy) * a;

    const offset = (lane - 0.5) * this._trackHalfW * 2;
    const lx = wx + nwx * offset;
    const ly = wy + nwy * offset;
    const proj = this._project45(lx, ly);
    return { x: proj.x, y: proj.y, persp: proj.persp, depth: proj.depth, twx, twy, wx: lx, wy: ly };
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
   * Draw an adorable SK Japan style Chibi Plush Racing Horse Doll (賽馬公仔) in 3/4 side view!
   * Default drawing faces LEFT (running right-to-left across the finish wire).
   * Automatically mirrors cleanly when facing right on the back straight.
   */
  _drawPlushHorse(ctx, x, y, scale, facingLeft, fh, meta, isSprint, isCloseUp) {
    const coat = PLUSH_COATS[(fh.number - 1) % PLUSH_COATS.length];
    const pCol = meta ? meta.silk_primary : "#1e3a8a";
    const sCol = meta ? meta.silk_secondary : "#facc15";
    const bridleCol = BRIDLE_COLORS[(fh.number - 1) % BRIDLE_COLORS.length];
    const gearStr = String(meta?.gear || "");
    const hasHood = /\b(?:B|H|CP|V|PC)/.test(gearStr) || fh.number % 4 === 2;
    const isHighlight = this.highlightHorse === fh.number;
    const isLeader = fh.rank === 1;

    // Bouncy plush gallop animation
    const freq = isSprint ? 22 : 16;
    const phase = this.isPlaying
      ? this.currentTime * freq + fh.number * 1.9
      : fh.number * 0.9;
    const stride = Math.sin(phase);
    const bounce = Math.abs(Math.cos(phase)) * (this.isPlaying ? 3.2 : 0);
    const tilt = this.isPlaying ? stride * 0.085 : 0;

    ctx.save();
    ctx.translate(x, y);

    // 1. Ground shadow (stays flat on turf while doll bounces!)
    ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
    ctx.beginPath();
    ctx.ellipse(0, 14 * scale, 22 * scale, 6.2 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Highlight / Leader ground ring
    if (isHighlight || (isLeader && !isCloseUp)) {
      ctx.strokeStyle = isHighlight ? "#38bdf8" : "#facc15";
      ctx.lineWidth = isHighlight ? 2.2 : 1.4;
      ctx.beginPath();
      ctx.ellipse(0, 14 * scale, 25 * scale, 8 * scale, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Apply bounce, scale & horizontal flip
    ctx.translate(0, -bounce * scale);
    ctx.scale((facingLeft ? 1 : -1) * scale, scale);
    ctx.rotate(tilt);

    // 2. Golden sprint speed wake behind plush horse in close-up
    if (isSprint && this.isPlaying) {
      const wg = ctx.createLinearGradient(16, 0, 46, 0);
      wg.addColorStop(0, isLeader ? "rgba(250, 204, 21, 0.45)" : "rgba(255, 255, 255, 0.25)");
      wg.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.moveTo(16, -7);
      ctx.lineTo(46, -11);
      ctx.lineTo(46, 9);
      ctx.lineTo(16, 7);
      ctx.closePath();
      ctx.fill();
    }

    // Helper for cute stubby plush leg with black hoof
    const drawPlushLeg = (lx, ly, angle, darkShade) => {
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(angle);
      ctx.fillStyle = darkShade ? coat.dark : coat.body;
      ctx.beginPath();
      ctx.roundRect(-4.2, -1, 8.4, 13, 4);
      ctx.fill();
      // Cute rounded black felt hoof
      ctx.fillStyle = "#18181b";
      ctx.beginPath();
      ctx.roundRect(-4.4, 8.5, 8.8, 4.8, 3);
      ctx.fill();
      ctx.restore();
    };

    // 3. Far-side stubby plush legs
    drawPlushLeg(-5, 4, -stride * 0.55 - 0.15, true);
    drawPlushLeg(13, 4, stride * 0.55 + 0.15, true);

    // 4. Fluffy plush tail (bouncing on rump)
    ctx.save();
    ctx.translate(21, -2);
    ctx.rotate(-0.35 + stride * 0.22);
    ctx.fillStyle = coat.mane;
    ctx.beginPath();
    ctx.ellipse(5, 1, 7.5, 4.2, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 5. Plump rounded plush body (soft radial felt gradient)
    const bodyGrad = ctx.createRadialGradient(3, -5, 3, 5, 0, 22);
    bodyGrad.addColorStop(0, coat.light);
    bodyGrad.addColorStop(0.65, coat.body);
    bodyGrad.addColorStop(1, coat.dark);
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.roundRect(-13, -12, 35, 21, 10.5);
    ctx.fill();
    ctx.strokeStyle = "rgba(25, 12, 5, 0.35)";
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // 6. Plush Saddlecloth (馬鞍布) in Silk Color + Crisp Large White Number (like Photo 1!)
    ctx.fillStyle = pCol;
    ctx.beginPath();
    ctx.roundRect(-1, -12.6, 18.5, 16.5, 4);
    ctx.fill();
    ctx.strokeStyle = sCol;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Saddlecloth number (always un-mirrored so digits read cleanly left-to-right!)
    ctx.save();
    ctx.translate(8.4, -3.5);
    if (!facingLeft) ctx.scale(-1, 1);
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 10.5px 'Inter', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.75)";
    ctx.shadowBlur = 2;
    ctx.fillText(String(fh.number), 0, 0);
    ctx.shadowBlur = 0;
    ctx.restore();

    // 7. Champion Red-Gold Fringed Sash (like Photo 1 "安田記念" ribbon!) for Leader or Highlighted horse!
    if (isLeader || isHighlight) {
      ctx.fillStyle = isHighlight && !isLeader ? "#0284c7" : "#b91c1c";
      ctx.beginPath();
      ctx.roundRect(-6.8, -12.2, 6.2, 18.5, 2);
      ctx.fill();
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 1.1;
      ctx.stroke();
      // Gold fringe tassel at bottom of sash
      ctx.fillStyle = "#facc15";
      ctx.fillRect(-6.8, 5.8, 6.2, 3.2);
    }

    // 8. Near-side stubby plush legs
    drawPlushLeg(-8, 5, stride * 0.62 + 0.1, false);
    drawPlushLeg(10, 5, -stride * 0.62 - 0.1, false);

    // 9. OVERSIZED CUTE SK-JAPAN CHIBI PLUSH HEAD!
    ctx.save();
    ctx.translate(-12, -10);
    ctx.rotate(stride * 0.06);

    // Fluffy spiky plush mane tuft behind ears
    ctx.fillStyle = coat.mane;
    ctx.beginPath();
    ctx.ellipse(6.5, -9.5, 7.5, 4.8, 0.35, 0, Math.PI * 2);
    ctx.fill();

    // Far ear
    ctx.fillStyle = coat.dark;
    ctx.beginPath();
    ctx.moveTo(-2, -11);
    ctx.lineTo(-4.5, -18.5);
    ctx.lineTo(2.5, -13);
    ctx.closePath();
    ctx.fill();

    // Main plump chibi plush head oval
    const headGrad = ctx.createRadialGradient(-6, -4, 2, -4, -1, 16);
    headGrad.addColorStop(0, coat.light);
    headGrad.addColorStop(0.7, coat.body);
    headGrad.addColorStop(1, coat.dark);
    ctx.fillStyle = headGrad;
    ctx.beginPath();
    ctx.ellipse(-4.5, -2, 13.5, 11.2, -0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(25, 12, 5, 0.35)";
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Plump soft muzzle snout
    ctx.fillStyle = coat.snout;
    ctx.beginPath();
    ctx.ellipse(-13.8, 2.2, 6.8, 6.0, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // Subtle plush vertical seam + cute stitched nostrils
    ctx.strokeStyle = "rgba(60, 28, 12, 0.45)";
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-10.5, -7);
    ctx.quadraticCurveTo(-13, -1, -13.5, 3);
    ctx.stroke();

    ctx.fillStyle = "#26150d";
    ctx.beginPath();
    ctx.ellipse(-16.8, 2.2, 1.0, 1.8, -0.2, 0, Math.PI * 2);
    ctx.ellipse(-13.6, 3.0, 0.9, 1.6, -0.1, 0, Math.PI * 2);
    ctx.fill();

    // White diamond forehead blaze (like Photo 1!)
    if (!hasHood) {
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.moveTo(-10.2, -9.2);
      ctx.lineTo(-8.2, -6.5);
      ctx.lineTo(-10.6, -4.4);
      ctx.lineTo(-12.0, -7.0);
      ctx.closePath();
      ctx.fill();
    }

    if (hasHood) {
      // Cute Plush Racing Hood / Blinkers (like the Blue & Black hooded dolls in Photo 1!)
      ctx.fillStyle = pCol;
      ctx.beginPath();
      ctx.ellipse(-2.2, -3.4, 11.2, 9.8, -0.2, -Math.PI * 0.75, Math.PI * 0.55);
      ctx.closePath();
      ctx.fill();
      // White decorative hood trim strap
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-8.5, -10.5);
      ctx.lineTo(3.5, -6.5);
      ctx.stroke();
      // Cute white-rimmed blinkers eye ring
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.arc(-6.2, -1.8, 4.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = coat.body;
      ctx.beginPath();
      ctx.arc(-6.2, -1.8, 2.9, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Classic Plush Bridle Straps + Metallic Silver Cheek Bit Ring (like Photo 1!)
      ctx.strokeStyle = bridleCol;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-11.2, -9.8);
      ctx.lineTo(3.5, -4.8);
      ctx.moveTo(2.0, -5.2);
      ctx.lineTo(-9.5, 4.5);
      ctx.stroke();

      // Shiny metallic silver cheek bit ring (O)
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(-9.8, 4.8, 2.7, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Glossy Black Button Eye + Specular Highlight Dot!
    ctx.fillStyle = "#09090b";
    ctx.beginPath();
    ctx.arc(-6.2, -1.8, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(-6.9, -2.5, 0.75, 0, Math.PI * 2);
    ctx.fill();

    // Near cute felt ear
    ctx.fillStyle = hasHood ? pCol : coat.body;
    ctx.beginPath();
    ctx.moveTo(1.5, -9.5);
    ctx.lineTo(4.2, -17.8);
    ctx.lineTo(7.8, -9.8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = hasHood ? "#f8fafc" : coat.snout;
    ctx.beginPath();
    ctx.moveTo(3.0, -10.5);
    ctx.lineTo(4.4, -15.2);
    ctx.lineTo(6.2, -10.6);
    ctx.closePath();
    ctx.fill();

    ctx.restore(); // end head
    ctx.restore(); // end plush doll

    // 10. Crisp Name / Number Label Tag (shown cleanly for Top 4 in close-up, Leader, or Highlighted!)
    const showLabel =
      isHighlight ||
      (isCloseUp && fh.rank <= 4) ||
      (!isCloseUp && (isLeader || fh.rank <= 2));
    if (showLabel && meta) {
      ctx.save();
      const fontSize = isCloseUp ? 10.5 : 9;
      ctx.font = `800 ${fontSize}px 'Noto Sans TC', sans-serif`;
      const label = `${fh.number}號 ${meta.name_zh}`;
      const tw = ctx.measureText(label).width + 10;
      const th = fontSize + 6;
      const lx = x - tw / 2;
      const ly = y - (isCloseUp ? 36 * scale : 28 * scale) - th;

      ctx.fillStyle = isHighlight
        ? "rgba(2, 132, 199, 0.92)"
        : isLeader
        ? "rgba(180, 83, 9, 0.92)"
        : "rgba(6, 18, 13, 0.84)";
      ctx.strokeStyle = isHighlight ? "#7dd3fc" : isLeader ? "#fde047" : "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, th, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, ly + th / 2 + 0.5);
      ctx.restore();
    }
  }

  /**
   * Draw the 45-degree tilted 3D stadium & oval racecourse overview!
   */
  _renderOverview45(ctx, state) {
    const w = this.w;
    const h = this.h;
    const awt = this._isAwt();

    // 1. Stadium sky/atmosphere gradient (twilight/daytime grandstand depth!)
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#0b1f18");
    sky.addColorStop(0.28, "#102d22");
    sky.addColorStop(0.6, "#091a13");
    sky.addColorStop(1, "#050d0a");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Distant Grandstand Silhouette & Stadium Floodlights at top (gives instant 45° depth!)
    ctx.save();
    ctx.fillStyle = "rgba(15, 38, 30, 0.9)";
    ctx.beginPath();
    ctx.moveTo(w * 0.14, h * 0.22);
    ctx.lineTo(w * 0.22, h * 0.10);
    ctx.lineTo(w * 0.78, h * 0.10);
    ctx.lineTo(w * 0.86, h * 0.22);
    ctx.closePath();
    ctx.fill();
    // Glowing grandstand roof lights
    ctx.fillStyle = "rgba(254, 240, 138, 0.22)";
    ctx.fillRect(w * 0.22, h * 0.10, w * 0.56, 4);
    for (let i = 0; i < 4; i++) {
      const fx = w * (0.20 + i * 0.20);
      const lg = ctx.createRadialGradient(fx, h * 0.09, 2, fx, h * 0.12, 95);
      lg.addColorStop(0, "rgba(254, 249, 195, 0.26)");
      lg.addColorStop(1, "rgba(254, 249, 195, 0)");
      ctx.fillStyle = lg;
      ctx.fillRect(fx - 95, 0, 190, 140);
    }
    ctx.restore();

    // 2. Build Outer & Inner Rail Polygons in 45° Perspective
    const steps = 160;
    const outerPts = [];
    const innerPts = [];
    const midPts = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      outerPts.push(this._sampleTrack45(u, 1.05));
      innerPts.push(this._sampleTrack45(u, -0.05));
      midPts.push(this._sampleTrack45(u, 0.5));
    }

    // Track drop shadow / apron
    ctx.save();
    ctx.beginPath();
    outerPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y + 8) : ctx.lineTo(p.x, p.y + 8)));
    ctx.closePath();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fill();

    // Track surface (filled outer ring minus inner infield using evenodd!)
    ctx.beginPath();
    outerPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    innerPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();

    const surfGrad = ctx.createLinearGradient(0, h * 0.22, 0, h * 0.90);
    if (awt) {
      surfGrad.addColorStop(0, "#754c29");
      surfGrad.addColorStop(0.5, "#94643b");
      surfGrad.addColorStop(1, "#a9774b");
    } else {
      surfGrad.addColorStop(0, "#14532d");
      surfGrad.addColorStop(0.5, "#16803c");
      surfGrad.addColorStop(1, "#22a54f");
    }
    ctx.fillStyle = surfGrad;
    ctx.fill("evenodd");

    // Infield lush grass oval
    ctx.beginPath();
    innerPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    const inGrad = ctx.createLinearGradient(0, h * 0.30, 0, h * 0.78);
    inGrad.addColorStop(0, "#0b2e1d");
    inGrad.addColorStop(1, "#0f3d26");
    ctx.fillStyle = inGrad;
    ctx.fill();

    // Subtle mid-track dashed lane line
    ctx.beginPath();
    midPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.setLineDash([6, 8]);
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);

    // Upright 3D White Running Rail Posts (Back & Inner Rail!)
    const draw3DRail = (ptsArr, railH, col) => {
      // Vertical posts every 5 steps
      ctx.strokeStyle = "rgba(226, 232, 240, 0.55)";
      ctx.lineWidth = 1.2;
      for (let i = 0; i < steps; i += 5) {
        const p = ptsArr[i];
        const ph = railH * p.persp;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x, p.y - ph);
        ctx.stroke();
      }
      // Top rail bar
      ctx.beginPath();
      ptsArr.forEach((p, i) => {
        const ph = railH * p.persp;
        if (i === 0) ctx.moveTo(p.x, p.y - ph);
        else ctx.lineTo(p.x, p.y - ph);
      });
      ctx.closePath();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.0;
      ctx.stroke();
    };

    draw3DRail(innerPts, 7, "#f8fafc");
    draw3DRail(outerPts, 8, "rgba(241, 245, 249, 0.72)");
    ctx.restore();

    // 3. Upright 3D Distance Poles (200m, 400m, 800m)
    const dist = this.sim ? this.sim.distance : 1200;
    const poles = [200, 400, 800, 1200].filter((d) => d < dist);
    for (const rem of poles) {
      const u = this._progressToLoopU((dist - rem) / dist);
      const pIn = this._sampleTrack45(u, 0.0);
      const pOut = this._sampleTrack45(u, 1.0);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pIn.x, pIn.y);
      ctx.lineTo(pOut.x, pOut.y);
      ctx.strokeStyle = rem <= 400 ? "rgba(250, 204, 21, 0.5)" : "rgba(255,255,255,0.2)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = rem === 400 ? 1.6 : 1;
      ctx.stroke();
      ctx.setLineDash([]);

      // 3D upright marker pole on outer edge
      const poleH = 18 * pOut.persp;
      ctx.strokeStyle = rem <= 400 ? "#facc15" : "#e2e8f0";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pOut.x, pOut.y);
      ctx.lineTo(pOut.x, pOut.y - poleH);
      ctx.stroke();
      ctx.fillStyle = rem <= 400 ? "#facc15" : "#cbd5e1";
      ctx.font = "700 9px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${rem}m`, pOut.x, pOut.y - poleH - 4);
      ctx.restore();
    }

    // 4. 3D Starting Gate & Finish Line (with Mini Yellow-Orange Flowerbed!)
    const startU = this._progressToLoopU(0);
    const sIn = this._sampleTrack45(startU, -0.02);
    const sOut = this._sampleTrack45(startU, 1.02);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(sIn.x, sIn.y);
    ctx.lineTo(sOut.x, sOut.y);
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#38bdf8";
    ctx.font = "700 9.5px 'Noto Sans TC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("起步閘廂", (sIn.x + sOut.x) / 2, Math.min(sIn.y, sOut.y) - 12);
    ctx.restore();

    // Finish Line Wire + Mini HKJC Flowerbed at u=0
    const fIn = this._sampleTrack45(0, -0.04);
    const fOut = this._sampleTrack45(0, 1.04);
    ctx.save();
    // Mini yellow-orange flowerbed beside inner finish post
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.ellipse(fIn.x, fIn.y - 6, 15, 6, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = "#f97316";
    ctx.beginPath();
    ctx.ellipse(fIn.x, fIn.y - 6, 10, 4, 0, Math.PI, 0);
    ctx.fill();
    // Crisp white finish line across track
    ctx.beginPath();
    ctx.moveTo(fIn.x, fIn.y);
    ctx.lineTo(fOut.x, fOut.y);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.6;
    ctx.stroke();
    // Tall 3D red/gold winning post
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(fIn.x, fIn.y);
    ctx.lineTo(fIn.x, fIn.y - 24);
    ctx.stroke();
    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.arc(fIn.x, fIn.y - 26, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#facc15";
    ctx.font = "800 10px 'Noto Sans TC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("🏁 終點 FINISH", fOut.x, fOut.y + 14);
    ctx.restore();

    // 5. Infield Broadcast Scoreboard HUD
    if (this.sim) {
      const cx = w * 0.5;
      const cy = h * 0.55;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(250, 204, 21, 0.95)";
      ctx.font = "800 12.5px 'Noto Sans TC', sans-serif";
      ctx.fillText(`${this.sim.venue} · 第 ${this.sim.race_no} 場 ${this.sim.race_name_zh}`, cx, cy - 28);
      ctx.fillStyle = "rgba(203, 213, 225, 0.85)";
      ctx.font = "600 10.5px 'Noto Sans TC', sans-serif";
      const surfTxt = awt ? "全天候泥地" : "草地";
      ctx.fillText(`${this.sim.race_class} · ${this.sim.distance}米(${surfTxt}) · 45°立體視角`, cx, cy - 11);

      const tVal = state ? state.t : 0;
      const mins = Math.floor(tVal / 60);
      const secs = (tVal % 60).toFixed(2).padStart(5, "0");
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 22px 'JetBrains Mono', Consolas, monospace";
      ctx.fillText(`${mins}:${secs}`, cx, cy + 12);

      const remDist = state ? Math.max(0, Math.round(this.sim.distance - state.leader_dist)) : this.sim.distance;
      ctx.fillStyle = remDist === 0 ? "#facc15" : "#4ade80";
      ctx.font = "700 11px 'Noto Sans TC', sans-serif";
      ctx.fillText(remDist === 0 ? "🏁 衝線完成！" : `距離終點 ${remDist} 米`, cx, cy + 32);
      ctx.restore();
    }

    // 6. Render Turf/Sand Kick Particles
    for (const p of this._particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife) * 0.8;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 7. Depth-Sorted (Painter's Algorithm by screen Y!) 45° Plush Horse Dolls!
    if (state) {
      const renderItems = state.horses.map((fh) => {
        const u = this._progressToLoopU(fh.progress);
        const pos = this._sampleTrack45(u, fh.lane);
        return { fh, pos };
      });
      // Draw far horses (smaller Y) FIRST, near horses (larger Y) ON TOP!
      renderItems.sort((a, b) => a.pos.y - b.pos.y);

      for (const { fh, pos } of renderItems) {
        const meta = this.horseMeta.get(fh.number);
        const facingLeft = pos.twx < 0;
        const dollScale = (0.50 + pos.depth * 0.24) * (w < 460 ? 0.86 : 1.0);
        if (this.isPlaying && fh.progress > 0.01 && fh.progress < 1.02) {
          this._spawnKickParticle(pos.x, pos.y, facingLeft ? 1 : -1, fh.progress > 0.72, dollScale);
        }
        this._drawPlushHorse(ctx, pos.x, pos.y, dollScale, facingLeft, fh, meta, fh.progress > 0.72, false);
      }
    }
  }

  /**
   * Authentic HKJC TV Broadcast Side-View Finish-Line Close-Up (Matches Photo 3!)
   * Lush horizontal mowed turf, white running rail, yellow-orange marigold flowerbed arch,
   * race-name banners, crisp vertical white photo-finish wire, and large sprinting plush dolls!
   */
  _renderFinishCloseUp(ctx, state) {
    const w = this.w;
    const h = this.h;
    const awt = this._isAwt();
    const dist = this.sim ? this.sim.distance : 1200;

    // Leader distance in meters
    const leaderProg = state ? Math.max(...state.horses.map((x) => x.progress)) : 0.8;
    const leaderM = leaderProg * dist;

    // Broadcast camera tracks leader smoothly, then eases & locks dead-center on the Finish Wire!
    const pxPerM = Math.max(10, w / 44); // ~44m visible width (classic TV finish camera zoom)
    const remM = dist - leaderM;
    const camM =
      remM > 16
        ? leaderM + 5
        : dist - Math.max(0, remM) * (11 / 16) * (Math.max(0, remM) / 16);
    const xOfDist = (dM) => w * 0.46 + (camM - dM) * pxPerM; // running RIGHT-TO-LEFT (higher dM = further LEFT!)

    const railY = Math.round(h * 0.30);

    // 1. Background Stand Wall / Upper Apron (above the running rail, like Photo 3!)
    const wallGrad = ctx.createLinearGradient(0, 0, 0, railY);
    wallGrad.addColorStop(0, "#7c7267");
    wallGrad.addColorStop(0.45, "#a3988c");
    wallGrad.addColorStop(1, "#3f4f42");
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, w, railY);

    // Subtle trackside greenery behind rail
    ctx.fillStyle = "#2d5a34";
    ctx.fillRect(0, railY - 14, w, 16);

    // 2. Lush Striped Turf (or Textured All Weather Dirt) from railY to bottom!
    const grassGrad = ctx.createLinearGradient(0, railY, 0, h);
    if (awt) {
      grassGrad.addColorStop(0, "#7a5330");
      grassGrad.addColorStop(0.45, "#9c6d42");
      grassGrad.addColorStop(1, "#6b4728");
    } else {
      grassGrad.addColorStop(0, "#357a38");
      grassGrad.addColorStop(0.4, "#439444");
      grassGrad.addColorStop(0.8, "#38823a");
      grassGrad.addColorStop(1, "#2a692c");
    }
    ctx.fillStyle = grassGrad;
    ctx.fillRect(0, railY, w, h - railY);

    // Scrolling mowed vertical turf stripes (gives sensational speed feeling!)
    const stripeM = 8;
    const firstStripe = Math.floor((camM - 40) / stripeM) * stripeM;
    for (let sm = firstStripe; sm <= camM + 45; sm += stripeM) {
      const sx0 = xOfDist(sm + stripeM);
      const sx1 = xOfDist(sm);
      if (Math.round(sm / stripeM) % 2 === 0) {
        ctx.fillStyle = awt ? "rgba(255, 224, 178, 0.06)" : "rgba(255, 255, 255, 0.055)";
        ctx.fillRect(sx0, railY, sx1 - sx0, h - railY);
      }
    }

    // 3. Scrolling HKJC Advertising Boards, Navy Emblem Flags & Iconic Marigold Flowerbed at Finish Line!
    const finX = xOfDist(dist);

    // Repeating white sponsor boards along rail (like "董事盃 2022 STEWARDS' CUP" in Photo 3!)
    const boardSpacingM = 36;
    const firstBoard = Math.floor((camM - 55) / boardSpacingM) * boardSpacingM;
    const raceTitle = this.sim ? `HKJC ${this.sim.venue} · ${this.sim.race_name_zh}` : "HKJC RACE";
    for (let bm = firstBoard; bm <= camM + 55; bm += boardSpacingM) {
      if (Math.abs(bm - dist) < 18) continue; // reserve center for the iconic flowerbed!
      const bx = xOfDist(bm);
      const bw = Math.min(230, pxPerM * 16);
      const bh = 28;
      const by = railY - bh - 12;

      // White advertising board
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(bx - bw / 2, by, bw, bh);
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx - bw / 2, by, bw, bh);

      ctx.fillStyle = "#1e3a5f";
      ctx.font = "800 11px 'Noto Sans TC', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(raceTitle, bx, by + bh / 2);

      // Navy HKJC Crest Banner next to board
      const flagX = bx - bw / 2 - 28;
      ctx.fillStyle = "#1e3a5f";
      ctx.fillRect(flagX, by - 14, 24, bh + 18);
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(flagX + 12, by + 4, 7, 0, Math.PI * 2);
      ctx.stroke();
    }

    // ICONIC HKJC YELLOW-AND-ORANGE MARIGOLD FLOWERBED + WHITE FINISHING BOX AT finX (EXACTLY LIKE PHOTO 3!!)
    if (finX > -220 && finX < w + 220) {
      ctx.save();
      const fbW = Math.min(220, w * 0.38);
      const fbH = Math.min(58, railY * 0.62);

      // Outer orange marigold arch
      ctx.fillStyle = "#ea580c";
      ctx.beginPath();
      ctx.ellipse(finX, railY - 6, fbW * 0.52, fbH, 0, Math.PI, 0);
      ctx.fill();

      // Inner bright yellow marigold floral mound
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.ellipse(finX, railY - 6, fbW * 0.45, fbH * 0.86, 0, Math.PI, 0);
      ctx.fill();

      // Floral blossom texture dots (yellow & orange marigolds)
      for (let i = -9; i <= 9; i++) {
        const ang = Math.PI + ((i + 10) / 20) * Math.PI;
        const fx = finX + Math.cos(ang) * fbW * 0.39;
        const fy = railY - 8 + Math.sin(ang) * fbH * 0.72;
        ctx.fillStyle = i % 2 === 0 ? "#fef08a" : "#f97316";
        ctx.beginPath();
        ctx.arc(fx, fy, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Flanking white sponsor boards left & right of flowerbed
      const sideBW = 140;
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(finX - fbW * 0.54 - sideBW, railY - 38, sideBW, 26);
      ctx.fillRect(finX + fbW * 0.54, railY - 38, sideBW, 26);
      ctx.fillStyle = "#1e3a5f";
      ctx.font = "800 10.5px 'Noto Sans TC', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(raceTitle.slice(0, 14), finX - fbW * 0.54 - sideBW / 2, railY - 25);
      ctx.fillText(raceTitle.slice(0, 14), finX + fbW * 0.54 + sideBW / 2, railY - 25);

      // White tiered HKJC Winning Post Box in center of flowerbed
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(finX - 46, railY - 24, 92, 20);
      ctx.fillRect(finX - 24, railY - 36, 48, 14);
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1;
      ctx.strokeRect(finX - 46, railY - 24, 92, 20);

      // Tall Dark-Green / Gold Winning Post Mirror Pillar
      ctx.fillStyle = "#14532d";
      ctx.fillRect(finX - 5, 0, 10, railY - 6);
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(finX - 1.5, 0, 3, railY - 6);
      ctx.restore();
    }

    // 4. Crisp White Horizontal Running Rail + Scrolling Vertical Posts
    ctx.save();
    const postSpacingM = 6;
    const firstPost = Math.floor((camM - 35) / postSpacingM) * postSpacingM;
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 2.4;
    for (let pm = firstPost; pm <= camM + 35; pm += postSpacingM) {
      const px = xOfDist(pm);
      ctx.beginPath();
      ctx.moveTo(px, railY - 12);
      ctx.lineTo(px, railY + 5);
      ctx.stroke();
    }
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, railY - 12, w, 4.5);
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(0, railY + 4, w, 4);
    ctx.restore();

    // 5. Scrolling Distance Marker Lines (200m, 100m, 50m)
    for (const rem of [200, 100, 50]) {
      const mx = xOfDist(dist - rem);
      if (mx > 0 && mx < w) {
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
        ctx.setLineDash([5, 6]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(mx, railY + 4);
        ctx.lineTo(mx, h);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#fef08a";
        ctx.font = "800 10px 'Inter', sans-serif";
        ctx.fillText(`${rem}m`, mx + 4, railY + 18);
        ctx.restore();
      }
    }

    // 6. CRISP VERTICAL WHITE PHOTO-FINISH WIRE LINE (EXACTLY LIKE PHOTO 3!!)
    if (finX > -20 && finX < w + 20) {
      ctx.save();
      // Subtle glow around wire
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(finX, 0);
      ctx.lineTo(finX, h);
      ctx.stroke();
      // Razor-sharp white finish wire
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(finX, 0);
      ctx.lineTo(finX, h);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Render Kick Particles in Close-Up
    for (const p of this._particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife) * 0.85;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 8. Large, Adorable Plush Horse Dolls Sprinting RIGHT-TO-LEFT Across the Wire (Sorted Back-to-Front by Lane!)
    if (state) {
      const topLaneY = railY + 34;
      const botLaneY = h - 78;
      const drawList = state.horses.map((fh) => {
        const dM = fh.progress * dist;
        const hx = xOfDist(dM);
        const hy = topLaneY + fh.lane * (botLaneY - topLaneY);
        const laneDepth = 0.88 + fh.lane * 0.32;
        const scale = (w < 460 ? 1.08 : 1.32) * laneDepth;
        return { fh, hx, hy, scale };
      });
      // Sort by lane Y so outer/foreground dolls overlap inner/background dolls naturally (like Photo 3!)
      drawList.sort((a, b) => a.hy - b.hy);

      for (const { fh, hx, hy, scale } of drawList) {
        if (hx < -90 || hx > w + 90) continue;
        const meta = this.horseMeta.get(fh.number);
        if (this.isPlaying && fh.progress < 1.025) {
          this._spawnKickParticle(hx, hy, 1, true, scale * 0.9);
        }
        this._drawPlushHorse(ctx, hx, hy, scale, true, fh, meta, true, true);
      }
    }
  }

  _drawMiniRadar(ctx, state) {
    const rw = 118;
    const rh = 68;
    const rx = 12;
    const ry = 12;

    ctx.save();
    ctx.fillStyle = "rgba(6, 15, 11, 0.82)";
    ctx.strokeStyle = "rgba(250, 204, 21, 0.5)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, 8);
    ctx.fill();
    ctx.stroke();

    const sc = Math.min((rw - 20) / this.w, (rh - 18) / this.h);
    const ox = rx + rw / 2 - (this.w * sc) / 2;
    const oy = ry + rh / 2 - (this.h * sc) / 2 + 3;

    ctx.beginPath();
    this._trackPoints.forEach((p, i) => {
      const mx = ox + p.x * sc;
      const my = oy + p.y * sc;
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    });
    ctx.closePath();
    ctx.strokeStyle = this._isAwt() ? "#92623a" : "#15803d";
    ctx.lineWidth = 5;
    ctx.stroke();

    const fp = this._sampleTrack45(0, 0.5);
    ctx.fillStyle = "#facc15";
    ctx.fillRect(ox + fp.x * sc - 1.5, oy + fp.y * sc - 4, 3, 8);

    for (const fh of state.horses) {
      const p = this._sampleTrack45(this._progressToLoopU(fh.progress), fh.lane);
      const meta = this.horseMeta.get(fh.number);
      ctx.beginPath();
      ctx.arc(ox + p.x * sc, oy + p.y * sc, fh.rank === 1 ? 3 : 2, 0, Math.PI * 2);
      ctx.fillStyle = fh.rank === 1 ? "#facc15" : meta ? meta.silk_primary : "#34d399";
      ctx.fill();
    }

    ctx.fillStyle = "rgba(250, 204, 21, 0.92)";
    ctx.font = "700 8.5px 'Noto Sans TC', sans-serif";
    ctx.fillText("全場雷達", rx + 7, ry + 11);
    ctx.restore();
  }

  _drawBroadcastOverlays(ctx, state, isCloseUp) {
    const w = this.w;
    const h = this.h;
    if (!this.sim || !state) return;

    const remDist = Math.max(0, Math.round(this.sim.distance - state.leader_dist));
    const isFinished = state.t >= this.sim.replay_duration - 0.05;

    if (isCloseUp) {
      this._drawMiniRadar(ctx, state);

      // Top-right HKJC Broadcast Telemetry Box
      const mins = Math.floor(state.t / 60);
      const secs = (state.t % 60).toFixed(2).padStart(5, "0");
      const boxW = Math.min(194, w * 0.48);
      ctx.save();
      ctx.fillStyle = "rgba(6, 15, 11, 0.86)";
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(w - boxW - 12, 12, boxW, 48, 9);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isFinished ? "#facc15" : "#ef4444";
      ctx.font = "800 10.5px 'Noto Sans TC', sans-serif";
      ctx.fillText(
        isFinished ? "📸 終點影相 PHOTO FINISH" : `🔥 終點衝刺特寫 · 餘 ${remDist}m`,
        w - boxW - 2,
        29
      );
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 16px 'JetBrains Mono', monospace";
      ctx.fillText(`${mins}:${secs}`, w - boxW - 2, 50);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 9.5px 'Noto Sans TC', sans-serif";
      ctx.fillText(`R${this.sim.race_no} ${this.sim.distance}m`, w - 76, 49);
      ctx.restore();
    }

    // Photo-Finish Camera Shutter Flash
    if (this._photoFlash > 0.01) {
      ctx.fillStyle = `rgba(255, 255, 255, ${this._photoFlash * 0.68})`;
      ctx.fillRect(0, 0, w, h);
    }

    // Top-3 Broadcast Podium Banner when finished
    if (isFinished && this.sim.replay_finish.length >= 3) {
      const top3 = this.sim.replay_finish.slice(0, 3);
      const bw = Math.min(w - 24, 420);
      const bh = 64;
      const bx = (w - bw) / 2;
      const by = h - bh - 12;

      ctx.save();
      ctx.fillStyle = "rgba(6, 18, 13, 0.93)";
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#facc15";
      ctx.font = "800 10.5px 'Noto Sans TC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🏆 模擬終點影相賽果 (頭馬 / 亞軍 / 季軍)", w / 2, by + 17);

      const medals = ["🥇", "🥈", "🥉"];
      const colW = bw / 3;
      top3.forEach((f, idx) => {
        const cx = bx + colW * idx + colW / 2;
        ctx.fillStyle = idx === 0 ? "#fef08a" : "#e2e8f0";
        ctx.font = "700 11.5px 'Noto Sans TC', sans-serif";
        ctx.fillText(`${medals[idx]} ${f.number}號 ${f.name_zh}`, cx, by + 37);
        ctx.fillStyle = "#94a3b8";
        ctx.font = "500 9.5px 'JetBrains Mono', monospace";
        ctx.fillText(idx === 0 ? f.finish_time : f.margin, cx, by + 53);
      });
      ctx.restore();
    }
  }

  render() {
    const ctx = this.ctx;
    if (!ctx || !this._trackPoints.length) return;
    const state = this.getInterpolatedState(this.currentTime);
    const leaderProg = state ? Math.max(...state.horses.map((h) => h.progress)) : 0;

    // Smooth camera cut from 45° Stadium Overview -> Photo-3 HKJC Finish-Line Broadcast Close-Up at final 28%!
    const showCloseUp = Boolean(this.autoZoom && this.sim && state && leaderProg >= 0.72);
    const targetBlend = showCloseUp ? Math.min(1, (leaderProg - 0.72) / 0.04) : 0;
    this._closeUpBlend = this.isPlaying
      ? this._closeUpBlend + (targetBlend - this._closeUpBlend) * 0.28
      : targetBlend;

    if (this._closeUpBlend < 0.99) {
      this._renderOverview45(ctx, state);
    }

    if (this._closeUpBlend > 0.02) {
      ctx.save();
      ctx.globalAlpha = easeInOutCubic(Math.min(1, this._closeUpBlend));
      this._renderFinishCloseUp(ctx, state);
      ctx.restore();
    }

    this._drawBroadcastOverlays(ctx, state, this._closeUpBlend > 0.5);
  }
}
