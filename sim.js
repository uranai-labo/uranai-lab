/* 1タップ台（架空のパチンコ台のシミュレーター）。1タップ＝1回転。
   抽選はすべて毎回独立の乱数で先に決め、演出（リーチ・先バレ・ぷちゅん・復活など）はその結果を見てから選ぶ。
   演出は当たりやすさを変えない。架空の台と、実機の数値を使う台（非公式の再現・sim-real.js）がある。 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var BALLS_PER_1000 = 250; // 4円パチンコ：1,000円＝250玉
  var YEN_PER_BALL = 4;     // 等価の目安

  var PRESETS = {
    middle: { name: "ミドル 319", p: 319, entry: 50, rp: 99, rn: 168, first: 450, rush: 1500, lp: 10, lq: 50, dr: 1, dp: 3000 },
    light:  { name: "ライトミドル 199", p: 199, entry: 50, rp: 99, rn: 157, first: 450, rush: 1000, lp: 10, lq: 50, dr: 1, dp: 3000 },
    ama:    { name: "甘デジ 99", p: 99, entry: 50, rp: 60, rn: 85, first: 360, rush: 540, lp: 10, lq: 50, dr: 1, dp: 3000 },
  };
  var LIMITS = { p: [2, 999], entry: [1, 100], rp: [1.5, 999], rn: [1, 999], first: [0, 9999], rush: [0, 9999], lp: [0, 100], lq: [0, 90], dr: [0, 100], dp: [0, 9999], rate: [8, 40] };

  /* 演出の割合（見た目だけ）。先バレは「鳴った回転の当り期待度」が SAKI_TRUST になるように、はずれで鳴る割合を逆算する */
  var SAKI_ON_HIT = 0.8, SAKI_TRUST = 0.5, SAKI_TRUST_RUSH = 0.95;   // RUSH中の先バレは大当り濃厚
  // RUSH中のリーチ。a=当りのときに出る割合、t=期待度（はずれで出る割合は逆算する）
  var RUSH_REACH = [
    { id: "n", name: "ノーマルリーチ", a: 0.50, t: 0.20 },
    { id: "sp", name: "SPリーチ（赤）", a: 0.35, t: 0.40 },
    { id: "geki", name: "激アツリーチ（虹）", a: 0.15, t: 0.95 },
  ];
  // 「ぷちゅん」はRUSH直行（直行の出玉が確定）のときだけ。ほかの場面では使わない
  var SEVEN_ON_HIT = 0.25, SEVEN_TRUST = 0.95;   // 大当り（直行以外）のうち7図柄の割合と、7テンパイの期待度
  var REVIVE_RATE = 0.35;    // RUSH突入のうち、一度はずれに見せてから復活する割合

  var FX = window.SIMFX, Y = window.SIMY, R = window.SIMREAL;
  var spec = copy(PRESETS.middle), specKey = "middle", rate = 17;
  var st, started = false, sakiOn = true;
  var gen = 0, busy = false, holding = false, queued = false, skip = false, inReach = false, holdTimer = null;
  try { sakiOn = localStorage.getItem("pslab_sim_saki") !== "0"; } catch (e) { /* 保存できなくても動く */ }

  function copy(o) { var r = {}; for (var k in o) r[k] = o[k]; return r; }
  function rnd() { var a = new Uint32Array(1); window.crypto.getRandomValues(a); return a[0] / 4294967296; }
  function digit() { return 1 + Math.floor(rnd() * 9); }
  function track(name, params) { if (typeof window.gtag === "function") window.gtag("event", name, params || {}); }
  function fmt(n) { return Math.round(n).toLocaleString("ja-JP"); }
  function signed(n) { return (n > 0 ? "+" : n < 0 ? "−" : "±") + fmt(Math.abs(n)); }
  function pct(x) { var v = x * 100; return v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2); }
  // 台を変えた・消した場合、古い続きは実行しない（gen が変わると、待ちが解決されないまま捨てられる）
  function wait(ms) { var g = gen; return new Promise(function (res) { setTimeout(function () { if (g === gen) res(); }, ms); }); }

  /* ---------------- 台のスペックから計算する値（すべて数式。推測値は使わない） ---------------- */
  function contRate() { return 1 - Math.pow(1 - 1 / spec.rp, spec.rn); }
  // RUSH中の当り1回の平均出玉。lp%で上乗せ（1回分は確定、その後lq%で継続）＝平均 1/(1−lq) 回分が足される
  function payPerRushHit() { return spec.rush * (1 + (spec.lp / 100) / (1 - spec.lq / 100)); }
  function expectedPayPerHit() {
    var c = contRate(), rushPay = (c / (1 - c)) * payPerRushHit(), d = spec.dr / 100;
    return (1 - d) * (spec.first + (spec.entry / 100) * rushPay) + d * (spec.dp + rushPay);
  }
  function borderSpins() { return spec.real ? spec.sol.border : BALLS_PER_1000 / (expectedPayPerHit() / spec.p); }
  function totalDen() { return spec.pt || spec.p; }       // 初当り全体の確率の分母（チャージを含む）
  function curState() { return spec.real && st.state ? spec.real.states[st.state] : null; }
  // 実機の数値を使う台。p＝図柄揃いの分母（演出の期待度の基準）、pt＝初当り全体、rp＝主な右打ち状態
  function realPreset(key) {
    var m = R.machines[key], prem = m.first.filter(function (x) { return x.premium; });
    var total = m.first.reduce(function (a, x) { return a + x.w; }, 0);
    var main = m.states[m.main], rp = main.battle ? main.den * (1 - 1 / main.battle.den) : main.den;
    return { name: m.name, real: m, sol: R.solve(m), p: m.zden, pt: m.den, rp: rp, rn: main.spins || 0,
      dr: R.premiumShare(m) * 100, dp: prem.length ? prem[0].balls : 0, entry: 0, first: 0, rush: 0, lp: 0, lq: 0,
      premiumRate: prem.reduce(function (a, x) { return a + x.w; }, 0) / total / m.den };
  }

  /* ---------------- 状態と表示 ---------------- */
  function newSession() { st = { mode: "normal", since: 0, total: 0, hits: 0, bestChain: 0, balls: 0, used: 0, cycle: null, remain: 0 }; }
  // 通常時の演出の期待度一覧（いまの台の確率から計算する）
  function renderTrust() {
    var p = 1 / spec.p, d = spec.dr / 100;
    var rows = Y.table(p, d);
    var sakiMiss = Math.min(1, SAKI_ON_HIT * p * (1 - SAKI_TRUST) / (SAKI_TRUST * (1 - p))), sakiAll = p * SAKI_ON_HIT + (1 - p) * sakiMiss;
    rows.push({ name: "先バレ（ぽきゅーん音＋台の枠の色が変わる）", trust: p * SAKI_ON_HIT / sakiAll, every: 1 / sakiAll });
    var sevenHit = p * (1 - d) * SEVEN_ON_HIT, sevenAll = sevenHit + (1 - p) * sevenOnMissReach(p, false) * reachMissRate(p, false);
    if (sevenAll > 0) rows.push({ name: "7テンパイ（左右が7）", trust: sevenHit / sevenAll, every: 1 / sevenAll });
    if (spec.real) { if (spec.premiumRate > 0) rows.push({ name: "ぷちゅん（プレミアム大当り・RUSH直行）", trust: 1, every: 1 / spec.premiumRate }); }
    else if (d > 0) rows.push({ name: "ぷちゅん（RUSH直行 " + fmt(spec.dp) + "玉）", trust: 1, every: 1 / (p * d) });
    rows.sort(function (a, b) { return b.trust - a.trust || b.every - a.every; });
    $("trust-body").innerHTML = trustHtml(rows);
    $("trust-rush-body").innerHTML = trustHtml(rushRows());
  }
  function rushRows() {
    var p = 1 / spec.rp, miss = 1 - p, rm = rushMiss(p);
    var rows = RUSH_REACH.map(function (it, i) { var hit = p * it.a, all = hit + miss * rm[i]; return { name: it.name, trust: hit / all, every: 1 / all }; });
    var sm = Math.min(1, SAKI_ON_HIT * p * (1 - SAKI_TRUST_RUSH) / (SAKI_TRUST_RUSH * miss)), sa = p * SAKI_ON_HIT + miss * sm;
    rows.push({ name: "先バレ（大当り濃厚）", trust: p * SAKI_ON_HIT / sa, every: 1 / sa });
    var hit7 = p * SEVEN_ON_HIT, all7 = hit7 + miss * sevenOnMissReach(p, true) * reachMissRate(p, true);
    rows.push({ name: "7テンパイ（左右が7）", trust: hit7 / all7, every: 1 / all7 });
    return rows.sort(function (a, b) { return b.trust - a.trust; });
  }
  function trustHtml(rows) {
    return rows.map(function (r) {
      var v = r.trust * 100, s = v >= 99.95 ? "100%" : v >= 10 ? v.toFixed(0) + "%" : v.toFixed(1) + "%";
      var stars = r.trust >= 0.999 ? "確定" : r.trust >= 0.75 ? "★★★★★" : r.trust >= 0.45 ? "★★★★" : r.trust >= 0.2 ? "★★★" : r.trust >= 0.07 ? "★★" : "★";
      return "<tr><td>" + r.name + "</td><td class=\"n\"><b>" + s + "</b><small>" + stars + "</small></td><td class=\"n\">約" + fmt(r.every) + "回転に1回</td></tr>";
    }).join("");
  }
  function renderSpec() {
    renderTrust();
    $("real-box").hidden = !spec.real; $("custom-box").hidden = !!spec.real;
    if (spec.real) return renderRealSpec();
    var c = contRate(), b = borderSpins();
    $("spec-line").innerHTML = "初当り <b>1/" + spec.p + "</b>　RUSH突入 <b>" + spec.entry + "%</b>　RUSH中 <b>1/" + spec.rp + "</b>×<b>" + spec.rn + "回</b>（継続率 <b>" + (c * 100).toFixed(1) + "%</b>）　RUSH中の当りの <b>" + spec.lp + "%</b> で上乗せ <b>+" + fmt(spec.rush) + "玉</b>、さらに <b>" + spec.lq + "%</b> でループ　初当りの <b>" + spec.dr + "%</b> はRUSH直行 <b>" + fmt(spec.dp) + "玉</b>";
    $("border-line").innerHTML = "この台のボーダー（等価の目安）は <b>" + (isFinite(b) ? b.toFixed(1) : "—") + "回転</b>／1,000円。いまの回転率 " + rate + "回転は、期待値 <b>" +
      (rate >= b ? "プラス" : "マイナス") + "</b>です。";
  }
  function renderRealSpec() {
    var m = spec.real, sol = spec.sol, b = sol.border;
    var states = Object.keys(m.states).map(function (k) { var S = m.states[k]; return S.name + " <b>1/" + S.den + "</b>（" + S.note + "）"; }).join("　");
    $("spec-line").innerHTML = "<b>" + m.full + "</b>（非公式の再現）　初当り <b>1/" + m.den + "</b>" + (m.zden !== m.den ? "（図柄揃い 1/" + m.zden + "・ほかはチャージ）" : "") + "　" + states;
    $("border-line").innerHTML = "ボーダー（等価の目安）は <b>" + b.toFixed(1) + "回転</b>／1,000円（DMMぱちタウンの掲載は <b>" + m.dmmBorder.toFixed(1) + "回転</b>、初当り1回の期待出玉 " + fmt(m.dmmPay) + "玉）。いまの回転率 " + rate + "回転は、期待値 <b>" + (rate >= b ? "プラス" : "マイナス") + "</b>です。" +
      (sol.loss > 0.05 ? "<br><small>右打ち中の玉の減り（1回転あたり約" + sol.loss.toFixed(1) + "玉）は、掲載の期待出玉に合うように入れています。</small>" : "");
    $("real-spec").innerHTML = R.describe(m);
  }
  function renderLamp() {
    var cs = curState(), inf = st.mode === "rush" && cs && !cs.spins;
    $("l-since").textContent = inf ? "∞" : fmt(st.mode === "rush" ? st.remain : st.mode === "loop" ? st.cycle.loopHits : st.since);
    $("l-since-label").textContent = inf ? "転落まで" : st.mode === "rush" ? (cs && !cs.isRush ? "時短残り" : "RUSH残り") : st.mode === "loop" ? "上乗せ回数" : "現在の回転";
    $("l-total").textContent = fmt(st.total);
    $("l-hits").textContent = fmt(st.hits);
    $("l-best").textContent = fmt(st.bestChain);
    var diff = st.balls - st.used;
    $("l-diff").textContent = signed(diff) + "玉";
    $("l-diff").className = diff >= 0 ? "plus" : "minus";
    $("l-yen").textContent = "約" + signed(diff * YEN_PER_BALL) + "円";
  }
  function setMode(mode) {
    st.mode = mode;
    $("machine").setAttribute("data-mode", mode);
    var push = mode === "judge" || mode === "loop";
    $("btn-spin").hidden = push || mode === "result";
    $("btn-judge").hidden = !push;
    $("btn-judge").style.visibility = "";
    $("btn-judge").innerHTML = mode === "loop" ? "ループに<br>挑戦" : "突入<br>チャンス";
    $("hold-note").hidden = $("btn-spin").hidden;
    $("btn-spin").firstElementChild.textContent = mode === "rush" ? "RUSH" : "1回転";
    $("mode-name").textContent = mode === "rush" ? "RUSH中" : mode === "loop" ? "上乗せループ" : mode === "judge" ? "突入チャンス" : mode === "result" ? "終了" : "通常時";
    var cs = curState();
    if (mode === "rush" && cs) { $("mode-name").textContent = cs.name; $("btn-spin").firstElementChild.textContent = cs.isRush ? "RUSH" : "時短"; }
    FX.bgm(mode === "rush" && !(cs && !cs.isRush) ? "rush" : mode === "loop" ? "loop" : null);
    renderLamp();
  }
  function msg(t) { $("msg").textContent = t; }
  function screenTone(cls) { $("lcd").className = "screen-lcd" + (cls ? " " + cls : ""); }

  /* ---------------- リール（0=左、1=中、2=右） ---------------- */
  var rollers = [null, null, null];
  function reel(i) { return $("r" + i); }
  function startReels() {
    $("reels").className = "reels";
    [0, 1, 2].forEach(function (i) {
      clearInterval(rollers[i]);
      var n = digit(); reel(i).className = "spinning";
      rollers[i] = setInterval(function () { n = (n % 9) + 1; reel(i).textContent = n; }, 55);
    });
  }
  function stopReel(i, d) {
    clearInterval(rollers[i]); rollers[i] = null;
    reel(i).textContent = d; reel(i).className = "stopped";
  }
  function showReels(d, cls) {
    [0, 1, 2].forEach(function (i) { clearInterval(rollers[i]); rollers[i] = null; reel(i).textContent = d[i]; reel(i).className = ""; });
    $("reels").className = "reels " + (cls || "");
  }

  /* ---------------- ぷちゅん（画面が一瞬で消える。RUSH直行が確定したときだけ） ---------------- */
  async function puchun() {
    FX.bgm(null); FX.sound.puchun(); FX.vibrate(400);
    $("puchun").className = "on";
    await wait(1700);
    $("puchun").className = "";
  }

  /* ---------------- 1回転の演出 ---------------- */
  function pickDigit(list) { return list[Math.floor(rnd() * list.length)]; }
  // 7テンパイ（左右が7）は大当り濃厚：はずれのリーチで7テンパイになる割合を、期待度が SEVEN_TRUST になるように逆算する
  function rushMiss(prob) {
    var b = RUSH_REACH.map(function (it) { return it.a * prob * (1 - it.t) / (it.t * (1 - prob)); });
    var sum = b.reduce(function (x, y) { return x + y; }, 0);
    return sum > 1 ? b.map(function (v) { return v / sum; }) : b;
  }
  function reachMissRate(prob, inRush) { return inRush ? rushMiss(prob).reduce(function (x, y) { return x + y; }, 0) : Y.rates(prob, spec.dr / 100).reachMiss; }
  function chooseRushReach(isHit, prob) {
    var w = isHit ? RUSH_REACH.map(function (it) { return it.a; }) : rushMiss(prob), r = rnd(), acc = 0;
    for (var i = 0; i < RUSH_REACH.length; i++) { acc += w[i]; if (r < acc) return RUSH_REACH[i].id; }
    return null;
  }
  function sevenOnMissReach(prob, inRush) {
    var pr = reachMissRate(prob, inRush), hit = prob * (inRush ? 1 : 1 - spec.dr / 100);
    if (!(pr > 0)) return 0;
    return Math.min(1, SEVEN_ON_HIT * hit * (1 - SEVEN_TRUST) / (SEVEN_TRUST * (1 - prob)) / pr);
  }

  // 抽選結果（hit）を受け取ってから、見せ方を決める
  function plan(isHit, direct, prob, inRush) {
    var o = { hit: isHit, direct: direct, rush: inRush, reach: null, puchun: false, cue: false, yokoku: null };
    if (!inRush && !direct) { o.yokoku = Y.plan(isHit, prob, spec.dr / 100, rnd); o.reach = o.yokoku.reach; } // 通常時の予告（sim-yokoku.js）
    else if (inRush) o.reach = chooseRushReach(isHit, prob);
    if (isHit) {
      o.puchun = direct;
      var n = direct || rnd() < SEVEN_ON_HIT ? 7 : pickDigit(inRush ? [1, 2, 3, 4, 5, 6, 8, 9] : [1, 3, 5, 9]);
      o.d = [n, n, n];
    } else if (o.reach) {
      var seven = rnd() < sevenOnMissReach(prob, inRush);
      var a = seven ? 7 : pickDigit([1, 2, 3, 4, 5, 6, 8, 9]);
      o.d = [a, rnd() < 0.5 ? (a % 9) + 1 : ((a + 7) % 9) + 1, a];
    } else {
      var l = digit(), c = digit(), rr = digit();
      if (l === rr) rr = (rr % 9) + 1;
      o.d = [l, c, rr];
    }
    var trust = inRush ? SAKI_TRUST_RUSH : SAKI_TRUST;
    var onMiss = Math.min(1, SAKI_ON_HIT * prob * (1 - trust) / (trust * (1 - prob)));
    o.cue = sakiOn && rnd() < (isHit ? SAKI_ON_HIT : onMiss);
    return o;
  }
  async function pause(ms) { // 次のタップが来たら、残りの待ちを飛ばす
    var end = Date.now() + ms;
    while (!skip && Date.now() < end) await wait(15);
    await wait(10);
  }
  async function playSpin(o) {
    var fast = holding || queued;
    var t = fast ? [75, 65, 75] : [190, 170, 180];
    if (o.rush) t = t.map(function (v) { return Math.round(v * 0.75); });
    screenTone("");
    if (o.cue) {
      skip = false; inReach = true;
      $("machine").classList.add("saki"); FX.sound.saki(); FX.banner("先バレ", "saki"); FX.shake(); FX.vibrate([90, 60, 220]); msg(o.rush ? "ポキューーン！ 先バレ発生！ 大当り濃厚！" : "ポキューーン！ 先バレ発生");
      await wait(950);
    }
    var y = o.yokoku || {}, tools = { wait: wait, rnd: rnd, startReels: startReels, stopReel: stopReel, msg: msg };
    if (y.step || y.serifu || y.giji || y.quiet) { inReach = true; skip = false; } // 予告が出た回転は早送りしない
    if (y.quiet) { screenTone("quiet"); msg("……（音が消えた）"); }
    startReels();
    if (!o.cue && !y.quiet) FX.sound.spin();
    if (y.quiet) { await wait(900); screenTone(""); }
    if (o.puchun) {
      inReach = true; skip = false;
      await wait(260); stopReel(0, o.d[0]); FX.sound.stop();
      await wait(650); await puchun();
      showReels(o.d, o.direct ? "gold" : "hit");
      return;
    }
    await Y.during(o, tools);
    await pause(t[0]); stopReel(0, o.d[0]); FX.sound.stop();       // 左
    await Y.afterLeft(o, tools);
    await pause(t[1]); stopReel(2, o.d[2]); FX.sound.stop();       // 右
    if (o.d[0] === o.d[2]) await reachShow(o);                     // テンパイ → 中リール
    else { await pause(t[2]); stopReel(1, o.d[1]); FX.sound.stop(); }
  }
  async function reachShow(o) {
    inReach = true; skip = false; holdPauseReels();
    if (o.d[0] === 7 && o.d[2] === 7) { // 7テンパイ：大当り濃厚
      reel(0).className = reel(2).className = "seven";
      FX.sound.seven(); FX.flash(); FX.shake(); FX.banner("7テンパイ", "rainbow"); FX.confetti(30); FX.vibrate([70, 40, 70, 40, 200]); msg("7テンパイ！！ 大当り濃厚！");
      await wait(1300);
    }
    var tier = o.reach || "n";
    if (tier === "sp") { screenTone("sp"); FX.banner("SPリーチ", "pink"); FX.sound.spReach(); msg("SPリーチ！"); FX.flash("pink"); await wait(900); }
    else if (tier === "geki") { screenTone("geki"); FX.banner("激アツ", "rainbow"); FX.sound.geki(); msg("激アツリーチ！！"); FX.flash("rainbow"); FX.shake(); await wait(1100); }
    else { FX.banner("リーチ"); FX.sound.reach(); msg("リーチ！"); await wait(450); }
    await Y.onReach(o, { wait: wait, rnd: rnd, msg: msg });
    var steps = tier === "geki" ? 11 : tier === "sp" ? 8 : 4;
    clearInterval(rollers[1]); rollers[1] = null; reel(1).className = "slow";
    for (var k = steps; k >= 1; k--) {              // 中リールがゆっくり近づいて、最後に止まる
      reel(1).textContent = ((o.d[1] - 1 - k + 90) % 9) + 1;
      FX.sound.tick(steps - k);
      await wait(Math.round((120 + 330 * Math.pow(1 - (k - 1) / steps, 2)) * (o.rush ? 0.7 : 1)));
    }
    if (tier !== "n") await wait(350);
    stopReel(1, o.d[1]); FX.sound.stop();
    if (!o.hit) { screenTone(""); FX.sound.miss(); await wait(300); }
  }
  function holdPauseReels() { queued = false; }

  /* ---------------- 回す ---------------- */
  function canSpin() { return st.mode === "normal" || st.mode === "rush"; }
  function spin() {
    if (!canSpin()) return;
    if (busy) { if (!inReach) { skip = true; queued = true; } return; } // 回転中のタップは、早送りして次へ
    if (!started) { started = true; track("sim_start", { spec: specKey }); }
    busy = true; skip = false; queued = false; inReach = false;
    (st.mode === "normal" ? (spec.real ? realNormalSpin() : normalSpin()) : (spec.real ? realRushSpin() : rushSpin())).then(afterSpin);
  }
  function afterSpin() {
    busy = false; inReach = false; skip = false;
    $("machine").classList.remove("saki");
    var again = (queued || holding) && canSpin(); queued = false;
    if (again) { var g = gen; setTimeout(function () { if (g === gen) spin(); }, 45); }
  }
  function stopAuto() { holding = false; queued = false; clearTimeout(holdTimer); }

  async function normalSpin() {
    st.since++; st.total++; st.used += BALLS_PER_1000 / rate;
    var isHit = rnd() < 1 / spec.p, direct = isHit && rnd() < spec.dr / 100;
    var o = plan(isHit, direct, 1 / spec.p, false);
    if (isHit) stopAuto();
    renderLamp(); msg("");
    await playSpin(o);
    if (!isHit) { msg(o.reach && o.d[0] === o.d[2] ? "はずれ… 惜しい" : "はずれ"); renderLamp(); return; }
    stopAuto(); st.hits++; screenTone("");
    if (direct) {
      st.balls += spec.dp; st.remain = spec.rn;
      st.cycle = { first: st.since, rush: true, direct: true, rushHits: 0, loopHits: 0, pay: spec.dp };
      setMode("rush"); showReels([7, 7, 7], "gold");
      FX.sound.kyuin(); FX.sound.premium(); FX.flash("rainbow"); FX.shake(); FX.confetti(90); FX.banner("RUSH直行", "rainbow"); FX.gain("+" + fmt(spec.dp)); FX.vibrate([120, 60, 120, 60, 400]);
      msg("プレミアム！ RUSH直行 +" + fmt(spec.dp) + "玉（" + fmt(st.since) + "回転目）");
      track("sim_hit", { spins: st.since, spec: specKey }); track("sim_direct", { spec: specKey });
      await wait(1800);
    } else {
      st.balls += spec.first;
      st.cycle = { first: st.since, rush: false, direct: false, rushHits: 0, loopHits: 0, pay: spec.first };
      setMode("judge"); $("reels").className = "reels hit";
      msg("大当り！ " + fmt(st.since) + "回転目。+" + fmt(spec.first) + "玉。突入チャンスのボタンを押してください");
      track("sim_hit", { spins: st.since, spec: specKey });
      FX.sound.kyuin(); FX.sound.hit(); FX.flash(); FX.shake(); FX.confetti(36); FX.banner("大当り"); FX.gain("+" + fmt(spec.first)); FX.vibrate([80, 40, 160]);
      await wait(900);
    }
  }
  function chainNow() { return 1 + st.cycle.rushHits + st.cycle.loopHits; }
  function loopAdd() { return st.loop ? st.loop.add : spec.rush; }
  function addLoop() { var v = loopAdd(); st.cycle.loopHits++; st.cycle.pay += v; st.balls += v; }

  /* ---------------- 実機の数値を使う台 ---------------- */
  function outcomeBalls(oc) { return oc.balls + (oc.drive ? R.driveValue(rnd) : 0); }
  async function realNormalSpin() {
    var m = spec.real;
    st.since++; st.total++; st.used += BALLS_PER_1000 / rate;
    var hit = rnd() < 1 / m.den, oc = hit ? R.pick(m.first, rnd()) : null;
    var premium = hit && !!oc.premium, charge = hit && !!oc.charge && !premium;
    var o = plan(hit && !charge, premium, 1 / m.zden, false);
    if (charge) { o.reach = null; o.d = [3, "C", 4]; if (o.yokoku) { delete o.yokoku.cutin; delete o.yokoku.drop; delete o.yokoku.mure; delete o.yokoku.ware; } }
    if (hit) stopAuto();
    renderLamp(); msg("");
    await playSpin(o);
    if (!hit) { msg(o.reach && o.d[0] === o.d[2] ? "はずれ… 惜しい" : "はずれ"); renderLamp(); return; }
    stopAuto(); st.hits++; screenTone("");
    var bal = outcomeBalls(oc);
    st.balls += bal;
    st.cycle = { first: st.since, rush: false, direct: premium, rushHits: 0, loopHits: 0, pay: bal, label: oc.label };
    st.pending = oc.to || null;
    track("sim_hit", { spins: st.since, spec: specKey });
    if (premium) {
      showReels([7, 7, 7], "gold");
      FX.sound.kyuin(); FX.sound.premium(); FX.flash("rainbow"); FX.shake(); FX.confetti(90); FX.banner(oc.label.length > 8 ? "プレミアム" : oc.label, "rainbow"); FX.gain("+" + fmt(bal)); FX.vibrate([120, 60, 120, 60, 400]);
      track("sim_direct", { spec: specKey });
      msg("プレミアム！ " + oc.label + " +" + fmt(bal) + "玉"); await wait(1500);
      await enterState(oc.to, oc.label + "！");
    } else if (charge && !st.pending) {
      FX.sound.hit(); FX.flash(); FX.banner("チャージ"); FX.gain("+" + fmt(bal));
      msg(oc.label + " +" + fmt(bal) + "玉（" + fmt(st.since) + "回転目）"); setMode("result");
      await wait(1300); finishCycle();
    } else if (charge) {   // チャージからの昇格：図柄は揃わず、そのままRUSHへ
      inReach = true;
      FX.sound.hit(); FX.flash(); FX.banner("チャージ"); FX.gain("+" + fmt(bal));
      msg("チャージ +" + fmt(bal) + "玉（" + fmt(st.since) + "回転目）");
      await wait(1100);
      FX.sound.kyuin(); FX.sound.revive(); FX.flash("rainbow"); FX.shake(); FX.confetti(70); FX.banner("昇格", "rainbow"); FX.vibrate([100, 50, 100, 50, 350]);
      msg("チャージ昇格！！"); await wait(1100);
      await enterState(st.pending, "チャージ昇格！");
    } else {
      setMode("judge"); $("reels").className = "reels hit";
      msg("大当り！ " + fmt(st.since) + "回転目。" + oc.label + " +" + fmt(bal) + "玉。突入チャンスのボタンを押してください");
      FX.sound.kyuin(); FX.sound.hit(); FX.flash(); FX.shake(); FX.confetti(36); FX.banner("大当り"); FX.gain("+" + fmt(bal)); FX.vibrate([80, 40, 160]);
      await wait(900);
    }
  }
  async function enterState(id, head) {
    var S = spec.real.states[id];
    st.state = id; st.remain = S.spins || 0; if (S.isRush) st.cycle.rush = true;
    setMode("rush"); screenTone("");
    var cond = S.spins ? "1/" + S.den + "を" + S.spins + "回転以内に引けば継続" : "1/" + S.den + "で大当り。最終決戦に負けると転落";
    if (S.isRush) { showReels([7, 7, 7], "rushin"); FX.sound.rushIn(); FX.flash("pink"); FX.shake(); FX.confetti(50); FX.banner("RUSH突入", "pink"); FX.vibrate([60, 40, 60, 40, 220]); }
    else { showReels([1, 2, 3], ""); FX.sound.end(); FX.banner("時短"); }
    msg((head ? head + " " : "") + S.name + "！ " + cond);
    await wait(1100);
  }
  async function finalBattle(win) {   // 最終決戦（転落か継続かの1回勝負）
    inReach = true; screenTone("sp"); FX.bgm(null); FX.banner("最終決戦", "pink"); FX.sound.spReach(); msg("最終決戦！！ 勝てば継続、負ければ転落");
    startReels(); await wait(1500); FX.sound.drum(); await wait(1100);
    if (win) { var n = 1 + Math.floor(rnd() * 9); showReels([n, n, n], "hit"); screenTone("geki"); FX.banner("勝利", "rainbow"); }
    else { showReels([3, 4, 1], ""); screenTone("dead"); FX.sound.fail(); msg("敗北…"); await wait(900); }
    await wait(500);
  }
  async function realRushSpin() {
    var m = spec.real, S = m.states[st.state], h = 1 / S.den;
    st.total++; st.cycle.right = (st.cycle.right || 0) + 1; st.balls -= spec.sol.loss;
    if (S.spins) st.remain--;
    var r = rnd(), hit = r < h, battle = null, pw = 0;
    if (S.battle) {
      pw = S.battle.win / S.battle.den;
      if (!hit && r < h + pw) battle = "win"; else if (!hit && r < h + 1 / S.battle.den) battle = "lose";
    }
    var isHit = hit || battle === "win";
    if (isHit || battle) stopAuto();
    renderLamp();
    // 演出の期待度は「最終決戦にならない回転」の中で当たる確率を基準にする
    if (battle) await finalBattle(battle === "win"); else await playSpin(plan(isHit, false, h / (1 - (S.battle ? 1 / S.battle.den : 0)), true));
    screenTone("");
    if (isHit) {
      var oc = battle === "win" ? { balls: S.battle.balls, label: "最終決戦 勝利" } : R.pick(S.hits, rnd());
      var next = oc.to === undefined ? st.state : oc.to, dv = oc.drive ? R.driveValue(rnd) : 0, bal = oc.balls + dv;
      stopAuto(); st.hits++; st.cycle.rushHits++; st.cycle.pay += bal; st.balls += bal;
      if (next === st.state) st.remain = S.spins || 0;
      $("reels").className = "reels hit"; renderLamp(); FX.bgm("rush");
      FX.sound.kyuin(); FX.sound.rushHit(); FX.flash("pink"); FX.shake(); FX.confetti(18); FX.vibrate(70);
      msg(chainNow() + "連！ " + oc.label + (bal ? " +" + fmt(oc.balls) + "玉" : "（出玉なし・回転数リセット）"));
      if (oc.balls) FX.gain("+" + fmt(oc.balls));
      if (dv) {
        await wait(800); startReels(); FX.sound.drum(); await wait(1100);
        showReels([7, 7, 7], "gold"); FX.sound.kyuin(); FX.sound.loopIn(); FX.flash("rainbow"); FX.shake(); FX.confetti(60); FX.banner("SWORD DRIVE", "rainbow"); FX.gain("+" + fmt(dv));
        msg(chainNow() + "連！ SWORD DRIVE +" + fmt(dv) + "玉（合計 " + fmt(st.cycle.pay) + "玉）");
        await wait(900);
      }
      if (oc.loop) {
        await wait(700); st.loop = { add: oc.loop.add, q: oc.loop.q, back: next }; setMode("loop");
        msg(oc.label + "：" + Math.round(oc.loop.q * 100) + "%で +" + fmt(oc.loop.add) + "玉の上乗せ。ボタンで挑戦");
        await wait(500);
      } else if (next !== st.state) {
        await wait(900); if (next) await enterState(next, ""); else await endCycle();
      } else await wait(650);
    } else if (battle === "lose") {
      await enterState(S.battle.fallTo, "転落…");
    } else if (S.spins && st.remain <= 0) {
      stopAuto(); if (S.end) await enterState(S.end, "終了。"); else await endCycle();
    } else {
      renderLamp(); msg(S.spins ? "残り" + st.remain + "回転" : "継続中（転落するまで）");
    }
  }
  async function endCycle() { stopAuto(); msg("RUSH終了"); st.state = null; setMode("result"); FX.sound.end(); await wait(900); finishCycle(); }
  async function rushSpin() {
    st.remain--; st.total++;
    var isHit = rnd() < 1 / spec.rp;
    var o = plan(isHit, false, 1 / spec.rp, true);
    if (isHit) stopAuto();
    renderLamp();
    await playSpin(o);
    screenTone("");
    if (isHit) {
      stopAuto(); st.hits++; st.cycle.rushHits++; st.cycle.pay += spec.rush; st.balls += spec.rush;
      var used = spec.rn - st.remain; st.remain = spec.rn;
      $("reels").className = "reels hit"; renderLamp(); FX.bgm("rush");
      msg(chainNow() + "連！ " + used + "回転で当り。+" + fmt(spec.rush) + "玉（今回の合計 " + fmt(st.cycle.pay) + "玉）");
      FX.sound.kyuin(); FX.sound.rushHit(); FX.flash("pink"); FX.shake(); FX.confetti(18); FX.gain("+" + fmt(spec.rush)); FX.vibrate(70);
      if (rnd() < spec.lp / 100) {
        // 上乗せ：突入した時点で1回分は確定。続きはボタンで抽選する
        await wait(800); startReels(); FX.sound.drum(); await wait(1100);
        addLoop(); showReels([7, 7, 7], "gold"); setMode("loop");
        FX.sound.kyuin(); FX.sound.loopIn(); FX.flash("rainbow"); FX.shake(); FX.confetti(70); FX.banner("上乗せ突入", "rainbow"); FX.gain("+" + fmt(spec.rush)); FX.vibrate([100, 50, 100, 50, 300]);
        msg("上乗せ突入！ +" + fmt(spec.rush) + "玉。" + spec.lq + "%でさらに続きます");
        track("sim_loop", { spec: specKey });
        await wait(1100);
      } else await wait(650);
    } else if (st.remain <= 0) {
      stopAuto(); msg("RUSH終了"); setMode("result"); FX.sound.end();
      await wait(900); finishCycle();
    } else {
      renderLamp(); msg("残り" + st.remain + "回転");
    }
  }

  /* ---------------- 突入チャンス（復活あり）と上乗せループ ---------------- */
  function judge() {
    if (busy || (st.mode !== "judge" && st.mode !== "loop")) return;
    busy = true; inReach = true;
    $("btn-judge").style.visibility = "hidden";
    (st.mode === "loop" ? loopTry() : entryTry()).then(function () { busy = false; inReach = false; });
  }
  async function entryTry() {
    var pend = spec.real && st.pending ? spec.real.states[st.pending] : null;
    var ok = spec.real ? !!(pend && pend.isRush) : rnd() < spec.entry / 100, revive = ok && rnd() < REVIVE_RATE;
    track("sim_judge", { rush: ok ? 1 : 0, spec: specKey });
    msg("運命の抽選…"); startReels(); FX.sound.drum();
    await wait(650); stopReel(0, ok && !revive ? 7 : 3); FX.sound.stop();
    await wait(550); stopReel(2, ok && !revive ? 7 : 1); FX.sound.stop();
    await wait(900); stopReel(1, ok && !revive ? 7 : 4); FX.sound.stop();
    if (ok && !revive) { FX.sound.kyuin(); await enterRush("RUSH突入！"); return; }
    screenTone("dead"); msg("突入ならず…"); FX.sound.fail();
    if (!ok && pend) { await wait(1100); await enterState(st.pending, "突入ならず。"); return; }   // 時短へ
    if (!ok) { setMode("result"); await wait(1100); screenTone(""); finishCycle(); return; }
    await wait(1900);                       // はずれに見せてから…
    screenTone("dead"); startReels(); FX.shake(); FX.sound.drum(); FX.vibrate([40, 80, 40, 80, 40]);  // 暗いままリールが再始動して…
    await wait(1100); screenTone("geki");
    showReels([7, 7, 7], "gold"); FX.sound.kyuin(); FX.sound.revive(); FX.flash("rainbow"); FX.shake(); FX.confetti(90); FX.banner("復活", "rainbow"); FX.vibrate([100, 50, 100, 50, 350]);
    msg("復活！！");
    track("sim_revive", { spec: specKey });
    await wait(1400); screenTone("");
    await enterRush("復活してRUSH突入！");
  }
  async function enterRush(head) {
    if (spec.real) return enterState(st.pending, head);
    st.cycle.rush = true; st.remain = spec.rn;
    setMode("rush"); showReels([7, 7, 7], "rushin");
    FX.sound.rushIn(); FX.flash("pink"); FX.shake(); FX.confetti(50); FX.banner("RUSH突入", "pink"); FX.vibrate([60, 40, 60, 40, 220]);
    msg(head + " 1/" + spec.rp + "を" + spec.rn + "回転以内に引けば継続");
    await wait(900);
  }
  async function loopTry() {
    var q = st.loop ? st.loop.q : spec.lq / 100, ok = rnd() < q;
    msg("ループ抽選…"); startReels(); FX.sound.drum();
    await wait(380); stopReel(0, 3); FX.sound.stop();   // 7テンパイは大当り濃厚なので、半々の抽選には使わない
    await wait(380); stopReel(2, 3); FX.sound.stop();
    await wait(700); stopReel(1, ok ? 3 : 2); FX.sound.stop();
    if (ok) {
      addLoop(); setMode("loop"); $("reels").className = "reels gold";
      FX.sound.kyuin(); FX.sound.loopHit(st.cycle.loopHits); FX.flash("rainbow"); FX.shake(); FX.confetti(40); FX.banner("ループ継続", "rainbow"); FX.gain("+" + fmt(loopAdd())); FX.vibrate([50, 30, 120]);
      msg(chainNow() + "連！ ループ継続 +" + fmt(loopAdd()) + "玉（今回の合計 " + fmt(st.cycle.pay) + "玉）");
      await wait(600);
    } else {
      await wait(450);
      if (st.loop) { st.state = st.loop.back; st.remain = spec.real.states[st.state].spins || 0; st.loop = null; } else st.remain = spec.rn;
      setMode("rush"); showReels([7, 7, 7], "rushin"); FX.sound.end();
      msg("ループ終了。RUSHに戻ります（今回の合計 " + fmt(st.cycle.pay) + "玉）");
      await wait(600);
    }
  }

  /* ---------------- 結果 ---------------- */
  var result = null;
  function titleFor(cy) {
    var chain = 1 + cy.rushHits + cy.loopHits;
    var head = cy.direct ? "直行の" : cy.first <= 10 ? "神速の" : cy.first >= totalDen() * 3 ? "ハマりを越えた" : "";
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
    var faster = 1 - Math.pow(1 - 1 / totalDen(), cy.first - 1);   // これより早く当たる確率
    st.state = null; st.loop = null; st.pending = null;
    var cost = cy.first * (BALLS_PER_1000 / rate) + (spec.real ? (cy.right || 0) * spec.sol.loss : 0);
    result = { first: cy.first, rush: cy.rush, direct: cy.direct, chain: chain, rushHits: cy.rushHits, loopHits: cy.loopHits, pay: cy.pay, diff: cy.pay - cost,
      title: titleFor(cy), faster: faster, reachK: !spec.real && cy.rushHits > 0 ? Math.pow(contRate(), cy.rushHits) : null };
    $("res-title").textContent = result.title;
    $("res-first").innerHTML = fmt(result.first) + "回転" + (result.direct ? "<small>RUSH直行</small>" : "");
    $("res-chain").textContent = result.rush ? result.chain + "連" + (result.loopHits ? "（うち上乗せ" + result.loopHits + "回）" : "") : "突入ならず";
    $("res-pay").textContent = fmt(result.pay) + "玉";
    $("res-diff").innerHTML = signed(result.diff) + "玉<small>約" + signed(result.diff * YEN_PER_BALL) + "円</small>";
    $("res-diff").className = result.diff >= 0 ? "plus" : "minus";
    var luck = result.first === 1 ? "1回転目の初当りです。これより早く当てることはできません。" : "同じ台で100人が打つと、約" + pct(result.faster) + "人はあなたより早く初当りします。";
    if (result.direct) luck += spec.real ? " プレミアム大当りは、約" + fmt(1 / spec.premiumRate) + "回転に1回です。" : " RUSH直行は、初当りの" + spec.dr + "%でしか起きません。";
    if (result.reachK !== null) luck += " RUSHで" + result.rushHits + "回以上当てられる人は、突入した人の" + pct(result.reachK) + "%です。";
    $("res-luck").textContent = luck;
    var tier = !result.rush ? "single" : result.direct ? "direct" : (result.chain >= 8 || result.loopHits >= 4) ? "big" : "rush";
    $("result").setAttribute("data-tier", tier);
    $("res-hero").innerHTML = result.rush ? result.chain + "<small>連</small>" : "単発";
    $("result").hidden = false; $("result").scrollTop = 0; document.body.style.overflow = "hidden";
    $("btn-resume").focus({ preventScroll: true });
    renderLamp();
    track("sim_end", { chain: result.rush ? result.chain : 0, spins: result.first, pay: result.pay, spec: specKey });

  }
  function closeResult() { $("result").hidden = true; document.body.style.overflow = ""; }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("result").hidden) resume(); });
  function resume() {
    closeResult(); st.since = 0; st.cycle = null; screenTone(""); showReels([1, 2, 3], ""); setMode("normal"); msg("通常時に戻りました");
    $("machine").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function reset(note) {
    gen++; stopAuto(); busy = false; inReach = false; skip = false; newSession();
    closeResult(); $("puchun").className = ""; $("machine").classList.remove("saki");
    screenTone(""); showReels([1, 2, 3], ""); setMode("normal"); renderSpec();
    msg(note || "ボタンを押すと1回転します");
  }
  function pageUrl() { return "https://uranai-labo.github.io/uranai-lab/sim.html"; }
  function outcomeText() { return !result.rush ? "RUSH突入ならず" : (result.direct ? "RUSH直行！ " : "RUSH ") + result.chain + "連"; }
  function shareText() {
    return "【1タップ台 " + (spec.real ? spec.name + "（非公式の再現）" : "1/" + spec.p) + "】" + fmt(result.first) + "回転で初当り → " + outcomeText() + "・出玉" + fmt(result.pay) + "玉\n称号「" + result.title + "」\n#1タップ台";
  }
  function share() {
    if (!result) return;
    track("sim_share", { method: "x" });
    window.open("https://twitter.com/intent/tweet?text=" + encodeURIComponent(shareText()) + "&url=" + encodeURIComponent(pageUrl()), "_blank", "noopener");
  }
  function drawCard() {
    var cv = document.createElement("canvas"); cv.width = 1200; cv.height = 630;
    var g = cv.getContext("2d"), font = '"Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif';
    var edge = !result.rush ? "#b9c2d8" : result.direct ? "#7cf5ff" : (result.chain >= 8 || result.loopHits >= 4) ? "#ffb703" : "#ff4f93";
    var bg = g.createRadialGradient(600, 120, 40, 600, 300, 800); bg.addColorStop(0, "#3a2166"); bg.addColorStop(0.6, "#0d0719"); bg.addColorStop(1, "#030106");
    g.fillStyle = bg; g.fillRect(0, 0, 1200, 630);
    g.strokeStyle = edge; g.lineWidth = 10; g.strokeRect(24, 24, 1152, 582);
    g.textAlign = "center"; g.fillStyle = "#ffb703"; g.font = "bold 34px " + font;
    g.fillText(spec.real ? "1タップ台　" + spec.name + "（非公式の再現）" : "1タップ台　1/" + spec.p + "・RUSH継続" + (contRate() * 100).toFixed(1) + "%（架空の台）", 600, 90, 1100);
    g.fillStyle = "#ffffff"; g.font = "bold 76px " + font; g.fillText("「" + result.title + "」", 600, 200);
    g.font = "bold 58px " + font; g.fillStyle = "#ff2d78";
    g.fillText(fmt(result.first) + "回転で初当り　" + outcomeText(), 600, 320, 1100);
    g.fillStyle = "#ffffff"; g.fillText("出玉 " + fmt(result.pay) + "玉　差玉 " + signed(result.diff) + "玉", 600, 415, 1100);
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
  var FIELDS = ["p", "entry", "rp", "rn", "first", "rush", "lp", "lq", "dr", "dp"];
  function fillForm() { if (!spec.real) FIELDS.forEach(function (k) { $("f-" + k).value = spec[k]; }); $("f-rate").value = rate; }
  function clamp(k, v, fallback) { v = parseFloat(v); if (!isFinite(v)) return fallback; return Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], v)); }
  function applyForm() {
    FIELDS.forEach(function (k) { var v = clamp(k, $("f-" + k).value, spec[k]); if (k === "rn" || k === "first" || k === "rush" || k === "dp") v = Math.round(v); spec[k] = v; });
    rate = clamp("rate", $("f-rate").value, rate);
    specKey = "custom";
    Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) { b.setAttribute("aria-pressed", "false"); });
    fillForm(); reset("設定を変えて、最初から打ち直します");
  }
  function usePreset(key) {
    specKey = key; spec = R.machines[key] ? realPreset(key) : copy(PRESETS[key]);
    Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-preset") === key)); });
    fillForm(); reset(spec.name + " の台に座りました" + (spec.real ? "（非公式の再現）" : ""));
  }

  /* ---------------- 操作（タップ＝1回転、長押し＝連続） ---------------- */
  var spinBtn = $("btn-spin");
  spinBtn.addEventListener("pointerdown", function (e) {
    if (e.button > 0) return;
    FX.unlock(); stopAuto(); spin();
    holdTimer = setTimeout(function () { if (canSpin()) { holding = true; if (!busy) spin(); } }, 380);
  });
  function release() { holding = false; clearTimeout(holdTimer); }
  ["pointerup", "pointerleave", "pointercancel"].forEach(function (t) { spinBtn.addEventListener(t, release); });
  spinBtn.addEventListener("click", function (e) { if (e.detail === 0) spin(); }); // キーボード操作
  spinBtn.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  window.addEventListener("blur", release);
  $("btn-judge").addEventListener("click", function () { FX.unlock(); judge(); });
  function renderToggles() {
    var m = FX.isMuted();
    $("btn-sound").textContent = m ? "🔇 音なし" : "🔊 音あり"; $("btn-sound").setAttribute("aria-pressed", String(!m));
    $("btn-saki").textContent = sakiOn ? "⚡ 先バレON" : "先バレOFF"; $("btn-saki").setAttribute("aria-pressed", String(sakiOn));
  }
  $("btn-sound").addEventListener("click", function () { FX.setMuted(!FX.isMuted()); renderToggles(); if (!FX.isMuted()) FX.sound.rushHit(); });
  $("btn-saki").addEventListener("click", function () {
    sakiOn = !sakiOn; try { localStorage.setItem("pslab_sim_saki", sakiOn ? "1" : "0"); } catch (e) { /* 無視 */ }
    renderToggles(); if (sakiOn) FX.sound.saki();
  });
  renderToggles();
  $("btn-resume").addEventListener("click", resume);
  $("btn-reset").addEventListener("click", function () { reset("データを消して、最初から打ち直します"); });
  $("btn-share").addEventListener("click", share);
  $("btn-save").addEventListener("click", save);
  $("btn-apply").addEventListener("click", applyForm);
  Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function (b) { b.addEventListener("click", function () { usePreset(b.getAttribute("data-preset")); }); });

  fillForm(); reset();
})();
