/* 通常時の予告演出。抽選結果が決まったあとに選ぶ（当たりやすさは変えない）。
   各演出は「当りのときに出る割合 a」と「期待度 t（出たときに当りである割合）」で定義し、
   はずれで出る割合は式で逆算する。画面の一覧も同じ数字から計算するので、表示と実際がずれない。 */
window.SIMY = (function () {
  "use strict";
  var FX = window.SIMFX;

  // excl: 同じグループの中では1回転に1つ。reachOnly: リーチになった回転でだけ出る
  var GROUPS = [
    { key: "reach", items: [
      { id: "n", name: "ノーマルリーチ", a: 0.15, t: 0.01 },
      { id: "sp", name: "SPリーチ（赤）", a: 0.50, t: 0.15 },
      { id: "geki", name: "激アツリーチ（虹）", a: 0.35, t: 0.80 } ] },
    { key: "serifu", items: [
      { id: "blue", name: "ロトのセリフ（青）「もしや…？」", a: 0.25, t: 0.03, text: "もしや…？" },
      { id: "green", name: "ロトのセリフ（緑）「チャンスかも」", a: 0.20, t: 0.08, text: "チャンスかも" },
      { id: "red", name: "ロトのセリフ（赤）「これは熱いぞ！」", a: 0.25, t: 0.40, text: "これは熱いぞ！" },
      { id: "rainbow", name: "ロトのセリフ（虹）「大当りじゃ！」", a: 0.03, t: 1, text: "大当りじゃ！" } ] },
    { key: "step", items: [
      { id: "2", name: "ステップアップ予告 STEP2止まり", a: 0.15, t: 0.02 },
      { id: "3", name: "ステップアップ予告 STEP3止まり", a: 0.20, t: 0.10 },
      { id: "4", name: "ステップアップ予告 STEP4", a: 0.30, t: 0.45 } ] },
    { key: "giji", items: [
      { id: "2", name: "擬似連 ×2", a: 0.20, t: 0.05 },
      { id: "3", name: "擬似連 ×3", a: 0.30, t: 0.30 },
      { id: "4", name: "擬似連 ×4", a: 0.10, t: 0.90 } ] },
    { key: "quiet", items: [ { id: "q", name: "静寂（回転音が消える）", a: 0.10, t: 0.25 } ] },
    { key: "cutin", reachOnly: true, items: [
      { id: "red", name: "カットイン（赤）", a: 0.30, t: 0.50 },
      { id: "gold", name: "カットイン（金）", a: 0.15, t: 0.85 } ] },
    { key: "drop", reachOnly: true, items: [ { id: "d", name: "役物落下（占の玉）", a: 0.15, t: 0.60 } ] },
    { key: "mure", reachOnly: true, items: [ { id: "m", name: "水晶玉の群れ", a: 0.12, t: 0.75 } ] },
    { key: "ware", reachOnly: true, items: [ { id: "w", name: "画面割れ", a: 0.08, t: 0.90 } ] },
  ];

  /* ---------------- 確率の計算 ---------------- */
  // p=初当り確率、d=初当りのうちRUSH直行の割合（直行はぷちゅんだけで、予告は出ない）
  function rates(p, d) {
    var h = p * (1 - d), miss = 1 - p, out = {}, reachMiss = 0;
    GROUPS.forEach(function (g) {
      var b = g.items.map(function (it) { return it.t >= 1 ? 0 : it.a * h * (1 - it.t) / (it.t * miss); });
      var sum = b.reduce(function (x, y) { return x + y; }, 0);
      var cap = g.reachOnly ? reachMiss : 1;
      if (sum > cap && sum > 0) b = b.map(function (v) { return v * cap / sum; });
      if (g.key === "reach") reachMiss = b.reduce(function (x, y) { return x + y; }, 0);
      out[g.key] = b;
    });
    out.reachMiss = reachMiss;
    return out;
  }
  function choose(items, probs, r) {
    var acc = 0;
    for (var i = 0; i < items.length; i++) { acc += probs[i]; if (r < acc) return items[i]; }
    return null;
  }
  // 1回転ぶんの予告を選ぶ。返り値の reach はリーチの種類（なければ null）
  function plan(isHit, p, d, rnd) {
    var rt = rates(p, d), res = { reach: null };
    GROUPS.forEach(function (g) {
      var probs;
      if (isHit) probs = g.items.map(function (it) { return it.a; });
      else if (g.reachOnly) { if (!res.reach) return; probs = rt[g.key].map(function (v) { return rt.reachMiss > 0 ? v / rt.reachMiss : 0; }); }
      else probs = rt[g.key];
      var it = choose(g.items, probs, rnd());
      if (it) res[g.key] = g.key === "reach" ? it.id : it;
    });
    return res;
  }
  // 画面の一覧用：[{name, trust, every}]（everyは「約◯回転に1回」）
  function table(p, d) {
    var rt = rates(p, d), h = p * (1 - d), miss = 1 - p, rows = [];
    GROUPS.forEach(function (g) {
      g.items.forEach(function (it, i) {
        var hit = h * it.a, all = hit + miss * rt[g.key][i];
        if (all > 0) rows.push({ name: it.name, trust: hit / all, every: 1 / all });
      });
    });
    return rows;
  }

  /* ---------------- 音 ---------------- */
  var snd = {
    serifu: function (level) { var f = [440, 554, 740, 988][level]; FX.notes([f, f * 1.5], 0.09, 0.16, { type: "triangle", vol: 0.16 }); if (level >= 2) FX.noise(0.2, 0, 0.14, 3800); },
    step: function (k) { FX.tone(300 + k * 190, 0.12, { type: "square", vol: 0.12, to: 380 + k * 240 }); if (k >= 4) FX.noise(0.3, 0, 0.18, 4200); },
    giji: function (k) { FX.tone(110, 0.22, { type: "sawtooth", vol: 0.2, to: 60 }); FX.noise(0.18, 0, 0.22, 700); FX.notes([392 + k * 90, 587 + k * 130], 0.08, 0.14, { at: 0.12, vol: 0.12 }); },
    cutin: function (gold) { FX.noise(0.22, 0, 0.26, 6500); FX.tone(500, 0.3, { type: "sawtooth", vol: 0.13, to: 2000 }); FX.notes(gold ? [1319, 1760, 2637] : [880, 1175], 0.08, 0.26, { at: 0.2, vol: 0.14 }); },
    drop: function () { FX.tone(900, 0.3, { type: "sine", vol: 0.14, to: 120 }); FX.tone(70, 0.45, { type: "sine", vol: 0.34, at: 0.28, to: 30 }); FX.noise(0.3, 0.28, 0.3, 260); },
    mure: function () { for (var i = 0; i < 14; i++) FX.tone(1400 + (i % 5) * 300, 0.12, { type: "sine", vol: 0.08, at: i * 0.06 }); },
    ware: function () { FX.noise(0.12, 0, 0.35, 5200); FX.noise(0.4, 0.09, 0.2, 7600); FX.tone(2600, 0.25, { type: "square", vol: 0.1, to: 400 }); },
  };

  /* ---------------- 見た目 ---------------- */
  function put(cls, html, life) {
    var e = document.createElement("div"); e.className = cls; e.innerHTML = html || "";
    document.getElementById("fx").appendChild(e); setTimeout(function () { e.remove(); }, life);
    return e;
  }
  function roto() { return '<img src="images/roto-san.webp" alt="">'; }

  // 回り始めてから左が止まるまでの予告。c = { wait, rnd, startReels, stopReel, msg }
  async function during(o, c) {
    var y = o.yokoku || {};
    if (y.step) {
      var last = Number(y.step.id);
      for (var s = 1; s <= last; s++) { put("fx-step s" + s, "STEP " + s, 330); snd.step(s); await c.wait(s === last ? 430 : 300); }
    }
    if (y.serifu) {
      var level = ["blue", "green", "red", "rainbow"].indexOf(y.serifu.id);
      put("fx-serifu " + y.serifu.id, roto() + "<span>" + y.serifu.text + "</span>", 950); snd.serifu(level); c.msg("ロト「" + y.serifu.text + "」");
      if (level === 3) { FX.flash("rainbow"); FX.confetti(30); }
      await c.wait(900);
    }
    if (y.giji) {
      var times = Number(y.giji.id);
      for (var k = 2; k <= times; k++) {
        await c.wait(220); var a = 1 + Math.floor(c.rnd() * 9);
        c.stopReel(0, a); await c.wait(110); c.stopReel(2, (a % 9) + 1); await c.wait(110); c.stopReel(1, "▶");
        FX.banner("擬似連 ×" + k, k >= 4 ? "rainbow" : k === 3 ? "pink" : ""); snd.giji(k); FX.shake(); c.msg("擬似連 ×" + k);
        await c.wait(620); c.startReels();
      }
      await c.wait(200);
    }
  }
  // 左が止まった直後（役物落下）
  async function afterLeft(o, c) {
    if (o.yokoku && o.yokoku.drop) { put("fx-drop", "占", 1100); snd.drop(); c.wait(300).then(function () { FX.shake(); FX.flash(); }); await c.wait(900); }
  }
  // リーチになったあと、中リールが動き出す前
  async function onReach(o, c) {
    var y = o.yokoku || {};
    if (y.mure) { var e = put("fx-mure", "", 1400); for (var i = 0; i < 24; i++) { var b = document.createElement("span"); b.textContent = "🔮"; b.style.top = (i % 6) * 16 + c.rnd() * 8 + "%"; b.style.animationDelay = (c.rnd() * 0.5) + "s"; e.appendChild(b); } snd.mure(); c.msg("水晶玉の群れ！"); await c.wait(1100); }
    if (y.cutin) { var gold = y.cutin.id === "gold"; put("fx-cutin " + y.cutin.id, roto() + "<b>" + (gold ? "運命の刻じゃ！！" : "ここが勝負じゃ！") + "</b>", 1100); snd.cutin(gold); FX.flash(gold ? "" : "pink"); FX.vibrate(150); await c.wait(1100); }
    if (y.ware) { var w = put("fx-crack", "", 1500); for (var j = 0; j < 11; j++) { var l = document.createElement("i"); l.style.transform = "rotate(" + (j * 33 + c.rnd() * 18) + "deg)"; l.style.width = (38 + c.rnd() * 30) + "%"; w.appendChild(l); } snd.ware(); FX.shake(); c.msg("画面が割れた！！"); await c.wait(800); }
  }

  return { plan: plan, rates: rates, table: table, during: during, afterLeft: afterLeft, onReach: onReach };
})();
