/* 1タップ台（架空のパチンコ台のシミュレーター）。1タップ＝1回転。
   抽選はすべて毎回独立の乱数で、演出（リーチ表示など）は結果に影響しない。実在の機種の再現ではない。 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var BALLS_PER_1000 = 250; // 4円パチンコ：1,000円＝250玉
  var YEN_PER_BALL = 4;     // 等価の目安

  var PRESETS = {
    middle: { name: "ミドル 319", p: 319, entry: 50, rp: 99, rn: 152, first: 450, rush: 1500, lp: 10, lq: 50 },
    light:  { name: "ライトミドル 199", p: 199, entry: 50, rp: 99, rn: 117, first: 450, rush: 1000, lp: 10, lq: 50 },
    ama:    { name: "甘デジ 99", p: 99, entry: 50, rp: 60, rn: 72, first: 360, rush: 540, lp: 10, lq: 50 },
  };
  var FX = window.SIMFX;
  var LIMITS = { p: [2, 999], entry: [1, 100], rp: [1.5, 999], rn: [1, 999], first: [0, 9999], rush: [0, 9999], lp: [0, 100], lq: [0, 90], rate: [8, 40] };

  var spec = copy(PRESETS.middle), specKey = "middle", rate = 17;
  var st, locked = false, holdTimer = null, repeatTimer = null, started = false;

  function copy(o) { var r = {}; for (var k in o) r[k] = o[k]; return r; }
  function rnd() { var a = new Uint32Array(1); window.crypto.getRandomValues(a); return a[0] / 4294967296; }
  function track(name, params) { if (typeof window.gtag === "function") window.gtag("event", name, params || {}); }
  function fmt(n) { return Math.round(n).toLocaleString("ja-JP"); }
  function signed(n) { return (n > 0 ? "+" : n < 0 ? "−" : "±") + fmt(Math.abs(n)); }
  function pct(x) { var v = x * 100; return v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2); }

  /* ---------------- 台のスペックから計算する値（すべて数式。推測値は使わない） ---------------- */
  function contRate() { return 1 - Math.pow(1 - 1 / spec.rp, spec.rn); }
  // RUSH中の当り1回の平均出玉。lp%で上乗せ（1回分は確定、その後lq%で継続）＝平均 1/(1−lq) 回分が足される
  function payPerRushHit() { return spec.rush * (1 + (spec.lp / 100) / (1 - spec.lq / 100)); }
  function expectedPayPerHit() { var c = contRate(); return spec.first + (spec.entry / 100) * (c / (1 - c)) * payPerRushHit(); }
  function borderSpins() { return BALLS_PER_1000 / (expectedPayPerHit() / spec.p); }

  /* ---------------- 状態 ---------------- */
  function newSession() { st = { mode: "normal", since: 0, total: 0, hits: 0, bestChain: 0, balls: 0, used: 0, cycle: null, remain: 0 }; }

  function renderSpec() {
    var c = contRate(), b = borderSpins();
    $("spec-line").innerHTML = "初当り <b>1/" + spec.p + "</b>　RUSH突入 <b>" + spec.entry + "%</b>　RUSH中 <b>1/" + spec.rp + "</b>×<b>" + spec.rn + "回</b>（継続率 <b>" + (c * 100).toFixed(1) + "%</b>）　RUSH中の当りの <b>" + spec.lp + "%</b> で上乗せ <b>+" + fmt(spec.rush) + "玉</b>、さらに <b>" + spec.lq + "%</b> でループ";
    $("border-line").innerHTML = "この台のボーダー（等価の目安）は <b>" + (isFinite(b) ? b.toFixed(1) : "—") + "回転</b>／1,000円。いまの回転率 " + rate + "回転は、期待値 <b>" +
      (rate >= b ? "プラス" : "マイナス") + "</b>です。";
  }
  function renderLamp() {
    $("l-since").textContent = fmt(st.mode === "rush" ? st.remain : st.mode === "loop" ? st.cycle.loopHits : st.since);
    $("l-since-label").textContent = st.mode === "rush" ? "RUSH残り" : st.mode === "loop" ? "上乗せ回数" : "現在の回転";
    $("l-total").textContent = fmt(st.total);
    $("l-hits").textContent = fmt(st.hits);
    $("l-best").textContent = fmt(st.bestChain);
    var diff = st.balls - st.used;
    $("l-diff").textContent = signed(diff) + "玉";
    $("l-diff").className = diff >= 0 ? "plus" : "minus";
    $("l-yen").textContent = "約" + signed(diff * YEN_PER_BALL) + "円";
  }
  function setReels(d, cls) {
    for (var i = 0; i < 3; i++) $("r" + i).textContent = d[i];
    $("reels").className = "reels " + (cls || "");
  }
  function missDigits() {
    var a = 1 + Math.floor(rnd() * 9), b = 1 + Math.floor(rnd() * 9), c = 1 + Math.floor(rnd() * 9);
    var reach = rnd() < 0.06; // 見た目だけのリーチ（抽選のあとで決めるので、当たりやすさは変わらない）
    if (reach) { c = a; if (b === a) b = (a % 9) + 1; return { d: [a, b, c], reach: true }; }
    if (a === c) c = (c % 9) + 1;
    return { d: [a, b, c], reach: false };
  }
  function setMode(mode) {
    st.mode = mode;
    $("machine").setAttribute("data-mode", mode);
    var push = mode === "judge" || mode === "loop";
    $("btn-spin").hidden = push || mode === "result";
    $("btn-judge").hidden = !push;
    $("btn-judge").innerHTML = mode === "loop" ? "ループに<br>挑戦" : "突入<br>チャンス";
    $("hold-note").hidden = $("btn-spin").hidden;
    $("btn-spin").firstElementChild.textContent = mode === "rush" ? "RUSH" : "1回転";
    $("mode-name").textContent = mode === "rush" ? "RUSH中" : mode === "loop" ? "上乗せループ" : mode === "judge" ? "突入チャンス" : mode === "result" ? "終了" : "通常時";
    FX.bgm(mode === "rush" ? "rush" : mode === "loop" ? "loop" : null);
    renderLamp();
  }
  function msg(t) { $("msg").textContent = t; }
  // 抽選の待ち時間中に台を変えた・消した場合、古い続きは実行しない（gen が変わる）
  var gen = 0;
  function lock(ms, then) { locked = true; stopHold(); var g = gen; setTimeout(function () { if (g !== gen) return; locked = false; if (then) then(); }, ms); }

  /* ---------------- 回す ---------------- */
  function spin() {
    if (locked || (st.mode !== "normal" && st.mode !== "rush")) return;
    if (!started) { started = true; track("sim_start", { spec: specKey }); }
    if (st.mode === "normal") normalSpin(); else rushSpin();
  }
  function normalSpin() {
    st.since++; st.total++; st.used += BALLS_PER_1000 / rate;
    if (rnd() < 1 / spec.p) {
      st.hits++; st.balls += spec.first;
      st.cycle = { first: st.since, rush: false, rushHits: 0, loopHits: 0, pay: spec.first };
      var n = 1 + 2 * Math.floor(rnd() * 5);
      setReels([n, n, n], "hit"); setMode("judge");
      msg("大当り！ " + fmt(st.since) + "回転目。+" + fmt(spec.first) + "玉。突入チャンスのボタンを押してください");
      track("sim_hit", { spins: st.since, spec: specKey });
      FX.sound.hit(); FX.flash(); FX.shake(); FX.confetti(36); FX.banner("大当り"); FX.gain("+" + fmt(spec.first)); FX.vibrate([80, 40, 160]);
      lock(900);
    } else {
      var m = missDigits();
      setReels(m.d, m.reach ? "reach" : "");
      msg(m.reach ? "リーチ… はずれ" : "はずれ");
      if (m.reach) FX.sound.reach(); else FX.sound.spin();
      renderLamp();
    }
  }
  function judge() {
    if (locked) return;
    if (st.mode === "loop") return loopTry();
    if (st.mode !== "judge") return;
    var ok = rnd() < spec.entry / 100;
    track("sim_judge", { rush: ok ? 1 : 0, spec: specKey });
    setReels(["?", "?", "?"], "wait"); msg("運命の抽選…"); FX.sound.drum();
    lock(1150, function () {
      if (ok) {
        st.cycle.rush = true; st.remain = spec.rn;
        setReels([7, 7, 7], "rushin"); setMode("rush");
        FX.sound.rushIn(); FX.flash("pink"); FX.shake(); FX.confetti(50); FX.banner("RUSH突入", "pink"); FX.vibrate([60, 40, 60, 40, 220]);
        msg("RUSH突入！ 1/" + spec.rp + "を" + spec.rn + "回転以内に引けば継続");
        lock(900);
      } else {
        setReels([3, 4, 1], ""); msg("突入ならず…"); setMode("result"); FX.sound.fail();
        lock(1000, finishCycle);
      }
    });
  }
  function chainNow() { return 1 + st.cycle.rushHits + st.cycle.loopHits; }
  function addLoop() { st.cycle.loopHits++; st.cycle.pay += spec.rush; st.balls += spec.rush; }
  function loopTry() {
    var ok = rnd() < spec.lq / 100;
    setReels(["?", "?", "?"], "wait"); msg("ループ抽選…"); FX.sound.drum();
    lock(1100, function () {
      if (ok) {
        addLoop(); setReels([7, 7, 7], "gold"); renderLamp();
        FX.sound.loopHit(st.cycle.loopHits); FX.flash("rainbow"); FX.shake(); FX.confetti(40); FX.banner("ループ継続", "rainbow"); FX.gain("+" + fmt(spec.rush)); FX.vibrate([50, 30, 120]);
        msg(chainNow() + "連！ ループ継続 +" + fmt(spec.rush) + "玉（今回の合計 " + fmt(st.cycle.pay) + "玉）");
        lock(600);
      } else {
        st.remain = spec.rn; setReels([7, 7, 7], "rushin"); setMode("rush"); FX.sound.end();
        msg("ループ終了。RUSHに戻ります（今回の合計 " + fmt(st.cycle.pay) + "玉）");
        lock(700);
      }
    });
  }
  function rushSpin() {
    st.remain--; st.total++;
    if (rnd() < 1 / spec.rp) {
      st.hits++; st.cycle.rushHits++; st.cycle.pay += spec.rush; st.balls += spec.rush;
      var used = spec.rn - st.remain; st.remain = spec.rn;
      var n = 1 + Math.floor(rnd() * 9);
      setReels([n, n, n], "hit"); renderLamp();
      msg(chainNow() + "連！ " + used + "回転で当り。+" + fmt(spec.rush) + "玉（今回の合計 " + fmt(st.cycle.pay) + "玉）");
      FX.sound.rushHit(); FX.flash("pink"); FX.shake(); FX.confetti(18); FX.gain("+" + fmt(spec.rush)); FX.vibrate(70);
      if (rnd() < spec.lp / 100) {
        // 上乗せ：突入した時点で1回分は確定。続きはボタンで抽選する
        lock(700, function () {
          addLoop(); setReels([7, 7, 7], "gold"); setMode("loop");
          FX.sound.loopIn(); FX.flash("rainbow"); FX.shake(); FX.confetti(70); FX.banner("上乗せ突入", "rainbow"); FX.gain("+" + fmt(spec.rush)); FX.vibrate([100, 50, 100, 50, 300]);
          msg("上乗せ突入！ +" + fmt(spec.rush) + "玉。" + spec.lq + "%でさらに続きます");
          track("sim_loop", { spec: specKey });
          lock(1100);
        });
      } else lock(650);
    } else if (st.remain <= 0) {
      setReels([2, 6, 8], ""); msg("RUSH終了"); setMode("result"); FX.sound.end(); lock(900, finishCycle);
    } else {
      var m = missDigits(); setReels(m.d, m.reach ? "reach" : ""); renderLamp();
      if (m.reach) FX.sound.reach(); else FX.sound.spin();
      msg("残り" + st.remain + "回転");
    }
  }

  /* ---------------- 結果 ---------------- */
  var result = null;
  function titleFor(cy) {
    var chain = 1 + cy.rushHits + cy.loopHits, head = cy.first <= 10 ? "神速の" : cy.first >= spec.p * 3 ? "ハマりを越えた" : "";
    var body;
    if (!cy.rush) body = "単発職人";
    else if (cy.rushHits === 0) body = "駆け抜けの勇者";
    else if (cy.loopHits >= 4) body = "ループの覇者";
    else if (chain >= 15) body = "出玉の怪物";
    else if (chain >= 8) body = "連チャン職人";
    else if (chain >= 4) body = "RUSHの実力者";
    else body = "ひと伸びの挑戦者";
    return head + body;
  }
  function finishCycle() {
    var cy = st.cycle, chain = 1 + cy.rushHits + cy.loopHits;
    if (chain > st.bestChain) st.bestChain = chain;
    var faster = 1 - Math.pow(1 - 1 / spec.p, cy.first - 1);   // これより早く当たる確率
    var cost = cy.first * (BALLS_PER_1000 / rate);
    result = { first: cy.first, rush: cy.rush, chain: chain, rushHits: cy.rushHits, loopHits: cy.loopHits, pay: cy.pay, diff: cy.pay - cost,
      title: titleFor(cy), faster: faster, reachK: cy.rushHits > 0 ? Math.pow(contRate(), cy.rushHits) : null };
    $("res-title").textContent = result.title;
    $("res-first").textContent = fmt(result.first) + "回転";
    $("res-chain").textContent = result.rush ? result.chain + "連" + (result.loopHits ? "（うち上乗せ" + result.loopHits + "回）" : "") : "突入ならず";
    $("res-pay").textContent = fmt(result.pay) + "玉";
    $("res-diff").textContent = signed(result.diff) + "玉（約" + signed(result.diff * YEN_PER_BALL) + "円）";
    $("res-diff").className = result.diff >= 0 ? "plus" : "minus";
    var luck = "同じ台で100人が打つと、約" + pct(result.faster) + "人はあなたより早く初当りします。";
    if (result.reachK !== null) luck += " RUSHで" + result.rushHits + "回以上当てられる人は、突入した人の" + pct(result.reachK) + "%です。";
    $("res-luck").textContent = luck;
    $("result").hidden = false;
    renderLamp();
    track("sim_end", { chain: result.rush ? result.chain : 0, spins: result.first, pay: result.pay, spec: specKey });
    $("result").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function resume() {
    $("result").hidden = true; st.since = 0; st.cycle = null; setReels([1, 2, 3], ""); setMode("normal"); msg("通常時に戻りました");
    $("machine").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function reset(note) {
    gen++; stopHold(); locked = false; newSession(); $("result").hidden = true; setReels([1, 2, 3], ""); setMode("normal"); renderSpec();
    msg(note || "ボタンを押すと1回転します");
  }
  function pageUrl() { return "https://uranai-labo.github.io/uranai-lab/sim.html"; }
  function shareText() {
    return "【1タップ台 1/" + spec.p + "】" + fmt(result.first) + "回転で初当り → " + (result.rush ? "RUSH " + result.chain + "連" : "RUSH突入ならず") +
      "・出玉" + fmt(result.pay) + "玉\n称号「" + result.title + "」\n#1タップ台";
  }
  function share() {
    if (!result) return;
    track("sim_share", { method: "x" });
    window.open("https://twitter.com/intent/tweet?text=" + encodeURIComponent(shareText()) + "&url=" + encodeURIComponent(pageUrl()), "_blank", "noopener");
  }
  function drawCard() {
    var cv = document.createElement("canvas"); cv.width = 1200; cv.height = 630;
    var g = cv.getContext("2d"), font = '"Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif';
    g.fillStyle = "#12071f"; g.fillRect(0, 0, 1200, 630);
    g.strokeStyle = "#ffb703"; g.lineWidth = 10; g.strokeRect(24, 24, 1152, 582);
    g.textAlign = "center"; g.fillStyle = "#ffb703"; g.font = "bold 34px " + font;
    g.fillText("1タップ台　1/" + spec.p + "・RUSH継続" + (contRate() * 100).toFixed(1) + "%（架空の台）", 600, 90);
    g.fillStyle = "#ffffff"; g.font = "bold 76px " + font; g.fillText("「" + result.title + "」", 600, 200);
    g.font = "bold 58px " + font; g.fillStyle = "#ff2d78";
    g.fillText(fmt(result.first) + "回転で初当り　" + (result.rush ? "RUSH " + result.chain + "連" : "突入ならず"), 600, 320);
    g.fillStyle = "#ffffff"; g.fillText("出玉 " + fmt(result.pay) + "玉　差玉 " + signed(result.diff) + "玉", 600, 415);
    g.fillStyle = "#c9bde0"; g.font = "30px " + font;
    g.fillText("100人中 約" + pct(result.faster) + "人が、もっと早く初当り", 600, 490);
    g.fillText("パチンコ・スロット占い　uranai-labo.github.io/uranai-lab/sim.html", 600, 560);
    return cv;
  }
  function save() {
    if (!result) return;
    track("sim_share", { method: "image" });
    drawCard().toBlob(function (blob) {
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "1tap-result.png";
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    }, "image/png");
  }

  /* ---------------- 設定 ---------------- */
  var FIELDS = ["p", "entry", "rp", "rn", "first", "rush", "lp", "lq"];
  function fillForm() { FIELDS.forEach(function (k) { $("f-" + k).value = spec[k]; }); $("f-rate").value = rate; }
  function clamp(k, v, fallback) { v = parseFloat(v); if (!isFinite(v)) return fallback; return Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], v)); }
  function applyForm() {
    FIELDS.forEach(function (k) { var v = clamp(k, $("f-" + k).value, spec[k]); if (k === "rn" || k === "first" || k === "rush") v = Math.round(v); spec[k] = v; });
    rate = clamp("rate", $("f-rate").value, rate);
    specKey = "custom";
    Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) { b.setAttribute("aria-pressed", "false"); });
    fillForm(); reset("設定を変えて、最初から打ち直します");
  }
  function usePreset(key) {
    specKey = key; spec = copy(PRESETS[key]);
    Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-preset") === key)); });
    fillForm(); reset(spec.name + " の台に座りました");
  }

  /* ---------------- 操作（タップ＝1回転、長押し＝連続） ---------------- */
  function stopHold() { clearTimeout(holdTimer); clearInterval(repeatTimer); holdTimer = repeatTimer = null; }
  var spinBtn = $("btn-spin");
  spinBtn.addEventListener("pointerdown", function (e) {
    if (e.button > 0) return;
    stopHold(); spin();
    if (locked) return;
    holdTimer = setTimeout(function () { repeatTimer = setInterval(spin, 70); }, 380);
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach(function (t) { spinBtn.addEventListener(t, stopHold); });
  spinBtn.addEventListener("click", function (e) { if (e.detail === 0) spin(); }); // キーボード操作
  spinBtn.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  window.addEventListener("blur", stopHold);
  $("btn-judge").addEventListener("click", function () { FX.unlock(); judge(); });
  function renderMute() { var m = FX.isMuted(); $("btn-sound").textContent = m ? "🔇 音なし" : "🔊 音あり"; $("btn-sound").setAttribute("aria-pressed", String(!m)); }
  $("btn-sound").addEventListener("click", function () { FX.setMuted(!FX.isMuted()); renderMute(); if (!FX.isMuted()) FX.sound.rushHit(); });
  renderMute();
  $("btn-resume").addEventListener("click", resume);
  $("btn-reset").addEventListener("click", function () { reset("データを消して、最初から打ち直します"); });
  $("btn-share").addEventListener("click", share);
  $("btn-save").addEventListener("click", save);
  $("btn-apply").addEventListener("click", applyForm);
  Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) { b.addEventListener("click", function () { usePreset(b.getAttribute("data-preset")); }); });

  fillForm(); reset();
})();
