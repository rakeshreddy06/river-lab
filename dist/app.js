"use strict";

(() => {
  const { RiverEngine, clamp, mix } = RiverPhysics;
  const byId = (id) => document.getElementById(id);
  const controls = {};
  for (const id of ["radius", "strength", "inflow", "rain", "roughness"]) controls[id] = byId(id);
  const labels = {
    radius: (n) => n + " m",
    strength: (n) => n.toFixed(1) + " m",
    inflow: (n) => n + " m³/s",
    rain: (n) => n + " mm/h",
    roughness: (n) => n.toFixed(3)
  };
  const tips = {
    lower: "Click and drag on the map to dig a channel.",
    raise: "Click and drag on the map to build a ridge.",
    smooth: "Click and drag on the map to blend nearby slopes.",
    inspect: "Move over the map to read elevation, depth and speed."
  };
  const legendLabels = {
    terrain: ["Elevation", "Low to high"],
    flow: ["Speed", "0–4+ m/s"],
    depth: ["Depth", "0–4+ m"]
  };

  const surface = byId("surface");
  const viewport = byId("map");
  const reliefCanvas = byId("relief");
  const model = new RiverEngine();
  const map = new WatershedMap(byId("land"), surface, model);
  const preset = byId("preset");
  const help = byId("help-dialog");
  const play = byId("play");
  const state = byId("state");
  const undo = byId("undo");
  const probe = byId("probe");
  const time = byId("time");
  const stats = [byId("stat-in"), byId("stat-out"), byId("stat-speed"), byId("stat-volume")];
  const instructions = byId("map-instructions");
  const formats = {
    one: new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    whole: new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
  };

  const weather = new WatershedWeather(byId("weather-fx"));
  const wildlife = new MountainWildlife(120);
  const topbarCaption = document.querySelector(".topbar-caption");
  const mapScaleLabel = document.querySelector(".map-scale span");
  const weatherButtons = [...document.querySelectorAll("[data-rain]")];
  const seasonButtons = [...document.querySelectorAll("[data-season]")];
  let lastErosionPaint = -Infinity;
  const history = [];
  const toolButtons = [...document.querySelectorAll("[data-tool]")];
  const layerButtons = [...document.querySelectorAll("[data-view]")];
  const cameraButtons = [...document.querySelectorAll("[data-camera]")];
  const speedButtons = [...document.querySelectorAll("[data-speed]")];
  let running = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let timeScale = 4;
  let tool = "lower";
  let pointer = null;
  let stroke = null;
  let dirty = true;
  let dirtyLand = null;
  let lag = 0;
  let previousFrame = performance.now();
  let lastReadout = -Infinity;
  let relief = null;
  let reliefActive = false;
  let terrainChanged = true;
  let flatLandStale = true;
  let panMode = false;
  let rotateMode = false;
  let drag = null;

  function updateInput(id) {
    const element = controls[id];
    const value = Number(element.value);
    const percent = 100 * (value - Number(element.min)) / (Number(element.max) - Number(element.min));
    element.style.setProperty("--fill", percent + "%");
    byId(id + "-value").textContent = labels[id](value);
    if (id in model) model[id] = value;
    if (id === "rain") {
      for (const button of weatherButtons) button.setAttribute("aria-pressed", String(Number(button.dataset.rain) === value));
      weather.soundLevel(value, running && !document.hidden);
    }
    dirty = true;
  }

  function updateStats() {
    stats[0].textContent = formats.one.format(model.inflow);
    stats[1].textContent = formats.one.format(model.outflow);
    stats[2].textContent = formats.one.format(model.peak);
    stats[3].textContent = formats.whole.format(model.volume());
    const totalSeconds = Math.floor(model.time);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    time.textContent = hours > 0
      ? hours + "h " + String(minutes).padStart(2, "0") + "m sim time"
      : String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0") + " sim time";
  }

  function updateProbe() {
    probe.hidden = tool !== "inspect" || !pointer;
    if (probe.hidden) return;
    const index = Math.round(pointer.y) * model.width + Math.round(pointer.x);
    const [u, v] = mapLocation(pointer.x, pointer.y);
    const x = 100 * u;
    const y = 100 * v;
    probe.style.left = clamp(x, 1, 99) + "%";
    probe.style.top = clamp(y, 3, 98) + "%";
    probe.style.transform = "translate(" + (x > 52 ? "calc(-100% - 12px)" : "12px") + ","
      + (y > 50 ? "calc(-100% - 12px)" : "12px") + ")";
    const speed = model.water[index] > 0.01 ? Math.hypot(model.speedX[index], model.speedY[index]) : 0;
    const readings = [formats.one.format(model.bed[index]) + " m elevation",
      model.water[index].toFixed(2) + " m depth", formats.one.format(speed) + " m/s speed"];
    probe.replaceChildren(...readings.map((text) => {
      const line = document.createElement("div");
      line.textContent = text;
      return line;
    }));
  }

  function setPlaying(next) {
    running = next;
    weather.soundLevel(model.rain, running && !document.hidden);
    lag = 0;
    play.querySelector("span").textContent = running ? "Pause" : "Run";
    play.querySelector("i").className = running ? "icon pause-icon" : "icon play-icon";
    play.setAttribute("aria-label", running ? "Pause simulation" : "Run simulation");
    state.classList.toggle("paused", !running);
    state.querySelector("span").textContent = running ? "Running" : "Paused";
    updateStats();
  }

  function chooseTool(next) {
    tool = next;
    setPan(false);
    setRotate(false);
    for (const button of toolButtons) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
    instructions.textContent = tips[tool];
    controls.radius.disabled = tool === "inspect";
    controls.strength.disabled = tool === "inspect";
    dirty = true;
  }

  function mapLocation(x, y) {
    return reliefActive ? relief.camera.project(x, y) : [(x + 0.5) / model.width, (y + 0.5) / model.height];
  }

  function placeMarkerElement(marker, x, y) {
    const [u, v] = mapLocation(x, y);
    marker.style.left = u * 100 + "%";
    marker.style.top = v * 100 + "%";
    marker.hidden = u < -0.02 || u > 1.02 || v < -0.02 || v > 1.02;
  }

  function syncInletMarkers() {
    const overlay = viewport.querySelector(".map-overlay");
    for (const extra of overlay.querySelectorAll(".inlet-extra")) extra.remove();
    const base = byId("inlet");
    const inlets = model.inlets?.length ? model.inlets : [{ x: model.sourceX, y: model.sourceY, label: "Inlet" }];
    base.innerHTML = `<i></i> ${inlets[0].label}`;
    for (let i = 1; i < inlets.length; i++) {
      const el = document.createElement("div");
      el.className = "map-marker inlet-extra";
      el.innerHTML = `<i></i> ${inlets[i].label}`;
      overlay.insertBefore(el, byId("outlet"));
    }
  }

  function placeMapLabels() {
    const inlets = model.inlets?.length ? model.inlets : [{ x: model.sourceX, y: model.sourceY, label: "Inlet" }];
    const markers = [byId("inlet"), ...viewport.querySelectorAll(".inlet-extra")];
    for (let i = 0; i < inlets.length && i < markers.length; i++) {
      placeMarkerElement(markers[i], inlets[i].x, inlets[i].y);
    }
    placeMarkerElement(byId("outlet"), model.width - 4, model.outletY);
    const reliefWidth = relief ? 2 * relief.camera.frame[0] * (model.cell / 4) : model.width * model.cell;
    const mapWidth = reliefActive ? reliefWidth : model.width * model.cell;
    const scaleMeters = model.cell >= 50 ? 5000 : model.cell >= 8 ? 250 : 100;
    viewport.querySelector(".map-scale").style.width = clamp(scaleMeters * 100 / mapWidth, 4, 24) + "%";
    if (mapScaleLabel) mapScaleLabel.textContent = scaleMeters >= 1000 ? (scaleMeters / 1000) + " km" : scaleMeters + " m";
    const compass = viewport.querySelector(".north i");
    if (compass) compass.style.transform = reliefActive && relief ? `rotate(${-relief.camera.azimuth}rad)` : "";
  }

  function chooseCamera(useRelief) {
    reliefActive = Boolean(relief && useRelief);
    viewport.classList.toggle("relief-view", reliefActive);
    byId("map-navigation").hidden = !reliefActive;
    setPan(false);
    setRotate(false);
    reliefCanvas.hidden = !reliefActive;
    map.land.hidden = reliefActive;
    if (reliefActive) relief.fit();
    for (const button of cameraButtons) {
      button.setAttribute("aria-pressed", String((button.dataset.camera === "relief") === reliefActive));
    }
    pointer = null;
    stroke = null;
    dirty = true;
    placeMapLabels();
  }

  function initRelief() {
    const button = cameraButtons.find((control) => control.dataset.camera === "relief");
    try {
      relief = new RiverRelief.ReliefMap(reliefCanvas, model);
      button.disabled = false;
      button.title = "3D terrain relief";
    } catch {
      button.disabled = true;
      button.title = "3D terrain requires WebGL 2";
    }
  }

  function updateScaleLabel() {
    if (topbarCaption) {
      const kmW = (model.width * model.cell / 1000).toFixed(2);
      const kmH = (model.height * model.cell / 1000).toFixed(2);
      topbarCaption.textContent = `${kmW} × ${kmH} km watershed`;
    }
  }

  function reset() {
    model.reset(preset.value);
    viewport.style.setProperty("--map-aspect", `${model.width} / ${model.height}`);
    map.resize();
    relief?.resize();
    weather.reset();
    wildlife.reset(model);
    map.tracers.length = 0;
    history.length = 0;
    undo.disabled = true;
    stroke = null;
    lag = 0;
    const macro = model.cell >= 50;
    controls.inflow.max = macro ? 30000 : 300;
    controls.inflow.step = macro ? 250 : 5;
    controls.radius.min = macro ? 250 : 8;
    controls.radius.max = macro ? 4000 : 160;
    controls.radius.step = macro ? 50 : 4;
    controls.radius.value = macro ? 1000 : 28;
    for (const id of ["inflow", "rain", "roughness"]) controls[id].value = model[id];
    for (const id of Object.keys(controls)) updateInput(id);
    syncInletMarkers();
    relief?.fit();
    updateScaleLabel();
    placeMapLabels();
    terrainChanged = true;
    flatLandStale = true;
    dirtyLand = null;
    updateStats();
  }

  function pointAt(event) {
    const box = surface.getBoundingClientRect();
    const u = (event.clientX - box.left) / box.width;
    const v = (event.clientY - box.top) / box.height;
    if (reliefActive) return relief.camera.pick(u, v);
    return {
      x: clamp(u * model.width - 0.5, 0, model.width - 1),
      y: clamp(v * model.height - 0.5, 0, model.height - 1)
    };
  }

  function beginEdit() {
    history.push(model.bed.slice());
    if (history.length > 24) history.shift();
    undo.disabled = false;
  }

  function undoEdit() {
    if (!history.length) return;
    stroke = null;
    model.bed.set(history.pop());
    model.readFlow();
    undo.disabled = !history.length;
    terrainChanged = true;
    flatLandStale = true;
    dirtyLand = null;
    dirty = true;
  }

  function paint(point) {
    const radius = Number(controls.radius.value) / model.cell;
    model.edit(point.x, point.y, radius, Number(controls.strength.value), tool);
    terrainChanged = true;
    if (reliefActive) {
      flatLandStale = true;
      return;
    }
    const padding = radius + 2;
    const region = [
      Math.max(0, Math.floor((point.x - padding) * map.scale)),
      Math.max(0, Math.floor((point.y - padding) * map.scale)),
      Math.min(map.land.width, Math.ceil((point.x + padding) * map.scale)),
      Math.min(map.land.height, Math.ceil((point.y + padding) * map.scale))
    ];
    if (dirtyLand) {
      dirtyLand[0] = Math.min(dirtyLand[0], region[0]);
      dirtyLand[1] = Math.min(dirtyLand[1], region[1]);
      dirtyLand[2] = Math.max(dirtyLand[2], region[2]);
      dirtyLand[3] = Math.max(dirtyLand[3], region[3]);
    } else {
      dirtyLand = region;
    }
  }

  surface.addEventListener("contextmenu", (event) => {
    if (reliefActive) event.preventDefault();
  });
  surface.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    if (reliefActive && (event.button === 2 || (event.button === 0 && (rotateMode || event.altKey)))) {
      drag = { mode: "rotate", x: event.clientX, y: event.clientY, id: event.pointerId };
      surface.setPointerCapture(event.pointerId);
      pointer = null;
      dirty = true;
      return;
    }
    if (event.button !== 0) return;
    if (reliefActive && (panMode || event.shiftKey)) {
      drag = { mode: "pan", x: event.clientX, y: event.clientY, id: event.pointerId };
      surface.setPointerCapture(event.pointerId);
      pointer = null;
      dirty = true;
      return;
    }
    pointer = pointAt(event);
    dirty = true;
    if (!pointer || tool === "inspect") return;
    surface.setPointerCapture(event.pointerId);
    beginEdit();
    stroke = { point: pointer, id: event.pointerId };
    paint(pointer);
  });
  surface.addEventListener("pointermove", (event) => {
    if (!event.isPrimary) return;
    if (drag && drag.id === event.pointerId) {
      if (drag.mode === "rotate") {
        relief.camera.rotate((event.clientX - drag.x) * 0.007, (event.clientY - drag.y) * 0.005);
      } else {
        relief.camera.pan((drag.x - event.clientX) / surface.clientWidth, (event.clientY - drag.y) / surface.clientHeight);
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      placeMapLabels();
      dirty = true;
      return;
    }
    pointer = (panMode || rotateMode) ? null : pointAt(event);
    dirty = true;
    if (!stroke || stroke.id !== event.pointerId) return;
    const start = stroke.point;
    if (!pointer || !start) {
      stroke.point = pointer;
      if (pointer) paint(pointer);
      return;
    }
    const distance = Math.hypot(pointer.x - start.x, pointer.y - start.y);
    const spacing = Math.max(0.8, Number(controls.radius.value) / model.cell * 0.50);
    for (let offset = spacing; offset <= distance; offset += spacing) {
      const fraction = offset / distance;
      stroke.point = { x: mix(start.x, pointer.x, fraction), y: mix(start.y, pointer.y, fraction) };
      paint(stroke.point);
    }
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    surface.addEventListener(type, (event) => {
      if (event.pointerId === drag?.id) drag = null;
      if (event.pointerId === stroke?.id) stroke = null;
      const box = surface.getBoundingClientRect();
      const inside = event.clientX >= box.left && event.clientX < box.right && event.clientY >= box.top && event.clientY < box.bottom;
      if (event.pointerType === "touch" || !inside || type === "pointercancel") pointer = null;
      dirty = true;
    });
  }
  surface.addEventListener("pointerleave", () => {
    if (!stroke) pointer = null;
    dirty = true;
  });
  surface.addEventListener("blur", () => {
    pointer = null;
    dirty = true;
  });
  surface.addEventListener("keydown", (event) => {
    const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
    const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
    if (!dx && !dy && event.key !== "Enter") return;
    event.preventDefault();
    pointer ??= { x: model.sourceX, y: model.sourceY };
    pointer = {
      x: clamp(pointer.x + dx * 2, 0, model.width - 1),
      y: clamp(pointer.y + dy * 2, 0, model.height - 1)
    };
    if (event.key === "Enter" && tool !== "inspect" && !event.repeat) {
      beginEdit();
      paint(pointer);
    }
    dirty = true;
  });

  function setPan(active) {
    panMode = active;
    if (active) {
      rotateMode = false;
      byId("rotate").setAttribute("aria-pressed", "false");
    }
    drag = null;
    pointer = null;
    stroke = null;
    byId("pan").setAttribute("aria-pressed", String(active));
    viewport.classList.toggle("panning", active || rotateMode);
    instructions.textContent = active ? "Drag to pan around the watershed." : (rotateMode ? "Drag to rotate and tilt the 3D view." : tips[tool]);
    dirty = true;
  }

  function setRotate(active) {
    rotateMode = active;
    if (active) {
      panMode = false;
      byId("pan").setAttribute("aria-pressed", "false");
    }
    drag = null;
    pointer = null;
    stroke = null;
    byId("rotate").setAttribute("aria-pressed", String(active));
    viewport.classList.toggle("panning", active || panMode);
    instructions.textContent = active ? "Drag to rotate and tilt the 3D view." : (panMode ? "Drag to pan around the watershed." : tips[tool]);
    dirty = true;
  }

  function zoom(value, x, y) {
    if (!reliefActive) return;
    relief.camera.zoomAt(value, x, y);
    pointer = null;
    placeMapLabels();
    dirty = true;
  }

  byId("rotate").addEventListener("click", () => setRotate(!rotateMode));
  byId("pan").addEventListener("click", () => setPan(!panMode));
  byId("zoom-in").addEventListener("click", () => zoom(relief.camera.zoom * 1.32));
  byId("zoom-out").addEventListener("click", () => zoom(relief.camera.zoom / 1.32));
  byId("overview").addEventListener("click", () => {
    if (!reliefActive) return;
    relief.fit();
    relief.camera.zoomAt(1);
    placeMapLabels();
    dirty = true;
  });
  surface.addEventListener("wheel", event => {
    if (!reliefActive || event.ctrlKey) return;
    event.preventDefault();
    const box = surface.getBoundingClientRect();
    zoom(relief.camera.zoom * Math.exp(-clamp(event.deltaY, -160, 160) * 0.002),
      (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
  }, { passive: false });
  const fullscreenButton = byId("fullscreen");
  const syncFullscreen = () => {
    const active = document.fullscreenElement === viewport;
    fullscreenButton.setAttribute("aria-pressed", String(active));
    fullscreenButton.textContent = active ? "Exit full" : "Fullscreen";
    placeMapLabels();
    dirty = true;
  };
  fullscreenButton.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement === viewport) await document.exitFullscreen();
      else await viewport.requestFullscreen();
    } catch {}
  });
  document.addEventListener("fullscreenchange", syncFullscreen);
  byId("expand").addEventListener("click", () => {
    const wide = document.body.classList.toggle("expanded");
    byId("expand").setAttribute("aria-pressed", String(wide));
    byId("expand").textContent = wide ? "Compact map" : "Expand map";
  });
  for (const button of weatherButtons) button.addEventListener("click", () => {
    controls.rain.value = button.dataset.rain;
    updateInput("rain");
  });
  for (const button of seasonButtons) button.addEventListener("click", () => {
    model.season = button.dataset.season;
    for (const s of seasonButtons) s.setAttribute("aria-pressed", String(s === button));
    flatLandStale = true;
    terrainChanged = true;
    dirty = true;
  });
  byId("erosion").addEventListener("click", () => {
    model.erosion = !model.erosion;
    const btn = byId("erosion");
    btn.setAttribute("aria-pressed", String(model.erosion));
    btn.textContent = model.erosion ? "Erosion on" : "Erosion off";
  });
  for (const button of document.querySelectorAll("[data-surge]")) button.addEventListener("click", () => {
    model.floodWave(button.dataset.surge);
    terrainChanged = true;
    updateStats();
    dirty = true;
  });
  const soundButton = byId("sound");
  function syncSoundButton() {
    const active = weather.isSoundRunning();
    soundButton.setAttribute("aria-pressed", String(active));
    if (!weather.enabled) soundButton.textContent = "Sound off";
    else if (active) soundButton.textContent = "Sound on";
    else soundButton.textContent = "Tap for sound";
  }

  soundButton.addEventListener("click", async () => {
    soundButton.disabled = true;
    try {
      await weather.toggleSound();
      weather.soundLevel(model.rain, running && !document.hidden);
      syncSoundButton();
    } catch {
      soundButton.textContent = "Retry sound";
    } finally {
      soundButton.disabled = false;
    }
  });
  document.addEventListener("visibilitychange", () => weather.soundLevel(model.rain, running && !document.hidden));
  globalThis.riverGround?.addEventListener("load", () => { flatLandStale = true; dirty = true; });
  for (const id of Object.keys(controls)) controls[id].addEventListener("input", () => updateInput(id));
  for (const button of toolButtons) button.addEventListener("click", () => chooseTool(button.dataset.tool));
  for (const button of cameraButtons) button.addEventListener("click", () => chooseCamera(button.dataset.camera === "relief"));
  reliefCanvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    relief = null;
    chooseCamera(false);
    cameraButtons.find((button) => button.dataset.camera === "relief").disabled = true;
  });
  reliefCanvas.addEventListener("webglcontextrestored", initRelief);
  for (const button of layerButtons) button.addEventListener("click", () => {
    const view = button.dataset.view;
    for (const layer of layerButtons) layer.setAttribute("aria-pressed", String(layer === button));
    map.view = view;
    const [label, scale] = legendLabels[view];
    const legend = byId("legend");
    legend.children[0].textContent = label;
    legend.children[1].className = "gradient " + view;
    legend.children[2].textContent = scale;
    dirty = true;
  });
  for (const button of speedButtons) button.addEventListener("click", () => {
    timeScale = Number(button.dataset.speed);
    for (const speed of speedButtons) speed.setAttribute("aria-pressed", String(speed === button));
  });
  preset.addEventListener("change", reset);
  byId("reset").addEventListener("click", reset);
  undo.addEventListener("click", undoEdit);
  play.addEventListener("click", () => setPlaying(!running));
  byId("step").addEventListener("click", () => {
    setPlaying(false);
    model.advance();
    terrainChanged = true;
    updateStats();
    dirty = true;
  });
  byId("help").addEventListener("click", () => help.showModal());
  byId("close-help").addEventListener("click", () => help.close());
  document.addEventListener("keydown", (event) => {
    if (help.open || event.target.matches("input, select, textarea, [contenteditable]")) return;
    const key = event.key.toLowerCase();
    if (reliefActive && !event.ctrlKey && !event.metaKey && !event.altKey && ["w", "a", "s", "d"].includes(key)) {
      relief.camera.pan((key === "d" ? 0.06 : key === "a" ? -0.06 : 0), (key === "w" ? 0.06 : key === "s" ? -0.06 : 0));
      placeMapLabels();
      dirty = true;
      return;
    }
    if (event.repeat) return;
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault();
      undoEdit();
    } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.code === "Space" && !event.target.closest("button")) {
        event.preventDefault();
        setPlaying(!running);
      } else if (key === "f") {
        fullscreenButton.click();
      }
      const index = Number(event.key) - 1;
      if (toolButtons[index]) chooseTool(toolButtons[index].dataset.tool);
    }
  });

  function frame(now) {
    requestAnimationFrame(frame);
    const elapsed = Math.min(0.08, (now - previousFrame) / 1000);
    previousFrame = now;
    let simulated = 0;
    if (running) {
      const rate = model.cell / 4;
      const lagCap = Math.max(0.4, timeScale * 0.08) * rate;
      lag = Math.min(lagCap, lag + elapsed * timeScale * rate);
      const maxSteps = Math.min(model.size > 200000 ? 18 : 36, Math.max(6, Math.ceil(timeScale * 0.6)));
      for (let step = 0; step < maxSteps; step++) {
        const dt = model.stableStep();
        if (lag < dt) break;
        model.advance(dt);
        lag -= dt;
        simulated += dt;
      }
      if (model.erosion && simulated > 0 && now - lastErosionPaint > 600) {
        flatLandStale = true;
        terrainChanged = true;
        lastErosionPaint = now;
      }
      wildlife.update(elapsed, model);
    }
    if (dirty || running) weather.draw(running ? elapsed : 0, model, mapLocation);
    if (dirty || terrainChanged || simulated > 0 || running) {
      const radius = Number(controls.radius.value) / model.cell;
      if (reliefActive) {
        relief.draw(map.view, pointer, tool === "inspect" ? 0.85 : radius, terrainChanged || simulated > 0, wildlife);
        if (terrainChanged || simulated > 0) placeMapLabels();
        map.overlay.clearRect(0, 0, surface.width, surface.height);
        if (map.view === "flow") map.drawArrows(relief.camera);
      } else {
        if (flatLandStale) map.drawLand();
        else if (dirtyLand) map.drawLand(dirtyLand);
        flatLandStale = false;
        map.drawWater(simulated);
        if (map.view === "terrain") wildlife.draw2D(map.overlay, map.scale);
        if (pointer) map.drawBrush(pointer, radius, tool);
      }
      if (dirty || now - lastReadout > 140) {
        updateProbe();
        updateStats();
        lastReadout = now;
      }
      // The next switch to 3D uploads all edits and water changes made in 2D.
      if (!reliefActive && relief && (terrainChanged || simulated > 0)) relief.uploaded = false;
      dirtyLand = null;
      terrainChanged = false;
      dirty = false;
    }
  }

  document.body.classList.add("expanded");
  byId("expand").setAttribute("aria-pressed", "true");
  byId("expand").textContent = "Compact map";
  chooseTool(tool);
  initRelief();
  reset();
  chooseCamera(Boolean(relief));
  updateScaleLabel();
  setPlaying(running);
  const unlockEvents = ["pointerdown", "touchend", "click", "keydown"];
  const clearUnlock = () => {
    for (const type of unlockEvents) document.removeEventListener(type, unlockSound, true);
  };
  const unlockSound = async (event) => {
    if (event?.target?.closest?.("#sound")) return;
    if (!weather.enabled) {
      clearUnlock();
      return;
    }
    try {
      if (await weather.startSound()) {
        weather.soundLevel(model.rain, running && !document.hidden);
        clearUnlock();
      }
    } catch {}
    syncSoundButton();
  };
  weather.onAudioChange = () => {
    weather.soundLevel(model.rain, running && !document.hidden);
    syncSoundButton();
    if (weather.isSoundRunning()) clearUnlock();
  };
  syncSoundButton();
  unlockSound();
  for (const type of unlockEvents) document.addEventListener(type, unlockSound, { capture: true, passive: true });
  new ResizeObserver(() => { dirty = true; }).observe(viewport);
  requestAnimationFrame(frame);
})();
