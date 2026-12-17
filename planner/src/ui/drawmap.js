// 도면 배치를 쓸 때 배선도에 더 그리는 것: 스트링이 걸친 조각과 남는 모듈 · 도면에서 잰 통로와 도로 · 도면의 다른 선(바탕).
// mapview.js 의 prep() 과 draw() 가 부른다. 도면 배치가 아니면 아무것도 하지 않는다.

/** 그릴 경로를 미리 만든다 */
export function prepDrawing(view, r) {
  view.structPath = null;
  view.roadPaths = null;
  view.underPath = null;
  const S = r.site;
  if (!S.drawing) return;
  // 다음 구조물의 스트링에 속한 조각은 그 스트링과 같은 색으로 칠하고, 스트링을 이루지 못하고 남는 모듈만 따로 흐리게 칠한다
  const q = S.structs || [];
  for (let i = 0; i + 4 < q.length; i += 5) {
    const dev = q[i + 4] >= 0 ? r.tableDev[q[i + 4]] : -1;
    const st = dev >= 0 && r.devices[dev] ? r.devices[dev].station : -1;
    if (st < 0 && !view.structPath) view.structPath = new Path2D();
    for (const path of st < 0 ? [view.structPath] : [view.tableAll, view.tableZones[view.zone[st]], view.tableByStation[st]]) path.rect(q[i], q[i + 2] - q[i + 3] / 2, q[i + 1] - q[i], q[i + 3]);
  }
  // 길의 가운데 선을 폭이 비슷한 것끼리 묶어 둔다(굵은 선으로 그린다)
  const p = S.paths || [];
  if (p.length) {
    const byW = new Map();
    for (let i = 0; i + 4 < p.length; i += 5) {
      const w = Math.max(1, Math.round(p[i + 4]));
      if (!byW.has(w)) byW.set(w, new Path2D());
      const q = byW.get(w);
      q.moveTo(p[i], p[i + 1]);
      q.lineTo(p[i + 2], p[i + 3]);
    }
    view.roadPaths = byW;
  }
  const u = S.underlay || [];
  if (u.length) {
    view.underPath = new Path2D();
    for (const q of u) {
      for (let i = 0; i + 1 < q.length; i += 2) {
        if (i === 0) view.underPath.moveTo(q[0], q[1]);
        else view.underPath.lineTo(q[i], q[i + 1]);
      }
    }
  }
}

/** 통로와 도로: 구조물이 비어 있는 자리를 이은 길(부지 안쪽으로 잘린 상태에서 부른다) */
export function fillDrawingRoads(view, ctx, col) {
  if (!view.roadPaths) return;
  ctx.save();
  ctx.strokeStyle = col['map-road'];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, q] of view.roadPaths) {
    ctx.lineWidth = w;
    ctx.stroke(q);
  }
  ctx.restore();
}

/** 도면의 다른 선: 가늘고 흐리게 */
export function strokeUnderlay(view, ctx, col, s) {
  if (!view.underPath || view.layers.under === false) return;
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = col['ink-3'];
  ctx.lineWidth = 1 / s;
  ctx.stroke(view.underPath);
  ctx.restore();
}

export const featureCode = (f, i) => ({ inv: 'I', station: 'S', road: 'R' })[f.kind] + (i + 1);

// 도면에 표시된 자리: 고른 것은 실선, 고르지 않은 것은 점선
function drawFeatures(view, ctx, X, Y) {
  const features = view.r.site.features || [], use = new Set(view.r.params.site.drawing.use);
  if (!features.length) return;
  ctx.save();
  ctx.font = `600 12px ${view.font}`;
  ctx.lineJoin = 'round';
  const occupied = new Set();
  features.forEach((f, i) => {
    const on = use.has(i), hot = view.featureHover === i;
    const p = f.p, x = X(p[0]), y = Y(p[1]), col = on || hot ? view.colors.sel : view.colors.ink;
    ctx.strokeStyle = col;
    ctx.lineWidth = hot ? 4 : 2;
    ctx.setLineDash(on || hot ? [] : [4, 3]);
    if (f.kind === 'road') {
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 2; k < p.length; k += 2) ctx.lineTo(X(p[k]), Y(p[k + 1]));
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, hot ? 9 : 6, 0, 2 * Math.PI);
      ctx.stroke();
    }
    const cell = Math.floor(x / 36) + ',' + Math.floor(y / 16);
    if (!hot && occupied.has(cell)) return;
    occupied.add(cell);
    const labelY = f.kind === 'road' && i % 2 === 1 ? y + 22 : y;
    ctx.setLineDash([]);
    ctx.lineWidth = 4;
    ctx.strokeStyle = view.colors['map-bg'];
    ctx.strokeText(featureCode(f, i), x + 9, labelY - 6);
    ctx.fillStyle = col;
    ctx.fillText(featureCode(f, i), x + 9, labelY - 6);
  });
  ctx.restore();
}

/** 도면에 서로 떨어진 구역이 여럿이면 구역 번호를 적고, 쓰지 않는 구역은 점선으로 두른다 */
export function drawPlots(view, ctx, X, Y) {
  const D = view.r && view.r.site.drawing;
  if (!D) return;
  drawFeatures(view, ctx, X, Y);
  if (D.plots.length < 2) return;
  const col = view.colors;
  ctx.save();
  ctx.font = `600 12px ${view.font}`;
  ctx.textBaseline = 'alphabetic';
  D.plots.forEach((q, i) => {
    const x0 = X(q.x - q.w / 2);
    const y0 = Y(q.y + q.h / 2);
    if (!q.on) {
      ctx.strokeStyle = col['ink-3'];
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(x0, y0, Math.max(2, X(q.x + q.w / 2) - x0), Math.max(2, Y(q.y - q.h / 2) - y0));
      ctx.setLineDash([]);
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = col['map-bg'];
    ctx.strokeText(`구역 ${i + 1}`, x0, y0 - 5);
    ctx.fillStyle = q.on ? col.ink : col['ink-3'];
    ctx.fillText(`구역 ${i + 1}`, x0, y0 - 5);
  });
  ctx.restore();
}

/** 스트링을 이루지 못하고 남는 모듈: 구조물 빛으로 흐리게 */
export function fillStructs(view, ctx, col) {
  if (!view.structPath || !view.layers.tables) return;
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = col.table;
  ctx.fill(view.structPath);
  ctx.restore();
}
