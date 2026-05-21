import { useEffect, useRef, useState, useCallback } from "react";
import p5 from "p5";

const MAX_NFTS = 3333;
const MAX_STATES = 15;

interface Genome {
  nftIndex: number;
  seed: number;
  E: number;
  C: number;
  W: number;
  permadead: boolean;     // when true, W is frozen at the value it had at death
  frozenW: number;        // captured W value at the moment of permadeath
}

interface SketchControls {
  goBack: () => void;
  survive: () => void;
  revive: () => void;
  nextWave: () => void;
  togglePermadead: () => void;   // freeze/unfreeze W (death/resurrection in test app)
  setNFTIndex: (idx: number) => void;
  randomNFT: () => void;
}

function nftSeed(index: number): number {
  return ((index + 1) * 2654435761) >>> 0;
}

function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createSketch(
  controlsRef: React.MutableRefObject<SketchControls | null>,
  onGenomeChange: (g: Genome) => void,
) {
  return function (p: p5) {
    let genome: Genome = { nftIndex: 0, seed: nftSeed(0), E: 0, C: 0, W: 0, permadead: false, frozenW: 0 };
    const history: Genome[] = [];
    let time = 0;
    let frameSkip = 0; // for throttling mid/core redraws

    // ── Base traits (seed-only, permanent per NFT) ────────────────────────────
    let basePrimaryHue = 0;
    let baseSecondaryHue = 0;
    let baseCoreRadius = 0;
    let baseBranchCount = 0;
    let baseSpiralArms = 0;
    let baseBranchSpread = 0;

    // NEW v2: extended seed-derived identity — strongly differentiates each NFT
    // without adding render cost. Each trait reshapes existing draw passes.
    let basePaletteMode = 0;     // 0..4 color-relationship between primary/secondary
    let baseChirality = 1;       // +1 / -1 — overall rotation direction bias
    let baseCoreVertices = 56;   // 36..72 — core silhouette smoothness
    let baseCoreLobes = 0;       // 0..3 — radial protrusion count on core
    let basePulseFreq = 1;       // 0.7..1.5 — breathing speed
    let baseGlowIntensity = 1;   // 0.75..1.35 — core glow strength
    let baseBranchTaper = 0.63;  // 0.55..0.70 — sub-branch length ratio
    let baseHelixAmp = 11;       // 8..14 — helix wave height
    let baseStarHueShift = 0;    // -30..+30 — background star tint
    let baseStarDensity = 200;   // 130..260 — count of background stars
    let baseOrbitSpread = 1;     // 0.8..1.4 — particle orbit variation

    // v3: structural identity (geometry / motion / topology), not just color
    let baseBranchCurl = 0;        // -0.35..+0.35 — branches curl side as they grow
    let baseHelixStrands = 2;      // 2 or 3 — DNA-like or triple-helix
    let baseAsymmetryBias = 0;     // 0..0.30 — seed-baked asymmetry, no corruption needed
    let baseTipMotionScale = 0.8;  // 0.4..1.4 — how much small tips sway per frame
    let baseTipMotionFreq = 1;     // 0.6..1.6 — speed of the tip sway
    let baseBranchKinkiness = 0;   // 0..0.40 — chance of mid-branch zigzag deflection
    let basePersonality = 0;       // 0:calm 1:restless 2:oscillating — drives global motion
    let baseSymmetry = 1;          // 1, 2, 3, 4 — n-fold radial symmetry of branch placement

    // ── State traits (additive) ───────────────────────────────────────────────
    let primaryHue = 0;
    let secondaryHue = 0;
    let branchCount = 0;
    let branchDepth = 0;
    let helixSegments = 0;
    let particleCount = 0;
    let coreRadius = 0;
    let spiralArms = 0;
    let asymmetryBias = 0;
    let waveInstability = 0;
    let corruptHue = 0; // corruption-driven hue shift

    let outerLayer: p5.Graphics;
    let midLayer: p5.Graphics;
    let coreLayer: p5.Graphics;
    let glitchLayer: p5.Graphics;

    interface Particle {
      angle: number;
      radius: number;
      speed: number;
      size: number;
      noiseOffX: number;
      noiseOffY: number;
      hueShift: number;
      alpha: number;
    }
    let particles: Particle[] = [];

    // ── Base traits ───────────────────────────────────────────────────────────
    function deriveBaseTraits() {
      const r = mulberry32(genome.seed);
      basePrimaryHue = r() * 360;
      baseCoreRadius = 36 + r() * 14;
      baseBranchCount = 4 + Math.floor(r() * 4);
      baseSpiralArms = 2 + Math.floor(r() * 3);
      baseBranchSpread = p.PI / 5 + r() * (p.PI / 8);

      // Palette mode determines the relationship between primary and secondary hue.
      // Five distinct color schemes × any starting hue × all the other traits below
      // = millions of visually distinct base organisms.
      basePaletteMode = Math.floor(r() * 5);
      const paletteOffset = (() => {
        switch (basePaletteMode) {
          case 0: return 30 + r() * 30;    // analogous — close hue
          case 1: return 170 + r() * 20;   // complementary — opposite
          case 2: return 110 + r() * 30;   // triadic
          case 3: return r() * 18;         // monochromatic — almost same hue
          case 4: return 140 + r() * 60;   // split-complement
          default: return 100;
        }
      })();
      baseSecondaryHue = (basePrimaryHue + paletteOffset) % 360;

      baseChirality = r() < 0.5 ? -1 : 1;
      baseCoreVertices = 36 + Math.floor(r() * 36);     // 36..72
      baseCoreLobes = Math.floor(r() * 4);              // 0..3
      basePulseFreq = 0.7 + r() * 0.8;                  // 0.7..1.5
      baseGlowIntensity = 0.75 + r() * 0.6;             // 0.75..1.35
      baseBranchTaper = 0.55 + r() * 0.15;              // 0.55..0.70
      baseHelixAmp = 8 + r() * 6;                       // 8..14
      baseStarHueShift = (r() - 0.5) * 60;              // -30..+30
      baseStarDensity = 130 + Math.floor(r() * 130);    // 130..260
      baseOrbitSpread = 0.8 + r() * 0.6;                // 0.8..1.4

      // v3: structural identity
      baseBranchCurl = (r() - 0.5) * 0.7;               // -0.35..+0.35
      baseHelixStrands = r() < 0.25 ? 3 : 2;            // 25% triple-helix
      baseAsymmetryBias = r() < 0.4 ? r() * 0.30 : 0;   // 40% of NFTs have built-in asymmetry
      baseTipMotionScale = 0.4 + r() * 1.0;             // 0.4..1.4
      baseTipMotionFreq = 0.6 + r() * 1.0;              // 0.6..1.6
      baseBranchKinkiness = r() < 0.30 ? r() * 0.40 : 0; // 30% have kinky branches
      basePersonality = Math.floor(r() * 3);            // 0:calm 1:restless 2:oscillating
      // Symmetry: most have branchCount-fold radial; some get a stricter n-fold
      const symRoll = r();
      baseSymmetry = symRoll < 0.55 ? 1
                    : symRoll < 0.78 ? 2
                    : symRoll < 0.92 ? 3
                    : 4;
    }

    // ── State traits ──────────────────────────────────────────────────────────
    function deriveStateTraits() {
      // Corruption shifts hue toward red/orange (sickness)
      corruptHue = genome.C * 7;
      primaryHue = (basePrimaryHue + corruptHue) % 360;
      secondaryHue = (baseSecondaryHue + corruptHue * 0.5) % 360;

      // E (Survive) shapes the organism. Two separate caps:
      //   - Core size + pulsing animation cap at E=6 (was getting too big visually)
      //   - Fractal branches / ramifications keep growing up to E=10+ (still feel alive)
      coreRadius = baseCoreRadius + Math.min(genome.E, 6) * 3.2;       // STOPS at E=6
      branchCount = baseBranchCount + Math.min(genome.E, 6);            // up to ~13 branches
      branchDepth = Math.min(3 + Math.floor(genome.E * 0.4), 6);        // depth cap at 6
      spiralArms = baseSpiralArms + Math.floor(Math.min(genome.E, 10) * 0.35);
      helixSegments = Math.min(55 + Math.min(genome.E, 10) * 6, 90);

      // C corrupts geometry — no size effect
      asymmetryBias = genome.C * 0.08;

      // W drives particle density — that's its main visual expression
      particleCount = Math.min(60 + genome.W * 16, 160);
      waveInstability = genome.W * 0.028;

      buildParticles();
      onGenomeChange({ ...genome });
    }

    // Cap survival's contribution to outer haze/nebula. After E=6 the organism
    // keeps growing in fractal detail but the nebula stops expanding.
    function nebE() { return Math.min(genome.E, 6); }

    function buildParticles() {
      particles = [];
      const r2 = mulberry32(genome.seed + 777 + genome.W * 101 + genome.E * 53);
      for (let i = 0; i < particleCount; i++) {
        particles.push({
          angle: r2() * p.TWO_PI,
          // W widens orbit, E contributes only up to E=6 (nebula cap).
          radius: 90 + r2() * (70 + genome.W * 18 + nebE() * 6) * baseOrbitSpread,
          speed:
            (r2() * 0.003 + 0.0007) *
            (1 + genome.W * 0.07) *
            (r2() > 0.5 ? 1 : -1) *
            baseChirality,
          size: r2() * 2.8 + 0.5,
          noiseOffX: r2() * 1000,
          noiseOffY: r2() * 1000,
          hueShift: r2() * 55 - 27,
          alpha: r2() * 90 + 50,
        });
      }
    }

    // ── Controls ──────────────────────────────────────────────────────────────
    function survive() {
      if (genome.E >= MAX_STATES) return;
      history.push({ ...genome });
      genome.E++;
      deriveStateTraits();
    }
    function revive() {
      if (genome.C >= MAX_STATES) return;
      history.push({ ...genome });
      genome.C++;
      deriveStateTraits();
    }
    function nextWaveAction() {
      // If the token is permadead, the game's wave keeps ticking but THIS NFT's
      // wave-driven visuals stay frozen at frozenW. nextWave() does nothing.
      if (genome.permadead) return;
      if (genome.W >= MAX_STATES) return;
      history.push({ ...genome });
      genome.W++;
      deriveStateTraits();
    }
    function togglePermadead() {
      history.push({ ...genome });
      if (!genome.permadead) {
        // Death: freeze W at its current value
        genome.permadead = true;
        genome.frozenW = genome.W;
      } else {
        // Reverse (for testing) — unfreeze
        genome.permadead = false;
      }
      deriveStateTraits();
    }
    function goBack() {
      if (history.length > 0) {
        genome = history.pop()!;
        deriveStateTraits();
      }
    }
    function setNFTIndex(idx: number) {
      const c = Math.max(0, Math.min(MAX_NFTS - 1, idx));
      history.length = 0;
      genome = { nftIndex: c, seed: nftSeed(c), E: 0, C: 0, W: 0, permadead: false, frozenW: 0 };
      deriveBaseTraits();
      deriveStateTraits();
    }
    function randomNFT() {
      setNFTIndex(Math.floor(Math.random() * MAX_NFTS));
    }

    controlsRef.current = {
      goBack,
      survive,
      revive,
      nextWave: nextWaveAction,
      togglePermadead,
      setNFTIndex,
      randomNFT,
    };

    p.setup = function () {
      p.createCanvas(p.windowWidth, p.windowHeight);
      p.colorMode(p.HSB, 360, 100, 100, 255);
      p.noSmooth();
      const mk = () => {
        const g = p.createGraphics(p.width, p.height);
        g.colorMode(p.HSB, 360, 100, 100, 255);
        return g;
      };
      outerLayer = mk();
      midLayer = mk();
      coreLayer = mk();
      glitchLayer = mk();
      deriveBaseTraits();
      deriveStateTraits();
    };

    p.windowResized = function () {
      p.resizeCanvas(p.windowWidth, p.windowHeight);
      for (const g of [outerLayer, midLayer, coreLayer, glitchLayer])
        g.resizeCanvas(p.width, p.height);
    };

    p.keyPressed = function () {
      const k = p.key.toUpperCase();
      if (k === "S") survive();
      else if (k === "D") revive();
      else if (k === "N") nextWaveAction();
      else if (k === "B") goBack();
      else if (k === "R") randomNFT();
      else if (k === "P") togglePermadead();
      else if (p.keyCode === p.LEFT_ARROW) setNFTIndex(genome.nftIndex - 1);
      else if (p.keyCode === p.RIGHT_ARROW) setNFTIndex(genome.nftIndex + 1);
    };

    // ── Fractal branch ────────────────────────────────────────────────────────
    // 2 glow passes max, hard-capped depth. Per-frame organic motion on tips.
    function drawBranch(
      g: p5.Graphics,
      x: number,
      y: number,
      angle: number,
      length: number,
      depth: number,
      bidx: number,
    ) {
      if (depth === 0 || length < 2.5) return;

      const nv = p.noise(
        x * 0.003 + time * 0.003,
        y * 0.003 + time * 0.002,
        depth * 0.5,
      );
      const jitter =
        (nv - 0.5) * 0.6 +
        waveInstability * (p.noise(time * 0.008, depth) - 0.5) * 1.8;
      const corrupt =
        genome.C > 0
          ? (p.noise(x * 0.007, y * 0.007, genome.C) - 0.5) * genome.C * 0.18
          : 0;
      // Seed-derived branch curl — adds a gentle side-bias as length increases.
      // Different NFTs curl clockwise / counterclockwise / not at all.
      const curl = baseBranchCurl * (1 - depth / Math.max(branchDepth, 1)) * 0.45;
      // Kinkiness — rare mid-branch deflection. Only some NFTs have it.
      const kinky =
        baseBranchKinkiness > 0 && depth >= 2
          ? (p.noise(x * 0.05, y * 0.05, bidx * 7) - 0.5) * baseBranchKinkiness
          : 0;
      const a = angle + jitter + corrupt + curl + kinky;
      let ex = x + p.cos(a) * length;
      let ey = y + p.sin(a) * length;

      // Organic per-frame tip motion — strongest on the smallest, deepest branches.
      // Larger trunks barely move; tips sway like seaweed. Personality controls speed.
      // Cost is just two noise() calls per branch.
      const tipFactor =
        baseTipMotionScale *
        (depth === 1 ? 1.0 : depth === 2 ? 0.55 : depth === 3 ? 0.25 : 0.10);
      if (tipFactor > 0) {
        const personalityFreq =
          basePersonality === 0 ? 0.6 : basePersonality === 1 ? 1.4 : 1.0;
        const tFreq = 0.012 * baseTipMotionFreq * personalityFreq;
        const swayX = (p.noise(bidx * 5 + depth * 11, time * tFreq) - 0.5) * 6 * tipFactor;
        const swayY = (p.noise(bidx * 5 + depth * 11 + 100, time * tFreq) - 0.5) * 6 * tipFactor;
        // Oscillating personality adds a sinusoidal layer on top
        const oscX =
          basePersonality === 2
            ? p.sin(time * 0.04 + bidx * 1.3 + depth) * 1.5 * tipFactor
            : 0;
        ex += swayX + oscX;
        ey += swayY;
      }

      const dr = depth / branchDepth;
      const hue =
        (primaryHue +
          (1 - dr) * 45 +
          (bidx * (secondaryHue - primaryHue)) / branchCount) %
        360;
      const alpha =
        (90 + dr * 130) *
        (genome.C > 0 ? 0.65 + p.noise(depth, genome.C) * 0.35 : 1);

      // Survive brightens branches — cheap, no extra draw calls
      const evolve = 1 + Math.min(genome.E, 15) * 0.045; // at E=8 → ×1.36
      const evolveSat = Math.min(78 + genome.E * 1.4, 100);
      const evolveBri = Math.min(90 + genome.E * 0.8, 100);

      // 2 glow passes only
      g.strokeWeight(3.5 * dr * 2 * (1 + genome.E * 0.03));
      g.stroke(hue, 55, 65, (alpha / 5) * evolve);
      g.line(x, y, ex, ey);
      g.strokeWeight(1.4 * dr);
      g.stroke(hue, evolveSat, evolveBri, alpha * evolve);
      g.line(x, y, ex, ey);

      const sL = baseBranchSpread + waveInstability * 0.18;
      const sR =
        baseBranchSpread + asymmetryBias * 1.2 + waveInstability * 0.18;
      // Per-NFT branch taper (was hardcoded 0.63 / 0.56)
      const d1 = baseBranchTaper + mulberry32(genome.seed + depth * 7 + bidx)() * 0.07;
      const d2 = (baseBranchTaper - 0.07) + mulberry32(genome.seed + depth * 7 + bidx + 1)() * 0.07;

      drawBranch(g, ex, ey, a - sL, length * d1, depth - 1, bidx);
      drawBranch(g, ex, ey, a + sR, length * d2, depth - 1, bidx);

      // Extra ramifications grow with E. Threshold drops as the organism evolves,
      // so high-survival viruses look densely fractal. Each call is the same cost
      // as the original — perf scales with E gracefully because deeper branches
      // exit fast via `length < 2.5`.
      if (genome.E >= 2 && depth >= 2) {
        const t1 = Math.max(0.40, 0.70 - genome.E * 0.022);
        if (p.noise(depth * 3.7, bidx, genome.E) > t1) {
          const ea =
            a + p.noise(x * 0.01, y * 0.01, time * 0.002) * p.PI - p.HALF_PI;
          drawBranch(g, ex, ey, ea, length * 0.38, depth - 2, bidx);
        }
        // Second extra branch — unlocks at E=5, with its own noise field so it
        // doesn't always co-fire with the first.
        if (genome.E >= 5 && depth >= 3) {
          const t2 = Math.max(0.45, 0.78 - genome.E * 0.018);
          if (p.noise(depth * 5.3, bidx + 1, genome.E * 1.7) > t2) {
            const ea2 =
              a - p.noise(x * 0.012, y * 0.012, time * 0.0025) * p.PI + p.HALF_PI * 0.7;
            drawBranch(g, ex, ey, ea2, length * 0.32, depth - 2, bidx);
          }
        }
        // Third tiny offshoot at very high E for crystalline density. Depth - 3
        // keeps it cheap — usually just one or two more line draws.
        if (genome.E >= 9 && depth >= 4) {
          if (p.noise(depth * 7.1, bidx + 2, genome.E * 0.9) > 0.55) {
            const ea3 = a + (p.noise(x * 0.02, y * 0.02) - 0.5) * p.PI;
            drawBranch(g, ex, ey, ea3, length * 0.24, depth - 3, bidx);
          }
        }
      }
    }

    // ── DNA helix ─────────────────────────────────────────────────────────────
    function drawHelix(
      g: p5.Graphics,
      cx: number,
      cy: number,
      angle: number,
      length: number,
      segments: number,
      hidx: number,
    ) {
      const step = length / segments;
      const amp = baseHelixAmp + Math.min(genome.E, 10) * 1.2;
      const freq = 0.17 + genome.W * 0.01;
      const perp = angle + p.HALF_PI;

      for (let i = 0; i < segments; i++) {
        const t1 = i / segments;
        const nv =
          p.noise(t1 * 3 + hidx * 10, time * 0.004 + hidx) *
          waveInstability *
          12;
        const px1 = cx + p.cos(angle) * (i * step - length / 2);
        const py1 = cy + p.sin(angle) * (i * step - length / 2);
        const px2 = cx + p.cos(angle) * ((i + 1) * step - length / 2);
        const py2 = cy + p.sin(angle) * ((i + 1) * step - length / 2);
        const ph1 = i * freq + time * 0.022 + hidx * p.HALF_PI;
        const ph2 = (i + 1) * freq + time * 0.022 + hidx * p.HALF_PI;

        const o1A = p.sin(ph1) * amp + nv,
          o1B = p.sin(ph1 + p.PI) * amp + nv * 0.5;
        const o2A = p.sin(ph2) * amp + nv,
          o2B = p.sin(ph2 + p.PI) * amp + nv * 0.5;

        const ax1 = px1 + p.cos(perp) * o1A,
          ay1 = py1 + p.sin(perp) * o1A;
        const ax2 = px2 + p.cos(perp) * o2A,
          ay2 = py2 + p.sin(perp) * o2A;
        const bx1 = px1 + p.cos(perp) * o1B,
          by1 = py1 + p.sin(perp) * o1B;
        const bx2 = px2 + p.cos(perp) * o2B,
          by2 = py2 + p.sin(perp) * o2B;

        const fade = p.sin(t1 * p.PI) * 155 + 35;
        const hA = (primaryHue + 22) % 360;
        const hB = (secondaryHue + genome.C * 7) % 360;
        const broken =
          genome.C > 0 && p.noise(i * 0.26, hidx, genome.C * 1.9) > 0.73;

        g.strokeWeight(1.8);
        g.stroke(hA, 78, 92, fade);
        if (!broken) g.line(ax1, ay1, ax2, ay2);
        g.stroke(hB, 78, 85, fade);
        if (!broken || genome.C < 2) g.line(bx1, by1, bx2, by2);

        if (i % 5 === 0) {
          g.strokeWeight(0.9);
          g.stroke((hA + hB) / 2, 50, 100, fade * 0.55);
          if (!broken) g.line(ax1, ay1, bx1, by1);
        }
        if (i % 9 === 0) {
          g.noStroke();
          g.fill(hA, 65, 100, fade * 0.6);
          g.ellipse(ax1, ay1, 5, 5);
          g.fill(hA, 90, 100, fade);
          g.ellipse(ax1, ay1, 3, 3);
        }
      }
    }

    // ── Outer particle field ──────────────────────────────────────────────────
    function drawOuterField() {
      outerLayer.clear();
      const cx = outerLayer.width / 2,
        cy = outerLayer.height / 2;

      // Dissipative gas-cloud nebula. Survive (E) NO longer contributes —
      // the organism grows in fractal detail, but the surrounding haze stays put.
      // W (next-wave) is the only state that expands the field.
      // Positions and sizes are noise-driven so the cloud reads as amorphous gas,
      // not as 4 discrete cardinal blobs. 3-layer falloff per cloud = soft dissipation.
      outerLayer.noStroke();
      const seedR = mulberry32(genome.seed + 42);
      const baseOffsets: number[] = [];
      for (let i = 0; i < 20; i++) baseOffsets.push(seedR() * 1000);

      const nebCount = 9;
      for (let b = 0; b < nebCount; b++) {
        // Slow noise-driven drift — each blob walks its own path
        const off = baseOffsets[b];
        const ang = p.noise(off, time * 0.0008) * p.TWO_PI * 2;
        const radN = p.noise(off + 200, time * 0.0010);
        const r = 90 + radN * (130 + genome.W * 14);
        const bx = cx + p.cos(ang) * r * baseChirality;
        const by = cy + p.sin(ang) * r;

        // Vary size per-blob using the seed — some clouds bigger, some smaller
        const sizeMix = 0.45 + p.noise(off + 400, time * 0.0006) * 0.95;
        const baseW = 220 * sizeMix;
        const baseH = 170 * sizeMix * (0.55 + (baseOffsets[b] % 0.5));
        const hue = (primaryHue + b * 10 + genome.W * 2) % 360;

        // 3-layer falloff: huge faint outer + medium + small denser core.
        // Lower alphas than before — gas reads as much softer.
        outerLayer.fill(hue, 50, 16, 7);
        outerLayer.ellipse(bx, by, baseW * 3.0, baseH * 3.0);
        outerLayer.fill(hue, 55, 22, 14);
        outerLayer.ellipse(bx, by, baseW * 1.8, baseH * 1.8);
        outerLayer.fill(hue, 60, 28, 22);
        outerLayer.ellipse(bx, by, baseW, baseH);
      }

      for (const pt of particles) {
        pt.angle +=
          pt.speed *
          (1 + waveInstability * p.noise(pt.noiseOffX, time * 0.003));
        const nx = p.noise(pt.noiseOffX + time * 0.003) - 0.5;
        const ny = p.noise(pt.noiseOffY + time * 0.003) - 0.5;
        const rp = pt.radius + nx * 20 * (1 + waveInstability * 1.8);
        const px = cx + p.cos(pt.angle) * rp + nx * 12;
        const py = cy + p.sin(pt.angle) * rp + ny * 12;

        // Corruption shifts particle hue toward red
        const hue = (primaryHue + pt.hueShift) % 360;
        const bri = 62 + p.noise(pt.noiseOffX, time * 0.005) * 30;
        const flicker =
          genome.C > 0 && p.noise(pt.noiseOffX, time * 0.025) > 0.88;

        if (!flicker) {
          outerLayer.noStroke();
          outerLayer.fill(hue, 62, bri, pt.alpha * 0.45);
          outerLayer.ellipse(px, py, pt.size * 3, pt.size * 3);
          outerLayer.fill(hue, 78, 100, pt.alpha);
          outerLayer.ellipse(px, py, pt.size, pt.size);
        } else {
          // Corruption flicker: particle briefly goes dim/dark
          outerLayer.fill(0, 0, 5, pt.alpha * 0.8);
          outerLayer.ellipse(px, py, pt.size * 1.5, pt.size * 1.5);
        }
      }
    }

    // ── Mid layer: branches + helices + corruption scars ─────────────────────
    function drawMidLayer() {
      midLayer.clear();
      const cx = midLayer.width / 2,
        cy = midLayer.height / 2;
      // Branch base length: E makes them slightly longer, W slightly longer too
      const baseLen =
        55 + Math.min(genome.E, 8) * 7 + Math.min(genome.W, 6) * 3;

      // Per-NFT radial symmetry: most spread evenly across TWO_PI,
      // but some viruses cluster their branches in 2, 3, or 4 sectors.
      const symRange = p.TWO_PI / baseSymmetry;
      for (let i = 0; i < branchCount; i++) {
        const symT = (i / branchCount) * symRange;
        const symSector = Math.floor(i / Math.max(1, Math.ceil(branchCount / baseSymmetry)));
        const ba =
          symT + (symSector * symRange) + time * 0.005 * baseChirality;
        // Seed-baked asymmetry (independent of corruption) — some viruses are
        // naturally lopsided even at clean state.
        const baseAsym =
          baseAsymmetryBias > 0
            ? p.noise(i * 2.3, time * 0.0008) * baseAsymmetryBias * p.PI
            : 0;
        // Corruption asymmetry on top
        const ao =
          genome.C > 0
            ? p.noise(i, genome.C, time * 0.001) * asymmetryBias * p.PI
            : 0;
        drawBranch(midLayer, cx, cy, ba + ao + baseAsym, baseLen, branchDepth, i);
      }

      // Helices along spiral arms
      for (let s = 0; s < spiralArms; s++) {
        const ha = (s / spiralArms) * p.TWO_PI + time * 0.007 + p.HALF_PI;
        const hLen = 72 + Math.min(genome.E, 8) * 8 + Math.min(genome.W, 8) * 5;
        const hcx = cx + p.cos(ha) * (coreRadius + 22);
        const hcy = cy + p.sin(ha) * (coreRadius + 22);
        drawHelix(
          midLayer,
          hcx,
          hcy,
          ha,
          hLen,
          Math.floor(helixSegments / 4),
          s,
        );
      }
      // Central helix bundle — 2 strands by default, 3 for the rare "triple-helix" NFTs.
      // The extra strand creates a denser DNA look that's instantly distinguishable.
      const helixAngleStep = p.TWO_PI / baseHelixStrands;
      for (let h = 0; h < baseHelixStrands; h++) {
        drawHelix(
          midLayer,
          cx,
          cy,
          time * 0.008 * baseChirality + h * helixAngleStep,
          coreRadius * (2.1 - h * 0.18),
          helixSegments,
          h,
        );
      }

      // Corruption arms — same fractal branch system as the virus, tinted crimson.
      // They interleave with the existing branches and feel like natural diseased growth.
      if (genome.C > 0) {
        const c = Math.min(genome.C, MAX_STATES);
        const armCount = Math.ceil(c / 3); // 1 arm at C=1, 5 at C=15
        const armLen = baseLen * (0.32 + c * 0.028); // short at first, grow with C
        const armDepth = Math.min(2 + Math.floor(c * 0.22), 5); // shallow → deep recursion

        // Temporarily reroute hue to crimson for these branches only
        const savedPrimary = primaryHue;
        const savedSecondary = secondaryHue;
        primaryHue = c < 5 ? 10 : c < 10 ? 4 : 0; // warm red → deep crimson
        secondaryHue = (primaryHue + 20) % 360;

        for (let i = 0; i < armCount; i++) {
          // Interleave between existing branches at offset angles
          const ba =
            ((i + 0.5) / armCount) * p.TWO_PI +
            time * 0.005 +
            p.noise(i * 8.1, genome.C, time * 0.0006) * 0.7;
          drawBranch(midLayer, cx, cy, ba, armLen, armDepth, branchCount + i);
        }

        primaryHue = savedPrimary;
        secondaryHue = savedSecondary;
      }
    }

    // ── Core ──────────────────────────────────────────────────────────────────
    function drawCore() {
      coreLayer.clear();
      const cx = coreLayer.width / 2,
        cy = coreLayer.height / 2;

      // Pulse rhythm KEEPS evolving but the pulse SIZE caps at E=6 so the core
      // doesn't bloom beyond visual comfort. The breath rate (basePulseFreq) and
      // animation curve still feel alive — they just stop scaling outward.
      const eForPulse = Math.min(genome.E, 6);
      const breatheAmp = 0.08 + eForPulse * 0.012;
      const breathe = p.sin(time * 0.038 * basePulseFreq) * breatheAmp + 1;
      const r = coreRadius * breathe;
      const glowScale = 0.58 + eForPulse * 0.022;
      const glowAlpha = (1 + eForPulse * 0.08) * baseGlowIntensity;

      // Outer glow — 2 passes, scales with E
      coreLayer.noStroke();
      for (let g = 7; g > 0; g--) {
        const gr = r * g * glowScale;
        const hue = (primaryHue + g * 5) % 360;
        coreLayer.fill(hue, 72, 70, 5 * (8 - g) * glowAlpha);
        coreLayer.ellipse(cx, cy, gr * 2, gr * 2);
      }
      coreLayer.fill(primaryHue, 50, 100, 28 * glowAlpha);
      coreLayer.ellipse(cx, cy, r * 2.2, r * 2.2);
      coreLayer.fill(primaryHue, 42, 100, 18 * glowAlpha);
      coreLayer.ellipse(cx, cy, r * 3.0, r * 3.0);

      // Organic noise body. baseCoreVertices controls silhouette smoothness,
      // baseCoreLobes adds 0..3 protrusions for a non-circular base identity.
      coreLayer.fill(primaryHue, 66, 82, 170);
      coreLayer.beginShape();
      const V = baseCoreVertices;
      for (let i = 0; i < V; i++) {
        const a = (i / V) * p.TWO_PI;
        const nv = p.noise(
          p.cos(a) * 2 + 50,
          p.sin(a) * 2 + 50,
          time * 0.012 + genome.E * 0.25,
        );
        // Seed-derived radial lobes — adds permanent shape personality
        const lobe = baseCoreLobes > 0
          ? Math.cos(a * baseCoreLobes) * 0.10
          : 0;
        const warp =
          genome.C > 0
            ? (p.noise(a * 1.8, genome.C * 0.35, time * 0.018) - 0.5) *
              Math.min(genome.C, 6) *
              1.4
            : 0;
        const rad = r * (0.84 + nv * 0.24 + lobe) + warp;
        coreLayer.vertex(cx + p.cos(a) * rad, cy + p.sin(a) * rad);
      }
      coreLayer.endShape(p.CLOSE);

      // Inner layers — 1 pass
      coreLayer.fill(primaryHue, 40, 100, 55);
      coreLayer.ellipse(cx, cy, r * 1.1, r * 1.1);
      coreLayer.fill(primaryHue, 15, 100, 210);
      coreLayer.ellipse(cx, cy, r * 0.26, r * 0.26);

      // Inner orbiting nodes — base + E drives count; chirality flips spin
      const nodeCount = baseSpiralArms + Math.min(genome.E, 8);
      for (let n = 0; n < nodeCount; n++) {
        const na =
          (n / nodeCount) * p.TWO_PI +
          time * 0.028 * (n % 2 === 0 ? 1 : -1) * baseChirality;
        const nx = cx + p.cos(na) * r * 0.48;
        const ny = cy + p.sin(na) * r * 0.48;
        const nh = (secondaryHue + n * 18) % 360;
        coreLayer.fill(nh, 75, 100, 50);
        coreLayer.ellipse(nx, ny, 10, 10);
        coreLayer.fill(nh, 88, 100, 180);
        coreLayer.ellipse(nx, ny, 5, 5);
      }
    }

    // ── Corruption overlay — faint, narrow, organic ring just past the core ──
    // Much subtler than before: a thin irregular dark whisper at the edge of
    // the core only. No big donut, no heavy darkness. Feels like the void
    // touching the organism's membrane, not eating it.
    function drawGlitch() {
      if (genome.C === 0) return;
      glitchLayer.clear();
      const cx = glitchLayer.width / 2;
      const cy = glitchLayer.height / 2;
      const c = Math.min(genome.C, MAX_STATES);

      glitchLayer.noStroke();
      const breathe = 0.55 + p.sin(time * 0.022) * 0.45;
      const baseAlpha = Math.min(95, 14 + c * 5.5) * breathe;

      // Single narrow noise-rippled ring hugging the core membrane.
      // innerR almost touches the core; outerR is only slightly larger.
      const innerR = coreRadius * 0.96;
      const outerR = coreRadius * (1.18 + Math.min(c, 8) * 0.012);
      const verts = 96;
      glitchLayer.fill(0, 0, 0, baseAlpha);
      glitchLayer.beginShape();
      for (let i = 0; i < verts; i++) {
        const a = (i / verts) * p.TWO_PI;
        const nr = p.noise(p.cos(a) * 1.8, p.sin(a) * 1.8, time * 0.005 + genome.C * 0.4);
        const r = outerR + (nr - 0.5) * 14;
        glitchLayer.vertex(cx + p.cos(a) * r, cy + p.sin(a) * r);
      }
      glitchLayer.beginContour();
      for (let i = verts; i >= 0; i--) {
        const a = (i / verts) * p.TWO_PI;
        const nr = p.noise(p.cos(a) * 2.4 + 30, p.sin(a) * 2.4 + 30, time * 0.004);
        const r = innerR + (nr - 0.5) * 8;
        glitchLayer.vertex(cx + p.cos(a) * r, cy + p.sin(a) * r);
      }
      glitchLayer.endContour();
      glitchLayer.endShape(p.CLOSE);
    }

    // ── Background ────────────────────────────────────────────────────────────
    function drawBackground() {
      p.background(0, 0, 2, 255);
      const starRNG = mulberry32(genome.seed + 1);
      p.noStroke();
      // Per-NFT star density + faint hue tint
      const starHue = (basePrimaryHue + baseStarHueShift + 360) % 360;
      for (let i = 0; i < baseStarDensity; i++) {
        const sx = starRNG() * p.width,
          sy = starRNG() * p.height;
        const ss = starRNG() * 1.4,
          sa = starRNG() * 50 + 12;
        const flicker =
          p.noise(sx * 0.01, sy * 0.01, time * 0.004) > 0.93 ? 2 : 1;
        // Subtle tint — most stars stay near-white, occasional star picks up the tint
        const tintRoll = starRNG();
        if (tintRoll > 0.7) p.fill(starHue, 22, 100, sa * flicker);
        else p.fill(0, 0, 100, sa * flicker);
        p.ellipse(sx, sy, ss, ss);
      }

      // Corruption nebula REMOVED — no more red clouds in the background.
      // Revivals still corrupt: hue shift, red branches in mid layer, particle
      // flicker, broken helices, dark void erosion overlay.

      // Centre ambient glow — E removed entirely (organism's own core glow does
      // the survival visualization). Only W expands the ambient haze ring.
      for (let g = 5; g > 0; g--) {
        const gr = (6 - g) * 32 + genome.W * 4;
        p.fill((basePrimaryHue + 14) % 360, 52, 7, 6);
        p.ellipse(p.width / 2, p.height / 2, gr * 2, gr * 2);
      }
    }

    p.draw = function () {
      time++;
      frameSkip = (frameSkip + 1) % 3;

      drawBackground();
      drawOuterField(); // every frame — particles animate

      // Mid and core throttled: redraw every 3 frames for performance
      // (branches move slowly with noise — not noticeable at 3-frame skip)
      if (frameSkip === 0) {
        drawMidLayer();
        drawCore();
      }

      if (genome.C > 0 && frameSkip === 1) {
        drawGlitch();
      }

      p.push();
      p.blendMode(p.ADD);
      p.image(outerLayer, 0, 0);
      p.image(midLayer, 0, 0);
      p.image(coreLayer, 0, 0);
      p.pop();

      if (genome.C > 0) {
        p.push();
        p.blendMode(p.BLEND);
        p.image(glitchLayer, 0, 0);
        p.pop();
      }
    };
  };
}

