// 제약은 현재 안의 복제된 간선망에만 적용한다. 거리와 탐색 가중치는 항상 분리한다.
export function crosses(a,b,rect) {
  let lo=0,hi=1;
  for(let k=0;k<2;k++){
    const u=Math.min(rect[k],rect[k+2]),v=Math.max(rect[k],rect[k+2]),delta=b[k]-a[k];
    if(!delta){if(a[k]<u || a[k]>v)return false;continue;}
    const s=(u-a[k])/delta,t=(v-a[k])/delta;
    lo=Math.max(lo,Math.min(s,t));hi=Math.min(hi,Math.max(s,t));
    if(lo>hi)return false;
  }
  return true;
}

function fault(message,xy) {
  const err=new Error(message+(xy?' · '+xy.map(v=>v.toFixed(1)).join(', ')+' m':''));
  err.xy=xy;throw err;
}

export function prepareRoutes(p,net,devices,stations,sub,atStation,unit) {
  const {marks=[],strategy='short'}=p.routing||{};
  if(!Array.isArray(marks)||marks.length>256 || !['short','duct','joint'].includes(strategy))fault('경로 조건 확인');
  if(!marks.length && strategy==='short')return null;
  const blocks=[],via=new Map(),pins=new Set(),ducts=[];
  const xy=i=>[net.nx[i],net.ny[i]];
  const forbidden=(a,b=a)=>blocks.some(r=>crosses(a,b,r));
  for (const t of marks) {
    if(!t || !['block','duct','pin','station','via','mv'].includes(t.kind) ||
        !Array.isArray(t.xy) || t.xy.length!==(['block','duct'].includes(t.kind)?4:2) ||
        !t.xy.every(v=>Number.isFinite(v)&&Math.abs(v)<1e7)) fault('경로 좌표 확인');
    if(t.xy.length===4){
      const [x,y,u,v]=t.xy;
      if(t.kind==='block'){
        if(Math.abs(x-u)<0.01||Math.abs(y-v)<0.01)fault('금지구역 면적 확인',[x,y]);
        blocks.push(t.xy);
      } else if(Math.hypot(x-u,y-v)<0.01)fault('기존 관로 길이 확인',[x,y]);
    } else if(!Number.isInteger(t.i)||!(t.kind==='station'||t.kind==='mv'?stations:devices)[t.i])
      fault('경로에 지정한 기기 번호 확인',t.xy);
  }
  // 도면에서 찍은 위치의 연결 길이도 산출한다. 경유점은 양쪽 도로 노드와 이어 되돌아가는 지선을 피한다.
  const attach=(point,through=false)=>{
    if(forbidden(point))fault('금지구역 내 지정점',point);
    const [x,y]=point;
    let best;
    for(let li=0;li<net.lines.length;li++){
      const line=net.lines[li];
      if(line.kind==='entry')continue;
      const t=net.project(li,x,y),hit=net.pointAt(li,t),d=Math.hypot(x-hit[0],y-hit[1]);
      if((!best||d<best.d)&&!forbidden(point,hit))best={li,t,hit,d};
    }
    if(!best)fault('진입 가능한 도로 없음',point);
    const {li,t,hit,d}=best;
    const nd=net.attach(li,t);
    if(d<1e-6)return nd;
    const id=net.addNode(x,y);
    net.addLine(x,y,...hit,'entry',id,nd);
    if(through){
      const a=net.lines[li].pts,k=a.findIndex(q=>q.id===nd);
      for(const v of [a[k-1],a[k+1]])if(v&&!forbidden(point,xy(v.id)))net.addLine(x,y,...xy(v.id),'entry',id,v.id);
    }
    return id;
  };
  for (const t of marks.filter(t=>t.kind==='duct')) {
    const a=t.xy.slice(0,2),b=t.xy.slice(2);
    if(forbidden(a,b))fault('기존 관로와 금지구역 중첩',a);
    const u=attach(a),v=attach(b);
    ducts.push(net.addLine(...a,...b,'duct',u,v));
  }
  for(const t of marks.filter(t=>t.kind==='station'||t.kind==='pin')){
    const key=t.kind+t.i,isDev=t.kind==='pin',q=(isDev?devices:stations)[t.i];
    if(pins.has(key))fault('같은 기기 중복 고정',t.xy);
    pins.add(key);
    const [x,y]=t.xy,move=Math.hypot(q.x-x,q.y-y)>1e-5;
    if(isDev&&atStation)fault('집중 배치는 수배전반 위치로 고정',t.xy);
    if(move && (q.fromDrawing||q.manual||isDev&&p.inverter.placement==='array'))fault('도면 결선 또는 수동 위치 충돌',t.xy);
    if(move)Object.assign(q,{x,y,node:attach(t.xy),...(isDev?{ax:x,ay:y,li:-1}:{})});
    q.pinned=true;
    if(!isDev&&atStation)for(const i of q.devs)Object.assign(devices[i],{x:q.x,y:q.y});
  }
  for (const t of marks.filter(t=>t.kind==='via'||t.kind==='mv')){
    if(atStation&&t.kind==='via')fault('집중 배치 · 간선 경유점 적용 불가',t.xy);
    const k=t.kind+t.i;
    if(!via.has(k))via.set(k,[]);
    via.get(k).push(attach(t.xy,true));
  }
  for(const [i,q] of [...stations,sub,...(atStation?[]:devices)].entries()){
    if(forbidden(xy(q.node))||forbidden([q.x,q.y]))fault((i<stations.length?'수배전반':i===stations.length?'수전점':'기기')+' 금지구역 충돌',[q.x,q.y]);
  }
  const key=(a,b)=>Math.min(a,b)*net.nodeCount+Math.max(a,b),existing=new Set();
  for(const li of ducts){
    const pts=net.lines[li].pts;
    for(let j=1;j<pts.length;j++)existing.add(key(pts[j-1].id,pts[j].id));
  }
  const isDuct=(a,b)=>existing.has(key(a,b));
  if(blocks.length)net.blocked=(a,b)=>forbidden(xy(a),xy(b));
  net._csr=null;
  // 후보 탐색에는 1 m 대표 간선 원가를 쓴다. 순위는 전 구간 선정 후 실제 비용으로 정한다.
  const dig=p.econ.includeTrench?p.econ.trenchCost:0, wire=Math.max(0,unit.colPerM-dig);
  const cost=(a,b)=>strategy==='short'||!dig ? 1 : wire+(isDuct(a,b)?0:dig);
  const tree=(nd,weight=cost)=>net.dijkstra(nd,weight);
  function path(start,end,initial,k,weight=cost){
    const points=[start,...(via.get(k)||[]),end],nodes=[start];
    let length=0;
    for(let j=1;j<points.length;j++){
      const from=points[j-1],to=points[j],dj=j===points.length-1?initial:tree(to,weight);
      if(!Number.isFinite(dj.dist[from]))fault('간선 경로 단절 · '+k,xy(from));
      const leg=net.pathTo(dj.prev,from);
      for(let h=1;h<leg.length;h++)nodes.push(leg[h]);
      length+=dj.dist[from];
    }
    return {nodes,length};
  }
  const paths=[],load=new Map();
  function plan(sd,weight=cost){
    for(const d of devices){
      const r=path(d.node,stations[d.station].node,sd[d.station],'via'+d.id,weight);
      paths[d.id]=r;
      for(let j=1;j<r.nodes.length;j++){
        const k=key(r.nodes[j-1],r.nodes[j]);
        load.set(k,(load.get(k)||0)+1);
      }
    }
  }
  let sd=stations.map(q=>tree(q.node));
  if(!atStation)plan(sd);
  let weight=cost;
  if(strategy==='joint'&&!atStation){
    // 첫 해의 회선 밀도로 공동 통로 후보를 만들고 간선 전체를 다시 탐색한다.
    const first=new Map(load);
    weight=(a,b)=>{
      if(!dig || isDuct(a,b))return cost(a,b);
      const n=1+(first.get(key(a,b))||0),cap=p.cables.grouping.lvPerTrench;
      return wire+dig*(p.cables.grouping.auto?Math.ceil(n/cap):1)/n;
    };
    sd=stations.map(q=>tree(q.node,weight));load.clear();plan(sd,weight);
  }
  const subD=tree(sub.node,weight);
  for(const s of stations)if(!Number.isFinite(subD.dist[s.node]))fault('수전점과 분리된 수배전반',[s.x,s.y]);
  return {sd,subD,paths,isDuct,via,
    mv(from,to){return path(stations[to].node,from<0?sub.node:stations[from].node,from<0?subD:sd[from],'mv'+to,weight);}};
}
