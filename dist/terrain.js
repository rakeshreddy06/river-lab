"use strict";

(() => {
  const GRAVITY = 9.81;
  const TAU = 2 * Math.PI;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const mix = (a, b, fraction) => a + (b - a) * fraction;

  function grain(x, y, seed = 0) {
    const hash = Math.imul(x + 173 * seed, 374761393) + Math.imul(y, 668265263);
    const scrambled = Math.imul(hash ^ (hash >>> 13), 1274126177);
    return ((scrambled ^ (scrambled >>> 16)) >>> 0) / 4294967295;
  }

  function noise(x, y, seed) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const dx = x - ix;
    const dy = y - iy;
    const u = dx * dx * (3 - 2 * dx);
    const v = dy * dy * (3 - 2 * dy);
    return mix(mix(grain(ix, iy, seed), grain(ix + 1, iy, seed), u),
      mix(grain(ix, iy + 1, seed), grain(ix + 1, iy + 1, seed), u), v);
  }

  const landscapes = {
    valley: { seed: 3, gridWidth: 720, gridHeight: 405, cell: 125, relief: 165, slope: 30, bank: 1.15, width: 1.05, discharge: 22000, depth: 1.65, lakes: true }
  };

  function channelCenter(x) {
    const bend = Math.sin(TAU * (2.4 * x - 0.15));
    const secondary = Math.sin(TAU * (5.1 * x + 0.35));
    const spur = (noise(x * 7.5, 4.2, 3) - 0.5) * 0.14;
    return 0.45 + 0.10 * x + 0.11 * bend + 0.045 * secondary + spur;
  }

  // Lakes sit on the river corridors (like real mountain valley lakes), so the river
  // feeds each lake and drains out over its downstream sill instead of spilling away.
  function carveLakes(engine, sites, seed) {
    const { width, height, bed, water } = engine;
    const within = (x, y) => x >= 2 && x < width - 2 && y >= 2 && y < height - 2;

    for (let idx = 0; idx < sites.length; idx++) {
      const site = sites[idx];
      const cx = clamp(Math.round(site.x), site.rx + 4, width - site.rx - 5);
      const cy = clamp(Math.round(site.y), site.ry + 4, height - site.ry - 5);
      const shape = (x, y) => {
        const wobble = 0.86 + 0.28 * noise(x * 0.12, y * 0.12, seed + idx * 17);
        return Math.hypot((x - cx) / site.rx, (y - cy) / site.ry) / wobble;
      };

      // The lowest point on the shoreline is the outlet sill (where the river leaves).
      let sill = Infinity;
      for (let y = cy - site.ry - 6; y <= cy + site.ry + 6; y++) {
        for (let x = cx - site.rx - 6; x <= cx + site.rx + 6; x++) {
          if (!within(x, y)) continue;
          const d = shape(x, y);
          if (d >= 1.0 && d <= 1.18) sill = Math.min(sill, bed[y * width + x]);
        }
      }
      if (!Number.isFinite(sill)) continue;
      const surface = sill + 0.35;

      for (let y = cy - site.ry - 6; y <= cy + site.ry + 6; y++) {
        for (let x = cx - site.rx - 6; x <= cx + site.rx + 6; x++) {
          if (!within(x, y)) continue;
          const d = shape(x, y);
          if (d >= 1) continue;
          const i = y * width + x;
          const bowl = (1 - d * d) ** 1.3;
          const target = sill - site.depth * bowl;
          const blend = clamp((1 - d) / 0.4, 0, 1);
          const eased = blend * blend * (3 - 2 * blend);
          bed[i] = Math.min(bed[i], mix(bed[i], target, eased));
          water[i] = Math.max(water[i], surface - bed[i]);
        }
      }
    }
  }

  function buildWatershed(engine) {
    const model = landscapes.valley;
    if (model.gridWidth !== engine.width || model.gridHeight !== engine.height) {
      engine.allocate(model.gridWidth, model.gridHeight);
    }
    const { width, height, bed, water, east, south, sediment } = engine;
    engine.source = [];
    engine.sourceX = Math.floor(0.035 * width);
    engine.sourceY = (height - 1) * channelCenter(engine.sourceX / (width - 1));
    engine.outletY = (height - 1) * channelCenter(1);
    engine.name = "valley";
    engine.cell = model.cell;
    engine.inflow = model.discharge;
    engine.rain = model.rain ?? 75;
    engine.roughness = model.roughness ?? 0.035;
    engine.season ??= "summer";
    engine.erosion ??= true;
    engine.time = 0;
    engine.outflow = 0;
    engine.waveSpeed = 6;
    east.fill(0);
    south.fill(0);
    sediment.fill(0);

    const midline = Array.from({ length: width }, (_, x) => (height - 1) * channelCenter(x / (width - 1)));
    const nwTrib = Array.from({ length: width }, (_, x) => {
      const u = x / (width - 1);
      if (u > 0.46) return midline[x];
      const t = clamp((u - 0.06) / 0.40, 0, 1);
      const s = t * t * (3 - 2 * t);
      const bend = 0.08 * Math.sin(TAU * (3.1 * t + 0.15)) + (noise(u * 9, 1.7, 11) - 0.5) * 0.09;
      return mix((0.14 + bend * (1 - 0.4 * t)) * (height - 1), midline[x], s);
    });
    const swTrib = Array.from({ length: width }, (_, x) => {
      const u = x / (width - 1);
      if (u > 0.58) return midline[x];
      const t = clamp((u - 0.08) / 0.50, 0, 1);
      const s = t * t * (3 - 2 * t);
      const bend = 0.085 * Math.cos(TAU * (2.8 * t - 0.1)) + (noise(u * 8, 5.3, 19) - 0.5) * 0.09;
      return mix((0.85 + bend * (1 - 0.4 * t)) * (height - 1), midline[x], s);
    });
    const northPeakTrib = Array.from({ length: height }, (_, y) => {
      const joinX = Math.round(0.68 * (width - 1));
      const joinY = midline[joinX];
      const startY = Math.round(0.06 * (height - 1));
      if (y > joinY) return joinX;
      const t = clamp((y - startY) / Math.max(1, joinY - startY), 0, 1);
      const s = t * t * (3 - 2 * t);
      const bend = 0.075 * Math.sin(TAU * (2.7 * t + 0.2)) + (noise(t * 7, 2.9, 27) - 0.5) * 0.08;
      return mix((0.44 + bend * (1 - 0.35 * t)) * (width - 1), joinX, s);
    });
    const southPassTrib = Array.from({ length: height }, (_, y) => {
      const joinX = Math.round(0.82 * (width - 1));
      const joinY = midline[joinX];
      const startY = Math.round(0.93 * (height - 1));
      if (y < joinY) return joinX;
      const t = clamp((startY - y) / Math.max(1, startY - joinY), 0, 1);
      const s = t * t * (3 - 2 * t);
      const bend = 0.075 * Math.cos(TAU * (2.6 * t - 0.15)) + (noise(t * 7, 6.1, 31) - 0.5) * 0.08;
      return mix((0.58 + bend * (1 - 0.35 * t)) * (width - 1), joinX, s);
    });

    const nwX = Math.round(0.07 * (width - 1));
    const swX = Math.round(0.09 * (width - 1));
    const npY = Math.round(0.07 * (height - 1));
    const spY = Math.round(0.92 * (height - 1));

    engine.inlets = [
      { x: engine.sourceX, y: engine.sourceY, label: "West Inlet" },
      { x: nwX, y: nwTrib[nwX], label: "NW Alpine" },
      { x: swX, y: swTrib[swX], label: "SW Ridge" },
      { x: Math.round(northPeakTrib[npY]), y: npY, label: "North Peak" },
      { x: Math.round(southPassTrib[spY]), y: spY, label: "South Pass" }
    ];

    const distScale = 2.05;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const u = x / (width - 1);
        const v = y / (height - 1);
        const gradient = (midline[Math.min(width - 1, x + 1)] - midline[Math.max(0, x - 1)]) / 2;
        let distance = Math.abs(y - midline[x]) / (distScale * Math.hypot(1, gradient));
        let rightBank = y > midline[x] ? 1 : -1;
        let inBranch = false;
        let branchLift = 0;

        if (u >= 0.06 && u <= 0.46) {
          const g = (nwTrib[Math.min(width - 1, x + 1)] - nwTrib[Math.max(0, x - 1)]) / 2;
          const d = Math.abs(y - nwTrib[x]) / (distScale * Math.hypot(1, g)) / 0.76;
          if (d < distance) {
            distance = d; rightBank = y > nwTrib[x] ? 1 : -1; inBranch = true;
            const prog = clamp((u - 0.06) / 0.40, 0, 1);
            branchLift = 92 * (1 - prog) ** 1.15;
          }
        }
        if (u >= 0.08 && u <= 0.58) {
          const g = (swTrib[Math.min(width - 1, x + 1)] - swTrib[Math.max(0, x - 1)]) / 2;
          const d = Math.abs(y - swTrib[x]) / (distScale * Math.hypot(1, g)) / 0.74;
          if (d < distance) {
            distance = d; rightBank = y > swTrib[x] ? 1 : -1; inBranch = true;
            const prog = clamp((u - 0.08) / 0.50, 0, 1);
            branchLift = 72 * (1 - prog) ** 1.15;
          }
        }
        const npJoinY = midline[Math.round(0.68 * (width - 1))];
        if (y >= npY - 2 && y <= npJoinY) {
          const g = (northPeakTrib[Math.min(height - 1, y + 1)] - northPeakTrib[Math.max(0, y - 1)]) / 2;
          const d = Math.abs(x - northPeakTrib[y]) / (distScale * Math.hypot(1, g)) / 0.72;
          if (d < distance) {
            distance = d; rightBank = x > northPeakTrib[y] ? 1 : -1; inBranch = true;
            const prog = clamp((y - npY) / Math.max(1, npJoinY - npY), 0, 1);
            branchLift = 115 * (1 - prog) ** 1.1;
          }
        }
        const spJoinY = midline[Math.round(0.82 * (width - 1))];
        if (y >= spJoinY && y <= spY + 2) {
          const g = (southPassTrib[Math.min(height - 1, y + 1)] - southPassTrib[Math.max(0, y - 1)]) / 2;
          const d = Math.abs(x - southPassTrib[y]) / (distScale * Math.hypot(1, g)) / 0.72;
          if (d < distance) {
            distance = d; rightBank = x > southPassTrib[y] ? 1 : -1; inBranch = true;
            const prog = clamp((spY - y) / Math.max(1, spY - spJoinY), 0, 1);
            branchLift = 85 * (1 - prog) ** 1.15;
          }
        }

        const shelf = noise(u * 14, rightBank * 4, model.seed);
        const gorge = 0.65 + 0.85 * noise(u * 9, v * 6, model.seed + 5);
        const channelWidth = model.width * gorge * (1.35 + 1.85 * shelf + 0.65 * noise(u * 40, rightBank, model.seed));
        const transverse = rightBank * distance / channelWidth;
        const barPhase = u * 6.1 + 0.28 * Math.sin(u * 17);
        const barCenter = 0.31 * Math.cos(u * 21);
        const bars = 1.55 * Math.max(0, Math.sin(barPhase * TAU)) ** 3
          * Math.exp(-((transverse - barCenter) ** 2) / 0.105);
        const channel = (distance / channelWidth) ** 2;
        const bank = model.bank * Math.min(2.3, channel) + bars;
        // Mountain spurs jut into river bends so corridors narrow into gorges and widen into basins.
        const spurWidth = 22 + 18 * noise(u * 11, v * 9, model.seed + 7);
        const hillExtent = clamp((distance - channelWidth * 0.85) / spurWidth, 0, 1);

        const region = noise(6.4 * u, 4.0 * v, model.seed + 11);
        const biomeVar = noise(3.2 * u + 1.5, 2.4 * v + 2.1, model.seed + 23);
        const massif = clamp((region - 0.12) / 0.55, 0, 1);
        const massifSmooth = massif * massif * (3 - 2 * massif);
        const ranges = noise(15.0 * u, 9.5 * v, model.seed);
        const peaks = noise(26 * u + 1.4 * ranges, 17 * v, model.seed + 1);
        const micro = noise(46 * u, 30 * v, model.seed + 2);
        const ridge = 1 - Math.abs(2 * noise(8.2 * u + ranges * 0.8, 5.8 * v + peaks * 0.6, model.seed + 3) - 1);
        const alpineBoost = 1 + 0.42 * Math.max(0, 0.42 - v) + 0.24 * Math.max(0, v - 0.64);
        const mountainCover = 0.48 + 0.52 * massifSmooth;
        const slope = hillExtent ** (biomeVar > 0.6 ? 1.0 : 1.2);
        let hills = 1.48 * model.relief * alpineBoost * mountainCover * slope * (0.20 + 0.42 * ranges + 0.26 * peaks + 0.08 * micro + 0.28 * ridge ** 2);
        if (biomeVar > 0.58 && hills > 20) hills += Math.sin(hills * 0.19) * 3.2 * slope;

        // Cascades and stepped mountain valley floors along the entire flow path.
        const cascade = 8 * Math.sin(TAU * 3.2 * u) + 5 * (noise(u * 10, 2.5, model.seed + 13) - 0.5);
        const mainElevation = 96 * (1 - u) ** 1.18 + cascade;
        bed[i] = 8 + mainElevation + branchLift + bank + hills;
        const wet = x >= engine.sourceX - 2 || inBranch;
        const initialDepth = (model.depth ?? 0.85) + 0.11 * noise(u * 13, 7, model.seed);
        water[i] = wet ? Math.max(0, initialDepth - bank - hills) : 0;
        for (const inlet of engine.inlets) {
          if (Math.abs(x - inlet.x) <= 1.2 && Math.abs(y - inlet.y) <= 1.4) {
            engine.source.push(i);
            break;
          }
        }
        if (x === width - 1 && water[i] > 0.0001) {
          east[i] = 0.8 * water[i] * Math.sqrt(GRAVITY * water[i]);
        }
      }
    }
    if (model.lakes) {
      const col = (u) => Math.round(u * (width - 1));
      const row = (v) => Math.round(v * (height - 1));
      const lakeSites = [
        { x: col(0.24), y: midline[col(0.24)], rx: 24, ry: 15, depth: 5.0 },
        { x: col(0.52), y: midline[col(0.52)], rx: 30, ry: 18, depth: 6.0 },
        { x: col(0.91), y: midline[col(0.91)], rx: 24, ry: 15, depth: 5.0 },
        { x: col(0.22), y: nwTrib[col(0.22)], rx: 18, ry: 12, depth: 4.5 },
        { x: col(0.30), y: swTrib[col(0.30)], rx: 20, ry: 13, depth: 4.5 },
        { x: northPeakTrib[row(0.30)], y: row(0.30), rx: 14, ry: 18, depth: 4.5 },
        { x: southPassTrib[row(0.80)], y: row(0.80), rx: 14, ry: 16, depth: 4.5 }
      ];
      carveLakes(engine, lakeSites, model.seed);
    }
  }

  globalThis.RiverTerrain = { landscapes, buildWatershed, clamp, mix, grain, noise };
})();
