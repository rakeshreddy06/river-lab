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
    valley: { seed: 3, gridWidth: 400, gridHeight: 400, cell: 125, relief: 160, slope: 36, bank: 1.3, width: 1.25, discharge: 12000, depth: 1.6, lakes: true },
    canyon: { seed: 18, relief: 156, slope: 37, bank: 2.3, width: 0.8, discharge: 46 },
    plain: { seed: 25, relief: 21, slope: 9, bank: 0.7, width: 1.5, discharge: 24, lakes: true },
    grandcanyon: { seed: 64, relief: 185, slope: 34, bank: 2.8, width: 0.78, discharge: 72 },
    amazon: { seed: 77, relief: 16, slope: 6, bank: 0.55, width: 2.15, discharge: 115, roughness: 0.032, depth: 1.25, lakes: true },
    himalayas: { seed: 91, relief: 235, slope: 48, bank: 2.4, width: 0.72, discharge: 54, roughness: 0.042, lakes: true }
  };

  function channelCenter(x, name) {
    const freq = name === "valley" ? 2.65 : 1.7;
    const bend = Math.sin(TAU * (freq * x - 0.15));
    const riffle = Math.sin(TAU * (3.55 * x + 0.22));
    const amplitude = name === "amazon" ? 0.205 : name === "grandcanyon" ? 0.165 : name === "valley" ? 0.165 : name === "plain" ? 0.157 : 0.13;
    const oxbow = name === "amazon" ? 0.042 * Math.sin(TAU * (2.6 * x + 0.1)) : 0;
    return 0.31 + 0.41 * x + amplitude * bend + 0.036 * riffle + oxbow;
  }

  class RiverEngine {
    constructor(width = 400, height = 400, cell = 125) {
      this.allocate(width, height);
      this.cell = cell;
      this.reset();
    }

    allocate(width, height) {
      this.width = width;
      this.height = height;
      this.size = width * height;
      for (const key of ["bed", "water", "east", "south", "surface", "available", "speedX", "speedY"]) {
        this[key] = new Float64Array(this.size);
      }
    }

    reset(name = "valley") {
      const model = landscapes[name];
      const nextWidth = model.gridWidth ?? 432;
      const nextHeight = model.gridHeight ?? 252;
      if (nextWidth !== this.width || nextHeight !== this.height) this.allocate(nextWidth, nextHeight);
      const { width, height, bed, water, east, south } = this;
      this.source = [];
      this.sourceX = Math.floor(0.035 * width);
      this.sourceY = (height - 1) * channelCenter(this.sourceX / (width - 1), name);
      this.outletY = (height - 1) * channelCenter(1, name);
      this.name = name;
      this.cell = model.cell ?? 4;
      this.inflow = model.discharge;
      this.rain = model.rain ?? 75;
      this.roughness = model.roughness ?? 0.035;
      this.time = 0;
      this.outflow = 0;
      this.waveSpeed = 6;
      east.fill(0);
      south.fill(0);
      const midline = Array.from({ length: width }, (_, x) => (height - 1) * channelCenter(x / (width - 1), name));
      const multiRiver = name === "valley";
      const northTrib = multiRiver ? Array.from({ length: width }, (_, x) => {
        const u = x / (width - 1);
        if (u > 0.50) return midline[x];
        const t = clamp((u - 0.05) / 0.45, 0, 1);
        const start = (0.12 + 0.035 * Math.sin(u * 21)) * (height - 1);
        return mix(start, midline[x], t * t);
      }) : null;
      const southTrib = multiRiver ? Array.from({ length: width }, (_, x) => {
        const u = x / (width - 1);
        if (u > 0.72) return midline[x];
        const t = clamp((u - 0.11) / 0.61, 0, 1);
        const start = (0.87 + 0.035 * Math.cos(u * 18)) * (height - 1);
        return mix(start, midline[x], t * t);
      }) : null;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const u = x / (width - 1);
          const v = y / (height - 1);
          const gradient = (midline[Math.min(width - 1, x + 1)] - midline[Math.max(0, x - 1)]) / 2;
          const mainDist = Math.abs(y - midline[x]) / (height / 126 * Math.hypot(1, gradient));
          let distance = mainDist;
          let rightBank = y > midline[x] ? 1 : -1;
          let widthScale = 1;
          if (multiRiver) {
            if (u >= 0.05 && u <= 0.50) {
              const gN = (northTrib[Math.min(width - 1, x + 1)] - northTrib[Math.max(0, x - 1)]) / 2;
              const dN = Math.abs(y - northTrib[x]) / (height / 126 * Math.hypot(1, gN)) / 0.68;
              if (dN < distance) { distance = dN; rightBank = y > northTrib[x] ? 1 : -1; widthScale = 0.68; }
            }
            if (u >= 0.11 && u <= 0.72) {
              const gS = (southTrib[Math.min(width - 1, x + 1)] - southTrib[Math.max(0, x - 1)]) / 2;
              const dS = Math.abs(y - southTrib[x]) / (height / 126 * Math.hypot(1, gS)) / 0.64;
              if (dS < distance) { distance = dS; rightBank = y > southTrib[x] ? 1 : -1; widthScale = 0.64; }
            }
          }
          const shelf = noise(u * 11, rightBank * 4, model.seed);
          const channelWidth = model.width * (1.65 + 2.3 * shelf + 0.76 * noise(u * 40, rightBank, model.seed));
          const transverse = rightBank * distance / channelWidth;
          // Gravel bars divide the current and create shallow margins at bends.
          const barPhase = u * 6.1 + 0.28 * Math.sin(u * 17);
          const barCenter = 0.31 * Math.cos(u * 21);
          const bars = 1.55 * Math.max(0, Math.sin(barPhase * TAU)) ** 3
            * Math.exp(-((transverse - barCenter) ** 2) / 0.105);
          const channel = (distance / channelWidth) ** 2;
          const bank = model.bank * Math.min(2.3, channel) + bars;
          const hillExtent = clamp((distance - channelWidth) / (multiRiver ? 28 : 36), 0, 1);
          const folds = noise(9 * u, 7 * v, model.seed);
          const ridges = noise(18 * u + 2 * folds, 13 * v, model.seed + 1);
          const detail = noise(46 * u, 31 * v, model.seed + 2);
          const macro = multiRiver ? 0.68 + 0.62 * noise(3.2 * u, 3.2 * v, model.seed + 9) : 1;
          const slope = hillExtent ** (name === "canyon" || name === "grandcanyon" || name === "himalayas" ? 0.9 : 1.3);
          const ravine = 1 - Math.abs(2 * noise(5.2 * u + folds, 4.8 * v + ridges, model.seed + 3) - 1);
          const ridgeWeight = name === "himalayas" ? 0.52 * ravine ** 2 : 0.26 * ravine ** 3;
          let hills = 1.48 * model.relief * macro * slope * (0.14 + 0.47 * folds + 0.42 * ridges + 0.15 * detail + ridgeWeight);
          if (name === "grandcanyon") hills += Math.sin(hills * 0.24) * 2.8;
          bed[i] = 4 + model.slope * (1 - u) + bank + hills;
          const inMain = x >= this.sourceX - 2;
          const inTribN = multiRiver && u >= 0.05 && u <= 0.50 && widthScale === 0.68;
          const inTribS = multiRiver && u >= 0.11 && u <= 0.72 && widthScale === 0.64;
          const wet = inMain || inTribN || inTribS;
          const initialDepth = (model.depth ?? 0.85) + 0.11 * noise(u * 13, 7, model.seed);
          water[i] = wet ? Math.max(0, initialDepth - bank - hills) : 0;
          const isMainSrc = Math.abs(x - this.sourceX) <= 1 && Math.abs(y - this.sourceY) <= 1.4;
          const isTribNSrc = multiRiver && Math.abs(x - Math.floor(0.06 * width)) <= 1 && Math.abs(y - northTrib[Math.floor(0.06 * width)]) <= 1.4;
          const isTribSSrc = multiRiver && Math.abs(x - Math.floor(0.12 * width)) <= 1 && Math.abs(y - southTrib[Math.floor(0.12 * width)]) <= 1.4;
          if (isMainSrc || isTribNSrc || isTribSSrc) {
            this.source.push(i);
          }
          // The downstream end of the domain is open around the channel mouth.
          if (x === width - 1 && Math.abs(y - this.outletY) <= height * 0.095) {
            east[i] = 0.8 * water[i] * Math.sqrt(GRAVITY * water[i]);
          }
        }
      }
      if (model.lakes) this.carveLakes(name, midline, model.seed);
      this.readFlow();
      this.outflow = this.outletDischarge();
    }

    carveLakes(name, midline, seed) {
      const { width, height, bed, water } = this;
      const specs = name === "valley"
        ? [
          { u: 0.18, yFrac: 0.30, rx: 16, ry: 14, depth: 5.2 },
          { u: 0.31, side: 1, offset: 48, rx: 24, ry: 21, depth: 5.8 },
          { u: 0.46, yFrac: 0.72, rx: 22, ry: 19, depth: 5.6 },
          { u: 0.58, side: -1, offset: 52, rx: 26, ry: 22, depth: 6.2 },
          { u: 0.75, side: 1, offset: 42, rx: 21, ry: 18, depth: 5.2 },
          { u: 0.86, yFrac: 0.26, rx: 17, ry: 15, depth: 4.8 }
        ]
        : name === "amazon"
          ? [
            { u: 0.30, side: 1, offset: 27, rx: 18, ry: 10, depth: 3.4 },
            { u: 0.57, side: -1, offset: 26, rx: 20, ry: 11, depth: 3.6 },
            { u: 0.79, side: 1, offset: 23, rx: 15, ry: 9, depth: 3.1 }
          ]
          : name === "himalayas"
            ? [
              { u: 0.36, side: 1, offset: 21, rx: 13, ry: 9, depth: 4.2 },
              { u: 0.68, side: -1, offset: 22, rx: 14, ry: 9, depth: 4.4 }
            ]
            : [
              { u: 0.34, side: 1, offset: 24, rx: 16, ry: 10, depth: 3.2 },
              { u: 0.68, side: -1, offset: 24, rx: 17, ry: 10, depth: 3.4 }
            ];

      for (let idx = 0; idx < specs.length; idx++) {
        const spec = specs[idx];
        const cx = Math.round(spec.u * (width - 1));
        const baseY = spec.yFrac != null ? spec.yFrac * (height - 1) : midline[cx] + spec.side * spec.offset;
        const cy = clamp(Math.round(baseY), spec.ry + 6, height - spec.ry - 7);
        let floor = Infinity;
        for (let y = cy - spec.ry; y <= cy + spec.ry; y++) {
          for (let x = cx - spec.rx; x <= cx + spec.rx; x++) {
            const dx = (x - cx) / spec.rx;
            const dy = (y - cy) / spec.ry;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.72) floor = Math.min(floor, bed[y * width + x]);
          }
        }
        const basinLevel = floor - spec.depth * 0.45;
        for (let y = cy - spec.ry - 4; y <= cy + spec.ry + 4; y++) {
          for (let x = cx - spec.rx - 4; x <= cx + spec.rx + 4; x++) {
            if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2) continue;
            const wobble = 0.88 + 0.24 * noise(x * 0.14, y * 0.14, seed + idx * 17);
            const dist = Math.hypot((x - cx) / spec.rx, (y - cy) / spec.ry) / wobble;
            if (dist >= 1) continue;
            const i = y * width + x;
            const bowl = (1 - dist * dist) ** 1.6;
            const target = basinLevel - spec.depth * 0.55 * bowl;
            bed[i] = mix(bed[i], Math.min(bed[i], target), bowl);
          }
        }
        let rim = Infinity;
        for (let y = cy - spec.ry - 4; y <= cy + spec.ry + 4; y++) {
          for (let x = cx - spec.rx - 4; x <= cx + spec.rx + 4; x++) {
            if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2) continue;
            const wobble = 0.88 + 0.24 * noise(x * 0.14, y * 0.14, seed + idx * 17);
            const dist = Math.hypot((x - cx) / spec.rx, (y - cy) / spec.ry) / wobble;
            if (dist >= 0.9 && dist <= 1.08) rim = Math.min(rim, bed[y * width + x]);
          }
        }
        const surface = rim - 0.15;
        for (let y = cy - spec.ry - 4; y <= cy + spec.ry + 4; y++) {
          for (let x = cx - spec.rx - 4; x <= cx + spec.rx + 4; x++) {
            if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2) continue;
            const wobble = 0.88 + 0.24 * noise(x * 0.14, y * 0.14, seed + idx * 17);
            const dist = Math.hypot((x - cx) / spec.rx, (y - cy) / spec.ry) / wobble;
            if (dist < 1) {
              const i = y * width + x;
              water[i] = Math.max(water[i], surface - bed[i]);
            }
          }
        }
      }
    }

    stableStep() {
      return Math.min(0.04 * this.cell, 0.32 * this.cell / this.waveSpeed);
    }

    advance(dt = this.stableStep()) {
      const { width, height, cell, bed, water, east, south, surface, available } = this;
      const stepInCells = dt / cell;
      const injection = this.inflow * dt / (this.source.length * cell ** 2);
      const rainDepth = this.rain * dt / 3600000;
      for (const i of this.source) water[i] += injection;
      for (let i = 0; i < this.size; i++) {
        water[i] += rainDepth;
        surface[i] = bed[i] + water[i];
      }

      const drive = GRAVITY * stepInCells;
      const drag = GRAVITY * dt * this.roughness ** 2;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          if (x < width - 1) {
            east[i] = this.faceDischarge(i, i + 1, east[i], drive, drag);
          } else {
            const depth = water[i];
            east[i] = Math.abs(y - this.outletY) <= height * 0.095
              ? 0.8 * depth * Math.sqrt(GRAVITY * depth) : 0;
          }
          if (y < height - 1) south[i] = this.faceDischarge(i, i + width, south[i], drive, drag);
        }
      }

      // Limit the combined outgoing flux at each donor to the water it holds.
      for (let i = 0; i < this.size; i++) {
        const x = i % width;
        const west = x > 0 ? east[i - 1] : 0;
        const north = i >= width ? south[i - width] : 0;
        const outgoing = stepInCells * (Math.max(0, east[i]) + Math.max(0, south[i])
          - Math.min(0, west) - Math.min(0, north));
        available[i] = outgoing > water[i] ? water[i] / outgoing : 1;
      }
      for (let i = 0; i < this.size; i++) {
        const x = i % width;
        east[i] *= east[i] >= 0 || x === width - 1 ? available[i] : available[i + 1];
        south[i] *= south[i] >= 0 ? available[i] : available[i + width];
      }
      for (let i = 0; i < this.size; i++) {
        const west = i % width > 0 ? east[i - 1] : 0;
        const north = i >= width ? south[i - width] : 0;
        water[i] = Math.max(0, water[i] + stepInCells * (west + north - east[i] - south[i]));
      }
      this.time += dt;
      this.outflow = this.outletDischarge();
      this.readFlow();
    }

    faceDischarge(a, b, previous, drive, drag) {
      const head = this.surface[a] - this.surface[b];
      const depth = Math.max(this.surface[a], this.surface[b]) - Math.max(this.bed[a], this.bed[b]);
      if (depth <= 0.0001) return 0;
      const projected = (previous + drive * depth * head)
        / (1 + drag * Math.abs(previous) / (depth * depth * Math.cbrt(depth)));
      // A critical-flow cap also keeps near-dry fronts stable.
      const limit = 1.5 * depth * Math.sqrt(GRAVITY * depth);
      return clamp(projected, -limit, limit);
    }

    readFlow() {
      const { bed, water, east, south, width, speedX, speedY } = this;
      let fastestWave = 1;
      let peak = 0;
      for (let i = 0; i < this.size; i++) {
        const depth = water[i];
        if (depth === 0) {
          speedX[i] = speedY[i] = 0;
          continue;
        }
        const x = i % width;
        const right = x < width - 1 ? i + 1 : i;
        const left = x > 0 ? i - 1 : i;
        const down = i < this.size - width ? i + width : i;
        const up = i >= width ? i - width : i;
        const surface = bed[i] + depth;
        const eastDepth = this.faceDepth(i, right, surface);
        const westDepth = this.faceDepth(i, left, surface);
        const southDepth = this.faceDepth(i, down, surface);
        const northDepth = this.faceDepth(i, up, surface);
        speedX[i] = (east[i] + (x > 0 ? east[left] : 0)) / Math.max(0.07, eastDepth + westDepth);
        speedY[i] = (south[i] + (i >= width ? south[up] : 0)) / Math.max(0.07, southDepth + northDepth);
        const speed = Math.sqrt(speedX[i] ** 2 + speedY[i] ** 2);
        if (depth > 0.035) peak = Math.max(peak, speed);
        fastestWave = Math.max(fastestWave, speed + Math.sqrt(GRAVITY * depth));
      }
      this.peak = peak;
      this.waveSpeed = fastestWave;
    }

    faceDepth(index, neighbor, surface) {
      const { bed, water } = this;
      return Math.max(0, Math.max(surface, bed[neighbor] + water[neighbor]) - Math.max(bed[index], bed[neighbor]));
    }

    outletDischarge() {
      let sum = 0;
      for (let i = this.width - 1; i < this.size; i += this.width) sum += this.east[i];
      return sum * this.cell;
    }

    volume() {
      let sum = 0;
      for (const depth of this.water) sum += depth;
      return sum * this.cell ** 2;
    }

    floodWave(peak = 2.4, radius = 16) {
      const { width, height, sourceX, sourceY, water, east } = this;
      const cx = sourceX + 5;
      const pulse = peak * (this.cell >= 50 ? 2.4 : 1);
      for (let y = Math.max(0, Math.floor(sourceY - radius)); y <= Math.min(height - 1, sourceY + radius); y++) {
        for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, cx + radius); x++) {
          const d = Math.hypot(x - cx, y - sourceY) / radius;
          if (d >= 1) continue;
          const i = y * width + x;
          const added = pulse * (1 - d ** 2) ** 2;
          water[i] += added;
          if (x < width - 1) east[i] += added * 3.2;
        }
      }
      this.readFlow();
    }

    edit(x, y, radius, strength, tool) {
      const { width, height, bed } = this;
      const original = tool === "smooth" ? bed.slice() : bed;
      for (let cy = Math.max(0, Math.floor(y - radius)); cy <= Math.min(height - 1, y + radius); cy++) {
        for (let cx = Math.max(0, Math.floor(x - radius)); cx <= Math.min(width - 1, x + radius); cx++) {
          const distance = Math.hypot(cx - x, cy - y) / radius;
          if (distance >= 1) continue;
          const i = cy * width + cx;
          const falloff = (1 - distance ** 2) ** 2;
          if (tool === "smooth") {
            const average = (original[i] * 2 + original[cx > 0 ? i - 1 : i] + original[cx < width - 1 ? i + 1 : i]
              + original[cy > 0 ? i - width : i] + original[cy < height - 1 ? i + width : i]) / 6;
            bed[i] = mix(original[i], average, Math.min(1, strength / 3) * falloff);
          } else {
            bed[i] = clamp(bed[i] + (tool === "raise" ? 1 : -1) * strength * falloff, -120, 280);
          }
        }
      }
    }
  }

  globalThis.RiverPhysics = { RiverEngine, clamp, mix, grain, noise, landscapes };
})();
