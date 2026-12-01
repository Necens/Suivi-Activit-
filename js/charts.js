/* Graphiques en canvas, sans dépendance externe */
(function (global) {
  'use strict';

  const U = global.Utils;

  function setupCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(Math.round(rect.width) || 300, 60);
    const h = Math.max(Math.round(rect.height) || 260, 60);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) {
      if (m * p >= v - 1e-9) return m * p;
    }
    return 10 * p;
  }

  function emptyChart(canvas, msg) {
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg || 'Aucune donnée', w / 2, h / 2);
    canvas._hits = [];
  }

  function drawLegend(ctx, series, x, y, maxW) {
    ctx.font = '12px system-ui, sans-serif';
    let cx = x;
    for (const s of series) {
      const tw = ctx.measureText(s.label).width;
      if (cx + 16 + tw > x + maxW) { cx = x; y += 18; }
      ctx.fillStyle = s.color;
      ctx.fillRect(cx, y - 8, 11, 11);
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.label, cx + 16, y - 2);
      cx += 24 + tw;
    }
    return y + 10;
  }

  function axes(ctx, x0, y0, x1, y1, max, fmt) {
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.strokeStyle = '#e2e8f0';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const v = max * i / steps;
      const y = y1 - (y1 - y0) * i / steps;
      ctx.fillText(fmt(v), x0 - 6, y);
      ctx.beginPath();
      ctx.moveTo(x0, y); ctx.lineTo(x1, y);
      ctx.stroke();
    }
  }

  function bindTooltip(canvas) {
    if (canvas._ttBound) return;
    canvas._ttBound = true;
    canvas.addEventListener('mousemove', e => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const hits = canvas._hits || [];
      const hit = hits.length && hits[0]._arc
        ? hitTestDoughnut(canvas, x, y)
        : hits.find(h => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
      const tt = document.getElementById('chart-tooltip');
      if (!tt) return;
      if (hit) {
        tt.style.display = 'block';
        tt.innerHTML = hit.html;
        const px = Math.min(e.clientX + 14, window.innerWidth - 170);
        tt.style.left = px + 'px';
        tt.style.top = (e.clientY + 12) + 'px';
      } else tt.style.display = 'none';
    });
    canvas.addEventListener('mouseleave', () => {
      const tt = document.getElementById('chart-tooltip');
      if (tt) tt.style.display = 'none';
    });
  }

  /* Graphique en barres (vertical ou horizontal, séries groupées) */
  function barChart(canvas, labels, series, opts) {
    opts = opts || {};
    const fmt = opts.format || U.compactMoney;
    const hasData = labels.length > 0 && series.some(s => s.values.some(v => v > 0));
    if (!hasData) return emptyChart(canvas, opts.emptyMsg);
    const { ctx, w, h } = setupCanvas(canvas);
    bindTooltip(canvas);
    canvas._hits = [];

    let padT = 8;
    if (series.length > 1 || opts.legend) padT = drawLegend(ctx, series, 8, 14, w - 16) + 4;
    const maxVal = niceMax(Math.max(1, ...series.flatMap(s => s.values)));
    const labelW = Math.max(...labels.map(l => String(l).length * 7 + 8), 30);
    const tickW = fmt(maxVal).length * 7 + 10;

    let x0, y0, x1, y1, slot, barSize;
    ctx.font = '12px system-ui, sans-serif';

    if (opts.horizontal) {
      x0 = Math.min(labelW + 16, w * 0.45);
      y0 = padT;
      x1 = w - 12;
      y1 = h - 14;
      axesH(ctx, x0, y0, x1, y1, maxVal, fmt);
      slot = (y1 - y0) / labels.length;
      barSize = Math.min(slot * (series.length > 1 ? 0.62 : 0.55) / series.length, 26);
      labels.forEach((label, li) => {
        const cy = y0 + slot * li + slot / 2;
        ctx.fillStyle = '#475569';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(label).slice(0, 26), x0 - 8, cy);
        series.forEach((s, si) => {
          const v = s.values[li] || 0;
          const bw = (x1 - x0) * v / maxVal;
          const by = cy - barSize * series.length / 2 + si * barSize;
          ctx.fillStyle = s.color;
          ctx.fillRect(x0 + 1, by + 1, Math.max(bw, v > 0 ? 1 : 0), barSize - 2);
          canvas._hits.push({
            x: x0, y: cy - slot / 2, w: x1 - x0, h: slot,
            html: '<b>' + esc(label) + '</b><br>' + esc(s.label) + ' : ' + U.money(v)
          });
          if (series.length === 1 && labels.length <= 12 && v > 0) {
            ctx.fillStyle = '#334155';
            ctx.textAlign = 'left';
            ctx.fillText(fmt(v), x0 + bw + 6, cy);
          }
        });
      });
    } else {
      x0 = Math.min(tickW + 12, w * 0.2);
      y0 = padT;
      x1 = w - 10;
      y1 = h - 26;
      axes(ctx, x0, y0, x1, y1, maxVal, fmt);
      slot = (x1 - x0) / labels.length;
      barSize = Math.min(slot * (series.length > 1 ? 0.7 : 0.55) / series.length, 46);
      labels.forEach((label, li) => {
        const cx = x0 + slot * li + slot / 2;
        ctx.fillStyle = '#475569';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(String(label), cx, y1 + 6);
        series.forEach((s, si) => {
          const v = s.values[li] || 0;
          const bh = (y1 - y0) * v / maxVal;
          const bx = cx - barSize * series.length / 2 + si * barSize;
          ctx.fillStyle = s.color;
          ctx.fillRect(bx + 1, y1 - bh, barSize - 2, Math.max(bh, v > 0 ? 1 : 0));
          canvas._hits.push({
            x: cx - slot / 2, y: y0, w: slot, h: y1 - y0,
            html: '<b>' + esc(label) + '</b><br>' + esc(s.label) + ' : ' + U.money(v)
          });
          if (series.length === 1 && labels.length <= 13 && v > 0) {
            ctx.fillStyle = '#334155';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(fmt(v), cx, y1 - bh - 3);
          }
        });
      });
    }
  }

  function axesH(ctx, x0, y0, x1, y1, max, fmt) {
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.strokeStyle = '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const v = max * i / steps;
      const x = x0 + (x1 - x0) * i / steps;
      ctx.fillText(fmt(v), x, y1 + 4);
      ctx.beginPath();
      ctx.moveTo(x, y0); ctx.lineTo(x, y1);
      ctx.stroke();
    }
  }

  /* Graphique en anneau avec légende */
  function doughnutChart(canvas, items) {
    const total = items.reduce((s, it) => s + it.value, 0);
    if (!items.length || total <= 0) return emptyChart(canvas, 'Aucune donnée');
    const { ctx, w, h } = setupCanvas(canvas);
    bindTooltip(canvas);
    canvas._hits = [];

    ctx.font = '12px system-ui, sans-serif';
    const legendW = Math.min(w * 0.5, Math.max(...items.map(it =>
      ctx.measureText(it.label).width + 110)), 260);
    const cx = Math.max((w - legendW) / 2, 80);
    const cy = h / 2;
    const r = Math.min(h / 2 - 14, (w - legendW) / 2 - 14, 130);
    const r0 = r * 0.55;

    let start = -Math.PI / 2;
    for (const it of items) {
      if (it.value <= 0) continue;
      const angle = it.value / total * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + r0 * Math.cos(start), cy + r0 * Math.sin(start));
      ctx.arc(cx, cy, r, start, start + angle);
      ctx.arc(cx, cy, r0, start + angle, start, true);
      ctx.closePath();
      ctx.fillStyle = it.color;
      ctx.fill();
      canvas._hits.push({
        x: cx - r, y: cy - r, w: 2 * r, h: 2 * r,
        html: '<b>' + esc(it.label) + '</b><br>' + U.money(it.value) +
          ' (' + U.pct(it.value / total * 100) + ')',
        _arc: { cx, cy, r0, r, start, end: start + angle }
      });
      start += angle;
    }
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(U.compactMoney(total), cx, cy - 8);
    ctx.fillStyle = '#64748b';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('Total', cx, cy + 12);

    let ly = Math.max(cy - items.length * 11, 16);
    for (const it of items) {
      ctx.fillStyle = it.color;
      ctx.fillRect(w - legendW + 4, ly - 8, 11, 11);
      ctx.fillStyle = '#334155';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const share = total > 0 ? ' · ' + U.pct(it.value / total * 100) : '';
      ctx.fillText(clipText(ctx, it.label, legendW - 100), w - legendW + 21, ly - 2);
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'right';
      ctx.fillText(U.compactMoney(it.value) + share, w - 6, ly - 2);
      ly += 20;
    }
  }

  function clipText(ctx, s, maxW) {
    let t = String(s);
    if (ctx.measureText(t).width <= maxW) return t;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* Filtre les zones de survol de l'anneau (test angle + rayon) */
  function hitTestDoughnut(canvas, x, y) {
    return (canvas._hits || []).filter(h => h._arc).find(h => {
      const a = h._arc;
      const dx = x - a.cx, dy = y - a.cy;
      const dist = Math.hypot(dx, dy);
      if (dist < a.r0 || dist > a.r) return false;
      let ang = Math.atan2(dy, dx);
      while (ang < a.start) ang += Math.PI * 2;
      return ang <= a.end;
    });
  }

  global.Charts = {
    bar: barChart,
    doughnut: doughnutChart,
    empty: emptyChart,
    hitTestDoughnut
  };
})(typeof window !== 'undefined' ? window : globalThis);
