'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
// AI 연결의 교환 폴더. 인수와 실행 경로는 앱에서만 정하고, 열려 있는 견적 하나의 자료만 둔다.
const IDLE=10*60*1000;   // 이 시간 동안 조회가 없으면 자료를 치우고 다시 대기한다
module.exports=function exchange({profile,script,exe,shell,connect,requestOpen,onLive}){
  const {validate,read,write,hash,guide}=require(script);
  const dir=path.join(profile,'Exchange');
  const f=n=>path.join(dir,n);
  const config={command:exe,args:[script,dir],env:{ELECTRON_RUN_AS_NODE:'1'}};
  let watch=null,token=null;
  let revision=null,heartbeat=0,session=null,last=null,started=0;
  const drop=names=>{for(const name of names)try{fs.unlinkSync(f(name));}catch(e){if(e.code!=='ENOENT')throw e;}};
  function regular(){
    if(!fs.existsSync(dir))return false;
    const stat=fs.lstatSync(dir);
    if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('교환 폴더 경로를 확인하세요.');
    return true;
  }
  function disable(){
    clearInterval(watch);watch=null;token=null;
    if(regular())drop(['available.json','connect.json','seen']);
  }
  // 대기 상태에서는 자료를 만들지 않는다. 조회 요청이 왔을 때만 열려 있는 견적을 내보낸다.
  function listen(enabled){
    disable();
    if(!enabled)return;
    fs.mkdirSync(dir,{recursive:true});
    token=randomUUID();
    write(f('available.json'),{token});
    watch=setInterval(()=>{
      if(!fs.existsSync(f('connect.json')))return;
      try{
        if(!regular())return;
        const req=JSON.parse(read(f('connect.json'),1024));
        fs.unlinkSync(f('connect.json'));
        if(req.token===token&&Math.abs(Date.now()-req.time)<20000)requestOpen?.();
      }catch{/* 연결 종료 또는 다음 요청과의 교체 */}
    },320);
    watch.unref();
  }
  function revoke(){
    revision=null;last=null;
    if(regular())drop(['session.json','estimate.json','wiring.json','proposal.json','result.json','AGENTS.md']);
  }
  function release(){
    if(session)onLive?.(false);
    session=null;revoke();
  }
  function close(){disable();release();}
  function beat(){
    heartbeat=Date.now();
    write(f('session.json'),{time:heartbeat,revision});
  }
  function idle(){
    let at=started;
    try{at=Math.max(at,fs.statSync(f('seen')).mtimeMs);}catch{/* 아직 조회 전 */}
    return Date.now()-at>IDLE;
  }
  function pending(){
    if(!fs.existsSync(f('proposal.json')))return null;
    let data;
    try{data=read(f('proposal.json'),65536);}
    catch{return {request:'invalid',error:'변경안 파일 형식 또는 크기 초과'};}
    const request=hash(data);
    try{return {request,proposal:validate(JSON.parse(data),revision)};}
    catch(e){return {request,error:e instanceof SyntaxError?'변경안 JSON 형식 오류':e.message};}
  }
  function invoke(action,key,payload){
    if(action==='info')return {dir,config,clients:connect?.status()||[]};
    if(action==='connect'||action==='disconnect')return connect[action](key);
    if(action==='listen')return listen(key===true);
    if(action==='folder'){fs.mkdirSync(dir,{recursive:true});return shell.openPath(dir);}
    if(action==='start'){
      release();
      fs.mkdirSync(dir,{recursive:true});
      session=randomUUID();started=Date.now();
      onLive?.(true);
      return session;
    }
    if(!session||key!==session||!regular())throw Error('AI 연결이 종료되었습니다.');
    if(action==='stop')return release();
    if(action==='invalidate')return revoke();
    if(action==='publish'){
      revoke();
      revision=randomUUID();
      write(f('AGENTS.md'),guide);
      write(f('estimate.json'),{revision,...payload});
      write(f('wiring.json'),{revision,state:'calculating'});
      beat();
      return revision;
    }
    if(!revision||payload?.revision!==revision)throw Error('견적이 변경되었습니다.');
    if(Date.now()-heartbeat>=5000)beat();
    if(action==='wiring'){
      const {reason,...data}=payload;
      write(f('wiring.json'),reason?{revision,state:'unavailable',reason:String(reason).slice(0,200)}:{...data,revision,state:'ready'});
      return true;
    }
    if(action==='poll'){
      if(idle())return {idle:true};
      const item=pending();
      if(!item){last=null;return null;}
      const mark=item.request+':'+fs.lstatSync(f('proposal.json')).mtimeMs;
      if(last===mark)return {request:item.request};
      last=mark;return item;
    }
    if(action==='result'||action==='check'){
      if(!payload.request||pending()?.request!==payload.request)return false;
      if(action==='result')write(f('result.json'),payload);
      return true;
    }
    throw Error('지원하지 않는 연결 명령입니다.');
  }
  return {invoke,close};
};
