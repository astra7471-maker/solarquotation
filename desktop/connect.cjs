'use strict';
// 이 PC의 AI 프로그램 설정에 로컬 도구 하나(pv-estimator)만 더하거나 뺀다. 사용자가 단추를 누를 때만 쓴다.
//   Claude 앱(채팅 · 로컬 Code 탭)   %APPDATA%\Claude\claude_desktop_config.json   mcpServers
//   ChatGPT 앱 · Codex               ~/.codex/config.toml                          [mcp_servers]
// 다른 설정은 건드리지 않는다. 읽은 뒤에 파일이 바뀌었으면 쓰지 않는다.
const path=require('node:path');
const fs=require('node:fs');
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {parse}=require('./vendor/smol-toml.cjs'); // 1.9.1, BSD-3-Clause
const name='pv-estimator';
const sha=s=>createHash('sha256').update(s).digest('hex');
const tag='# PV-Estimator:managed ';
const end='# PV-Estimator:end';
const toml=s=>parse(s.replace(/^﻿/,''));

/* Codex: 표시한 구간만 더하고 뺀다. 사용자가 손으로 고친 구간은 그대로 둔다 */
function strip(text){
  const i=text.indexOf(tag);
  if(i<0)return null;
  if(i>0&&text[i-1]!=='\n'||text.indexOf(tag,i+1)>=0)return null;
  const prefix=text.slice(0,i),begin=text.indexOf('\n',i),finish=text.indexOf(end,begin);
  if(begin<0||finish<0)return null;
  const [mark,added]=text.slice(i+tag.length,begin).trim().split(' ');
  const body=text.slice(begin+1,finish);
  if(sha(body)!==mark||!/^[012]$/.test(added))return null;
  const tail=text.slice(finish+end.length);
  if(tail&&!/^\r?\n/.test(tail))return null;
  const rest=tail.replace(/^\r?\n/,'');
  const cleaned=(rest?prefix:prefix.slice(0,prefix.length-Number(added)))+rest;
  const before=toml(text),after=toml(cleaned);
  const old=before.mcp_servers?.[name];
  if(!old||!isDeepStrictEqual(old,toml(body).mcp_servers[name]))return null;
  delete before.mcp_servers[name];
  if(!after.mcp_servers&&!Object.keys(before.mcp_servers).length)delete before.mcp_servers;
  if(!isDeepStrictEqual(before,after))return null;
  return {cleaned,old};
}
function changeToml(text,entry,action){
  const parsed=toml(text);
  // TOML의 표는 프로토타입 없는 객체로 파싱된다. 비교할 값도 같은 모양으로 만든다.
  entry=Object.assign(Object.create(null),entry,{env:Object.assign(Object.create(null),entry.env)});
  const present=parsed.mcp_servers?.[name],mine=strip(text);
  if(action==='status')return {state:present===undefined?'off':isDeepStrictEqual(present,entry)?'on':mine?'moved':'other'};
  if(action==='remove'){
    if(!mine)return {state:present===undefined?'off':'other'};
    return {state:'off',text:mine.cleaned};
  }
  if(present!==undefined&&!mine)return {state:isDeepStrictEqual(present,entry)?'on':'other'};
  if(text.includes(tag)&&!mine)return {state:'other'};
  if(mine&&isDeepStrictEqual(mine.old,entry))return {state:'on'};
  const base=mine?mine.cleaned:text;
  const nl=base.includes('\r\n')?'\r\n':'\n';
  const gap=base&&!base.endsWith('\n')?nl:'';
  const body=['[mcp_servers.'+name+']','command = '+JSON.stringify(entry.command),
    'args = '+JSON.stringify(entry.args),'env = { ELECTRON_RUN_AS_NODE = "1" }',''].join(nl);
  const result=base+gap+tag+sha(body)+' '+gap.length+nl+body+end+nl;
  const expected=toml(base);
  expected.mcp_servers??=Object.create(null);
  expected.mcp_servers[name]=entry;
  if(!isDeepStrictEqual(toml(result),expected))throw Error('설정 검증 실패');
  return {state:'on',text:result};
}

