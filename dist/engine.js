"use strict";

(() => {
  const GRAVITY = 9.81;
  const { clamp, mix, grain, noise, landscapes, buildWatershed } = RiverTerrain;

  class RiverEngine {
    constructor(width = 768, height = 432, cell = 125) {
      this.allocate(width, height);
      this.cell = cell;
      this.reset();
    }

    allocate(width, height) {
      this.width = width;
      this.height = height;
      this.size = width * height;
      for (const key of ["bed", "water", "east", "south", "surface", "available", "speedX", "speedY", "sediment"]) {
        this[key] = new Float64Array(this.size);
      }
    }

    reset() {
      buildWatershed(this);
      this.readFlow();
      this.outflow = this.outletDischarge();
    }

    stableStep() {
      return Math.min(0.04 * this.cell, 0.32 * this.cell / this.waveSpeed);
    }

    advance(dt = this.stableStep()) {
      const { width, height, cell, bed, water, east, south, surface, available } = this;
      const stepInCells = dt / cell;
      const injection = this.inflow * dt / (this.source.length * cell ** 2);
      const rainScale = this.season === "winter" ? 0.25 : 1;
      const rainDepth = this.rain * rainScale * dt / 3600000;
      const snowMelt = this.season === "spring" ? 0.000018 * dt : 0;
      const evap = this.season === "summer" && this.rain === 0 ? 0.000004 * dt : 0;
      for (const i of this.source) water[i] += injection;
      for (let i = 0; i < this.size; i++) {
        let nextWater = water[i] + rainDepth;
        if (snowMelt && bed[i] > 95) nextWater += snowMelt;
        if (evap && nextWater > 0) nextWater = Math.max(0, nextWater - evap);
        water[i] = nextWater;
        surface[i] = bed[i] + nextWater;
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
            east[i] = depth > 0.0001 ? 0.8 * depth * Math.sqrt(GRAVITY * depth) : 0;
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
      if (this.erosion) this.erode(dt);
    }

    erode(dt) {
      const { width, height, cell, bed, water, speedX, speedY, sediment } = this;
      const rate = Math.min(0.18, dt * 0.045);
      const advect = Math.min(0.45, dt / cell);
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          const depth = water[i];
          if (depth < 0.05) continue;
          const vx = speedX[i];
          const vy = speedY[i];
          const speedSq = vx * vx + vy * vy;
          if (speedSq < 0.04 && sediment[i] <= 0.0001) continue;
          const capacity = 0.022 * speedSq * Math.min(2.5, depth);
          const load = sediment[i];
          if (load < capacity) {
            const cut = Math.min((capacity - load) * rate, 0.045);
            if (bed[i] > -40) {
              bed[i] -= cut;
              sediment[i] = load + cut;
            }
          } else {
            const drop = Math.min(load, (load - capacity) * rate * 0.8, 0.035);
            if (bed[i] < 280) {
              bed[i] += drop;
              sediment[i] = load - drop;
            }
          }
          // Transport suspended sediment one cell downstream.
          const moved = sediment[i] * Math.min(0.35, Math.sqrt(speedSq) * advect);
          if (moved > 0.00005) {
            const tx = clamp(x + Math.sign(vx), 1, width - 2);
            const ty = clamp(y + Math.sign(vy), 1, height - 2);
            sediment[i] -= moved;
            sediment[ty * width + tx] += moved;
          }
        }
      }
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

    floodWave(mode = "wave") {
      const { width, height, water, east } = this;
      const macro = this.cell >= 50;
      if (mode === "tsunami") {
        const span = Math.max(18, Math.round(width * 0.13));
        const peak = macro ? 34 : 15;
        for (let y = 1; y < height - 1; y++) {
          for (let x = 1; x < span; x++) {
            const t = x / span;
            const crest = Math.sin(Math.PI * t) ** 1.4;
            const i = y * width + x;
            const added = peak * crest;
            water[i] += added;
            if (x < width - 1) east[i] += added * 7.5;
          }
        }
        this.readFlow();
        return;
      }
      const isBig = mode === "big";
      const radius = isBig ? 28 : 16;
      const peak = (isBig ? 6.2 : 2.4) * (macro ? 2.8 : 1);
      const push = isBig ? 4.8 : 3.2;
      const inlets = this.inlets?.length ? this.inlets : [{ x: this.sourceX, y: this.sourceY }];
      for (const inlet of inlets) {
        const cx = clamp(inlet.x + 4, 4, width - 5);
        const cy = clamp(inlet.y, 4, height - 5);
        for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, cy + radius); y++) {
          for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, cx + radius); x++) {
            const d = Math.hypot(x - cx, y - cy) / radius;
            if (d >= 1) continue;
            const i = y * width + x;
            const added = peak * (1 - d ** 2) ** 2;
            water[i] += added;
            if (x < width - 1) east[i] += added * push;
          }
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
