// 구조물 한 개에 여러 스트링이 있거나 두 인버터가 나눠 맡아도 원래 회로를 잃지 않는다.
// i, j는 자동 배정 당시 기기와 기기 안 순번, t, k는 구조물과 구조물 안 순번이다.
export function stringOrigins(devices) {
  if (devices[0]?.origins) return devices.map(d=>d.origins);
  const used=new Map();
  return devices.map((d,i)=>{
    const rows=[];
    for(const {t,n} of d.tables){
      const first=used.get(t)||0;
      for(let k=first;k<first+n;k++) rows.push({i,j:rows.length,t,k});
      used.set(t,first+n);
    }
    return rows;
  });
}
const anchor=d=>d.baseTables||d.tables;
const identity=d=>JSON.stringify([d.baseStrings??d.strings,anchor(d).map(t=>t.t)]);
function dcIdentity(p,tables,devices,q,to){
  const stamp=i=>anchor(devices[i]).map(m=>{
    const t=tables[m.t];
    return [m.t,m.n,t.x0,t.y,t.x1,t.cell];
  });
  return JSON.stringify([p.site.drawing?.id,p.module.watt,p.table.modulesPerString,p.inverter.type,p.inverter.ratedKw,
    devices.length,q.t,q.k,stamp(q.i),stamp(to)]);
}
// 기기 위치를 정한 뒤 연결만 한 번에 바꾼다. 어느 한 건이라도 낡았으면 전체를 보류한다.
export function connectedGroups(p,layout,devices,assign,stations,atStation,grouping,warnings){
  const {links=[],dcLinks=[]}=p.station;
  const original={devices,assign,grouping};
  if(!links.length&&!dcLinks.length)return original;
  const stale=()=>{
    warnings.push({level:'error',code:'staleLink',text:'수동 연결 대상 변경 · 자동 배정으로 표시 · 연결 재확인 필요'});
    return original;
  };
  const next=Int32Array.from(assign),seen=new Set();
  if(layout.linked || (links.length&&(atStation||p.station.plants)) || links.length>devices.length)return stale();
  for(const link of links){
    const {i,to,from,devs,count}=link||{},d=devices[i];
    if(!Number.isInteger(i)||!d||d.fromDrawing||seen.has(i)||devs!==devices.length||count!==stations.length||
       from!==assign[i]||from===to||!Number.isInteger(to)||!stations[to]||link.identity!==identity(d))return stale();
    seen.add(i);next[i]=to;
  }
  if(new Set(next).size!==stations.length)return stale();
  if(!dcLinks.length)return {...original,assign:next};
  const originalRows=stringOrigins(devices),added=devices.map(()=>[]),changed=new Set(),moved=new Set();
  for(const link of dcLinks){
    const {i,j,to}=link||{},q=originalRows[i]?.[j];
    if(![i,j,to].every(Number.isInteger)||!q||!devices[to]||i===to||moved.has(q)||
       (p.station.plants&&next[i]!==next[to])||link.identity!==dcIdentity(p,layout.tables,devices,q,to))return stale();
    moved.add(q);added[to].push(q);changed.add(i);changed.add(to);
  }
  const tableGroup=grouping.tableGroup.slice(),owners=new Map();
  const output=devices.map((d,i)=>{
    // 들어온 순서와 무관하게 재개방·복원 후에도 같은 순번을 쓴다.
    const origins=originalRows[i].filter(q=>!moved.has(q)).concat(added[i].sort((a,b)=>a.i-b.i||a.j-b.j));
    const tables=[];
    for(const q of origins){
      if(tables.at(-1)?.t===q.t)tables.at(-1).n++;
      else tables.push({t:q.t,n:1});
      const o=owners.get(q.t)||new Map();
      o.set(i,(o.get(i)||0)+1);owners.set(q.t,o);
    }
    return {...d,origins,baseTables:d.tables,baseStrings:d.strings,
      tables:changed.has(i)?tables:d.tables,strings:origins.length};
  });
  if(output.some(d=>!d.strings||p.inverter.type==='central'&&d.strings>p.inverter.combinerStrings))return stale();
  for(const [t,v] of owners){
    let max=0;
    for(const [i,n] of v)if(n>max){tableGroup[t]=i;max=n;}
  }
  return {devices:output,assign:next,grouping:{...grouping,tableGroup,K:output.reduce((n,d)=>Math.max(n,d.strings),0)}};
}
