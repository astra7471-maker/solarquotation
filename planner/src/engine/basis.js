// 배선안을 편집하거나 삭제해도 반영 시점의 경로·규격·배정을 그대로 재현한다.
import { clone } from './defaults.js';
import { drawingData, registerDrawing, forgetDrawing } from './drawing.js';
import { applyHostDesign, applyHostPrices, hostExport } from './host.js';
import { evaluate } from './evaluate.js';

export function capturePlan(sc) {
  const params = clone(sc.params), id = params.site.mode === 'drawing' && params.site.drawing?.id;
  return { id: sc.id, params, drawing: id ? clone(drawingData(id)) : null };
}

// 다른 배선안의 도면 등록부와 캐시를 건드리지 않고 계산한다.
export function withPlan(plan, fn, update) {
  if (!plan?.params?.site) throw new Error('산출 기준안이 없습니다.');
  const p = clone(plan.params), id = p.site.mode === 'drawing' && p.site.drawing?.id;
  const saved = id && drawingData(id);
  if (p.site.mode === 'drawing' && (!id || (plan.drawing ? plan.drawing.id !== id || !registerDrawing(plan.drawing) : !saved)))
    throw new Error('기준안 도면을 확인하세요.');
  try {
    if (update) {
      applyHostDesign(p, update.design);
      if (update.prices !== undefined) applyHostPrices(p, update.prices);
    }
    const r = evaluate(p);
    if (!r.devices.length || (id && (!r.site.drawing || r.site.drawing.capOff)) ||
        (p.inverter.placement === 'array' && r.params.inverter.placement !== 'array'))
      throw new Error('설계 조건과 결선이 맞지 않습니다. 배선을 다시 검토하세요.');
    return fn(r, { ...plan, params: p });
  } finally {
    if (id && plan.drawing) {
      if (saved) registerDrawing(saved);
      else forgetDrawing(id);
    }
  }
}

export function exportPlan(sc, result) {
  return { ...hostExport(result), plan: capturePlan(sc) };
}
