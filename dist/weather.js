"use strict";

class WatershedWeather {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.motion = matchMedia("(prefers-reduced-motion: reduce)");
    this.drops = Array.from({ length: 900 }, () => ({
      x: Math.random(), y: Math.random(), near: Math.random()
    }));
    this.audio = null;
    this.rumbling = new Set();
    this.enabled = true;
    this.heardStrike = false;
    this.onAudioChange = null;
    this.reset();
  }

  reset() {
    this.clock = 0;
    this.nextStrike = 2.4;
    this.bolt = null;
    this.rings = [];
    this.stopThunder();
  }

  ensureAudio() {
    if (!this.audio) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return false;
      this.audio = new Audio();
      const rate = this.audio.sampleRate;
      this.noise = this.audio.createBuffer(2, rate * 4, rate);
      for (let channel = 0; channel < 2; channel++) {
        const samples = this.noise.getChannelData(channel);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      this.rainSource = this.audio.createBufferSource();
      this.rainSource.buffer = this.noise;
      this.rainSource.loop = true;
      this.filter = this.audio.createBiquadFilter();
      this.filter.type = "lowpass";
      this.rainGain = this.audio.createGain();
      this.rainGain.gain.value = 0;
      this.rainSource.connect(this.filter).connect(this.rainGain).connect(this.audio.destination);
      this.rainSource.start();
      this.audio.addEventListener("statechange", () => this.onAudioChange?.());
    }
    return true;
  }

  isSoundRunning() {
    return this.enabled && Boolean(this.audio) && this.audio.state === "running";
  }

  async startSound() {
    if (!this.enabled || !this.ensureAudio()) return false;
    if (this.audio.state !== "running") await this.audio.resume();
    if (this.audio.state === "running" && !this.heardStrike && this.nextStrike - this.clock > 0.8) {
      this.nextStrike = this.clock + 0.5;
    }
    this.onAudioChange?.();
    return this.audio.state === "running";
  }

  async toggleSound() {
    if (!this.isSoundRunning()) {
      this.enabled = true;
      await this.startSound();
    } else {
      this.enabled = false;
      this.stopThunder();
      this.onAudioChange?.();
    }
    return this.isSoundRunning();
  }

  stopThunder() {
    for (const source of this.rumbling) source.stop();
    this.rumbling.clear();
  }

  soundLevel(rain, running) {
    if (!this.audio) return;
    const level = this.enabled && running ? Math.min(1, Math.sqrt(rain / 180)) : 0;
    this.rainGain.gain.setTargetAtTime(level * 0.16, this.audio.currentTime, 0.12);
    this.filter.frequency.setTargetAtTime(1400 + 4200 * level, this.audio.currentTime, 0.15);
    if (!level || rain < 40) this.stopThunder();
  }

  strike() {
    const x = 0.12 + Math.random() * 0.72;
    const endY = 0.22 + Math.random() * 0.27;
    const points = [[x, -0.02]];
    for (let i = 1; i <= 13; i++) {
      points.push([points[i - 1][0] + (Math.random() - 0.5) * 0.029, endY * i / 13]);
    }
    this.bolt = { points, when: this.clock };
    if (!this.isSoundRunning()) return;
    this.heardStrike = true;
    const ctx = this.audio;
    const start = ctx.currentTime + 0.7 + endY * 3;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(490, start);
    filter.frequency.exponentialRampToValueAtTime(68, start + 3.6);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(0.83, start + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.24, start + 0.8);
    gain.gain.exponentialRampToValueAtTime(0.53, start + 1.25);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 4.6);
    source.connect(filter).connect(gain).connect(ctx.destination);
    this.rumbling.add(source);
    source.onended = () => { this.rumbling.delete(source); source.disconnect(); filter.disconnect(); gain.disconnect(); };
    source.start(start);
    source.stop(start + 4.7);
  }

  draw(dt, model, project) {
    const { canvas, ctx } = this;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const intensity = Math.min(1, Math.sqrt(model.rain / 180));
    if (!intensity) {
      this.reset();
      return;
    }
    this.clock += dt;
    if (model.rain < 40) {
      this.nextStrike = this.clock + 2.4;
      this.bolt = null;
    } else if (dt && this.clock >= this.nextStrike) {
      this.strike();
      this.nextStrike = this.clock + 7 + Math.random() * 9 / intensity;
    }

    const mist = ctx.createLinearGradient(0, 0, w * 0.23, h);
    mist.addColorStop(0, 'rgba(93,111,132,' + (0.37 * intensity) + ')');
    mist.addColorStop(1, 'rgba(30,45,59,' + (0.12 * intensity) + ')');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 0, w, h);
    const reduced = this.motion.matches;
    const count = Math.min(this.drops.length, Math.ceil(w * h / 1200 * intensity * (reduced ? 0.16 : 1)));
    for (let layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(212,231,241,' + (0.14 + 0.064 * layer) + ')';
      ctx.lineWidth = 0.55 + layer * 0.22;
      for (let i = layer; i < count; i += 3) {
        const drop = this.drops[i];
        const speed = (0.48 + drop.near * 0.74) * (reduced ? 0.4 : 1);
        const y = ((drop.y + this.clock * speed) % 1) * (h + 25) - 15;
        const x = ((drop.x + this.clock * speed * 0.082) % 1) * (w + 25) - 15;
        const length = 4 + drop.near * 10;
        ctx.moveTo(x, y);
        ctx.lineTo(x + length * 0.21, y + length);
      }
      ctx.stroke();
    }
    for (let i = 0; i < Math.ceil(dt * 2100 * intensity); i++) {
      const index = Math.floor(Math.random() * model.size);
      if (model.water[index] > 0.09) this.rings.push({ x: index % model.width, y: Math.floor(index / model.width), birth: this.clock });
    }
    this.rings = this.rings.filter(r => this.clock - r.birth < 0.56);
    for (const ring of this.rings) {
      const age = (this.clock - ring.birth) / 0.56;
      const [u, v] = project(ring.x, ring.y);
      ctx.strokeStyle = 'rgba(213,241,240,' + (0.4 * (1 - age)) + ')';
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.ellipse(u*w, v*h, 0.6+3.1*age, 0.3+1.2*age, 0, 0, 2*Math.PI);
      ctx.stroke();
    }
    if (this.bolt && !reduced) {
      const age = this.clock - this.bolt.when;
      if (age < 0.48) {
        const alpha = Math.exp(-8 * age);
        ctx.fillStyle = 'rgba(206,220,241,' + (0.18 * alpha) + ')';
        ctx.fillRect(0, 0, w, h);
        ctx.save();
        ctx.shadowBlur = 12;
        ctx.shadowColor = '#cadfff';
        ctx.strokeStyle = 'rgba(244,250,255,' + alpha + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        this.bolt.points.forEach(([x,y], i) => i ? ctx.lineTo(x*w,y*h) : ctx.moveTo(x*w,y*h));
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}
