import test from "node:test";
import assert from "node:assert/strict";
import { File } from "node:buffer";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const dir = new URL("../../src/chatpost/bili_extension/",import.meta.url);
const source = f => readFileSync(new URL(f,dir),"utf8");
const addr = "https://member.bilibili.com/platform/upload/video/frame";
const runtime = extras => {
  const env=vm.createContext({URL,File,crypto:webcrypto,Event,...extras});
  vm.runInContext(source("core.js"),env);
  return env.ChatPostBili;
};
const api = runtime();
const hash = b=>createHash("sha256").update(b).digest("hex");
const chunk = 4194304;
const video = Buffer.from("0000ftypmp42");
const cover = Buffer.from([255,216,255,255]);
function meta(name,b) {
  const chunks=[];
  for(let i=0; i<b.length; i+=chunk) chunks.push(hash(b.subarray(i,i+chunk)));
  return {name,size:b.length,sha256:hash(b),chunks,chunk_size:chunk};
}
function packet(bytes=video) {
  return {schema:"chatpost.bilibili.video.v1",title:"集名",description:"甲\n乙",
    category:"动画",tags:["动画","幕后"],ai:true,collection:"",notify:"keep",
    files:{video:meta("video.mp4",bytes),cover:meta("cover.jpg",cover)}};
}
function local(path,data) {
  const f=new File([data],path.split("/").at(-1));
  Object.defineProperty(f,"webkitRelativePath",{value:"folder/"+path});
  return f;
}
const files = (p,v=video) => [local("post.json",JSON.stringify(p)),local("video.mp4",v),local("cover.jpg",cover)];
const signal = new AbortController().signal;

