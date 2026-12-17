// 입력 정의(schema.js)로 조건 패널을 만들고, 배선안 값과 양방향으로 맞춘다.

import { getPath } from '../engine/index.js';
import { h } from './dom.js';

const idOf = (path) => `f-${path.replace(/[.|]/g, '-')}`;
const text = (v, p) => (typeof v === 'function' ? v(p) : v);

/**
 * @param root 패널을 넣을 요소
 * @param sections 입력 정의. 항목에 get·put 이 있으면 경로 하나가 아니라 그 함수로 읽고 쓴다(put 은 { 경로: 값 } 을 돌려준다)
 * @param ctx {{ params:()=>object, result:()=>object, set:(path:string, value:any)=>void, custom:Record<string,()=>{el:HTMLElement, sync:()=>void}>,
 *               isOpen:(id:string)=>boolean, setOpen:(id:string, open:boolean)=>void, hidden:(path:string)=>boolean, locked:(path:string)=>string }}
 *   hidden 은 견적기가 정하는 값이라 이 화면에 두지 않을 항목, locked 는 보여 주되 고칠 수 없는 항목의 이유
 */
export function buildForm(root, sections, ctx) {
  const syncers = [];
  const shown = (f) => !(f.path && ctx.hidden(f.path)) && (!f.show || !!f.show(ctx.params(), ctx.result()));

  for (const sec of sections) {
    const summary = h('span', { class: 'sec-sum' });
    const body = h('div', { class: 'sec-body' });
    const advBody = h('div', { class: 'sec-adv-body' });
    const details = h('details', { class: 'sec', id: `sec-${sec.id}`, open: ctx.isOpen(sec.id) }, h('summary', { class: 'sec-head' }, h('span', { class: 'sec-title', text: sec.title }), summary), body);
    details.addEventListener('toggle', () => ctx.setOpen(sec.id, details.open));
    // 묶음 제목은 그 아래 항목이 하나라도 보일 때만 보인다
    const fields = sec.fields.map((f, i) => {
      if (f.type !== 'group') return f;
      const members = [];
      for (let k = i + 1; k < sec.fields.length && sec.fields[k].type !== 'group'; k++) if (!!sec.fields[k].adv === !!f.adv) members.push(sec.fields[k]);
      return { ...f, members };
    });
    for (const f of fields) (f.adv ? advBody : body).append(makeField(f));
    if (fields.some((f) => f.adv)) {
      const adv = h('details', { class: 'sec-adv', id: `adv-${sec.id}`, open: ctx.isOpen(`adv-${sec.id}`) }, h('summary', { text: '세부 설정' }), advBody);
      adv.addEventListener('toggle', () => ctx.setOpen(`adv-${sec.id}`, adv.open));
      body.append(adv);
      const inner = fields.filter((f) => f.adv && f.type !== 'group');
      syncers.push(() => {
        adv.hidden = !inner.some(shown);
      });
    }
    syncers.push(() => {
      if (details.open !== ctx.isOpen(sec.id)) details.open = ctx.isOpen(sec.id);
      const r = ctx.result();
      summary.textContent = r && sec.summary ? safe(() => sec.summary(ctx.params(), r)) : '';
    });
    root.append(details);
  }

  function makeField(f) {
    if (f.type === 'custom') {
      const c = ctx.custom[f.id]();
      syncers.push(c.sync);
      return c.el;
    }
    if (f.type === 'group') {
      const el = h('div', { class: 'f-group' });
      syncers.push(() => {
        el.textContent = safe(() => text(f.label, ctx.params()));
        el.hidden = !shown(f) || !f.members.some((m) => m.type === 'custom' || shown(m));
      });
      return el;
    }
    if (f.type === 'readout') {
      const el = h('p', { class: 'f-readout' });
      syncers.push(() => {
        const r = ctx.result();
        el.textContent = r ? safe(() => f.text(ctx.params(), r)) : '';
        el.hidden = !shown(f);
      });
      return el;
    }
    const id = f.id ? `f-${f.id}` : idOf(f.path);
    const read = () => (f.get ? f.get(ctx.params()) : getPath(ctx.params(), f.path));
    const write = (v) => {
      if (!f.put) ctx.set(f.path, v);
      else for (const [path, value] of Object.entries(f.put(v))) ctx.set(path, value);
    };
    const labelEl = h('span', { class: 'f-l' });
    if (f.hint) labelEl.title = f.hint;
    let wrap;
    let sync;

    if (f.type === 'check') {
      const input = h('input', { type: 'checkbox', id });
      input.addEventListener('change', () => write(input.checked));
      wrap = h('label', { class: 'f f-check', for: id }, input, labelEl);
      sync = () => {
        input.checked = !!read();
      };
    } else if (f.type === 'seg') {
      const group = h('div', { class: 'seg', role: 'radiogroup', id });
      let optKey = '';
      wrap = h('div', { class: 'f f-seg' }, labelEl, group);
      sync = () => {
        const opts = text(f.options, ctx.params());
        const key = JSON.stringify(opts);
        const cur = String(read());
        if (key !== optKey) {
          optKey = key;
          group.replaceChildren(...opts.map((o) => h('button', { type: 'button', class: 'seg-b', role: 'radio', dataset: { v: String(o.v) }, text: o.label, onClick: () => write(o.v) })));
        }
        for (const b of group.children) {
          const on = b.dataset.v === cur;
          b.classList.toggle('on', on);
          b.setAttribute('aria-checked', on ? 'true' : 'false');
        }
      };
    } else if (f.type === 'select') {
      const input = h('select', { id });
      let optKey = '';
      input.addEventListener('change', () => write(f.numeric ? Number(input.value) : input.value));
      wrap = h('label', { class: `f${f.wide ? ' f-wide' : ''}`, for: id }, labelEl, h('span', { class: 'f-c' }, input));
      sync = () => {
        const opts = text(f.options, ctx.params());
        const key = JSON.stringify(opts);
        if (key !== optKey) {
          optKey = key;
          input.replaceChildren(...opts.map((o) => h('option', { value: String(o.v), text: o.label, title: o.title || null })));
        }
        const cur = String(read());
        if (input.value !== cur) input.value = cur;
        // 목록에 없는 값이면(계열을 바꿔 굵기 체계가 달라진 경우) 가장 가까운 값으로 보여 준다
        if (input.value !== cur && f.numeric && opts.length) {
          const want = Number(cur);
          input.value = String(opts.reduce((a, b) => (Math.abs(b.v - want) < Math.abs(a.v - want) ? b : a)).v);
        }
      };
    } else {
      const input = h('input', { type: 'number', id, step: f.step == null ? 'any' : String(f.step), inputmode: 'decimal' });
      input.addEventListener('input', () => {
        const v = Number(input.value);
        if (input.value !== '' && Number.isFinite(v)) write(v);
      });
      input.addEventListener('blur', () => {
        // 범위를 벗어나 잘린 값이 있으면 실제로 쓴 값으로 되돌려 보여 준다
        input.value = String(getPath(ctx.result() ? ctx.result().params : ctx.params(), f.path));
      });
      wrap = h('label', { class: 'f', for: id }, labelEl, h('span', { class: 'f-c' }, input, f.unit ? h('span', { class: 'f-u', text: f.unit }) : null));
      let range = null;
      if (f.range) {
        range = h('input', { type: 'range', id: `${id}-range`, min: String(f.range[0]), max: String(f.range[1]), step: String(f.step || 1), 'aria-label': typeof f.label === 'string' ? f.label : '' });
        range.addEventListener('input', () => {
          input.value = range.value;
          write(Number(range.value));
        });
        wrap = h('div', { class: 'f-with-range' }, wrap, range);
      }
      sync = () => {
        const v = read();
        if (document.activeElement !== input) input.value = String(v);
        if (range && document.activeElement !== range) range.value = String(v);
      };
    }
    let lockMsg = '';
    syncers.push(() => {
      labelEl.textContent = safe(() => text(f.label, ctx.params()));
      wrap.hidden = !shown(f);
      sync();
      const msg = ctx.locked(f.path) || '';
      if (msg === lockMsg && !msg) return;
      lockMsg = msg;
      wrap.classList.toggle('locked', !!msg);
      for (const c of wrap.querySelectorAll('input, select, button')) c.disabled = !!msg;
      if (msg) wrap.title = msg;
      else wrap.removeAttribute('title');
    });
    return wrap;
  }

  return {
    sync() {
      for (const fn of syncers) fn();
    },
  };
}

function safe(fn) {
  try {
    return fn();
  } catch {
    return '';
  }
}
