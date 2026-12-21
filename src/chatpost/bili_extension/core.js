// Shared by the action worker and its isolated, top-frame content script.
globalThis.ChatPostBili = (() => {
  "use strict";
  const chunkSize = 4 * 1024 ** 2;
  const validHash = h => typeof h === "string" && /^[a-f0-9]{64}$/.test(h);
  const queryKeys = new Set(["from", "page_from", "spm_id_from"]);
  function newForm(url) {
    try {
      const u = new URL(url);
      return u.origin === "https://member.bilibili.com" && !u.username && !u.password &&
        u.pathname === "/platform/upload/video/frame" && !u.hash &&
        [...u.searchParams.keys()].every(k => queryKeys.has(k));
    } catch { return false; }
  }

  function check(condition, reason) {
    if (!condition) throw new Error(reason);
  }
  function validate(packet) {
    const valid = (s, max, min = 0) => typeof s === "string" && s === s.trim() &&
      [...s].length >= min && [...s].length <= max;
    check(packet?.schema === "chatpost.bilibili.video.v1" && Object.keys(packet).length === 9,
      "只支持 ChatPost 的 B 站视频包 v1");
    const { title, description, category, collection, tags, ai, notify } = packet;
    check(valid(title, 80, 1) && valid(description, 2000) && valid(category, 40, 1) &&
      valid(collection, 80) && typeof ai === "boolean" && ["keep", "off"].includes(notify),
      "请检查视频包中的标题、简介、分区、合集、创作声明和推送选项");
    check(Array.isArray(tags) && tags.length >= 1 && tags.length <= 10 &&
      tags.every(t => valid(t, 20, 1)) &&
      new Set(tags.map(t => t.toLowerCase())).size === tags.length, "标签无效或重复");
    check([title,category,collection,...tags].every(s => !/[\r\n\t]/.test(s)) &&
      !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\p{Cf}\p{Cs}]/u.test(
        [title,category,collection,...tags,description].join("")), "文案含不可见控制符");
    const files = packet.files;
    check(files && Object.keys(files).length === 2, "不支持其他文件字段");
    for (const kind of ["video", "cover"]) {
      const m = files?.[kind];
      if (kind === "cover" && m === null) continue;
      const names = kind === "video" ? ["video.mp4"] : ["cover.jpg", "cover.png"];
      const limit = kind === "video" ? 16 * 1024 ** 3 : 10 * 1024 ** 2;
      check(m && Object.keys(m).length === 5 && names.includes(m.name) && Number.isSafeInteger(m.size) && m.size > 0 &&
        m.size <= limit && validHash(m.sha256) && m.chunk_size === chunkSize &&
        Array.isArray(m.chunks) && m.chunks.length === Math.ceil(m.size / chunkSize) &&
        m.chunks.every(validHash) && (m.chunks.length !== 1 || m.chunks[0] === m.sha256),
        "请检查视频包的文件名、大小和分块校验信息");
    }
    return packet;
  }

  // Read only direct children of the selected folder. Never attach the folder input
  // to the document or hand its FileList/relative paths to the page.
  async function readPackage(files, signal, progress = () => {}) {
    const entries = new Map();
    let root;
    for (const f of files) {
      const [dir, name, extra] = f.webkitRelativePath.split("/");
      if (extra !== undefined || !["post.json","video.mp4","cover.jpg","cover.png"].includes(name)) continue;
      root ??= dir;
      check(dir && dir === root && name === f.name && !entries.has(name), "请选择一个独立的投稿包目录");
      entries.set(name, f);
    }
    const post = entries.get("post.json");
    check(post && post.size <= 512 * 1024, "目录中缺少 post.json 或文件过大");
    let parsed;
    try { parsed = JSON.parse(await post.text()); }
    catch { throw new Error("无法解析 post.json"); }
    const data = validate(parsed);
    for (const m of [data.files.video, data.files.cover].filter(Boolean)) {
      const f = entries.get(m.name);
      await verifyFile(f, m, signal, progress);
    }
    signal.throwIfAborted();
    const video = new File([entries.get("video.mp4")], "video.mp4", {type: "video/mp4"});
    return { data, video };
  }

  async function verifyFile(f, m, signal, progress = () => {}) {
    check(f?.name === m.name, "文件名与选包不符");
    check(f?.size === m.size, m.name + " 缺失或大小不符");
    // WebCrypto is not incremental. Match every 4 MiB block against the CLI list.
    for (let i = 0; i < m.chunks.length; ++i) {
      signal.throwIfAborted();
      const buf = await f.slice(i * chunkSize, (i + 1) * chunkSize).arrayBuffer();
      if (!i) {
        const header = String.fromCharCode(...new Uint8Array(buf).subarray(0,8));
        check(m.name === "video.mp4" ? header.slice(4) === "ftyp" :
          m.name === "cover.jpg" ? header.startsWith("\xff\xd8\xff") :
          header === "\x89PNG\r\n\x1a\n", "文件头与类型不符");
      }
      const raw = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
      const hash = Array.from(raw, n => n.toString(16).padStart(2, "0")).join("");
      check(hash === m.chunks[i], m.name + " 第 " + (i + 1) + " 块校验失败");
      if (i % 5 === 0 || i + 1 === m.chunks.length) progress(m.name, i + 1, m.chunks.length);
    }
    signal.throwIfAborted();
  }

  // A completed upload may have the same generic file name as every other
  // package. Only a single, observed transfer may authorize filling the form.
  function binding(signal) {
    let selected, verified, started = false, invalid = false;
    const revoke = () => { invalid = true; verified = null; };
    return {
      revoke,
      arm(pack) {
        if (started || invalid || signal.aborted) return false;
        selected = pack;
        return true;
      },
      active: () => !invalid && !started && !signal.aborted && !!selected,
      matches: pack => !!verified && !invalid && !signal.aborted && selected === pack,
      async observe(files, initiated = false) {
        if (invalid || !selected || started || signal.aborted || files.length !== 1) {
          revoke(); return false;
        }
        started = true;
        const file = files[0];
        try {
          if (initiated) check(file === selected.video, "视频交接不一致");
          else await verifyFile(file, selected.data.files.video, signal);
          if (invalid || signal.aborted) return false;
          verified = file;
          return true;
        } catch { revoke(); return false; }
      }
    };
  }

  const visible = e => !!(e && !e.disabled && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden");
  const only = items => items.length === 1 ? items[0] : null;
  const find = selector => only([...document.querySelectorAll(selector)].filter(visible));
  const titleField = () => find('input[placeholder="请输入稿件标题"]');
  const declaration = () => find('input[placeholder="请选择符合您视频内容的创作声明"]');
  const description = () => find('.ql-editor[contenteditable="true"]');
  const tagField = () => find('input[placeholder="按回车键Enter创建标签"]');
  const tags = () => [...document.querySelectorAll("p.label-item-v2-content")].map(e => e.textContent.trim());
  const rows = () => document.body.innerText.split(/\r?\n/).map(s => s.trim());
  const defaultTitle = t => ["","video.mp4","video"].includes(t);
  function emptyForm() {
    const labels = rows();
    return newForm(location.href) && !labels.some(t => /^(更换视频|添加分P|上传中|上传完成|存草稿)/.test(t)) &&
      labels.some(t => t === "上传视频" || t.includes("点击上传或将视频拖拽"));
  }
  function multiple(labels) {
    return labels.filter(t => t === "更换视频").length > 1 ||
      labels.filter(t => /^video(\.mp4)?$/i.test(t)).length > 1 ||
      labels.filter(t => t === "上传完成").length > 2 ||
      labels.some(t => /^(?:P\s*0*(?:[2-9]|[1-9]\d+)\b|第\s*(?:[2-9]|[1-9]\d+)\s*P)|(?:[2-9]|[1-9]\d+)\s*(?:个分)?P|分P管理/i.test(t));
  }
  function matchesForm(labels) {
    return !multiple(labels) && labels.includes("上传完成") && labels.includes("更换视频") &&
      labels.some(t => /^video(\.mp4)?$/i.test(t)) && !labels.some(t => /上传失败|上传中/.test(t));
  }
  function uploadControl() {
    if (!emptyForm()) return null;
    const candidates = [...document.querySelectorAll('input[type=file]')].filter(e =>
      visible(e) && e.multiple && !e.webkitdirectory && e.files?.length === 0 &&
      e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0 &&
      (!e.accept || /video\/|\.mp4\b/i.test(e.accept)));
    return only(candidates);
  }
  function handoff(video, beforeChange = () => {}) {
    check(video instanceof File && video.name === "video.mp4" && !video.webkitRelativePath, "视频未校验");
    const input = uploadControl();
    check(input, "无法唯一确认视频上传框，请手动拖入 video.mp4");
    const list = new DataTransfer();
    list.items.add(video);
    input.files = list.files;
    const event = new Event("change", {bubbles: true});
    beforeChange(event, input);
    input.dispatchEvent(event);
  }

  function aiOption(field) {
    const el = only([...document.querySelectorAll('li,[role="option"],.bcc-option')]
      .filter(e => visible(e) && e.innerText.trim() === "含AI生成内容"));
    if (!el || el.closest('a,button') || el.querySelector('a,button')) return null;
    const menu = el.closest('ul,ol,[role=listbox],.bcc-select-list,.bcc-select-dropdown');
    if (!menu) return null;
    const owns = field.getAttribute("aria-controls") || field.getAttribute("aria-owns");
    if (owns) return document.getElementById(owns)?.contains(el) ? el : null;
    return menu.innerText.includes("内容无需标注") && menu.innerText.includes("含虚构演绎内容") ? el : null;
  }

  return { newForm, validate, readPackage, binding, emptyForm, multiple, matchesForm, aiOption,
    uploadControl, handoff, only, check,
    titleField, declaration, description, tagField, tags, rows, defaultTitle };
})();
