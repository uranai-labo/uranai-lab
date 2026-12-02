/* 1タップ台の音と演出。音はブラウザ内で合成する（音源ファイルは使わない）。演出は見た目だけで、抽選には関係しない。 */
window.SIMFX = (function () {
  "use strict";
  var ac = null, master = null, bgmTimer = null, bgmStep = 0, bgmKind = null;
  var muted = false;
  try { muted = localStorage.getItem("pslab_sim_mute") === "1"; } catch (e) { /* 保存できなくても動く */ }
  var calm = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);

  function ctx() {
    var C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    if (!ac) { ac = new C(); master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination); }
    if (ac.state === "suspended") ac.resume();
    return ac;
  }
  function tone(freq, dur, opt) {
    if (muted || !ctx()) return;
    opt = opt || {};
    var t = ac.currentTime + (opt.at || 0), o = ac.createOscillator(), g = ac.createGain();
    o.type = opt.type || "square";
    o.frequency.setValueAtTime(freq, t);
    if (opt.to) o.frequency.exponentialRampToValueAtTime(opt.to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(opt.vol || 0.15, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, at, vol, hz) {
    if (muted || !ctx()) return;
    var n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    f.type = "bandpass"; f.frequency.value = hz || 900; g.gain.value = vol || 0.2;
    s.buffer = buf; s.connect(f); f.connect(g); g.connect(master); s.start(ac.currentTime + (at || 0));
  }
  function notes(list, step, dur, opt) {
    list.forEach(function (f, i) { var o = { at: i * step }; for (var k in opt) o[k] = opt[k]; tone(f, dur, o); });
  }

  var sound = {
    spin: function () { tone(150, 0.035, { type: "triangle", vol: 0.12, to: 90 }); noise(0.025, 0, 0.08, 2400); },
    reach: function () { tone(320, 0.42, { type: "sawtooth", vol: 0.09, to: 960 }); notes([880, 880, 880], 0.12, 0.07, { vol: 0.07 }); },
    hit: function () { notes([523, 659, 784, 1047, 784, 1047, 1319], 0.085, 0.16, { vol: 0.14 }); tone(131, 0.6, { type: "sawtooth", vol: 0.1 }); noise(0.35, 0, 0.18, 3200); },
    drum: function () { for (var i = 0; i < 18; i++) noise(0.05, i * 0.055, 0.1 + i * 0.012, 260); },
    rushIn: function () { notes([392, 523, 659, 784, 1047, 1319, 1568], 0.07, 0.2, { vol: 0.15 }); notes([1568, 2093], 0.12, 0.4, { at: 0.5, type: "triangle", vol: 0.14 }); noise(0.5, 0, 0.2, 5000); },
    fail: function () { notes([392, 330, 262, 196], 0.17, 0.22, { type: "triangle", vol: 0.15 }); },
    rushHit: function () { notes([784, 988, 1175, 1568], 0.065, 0.14, { vol: 0.14 }); noise(0.18, 0, 0.14, 4000); },
    loopIn: function () { tone(200, 0.55, { type: "sawtooth", vol: 0.14, to: 1800 }); notes([1047, 1319, 1568, 2093, 1568, 2093, 2637], 0.08, 0.22, { at: 0.45, vol: 0.14 }); noise(0.6, 0.45, 0.22, 6000); },
    loopHit: function (k) { var base = 784 * Math.pow(1.0595, Math.min(12, k)); notes([base, base * 1.26, base * 1.5, base * 2], 0.06, 0.15, { vol: 0.15 }); noise(0.2, 0, 0.16, 5200); },
    end: function () { notes([659, 523, 392, 523], 0.16, 0.25, { type: "triangle", vol: 0.13 }); },
    stop: function () { tone(210, 0.05, { type: "square", vol: 0.09, to: 120 }); },
    tick: function (k) { tone(420 + k * 38, 0.07, { type: "square", vol: 0.1 }); noise(0.04, 0, 0.06, 1800); },
    miss: function () { tone(240, 0.28, { type: "triangle", vol: 0.12, to: 110 }); },
    // 先バレ：重い一撃（ドドンッ＋低い和音の余韻）
    saki: function () {
      tone(120, 0.5, { type: "sine", vol: 0.55, to: 36 }); noise(0.22, 0, 0.42, 130);
      tone(100, 0.9, { type: "sine", vol: 0.6, at: 0.17, to: 30 }); noise(0.35, 0.17, 0.48, 95);
      [65.4, 98, 130.8, 196].forEach(function (f, i) { tone(f, 1.15, { type: i < 2 ? "sawtooth" : "triangle", vol: i < 2 ? 0.13 : 0.1, at: 0.17 }); tone(f * 1.006, 1.15, { type: "triangle", vol: 0.07, at: 0.17 }); });
      tone(392, 0.9, { type: "triangle", vol: 0.06, at: 0.17, to: 370 });
    },
    // キュイン：図柄がそろった瞬間だけ鳴らす
    kyuin: function () { tone(700, 0.2, { type: "sawtooth", vol: 0.17, to: 3200 }); tone(3200, 0.4, { type: "square", vol: 0.11, at: 0.19, to: 2900 }); notes([2093, 3136], 0.07, 0.2, { at: 0.22, type: "sine", vol: 0.15 }); noise(0.25, 0, 0.14, 7000); },
    // ぷちゅん：一瞬の落下音のあとは無音
    puchun: function () { noise(0.07, 0, 0.35, 3000); tone(1700, 0.2, { type: "sine", vol: 0.3, to: 34 }); tone(90, 0.22, { type: "square", vol: 0.14, at: 0.02, to: 30 }); },
    spReach: function () { for (var i = 0; i < 6; i++) { tone(80, 0.13, { type: "sine", vol: 0.28, at: i * 0.28, to: 42 }); } tone(220, 1.6, { type: "sawtooth", vol: 0.06, to: 880 }); notes([660, 880, 660, 880], 0.11, 0.09, { vol: 0.1 }); },
    geki: function () { notes([784, 784, 784, 1047, 1319, 1568], 0.1, 0.15, { vol: 0.15 }); tone(180, 2.4, { type: "sawtooth", vol: 0.08, to: 1400 }); for (var i = 0; i < 12; i++) noise(0.07, 0.6 + i * 0.16, 0.1 + i * 0.012, 220); },
    premium: function () { notes([523, 659, 784, 1047, 1319, 1568, 2093, 1568, 2093, 2637, 3136], 0.085, 0.22, { vol: 0.15 }); notes([131, 165, 196, 262], 0.23, 0.35, { type: "sawtooth", vol: 0.12 }); noise(0.9, 0, 0.2, 6000); },
    revive: function () { tone(120, 0.5, { type: "sawtooth", vol: 0.16, to: 1600 }); notes([784, 1047, 1319, 1568, 2093, 1568, 2093, 2637], 0.08, 0.24, { at: 0.35, vol: 0.16 }); noise(0.8, 0.35, 0.24, 5000); },
  };

  /* RUSH中・ループ中のBGM（短い繰り返し） */
  var BGM = { rush: { ms: 140, seq: [262, 392, 523, 392, 294, 440, 587, 440, 330, 494, 659, 494, 294, 440, 587, 440] },
              loop: { ms: 105, seq: [523, 659, 784, 1047, 587, 740, 880, 1175, 659, 831, 988, 1319, 587, 740, 880, 1175] } };
  function bgm(kind) {
    if (kind === bgmKind && bgmTimer) return;
    clearInterval(bgmTimer); bgmTimer = null; bgmKind = kind;
    if (!kind || muted || document.hidden) return;
    var b = BGM[kind]; bgmStep = 0;
    bgmTimer = setInterval(function () {
      tone(b.seq[bgmStep % b.seq.length], b.ms / 1000 * 0.8, { vol: 0.035 });
      if (bgmStep % 4 === 0) { tone(90, 0.1, { type: "sine", vol: 0.16, to: 45 }); }
      bgmStep++;
    }, b.ms);
  }
  document.addEventListener("visibilitychange", function () { var k = bgmKind; if (document.hidden) { clearInterval(bgmTimer); bgmTimer = null; } else { bgmKind = null; bgm(k); } });

  function setMuted(m) {
    muted = m;
    try { localStorage.setItem("pslab_sim_mute", m ? "1" : "0"); } catch (e) { /* 無視 */ }
    var k = bgmKind; bgmKind = null; bgm(k);
  }

  /* ---------------- 見た目の演出（#fx の中に出して、終わったら消す） ---------------- */
  function layer() { return document.getElementById("fx"); }
  function add(cls, text, life, style) {
    var e = document.createElement("span"); e.className = cls; if (text) e.textContent = text;
    if (style) for (var k in style) e.style.setProperty(k, style[k]);
    layer().appendChild(e); setTimeout(function () { e.remove(); }, life);
  }
  function banner(text, kind) { add("fx-banner " + (kind || ""), text, 1100); }
  function gain(text) { add("fx-gain", text, 950); }
  function flash(kind) { if (!calm) add("fx-flash " + (kind || ""), "", 600); }
  function confetti(n) {
    if (calm) return;
    var colors = ["#ffb703", "#ff2d78", "#7cf5ff", "#ffffff", "#9dff6e"];
    for (var i = 0; i < n; i++) {
      add("fx-bit", "", 1300, { left: (Math.random() * 100) + "%", background: colors[i % colors.length], "--dx": (Math.random() * 120 - 60) + "px", "animation-delay": (Math.random() * 0.25) + "s" });
    }
  }
  function shake() {
    if (calm) return;
    var m = document.getElementById("machine"); m.classList.remove("shake"); void m.offsetWidth; m.classList.add("shake");
  }
  function vibrate(p) { if (!muted && navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(p); }

  return { sound: sound, tone: tone, noise: noise, notes: notes, bgm: bgm,banner: banner, gain: gain, flash: flash, confetti: confetti, shake: shake, vibrate: vibrate,
           isMuted: function () { return muted; }, setMuted: setMuted, unlock: ctx };
})();
