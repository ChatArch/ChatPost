(() => {
  "use strict";
  const { newForm, check, readPackage, uploadControl, handoff, rows, defaultTitle,
    titleField, description, declaration, tags, tagField, only, binding, emptyForm, multiple, matchesForm, aiOption } = ChatPostBili;
  const page = location.href;
  if (!newForm(page) || window.top !== window) return;
  if (globalThis.chatPostClose) { globalThis.chatPostClose(); return; }

  // Keep the folder picker outside the document. Only the explicitly authorized
  // video is transferred to the site's input; all other local files stay private.
  const controller = new AbortController();
  const { signal } = controller;
  const host = document.createElement("div");
  host.style.cssText = "all:initial!important;position:fixed!important;top:20px!important;right:16px!important;z-index:2147483647!important";
  const root = host.attachShadow({mode:"closed"});
  function el(tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    root.append(node);
    return node;
  }
  el("style", `
    :host{color-scheme:light}section{font:14px/1.55 system-ui;color:#162c42;background:white;box-shadow:0 5px 30px #0b2d5f40;border:1px solid #bdcedf;border-radius:14px;padding:15px;width:min(348px,80vw);max-height:85vh;overflow:auto}
    strong{font-size:16px}button{font:inherit;margin:5px 6px 5px 0;background:#0a647e;color:white;padding:6px 10px;border:none;border-radius:6px;cursor:pointer}
    button:disabled{opacity:.52;cursor:default}button:first-of-type{float:right;margin:0;padding:1px 6px;background:#e9f0f6;color:inherit}
    p{margin:9px 0;white-space:pre-wrap;overflow-wrap:anywhere}details{margin:7px 0}summary{cursor:pointer}output{display:block;margin-top:8px;white-space:pre-wrap}
  `);
  const panel = el("section");
  function add(tag,text) {
    const node = el(tag,text);
    panel.append(node);
    return node;
  }
  function button(label, action) {
    const b = add("button",label);
    b.type = "button";
    b.onclick = e => { if (e.isTrusted) action(); };
    return b;
  }
  const close = globalThis.chatPostClose = () => {
    controller.abort(); host.remove(); delete globalThis.chatPostClose;
  };
  button("关闭", close);
  add("strong","ChatPost · B 站新投稿");
  add("p","请核对登录账号。本助手不会存草稿、定时或投稿。");
  const preview = add("p");
  const details = add("details");
  details.append(el("summary","展开简介"), el("p"));
  details.hidden = true;
  const choose = button("选择投稿包目录", select);
  const upload = button("确认上传 video.mp4", send);
  const fill = button("填写空白项", () => run(fillFields));
  const review = button("重新核对", () => run(report));
  const help = button("封面怎么传？", () => run(() => {
    status.textContent = pack.data.files.cover ?
      "请手动打开「封面制作」，点「上传封面」，选择 " + pack.data.files.cover.name +
      "。检查首页 4:3 和个人空间 16:9 的标题与裁切后，再点完成。" :
      "此包没有封面，请手动挑选视频帧或上传封面。";
  }));
  const status = add("output");
  document.body.append(host);
  const transfer = binding(signal);
  let pack, busy, ownEvent, source, writing;
  const unverified = "当前稿件与视频包未能核对，仅供查看。请新开投稿页并先选包。";
  if (globalThis.chatPostAttempted || !emptyForm()) transfer.revoke();

  function invalidate() {
    transfer.revoke();
    status.textContent = unverified;
    controls();
  }
  function fileEvent(e) {
    const files = e.type === "drop" ? e.dataTransfer?.files :
      e.target?.type === "file" ? e.target.files : null;
    if (!files || e === ownEvent) return;
    if (files.length && /^image\//.test(e.target.accept || "") &&
        [...files].every(f => f.type.startsWith("image/"))) return;
    if (!files.length && e.type === "drop") return;
    if (!e.isTrusted || !pack || !transfer.active() || busy) return invalidate();
    globalThis.chatPostAttempted = true;
    status.textContent = "正在核对实际选中的视频。";
    transfer.observe(files).then(ok => {
      if (!signal.aborted) {
        status.textContent = ok ? "视频分块一致，请等待上传完成再填写。" : unverified;
        controls();
      }
    });
    controls();
  }
  const watch = {capture:true, signal};
  window.addEventListener("change", fileEvent, watch);
  window.addEventListener("drop", fileEvent, watch);
  window.addEventListener("click", e => {
    if (["更换视频","添加分P"].includes(e.target?.innerText?.trim())) invalidate();
  }, watch);
  for (const name of ["pagehide","popstate","hashchange"]) window.addEventListener(name, close, watch);
  window.navigation?.addEventListener("navigate", close, watch);

  function sameVideo() {
    const labels = rows();
    if (multiple(labels) || (source?.files.length && source.files[0] !== pack.video)) invalidate();
    return transfer.matches(pack) && matchesForm(labels);
  }
  function guard() {
    check(!signal.aborted && host.isConnected && page === location.href && newForm(page),
      "页面已切换，请关闭并回到新投稿页。");
    if (writing) {
      check(sameVideo() && titleField() === writing, unverified);
      check(defaultTitle(writing.value) || writing.value === pack.data.title,
        "标题已修改，已停止填写。");
    }
  }
  function controls() {
    choose.disabled = busy || !!(pack && globalThis.chatPostAttempted);
    upload.disabled = busy || !pack || !transfer.active() || !uploadControl();
    fill.disabled = busy || !pack || !transfer.matches(pack);
    review.disabled = help.disabled = busy || !pack;
  }
  async function run(fn) {
    if (busy) return;
    busy = true;
    controls();
    try { guard(); await fn(); }
    catch (err) { status.textContent = err.message || "未完成，请核对页面。"; }
    finally { writing = null; busy = false; controls(); }
  }
  function select() {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.webkitdirectory = true;
    picker.onchange = () => run(async () => {
      pack = null; preview.textContent = ""; details.hidden = true;
      const p = await readPackage(picker.files,signal,(name,i,n) => {
        status.textContent = `正在核验 ${name}  ${i}/${n}`;
      });
      guard();
      const d = p.data;
      if (!emptyForm()) transfer.revoke();
      pack = p;
      preview.textContent = [d.title, d.category + " · " + d.tags.join(" / "),
        "video.mp4 · " + (p.video.size / 1048576).toFixed(1) + " MiB · 分块校验通过",
        "封面 " + (d.files.cover?.name || "未提供") + "　合集 " + (d.collection || "未指定"),
        d.ai ? "含 AI 生成内容" : "创作声明手动确认", d.notify === "off" ? "要求关闭更新推送，请手动核对" : "保留原推送选项"].join("\n");
      details.hidden = false;
      details.lastChild.textContent = d.description || "未提供简介";
      status.textContent = !transfer.arm(pack) ? unverified : uploadControl()
        ? "确认无误后点击上传。上传完成后再填写空白项。"
        : "无法定位上传框。请手动拖入包内 video.mp4，完成校验和上传后再填写。";
    });
    picker.click();
  }
  function send() {
    run(() => {
      check(transfer.active() && uploadControl(), "请核对已有上传，勿重复上传。");
      globalThis.chatPostAttempted = true;
      handoff(pack.video, (event, input) => {
        ownEvent = event; source = input;
        transfer.observe(input.files, true);
      });
      ownEvent = null;
      check(transfer.matches(pack), unverified);
      status.textContent = "已交给页面，请等待「上传完成」。如未成功，请检查已有文件，勿重复上传。";
    });
  }

  function readDescription(e) {
    // Empty Quill paragraphs contain a single <br>; don't count it twice.
    return [...e.children].map(x => x.textContent ? x.innerText : "").join("\n").trim() || e.innerText.trim();
  }
  function report() {
    const d = pack.data, notes = [];
    const desc = description(), ai = declaration(), actualTags = tags();
    if (!sameVideo()) notes.push(transfer.matches(pack) ? "请检查上传是否完成并确认只有一个视频" : unverified);
    if (titleField()?.value !== d.title) notes.push("标题");
    if (d.description && (!desc || readDescription(desc) !== d.description.replace(/\r\n?/g, "\n"))) notes.push("简介");
    if (actualTags.length !== d.tags.length || d.tags.some(t=>!actualTags.includes(t))) notes.push("标签");
    if (!d.ai || ai?.value !== "含AI生成内容") notes.push("创作声明");
    const push = only([...document.querySelectorAll("label")].filter(l=>l.innerText.trim()==="此稿件不生成更新推送"))
      ?.querySelector('input[type="checkbox"]');
    status.textContent = [
      notes.length ? "请手动检查 " + notes.join("、") : "视频上传完成，标题、简介、标签、声明已与页面核对。",
      "请核对封面、分区、合集和定时。" + (d.notify==="off" ? push?.checked ? "页面已勾选不生成更新推送。" : "尚未确认不生成更新推送，请手动勾选。" : ""),
      "请自行点「存草稿」，再到草稿箱核对。"
    ].join("\n");
  }
  function setInput(e,text) {
    guard();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,text);
    e.dispatchEvent(new Event("input",{bubbles:true}));
  }
  async function until(done) {
    for (let i=0;i<20;i++) {
      guard(); if (done()) return true;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    guard(); return done();
  }
  async function fillFields() {
    const d=pack.data, t=titleField(), desc=description();
    check(sameVideo() && t, "未核对到本包单个视频上传完成。请人工确认。");
    writing = t;
    guard();
    check(defaultTitle(t.value) || t.value === d.title, "当前标题不同，请手动核对稿件。不会覆盖。");
    if (t.value !== d.title) setInput(t,d.title);
    if (desc && d.description && !desc.textContent.trim() && !desc.querySelector("img,video,a,iframe,[contenteditable=false]")) {
      guard();
      desc.replaceChildren(...d.description.split(/\r\n?|\n/).map(text => {
        const p=document.createElement("p");
        if (text) p.textContent=text;
        else p.append(document.createElement("br"));
        return p;
      }));
      desc.dispatchEvent(new Event("input",{bubbles:true}));
    }
    for (const tag of d.tags) {
      const e=tagField(), before=tags();
      if (!e || e.form || e.value || before.some(x=>!d.tags.includes(x))) break;
      if (before.includes(tag)) continue;
      setInput(e,tag);
      for (const key of ["keydown","keyup"]) {
        guard();
        if (e.value!==tag || e!==tagField()) break;
        e.dispatchEvent(new KeyboardEvent(key,{key:"Enter",code:"Enter",keyCode:13,which:13,bubbles:true,cancelable:true}));
      }
      if (!await until(()=>tags().includes(tag))) break;
    }
    const ai=declaration();
    if (d.ai && ai && !ai.value) {
      guard(); ai.click();
      const option=()=>aiOption(ai);
      if (await until(option) && !ai.value && ai===declaration()) option().click();
    }
    if (d.ai) await until(()=>declaration()?.value==="含AI生成内容");
    report();
  }
  controls();
})();
