"use strict";

(() => {
  const { clamp } = RiverPhysics;

  const SPECIES = [
    { kind: 0, speed: 1.35, coat: "#f2efe4", accent: "#c8bfa8" }, // Mountain goat
    { kind: 1, speed: 1.65, coat: "#b97a4b", accent: "#734625" }, // Mountain deer
    { kind: 2, speed: 1.15, coat: "#5a4235", accent: "#2f211a" }, // Alpine ram / yak
    { kind: 3, speed: 1.50, coat: "#d9a964", accent: "#8c5c2b" }  // Golden elk
  ];

  class MountainWildlife {
    constructor(count = 44) {
      this.count = count;
      this.animals = [];
      this.buffer = new Float32Array(count * 4);
    }

    reset(model) {
      const { width, height, bed, water } = model;
      let minBed = Infinity;
      let maxBed = -Infinity;
      for (let i = 0; i < model.size; i++) {
        if (bed[i] < minBed) minBed = bed[i];
        if (bed[i] > maxBed) maxBed = bed[i];
      }
      const span = Math.max(1, maxBed - minBed);
      const mountainFloor = minBed + span * 0.22;
      const candidates = [];
      const dryFallback = [];

      for (let y = 6; y < height - 6; y += 2) {
        for (let x = 6; x < width - 6; x += 2) {
          const i = y * width + x;
          if (water[i] > 0.03) continue;
          if (this.nearWater(model, x, y, 3)) continue;
          dryFallback.push(i);
          if (bed[i] >= mountainFloor) candidates.push(i);
        }
      }

      const pool = candidates.length >= this.count ? candidates : dryFallback;
      this.animals = [];
      for (let n = 0; n < this.count && pool.length > 0; n++) {
        // Cluster a few animals loosely into mountain herds.
        let cellIndex;
        if (n % 3 !== 0 && this.animals.length > 0) {
          const anchor = this.animals[n - 1];
          const hx = clamp(Math.round(anchor.x + (Math.random() - 0.5) * 18), 5, width - 6);
          const hy = clamp(Math.round(anchor.y + (Math.random() - 0.5) * 18), 5, height - 6);
          const hi = hy * width + hx;
          cellIndex = water[hi] < 0.03 && bed[hi] >= mountainFloor ? hi : pool[Math.floor(Math.random() * pool.length)];
        } else {
          cellIndex = pool[Math.floor(Math.random() * pool.length)];
        }
        const spec = SPECIES[n % SPECIES.length];
        this.animals.push({
          x: (cellIndex % width) + 0.5,
          y: Math.floor(cellIndex / width) + 0.5,
          heading: Math.random() * Math.PI * 2,
          species: spec,
          scale: 0.85 + Math.random() * 0.35,
          pause: Math.random() < 0.25 ? Math.random() * 2.5 : 0,
          phase: Math.random() * Math.PI * 2
        });
      }
      this.mountainFloor = mountainFloor;
    }

    nearWater(model, x, y, radius) {
      const { width, height, water } = model;
      for (let dy = -radius; dy <= radius; dy += radius) {
        for (let dx = -radius; dx <= radius; dx += radius) {
          const cx = clamp(Math.round(x + dx), 0, width - 1);
          const cy = clamp(Math.round(y + dy), 0, height - 1);
          if (water[cy * width + cx] > 0.04) return true;
        }
      }
      return false;
    }

    update(dt, model) {
      if (!dt || !this.animals.length) return;
      const { width, height, bed, water } = model;
      const stepScale = 1.15;

      for (const animal of this.animals) {
        if (animal.pause > 0) {
          animal.pause -= dt;
          // Flee uphill if rising water approaches a resting animal.
          const ci = Math.floor(animal.y) * width + Math.floor(animal.x);
          if (water[ci] > 0.03 || this.nearWater(model, animal.x, animal.y, 2)) {
            animal.pause = 0;
          } else {
            continue;
          }
        }

        animal.heading += (Math.random() - 0.5) * 1.9 * dt;
        const speed = animal.species.speed * stepScale * 1.65;
        const nx = animal.x + Math.cos(animal.heading) * speed * dt;
        const ny = animal.y + Math.sin(animal.heading) * speed * dt;
        const gx = Math.floor(nx);
        const gy = Math.floor(ny);

        let blocked = gx < 4 || gx >= width - 4 || gy < 4 || gy >= height - 4;
        if (!blocked) {
          const nextIndex = gy * width + gx;
          if (water[nextIndex] > 0.04 || this.nearWater(model, nx, ny, 1)) {
            blocked = true;
          } else if (bed[nextIndex] < this.mountainFloor && Math.random() < 0.85) {
            // Prefer staying up on the mountain slopes rather than descending to the flat channel.
            const curBed = bed[Math.floor(animal.y) * width + Math.floor(animal.x)];
            if (bed[nextIndex] < curBed) blocked = true;
          }
        }

        if (blocked) {
          // Steer toward the highest dry neighbor cell.
          let bestAngle = animal.heading + Math.PI * (0.65 + Math.random() * 0.7);
          let bestHeight = -Infinity;
          const cx = Math.floor(animal.x);
          const cy = Math.floor(animal.y);
          for (let a = 0; a < 8; a++) {
            const angle = (a * Math.PI) / 4;
            const tx = clamp(Math.round(cx + Math.cos(angle) * 3), 3, width - 4);
            const ty = clamp(Math.round(cy + Math.sin(angle) * 3), 3, height - 4);
            const ti = ty * width + tx;
            if (water[ti] < 0.03 && bed[ti] > bestHeight) {
              bestHeight = bed[ti];
              bestAngle = angle;
            }
          }
          animal.heading = bestAngle + (Math.random() - 0.5) * 0.4;
          continue;
        }

        animal.x = nx;
        animal.y = ny;
        animal.phase += speed * dt * 2.4;
        if (Math.random() < 0.14 * dt) animal.pause = 0.9 + Math.random() * 2.4;
      }
    }

    draw2D(ctx, scale) {
      if (!this.animals.length) return;
      ctx.save();
      ctx.scale(scale, scale);
      for (const animal of this.animals) {
        const { x, y, heading, species, scale: size, phase } = animal;
        const bob = Math.sin(phase) * 0.06;
        ctx.save();
        ctx.translate(x, y + bob);
        ctx.rotate(heading);
        ctx.fillStyle = "rgba(18, 26, 20, 0.42)";
        ctx.beginPath();
        ctx.ellipse(0.08, 0.12, 0.68 * size, 0.36 * size, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = species.coat;
        ctx.beginPath();
        ctx.ellipse(0, 0, 0.62 * size, 0.30 * size, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = species.accent;
        ctx.beginPath();
        ctx.arc(0.55 * size, 0, 0.21 * size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    packInstances() {
      for (let i = 0; i < this.animals.length; i++) {
        const a = this.animals[i];
        const n = i * 4;
        this.buffer[n] = a.x;
        this.buffer[n + 1] = a.y;
        this.buffer[n + 2] = a.heading;
        this.buffer[n + 3] = a.species.kind * 10 + a.scale;
      }
      return this.animals.length;
    }
  }

  globalThis.MountainWildlife = MountainWildlife;
})();
