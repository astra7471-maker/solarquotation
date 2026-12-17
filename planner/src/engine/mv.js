// 22.9kV 집전 피더 구성: 수배전반들을 변전소까지 어떤 순서로 묶을지 정한다.
//
//  - radial: 수배전반마다 변전소까지 단독 회선
//  - chain : 피더 용량 한도 안에서 수배전반을 직렬로 잇는다(끝은 열려 있음)
//  - loop  : 직렬로 이은 뒤 끝을 다시 변전소로 되돌린다(어느 쪽에서도 전체 부하 공급)
//
// designFeeders 가 거리로 묶고, refineFeeders 가 그 묶음을 금액으로 다듬는다.

export function routeCost(r, d0, d, closed) {
  if (r.length === 0) return 0;
  let c = d0[r[0]];
  for (let i = 0; i + 1 < r.length; i++) c += d[r[i]][r[i + 1]];
  if (closed) c += d0[r[r.length - 1]];
  return c;
}

export function totalCost(routes, d0, d, closed) {
  let c = 0;
  for (const r of routes) c += routeCost(r, d0, d, closed);
  return c;
}

/**
 * @param o {{ d0:number[], d:number[][], load:number[], cap:number, topology:string }}
 *   d0[i] = 변전소~수배전반 i 거리, d[i][j] = 수배전반 간 거리, load = 수배전반 용량, cap = 피더 한도
 * @returns {number[][]} 피더별 수배전반 순서(변전소에서 가까운 쪽부터)
 */
export function designFeeders(o) {
  const { d0, d, load, cap, topology } = o;
  const n = d0.length;
  if (n === 0) return [];
  if(o.sections) {
    let offset=0;
    return o.sections.flatMap(b=>{
      const start=offset;
      offset+=b.stations;
      return designFeeders({d0:d0.slice(start,offset),d:d.slice(start,offset).map(a=>a.slice(start,offset)),
        load:load.slice(start,offset),cap,topology}).map(row=>row.map(i=>start+i));
    });
  }
  if (topology === 'radial') return d0.map((_, i) => [i]);
  const closed = topology === 'loop';

  // 1) 탐욕 병합: 두 피더를 이어 붙였을 때 줄어드는 길이가 가장 큰 쌍부터 합친다.
  //    합친 피더는 맨 뒤에 둔다. 피더마다 뒤쪽 피더 가운데 가장 나은 짝을 적어 두고, 그 짝이 없어진 것만 다시 찾는다(수배전반이 수백 대일 때).
  const part = d0.map((_, i) => ({ r: [i], load: load[i], inner: 0 })); // 합쳐서 없어진 자리는 null
  const mate = [];
  const cost = (q) => d0[q.r[0]] + q.inner + (closed ? d0[q.r[q.r.length - 1]] : 0);
  const join = (a, b, best) => {
    const A = part[a];
    const B = part[b];
    if (A.load + B.load > cap + 1e-9) return best;
    const aEnds = [A.r[0], A.r[A.r.length - 1]];
    const bEnds = [B.r[0], B.r[B.r.length - 1]];
    const before = cost(A) + cost(B);
    for (let ia = 0; ia < 2; ia++) {
      for (let ib = 0; ib < 2; ib++) {
        const oA = aEnds[1 - ia];
        const oB = bEnds[1 - ib];
        const depot = closed ? d0[oA] + d0[oB] : Math.min(d0[oA], d0[oB]);
        const saving = before - (A.inner + B.inner + d[aEnds[ia]][bEnds[ib]] + depot);
        if (saving > 1e-6 && (!best || saving > best.saving)) best = { b, ia, ib, saving };
      }
    }
    return best;
  };
  const search = (a) => {
    let best = null;
    for (let b = a + 1; b < part.length; b++) if (part[b]) best = join(a, b, best);
    return best;
  };
  for (let a = 0; a < n; a++) mate[a] = search(a);
  for (;;) {
    let a = -1;
    for (let k = 0; k < part.length; k++) if (part[k] && mate[k] && (a < 0 || mate[k].saving > mate[a].saving)) a = k;
    if (a < 0) break;
    const { b, ia, ib } = mate[a];
    const A = part[a];
    const B = part[b];
    const head = ia === 1 ? A.r : A.r.slice().reverse(); // 이어지는 쪽이 끝에 오도록
    const tail = ib === 0 ? B.r : B.r.slice().reverse(); // 이어지는 쪽이 앞에 오도록
    const merged = head.concat(tail);
    if (!closed && d0[merged[merged.length - 1]] < d0[merged[0]]) merged.reverse();
    part[a] = part[b] = null;
    const c = part.push({ r: merged, load: A.load + B.load, inner: A.inner + B.inner + d[head[head.length - 1]][tail[0]] }) - 1;
    mate[c] = null;
    for (let k = 0; k < c; k++) {
      if (!part[k]) continue;
      mate[k] = mate[k] && (mate[k].b === a || mate[k].b === b) ? search(k) : join(k, c, mate[k]);
    }
  }
  let routes = part.filter(Boolean).map((q) => q.r);

  // 2) 지역 탐색: 구간 뒤집기(2-opt), 한 곳 옮기기, 서로 맞바꾸기
  const loadOf = (r) => r.reduce((s, i) => s + load[i], 0);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 100) {
    improved = false;
    for (const r of routes) {
      for (let i = 0; i < r.length - 1; i++) {
        for (let j = i + 1; j < r.length; j++) {
          const before = routeCost(r, d0, d, closed);
          reverseRange(r, i, j);
          if (routeCost(r, d0, d, closed) < before - 1e-6) improved = true;
          else reverseRange(r, i, j);
        }
      }
    }
    for (let a = 0; a < routes.length; a++) {
      for (let i = 0; i < routes[a].length; i++) {
        const x = routes[a][i];
        let done = false;
        for (let b = 0; b < routes.length && !done; b++) {
          if (a !== b && loadOf(routes[b]) + load[x] > cap + 1e-9) continue;
          const src = routes[a];
          const without = src.slice(0, i).concat(src.slice(i + 1));
          const base = a === b ? without : routes[b];
          const before = routeCost(src, d0, d, closed) + (a === b ? 0 : routeCost(routes[b], d0, d, closed));
          for (let j = 0; j <= base.length; j++) {
            if (a === b && j === i) continue;
            const cand = base.slice(0, j).concat([x], base.slice(j));
            const after = routeCost(cand, d0, d, closed) + (a === b ? 0 : routeCost(without, d0, d, closed));
            if (after < before - 1e-6) {
              if (a === b) routes[a] = cand;
              else {
                routes[a] = without;
                routes[b] = cand;
              }
              improved = true;
              done = true;
              break;
            }
          }
        }
        if (done) i = -1; // 경로가 바뀌었으니 이 피더를 처음부터 다시 본다
        if (routes[a].length === 0) break;
      }
    }
    routes = routes.filter((r) => r.length > 0);
    for (let a = 0; a < routes.length; a++) {
      for (let b = a + 1; b < routes.length; b++) {
        for (let i = 0; i < routes[a].length; i++) {
          for (let j = 0; j < routes[b].length; j++) {
            const x = routes[a][i];
            const y = routes[b][j];
            if (loadOf(routes[a]) - load[x] + load[y] > cap + 1e-9) continue;
            if (loadOf(routes[b]) - load[y] + load[x] > cap + 1e-9) continue;
            const before = routeCost(routes[a], d0, d, closed) + routeCost(routes[b], d0, d, closed);
            routes[a][i] = y;
            routes[b][j] = x;
            const after = routeCost(routes[a], d0, d, closed) + routeCost(routes[b], d0, d, closed);
            if (after < before - 1e-6) improved = true;
            else {
              routes[a][i] = x;
              routes[b][j] = y;
            }
          }
        }
      }
    }
  }
  // 열린 피더는 변전소에 가까운 끝에서 시작하게 맞춘다.
  if (!closed) {
    for (const r of routes) if (d0[r[r.length - 1]] < d0[r[0]]) r.reverse();
  }
  routes.sort((r1, r2) => d0[r1[0]] - d0[r2[0]]);
  return routes;
}

