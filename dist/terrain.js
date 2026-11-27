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
    return 0.52 * noise(x, y, seed)
      + 0.28 * noise(x * 2.02 + 4.1, y * 2.02 + 1.7, seed + 1)
      + 0.13 * noise(x * 4.07 + 8.3, y * 4.07 + 5.2, seed + 2)
      + 0.07 * noise(x * 8.15 + 2.9, y * 8.15 + 9.4, seed + 3);
  }

  function ridged(x, y, seed) {
    let sum = 0;
    let amp = 0.56;
    let freq = 1;
    for (let o = 0; o < 4; o++) {
      const n = 1 - Math.abs(2 * noise(x * freq, y * freq, seed + o * 7) - 1);
      sum += n * n * amp;
      freq *= 2.0;
      amp *= 0.45;
    }
    return sum;
  }

  const landscapes = {
    valley: { seed: 7, gridWidth: 768, gridHeight: 432, cell: 125, discharge: 28000, depth: 2.2 }
  };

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
        const meander = 0.25 * (0.5 + 0.5 * Math.sin(nx * 0.22 + ny * 0.20));
        const stepCost = dist * (0.4 + meander + 0.03 * nBed + climb * climb * 0.22);
        const nextCost = cost[cur] + stepCost;
        if (nextCost < cost[nIdx]) {
          cost[nIdx] = nextCost;
          parent[nIdx] = cur;
          push(nIdx, nextCost);
        }
      }
    }

    const raw = [];
    for (let cur = hit; cur !== -1; cur = parent[cur]) {
      raw.push({
        x: Math.min(width - 1, (cur % cw) * 4 + 2),
        y: Math.min(height - 1, Math.floor(cur / cw) * 4 + 2)
      });
    }
    raw.reverse();
    if (raw.length > 0) raw[0] = { x: start.x, y: start.y };

    // Smooth waypoints into graceful mountain valley curves.
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 1; i < raw.length - 1; i++) {
        raw[i].x = 0.25 * raw[i - 1].x + 0.5 * raw[i].x + 0.25 * raw[i + 1].x;
        raw[i].y = 0.25 * raw[i - 1].y + 0.5 * raw[i].y + 0.25 * raw[i + 1].y;
      }
    }
    // Add broad, natural S-bend river meanders.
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
      const sway = fade * 12 * Math.sin(i * 0.28);
      bent.push({
        x: clamp(raw[i].x + nx * sway, 3, width - 4),
        y: clamp(raw[i].y + ny * sway, 3, height - 4)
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
        const wobble = 0.85 + 0.30 * noise(x * 0.09, y * 0.09, seed + idx * 17);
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
      const surface = sill + 0.55;

      for (let y = cy - site.ry - 6; y <= cy + site.ry + 6; y++) {
        for (let x = cx - site.rx - 6; x <= cx + site.rx + 6; x++) {
          if (!within(x, y)) continue;
          const d = shape(x, y);
          if (d >= 1) continue;
          const i = y * width + x;
          const bowl = (1 - d * d) ** 1.2;
          const target = sill - site.depth * bowl;
          const blend = clamp((1 - d) / 0.45, 0, 1);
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

    // 1. Monumental, smooth Himalayan ranges with lush green foothills, varied slopes, and snow-capped summits.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const u = x / (width - 1);
        const v = y / (height - 1);
        const warpX = u + 0.12 * (fbm(u * 2.8, v * 2.4, seed + 30) - 0.5);
        const warpY = v + 0.12 * (fbm(u * 2.8 + 5.2, v * 2.4 + 1.8, seed + 40) - 0.5);

        const ridge = ridged(warpX * 3.3, warpY * 2.0, seed);
        const massif = fbm(warpX * 2.6, warpY * 1.7, seed + 10);
        const zone = fbm(u * 2.2 + 3.1, v * 1.6 + 7.4, seed + 50);
        const detail = fbm(u * 12, v * 8, seed + 20);

        // High snowy peaks in W/NW/N/S, lush green lower valleys & coastal plains in the east.
        const westLift = 72 * (1 - u) ** 1.15;
        const rimLift = 48 * Math.max(0, Math.abs(v - 0.5) * 2 - 0.28);
        const zoneScale = 0.45 + 0.85 * zone;
        const peaks = (165 * ridge + 52 * massif + 14 * detail) * zoneScale * (0.42 + 0.58 * (1 - 0.35 * u));
        bed[y * width + x] = 8 + westLift + rimLift + peaks;
      }
    }

    // 2. Five well-spaced mountain inlets flowing through natural passes and merging into the main valley.
    const outletY = Math.round(height * (0.44 + 0.12 * noise(seed * 0.37, 1.5, 99)));
    engine.outletY = outletY;

    const inlets = [
      { x: Math.round(width * 0.05), y: Math.round(height * 0.48), label: "West", width: 8.5, depth: 2.8 },
      { x: Math.round(width * 0.10), y: Math.round(height * 0.13), label: "NW", width: 6.2, depth: 2.2 },
      { x: Math.round(width * 0.11), y: Math.round(height * 0.86), label: "SW", width: 6.2, depth: 2.2 },
      { x: Math.round(width * 0.46), y: Math.round(height * 0.07), label: "North", width: 5.8, depth: 2.0 },
      { x: Math.round(width * 0.58), y: Math.round(height * 0.92), label: "South", width: 5.8, depth: 2.0 }
    ];
    engine.inlets = inlets;
    engine.sourceX = inlets[0].x;
    engine.sourceY = inlets[0].y;

    const paths = [];
    const mainPath = routeValleyPath(bed, width, height, inlets[0], [{ x: width - 2, y: outletY }]);
    paths.push({ points: mainPath, width: inlets[0].width, depth: inlets[0].depth, startZ: 108, endZ: 6 });

    const tribStartZ = [148, 134, 152, 122];
    for (let k = 1; k < inlets.length; k++) {
      const subPath = routeValleyPath(bed, width, height, inlets[k], mainPath);
      const joinPt = subPath[subPath.length - 1];
      const joinU = joinPt.x / (width - 1);
      const joinZ = mix(108, 6, joinU ** 0.95);
      paths.push({ points: subPath, width: inlets[k].width, depth: inlets[k].depth, startZ: tribStartZ[k - 1], endZ: joinZ });
    }

    // 3. Carve broad, smooth U/V-shaped scenic valleys with crisp waterfall drops along each river.
    const distGrid = new Float32Array(width * height).fill(1e6);
    const floorGrid = new Float32Array(width * height).fill(0);
    const depthGrid = new Float32Array(width * height).fill(0);

    for (let pi = 0; pi < paths.length; pi++) {
      const p = paths[pi];
      const pts = p.points;
      const elev = new Float64Array(pts.length);
      for (let k = 0; k < pts.length; k++) {
        const t = k / Math.max(1, pts.length - 1);
        const fall1 = 14 / (1 + Math.exp((t - 0.32) * 34));
        const fall2 = 12 / (1 + Math.exp((t - 0.68) * 34));
        const target = mix(p.startZ, p.endZ, t ** 0.95) + fall1 + fall2 - 13 * (1 - t);
        elev[k] = k > 0 ? Math.min(elev[k - 1] - 0.12, target) : target;
      }

      const margin = Math.ceil(p.width * 5.2);
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k].x, ay = pts[k].y;
        const bx = pts[k + 1].x, by = pts[k + 1].y;
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 0.7));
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
              const normD = Math.hypot(x - cx, y - cy) / p.width;
              const idx = y * width + x;
              if (normD < distGrid[idx]) {
                distGrid[idx] = normD;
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
        if (normD < 5.0) {
          const valleyWall = clamp((normD - 0.95) / 4.05, 0, 1);
          const smoothWall = valleyWall * valleyWall * (3 - 2 * valleyWall);
          const channelBowl = 2.4 * Math.min(1.6, normD * normD);
          bed[i] = mix(floorGrid[i] + channelBowl, Math.max(bed[i], floorGrid[i] + 5), smoothWall);
          water[i] = normD < 1.18 ? Math.max(0, depthGrid[i] * (1 - (normD / 1.18) ** 2)) : 0;
        } else {
          water[i] = 0;
        }
        for (const inlet of inlets) {
          if (Math.abs(x - inlet.x) <= 1.5 && Math.abs(y - inlet.y) <= 1.5) {
            engine.source.push(i);
            break;
          }
        }
        if (x === width - 1 && water[i] > 0.0001) {
          east[i] = 0.8 * water[i] * Math.sqrt(GRAVITY * water[i]);
        }
      }
    }

    // 4. Carve 7 prominent turquoise valley & glacial lakes directly along the rivers & confluences.
    const pickSite = (path, frac, rx, ry, depth) => {
      const pt = path.points[clamp(Math.floor(path.points.length * frac), 2, path.points.length - 3)];
      return { x: pt.x, y: pt.y, rx, ry, depth };
    };
    const lakeSites = [
      pickSite(paths[0], 0.24, 28, 18, 5.8),
      pickSite(paths[0], 0.54, 34, 21, 6.5),
      pickSite(paths[0], 0.84, 30, 19, 6.0),
      pickSite(paths[1], 0.48, 20, 14, 5.0),
      pickSite(paths[2], 0.48, 22, 14, 5.0),
      pickSite(paths[3], 0.48, 17, 19, 5.0),
      pickSite(paths[4], 0.48, 17, 18, 4.8)
    ];
    carveLakes(engine, lakeSites, seed);
  }

  globalThis.RiverTerrain = { landscapes, buildWatershed, clamp, mix, grain, noise };
})();
