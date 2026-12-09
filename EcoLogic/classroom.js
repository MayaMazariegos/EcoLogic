/* EcoLogic Classroom Mode (Supabase). Loaded AFTER the supabase-js CDN tag and the game script.
   Students: join with a code, play the game their teacher designed, submit ideas, read feedback, revise.
   Teachers: create classes, see ONLY their own classes, review ideas live, give feedback, add ideas to the game.
   Single-player never calls anything in this file. */
(function(){
  "use strict";
  const SUPABASE_URL = "https://owswhvfmrjctjkrhmhhl.supabase.co";
  const SUPABASE_KEY = "sb_publishable_kZycLol8xA9VJHGHtrG7ig_vI-Cw_cx";
  const MAX_REVISIONS = 3;          // must match the limit in migration_revisions.sql
  const POLL_MS = 5000;             // teacher dashboard refresh

  const STATS = ["health","happiness","environment","gdp"];
  const NAMES = { health:"Health", happiness:"Happiness", environment:"Environment", gdp:"GDP" };
  const ICON = { health:"heart", happiness:"smiley", environment:"leaf", gdp:"coin" };
  const ARROW = { up:"▲", down:"▼", same:"●" };
  const WORD = { up:"go up", down:"go down", same:"stay about the same" };
  const LS = "ecologic-class";
  const SEEN = "ecologic-class-seen";
  const NOTIFIED = "ecologic-class-notified";
  let notified = new Set(); try{ notified = new Set(JSON.parse(localStorage.getItem(NOTIFIED)) || []); }catch(e){}
  let sb = null;
  try{ sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY); }catch(e){ console.error("Supabase not ready", e); }
  let student = null; try{ student = JSON.parse(localStorage.getItem(LS)); }catch(e){}
  const T = { cls:null, tab:"todo", subs:[], opts:[], timer:null, uid:null, email:"", known:null, fresh:new Set(), warn:"" };
  const pendingSave = {};
  const mineBtns = [];
  let newCount = 0;
  const bridge = ()=> window.EcoBridge;
  // three simple tabs instead of five
  const TABS = [
    ["todo", "To review", x=> x.status === "pending"],
    ["back", "Sent back", x=> x.status === "needs_revision"],
    ["done", "Finished", x=> x.status === "approved" || x.status === "not_selected"]
  ];

  /* ---------------- tiny helpers ---------------- */
  function h(tag, props, ...kids){
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(([k,v])=>{
      if(k === "class") e.className = v;
      else if(k === "html") e.innerHTML = v;
      else if(k.slice(0,2) === "on") e.addEventListener(k.slice(2), v);
      else e[k] = v;
    });
    kids.flat(Infinity).forEach(c=>{ if(c == null || c === false) return; e.append(c.nodeType ? c : document.createTextNode(c)); });
    return e;
  }
  function toast(msg){ const t = h("div", { class:"cls-toast" }, msg); document.body.append(t); setTimeout(()=> t.remove(), 4500); }
  const notifBox = h("div", { id:"cls-notifs" });
  document.body.append(notifBox);
  function notify(title, body, onClick){
    const n = h("div", { class:"cls-notif", role:"status" }, h("b", {}, title), body && h("span", {}, body));
    const gone = ()=>{ n.classList.add("out"); setTimeout(()=> n.remove(), 300); };
    n.addEventListener("click", ()=>{ gone(); if(onClick) onClick(); });
    n.append(h("button", { class:"x", "aria-label":"Dismiss", onclick:e=>{ e.stopPropagation(); gone(); } }, "×"));
    notifBox.append(n);
    while(notifBox.children.length > 3) notifBox.firstChild.remove();
    setTimeout(()=>{ if(n.isConnected) gone(); }, 9000);
  }
  function saveStudent(){ try{ localStorage.setItem(LS, JSON.stringify(student)); }catch(e){} }
  function px(name, size){ const b = bridge(); return b ? b.pixelSVG(name, { size:size || 24 }) : ""; }
  function assignLabel(city, zone){
    const B = bridge(), C = B && B.CITIES[city];
    if(!C) return "";
    return C.name + ", " + C.state + " / " + (C.zones[zone] ? C.zones[zone].name : zone);
  }
  const statusText = s => ({ pending:"Needs review", needs_revision:"Sent back", approved:"Approved", not_selected:"Not selected" }[s] || s);
  function timeAgo(iso){
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if(m < 1) return "just now"; if(m < 60) return m + " min ago"; if(m < 1440) return Math.round(m/60) + " hr ago";
    return new Date(iso).toLocaleDateString();
  }
  function copyText(text, done){
    const fb = ()=>{ const t = h("textarea", {}); t.value = text; t.style.cssText = "position:fixed;opacity:0"; document.body.append(t); t.select(); try{ document.execCommand("copy"); }catch(e){} t.remove(); done(); };
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fb); else fb();
  }
  const sign = d => d >= 3 ? "up" : d <= -3 ? "down" : "same";

  /* ---------------- class lookup (students use RPCs when they exist) ---------------- */
  const noFn = e => e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message || ""));
  async function classByCode(code){
    let r = await sb.rpc("class_by_code", { p_code: code });
    if(!r.error) return r.data || null;
    if(!noFn(r.error)) throw r.error;
    r = await sb.from("classes").select("id,name,code,city,zone,scenario_ids").eq("code", code).maybeSingle();
    if(r.error) throw r.error; return r.data;
  }
  async function classById(id){
    let r = await sb.rpc("class_by_id", { p_id: id });
    if(!r.error) return r.data || null;
    if(!noFn(r.error)) return null;
    r = await sb.from("classes").select("city,zone,scenario_ids").eq("id", id).maybeSingle();
    return r.error ? null : r.data;
  }

  /* ---------------- styles + shell ---------------- */
  const FONT = "'Atkinson Hyperlegible','Segoe UI',system-ui,sans-serif";
  document.head.append(h("style", {}, `
  #cls-overlay{position:fixed;inset:0;z-index:90;background:#1a120c;display:none;overflow-y:auto}
  #cls-overlay.on{display:block}
  #cls-box{max-width:880px;min-height:100%;margin:0 auto;background:#f4e9cf;border-left:4px solid #2b1d14;border-right:4px solid #2b1d14;padding:28px 34px 60px;color:#2b1d14;font-family:${FONT};font-size:19px;line-height:1.45}
  #cls-box *{box-sizing:border-box}
  #cls-box h1,#cls-box h2,#cls-box h3{font-family:${FONT};margin:0;line-height:1.2}
  .cls-top{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:20px;flex-wrap:wrap}
  .cls-h1{font-size:32px;font-weight:700}
  .cls-h2{font-size:22px;font-weight:700}
  .cls-lead{font-size:20px;margin:0 0 22px;color:#4a3626}
  .cls-hint{font-size:17px;color:#6b5238;margin:4px 0 0}
  .cls-err{color:#a02a1c;font-size:18px;font-weight:700;margin:12px 0 0}
  .cls-label{display:block;font-size:17px;font-weight:700;margin:20px 0 6px}
  #cls-box .btn{font-size:17px;padding:10px 16px;line-height:1.2}
  #cls-box .btn.primary{font-size:19px;padding:13px 22px}
  #cls-box input[type=text],#cls-box input[type=email],#cls-box input[type=password],#cls-box input[type=number],#cls-box select,#cls-box textarea{
    width:100%;font:19px/1.35 ${FONT};padding:11px 13px;border:3px solid #2b1d14;background:#fff;color:#2b1d14}
  #cls-box textarea{resize:vertical;min-height:96px}
  #cls-box input:focus,#cls-box textarea:focus,#cls-box select:focus{outline:none;border-color:#e2762f;box-shadow:0 0 0 3px rgba(226,118,47,.3)}
  .cls-code-in{font:700 30px ${FONT} !important;letter-spacing:8px;text-transform:uppercase;text-align:center}
  .cls-row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
  .cls-actions{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-top:26px}
  .cls-card{background:#fff;border:3px solid #2b1d14;padding:20px 22px;margin-top:18px}

  /* options: ALWAYS brown. Orange only on hover / when picked. */
  .cls-opt{font:inherit;color:#f4e9cf;background:#6b4a30;border:3px solid #2b1d14;cursor:pointer;text-align:left;display:block;width:100%;transition:background .1s}
  .cls-opt:hover,.cls-opt:focus-visible{background:#e2762f;color:#fff;outline:none}
  .cls-opt.on{background:#e2762f;color:#fff;box-shadow:inset 0 0 0 3px #fff}
  .cls-opt .t{font-weight:700;font-size:20px;display:block}
  .cls-opt .s{font-size:17px;display:block;margin-top:3px;opacity:.95}
  .cls-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}
  .cls-grid.two{grid-template-columns:repeat(auto-fit,minmax(250px,1fr))}
  .cls-big{padding:26px 24px;display:flex;flex-direction:column;align-items:flex-start;gap:14px}
  .cls-big svg{width:72px;height:auto}
  .cls-big .t{font-size:26px}
  .cls-big .s{font-size:18px}
  .cls-cityopt{padding:0}
  .cls-cityopt .cc-banner{display:block;height:86px;border-bottom:3px solid #2b1d14;overflow:hidden;background:#bfe6f5}
  .cls-cityopt .cc-banner svg{width:100%;height:100%;display:block}
  .cls-cityopt .cc-pad{display:block;padding:12px 14px 14px}
  .cls-zoneopt{padding:14px 16px;display:flex;gap:12px;align-items:flex-start}
  .cls-pick{display:flex;align-items:center;gap:14px;padding:11px 14px;margin:0 0 8px;font-size:19px;line-height:1.25}
  .cls-pick input{position:absolute;opacity:0;pointer-events:none}
  .cls-pick .box{flex:0 0 auto;width:24px;height:24px;border:3px solid #f4e9cf;background:transparent;display:inline-flex;align-items:center;justify-content:center;font-size:17px;line-height:1;font-weight:700}
  .cls-pick.on .box{background:#fff;color:#e2762f;border-color:#fff}
  .cls-pick.on .box::after{content:"✓"}

  /* numbered steps */
  .cls-step{background:#fff;border:3px solid #2b1d14;padding:20px 22px 22px;margin-top:20px}
  .cls-step.dim{opacity:.5}
  .cls-step-h{display:flex;align-items:center;gap:12px;margin-bottom:6px}
  .cls-num{flex:0 0 auto;width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;background:#2b1d14;color:#f4e9cf;font-weight:700;font-size:20px}
  .cls-step-sub{font-size:18px;color:#6b5238;margin:0 0 14px}
  .cls-count{margin-left:auto;font-weight:700;font-size:16px;background:#2b1d14;color:#f4e9cf;padding:5px 10px}

  /* dashboard */
  .cls-who{font-size:17px;color:#6b5238;margin:-10px 0 14px}
  .cls-classbar{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 6px}
  .cls-classbar .cls-opt{width:auto;padding:9px 16px;font-weight:700;font-size:18px}
  .cls-codebox{display:flex;align-items:center;gap:20px;flex-wrap:wrap;background:#fff;border:3px solid #2b1d14;padding:16px 20px;margin-top:16px}
  .cls-code{display:inline-block;font-weight:700;font-size:38px;letter-spacing:7px;line-height:1;background:#fff2b8;border:3px solid #b8901a;padding:10px 16px}
  .cls-live{font-size:16px;color:#6b5238;display:flex;align-items:center;gap:8px;margin:26px 0 10px}
  .cls-dot{width:11px;height:11px;border-radius:50%;background:#4a9d5f;animation:clsPulse 1.6s infinite}
  @keyframes clsPulse{50%{opacity:.3}}
  .cls-tabs{display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 4px}
  .cls-tabs .cls-opt{width:auto;padding:10px 18px;font-weight:700;font-size:19px}
  .cls-tabs .n{display:inline-block;min-width:26px;text-align:center;background:#f4e9cf;color:#2b1d14;padding:1px 7px;margin-left:8px;font-size:16px}
  .cls-group{font-size:21px;font-weight:700;margin:30px 0 10px;padding-bottom:6px;border-bottom:4px solid #2b1d14}
  .cls-group span{font-weight:400;color:#6b5238;font-size:17px;margin-left:8px}
  .cls-idea{display:flex;gap:16px;align-items:center;background:#fff;border:3px solid #2b1d14;padding:14px 16px;margin:0 0 10px}
  .cls-idea.new{border-color:#e2762f;box-shadow:0 0 0 3px #ffd84a}
  .cls-idea .who{flex:0 0 150px;min-width:0}
  .cls-idea .who b{display:block;font-size:20px;overflow-wrap:anywhere}
  .cls-idea .who small{font-size:15px;color:#6b5238}
  .cls-idea .txt{flex:1;font-size:19px;min-width:0;overflow-wrap:anywhere}
  .cls-idea .go{flex:0 0 auto;display:flex;flex-direction:column;gap:6px;align-items:flex-end}
  .cls-badge{display:inline-block;font-size:14px;font-weight:700;padding:3px 8px;border:2px solid #2b1d14;background:#e6ddc4;margin-top:4px}
  .cls-badge.ok{background:#cfe9c8}.cls-badge.no{background:#f0c9c2}.cls-badge.wait{background:#ffd9a8}.cls-badge.new{background:#e2762f;color:#fff}
  .cls-empty{background:#fff;border:3px dashed #8a6a45;padding:30px;text-align:center;font-size:20px;color:#6b5238;margin-top:12px}
  .cls-warn{background:#f6c5b8;border:3px solid #a02a1c;padding:12px 16px;margin:12px 0;font-size:18px}
  .cls-banner{background:#fff2b8;border:3px solid #b8901a;padding:14px 18px;margin:0 0 20px;font-size:19px}
  .cls-toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:99;background:#2b1d14;color:#f4e9cf;font:700 18px ${FONT};padding:12px 20px;border:3px solid #e2762f;max-width:92vw}

  #cls-notifs{position:fixed;top:66px;right:14px;z-index:130;display:flex;flex-direction:column;gap:10px;width:min(340px,92vw);pointer-events:none}
  .cls-notif{pointer-events:auto;cursor:pointer;background:#f4e9cf;color:#2b1d14;border:3px solid #2b1d14;border-left:10px solid #e2762f;box-shadow:4px 4px 0 rgba(0,0,0,.4);padding:10px 34px 10px 14px;position:relative;font-family:${FONT};animation:clsNotifIn .3s ease}
  .cls-notif:hover{background:#ffe3c2}
  .cls-notif b{display:block;font-size:18px;line-height:1.2}
  .cls-notif span{display:block;font-size:16px;margin-top:2px;color:#4a3626}
  .cls-notif .x{position:absolute;top:4px;right:6px;font:700 20px/1 ${FONT};color:#6b5238;background:none;border:0;cursor:pointer;padding:2px 6px}
  .cls-notif.out{opacity:0;transform:translateX(30px);transition:all .3s ease}
  @keyframes clsNotifIn{from{opacity:0;transform:translateX(40px)}to{opacity:1;transform:none}}
  /* review page */
  .cls-crumb{font-size:17px;color:#6b5238;margin:0 0 4px}
  .cls-quote{font-size:25px;line-height:1.35;background:#fff;border-left:10px solid #e2762f;padding:16px 20px;margin:10px 0 0}
  .cls-older{margin-top:12px;font-size:17px;color:#4a3626}
  .cls-older div{border-left:4px solid #bbb;padding:2px 10px;margin:5px 0}
  .cls-guess{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-top:10px}
  .cls-guess div{border:3px solid #2b1d14;padding:10px 12px;background:#fffdf4;font-size:17px}
  .cls-guess b{display:flex;align-items:center;gap:8px;font-size:18px}
  .cls-guess .ar{font-size:26px;font-weight:700;display:block;margin-top:2px}
  .cls-outcomes{display:grid;gap:10px;margin-top:12px}
  .cls-outcomes .cls-opt{padding:14px 18px}
  .cls-form{margin-top:6px}
  .cls-form .cls-card{margin-top:16px}
  .cls-effects{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .cls-eff{border:3px solid #2b1d14;padding:12px 14px;background:#fffdf4}
  .cls-eff .nm{display:flex;align-items:center;gap:8px;font-weight:700;font-size:19px}
  .cls-eff .g{font-size:16px;color:#6b5238;margin:3px 0 8px}
  .cls-eff .tag{font-weight:700;font-size:16px;min-height:22px;margin-top:6px}
  .cls-eff .tag.ok{color:#2c6b2c}.cls-eff .tag.no{color:#a02a1c}
  .cls-save{margin-top:26px;padding-top:20px;border-top:4px solid #2b1d14}
  @media (max-width:640px){
    #cls-box{padding:18px 14px 50px;border:0}
    .cls-idea{flex-wrap:wrap}.cls-idea .who{flex-basis:100%}.cls-effects{grid-template-columns:1fr}
  }
  `));
  const overlay = h("div", { id:"cls-overlay" }, h("div", { id:"cls-box" }));
  const box = overlay.firstChild;
  document.body.append(overlay);
  function open(){ overlay.classList.add("on"); }
  function close(){ overlay.classList.remove("on"); clearInterval(T.timer); }
  function show(...els){
    clearInterval(T.timer);
    box.replaceChildren(...els.flat(Infinity).filter(e => e != null && e !== false));
    open(); overlay.scrollTop = 0;
  }
  const closeBtn = ()=> h("button", { class:"btn", onclick:close }, "Close");
  const topBar = (title, ...btns)=> h("div", { class:"cls-top" }, h("h1", { class:"cls-h1" }, title), h("div", { class:"cls-row" }, btns));
  const backBtn = (fn, label)=> h("button", { class:"btn", onclick:fn }, label || "Back");

  /* ---------------- student buttons (title screen, in-game, end screen) ---------------- */
  function seenSet(){ try{ return new Set(JSON.parse(localStorage.getItem(SEEN)) || []); }catch(e){ return new Set(); } }
  function rowKey(r){ return (r.id || (r.created_at + "|" + r.scenario_title)) + "|" + (r.revision_count || 0); }
  function paintMine(){
    mineBtns.forEach(b=>{
      b.style.display = student ? "" : "none";
      b.textContent = "My Ideas" + (newCount ? " (" + newCount + " new)" : "");
    });
  }
  function mkMine(cls){
    const b = h("button", { class:cls, title:"See your ideas and your teacher's feedback", onclick:viewMine });
    mineBtns.push(b); paintMine(); return b;
  }
  async function refreshNew(){
    if(!sb || !student){ newCount = 0; paintMine(); refreshTitle(); return; }
    const { data, error } = await sb.rpc("get_my_submissions", { p_key: student.key });
    if(error) return;
    const seen = seenSet();
    const unseen = (data || []).filter(r=> r.status !== "pending" && !seen.has(rowKey(r)));
    newCount = unseen.length;
    const fresh = unseen.filter(r=> !notified.has(rowKey(r)));
    if(fresh.length){
      fresh.forEach(r=> notified.add(rowKey(r)));
      try{ localStorage.setItem(NOTIFIED, JSON.stringify([...notified])); }catch(e){}
      const rev = fresh.filter(r=> r.status === "needs_revision").length;
      notify(fresh.length === 1 ? (rev ? "Your teacher asked for a revision" : "Your teacher reviewed your idea") : fresh.length + " new pieces of feedback",
        fresh.length === 1 ? fresh[0].scenario_title : "Tap to read your feedback", viewMine);
    }
    paintMine(); refreshTitle();
  }
  async function refreshAssignment(){
    if(!sb || !student) return;
    const data = await classById(student.classId);
    if(data){
      student.city = data.city || null; student.zone = data.zone || null; student.scenarioIds = data.scenario_ids || null;
      saveStudent(); refreshTitle();
    }
  }
  function getAssignment(){
    if(student && student.city && student.zone && Array.isArray(student.scenarioIds) && student.scenarioIds.length)
      return { city:student.city, zone:student.zone, scenarioIds:student.scenarioIds.slice() };
    return null;
  }
  function leave(){
    const B = bridge(); if(!B) return;
    B.showConfirm("Leave this class and go to the main menu? Your class game will end.", ()=>{
      student = null; newCount = 0; try{ localStorage.removeItem(LS); }catch(e){}
      paintMine(); refreshTitle(); B.afterLeave();
    });
  }
  function playClass(){ const B = bridge(); if(B){ close(); B.startClass(); } }

  let titleEl = null;
  function refreshTitle(){
    if(!titleEl) return;
    if(!student){ titleEl.replaceChildren(); return; }
    const a = getAssignment();
    titleEl.replaceChildren(h("div", { class:"class-chip" },
      h("div", { class:"cc-name" }, "Your class: " + student.className),
      h("div", { class:"cc-line" }, "Playing as " + student.name + (a ? ". Game: " + assignLabel(a.city, a.zone) : ". Waiting for your teacher to set up a game.")),
      h("div", { class:"cc-row" },
        a && h("button", { class:"btn primary", onclick:playClass }, "Play class game"),
        mkMine("btn"),
        h("button", { class:"btn", onclick:leave }, "Leave class"))));
  }
  function mountWhenReady(sel, fn){
    const el = document.querySelector(sel);
    if(!el) return setTimeout(()=> mountWhenReady(sel, fn), 100);
    fn(el);
  }
  mountWhenReady("#title-class", el=>{ titleEl = el; refreshTitle(); });
  mountWhenReady("#cls-game-controls", el=>{
    el.append(mkMine("icon-btn"), h("button", { class:"icon-btn", title:"Leave class", onclick:leave }, "Leave class"));
  });
  mountWhenReady("#cls-end-controls", el=>{
    el.append(mkMine("btn"), h("button", { class:"btn", onclick:leave }, "Leave class"));
  });

  /* ---------------- hub: student or teacher? ---------------- */
  function viewHub(){
    const a = getAssignment();
    show(
      topBar("Classroom Mode", closeBtn()),
      h("p", { class:"cls-lead" }, "Are you a student or a teacher?"),
      !sb && h("div", { class:"cls-warn" }, "The classroom service isn't connected. Check your internet connection and reload the page."),
      student && h("div", { class:"cls-banner" },
        h("b", {}, "You're in " + student.className + ". "), a ? "Your teacher chose " + assignLabel(a.city, a.zone) + "." : "Your teacher hasn't set up a game yet.",
        h("div", { class:"cls-row", style:"margin-top:12px" },
          a && h("button", { class:"btn primary", onclick:playClass }, "Play class game"),
          h("button", { class:"btn", onclick:viewMine }, "My ideas" + (newCount ? " (" + newCount + " new)" : "")),
          h("button", { class:"btn", onclick:()=>{ close(); leave(); } }, "Leave class"))),
      h("div", { class:"cls-grid two" },
        h("button", { class:"cls-opt cls-big", onclick:viewStudent },
          h("span", { html:px("book", 72) }), h("span", { class:"t" }, student ? "Join a different class" : "I'm a student"), h("span", { class:"s" }, "Type the code from your teacher and jump into your class game.")),
        h("button", { class:"cls-opt cls-big", onclick:viewTeacher },
          h("span", { html:px("board", 72) }), h("span", { class:"t" }, "I'm a teacher"), h("span", { class:"s" }, "Sign in to make a class, set up the game, and give feedback on student ideas."))));
  }

  /* ---------------- student: join ---------------- */
  function viewStudent(){
    const code = h("input", { type:"text", class:"cls-code-in", placeholder:"CODE", maxLength:8, autocomplete:"off", value:student ? student.code : "" });
    const name = h("input", { type:"text", placeholder:"First name or nickname", maxLength:30, value:student ? student.name : "" });
    const err = h("p", { class:"cls-err" });
    const go = h("button", { class:"btn primary", onclick:async ()=>{
      err.textContent = "";
      if(!code.value.trim() || !name.value.trim()){ err.textContent = "Please enter both the class code and your name."; return; }
      go.disabled = true; go.textContent = "Joining...";
      try{
        const data = await classByCode(code.value.trim().toUpperCase());
        if(!data) throw new Error("We couldn't find that class code. Check it with your teacher.");
        const sameClass = student && student.classId === data.id;
        student = { classId:data.id, className:data.name, code:data.code, name:name.value.trim().slice(0,30),
          key: (sameClass && student.key) || crypto.randomUUID(),
          city:data.city || null, zone:data.zone || null, scenarioIds:data.scenario_ids || null };
        saveStudent();
        const B = bridge(); if(B) B.setName(student.name);
        paintMine(); refreshTitle(); refreshNew();
        close();
        if(getAssignment()) B.startClass(); else toast("Joined " + data.name + ". Your teacher hasn't set up a game yet.");
      }catch(e){ err.textContent = e.message || "Couldn't join."; go.disabled = false; go.textContent = "Join and play"; }
    } }, "Join and play");
    show(topBar("Join your class", backBtn(viewHub)),
      h("p", { class:"cls-lead" }, "Type the code your teacher gave you. You'll go straight into the game."),
      h("div", { class:"cls-card", style:"margin-top:0" },
        h("label", { class:"cls-label", style:"margin-top:0" }, "Class code"), code,
        h("label", { class:"cls-label" }, "Your name"), name, err,
        h("div", { class:"cls-actions", style:"margin-top:22px" }, go)));
    setTimeout(()=> code.focus(), 50);
  }

  async function resubmitIdea(r, text, errEl, btn){
    errEl.textContent = "";
    const t = text.trim();
    if(t.split(/\s+/).filter(Boolean).length < 3){ errEl.textContent = "Write at least a short sentence."; return; }
    if(t === (r.idea || "").trim()){ errEl.textContent = "Change your idea first, using your teacher's comment as a guide."; return; }
    btn.disabled = true;
    const { error } = await sb.rpc("resubmit_idea", { p_id:r.id, p_key:student.key, p_idea:t.slice(0, 260) });
    if(error){ btn.disabled = false; errEl.textContent = error.message || "Couldn't resubmit."; return; }
    toast("Sent back to your teacher.");
    refreshNew(); viewMine();
  }

  /* ---------------- student: my ideas + feedback ---------------- */
  async function viewMine(){
    if(!student){ viewHub(); return; }
    show(topBar("My ideas", closeBtn()), h("p", { class:"cls-lead" }, "Loading..."));
    const { data, error } = await sb.rpc("get_my_submissions", { p_key: student.key });
    if(error){ show(topBar("My ideas", closeBtn()), h("p", { class:"cls-err" }, error.message)); return; }
    const seen = seenSet();
    const cards = (data || []).map(r=>{
      const reviewed = r.status !== "pending";
      const isNew = reviewed && !seen.has(rowKey(r));
      const needsRev = r.status === "needs_revision";
      const revs = r.revision_count || 0;
      const badge = !reviewed ? ["wait", "Waiting for your teacher"] : needsRev ? ["wait", "Your teacher asked you to revise"] : r.status === "approved" ? ["ok", "Reviewed"] : ["no", "Reviewed, not used in the game"];
      let stats = null;
      if(r.teacher_effects && !needsRev){
        let right = 0;
        const rows = STATS.map(k=>{
          const actual = Number(r.teacher_effects[k]) || 0, guess = (r.predictions || {})[k];
          const ok = guess === sign(actual); if(ok) right++;
          return h("div", {}, h("b", {}, NAMES[k]), "You guessed " + (ARROW[guess] || "?") + ". Actual: " + (actual > 0 ? "+" : "") + actual + (ok ? ". Correct." : ". Not quite."));
        });
        stats = h("div", { style:"margin-top:14px" }, h("b", {}, "Predictions for your written idea: " + right + " of 4 correct"), h("div", { class:"cls-guess" }, rows));
      }
      let reviseForm = null;
      if(needsRev){
        const left = MAX_REVISIONS - revs;
        if(left <= 0) reviseForm = h("p", { class:"cls-hint" }, "You've used all " + MAX_REVISIONS + " revisions. Talk to your teacher about next steps.");
        else {
          const ta = h("textarea", { rows:3, maxLength:260 }); ta.value = r.idea;
          const err = h("p", { class:"cls-err" });
          const btn = h("button", { class:"btn primary" }, "Send revised idea");
          btn.addEventListener("click", ()=> resubmitIdea(r, ta.value, err, btn));
          reviseForm = h("div", { style:"margin-top:16px" }, h("label", { class:"cls-label", style:"margin-top:0" }, "Rewrite your idea (" + left + " revision" + (left > 1 ? "s" : "") + " left)"), ta, err, h("div", { class:"cls-actions", style:"margin-top:12px" }, btn));
        }
      }
      const hist = Array.isArray(r.history) ? r.history : [];
      return h("div", { class:"cls-card" + (isNew ? " cls-idea new" : ""), style:isNew ? "display:block" : "" },
        h("div", { class:"cls-row" }, h("h2", { class:"cls-h2" }, r.scenario_title), h("span", { class:"cls-badge " + badge[0] }, badge[1]), isNew && h("span", { class:"cls-badge new" }, "NEW")),
        h("div", { class:"cls-hint" }, new Date(r.created_at).toLocaleDateString() + (revs > 0 ? ", revision " + revs : "")),
        h("div", { class:"cls-quote" }, r.idea),
        r.teacher_comment && h("div", { class:"cls-quote", style:"border-left-color:#4a86c9" }, h("b", {}, "Your teacher says: "), r.teacher_comment),
        r.teacher_edit && r.teacher_edit !== r.idea && h("p", {}, h("b", {}, "Teacher's version: "), r.teacher_edit),
        hist.length > 0 && h("div", { class:"cls-older" }, h("b", {}, "Earlier versions"), hist.map((x,i)=> h("div", {}, (i + 1) + ". " + x.idea + (x.comment ? " (Teacher said: " + x.comment + ")" : "")))),
        reviseForm,
        !reviewed && h("p", { class:"cls-hint" }, "Your arrows so far: " + STATS.map(k=> NAMES[k] + " " + (ARROW[(r.predictions || {})[k]] || "?")).join(", ")),
        stats);
    });
    try{
      const keep = seenSet();
      (data || []).forEach(r=>{ if(r.status !== "pending") keep.add(rowKey(r)); });
      localStorage.setItem(SEEN, JSON.stringify([...keep]));
    }catch(e){}
    newCount = 0; paintMine(); refreshTitle();
    show(topBar("My ideas", backBtn(viewMine, "Refresh"), closeBtn()),
      cards.length ? cards : h("div", { class:"cls-empty" }, "You haven't submitted any ideas yet. Play a scenario and write your plan first."));
  }

  /* ---------------- API used by the game ---------------- */
  function isStudentJoined(){ return !!(student && sb); }
  function submitIdea(p){
    const id = crypto.randomUUID();
    const row = { id, class_id:student.classId, student_name:student.name, student_key:student.key,
      scenario_id:p.scenarioId, scenario_title:p.scenarioTitle, question:p.question, idea:p.idea, predictions:p.predictions };
    pendingSave[id] = sb.from("submissions").insert(row).then(({ error })=>{
      if(error){ console.error("submit failed", error); toast("Couldn't save your idea (check connection)."); }
    });
    return id;
  }
  async function onChoice(id, d){
    await pendingSave[id];
    const { error } = await sb.rpc("record_choice", { p_id:id, p_key:student.key, p_label:d.chosenLabel, p_index:d.chosenIndex, p_changes:d.actualChanges });
    if(error) console.error("choice save failed", error);
  }
  async function loadApprovedOptions(scenarioId){
    if(!isStudentJoined()) return [];
    const { data, error } = await sb.from("class_options").select("label,effects,fact").eq("class_id", student.classId).eq("scenario_id", scenarioId);
    if(error){ console.error(error); return []; }
    return data || [];
  }

  /* ---------------- teacher: sign in ---------------- */
  function viewTeacher(){
    if(!sb) return viewHub();
    sb.auth.getSession().then(({ data })=> data.session ? viewDash() : viewLogin());
  }
  function viewLogin(){
    const email = h("input", { type:"email", placeholder:"you@school.edu", autocomplete:"email" }), pw = h("input", { type:"password", placeholder:"At least 6 characters", autocomplete:"current-password" });
    const err = h("p", { class:"cls-err" });
    const go = fn => async ()=>{ err.textContent = ""; const { error } = await fn(); if(error) err.textContent = error.message; else viewTeacher(); };
    show(topBar("Teacher sign in", backBtn(viewHub)),
      h("p", { class:"cls-lead" }, "Your classes are tied to your email. Only you can see them."),
      h("div", { class:"cls-card", style:"margin-top:0" },
        h("label", { class:"cls-label", style:"margin-top:0" }, "Email"), email,
        h("label", { class:"cls-label" }, "Password"), pw, err,
        h("div", { class:"cls-actions", style:"margin-top:22px" },
          h("button", { class:"btn primary", onclick:go(()=> sb.auth.signInWithPassword({ email:email.value.trim(), password:pw.value })) }, "Sign in"),
          h("button", { class:"btn", onclick:go(()=> sb.auth.signUp({ email:email.value.trim(), password:pw.value })) }, "Create account")),
        h("p", { class:"cls-hint" }, "New here? Press Create account. If it asks you to confirm your email, confirm it, then sign in.")));
  }

  /* ---------------- teacher: create a class (4 steps) ---------------- */
  function viewNewClass(){
    const B = bridge();
    const sel = { city:null, zone:null };
    const name = h("input", { type:"text", placeholder:"For example: Period 3 Science", maxLength:60 });
    const cityWrap = h("div", { class:"cls-grid" });
    const zoneWrap = h("div", { class:"cls-grid two" });
    const list = h("div", {});
    const count = h("span", { class:"cls-count" }, "0 chosen");
    const err = h("p", { class:"cls-err" });
    const s3 = h("div", { class:"cls-step dim" }), s4 = h("div", { class:"cls-step dim" });

    function paintCities(){
      cityWrap.replaceChildren(...B.CITY_ORDER.map(id=>{
        const c = B.CITIES[id];
        return h("button", { type:"button", class:"cls-opt cls-cityopt" + (sel.city === id ? " on" : ""), onclick:()=> pickCity(id) },
          h("span", { class:"cc-banner", html:B.cityBanner(id) }),
          h("span", { class:"cc-pad" }, h("span", { class:"t" }, c.name), h("span", { class:"s" }, c.state)));
      }));
    }
    function pickCity(id){
      sel.city = id; sel.zone = null; B.setCity(id);
      s3.classList.remove("dim"); s4.classList.add("dim"); list.replaceChildren(); upd();
      paintCities(); paintZones();
    }
    function paintZones(){
      const c = B.CITIES[sel.city];
      zoneWrap.replaceChildren(...Object.keys(c.zones).map(k=>{
        const n = (B.BIOMES[k].events || []).length;
        return h("button", { type:"button", class:"cls-opt cls-zoneopt" + (sel.zone === k ? " on" : ""), onclick:()=> pickZone(k) },
          h("span", { html:B.pixelSVG(B.BIOMES[k].iconSprite, { size:34 }) }),
          h("span", {}, h("span", { class:"t" }, c.zones[k].name), h("span", { class:"s" }, c.zones[k].tag + " (" + n + " scenarios)")));
      }));
    }
    function pickZone(z){
      sel.zone = z; paintZones(); s4.classList.remove("dim"); fillList();
    }
    function fillList(){
      const evs = (B.BIOMES[sel.zone] || {}).events || [];
      list.replaceChildren(...evs.map(ev=>{
        const cb = h("input", { type:"checkbox", value:ev.id });
        const row = h("label", { class:"cls-opt cls-pick" }, cb, h("span", { class:"box" }), h("span", { html:B.pixelSVG(ev.sprite, { size:26, paletteOverride:ev.spritePalette || {} }) }), h("span", {}, ev.title));
        cb.addEventListener("change", ()=>{ row.classList.toggle("on", cb.checked); upd(); });
        return row;
      }));
      upd();
    }
    const checked = ()=> [...list.querySelectorAll("input:checked")].map(i=> i.value);
    function upd(){ const n = checked().length; count.textContent = n + " chosen"; err.textContent = ""; }
    const setAll = on => ()=>{ list.querySelectorAll("label").forEach(l=>{ const i = l.querySelector("input"); i.checked = on; l.classList.toggle("on", on); }); upd(); };
    paintCities();

    const make = h("button", { class:"btn primary", onclick:async ()=>{
      err.textContent = "";
      const ids = checked();
      if(!name.value.trim()){ err.textContent = "Step 1: give your class a name."; name.focus(); return; }
      if(!sel.city){ err.textContent = "Step 2: pick a city."; return; }
      if(!sel.zone){ err.textContent = "Step 3: pick an ecosystem."; return; }
      if(ids.length < 3){ err.textContent = "Step 4: choose at least 3 scenarios."; return; }
      make.disabled = true;
      const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; let data = null, error = null;
      for(let tries = 0; tries < 4; tries++){
        let code = ""; for(let i=0;i<6;i++) code += chars[Math.floor(Math.random()*chars.length)];
        ({ data, error } = await sb.from("classes").insert({ name:name.value.trim(), code, city:sel.city, zone:sel.zone, scenario_ids:ids }).select().single());
        if(!error || error.code !== "23505") break;
      }
      make.disabled = false;
      if(error){ err.textContent = error.message; return; }
      T.cls = data; T.tab = "todo"; T.known = null; toast("Class created. Your students join with the code " + data.code + "."); viewDash();
    } }, "Create class");

    s3.append(h("div", { class:"cls-step-h" }, h("span", { class:"cls-num" }, "3"), h("h2", { class:"cls-h2" }, "Pick an ecosystem")),
      h("p", { class:"cls-step-sub" }, "These ecosystems really surround the city you picked. Students will play this one."), zoneWrap);
    s4.append(h("div", { class:"cls-step-h" }, h("span", { class:"cls-num" }, "4"), h("h2", { class:"cls-h2" }, "Choose the scenarios"), count),
      h("p", { class:"cls-step-sub" }, "Click the ones students should play. 4 to 6 fits one class period."),
      h("div", { class:"cls-row", style:"margin-bottom:12px" }, h("button", { class:"btn", onclick:setAll(true) }, "Select all"), h("button", { class:"btn", onclick:setAll(false) }, "Clear all")), list);
    show(topBar("Set up a new class", backBtn(viewDash, "Cancel")),
      h("p", { class:"cls-lead" }, "Everyone in a class plays the same city, ecosystem, and scenarios. Make one class for each assignment."),
      h("div", { class:"cls-step", style:"margin-top:0" }, h("div", { class:"cls-step-h" }, h("span", { class:"cls-num" }, "1"), h("h2", { class:"cls-h2" }, "Name your class")), name),
      h("div", { class:"cls-step" }, h("div", { class:"cls-step-h" }, h("span", { class:"cls-num" }, "2"), h("h2", { class:"cls-h2" }, "Pick a city")), h("p", { class:"cls-step-sub" }, "The scenarios use real places and details from this city."), cityWrap),
      s3, s4, err,
      h("div", { class:"cls-actions" }, make, backBtn(viewDash, "Cancel")));
  }

  /* ---------------- teacher: dashboard ---------------- */
  async function loadMyClasses(){
    const { data:{ session } } = await sb.auth.getSession();
    if(!session) return { auth:false };
    T.uid = session.user.id; T.email = session.user.email || "";
    let r = await sb.from("classes").select("*").eq("teacher_id", T.uid).order("created_at", { ascending:false });
    T.warn = "";
    if(r.error && /teacher_id/i.test(r.error.message || "")){
      r = await sb.from("classes").select("*").order("created_at", { ascending:false });
      T.warn = "Class ownership can't be checked yet. Run teacher_only_classes.sql in Supabase so teachers only see their own classes.";
    }
    if(r.error) return { auth:true, error:r.error };
    let rows = r.data || [];
    if(rows.length && Object.prototype.hasOwnProperty.call(rows[0], "teacher_id")) rows = rows.filter(c=> c.teacher_id === T.uid);
    return { auth:true, rows };
  }
  async function viewDash(){
    show(topBar("Your classes", closeBtn()), h("p", { class:"cls-lead" }, "Loading..."));
    const res = await loadMyClasses();
    if(!res.auth){ viewLogin(); return; }
    if(res.error){ show(topBar("Your classes", closeBtn()), h("div", { class:"cls-warn" }, "Couldn't load your classes: " + res.error.message)); return; }
    const mine = res.rows;
    startWatch();
    if(!T.cls || !mine.find(c=> c.id === T.cls.id)){ T.cls = mine[0] || null; T.known = null; }
    const head = [
      topBar("Your classes",
        h("button", { class:"btn", onclick:async ()=>{ await sb.auth.signOut(); stopWatch(); T.cls = null; T.email = ""; viewHub(); } }, "Sign out"), closeBtn()),
      h("div", { class:"cls-who" }, "Signed in as " + T.email + ". You only see classes you made."),
      T.warn && h("div", { class:"cls-warn" }, T.warn),
      h("div", { class:"cls-classbar" },
        mine.map(c=> h("button", { class:"cls-opt" + (T.cls && c.id === T.cls.id ? " on" : ""), onclick:()=>{ T.cls = c; T.tab = "todo"; T.known = null; viewDash(); } }, c.name)),
        h("button", { class:"btn", onclick:viewNewClass }, "+ New class"))
    ];
    if(!T.cls){ show(...head, h("div", { class:"cls-empty" }, "You don't have a class yet. Press \"+ New class\" to set up your game and get a join code.")); return; }
    const copied = h("span", { class:"cls-hint", style:"margin:0" });
    head.push(h("div", { class:"cls-codebox" },
      h("div", {}, h("div", { class:"cls-hint", style:"margin:0 0 6px" }, "Students join with this code"), h("span", { class:"cls-code" }, T.cls.code)),
      h("div", { class:"cls-row" }, h("button", { class:"btn", onclick:()=> copyText(T.cls.code, ()=>{ copied.textContent = "Copied"; }) }, "Copy code"), copied),
      h("div", { style:"flex:1;min-width:200px;text-align:right" }, h("b", {}, T.cls.city ? (assignLabel(T.cls.city, T.cls.zone) || T.cls.city) : "No game chosen"), h("div", { class:"cls-hint", style:"margin:2px 0 0" }, (T.cls.scenario_ids || []).length + " scenarios"))));
    const live = h("div", { class:"cls-live" }, h("span", { class:"cls-dot" }), h("span", { id:"cls-live-txt" }, "New student ideas appear here by themselves."));
    const tabs = h("div", { class:"cls-tabs" });
    const list = h("div", {});
    show(...head, live, h("h2", { class:"cls-h2" }, "Student ideas"), tabs, list);
    await refresh(list, tabs);
    T.timer = setInterval(()=>{ if(overlay.classList.contains("on") && document.body.contains(list)) refresh(list, tabs); }, POLL_MS);
  }
  async function refresh(list, tabs){
    if(!T.cls) return;
    const [s, o] = await Promise.all([
      sb.from("submissions").select("*").eq("class_id", T.cls.id).order("created_at", { ascending:false }),
      sb.from("class_options").select("id,submission_id").eq("class_id", T.cls.id)]);
    if(s.error){ list.replaceChildren(h("div", { class:"cls-warn" }, "Couldn't load submissions: " + s.error.message)); return; }
    T.subs = s.data || []; T.opts = o.data || [];
    const ids = new Set(T.subs.map(x=> x.id + "|" + (x.revision_count || 0) + "|" + x.status));
    if(T.known){
      const fresh = T.subs.filter(x=> x.status === "pending" && !T.known.has(x.id + "|" + (x.revision_count || 0) + "|" + x.status));
      fresh.forEach(x=> T.fresh.add(x.id));
    }
    T.known = ids;
    const txt = document.getElementById("cls-live-txt"); if(txt) txt.textContent = "Updated " + new Date().toLocaleTimeString([], { hour:"numeric", minute:"2-digit" }) + ". New ideas appear by themselves.";
    paint(list, tabs);
  }
  function paint(list, tabs){
    tabs.replaceChildren(...TABS.map(([k, label, fn])=> h("button", { class:"cls-opt" + (T.tab === k ? " on" : ""), onclick:()=>{ T.tab = k; paint(list, tabs); } }, label, h("span", { class:"n" }, String(T.subs.filter(fn).length)))));
    const fn = TABS.find(t=> t[0] === T.tab)[2];
    const subs = T.subs.filter(fn);
    if(!subs.length){
      list.replaceChildren(h("div", { class:"cls-empty" }, T.tab === "todo" ? (T.subs.length ? "Nothing waiting for review right now." : "No ideas yet. When a student submits one, it shows up here.") : T.tab === "back" ? "No ideas are waiting for a student to revise." : "No finished reviews yet."));
      return;
    }
    const groups = {}; subs.forEach(s=> (groups[s.scenario_id] = groups[s.scenario_id] || []).push(s));
    const out = [];
    Object.keys(groups).forEach(id=>{
      const g = groups[id];
      out.push(h("div", { class:"cls-group" }, g[0].scenario_title, h("span", {}, g.length + (g.length > 1 ? " ideas" : " idea"))));
      g.forEach(s=> out.push(row(s, list, tabs)));
    });
    list.replaceChildren(...out);
  }
  function row(s, list, tabs){
    const inGame = T.opts.some(o=> o.submission_id === s.id);
    const waiting = s.status === "needs_revision";
    const done = s.status === "approved" || s.status === "not_selected";
    return h("div", { class:"cls-idea" + (T.fresh.has(s.id) ? " new" : "") },
      h("div", { class:"who" }, h("b", {}, s.student_name), h("small", {}, timeAgo(s.created_at) + ((s.revision_count || 0) > 0 ? ", revision " + s.revision_count : "")),
        T.fresh.has(s.id) && h("div", {}, h("span", { class:"cls-badge new" }, "NEW"))),
      h("div", { class:"txt" }, s.teacher_edit || s.idea),
      h("div", { class:"go" },
        waiting ? h("span", { class:"cls-badge wait" }, "Waiting for student") : null,
        done ? h("span", { class:"cls-badge " + (s.status === "approved" ? "ok" : "no") }, statusText(s.status)) : null,
        inGame ? h("span", { class:"cls-badge ok" }, "In the game") : null,
        h("button", { class:"btn" + (!done && !waiting ? " primary" : ""), onclick:()=>{ T.fresh.delete(s.id); editor(s); } }, done || waiting ? "Open" : "Review")));
  }

  /* ---------------- teacher: review one idea ---------------- */
  const OUTCOMES = [
    ["revise",  "Send back to revise", "The student rewrites the idea using your feedback."],
    ["add",     "Approve and add to the game", "Classmates will see this idea as a real choice."],
    ["approve", "Approve (feedback only)", "The student sees your feedback. It is not added to the game."],
    ["skip",    "Not selected", "This idea is not used. You can still leave a comment."]
  ];
  async function editor(s){
    const { data:existing } = await sb.from("class_options").select("*").eq("submission_id", s.id).maybeSingle();
    const pr = s.predictions || {};
    let outcome = s.status === "needs_revision" ? "revise" : s.status === "approved" ? (existing ? "add" : "approve") : s.status === "not_selected" ? "skip" : null;

    const comment = h("textarea", { rows:4, maxLength:400, placeholder:"For example: Good thinking about cost. What might happen to the river later?" }); comment.value = s.teacher_comment || "";
    const label = h("textarea", { rows:2, maxLength:140 }); label.value = (existing && existing.label) || s.teacher_edit || s.idea;
    const fact = h("textarea", { rows:3 }); fact.value = (existing && existing.fact) || "Your classmate came up with this idea. Think about who benefits, who pays, and what happens to the land over time.";
    const start = s.teacher_effects || (existing && existing.effects) || null;
    const nums = {}, tags = {};
    const tagFor = k=>{
      const v = nums[k].value.trim();
      if(v === ""){ tags[k].textContent = ""; tags[k].className = "tag"; return; }
      const ok = sign(Number(v) || 0) === pr[k];
      tags[k].textContent = ok ? "Matches the student's guess" : "Student guessed " + (ARROW[pr[k]] || "?");
      tags[k].className = "tag " + (ok ? "ok" : "no");
    };
    const effGrid = h("div", { class:"cls-effects" }, STATS.map(k=>{
      nums[k] = h("input", { type:"number", min:-30, max:30, placeholder:"-30 to +30", value: start && start[k] != null ? String(start[k]) : "", oninput:()=> tagFor(k) });
      tags[k] = h("div", { class:"tag" });
      return h("div", { class:"cls-eff" }, h("div", { class:"nm" }, h("span", { html:px(ICON[k], 22) }), NAMES[k]), h("div", { class:"g" }, "Student guessed " + (ARROW[pr[k]] || "?")), nums[k], tags[k]);
    }));
    STATS.forEach(tagFor);

    const fbCard = h("div", { class:"cls-card" }), effCard = h("div", { class:"cls-card" }), optCard = h("div", { class:"cls-card" });
    const fbTitle = h("h2", { class:"cls-h2" }), fbSub = h("p", { class:"cls-hint", style:"margin:4px 0 10px" });
    fbCard.append(fbTitle, fbSub, comment);
    effCard.append(h("h2", { class:"cls-h2" }, "What would really happen?"),
      h("p", { class:"cls-hint", style:"margin:4px 0 12px" }, "Use a number from -30 (very bad) to +30 (very good) for each. A change of +3 or more counts as up, -3 or less as down, and anything in between as about the same."), effGrid);
    optCard.append(h("h2", { class:"cls-h2" }, "How it appears in the game"),
      h("label", { class:"cls-label", style:"margin-top:12px" }, "Option text (what classmates click)"), label,
      h("label", { class:"cls-label" }, "\"Why it matters\" (shown after they choose)"), fact);
    const err = h("p", { class:"cls-err" });
    const save = h("button", { class:"btn primary" }, "Save");
    const form = h("div", { class:"cls-form" }, fbCard, effCard, optCard, err, h("div", { class:"cls-save cls-row" }, save, backBtn(viewDash, "Cancel")));
    const optBtns = {};
    function paintOutcome(){
      Object.keys(optBtns).forEach(k=> optBtns[k].classList.toggle("on", k === outcome));
      form.style.display = outcome ? "" : "none";
      if(!outcome) return;
      fbCard.style.display = ""; effCard.style.display = outcome === "revise" ? "none" : ""; optCard.style.display = outcome === "add" ? "" : "none";
      fbTitle.textContent = outcome === "revise" ? "What should " + s.student_name + " change?" : "Feedback for " + s.student_name + (outcome === "add" || outcome === "approve" || outcome === "skip" ? " (optional)" : "");
      fbSub.textContent = outcome === "revise" ? "Required. The student reads this in My Ideas, then rewrites their idea." : "The student reads this in My Ideas.";
      save.textContent = { revise:"Send back to " + s.student_name, add:"Approve and add to game", approve:"Save approval", skip:"Mark as not selected" }[outcome];
      err.textContent = "";
    }
    const outcomes = h("div", { class:"cls-outcomes" }, OUTCOMES.filter(o=> o[0] !== "revise" || (s.revision_count || 0) < MAX_REVISIONS).map(([k, t, d])=>{
      const b = h("button", { type:"button", class:"cls-opt", onclick:()=>{ outcome = k; paintOutcome(); form.scrollIntoView({ behavior:"smooth", block:"nearest" }); } }, h("span", { class:"t" }, t), h("span", { class:"s" }, d));
      optBtns[k] = b; return b;
    }));

    async function doSave(){
      err.textContent = "";
      const wording = label.value.trim();
      const status = outcome === "revise" ? "needs_revision" : outcome === "skip" ? "not_selected" : "approved";
      if(outcome === "revise" && !comment.value.trim()){ err.textContent = "Write what the student should change."; comment.focus(); return; }
      const raw = STATS.map(k=> nums[k].value.trim()), filled = raw.filter(v=> v !== "").length;
      if(outcome !== "revise" && filled > 0 && filled < 4){ err.textContent = "Fill in all four numbers, or leave all four empty."; return; }
      if((outcome === "add" || outcome === "approve") && filled < 4){ err.textContent = "Set all four numbers before approving."; return; }
      if(outcome === "add" && !wording){ err.textContent = "The option text can't be empty."; label.focus(); return; }
      let effects = null;
      if(outcome !== "revise" && filled === 4){ effects = {}; STATS.forEach(k=> effects[k] = Math.max(-30, Math.min(30, Math.round(Number(nums[k].value) || 0)))); }
      const upd = outcome === "revise"
        ? { status, teacher_edit:null, teacher_comment:comment.value.trim(), teacher_effects:null, reviewed_at:new Date().toISOString() }
        : { status, teacher_edit:(outcome === "add" ? wording : null) || null, teacher_comment:comment.value.trim() || null, teacher_effects:effects, reviewed_at:new Date().toISOString() };
      save.disabled = true;
      let r = await sb.from("submissions").update(upd).eq("id", s.id);
      if(r.error){ err.textContent = r.error.message; save.disabled = false; return; }
      if(outcome === "add"){
        const row = { class_id:T.cls.id, scenario_id:s.scenario_id, label:wording, effects, fact:fact.value.trim(), submission_id:s.id };
        r = await (existing ? sb.from("class_options").update(row).eq("id", existing.id) : sb.from("class_options").insert(row));
        if(r.error){ err.textContent = r.error.message; save.disabled = false; return; }
      } else if(existing){
        await sb.from("class_options").delete().eq("id", existing.id);
      }
      toast(outcome === "revise" ? "Sent back to " + s.student_name + "." : outcome === "add" ? "Saved and added to the game." : "Saved.");
      T.known = null; viewDash();
    }
    save.addEventListener("click", doSave);

    show(topBar("Review an idea", backBtn(viewDash, "Back to ideas")),
      h("div", { class:"cls-crumb" }, s.scenario_title),
      s.question && h("details", { style:"margin:2px 0 6px;font-size:17px" }, h("summary", { style:"cursor:pointer" }, "Show the situation students saw"), h("p", { class:"cls-hint" }, s.question)),
      h("div", { class:"cls-card", style:"margin-top:8px" },
        h("h2", { class:"cls-h2" }, s.student_name + " wrote"),
        h("div", { class:"cls-quote" }, s.teacher_edit && s.teacher_edit !== s.idea ? s.teacher_edit : s.idea),
        (Array.isArray(s.history) && s.history.length > 0) && h("div", { class:"cls-older" }, h("b", {}, "Earlier versions"), s.history.map((x,i)=> h("div", {}, (i + 1) + ". " + x.idea + (x.comment ? " (You said: " + x.comment + ")" : ""))))),
      h("div", { class:"cls-card" },
        h("h2", { class:"cls-h2" }, s.student_name + " predicted the effects"),
        h("div", { class:"cls-guess" }, STATS.map(k=> h("div", {}, h("b", {}, h("span", { html:px(ICON[k], 20) }), NAMES[k]), h("span", { class:"ar" }, ARROW[pr[k]] || "?"), "Expected to " + (WORD[pr[k]] || "change")))),
        s.chosen_label && h("p", { class:"cls-hint", style:"margin-top:12px" }, "Closest game option they chose: " + s.chosen_label)),
      h("h2", { class:"cls-h2", style:"margin-top:28px" }, "What do you want to do with this idea?"),
      outcomes, form);
    paintOutcome();
  }

  /* teacher: keeps watching for new student ideas, even with the dashboard closed */
  const W = { timer:null, known:null };
  function stopWatch(){ clearInterval(W.timer); W.timer = null; W.known = null; }
  async function watchOnce(){
    if(!sb) return;
    const res = await loadMyClasses();
    if(!res.auth){ stopWatch(); return; }
    if(res.error || !res.rows.length) return;
    const names = {}; res.rows.forEach(c=> names[c.id] = c.name);
    const r = await sb.from("submissions").select("id,class_id,student_name,scenario_title,status,revision_count").in("class_id", Object.keys(names)).eq("status", "pending");
    if(r.error) return;
    const keys = new Set((r.data || []).map(x=> x.id + "|" + (x.revision_count || 0)));
    if(W.known){
      const fresh = (r.data || []).filter(x=> !W.known.has(x.id + "|" + (x.revision_count || 0)));
      if(fresh.length){
        const f = fresh[0], cls = res.rows.find(c=> c.id === f.class_id);
        notify(fresh.length === 1 ? "New idea to review" : fresh.length + " new ideas to review",
          fresh.length === 1 ? f.student_name + " in " + names[f.class_id] : "Tap to open your dashboard",
          ()=>{ if(cls){ T.cls = cls; T.tab = "todo"; T.known = null; } viewDash(); });
      }
    }
    W.known = keys;
  }
  function startWatch(){ if(W.timer || !sb) return; watchOnce(); W.timer = setInterval(watchOnce, 10000); }
  if(sb) sb.auth.getSession().then(({ data })=>{ if(data && data.session) startWatch(); }).catch(()=>{});

  window.EcoClassroom = { isStudentJoined, submitIdea, onChoice, loadApprovedOptions, getAssignment, openMyIdeas:viewMine, open:viewHub, refreshTitle, toast, leave };

  if(student && sb){ refreshAssignment(); refreshNew(); setInterval(refreshNew, 20000); }
})();