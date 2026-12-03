/* 実機の数値を使う台（非公式の再現）。確率・振り分けは 1geki の掲載（円グラフ）と DMMぱちタウンの掲載値（2026-12-03確認）。
   出玉は実獲得の目安（払い出し1500→1400、300→280）。演出・画像・音は実機のものではない。
   仕組み：first＝初当りの振り分け（w=%）。states＝右打ち中の状態。to＝移る先（null は通常へ）。 */
window.SIMREAL = (function () {
  "use strict";
  function b(payout) { return payout * 14 / 15; } // 払い出し → 実獲得の目安
  // アリシゼーション夜空「SWORD DRIVE」の獲得出玉割合（払い出し）。again=もう一度DRIVE
  var DRIVE = [ { w: 4.4, v: b(7500) }, { w: 20.7, v: b(6000) }, { w: 36.1, v: b(4500) }, { w: 28.1, v: b(3000) }, { w: 8.2, v: b(1500) },
                { w: 1.5, v: b(9000) }, { w: 1.0, v: b(7500), again: true } ];

  var MACHINES = {
    oni2: { name: "鬼がかり2", full: "e Re:ゼロから始める異世界生活 鬼がかり2", id: 5094, den: 349.9, zden: 349.9, dmmPay: 5391, dmmBorder: 16.3, main: "rush",
      first: [ { w: 10, balls: 2800, to: "rush", premium: true, label: "鬼がかり3000BONUS" }, { w: 45, balls: 1400, to: "rush", label: "Re:ゼロBONUS" }, { w: 45, balls: 1400, to: null, label: "チャレンジBONUS" } ],
      states: { rush: { name: "鬼がかりRUSH", short: "RUSH", isRush: true, den: 99.9, spins: 144, end: null, note: "ST144回・継続約77%",
        hits: [ { w: 25, balls: 5600, label: "6000BONUS" }, { w: 55, balls: 1400, label: "1500BONUS" }, { w: 6, balls: 280, label: "BONUS（青V）" }, { w: 14, balls: 0, label: "Re:Start" } ] } } },
    yozora: { name: "SAO夜空", full: "e ソードアート・オンライン アリシゼーション 夜空", id: 5034, den: 199.9, zden: 199.9, dmmPay: 2506, dmmBorder: 20.0, main: "sr",
      first: [ { w: 1.5, balls: 1400, drive: true, to: "wou", premium: true, label: "ぼくの英雄" }, { w: 48.5, balls: 280, to: "sr", label: "2R大当り" }, { w: 50, balls: 280, to: null, label: "2R大当り" } ],
      states: { sr: { name: "SWORD RUSH", short: "RUSH", isRush: true, den: 51.6, spins: 53, end: null, note: "ST53回・継続約65%",
        hits: [ { w: 11, balls: 1400, drive: true, to: "wou", label: "咲け、花たち" }, { w: 11, balls: 1400, to: "wou", label: "決意の刃 成功" }, { w: 33, balls: 1400, label: "決意の刃 失敗" }, { w: 45, balls: 1400, label: "10R大当り" } ] },
        wou: { name: "War of Underworld", short: "上位RUSH", isRush: true, den: 51.6, spins: 70, end: null, note: "上位ST70回・継続約75%",
        hits: [ { w: 40, balls: 0, drive: true, label: "神器解放SWORD DRIVE" }, { w: 60, balls: 1400, label: "10R大当り" } ] } } },
    ghoul: { name: "喰種399", full: "e 東京喰種", id: 4782, den: 199.9, zden: 399.9, dmmPay: 2998, dmmBorder: 16.7, main: "rush",
      first: [ { w: 24.5, balls: 1400, to: null, label: "10R大当り" }, { w: 25, balls: 1400, to: "rush", label: "10R大当り" }, { w: 0.5, balls: 280, to: "rush", charge: true, label: "チャージ昇格" }, { w: 50, balls: 280, to: null, charge: true, label: "チャージ" } ],
      states: { rush: { name: "HYPER喰種RUSH", short: "RUSH", isRush: true, den: 95.3, spins: 130, end: null, note: "ST130回・継続約75%",
        hits: [ { w: 97, balls: 2800, label: "10R×2（3000）" }, { w: 3, balls: 5600, label: "10R×4（6000）" } ] } } },
    ghoul999: { name: "喰種999", full: "e 東京喰種 超デカ超一撃ver.", id: 5024, den: 349.9, zden: 999, dmmPay: 2910, dmmBorder: 30.1, main: "rush",
      first: [ { w: 17.515, balls: 2800, to: null, label: "10R×2（3000）" }, { w: 17.515, balls: 7000, to: "rush", label: "10R×5（7500）" }, { w: 64.645, balls: 280, to: null, charge: true, label: "チャージ" }, { w: 0.325, balls: 7000, to: "rush", charge: true, premium: true, label: "チャージ昇格（7500）" } ],
      states: { rush: { name: "HYPER喰種RUSH", short: "RUSH", isRush: true, den: 7.7, spins: 5, end: null, note: "ST5回・継続約50%",
        hits: [ { w: 100, balls: 2800, loop: { add: 2800, q: 0.5 }, label: "ALL3000＋喰MAXループ" } ] } } },
    youkai: { name: "妖怪ウォッチ", full: "eフィーバー妖怪ウォッチ", id: 5081, den: 319.7, zden: 319.7, dmmPay: 4600, dmmBorder: 17.4, main: "yodel",
      first: [ { w: 0.5, balls: 2800, to: "yodel", premium: true, label: "レジェンドヨーデルエクストラ" }, { w: 49.5, balls: 280, to: "yodel", label: "2R大当り" }, { w: 50, balls: 280, to: "koma", label: "2R大当り" } ],
      states: { yodel: { name: "ヨーデルSONIC怪闘", short: "RUSH", isRush: true, den: 47.6, spins: null, battle: { den: 88, win: 0.25, balls: 1400, fallTo: "koma" }, note: "転落タイプ（最終決戦 約1/88・勝率約1/4）",
        hits: [ { w: 49.3, balls: 1400, label: "10R大当り" }, { w: 22.3, balls: 1400, label: "10R（ピン刺し失敗）" }, { w: 19.2, balls: 2800, label: "10R×2（ピン刺し成功）" }, { w: 3.5, balls: 2800, label: "10R×2（エンマインパクト）" }, { w: 5.7, balls: 2800, loop: { add: 1400, q: 0.5 }, label: "ウバウネ決戦" } ] },
        koma: { name: "コマチャレンジ（時短）", short: "時短", isRush: false, den: 399.6, spins: 100, end: null, note: "時短100回",
        hits: [ { w: 100, balls: 1400, to: "yodel", label: "引き戻し" } ] } } },
  };

  function pick(list, r) { var acc = 0, total = list.reduce(function (s, x) { return s + x.w; }, 0); for (var i = 0; i < list.length; i++) { acc += list[i].w / total; if (r < acc) return list[i]; } return list[list.length - 1]; }
  function driveValue(rnd) { var v = 0, d; do { d = pick(DRIVE, rnd()); v += d.v; } while (d.again); return v; }
  function driveMean() { var t = 0, a = 0; DRIVE.forEach(function (d) { t += d.w / 100 * d.v; if (d.again) a += d.w / 100; }); return t / (1 - a); }
  function meanBalls(h) { return h.balls + (h.drive ? driveMean() : 0) + (h.loop ? h.loop.add * h.loop.q / (1 - h.loop.q) : 0); }

  /* 初当り1回あたりの平均出玉と右打ち回転数（状態ごとの期待値を繰り返し計算で解く） */
  function solve(m) {
    var V = {}; Object.keys(m.states).forEach(function (k) { V[k] = { b: 0, s: 0 }; });
    function val(id) { return id ? V[id] : { b: 0, s: 0 }; }
    for (var n = 0; n < 600; n++) {
      Object.keys(m.states).forEach(function (k) {
        var S = m.states[k], h = 1 / S.den, ev = [], spins;
        var total = S.hits.reduce(function (s, x) { return s + x.w; }, 0);
        if (S.spins === null) {
          var w = S.battle.win / S.battle.den, f = (1 - S.battle.win) / S.battle.den, all = h + w + f; spins = 1 / all;
          S.hits.forEach(function (x) { ev.push([h / all * x.w / total, meanBalls(x), x.to === undefined ? k : x.to]); });
          ev.push([w / all, S.battle.balls, k]); ev.push([f / all, 0, S.battle.fallTo]);
        } else {
          var miss = Math.pow(1 - h, S.spins), c = 1 - miss; spins = c / h;
          S.hits.forEach(function (x) { ev.push([c * x.w / total, meanBalls(x), x.to === undefined ? k : x.to]); });
          ev.push([miss, 0, S.end]);
        }
        var bb = 0, ss = spins; ev.forEach(function (e) { var v = val(e[2]); bb += e[0] * (e[1] + v.b); ss += e[0] * v.s; });
        V[k] = { b: bb, s: ss };
      });
    }
    var total = m.first.reduce(function (s, x) { return s + x.w; }, 0), pay = 0, right = 0;
    m.first.forEach(function (x) { var v = val(x.to); pay += x.w / total * (meanBalls(x) + v.b); right += x.w / total * v.s; });
    // 右打ち中の玉の減り：掲載の「初当り1回あたりの期待出玉」に合うように、1回転あたりの減りを決める
    var loss = right > 0 ? Math.max(0, (pay - m.dmmPay) / right) : 0;
    return { pay: pay, right: right, loss: loss, netPay: pay - loss * right, border: 250 / ((pay - loss * right) / m.den) };
  }

  function premiumShare(m) { var t = 0, p = 0; m.first.forEach(function (x) { if (!x.charge) t += x.w; if (x.premium && !x.charge) p += x.w; }); return t ? p / t : 0; }
  function row(x, total, stateNames, self) {
    var to = x.to === undefined ? self : x.to;
    var bal = Math.round(x.balls).toLocaleString("ja-JP") + "玉" + (x.drive ? "＋DRIVE" : "") + (x.loop ? "＋" + Math.round(x.loop.add).toLocaleString("ja-JP") + "玉の" + Math.round(x.loop.q * 100) + "%ループ" : "");
    return "<tr><td>" + x.label + "</td><td class=\"n\">" + (x.w / total * 100).toFixed(1) + "%</td><td>" + bal + "</td><td class=\"to\">" + (to ? stateNames[to] : "通常") + "</td></tr>";
  }
  function describe(m) {
    var names = {}; Object.keys(m.states).forEach(function (k) { names[k] = m.states[k].short; });
    var head = "<table class=\"trust\"><thead><tr><th>大当り</th><th class=\"n\">割合</th><th>出玉</th><th>次</th></tr></thead><tbody>";
    var sum = function (l) { return l.reduce(function (s, x) { return s + x.w; }, 0); };
    var html = "<p class=\"calc-foot\"><b>通常時の初当り（1/" + m.den + "）</b></p>" + head + m.first.map(function (x) { return row(x, sum(m.first), names, null); }).join("") + "</tbody></table>";
    Object.keys(m.states).forEach(function (k) {
      var S = m.states[k];
      html += "<p class=\"calc-foot\"><b>" + S.name + "（1/" + S.den + "・" + S.note + "）</b></p>" + head + S.hits.map(function (x) { return row(x, sum(S.hits), names, k); }).join("") + "</tbody></table>";
    });
    return html;
  }

  return { machines: MACHINES, pick: pick, driveValue: driveValue, solve: solve, describe: describe, premiumShare: premiumShare };
})();
