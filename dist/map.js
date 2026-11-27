"use strict";

(() => {
  const { clamp, mix, grain, noise } = RiverPhysics;
  const palette = [
    [-8, 53, 88, 62],
    [15, 83, 121, 73],
    [32, 124, 145, 85],
    [47, 150, 160, 100],
    [69, 173, 167, 112],
    [96, 188, 178, 135],
    [145, 196, 187, 156],
    [240, 220, 205, 177]
  ];

  class WatershedMap {
    constructor(land, surface, model) {
      this.model = model;
      this.land = land;
      this.surface = surface;
      this.scale = 4;
      this.view = "terrain";
      this.tracers = [];
      this.terrain = land.getContext("2d", { alpha: false });
      this.overlay = surface.getContext("2d");
      this.waterCanvas = document.createElement("canvas");
      this.waterContext = this.waterCanvas.getContext("2d");
      this.resize();
    }

    resize() {
      const { model, land, surface } = this;
      const nextScale = model.width >= 480 ? 3 : 4;
      if (this.waterCanvas.width === model.width && this.waterCanvas.height === model.height && this.scale === nextScale) return;
      this.scale = nextScale;
      for (const canvas of [land, surface]) {
        canvas.width = model.width * this.scale;
        canvas.height = model.height * this.scale;
      }
      this.landImage = this.terrain.createImageData(land.width, land.height);
      this.landDetail = new Float32Array(land.width * land.height);
      for (let y = 0; y < land.height; y++) {
        for (let x = 0; x < land.width; x++) {
          const terrainPattern = 9 * (noise(x * 0.078, y * 0.078, 7) - 0.5);
          this.landDetail[y * land.width + x] = terrainPattern + 6 * (grain(x, y, 8) - 0.5);
        }
      }
      this.waterCanvas.width = model.width;
      this.waterCanvas.height = model.height;
      this.waterImage = this.waterContext.createImageData(model.width, model.height);
      this.tracers.length = 0;
    }

    prepareGround() {
      if (this.material || !globalThis.riverGround?.naturalWidth) return;
      const tile = document.createElement("canvas");
      tile.width = tile.height = 512;
      const context = tile.getContext("2d");
      context.drawImage(riverGround, 0, 0, 512, 512);
      this.material = context.getImageData(0, 0, 512, 512).data;
    }

    drawLand(region = [0, 0, this.land.width, this.land.height]) {
      this.prepareGround();
      const { width, height, bed, name } = this.model;
      const { scale } = this;
      const pixels = this.landImage.data;
      const [left, top, right, bottom] = region;
      const earth = name === "canyon" ? 12 : name === "grandcanyon" ? 30 : name === "amazon" ? -16 : 0;
      for (let py = top; py < bottom; py++) {
        const y = clamp(py / scale - 0.375, 0, height - 1);
        const iy = Math.min(height - 2, Math.floor(y));
        const fy = y - iy;
        for (let px = left; px < right; px++) {
          const x = clamp(px / scale - 0.375, 0, width - 1);
          const ix = Math.min(width - 2, Math.floor(x));
          const fx = x - ix;
          const n = iy * width + ix;
          const upper = mix(bed[n], bed[n + 1], fx);
          const lower = mix(bed[n + width], bed[n + width + 1], fx);
          const elevation = mix(upper, lower, fy);
          const dx = mix(bed[n + 1] - bed[n], bed[n + width + 1] - bed[n + width], fy);
          const dy = lower - upper;
          const lighting = (0.86 + 0.11 * dx + 0.17 * dy) / Math.sqrt(1 + 0.0625 * (dx ** 2 + dy ** 2));

          // Contour width follows the local slope so lines remain legible on steep ground.
          const interval = name === "plain" || name === "amazon" ? 2.5 : 6;
          const level = elevation / interval;
          const thickness = clamp(Math.hypot(dx, dy) / interval / scale * 0.75, 0.009, 0.25);
          const contour = 1 - clamp(Math.abs(level - Math.round(level)) / thickness, 0, 1);
          let layer = 0;
          while (layer < palette.length - 2 && elevation > palette[layer + 1][0]) layer++;
          const low = palette[layer];
          const high = palette[layer + 1];
          const t = clamp((elevation - low[0]) / (high[0] - low[0]), 0, 1);
          const pixel = py * this.land.width + px;
          const micro = this.landDetail[pixel];
          const vegetation = noise(x * 0.12, y * 0.12, 21) + noise(x * 0.48, y * 0.48, 11) * 0.43;
          const canopyBoost = name === "amazon" ? 1.45 : name === "grandcanyon" ? 0.18 : 1;
          const canopy = clamp((vegetation - (name === "amazon" ? 0.32 : 0.55)) * 68, 0, 37) * canopyBoost * clamp((100 - elevation) / 55, 0, 1);
          const stone = clamp((Math.hypot(dx, dy) - 2.2) * 0.07, 0, 0.38);
          const season = this.model.season ?? "summer";
          const autumnShift = season === "autumn" ? 24 : 0;
          const snow = season === "winter"
            ? clamp((elevation - 22) / 48, 0, 0.88)
            : (name === "himalayas" ? clamp((elevation - 115) / 55, 0, 0.88)
              : (season === "spring" ? clamp((elevation - 125) / 55, 0, 0.80)
                : (name === "valley" ? clamp((elevation - 180) / 55, 0, 0.78) : 0)));
          const strata = name === "grandcanyon" ? 0.88 + 0.12 * Math.sin(elevation * 0.32) : 1;
          const shaded = clamp(lighting, 0.40, 1.36) * (1 - 0.17 * contour) * strata;
          const r = mix(mix(low[1], high[1], t) - canopy * 1.42 + earth + autumnShift, 160, stone) * shaded + micro;
          const g = mix(mix(low[2], high[2], t) - canopy * 0.9 - autumnShift * 0.3, 153, stone) * shaded + micro;
          const b = mix(mix(low[3], high[3], t) - canopy * 0.38 + earth * 0.24 - autumnShift * 0.6, 133, stone) * shaded + micro * 0.72;
          pixels[pixel * 4] = mix(r, 238, snow);
          pixels[pixel * 4 + 1] = mix(g, 244, snow);
          pixels[pixel * 4 + 2] = mix(b, 250, snow);
          if (this.material) {
            const tileX = Math.floor(x * 9.99), tileY = Math.floor(y * 9.99);
            const tx = (tileX & 512) ? 511 - (tileX & 511) : tileX & 511;
            const ty = (tileY & 512) ? 511 - (tileY & 511) : tileY & 511;
            const sample = (ty * 512 + tx) * 4;
            const weight = 0.56 - stone;
            for (let channel = 0; channel < 3; channel++) {
              const offset = pixel * 4 + channel;
              pixels[offset] = mix(pixels[offset], this.material[sample + channel] * shaded * 1.13, weight);
            }
          }
          pixels[pixel * 4 + 3] = 255;
        }
      }
      this.terrain.putImageData(this.landImage, 0, 0, left, top, right - left, bottom - top);
    }

    drawWater(timeDelta) {
      const { width, height, water, speedX, speedY, time } = this.model;
      const { overlay, waterImage, scale, view } = this;
      const pixels = waterImage.data;
      for (let i = 0; i < water.length; i++) {
        const depth = water[i];
        const o = i * 4;
        if (depth < 0.004) {
          pixels[o + 3] = 0;
          continue;
        }
        const coverage = clamp(depth / (view === "depth" ? 0.035 : 0.10), 0, 1);
        const tone = 1 - Math.exp(-depth * (view === "depth" ? 0.8 : 1.7));
        const x = i % width;
        const y = Math.floor(i / width);
        const glint = 9 * noise(x * 0.38 + time * 0.21, y * 0.81, 26) + 6 * grain(x, y, 55);
        if (view === "depth") {
          pixels[o] = mix(121, 37, tone);
          pixels[o + 1] = mix(225, 67, tone);
          pixels[o + 2] = mix(190, 129, tone);
        } else if (view === "flow") {
          const speed = clamp(Math.hypot(speedX[i], speedY[i]) / 4, 0, 1);
          const low = Math.min(1, 2 * speed);
          const high = Math.max(0, 2 * speed - 1);
          pixels[o] = mix(mix(156, 232, low), 255, high);
          pixels[o + 1] = mix(mix(226, 211, low), 149, high);
          pixels[o + 2] = mix(mix(203, 110, low), 91, high);
        } else {
          pixels[o] = mix(64, 12, tone) + glint * 0.75;
          pixels[o + 1] = mix(178, 92, tone) + glint;
          pixels[o + 2] = mix(164, 146, tone) + glint;
        }
        pixels[o + 3] = coverage * (view === "terrain" ? 244 : 250);
      }

      overlay.clearRect(0, 0, this.surface.width, this.surface.height);
      if (view !== "terrain") {
        overlay.fillStyle = "#12221c80";
        overlay.fillRect(0, 0, this.surface.width, this.surface.height);
      }
      this.waterContext.putImageData(waterImage, 0, 0);
      overlay.drawImage(this.waterCanvas, 0, 0, width * scale, height * scale);
      if (view === "flow") this.drawArrows();
      if (view === "terrain") this.drawTracers(timeDelta);
    }

    drawTracers(dt) {
      const { model, overlay, scale, tracers } = this;
      for (let i = 0; i < 315 && dt > 0; i++) {
        let point = tracers[i];
        const n = point ? Math.floor(point.y) * model.width + Math.floor(point.x) : -1;
        if (!point || point.life <= 0 || model.water[n] < 0.085 || n < 0 || n >= model.size) {
          const x = Math.random() * model.width;
          const y = Math.random() * model.height;
          if (model.water[Math.floor(y) * model.width + Math.floor(x)] < 0.12) {
            tracers[i] = null;
            continue;
          }
          point = { x, y, life: 2 + Math.random() * 10 };
          tracers[i] = point;
        }
        const index = Math.floor(point.y) * model.width + Math.floor(point.x);
        point.x += model.speedX[index] * dt / model.cell;
        point.y += model.speedY[index] * dt / model.cell;
        point.life -= dt;
        if (point.x < 0 || point.x >= model.width || point.y < 0 || point.y >= model.height) {
          tracers[i] = null;
        }
      }
      overlay.save();
      overlay.scale(scale, scale);
      overlay.strokeStyle = "#c3f9ee79";
      overlay.lineWidth = 0.32;
      overlay.lineCap = "round";
      overlay.beginPath();
      for (const point of tracers) {
        if (!point) continue;
        const i = Math.floor(point.y) * model.width + Math.floor(point.x);
        const vx = model.speedX[i];
        const vy = model.speedY[i];
        const length = Math.min(1.5, Math.hypot(vx, vy)) * 0.54;
        const angle = Math.atan2(vy, vx);
        overlay.moveTo(point.x, point.y);
        overlay.lineTo(point.x + length * Math.cos(angle), point.y + length * Math.sin(angle));
      }
      overlay.stroke();
      overlay.restore();
    }

    drawArrows(camera) {
      const { model, overlay, scale } = this;
      const location = (x, y) => {
        if (!camera) return [x + 0.5, y + 0.5];
        const [u, v] = camera.project(x, y, 0.8);
        return [u * model.width, v * model.height];
      };
      overlay.save();
      overlay.scale(scale, scale);
      overlay.strokeStyle = "#f3ffeb";
      overlay.lineWidth = 0.36;
      overlay.lineCap = "round";
      overlay.beginPath();
      for (let x = 4; x < model.width - 2; x += 6) {
        for (let y = 2; y < model.height - 2; y++) {
          const i = y * model.width + x;
          if (model.water[i] < 0.09) continue;
          // Select a locally deep cell and space arrows vertically in flooded areas.
          if (y % 5 !== 0 && (model.water[i - model.width] > model.water[i] || model.water[i + model.width] >= model.water[i])) continue;
          const vx = model.speedX[i];
          const vy = model.speedY[i];
          const speed = Math.hypot(vx, vy);
          if (speed < 0.07) continue;
          const angle = Math.atan2(vy, vx);
          const length = clamp(1 + speed * 0.74, 1.1, 3.5);
          const [startX, startY] = location(x, y);
          const [tipX, tipY] = location(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
          const direction = Math.atan2(tipY - startY, tipX - startX);
          overlay.moveTo(startX, startY);
          overlay.lineTo(tipX, tipY);
          overlay.lineTo(tipX - 0.85 * Math.cos(direction - 0.6), tipY - 0.85 * Math.sin(direction - 0.6));
          overlay.moveTo(tipX, tipY);
          overlay.lineTo(tipX - 0.85 * Math.cos(direction + 0.6), tipY - 0.85 * Math.sin(direction + 0.6));
        }
      }
      overlay.stroke();
      overlay.restore();
    }

    drawBrush(point, radius, tool) {
      const { overlay, scale } = this;
      overlay.save();
      overlay.scale(scale, scale);
      overlay.strokeStyle = "#fffff5";
      overlay.lineWidth = 0.32;
      overlay.shadowBlur = 2;
      overlay.shadowColor = "#10221a";
      overlay.beginPath();
      if (tool !== "inspect") overlay.arc(point.x + 0.5, point.y + 0.5, radius, 0, 2 * Math.PI);
      overlay.moveTo(point.x - 0.5, point.y + 0.5);
      overlay.lineTo(point.x + 1.5, point.y + 0.5);
      overlay.moveTo(point.x + 0.5, point.y - 0.5);
      overlay.lineTo(point.x + 0.5, point.y + 1.5);
      overlay.stroke();
      overlay.restore();
    }
  }

  globalThis.WatershedMap = WatershedMap;
})();
