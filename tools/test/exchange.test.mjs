// AI 연결: 교환 폴더와 로컬 도구(desktop/pv-mcp.cjs · exchange.cjs), AI 프로그램 등록(connect.cjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import exchange from '../../desktop/exchange.cjs';
import mcp from '../../desktop/pv-mcp.cjs';
import connect from '../../desktop/connect.cjs';
import {parse} from '../../desktop/vendor/smol-toml.cjs';

const {join}=path;
const script=fileURLToPath(new URL('../../desktop/pv-mcp.cjs',import.meta.url));
const estimate={estimate:{supplyWon:100},items:[
  {id:'A1',category:'A',name:'PV 모듈',spec:'640Wp',amountWon:10},{id:'B1',category:'B',name:'구조물',spec:'ZAM',amountWon:30},{id:'A2',category:'A',name:'인버터',spec:'',amountWon:20}]};
const layout={plan:'A안',layout:{stations:16},cables:[{section:'22.9kV',km:23.7}],settings:{placement:{now:'roadside'}}};
function setup(t,extra={}){
  const profile=fs.mkdtempSync(join(tmpdir(),'pv-link-'));
  const api=exchange({profile,script,exe:process.execPath,...extra});
  t.after(()=>{api.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {dir}=api.invoke('info'),key=api.invoke('start');
  const run=(cmd,value)=>api.invoke(cmd,key,value);
  const revision=run('publish',estimate);
  const call=(name,args)=>mcp.call(dir,name,args);
  return {dir,api,run,call,revision,proposal:{revision,kind:'margin',changes:[{target:'base',value:7}]}};
}

test('표준 입출력: 초기화 · 도구 목록 · 견적 조회 · 없는 도구 거절',t=>{
  const {dir}=setup(t);
  const messages=[{id:0,method:'initialize',params:{protocolVersion:'2025-06-18'}},{method:'notifications/initialized'},{id:1,method:'tools/list'},
    {id:2,method:'tools/call',params:{name:'pv_estimate'}},{id:3,method:'tools/call',params:{name:'pv_apply'}}];
  const proc=spawnSync(process.execPath,[script,dir],{encoding:'utf8',input:messages.map(m=>JSON.stringify({jsonrpc:'2.0',...m})).join('\n')+'\n',timeout:8000});
  assert.equal(proc.status,0);
  const results=proc.stdout.trim().split('\n').map(line=>JSON.parse(line).result);
  assert.equal(results.length,4);
  assert.equal(results[0].protocolVersion,'2025-06-18');
  assert.equal(results[0].serverInfo.name,'pv-estimator');
  assert.deepEqual(results[1].tools.map(v=>v.name),['pv_estimate','pv_items','pv_wiring','pv_propose','pv_result']);
  assert.deepEqual(results[1].tools.filter(v=>!v.annotations.readOnlyHint).map(v=>v.name),['pv_propose']);
  const data=JSON.parse(results[2].content[0].text);
  assert.equal(data.estimate.supplyWon,100);assert.equal(data.items,3);
  assert.ok(results[3].isError);
});
test('견적은 배치 계산 전에도 조회된다 · 배치와 전선은 준비된 뒤에',t=>{
  const {call,run,revision,dir}=setup(t);
  assert.equal(call('pv_items',{sort:'amount',limit:1}).rows[0].id,'B1');
  assert.equal(call('pv_items',{category:'A'}).total,2);
  assert.equal(call('pv_items',{query:'모듈'}).rows[0].id,'A1');
  assert.equal(call('pv_items',{offset:3}).rows.length,0);
  assert.throws(()=>call('pv_items',{limit:2000}));
  assert.throws(()=>call('pv_wiring'),/계산 중/);
  run('wiring',{revision,reason:'배치 화면 확인'});
  assert.throws(()=>call('pv_wiring'),/배치 화면 확인/);
  run('wiring',{revision,...layout});
  const got=call('pv_wiring');
  assert.equal(got.layout.stations,16);assert.equal(got.cables[0].km,23.7);assert.equal(got.state,undefined);
  assert.deepEqual(Object.keys(got.format),['wiring']);
  assert.throws(()=>call('pv_wiring',{file:'../defaults.json'}));
  assert.deepEqual(fs.readdirSync(dir).sort(),['AGENTS.md','estimate.json','session.json','wiring.json']);
});
test('제안: 새 제안이 앞 제안을 바꾸고, 견적이 바뀌면 무효, 끊으면 파일을 지운다',t=>{
  const {call,run,dir,proposal,revision}=setup(t);
  const {request}=call('pv_propose',proposal);
  assert.equal(call('pv_result').status,'calculating');
  assert.deepEqual(run('poll',{revision}).proposal,proposal);
  assert.deepEqual(run('poll',{revision}),{request});
  run('result',{request,revision,status:'review'});
  assert.equal(call('pv_result').status,'review');
  assert.equal(run('check',{request,revision}),true);
  call('pv_propose',{...proposal,kind:'price',changes:[{target:'A1',value:180}]});
  assert.equal(run('check',{request,revision}),false);
  run('publish',estimate);
  assert.throws(()=>call('pv_propose',proposal),/변경되었습니다/);
  assert.throws(()=>run('check',{request,revision}));
  assert.equal(call('pv_result').status,'empty');
  run('stop');
  assert.throws(()=>call('pv_estimate'));
  assert.deepEqual(fs.readdirSync(dir),[]);
});
test('제안 형식: 모르는 종류 · 경로 · 중복 · 범위 밖 · 크기 초과를 거절한다',t=>{
  const {dir,run,proposal,revision,call}=setup(t);
  for(const good of [{kind:'margin',changes:[{target:'A',auto:true}]},{kind:'qty',changes:[{target:'B1',auto:true},{target:'A1',value:0}]},
    {kind:'condition',changes:[{target:'gridKV',value:22.9},{target:'dcMWp',value:54.5}]},{kind:'equip',changes:[{target:'module',to:'d-lr8-66hyd-635'}]},
    {kind:'wiring',changes:[{target:'placement',to:'center'},{target:'stations',value:12},{target:'lv.family',to:'lv-cu'},{target:'mv.size',to:'econ'}]},{kind:'wiring',plan:'s2',changes:[{target:'lv.size',value:240}]}])
    assert.equal(call('pv_propose',{...proposal,...good}).status,'queued');
  for(const invalid of [
    {kind:'delete'},{changes:[...proposal.changes,...proposal.changes]},{changes:[]},
    {changes:[{target:'base',auto:true}]},{changes:[{target:'A',auto:true,value:3}]},{changes:[{target:'base',value:'8'}]},{changes:[{target:'base',value:900}]},
    {kind:'price',changes:[{target:'A1',value:-1}]},{kind:'qty',changes:[{target:'A1',value:Infinity}]},
    {kind:'condition',changes:[{target:'gridKV',value:33}]},{kind:'condition',changes:[{target:'modPerStr',value:25.5}]},{kind:'condition',changes:[{target:'__proto__',value:3}]},
    {kind:'equip',changes:[{target:'module',to:'../../x'}]},{kind:'wiring',changes:[{target:'years',value:25}]},{file:'C:/secret'},
    {kind:'wiring',changes:[{target:'placement',to:'../../T01'}]},{kind:'wiring',changes:[{target:'lv.size',to:'econ',value:240}]},{kind:'wiring',changes:[{target:'stations',value:2.5}]},
    {kind:'wiring',changes:[{target:'cables.lv.family',to:'lv-cu'}]},{plan:'s2'},{kind:'wiring',plan:'../s2',changes:[{target:'lv.size',value:240}]},
    JSON.parse('{"__proto__":{"bad":true}}')
  ])assert.throws(()=>call('pv_propose',{...proposal,...invalid}),undefined,JSON.stringify(invalid));
  fs.writeFileSync(join(dir,'proposal.json'),'{"kind":"exec"}');
  assert.ok(run('poll',{revision}).error);
  fs.writeFileSync(join(dir,'proposal.json'),' '.repeat(70000));
  assert.ok(run('poll',{revision}).error);
  fs.writeFileSync(join(dir,'session.json'),JSON.stringify({time:0,revision}));
  assert.throws(()=>call('pv_estimate'),/켜 주세요/);
});
test('대기 중에는 자료가 없고, 첫 조회 때만 만든다 · 끄면 깨우지 못한다 · 안 쓰면 쉰다',async t=>{
  const profile=fs.mkdtempSync(join(tmpdir(),'pv-wait-'));
  let opened=0,key,live=[];
  const api=exchange({exe:process.execPath,profile,script,onLive:v=>live.push(v),requestOpen(){
    opened++;key=api.invoke('start');const revision=api.invoke('publish',key,estimate);api.invoke('poll',key,{revision});
  }});
  t.after(()=>{api.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {dir}=api.invoke('info');
  assert.equal(fs.existsSync(dir),false);
  api.invoke('listen',true);
  assert.deepEqual(fs.readdirSync(dir),['available.json']);
  mcp.dispatch(dir,{jsonrpc:'2.0',id:1,method:'tools/list'});
  assert.equal(opened,0);
  await mcp.prepare(dir,'pv_estimate',4000);
  assert.equal(opened,1);assert.deepEqual(live,[true]);
  const {revision}=mcp.call(dir,'pv_estimate');
  const old=new Date(Date.now()-11*60000);
  fs.utimesSync(join(dir,'seen'),old,old);
  assert.equal(api.invoke('poll',key,{revision}),null);      // 방금 시작했으면 쉬지 않는다
  const now=Date.now;Date.now=()=>now()+11*60000;
  try{assert.deepEqual(api.invoke('poll',key,{revision}),{idle:true});}finally{Date.now=now;}
  api.close();
  assert.deepEqual(live,[true,false]);assert.deepEqual(fs.readdirSync(dir),[]);
  await mcp.prepare(dir,'pv_estimate',600);
  assert.equal(opened,1);assert.throws(()=>mcp.call(dir,'pv_estimate'));
});

/* AI 프로그램 등록 */
function clients(t){
  const tmp=fs.mkdtempSync(join(tmpdir(),'pv-conn-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const appData=join(tmp,'AppData'),home=join(tmp,'home'),dir=join(tmp,'PV 원가견적기','Exchange');
  const make=exe=>connect({exe:join(tmp,exe||'PV-Estimator.exe'),script:join(tmp,'resources','pv-mcp.cjs'),dir,appData,home});
  const claude=join(appData,'Claude','claude_desktop_config.json'),codex=join(home,'.codex','config.toml');
  const state=(c,id)=>c.status().find(v=>v.id===id).state;
  return {tmp,make,claude,codex,state,dir,put(file,body){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body);},get:f=>fs.readFileSync(f,'utf8')};
}
test('설치되지 않은 프로그램에는 아무것도 만들지 않는다',t=>{
  const {make,state,tmp}=clients(t),c=make();
  assert.equal(state(c,'claude'),'none');assert.equal(state(c,'codex'),'none');
  assert.throws(()=>c.connect('claude'),/설치 확인/);assert.throws(()=>c.connect('cursor'));
  assert.deepEqual(fs.readdirSync(tmp),[]);
});
test('Claude 설정: 다른 설정은 그대로 두고 하나만 더하고 뺀다',t=>{
  const {make,state,claude,put,get,dir}=clients(t),c=make();
  const original=JSON.stringify({mcpServers:{other:{command:'x',args:['가']}},preferences:{a:1}},null,'\t').replace(/\n/g,'\r\n')+'\r\n';
  put(claude,original);
  assert.equal(state(c,'claude'),'off');
  assert.equal(c.connect('claude'),'on');
  const made=JSON.parse(get(claude));
  assert.deepEqual(made.mcpServers.other,{command:'x',args:['가']});assert.deepEqual(made.preferences,{a:1});
  assert.deepEqual(made.mcpServers['pv-estimator'].args.slice(-1),[dir]);assert.deepEqual(made.mcpServers['pv-estimator'].env,{ELECTRON_RUN_AS_NODE:'1'});
  const first=get(claude);assert.equal(c.connect('claude'),'on');assert.equal(get(claude),first);
  const moved=make('new/PV-Estimator.exe');
  assert.equal(state(moved,'claude'),'moved');assert.equal(moved.connect('claude'),'on');assert.equal(state(c,'claude'),'moved');
  assert.equal(moved.disconnect('claude'),'off');assert.equal(get(claude),original);
  assert.deepEqual(fs.readdirSync(path.dirname(claude)),['claude_desktop_config.json']);
});
test('Claude 설정: 파일이 없으면 만들고, 깨진 파일과 이상한 모양은 건드리지 않는다',t=>{
  const {make,state,claude,put,get}=clients(t),c=make();
  fs.mkdirSync(path.dirname(claude),{recursive:true});
  assert.equal(state(c,'claude'),'off');assert.equal(c.connect('claude'),'on');
  assert.equal(c.disconnect('claude'),'off');assert.deepEqual(JSON.parse(get(claude)),{});
  for(const bad of ['{"mcpServers":','[]','{"mcpServers":[]}']){
    put(claude,bad);assert.equal(state(c,'claude'),'error');assert.throws(()=>c.connect('claude'),/형식/);assert.equal(get(claude),bad);
  }
});
test('Codex 설정: 한글과 BOM을 그대로 두고 표시한 구간만 더하고 뺀다',t=>{
  const {make,state,codex,put,get}=clients(t),c=make();
  const original='\uFEFF# 기존 설정\r\n[projects."테스트"]\r\ntrust_level = "trusted"\r\n[mcp_servers.other]\r\ncommand="x"';
  put(codex,original);
  assert.equal(c.connect('codex'),'on');
  const first=get(codex);
  assert.ok(first.startsWith(original));assert.equal(c.connect('codex'),'on');assert.equal(get(codex),first);
  assert.deepEqual({...parse(first.slice(1)).mcp_servers['pv-estimator'].env},{ELECTRON_RUN_AS_NODE:'1'});
  const later='[projects.demo]\r\ntrust_level="trusted"\r\n';
  fs.appendFileSync(codex,later);
  assert.equal(state(c,'codex'),'on');
  const moved=make('new/PV-Estimator.exe');
  assert.equal(state(moved,'codex'),'moved');assert.equal(moved.connect('codex'),'on');
  assert.equal(moved.disconnect('codex'),'off');
  assert.equal(get(codex),original+'\r\n'+later);
});
test('Codex 설정: 손으로 넣은 같은 이름과 고친 구간, 깨진 파일은 덮어쓰지 않는다',t=>{
  const {make,state,codex,put,get}=clients(t),c=make();
  const user='[mcp_servers."pv-estimator"]\ncommand="existing"\nenabled=false';
  put(codex,user);assert.equal(state(c,'codex'),'other');assert.equal(c.connect('codex'),'other');assert.equal(c.disconnect('codex'),'other');assert.equal(get(codex),user);
  put(codex,'');c.connect('codex');
  const edited=get(codex).replace('args =','enabled = false\nargs =');
  put(codex,edited);assert.equal(state(c,'codex'),'other');assert.equal(c.disconnect('codex'),'other');assert.equal(get(codex),edited);
  put(codex,'[partial');assert.equal(state(c,'codex'),'error');assert.throws(()=>c.connect('codex'));assert.equal(get(codex),'[partial');
});