function reverseRange(r, i, j) {
  while (i < j) {
    const t = r[i];
    r[i] = r[j];
    r[j] = t;
    i++;
    j--;
  }
}

/**
 * 거리로 묶은 피더를 금액으로 다듬는다. 거리만 보면 용량이 남는데도 회선을 하나 더 쓰거나, 여러 대 몫을 나르는 굵은 구간이 길어진 채로 남는다.
 * @param routes designFeeders 의 결과(바꾸지 않는다)
 * @param o {{ d0:number[], d:number[][], load:number[], cap:number, closed:boolean, taper:boolean,
 *            perM:(mva:number, trunk:boolean)=>number, fixed:number, budget?:number }}
 *   perM = 그 용량을 나르는 회선 1 m 의 값(원 · trunk 는 변전소에 닿는 구간), fixed = 회선 하나마다 드는 값(원),
 *   budget = 견주어 볼 묶음 수의 한도(수배전반이 수백 대여도 오래 걸리지 않게)
 * @returns {number[][]} 피더별 수배전반 순서(변전소에서 가까운 쪽부터)
 */
export function refineFeeders(routes, o) {
  const { d0, d, load, cap, closed, taper, perM, fixed } = o;
  let budget = o.budget || 20000;
  const fits = (s) => s <= cap + 1e-9;
  const make = (r) => {
    let s = 0;
    for (const i of r) s += load[i];
    if (!r.length) return { r, s, c: 0 };
    let left = s;
    let c = fixed + d0[r[0]] * perM(s, true);
    for (let i = 1; i < r.length; i++) {
      left -= load[r[i - 1]];
      c += d[r[i - 1]][r[i]] * perM(closed || !taper ? s : left, false);
    }
    if (closed) c += d0[r[r.length - 1]] * perM(s, true);
    return { r, s, c };
  };
  let R = routes.map((r) => make(r.slice()));

  // 피더 하나를 없애고 그 수배전반을 나머지 피더에 하나씩 가장 싸게 끼워 넣는다
  const drop = (k) => {
    const next = R.filter((_, i) => i !== k);
    if (next.reduce((sum, q) => sum + Math.max(0, cap - q.s), 0) < R[k].s - 1e-9) return false;
    for (const x of R[k].r.slice().sort((a, b) => load[b] - load[a])) {
      let best = null;
      next.forEach((q, m) => {
        if (!fits(q.s + load[x])) return;
        for (let j = 0; j <= q.r.length; j++) {
          const y = make([...q.r.slice(0, j), x, ...q.r.slice(j)]);
          if (!best || y.c - q.c < best.up) best = { m, y, up: y.c - q.c };
        }
      });
      if (!best) return false;
      next[best.m] = best.y;
    }
    const total = (list) => list.reduce((sum, q) => sum + q.c, 0);
    if (total(next) >= total(R) - 1) return false;
    R = next;
    return true;
  };

  // 한 피더 안: 구간 뒤집기, 한 곳 옮기기
  const own = (A) => {
    const a = A.r;
    for (let i = 0; i < a.length; i++) {
      for (let j = i + 1; j < a.length; j++) {
        const x = make([...a.slice(0, i), ...a.slice(i, j + 1).reverse(), ...a.slice(j + 1)]);
        if (x.c < A.c - 1) return x;
      }
    }
    for (let i = 0; i < a.length; i++) {
      const rest = a.filter((_, k) => k !== i);
      for (let j = 0; j <= rest.length; j++) {
        if (j === i) continue;
        const x = make([...rest.slice(0, j), a[i], ...rest.slice(j)]);
        if (x.c < A.c - 1) return x;
      }
    }
    return null;
  };

  // 두 피더 사이: 꼬리 바꾸기(하나로 잇기 포함), 이웃한 한두 곳을 옮기거나 맞바꾸기
  const pair = (A, B) => {
    const a = A.r;
    const b = B.r;
    const sums = (r) => r.reduce((out, i) => (out.push(out[out.length - 1] + load[i]), out), [0]);
    const sa = sums(a);
    const sb = sums(b);
    const test = (x, y) => {
      if (budget-- <= 0) return null;
      const p = make(x);
      const q = make(y);
      return p.c + q.c < A.c + B.c - 1 ? [p, q] : null;
    };
    for (let i = 0; i <= a.length; i++) {
      for (let j = 0; j <= b.length; j++) {
        const a2 = A.s - sa[i];
        const b2 = B.s - sb[j];
        let hit = null;
        if (i + j > 0 && i + j < a.length + b.length && fits(sa[i] + b2) && fits(sb[j] + a2)) {
          hit = test([...a.slice(0, i), ...b.slice(j)], [...b.slice(0, j), ...a.slice(i)]);
        }
        if (!hit && fits(sa[i] + sb[j]) && fits(a2 + b2)) {
          hit = test([...a.slice(0, i), ...b.slice(0, j).reverse()], [...a.slice(i).reverse(), ...b.slice(j)]);
        }
        for (let la = 0; !hit && la <= 2 && i + la <= a.length; la++) {
          for (let lb = la ? 0 : 1; !hit && lb <= 2 && j + lb <= b.length; lb++) {
            const move = sb[j + lb] - sb[j] - (sa[i + la] - sa[i]); // A 로 들어오는 용량
            if (!fits(A.s + move) || !fits(B.s - move)) continue;
            hit = test([...a.slice(0, i), ...b.slice(j, j + lb), ...a.slice(i + la)], [...b.slice(0, j), ...a.slice(i, i + la), ...b.slice(j + lb)]);
          }
        }
        if (hit) return hit;
      }
    }
    return null;
  };

  // 회선마다 드는 값이 크므로 줄일 수 있는 피더부터 없앤다
  for (let k = 0; k < R.length; ) k = drop(k) ? 0 : k + 1;
  for (let moved = true; moved && budget > 0; ) {
    moved = false;
    for (let a = 0; a < R.length; a++) {
      for (let x = own(R[a]); x; x = own(x)) {
        R[a] = x;
        moved = true;
      }
      for (let b = a + 1; b < R.length; b++) {
        const hit = pair(R[a], R[b]);
        if (hit) {
          [R[a], R[b]] = hit;
          moved = true;
        }
      }
    }
    R = R.filter((q) => q.r.length);
    if (!moved) moved = R.some((_, k) => drop(k));
  }
  return R.map((q) => q.r).sort((r1, r2) => d0[r1[0]] - d0[r2[0]]);
}