test("minimal click-only manifest and exact new form scope",()=>{
  const manifest=JSON.parse(source("manifest.json"));
  assert.deepEqual(manifest.permissions,["activeTab","scripting"]);
  assert.equal(manifest.manifest_version,3);
  for(const key of ["host_permissions","content_scripts","web_accessible_resources"]) assert.ok(!(key in manifest));
  for(const name of ["core.js","worker.js","assistant.js"]) {
    assert.doesNotMatch(source(name),/\bfetch\s*\(|\.cookie\b|XMLHttpRequest|innerHTML|chrome\.debugger|\.submit\(|requestSubmit\(/);
  }
  assert.ok(api.newForm(addr));
  assert.ok(api.newForm(addr+"?page_from=creative_home_top_upload"));
  for (const u of [addr+"?aid=1",addr+"?type=edit",addr+"?draftId=1",addr+"?type=draft",
      addr+"#edit",addr+"x",addr.replace("https:","http:"),addr.replace(".com/",".com.attacker/")]) {
    assert.equal(api.newForm(u),false);
  }
});

test("invalid metadata, paths, control characters and chunk declarations rejected",()=>{
  for(const overrides of [{title:"x".repeat(81)},{title:"注\u202e入"},{description:"x".repeat(2001)},
      {ai:1},{notify:"yes"},{tags:["Test","test"]},{tags:[]},{title:""},{extra:true},{category:""}])
    assert.throws(()=>api.validate({...packet(),...overrides}));
  for(const changes of [{name:"../video.mp4"},{name:"cover.jpg"},{size:2**35},{chunk_size:1},
      {chunks:[hash(video),hash(video)]},{sha256:hash(cover)}]){
    const p=packet();Object.assign(p.files.video,changes);assert.throws(()=>api.validate(p));
  }
});

test("only explicitly named files, no relative path or folder disclosure",async()=>{
  const p=packet();p.files.cover=null;
  const [post,v]=files(p);
  const extra={webkitRelativePath:"folder/private.txt",get size(){throw Error("not for the page")}};
  const out=await api.readPackage([post,v,extra,local("nested/video.mp4","wrong")],signal);
  assert.equal(out.video.name,"video.mp4");
  assert.equal(out.video.type,"video/mp4");
  assert.ok(!out.video.webkitRelativePath);
  assert.equal(await out.video.text(),video.toString());
  assert.deepEqual(Object.keys(out),["data","video"]);
  await assert.rejects(api.readPackage([post,v,v],signal));
  await assert.rejects(api.readPackage([post,local("nested/video.mp4",video)],signal));
  await assert.rejects(api.readPackage([local("post.json","{}"),v],signal));
  await assert.rejects(api.readPackage([local("post.json","{"),v],signal));
  await assert.rejects(api.readPackage([local("post.json","X".repeat(524289)),v],signal));
});

test("second-block corruption, missing cover, fake MP4 and cancellation rejected",async()=>{
  const bytes=Buffer.alloc(chunk+1);video.copy(bytes);
  const p=packet(bytes);
  await api.readPackage(files(p,bytes),signal);
  bytes[chunk]=17;
  await assert.rejects(api.readPackage(files(p,bytes),signal),/第 2 块/);
  await assert.rejects(api.readPackage(files(packet()).slice(0,2),signal));
  const fake=Buffer.from("plaintext");
  await assert.rejects(api.readPackage(files(packet(fake),fake),signal),/文件头/);
  await assert.rejects(api.readPackage(files(packet()),AbortSignal.abort()));
});

test("video-only handoff refuses ambiguous controls and occupied forms",async()=>{
  let events=0;
  const candidate=(width=303,multiple=true,accept="")=>({
    getClientRects:()=>[{}],getBoundingClientRect:()=>({width,height:30}),
    multiple,accept,files:[],dispatchEvent(e){assert.equal(e.type,"change");++events;}
  });
  const control=candidate(), fields=[candidate(0),control,candidate(303,false),candidate(303,true,"image/*")];
  const document={body:{innerText:"上传视频"},querySelectorAll:()=>fields};
  const url={href:addr};
  class Transfer {files=[];items={add:f=>this.files.push(f)};}
  const c=runtime({document,location:url,DataTransfer:Transfer,getComputedStyle:()=>({visibility:"visible"})});
  const {video:v}=await c.readPackage(files(packet()),signal);
  fields.push(candidate());
  assert.throws(()=>c.handoff(v));
  fields.pop();
  document.body.innerText+="\n更换视频";
  assert.throws(()=>c.handoff(v));
  document.body.innerText="上传视频";
  url.href=addr+"?type=draft";
  assert.throws(()=>c.handoff(v));
  url.href=addr;
  c.handoff(v);
  assert.deepEqual(control.files,[v]);
  assert.throws(()=>c.handoff(v));
  assert.equal(events,1);
});

test("only the actual handoff authorizes filling; stale sessions and replacements fail closed",async()=>{
  const p=await api.readPackage(files(packet()),signal);
  const clone=new File([video],"video.mp4");
  const preexisting=api.binding(signal);
  assert.equal(preexisting.matches(p),false);
  assert.equal(await preexisting.observe([clone]),false);
  assert.equal(preexisting.arm(p),false);
  const wrongFile=api.binding(signal);
  wrongFile.arm(p);
  assert.equal(await wrongFile.observe([clone],true),false);
  const sent=api.binding(signal);
  assert.ok(sent.arm(p));
  assert.ok(await sent.observe([p.video],true));
  assert.equal(sent.matches({...p}),false);
  assert.ok(sent.matches(p));
  assert.equal(await sent.observe([clone]),false);
  assert.equal(sent.matches(p),false);
  assert.equal(sent.arm(p),false);
  const next=api.binding(signal);
  next.arm(p);
  assert.equal(next.matches(p),false);
});

test("dragged bytes are verified using all chunks; invalidating mid-hash is final",async()=>{
  const bytes=Buffer.alloc(chunk+1);video.copy(bytes);
  const p=await api.readPackage(files(packet(bytes),bytes),signal);
  const first=api.binding(signal);
  first.arm(p);
  assert.ok(await first.observe([new File([bytes],"video.mp4")]));
  assert.ok(first.matches(p));
  const later=api.binding(signal);
  later.arm(p);
  const work=later.observe([new File([bytes],"video.mp4")]);
  later.revoke();
  assert.equal(await work,false);
  assert.equal(later.matches(p),false);
  bytes[chunk]=1;
  p.data.files.video.sha256=hash(bytes); // Even a matching whole-file field must not bypass a bad last chunk.
  const wrong=api.binding(signal);
  wrong.arm(p);
  assert.equal(await wrong.observe([new File([bytes],"video.mp4")]),false);
  assert.equal(wrong.matches(p),false);
  const multi=api.binding(signal);
  multi.arm(p);
  assert.equal(await multi.observe([p.video,p.video]),false);
});

test("a single completed attachment is required; the filename alone is insufficient",()=>{
  const single=["上传完成","video","上传完成","更换视频","添加分P"];
  assert.ok(api.matchesForm(single));
  for(const extra of ["更换视频","video.mp4","上传完成","上传中","P2","P10","共 2P","分P管理","上传失败"]){
    assert.equal(api.matchesForm([...single,extra]),false);
  }
  assert.equal(api.matchesForm(["video","上传完成"]),false);
});

test("AI selection requires one exact option in the declaration list",()=>{
  const menu={innerText:"内容无需标注 含AI生成内容 含虚构演绎内容"};
  const item={innerText:"含AI生成内容",getClientRects:()=>[{}],closest:q=>q==="a,button"?null:menu,querySelector:()=>null};
  const options=[item],field={getAttribute:()=>null};
  const api=runtime({document:{querySelectorAll:()=>options},getComputedStyle:()=>({visibility:"visible"})});
  assert.equal(api.aiOption(field),item);
  options.push({...item});
  assert.equal(api.aiOption(field),null);
  options.pop();
  item.innerText="不含AI生成内容";
  assert.equal(api.aiOption(field),null);
  item.innerText="含AI生成内容";menu.innerText="其他菜单";
  assert.equal(api.aiOption(field),null);
});