// ─── React UI ─────────────────────────────────────────────────────────────────

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const p5Ref = useRef<p5 | null>(null);
  const controlsRef = useRef<SketchControls | null>(null);
  const [genome, setGenome] = useState<Genome>({
    nftIndex: 0,
    seed: nftSeed(0),
    E: 0,
    C: 0,
    W: 0,
    permadead: false,
    frozenW: 0,
  });
  const [inputVal, setInputVal] = useState("1");

  const onGenomeChange = useCallback((g: Genome) => {
    setGenome(g);
    setInputVal(String(g.nftIndex + 1));
  }, []);

  useEffect(() => {
    if (!containerRef.current || p5Ref.current) return;
    const sk = createSketch(controlsRef, onGenomeChange);
    p5Ref.current = new p5(sk, containerRef.current);
    return () => {
      p5Ref.current?.remove();
      p5Ref.current = null;
    };
  }, [onGenomeChange]);

  const fireKey = (key: string) =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

  return (
    <div
      style={{
        position: "relative",
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        background: "#000",
      }}
    >
      <div
        ref={containerRef}
        style={{ width: "100%", height: "100%", display: "block" }}
      />

      {/* Top-left: genome panel */}
      <div
        style={{
          position: "absolute",
          top: 18,
          left: 18,
          fontFamily: "monospace",
          fontSize: 11,
          color: "#ffffff99",
          lineHeight: 1.75,
          background: "rgba(0,0,0,0.5)",
          padding: "10px 16px",
          borderRadius: 6,
          backdropFilter: "blur(6px)",
          border: "1px solid rgba(255,255,255,0.06)",
          minWidth: 220,
        }}
      >
        <div
          style={{
            color: "#ffffff35",
            fontSize: 9,
            letterSpacing: "0.12em",
            marginBottom: 4,
          }}
        >
          NFT ORGANISM GENERATOR
        </div>
        <div
          style={{
            color: "#aaaaff",
            fontSize: 14,
            fontWeight: "bold",
            marginBottom: 4,
          }}
        >
          #{String(genome.nftIndex + 1).padStart(4, "0")} / {MAX_NFTS}
        </div>
        <div style={{ color: "#33334455", fontSize: 9, marginBottom: 8 }}>
          SEED {genome.seed.toString(16).toUpperCase().padStart(8, "0")}
        </div>
        <StatRow
          label="EVOL"
          val={genome.E}
          max={MAX_STATES}
          color="#88ffaa"
          char="█"
        />
        <StatRow
          label="CRPT"
          val={genome.C}
          max={MAX_STATES}
          color="#ff5555"
          char="▒"
        />
        <StatRow
          label="WAVE"
          val={genome.W}
          max={MAX_STATES}
          color="#ffaa22"
          char="▪"
        />
        {genome.permadead && (
          <div style={{ color: "#ff3366", fontSize: 10, marginTop: 6, letterSpacing: "0.1em" }}>
            ☠ PERMADEAD · WAVE FROZEN AT {genome.frozenW}
          </div>
        )}
      </div>

      {/* Top-right: navigator */}
      <div
        style={{
          position: "absolute",
          top: 18,
          right: 18,
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontFamily: "monospace",
        }}
      >
        <NavBtn
          label="◀◀"
          onClick={() => controlsRef.current?.setNFTIndex(0)}
        />
        <NavBtn
          label="◀"
          onClick={() => controlsRef.current?.setNFTIndex(genome.nftIndex - 1)}
        />
        <input
          type="number"
          min={1}
          max={MAX_NFTS}
          value={inputVal}
          onChange={(e) => {
            setInputVal(e.target.value);
            const n = parseInt(e.target.value, 10);
            if (!isNaN(n) && n >= 1 && n <= MAX_NFTS)
              controlsRef.current?.setNFTIndex(n - 1);
          }}
          style={{
            width: 68,
            background: "rgba(0,0,0,0.6)",
            border: "1px solid #8888ff44",
            color: "#aaaaff",
            fontFamily: "monospace",
            fontSize: 12,
            padding: "5px 8px",
            borderRadius: 4,
            textAlign: "center",
            outline: "none",
          }}
        />
        <NavBtn
          label="▶"
          onClick={() => controlsRef.current?.setNFTIndex(genome.nftIndex + 1)}
        />
        <NavBtn
          label="▶▶"
          onClick={() => controlsRef.current?.setNFTIndex(MAX_NFTS - 1)}
        />
        <NavBtn
          label="⟳ RND"
          onClick={() => controlsRef.current?.randomNFT()}
          color="#cc88ff"
        />
      </div>

      {/* Bottom-right: action buttons */}
      <div
        style={{
          position: "absolute",
          bottom: 22,
          right: 22,
          display: "flex",
          gap: 8,
          fontFamily: "monospace",
          alignItems: "center",
        }}
      >
        <ActionBtn
          label="◀ BACK"
          color="#8888ff"
          onClick={() => fireKey("B")}
        />
        <ActionBtn
          label={`SURVIVE [S] ${genome.E}/${MAX_STATES}`}
          color="#44ffaa"
          onClick={() => fireKey("S")}
          disabled={genome.E >= MAX_STATES}
        />
        <ActionBtn
          label={`REVIVE [D] ${genome.C}/${MAX_STATES}`}
          color="#ff5555"
          onClick={() => fireKey("D")}
          disabled={genome.C >= MAX_STATES}
        />
        <ActionBtn
          label={`NEXT WAVE [N] ${genome.W}/${MAX_STATES}`}
          color="#ffaa22"
          onClick={() => fireKey("N")}
          disabled={genome.W >= MAX_STATES || genome.permadead}
        />
        <ActionBtn
          label={genome.permadead ? `RESURRECT [P]` : `PERMADEAD [P]`}
          color={genome.permadead ? "#666" : "#ff3366"}
          onClick={() => fireKey("P")}
        />
      </div>
    </div>
  );
}