/* Claude: JSON 하나에서 우리 항목만 바꾼다. 들여쓰기와 줄바꿈은 원래 모양을 따른다 */
function changeJson(text,entry,action){
  const raw=text.replace(/^﻿/,'');
  let o;
  try{o=raw.trim()?JSON.parse(raw):{};}catch{throw Error('설정 파일 형식 오류');}
  const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);
  if(!plain(o)||o.mcpServers!==undefined&&!plain(o.mcpServers))throw Error('설정 파일 형식 오류');
  const has=!!o.mcpServers&&Object.hasOwn(o.mcpServers,name),present=has?o.mcpServers[name]:undefined;
  const same=has&&isDeepStrictEqual(present,entry);
  if(action==='status')return {state:!has?'off':same?'on':'moved'};
  if(action==='remove'){
    if(!has)return {state:'off'};
    delete o.mcpServers[name];
    if(!Object.keys(o.mcpServers).length)delete o.mcpServers;
  }else{
    if(same)return {state:'on'};
    o.mcpServers=Object.assign(o.mcpServers||{},{[name]:entry});
  }
  const indent=(raw.match(/^\{\r?\n([ \t]+)"/)||[])[1]??'  ';
  let out=JSON.stringify(o,null,indent);
  if(raw.includes('\r\n'))out=out.replace(/\n/g,'\r\n');
  const last=raw.match(/\r?\n$/);
  return {state:action==='remove'?'off':'on',text:out+(last?last[0]:'')};
}

const CLIENTS=[
  {id:'claude',title:'Claude',restart:'Claude를 완전히 종료했다가 다시 실행',file:'claude_desktop_config.json',change:changeJson,home:o=>path.join(o.appData,'Claude')},
  {id:'codex',title:'ChatGPT · Codex',restart:'ChatGPT 또는 Codex를 다시 실행',file:'config.toml',change:changeToml,home:o=>o.codexHome||path.join(o.home,'.codex')},
];
const sleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
function readConfig(file){
  const st=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!st)return null;
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>8*1024*1024)throw Error('설정 파일 확인');
  const buf=fs.readFileSync(file);
  if(!Buffer.from(buf.toString('utf8')).equals(buf))throw Error('설정 인코딩 확인');
  return buf.toString('utf8');
}
module.exports=function connect({exe,script,dir,appData,home,codexHome}){
  const entry=()=>({command:exe,args:[script,dir],env:{ELECTRON_RUN_AS_NODE:'1'}});
  const roots={appData,home,codexHome};
  function look(c){
    const base=c.home(roots),st=fs.lstatSync(base,{throwIfNoEntry:false});
    if(!st)return {state:'none'};
    if(!st.isDirectory()||st.isSymbolicLink())throw Error('설정 폴더 확인');
    return {base,file:path.join(base,c.file)};
  }
  function status(){
    return CLIENTS.map(c=>{
      const row={id:c.id,title:c.title,restart:c.restart};
      try{
        const at=look(c);
        row.state=at.state||c.change(readConfig(at.file)??'',entry(),'status').state;
      }catch(e){row.state='error';row.error=e.message;}
      return row;
    });
  }
  function apply(id,action){
    const c=CLIENTS.find(v=>v.id===id);
    if(!c)throw Error('지원하지 않는 프로그램입니다.');
    const at=look(c);
    if(at.state)throw Error(c.title+' 설치 확인');
    // Claude 앱도 같은 파일에 제 설정을 쓴다. 그 사이에 바뀌었으면 새 내용으로 다시 한다.
    for(let turn=0;turn<4;turn++){
      const original=readConfig(at.file);
      const update=c.change(original??'',entry(),action);
      if(update.text===undefined)return update.state;
      const tmp=path.join(at.base,'pv-'+randomUUID()+'.tmp');
      try{
        fs.writeFileSync(tmp,update.text,{flag:'wx',flush:true,mode:0o600});
        if(readConfig(at.file)!==original){sleep(80);continue;}
        fs.renameSync(tmp,at.file);
        return update.state;
      }catch(e){
        if(!['EPERM','EBUSY','EACCES'].includes(e.code)||turn===3)throw Error(e.code?'설정 파일 사용 중 · 다시 시도':e.message);
        sleep(150);
      }finally{fs.rmSync(tmp,{force:true});}
    }
    throw Error('설정 파일이 계속 바뀌는 중 · 다시 시도');
  }
  return {status,connect:id=>apply(id,'install'),disconnect:id=>apply(id,'remove')};
};
Object.assign(module.exports,{changeToml,changeJson,serverName:name});
// 프로그램을 지울 때(build/installer.nsh): 이 설치본을 가리키는 등록만 뺀다
if(require.main===module&&process.argv[2]==='remove'){
  const c=module.exports({exe:process.execPath,script:path.join(__dirname,'..','pv-mcp.cjs'),dir:path.join(process.env.APPDATA,'PV 원가견적기','Exchange'),
    appData:process.env.APPDATA,home:require('node:os').homedir(),codexHome:process.env.CODEX_HOME||''});
  for(const row of c.status())if(row.state==='on')try{c.disconnect(row.id);}catch(e){process.exitCode=3;}
}
