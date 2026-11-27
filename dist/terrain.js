"use strict";

(() => {
  const GRAVITY = 9.81;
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

  function fbm(x, y, seed) {
    return 0.50 * noise(x, y, seed)
      + 0.27 * noise(x * 2.03 + 4.1, y * 2.03 + 1.7, seed + 1)
      + 0.15 * noise(x * 4.11 + 8.3, y * 4.11 + 5.2, seed + 2)
      + 0.08 * noise(x * 8.27 + 2.9, y * 8.27 + 9.4, seed + 3);
  }

  function ridged(x, y, seed) {
    let sum = 0;
    let amp = 0.55;
    let freq = 1;
    for (let o = 0; o < 4; o++) {
      const n = 1 - Math.abs(2 * noise(x * freq, y * freq, seed + o * 7) - 1);
      sum += n * n * amp;
      freq *= 2.05;
      amp *= 0.48;
    }
    return sum;
  }

  const landscapes = {
    valley: { seed: 7, gridWidth: 768, gridHeight: 432, cell: 125, discharge: 28000, depth: 1.8 }
  };

  // Route a river through the lowest natural mountain passes and valleys using Dijkstra on a 4x coarse grid.
  function routeValleyPath(bed, width, height, start, goals) {
    const cw = Math.ceil(width / 4);
    const ch = Math.ceil(height / 4);
    const size = cw * ch;
    const cost = new Float64Array(size).fill(Infinity);
    const parent = new Int32Array(size).fill(-1);
    const goalSet = new Uint8Array(size);
    for (const g of goals) {
      const gx = clamp(Math.round(g.x / 4), 0, cw - 1);
      const gy = clamp(Math.round(g.y / 4), 0, ch - 1);
      goalSet[gy * cw + gx] = 1;
    }

    const heapIdx = [];
    const heapVal = [];
    const push = (idx, val) => {
      heapIdx.push(idx);
      heapVal.push(val);
      let i = heapIdx.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapVal[p] <= heapVal[i]) break;
        [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
        [heapVal[p], heapVal[i]] = [heapVal[i], heapVal[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heapIdx[0];
      const lastIdx = heapIdx.pop();
      const lastVal = heapVal.pop();
      if (heapIdx.length > 0) {
        heapIdx[0] = lastIdx;
        heapVal[0] = lastVal;
        let i = 0;
        while (true) {
          let best = i;
          const l = 2 * i + 1;
          const r = l + 1;
          if (l < heapIdx.length && heapVal[l] < heapVal[best]) best = l;
          if (r < heapIdx.length && heapVal[r] < heapVal[best]) best = r;
          if (best === i) break;
          [heapIdx[i], heapIdx[best]] = [heapIdx[best], heapIdx[i]];
          [heapVal[i], heapVal[best]] = [heapVal[best], heapVal[i]];
          i = best;
        }
      }
      return top;
    };

    const sx = clamp(Math.round(start.x / 4), 0, cw - 1);
    const sy = clamp(Math.round(start.y / 4), 0, ch - 1);
    const sIdx = sy * cw + sx;
    cost[sIdx] = 0;
    push(sIdx, 0);

    const dirs = [[1,0,1],[0,1,1],[0,-1,1],[-1,0,1],[1,1,1.414],[1,-1,1.414],[-1,1,1.414],[-1,-1,1.414]];
    let hit = -1;
    while (heapIdx.length > 0) {
      const cur = pop();
      if (goalSet[cur]) { hit = cur; break; }
      const cx = cur % cw;
      const cy = Math.floor(cur / cw);
      const curBed = bed[Math.min(height - 1, cy * 4) * width + Math.min(width - 1, cx * 4)];
      for (const [dx, dy, dist] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 1 || nx >= cw || ny < 1 || ny >= ch - 1) continue;
        const nIdx = ny * cw + nx;
        const nBed = bed[Math.min(height - 1, ny * 4) * width + Math.min(width - 1, nx * 4)];
        const climb = Math.max(0, nBed - curBed);
        const meander = 0.28 * (0.5 + 0.5 * Math.sin(nx * 0.28 + ny * 0.24));
        const stepCost = dist * (0.35 + meander + 0.028 * nBed + climb * climb * 0.25);
        const nextCost = cost[cur] + stepCost;
        if (nextCost < cost[nIdx]) {
          cost[nIdx] = nextCost;
          parent[nIdx] = cur;
          push(nIdx, nextCost);
        }
      }
    }

    const raw = [{ x: start.x, y: start.y }];
    for (let cur = hit; cur !== -1; cur = parent[cur]) {
      raw.push({
        x: Math.min(width - 1, (cur % cw) * 4 + 2),
        y: Math.min(height - 1, Math.floor(cur / cw) * 4 + 2)
      });
    }
    raw.reverse();
    raw[0] = { x: start.x, y: start.y };
    // Smooth coarse waypoints gently so natural bends stay pronounced.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < raw.length - 1; i++) {
        raw[i].x = 0.22 * raw[i - 1].x + 0.56 * raw[i].x + 0.22 * raw[i + 1].x;
        raw[i].y = 0.22 * raw[i - 1].y + 0.56 * raw[i].y + 0.22 * raw[i + 1].y;
      }
    }
    // Add fine S-bend river meanders between waypoints.
    const bent = [];
    for (let i = 0; i < raw.length; i++) {
      const prev = raw[Math.max(0, i - 1)];
      const next = raw[Math.min(raw.length - 1, i + 1)];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const len = Math.max(1, Math.hypot(tx, ty));
      const nx = -ty / len;
      const ny = tx / len;
      const fade = Math.sin(Math.PI * (i / Math.max(1, raw.length - 1)));
      const sway = fade * 9.5 * Math.sin(i * 0.42);
      bent.push({
        x: clamp(raw[i].x + nx * sway, 2, width - 3),
        y: clamp(raw[i].y + ny * sway, 2, height - 3)
      });
    }
    return bent;
  }

  function carveLakes(engine, sites, seed) {
    const { width, height, bed, water } = engine;
    const within = (x, y) => x >= 2 && x < width - 2 && y >= 2 && y < height - 2;

    for (let idx = 0; idx < sites.length; idx++) {
      const site = sites[idx];
      const cx = clamp(Math.round(site.x), site.rx + 4, width - site.rx - 5);
      const cy = clamp(Math.round(site.y), site.ry + 4, height - site.ry - 5);
      const shape = (x, y) => {
        const wobble = 0.84 + 0.32 * noise(x * 0.11, y * 0.11, seed + idx * 17);
        return Math.hypot((x - cx) / site.rx, (y - cy) / site.ry) / wobble;
      };

      let sill = Infinity;
      for (let y = cy - site.ry - 6; y <= cy + site.ry + 6; y++) {
        for (let x = cx - site.rx - 6; x <= cx + site.rx + 6; x++) {
          if (!within(x, y)) continue;
          const d = shape(x, y);
          if (d >= 1.0 && d <= 1.18) sill = Math.min(sill, bed[y * width + x]);
        }
      }
      if (!Number.isFinite(sill)) continue;
      const surface = sill + 0.45;

      for (let y = cy - site.ry - 6; y <= cy + site.ry + 6; y++) {
        for (let x = cx - site.rx - 6; x <= cx + site.rx + 6; x++) {
          if (!within(x, y)) continue;
          const d = shape(x, y);
          if (d >= 1) continue;
          const i = y * width + x;
          const bowl = (1 - d * d) ** 1.3;
          const target = sill - site.depth * bowl;
          const blend = clamp((1 - d) / 0.42, 0, 1);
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
    const seed = engine.seed ?? model.seed;
    engine.source = [];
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

    // 1. Generate a dramatic multi-range mountain landscape FIRST (before routing rivers).
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const u = x / (width - 1);
        const v = y / (height - 1);
        const warpX = u + 0.14 * (fbm(u * 3.5, v * 3.5, seed + 30) - 0.5);
        const warpY = v + 0.14 * (fbm(u * 3.5 + 5.2, v * 3.5 + 1.8, seed + 40) - 0.5);

        const ridge = ridged(warpX * 5.2, warpY * 3.4, seed);
        const massif = fbm(warpX * 3.4, warpY * 2.2, seed + 10);
        const zone = fbm(u * 2.4 + 3.1, v * 1.8 + 7.4, seed + 50);
        const detail = fbm(u * 20, v * 12, seed + 20);

        // Varied highs & lows: towering Himalayan peaks, steep cliff escarpments, gentle slopes, and deep low valleys.
        const westAlpine = 145 * (1 - u) ** 1.05;
        const rimBoost = 76 * Math.max(0, Math.abs(v - 0.5) * 2 - 0.20);
        const zoneScale = 0.55 + 0.95 * zone;
        const peaks = (260 * ridge + 76 * massif + 28 * detail) * zoneScale * (0.48 + 0.52 * (1 - 0.32 * u));
        let h = 8 + westAlpine + rimBoost + peaks;
        // Steep cliff escarpment step across mid-highlands for dramatic steeps & slopes.
        if (zone > 0.56) h += 24 * Math.tanh((h - 140) * 0.05);
        bed[y * width + x] = h;
      }
    }

    // 2. Define 7 high mountain inlets across different peaks and route rivers through natural passes.
    const outletY = Math.round(height * (0.44 + 0.14 * noise(seed * 0.37, 1.5, 99)));
    engine.outletY = outletY;

    const inlets = [
      { x: Math.round(width * 0.05), y: Math.round(height * 0.48), label: "West Glacier", width: 5.2, depth: 2.2 },
      { x: Math.round(width * 0.09), y: Math.round(height * 0.14), label: "NW Alpine", width: 3.8, depth: 1.7 },
      { x: Math.round(width * 0.11), y: Math.round(height * 0.85), label: "SW Canyon", width: 3.8, depth: 1.7 },
      { x: Math.round(width * 0.38), y: Math.round(height * 0.07), label: "North Cirque", width: 3.4, depth: 1.5 },
      { x: Math.round(width * 0.66), y: Math.round(height * 0.08), label: "NE Summit", width: 3.2, depth: 1.5 },
      { x: Math.round(width * 0.48), y: Math.round(height * 0.92), label: "South Pass", width: 3.4, depth: 1.5 },
      { x: Math.round(width * 0.74), y: Math.round(height * 0.91), label: "SE Gorge", width: 3.2, depth: 1.4 }
    ];
    engine.inlets = inlets;
    engine.sourceX = inlets[0].x;
    engine.sourceY = inlets[0].y;

    const paths = [];
    const mainGoals = [{ x: width - 2, y: outletY }];
    const mainPath = routeValleyPath(bed, width, height, inlets[0], mainGoals);
    paths.push({ points: mainPath, width: inlets[0].width, depth: inlets[0].depth });

    for (let k = 1; k < inlets.length; k++) {
      // Tributaries naturally seek and merge into the main river valley.
      const subPath = routeValleyPath(bed, width, height, inlets[k], mainPath);
      paths.push({ points: subPath, width: inlets[k].width, depth: inlets[k].depth });
    }

    // 3. Carve monotonically descending mountain valleys & gorges along every routed path.
    const distGrid = new Float32Array(width * height).fill(1e6);
    const widthGrid = new Float32Array(width * height).fill(4);
    const floorGrid = new Float32Array(width * height).fill(0);
    const depthGrid = new Float32Array(width * height).fill(0);

    for (const p of paths) {
      const pts = p.points;
      const elev = new Float64Array(pts.length);
      for (let k = 0; k < pts.length; k++) {
        const px = clamp(Math.round(pts[k].x), 0, width - 1);
        const py = clamp(Math.round(pts[k].y), 0, height - 1);
        elev[k] = bed[py * width + px];
      }
      // Enforce monotonic downhill descent with steep waterfall cliff drops.
      const startElev = Math.max(elev[0] * 0.72, 115);
      const endElev = p === paths[0] ? 8 : Math.min(elev[pts.length - 1] * 0.75, startElev - 40);
      for (let k = 0; k < pts.length; k++) {
        const t = k / Math.max(1, pts.length - 1);
        const fall1 = 18 / (1 + Math.exp((t - 0.30) * 38));
        const fall2 = 16 / (1 + Math.exp((t - 0.66) * 38));
        const target = mix(startElev, endElev, t ** 0.95) + fall1 + fall2 - 17 * (1 - t);
        elev[k] = Math.min(k > 0 ? elev[k - 1] - 0.15 : target, target);
      }

      const margin = Math.ceil(p.width * 5.5);
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k].x;
        const ay = pts[k].y;
        const bx = pts[k + 1].x;
        const by = pts[k + 1].y;
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
        for (let s = 0; s <= steps; s++) {
          const f = s / steps;
          const cx = mix(ax, bx, f);
          const cy = mix(ay, by, f);
          const cz = mix(elev[k], elev[k + 1], f);
          const x0 = Math.max(0, Math.floor(cx - margin));
          const x1 = Math.min(width - 1, Math.ceil(cx + margin));
          const y0 = Math.max(0, Math.floor(cy - margin));
          const y1 = Math.min(height - 1, Math.ceil(cy + margin));
          for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
              const d = Math.hypot(x - cx, y - cy);
              const idx = y * width + x;
              const normD = d / p.width;
              if (normD < distGrid[idx]) {
                distGrid[idx] = normD;
                widthGrid[idx] = p.width;
                floorGrid[idx] = cz;
                depthGrid[idx] = p.depth;
              }
            }
          }
        }
      }
    }

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const normD = distGrid[i];
        if (normD < 4.5) {
          const valleyWall = clamp((normD - 0.85) / 3.65, 0, 1);
          const smoothWall = valleyWall * valleyWall * (3 - 2 * valleyWall);
          const channelBowl = 2.6 * Math.min(1.5, normD * normD);
          bed[i] = mix(floorGrid[i] + channelBowl, Math.max(bed[i], floorGrid[i] + 4), smoothWall);
          if (normD < 1.15) {
            water[i] = Math.max(0, depthGrid[i] * (1 - (normD / 1.15) ** 2));
          } else {
            water[i] = 0;
          }
        } else {
          water[i] = 0;
        }
        for (const inlet of inlets) {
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

    // 4. Carve scenic lakes directly along the routed mountain valleys & confluences.
    const pickSite = (path, frac, rx, ry, depth) => {
      const pt = path.points[clamp(Math.floor(path.points.length * frac), 1, path.points.length - 2)];
      return { x: pt.x, y: pt.y, rx, ry, depth };
    };
    const lakeSites = [
      pickSite(paths[0], 0.22, 22, 15, 5.2),
      pickSite(paths[0], 0.50, 28, 18, 6.2),
      pickSite(paths[0], 0.82, 26, 17, 5.6),
      pickSite(paths[1], 0.45, 17, 12, 4.6),
      pickSite(paths[2], 0.45, 18, 12, 4.6),
      pickSite(paths[3], 0.48, 14, 16, 4.6),
      pickSite(paths[4], 0.48, 14, 15, 4.4),
      pickSite(paths[5], 0.48, 15, 15, 4.5),
      pickSite(paths[6], 0.48, 14, 14, 4.4)
    ];
    carveLakes(engine, lakeSites, seed);
  }

  globalThis.RiverTerrain = { landscapes, buildWatershed, clamp, mix, grain, noise };
})();