function StatRow({
  label,
  val,
  max,
  color,
  char,
}: {
  label: string;
  val: number;
  max: number;
  color: string;
  char: string;
}) {
  return (
    <div style={{ color: val > 0 ? color : "#2a2a3a" }}>
      {label}&nbsp;&nbsp;{val > 0 ? char.repeat(Math.min(val, 15)) : "—"}&nbsp;
      {val > 0 ? `[${val}/${max}]` : ""}
    </div>
  );
}

function NavBtn({
  label,
  onClick,
  color = "#8888ff",
}: {
  label: string;
  onClick: () => void;
  color?: string;
}) {
  const [hov, setHov] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        background: hov ? `${color}18` : "rgba(0,0,0,0.6)",
        border: `1px solid ${hov ? color : color + "44"}`,
        color,
        fontFamily: "monospace",
        fontSize: 10,
        padding: "5px 10px",
        borderRadius: 4,
        cursor: "pointer",
        backdropFilter: "blur(6px)",
        transition: "all 0.12s",
      }}
    >
      {label}
    </button>
  );
}

function ActionBtn({
  label,
  color,
  onClick,
  disabled,
}: {
  label: string;
  color: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const [hov, setHov] = useState(false);
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        background: hov && !disabled ? `${color}18` : "rgba(0,0,0,0.6)",
        border: `1px solid ${hov && !disabled ? color : color + "33"}`,
        color: disabled ? "#333" : color,
        fontFamily: "monospace",
        fontSize: 11,
        letterSpacing: "0.06em",
        padding: "7px 14px",
        borderRadius: 4,
        cursor: disabled ? "not-allowed" : "pointer",
        backdropFilter: "blur(6px)",
        transition: "all 0.12s",
      }}
    >
      {label}
    </button>
  );
}
