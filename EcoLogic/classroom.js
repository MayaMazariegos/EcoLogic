/* EcoLogic classroom mode (Supabase). Loaded AFTER the supabase-js CDN tag.
   Revision flow: teacher can "send back to revise" -> student edits and resubmits -> back to pending. */
   (function(){
    "use strict";
    const SUPABASE_URL = "https://owswhvfmrjctjkrhmhhl.supabase.co";
    const SUPABASE_KEY = "sb_publishable_kZycLol8xA9VJHGHtrG7ig_vI-Cw_cx";
    const MAX_REVISIONS = 3;   // must match the limit in migration_revisions.sql
  
    const STATS = ["health","happiness","environment","gdp"];
    const NAMES = { health:"Health", happiness:"Happiness", environment:"Environment", gdp:"GDP" };
    const ARROW = { up:"▲", down:"▼", same:"●" };
    const LS = "ecologic-class";
    const SEEN = "ecologic-class-seen";
    let sb = null;
    try{ sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY); }catch(e){ console.error("Supabase not ready", e); }
    let student = null; try{ student = JSON.parse(localStorage.getItem(LS)); }catch(e){}
    const T = { cls:null, filter:"all", scn:"all", subs:[], opts:[], timer:null };
    const pending = {};
    const mineBtns = [];
    let newCount = 0;
    const bridge = ()=> window.EcoBridge;
    const FILTERS = [["all","All"],["pending","Pending"],["needs_revision","Sent back"],["approved","Approved"],["not_selected","Not selected"]];
  
    function h(tag, props, ...kids){
      const e = document.createElement(tag);
      Object.entries(props || {}).forEach(([k,v])=>{
        if(k === "class") e.className = v;
        else if(k.slice(0,2) === "on") e.addEventListener(k.slice(2), v);
        else e[k] = v;
      });
      kids.flat().forEach(c=>{ if(c == null || c === false) return; e.append(c.nodeType ? c : document.createTextNode(c)); });
      return e;
    }
    function toast(msg){
      const t = h("div", { class:"cls-toast" }, msg); document.body.append(t); setTimeout(()=> t.remove(), 3500);
    }
    function saveStudent(){ try{ localStorage.setItem(LS, JSON.stringify(student)); }catch(e){} }
    function assignLabel(city, zone){
      const B = bridge(), C = B && B.CITIES[city];
      if(!C) return "";
      return C.name + " · " + (C.zones[zone] ? C.zones[zone].name : zone);
    }
    const statusText = s => s === "not_selected" ? "NOT SELECTED" : s === "needs_revision" ? "SENT BACK" : s.toUpperCase();
  
    /* ---------------- styles + shell ---------------- */
    document.head.append(h("style", {}, `
    #cls-overlay{position:fixed;inset:0;z-index:90;background:rgba(10,8,5,.88);display:none;overflow:auto;padding:30px 12px}
    #cls-overlay.on{display:block}
    #cls-box{max-width:860px;margin:0 auto}
    #cls-box h2{font-family:'Press Start 2P',monospace;font-size:17px;margin:0 0 12px;line-height:1.4}
    #cls-box p,#cls-box label{font-size:25px;line-height:1.15;margin:0 0 8px}
    #cls-box .row{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0;align-items:center}
    #cls-box input,#cls-box select,#cls-box textarea{font:25px 'VT323',monospace;padding:5px 8px;border:3px solid #2b1d14;background:#fffdf4;color:#2b1d14;width:100%}
    #cls-box input[type=number]{width:70px}
    #cls-box input[type=checkbox]{width:22px;height:22px;flex-shrink:0;accent-color:#e2762f}
    #cls-box .row select{width:auto;max-width:100%}
    #cls-box .btn{font-size:12px;padding:9px 12px}
    #cls-box .err{color:#a02a1c}
    #cls-box .cls-hint{font-size:21px;opacity:.75}
    .cls-code{font-family:'Press Start 2P',monospace;font-size:20px;background:#fff2b8;border:3px solid #b8901a;padding:6px 10px}
    .cls-sub{border:3px solid #2b1d14;background:#fff7e0;padding:10px 12px;margin:10px 0}
    .cls-sub.new{border-color:#e2762f;box-shadow:0 0 0 3px #ffd84a}
    .cls-sub.revise{border-color:#d9822b;background:#fff0dc}
    .cls-sub .meta{font-size:21px;opacity:.7}
    .cls-sub .q{font-size:22px;opacity:.8;margin-bottom:4px}
    .cls-sub .idea{font-size:27px;background:#fffdf4;border-left:6px solid #e2762f;padding:4px 8px;margin:6px 0}
    .cls-sub .old{font-size:22px;opacity:.7;border-left:4px solid #aaa;padding:2px 8px;margin:4px 0}
    .cls-chip{display:inline-block;font:10px 'Press Start 2P',monospace;border:2px solid #2b1d14;padding:4px 6px;margin:2px 4px 2px 0;background:#e6ddc4}
    .cls-chip.ok{background:#cfe9c8}.cls-chip.no{background:#f0c9c2}
    .cls-st{font:10px 'Press Start 2P',monospace;padding:4px 6px;border:2px solid #2b1d14}
    .cls-st.pending{background:#ffe9b0}.cls-st.approved{background:#cfe9c8}.cls-st.not_selected{background:#f0c9c2}.cls-st.needs_revision{background:#ffd0a0}
    .cls-new-tag{font:10px 'Press Start 2P',monospace;background:#e2762f;color:#fff;padding:4px 6px;margin-left:6px}
    .cls-group{font:12px/1.5 'Press Start 2P',monospace;margin:20px 0 6px;padding:8px 10px;background:#2b1d14;color:#f4e9cf}
    .cls-list{max-height:30vh;overflow:auto;border:3px solid #2b1d14;background:#fffaf0;padding:4px 8px;margin:6px 0}
    .cls-pickrow{display:flex !important;align-items:center;gap:10px;padding:3px 0;cursor:pointer;margin:0 !important}
    .cls-badge{margin-top:14px;font:11px 'Press Start 2P',monospace;color:#ffd84a;text-align:center;line-height:1.6}
    .cls-toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:99;background:#2b1d14;color:#f4e9cf;font:22px 'VT323',monospace;padding:8px 14px;border:3px solid #e2762f}
    .cls-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
    @media (max-width:640px){ .cls-grid{grid-template-columns:repeat(2,1fr)} }
    `));
    const overlay = h("div", { id:"cls-overlay" }, h("div", { id:"cls-box", class:"panel" }));
    const box = overlay.firstChild;
    document.body.append(overlay);
    function open(){ overlay.classList.add("on"); }
    function close(){ overlay.classList.remove("on"); clearInterval(T.timer); }
    function show(...els){
      clearInterval(T.timer);
      box.replaceChildren(...els.flat(Infinity).filter(e => e != null && e !== false));
      open(); overlay.scrollTop = 0;
    }
    const closeBtn = ()=> h("button", { class:"btn", onclick:close }, "✕ Close");
  
    /* ---------------- "My Ideas" buttons (title, in-game, end screen) ---------------- */
    function seenSet(){ try{ return new Set(JSON.parse(localStorage.getItem(SEEN)) || []); }catch(e){ return new Set(); } }
    // includes revision_count so feedback on a resubmitted idea shows as NEW again
    function rowKey(r){ return (r.id || (r.created_at + "|" + r.scenario_title)) + "|" + (r.revision_count || 0); }
    function paintMine(){
      mineBtns.forEach(b=>{
        const compact = b.dataset.compact === "1";
        b.style.display = student ? "" : "none";
        b.textContent = compact ? ("📋" + (newCount ? " " + newCount : "")) : ("📋 My Ideas" + (newCount ? " (" + newCount + " new)" : ""));
      });
    }
    function mkMine(cls, compact){
      const b = h("button", { class:cls, title:"See your ideas and your teacher's feedback", onclick:viewMine });
      b.dataset.compact = compact ? "1" : "0";
      mineBtns.push(b); paintMine(); return b;
    }
    async function refreshNew(){
      if(!sb || !student){ newCount = 0; paintMine(); return; }
      const { data, error } = await sb.rpc("get_my_submissions", { p_key: student.key });
      if(error) return;
      const seen = seenSet();
      newCount = (data || []).filter(r=> r.status !== "pending" && !seen.has(rowKey(r))).length;
      paintMine();
    }
    async function refreshAssignment(){
      if(!sb || !student) return;
      const { data } = await sb.from("classes").select("city,zone,scenario_ids").eq("id", student.classId).maybeSingle();
      if(data){
        student.city = data.city || null; student.zone = data.zone || null; student.scenarioIds = data.scenario_ids || null;
        saveStudent(); updateBadge();
      }
    }
    function getAssignment(){
      if(student && student.city && student.zone && Array.isArray(student.scenarioIds) && student.scenarioIds.length)
        return { city:student.city, zone:student.zone, scenarioIds:student.scenarioIds.slice() };
      return null;
    }
  
    const badge = h("div", { class:"cls-badge" });
    function updateBadge(){
      const a = getAssignment();
      badge.textContent = student ? "🏫 " + student.className + " · playing as " + student.name + (a ? " · " + assignLabel(a.city, a.zone) : "") : "";
      paintMine();
    }
    function mountWhenReady(sel, fn){
      const el = document.querySelector(sel);
      if(!el) return setTimeout(()=> mountWhenReady(sel, fn), 100);
      fn(el);
    }
    mountWhenReady("#screen-title .title-buttons", row=>{
      row.append(h("button", { class:"btn", onclick:viewHub }, "🏫 Classroom"), mkMine("btn", false));
      row.after(badge); updateBadge();
    });
    mountWhenReady("#game-controls", el=> el.append(mkMine("icon-btn", true)));
    mountWhenReady("#screen-end .title-buttons", el=> el.append(mkMine("btn", false)));
  
    /* ---------------- hub ---------------- */
    function viewHub(){
      const a = getAssignment();
      show(h("h2", {}, "Classroom"),
        !sb && h("p", { class:"err" }, "Supabase isn't configured. Add your URL and anon key at the top of classroom.js."),
        student
          ? h("p", {}, "You're in " + student.className + (a ? ". Your assignment: " + assignLabel(a.city, a.zone) + " (" + a.scenarioIds.length + " scenarios). Press Quick Play to start." : "."))
          : h("p", {}, "Students join with a class code. Teachers review the ideas students submit."),
        h("div", { class:"row" },
          h("button", { class:"btn primary", onclick:viewStudent }, student ? "🎒 Switch class" : "🎒 I'm a student"),
          h("button", { class:"btn", onclick:viewTeacher }, "🍎 I'm a teacher"),
          student && h("button", { class:"btn primary", onclick:viewMine }, "📋 My ideas" + (newCount ? " (" + newCount + " new)" : "")),
          student && h("button", { class:"btn", onclick:()=>{ student = null; newCount = 0; localStorage.removeItem(LS); updateBadge(); viewHub(); } }, "Leave class"),
          closeBtn()));
    }
  
    /* ---------------- student ---------------- */
    function viewStudent(){
      const code = h("input", { placeholder:"CLASS CODE", maxLength:8, value:student ? student.code : "" });
      const name = h("input", { placeholder:"Your name", maxLength:30, value:student ? student.name : "" });
      const err = h("p", { class:"err" });
      show(h("h2", {}, "Join your class"), h("label", {}, "Class code"), code, h("label", {}, "Your name"), name, err,
        h("div", { class:"row" },
          h("button", { class:"btn primary", onclick:async ()=>{
            err.textContent = "";
            if(!code.value.trim() || !name.value.trim()){ err.textContent = "Enter both a code and your name."; return; }
            try{
              const { data, error } = await sb.from("classes").select("id,name,code,city,zone,scenario_ids").eq("code", code.value.trim().toUpperCase()).maybeSingle();
              if(error || !data) throw new Error("Class code not found.");
              const sameClass = student && student.classId === data.id;
              student = { classId:data.id, className:data.name, code:data.code, name:name.value.trim().slice(0,30),
                key: (sameClass && student.key) || crypto.randomUUID(),
                city:data.city || null, zone:data.zone || null, scenarioIds:data.scenario_ids || null };
              saveStudent();
              if(window.EcoBridge) window.EcoBridge.setName(student.name);
              updateBadge(); refreshNew(); close();
              const a = getAssignment();
              toast("Joined " + data.name + "! Press Quick Play" + (a ? " to play " + assignLabel(a.city, a.zone) + "." : " to start."));
            }catch(e){ err.textContent = e.message || "Couldn't join."; }
          } }, "Join ▶"),
          h("button", { class:"btn", onclick:viewHub }, "◀ Back")));
    }
  
    async function resubmitIdea(r, text, errEl, btn){
      errEl.textContent = "";
      const t = text.trim();
      if(t.split(/\s+/).filter(Boolean).length < 3){ errEl.textContent = "Write at least a short sentence."; return; }
      if(t === (r.idea || "").trim()){ errEl.textContent = "Change your idea first, using your teacher's comment as a guide."; return; }
      btn.disabled = true;
      const { error } = await sb.rpc("resubmit_idea", { p_id:r.id, p_key:student.key, p_idea:t.slice(0, 260) });
      if(error){ btn.disabled = false; errEl.textContent = error.message || "Couldn't resubmit."; return; }
      toast("Sent back to your teacher!");
      refreshNew(); viewMine();
    }
  
    async function viewMine(){
      if(!student){ viewHub(); return; }
      show(h("h2", {}, "My ideas"), h("p", {}, "Loading..."));
      const { data, error } = await sb.rpc("get_my_submissions", { p_key: student.key });
      const done = h("button", { class:"btn", onclick:close }, "✕ Close");
      if(error){ show(h("h2", {}, "My ideas"), h("p", { class:"err" }, error.message), done); return; }
      const seen = seenSet();
      const sign = d => d >= 3 ? "up" : d <= -3 ? "down" : "same";   // same rule the game uses
      const cards = (data || []).map(r=>{
        const reviewed = r.status !== "pending";
        const isNew = reviewed && !seen.has(rowKey(r));
        const needsRev = r.status === "needs_revision";
        const revs = r.revision_count || 0;
        const badgeTxt = !reviewed ? "⏳ Waiting for your teacher"
          : needsRev ? "↩ Your teacher asked you to revise"
          : r.status === "approved" ? "✅ Reviewed" : "📝 Reviewed (not used in the game)";
        let stats = null;
        if(r.teacher_effects && !needsRev){
          let right = 0;
          const chips = STATS.map(k=>{
            const actual = Number(r.teacher_effects[k]) || 0, guess = (r.predictions || {})[k];
            const ok = guess === sign(actual); if(ok) right++;
            return h("span", { class:"cls-chip " + (ok ? "ok" : "no") },
              NAMES[k] + ": you " + (ARROW[guess] || "?") + " / actual " + (actual > 0 ? "+" : "") + actual + (ok ? " ✓" : " ✗"));
          });
          stats = h("div", {}, h("b", {}, "Status bar predictions: " + right + "/4 right"), h("div", {}, chips));
        }
        // revise form
        let reviseForm = null;
        if(needsRev){
          const left = MAX_REVISIONS - revs;
          if(left <= 0){
            reviseForm = h("p", { class:"cls-hint" }, "You've used all " + MAX_REVISIONS + " revisions. Talk to your teacher about next steps.");
          } else {
            const ta = h("textarea", { rows:3, maxLength:260 }, ""); ta.value = r.idea;
            const err = h("p", { class:"err" });
            const btn = h("button", { class:"btn primary" }, "Send revised idea ▶");
            btn.addEventListener("click", ()=> resubmitIdea(r, ta.value, err, btn));
            reviseForm = h("div", {}, h("label", {}, "Rewrite your idea (" + left + " revision" + (left > 1 ? "s" : "") + " left):"), ta, err, h("div", { class:"row" }, btn));
          }
        }
        const hist = Array.isArray(r.history) ? r.history : [];
        return h("div", { class:"cls-sub" + (isNew ? " new" : "") + (needsRev ? " revise" : "") },
          h("div", { class:"meta" }, new Date(r.created_at).toLocaleDateString(), " · ", h("span", { class:"cls-st " + (reviewed ? r.status : "pending") }, badgeTxt),
            revs > 0 && (" · Revision " + revs), isNew && h("span", { class:"cls-new-tag" }, "NEW")),
          h("div", { class:"q" }, h("b", {}, r.scenario_title)),
          h("div", { class:"idea" }, r.idea),
          r.teacher_edit && r.teacher_edit !== r.idea && h("div", {}, h("b", {}, "Teacher's version: "), r.teacher_edit),
          r.teacher_comment && h("div", { class:"idea" }, h("b", {}, "Teacher comment: "), r.teacher_comment),
          hist.length > 0 && h("div", {}, h("div", { class:"meta" }, "Earlier versions:"),
            hist.map((x,i)=> h("div", { class:"old" }, (i + 1) + ". " + x.idea + (x.comment ? "  (Teacher said: " + x.comment + ")" : "")))),
          reviseForm,
          !reviewed && h("div", { class:"meta" }, "Your arrows so far: " + STATS.map(k=> NAMES[k] + " " + (ARROW[(r.predictions || {})[k]] || "?")).join("  ")),
          stats);
      });
      // everything reviewed has now been seen
      try{
        const keep = seenSet();
        (data || []).forEach(r=>{ if(r.status !== "pending") keep.add(rowKey(r)); });
        localStorage.setItem(SEEN, JSON.stringify([...keep]));
      }catch(e){}
      newCount = 0; paintMine();
      show(h("h2", {}, "My ideas"),
        cards.length ? cards : h("p", {}, "You haven't submitted any ideas yet. Play a scenario and write your plan first."),
        h("div", { class:"row" }, h("button", { class:"btn", onclick:viewMine }, "↻ Refresh"), done));
    }
  
    /* API used by the game (index.html) */
    function isStudentJoined(){ return !!(student && sb); }
    function submitIdea(p){
      const id = crypto.randomUUID();
      const row = { id, class_id:student.classId, student_name:student.name, student_key:student.key,
        scenario_id:p.scenarioId, scenario_title:p.scenarioTitle, question:p.question, idea:p.idea, predictions:p.predictions };
      pending[id] = sb.from("submissions").insert(row).then(({ error })=>{
        if(error){ console.error("submit failed", error); toast("Couldn't save your idea (check connection)."); }
      });
      return id;
    }
    async function onChoice(id, d){
      await pending[id];
      const { error } = await sb.rpc("record_choice", { p_id:id, p_key:student.key, p_label:d.chosenLabel, p_index:d.chosenIndex, p_changes:d.actualChanges });
      if(error) console.error("choice save failed", error);
    }
    async function loadApprovedOptions(scenarioId){
      if(!isStudentJoined()) return [];
      const { data, error } = await sb.from("class_options").select("label,effects,fact").eq("class_id", student.classId).eq("scenario_id", scenarioId);
      if(error){ console.error(error); return []; }
      return data || [];
    }
  
    /* ---------------- teacher ---------------- */
    function viewTeacher(){
      sb.auth.getSession().then(({ data })=> data.session ? viewDash() : viewLogin());
    }
    function viewLogin(){
      const email = h("input", { type:"email", placeholder:"Email" }), pw = h("input", { type:"password", placeholder:"Password (6+ characters)" });
      const err = h("p", { class:"err" });
      const go = fn => async ()=>{ err.textContent = ""; const { error } = await fn(); if(error) err.textContent = error.message; else viewTeacher(); };
      show(h("h2", {}, "Teacher sign in"), email, h("div", { class:"row" }, pw), err,
        h("div", { class:"row" },
          h("button", { class:"btn primary", onclick:go(()=> sb.auth.signInWithPassword({ email:email.value, password:pw.value })) }, "Sign in"),
          h("button", { class:"btn", onclick:go(()=> sb.auth.signUp({ email:email.value, password:pw.value })) }, "Create account"),
          h("button", { class:"btn", onclick:viewHub }, "◀ Back")),
        h("p", {}, "If sign-up says to confirm your email, confirm it, then sign in."));
    }
  
    /* --- create a class: pick ONE city + ecosystem + scenarios --- */
    function viewNewClass(){
      const B = bridge();
      const name = h("input", { placeholder:"Class name (e.g. Period 3 - Houston)", maxLength:60 });
      const citySel = h("select", { onchange:fillZones }, B.CITY_ORDER.map(id=> h("option", { value:id }, B.CITIES[id].name + ", " + B.CITIES[id].state)));
      const zoneSel = h("select", { onchange:fillList });
      const list = h("div", { class:"cls-list" });
      const err = h("p", { class:"err" });
      function fillZones(){
        B.setCity(citySel.value);
        const c = B.CITIES[citySel.value];
        zoneSel.replaceChildren(...Object.keys(c.zones).map(z=> h("option", { value:z, selected:z === c.start }, c.zones[z].name)));
        fillList();
      }
      function fillList(){
        const evs = (B.BIOMES[zoneSel.value] || {}).events || [];
        list.replaceChildren(...evs.map(ev=> h("label", { class:"cls-pickrow" }, h("input", { type:"checkbox", value:ev.id, checked:true }), ev.title)));
      }
      const setAll = on => ()=> list.querySelectorAll("input").forEach(i=>{ i.checked = on; });
      fillZones();
      show(h("h2", {}, "New class"),
        h("p", { class:"cls-hint" }, "Every student in this class plays the same city, ecosystem, and scenarios. That keeps their ideas grouped by scenario for you. Make one class per assignment."),
        h("label", {}, "Class name"), name,
        h("label", {}, "City"), citySel,
        h("label", {}, "Ecosystem"), zoneSel,
        h("label", {}, "Scenarios students will play (4 to 6 works well):"),
        h("div", { class:"row" }, h("button", { class:"btn", onclick:setAll(true) }, "Select all"), h("button", { class:"btn", onclick:setAll(false) }, "Clear")),
        list, err,
        h("div", { class:"row" },
          h("button", { class:"btn primary", onclick:async ()=>{
            err.textContent = "";
            const ids = [...list.querySelectorAll("input:checked")].map(i=> i.value);
            if(!name.value.trim()){ err.textContent = "Give the class a name."; return; }
            if(ids.length < 3){ err.textContent = "Pick at least 3 scenarios."; return; }
            const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; let code = ""; for(let i=0;i<6;i++) code += chars[Math.floor(Math.random()*chars.length)];
            const { data, error } = await sb.from("classes").insert({ name:name.value.trim(), code, city:citySel.value, zone:zoneSel.value, scenario_ids:ids }).select().single();
            if(error){ err.textContent = error.message; return; }
            T.cls = data; T.scn = "all"; toast("Class created. Code: " + code); viewDash();
          } }, "Create class"),
          h("button", { class:"btn", onclick:viewDash }, "◀ Cancel")));
    }
  
    async function viewDash(){
      const { data:classes, error } = await sb.from("classes").select("*").order("created_at", { ascending:false });
      if(error){ show(h("p", { class:"err" }, error.message), closeBtn()); return; }
      const mine = classes || [];
      if(!T.cls || !mine.find(c=> c.id === T.cls.id)) T.cls = mine[0] || null;
      const sel = h("select", { onchange:()=>{ T.cls = mine.find(c=> c.id === sel.value); T.scn = "all"; viewDash(); } }, mine.map(c=> h("option", { value:c.id, selected:T.cls && c.id === T.cls.id }, c.name)));
      const head = [h("h2", {}, "Teacher dashboard"),
        h("div", { class:"row" }, mine.length && sel,
          h("button", { class:"btn primary", onclick:viewNewClass }, "+ New class"),
          h("button", { class:"btn", onclick:async ()=>{ await sb.auth.signOut(); T.cls = null; viewHub(); } }, "Sign out"), closeBtn())];
      if(!T.cls){ show(...head, h("p", {}, "Create your first class to get a join code.")); return; }
      head.push(h("p", {}, "Students join with code: ", h("span", { class:"cls-code" }, T.cls.code)));
      head.push(h("p", { class:"cls-hint" }, T.cls.city
        ? "Assignment: " + (assignLabel(T.cls.city, T.cls.zone) || T.cls.city) + " · " + (T.cls.scenario_ids || []).length + " scenarios"
        : "Open class: students pick their own city and ecosystem. Create a new class to lock one in."));
      const list = h("div", {});
      const scnSel = h("select", { onchange:()=>{ T.scn = scnSel.value; renderSubs(list, tabs); } });
      const tabs = h("div", { class:"row" }, FILTERS.map(([k,l])=>
        h("button", { class:"btn" + (T.filter === k ? " primary" : ""), onclick:()=>{ T.filter = k; renderSubs(list, tabs); } }, l)),
        h("button", { class:"btn", onclick:()=> refresh(list, tabs) }, "↻ Refresh"), scnSel);
      show(...head, tabs, list);
      await refresh(list, tabs);
      T.timer = setInterval(()=>{ if(overlay.classList.contains("on")) refresh(list, tabs); }, 10000);
    }
    async function refresh(list, tabs){
      if(!T.cls) return;
      const [s, o] = await Promise.all([
        sb.from("submissions").select("*").eq("class_id", T.cls.id).order("created_at", { ascending:false }),
        sb.from("class_options").select("id,submission_id").eq("class_id", T.cls.id)]);
      if(s.error){ list.replaceChildren(h("p", { class:"err" }, "Couldn't load submissions: " + s.error.message)); return; }
      T.subs = s.data || []; T.opts = o.data || []; renderSubs(list, tabs);
    }
    function renderSubs(list, tabs){
      [...tabs.querySelectorAll(".btn")].forEach((b,i)=>{ if(i < FILTERS.length) b.classList.toggle("primary", FILTERS[i][0] === T.filter); });
      // scenario filter, with a pending count for each
      const byScn = {};
      T.subs.forEach(s=>{ const o = byScn[s.scenario_id] || (byScn[s.scenario_id] = { title:s.scenario_title, n:0, pend:0 }); o.n++; if(s.status === "pending") o.pend++; });
      if(T.scn !== "all" && !byScn[T.scn]) T.scn = "all";
      const sel = tabs.querySelector("select");
      if(sel){
        sel.replaceChildren(h("option", { value:"all" }, "All scenarios"),
          ...Object.keys(byScn).map(id=> h("option", { value:id }, byScn[id].title + " (" + byScn[id].pend + " pending / " + byScn[id].n + ")")));
        sel.value = T.scn;
      }
      const subs = T.subs.filter(x=> (T.filter === "all" || x.status === T.filter) && (T.scn === "all" || x.scenario_id === T.scn));
      if(!subs.length){ list.replaceChildren(h("p", {}, "No submissions here yet. They appear as students submit.")); return; }
      const groups = {};
      subs.forEach(s=> (groups[s.scenario_id] = groups[s.scenario_id] || []).push(s));
      const pend = g=> g.filter(x=> x.status === "pending").length;
      const out = [];
      Object.keys(groups).sort((a,b)=> pend(groups[b]) - pend(groups[a])).forEach(id=>{
        const g = groups[id].slice().sort((a,b)=> (b.status === "pending") - (a.status === "pending"));
        const sentBack = g.filter(x=> x.status === "needs_revision").length;
        out.push(h("div", { class:"cls-group" }, g[0].scenario_title + " · " + g.length + " idea" + (g.length > 1 ? "s" : "") + " · " + pend(g) + " pending" + (sentBack ? " · " + sentBack + " sent back" : "")));
        g.forEach(s=> out.push(card(s)));
      });
      list.replaceChildren(...out);
    }
    async function setStatus(id, status){
      const { error } = await sb.from("submissions").update({ status, reviewed_at:new Date().toISOString() }).eq("id", id);
      if(error) return toast(error.message);
      if(status !== "approved") await sb.from("class_options").delete().eq("submission_id", id);
      T.opts = T.opts.filter(o=> o.submission_id !== id);
      const s = T.subs.find(x=> x.id === id); s.status = status; rerender();
    }
    function rerender(){ const list = box.lastChild, tabs = list.previousSibling; renderSubs(list, tabs); }
    function card(s){
      const inGame = T.opts.some(o=> o.submission_id === s.id);
      const pr = s.predictions || {};
      const hist = Array.isArray(s.history) ? s.history : [];
      const revs = s.revision_count || 0;
      const waiting = s.status === "needs_revision";
      return h("div", { class:"cls-sub" + (waiting ? " revise" : "") },
        h("div", { class:"meta" }, h("b", {}, s.student_name), " · ", new Date(s.created_at).toLocaleString(), " ",
          h("span", { class:"cls-st " + s.status }, statusText(s.status)),
          revs > 0 && (" · Revision " + revs), inGame && " ✓ in game"),
        h("div", { class:"idea" }, s.teacher_edit ? [s.teacher_edit, h("div", { class:"meta" }, "Original: " + s.idea)] : s.idea),
        hist.length > 0 && h("div", {}, h("div", { class:"meta" }, "Earlier versions:"),
          hist.map((x,i)=> h("div", { class:"old" }, (i + 1) + ". " + x.idea + (x.comment ? "  (You said: " + x.comment + ")" : "")))),
        waiting && h("div", { class:"meta" }, "Waiting for the student to revise."),
        h("div", {}, "Student's prediction: ", STATS.map(k=> h("span", { class:"cls-chip" }, NAMES[k] + " " + (ARROW[pr[k]] || "?")))),
        h("div", {}, "Closest option picked: ", h("b", {}, s.chosen_label || "(not picked yet)")),
        h("div", { class:"row" },
          h("button", { class:"btn primary", onclick:()=> editor(s) }, s.teacher_effects ? "✎ Edit review" : "📝 Review & set numbers"),
          h("button", { class:"btn", onclick:()=> setStatus(s.id, "not_selected") }, "✕ Decline"),
          inGame && h("button", { class:"btn", onclick:async ()=>{ await sb.from("class_options").delete().eq("submission_id", s.id); T.opts = T.opts.filter(o=> o.submission_id !== s.id); rerender(); } }, "Remove from game")));
    }
  
    /* wording editor + effects. Numbers start BLANK: the student only guessed arrows. */
    async function editor(s){
      const { data:existing } = await sb.from("class_options").select("*").eq("submission_id", s.id).maybeSingle();
      const pr = s.predictions || {};
      const label = h("textarea", { rows:2, maxLength:140, id:"cls-edit" }, "");
      label.value = (existing && existing.label) || s.teacher_edit || s.idea;
      const comment = h("textarea", { rows:3, maxLength:400, placeholder:"Feedback the student will see (required if you send it back to revise)" }, "");
      comment.value = s.teacher_comment || "";
      const fact = h("textarea", { rows:3 }, "");
      fact.value = (existing && existing.fact) || "Your classmate came up with this idea. Think about who benefits, who pays, and what happens to the land over time.";
      const start = s.teacher_effects || (existing && existing.effects) || null;
      const nums = {}, tags = {};
      const sign = d => d >= 3 ? "up" : d <= -3 ? "down" : "same";
      const tagFor = k=>{
        const v = nums[k].value.trim();
        if(v === ""){ tags[k].textContent = ""; return; }
        const act = sign(Number(v) || 0);
        tags[k].textContent = act === pr[k] ? "✓ matches their guess" : "✗ they guessed " + (ARROW[pr[k]] || "?");
      };
      const eff = h("div", { class:"cls-grid" }, STATS.map(k=>{
        nums[k] = h("input", { type:"number", min:-30, max:30, placeholder:"±", value: start && start[k] != null ? String(start[k]) : "", oninput:()=> tagFor(k) });
        tags[k] = h("div", { class:"meta" });
        return h("div", {}, h("label", {}, NAMES[k]), h("div", { class:"meta" }, "Student guessed " + (ARROW[pr[k]] || "?")), nums[k], tags[k]);
      }));
      STATS.forEach(tagFor);
      const err = h("p", { class:"err" });
      const canRevise = (s.revision_count || 0) < MAX_REVISIONS;
  
      async function save(status, addToGame){
        err.textContent = "";
        const wording = label.value.trim();
        if(!wording){ err.textContent = "Option text can't be empty."; return; }
        if(status === "needs_revision" && !comment.value.trim()){ err.textContent = "Tell the student what to change before sending it back."; return; }
        const raw = STATS.map(k=> nums[k].value.trim()), filled = raw.filter(v=> v !== "").length;
        if(filled > 0 && filled < 4){ err.textContent = "Fill in all four numbers, or leave all four blank."; return; }
        if(status === "approved" && filled < 4){ err.textContent = "Set all four numbers before approving."; return; }
        let effects = null;
        if(filled === 4){ effects = {}; STATS.forEach(k=> effects[k] = Math.max(-30, Math.min(30, Math.round(Number(nums[k].value) || 0)))); }
        // when sending back, don't store a rewritten version or numbers: the student's own revision is what gets reviewed next
        const upd = status === "needs_revision"
          ? { status, teacher_edit:null, teacher_comment:comment.value.trim(), teacher_effects:null, reviewed_at:new Date().toISOString() }
          : { status, teacher_edit:wording, teacher_comment:comment.value.trim() || null, teacher_effects:effects, reviewed_at:new Date().toISOString() };
        let r = await sb.from("submissions").update(upd).eq("id", s.id);
        if(r.error){ err.textContent = r.error.message; return; }
        if(status === "approved" && (addToGame || existing)){      // keep an already-added option in sync
          const row = { class_id:T.cls.id, scenario_id:s.scenario_id, label:wording, effects, fact:fact.value.trim(), submission_id:s.id };
          r = await (existing ? sb.from("class_options").update(row).eq("id", existing.id) : sb.from("class_options").insert(row));
          if(r.error){ err.textContent = r.error.message; return; }
        } else if(status !== "approved" && existing){
          await sb.from("class_options").delete().eq("id", existing.id);   // not selected / sent back: make sure it's not in the game
        }
        toast(status === "needs_revision" ? "Sent back to the student." : addToGame && status === "approved" ? "Saved and added to game!" : "Feedback saved!"); viewDash();
      }
  
      show(h("h2", {}, "Review idea"),
        h("div", { class:"cls-sub" }, h("div", { class:"q" }, s.scenario_title), h("div", { class:"idea" }, s.idea)),
        h("label", {}, "Option text students will see (edit freely):"), label,
        h("label", {}, "Actual effects (−30 to +30). You set these:"),
        h("p", { class:"cls-hint" }, "Students only picked arrows (▲ better, ● same, ▼ worse). In the game, +3 or more counts as ▲, −3 or less as ▼, and anything in between as ●. Required before approving."),
        eff,
        h("label", {}, "Comment for the student:"), comment,
        h("label", {}, "“Why it matters” text (used if added to the game):"), fact,
        err,
        h("div", { class:"row" },
          h("button", { class:"btn primary", onclick:()=> save("approved", true) }, "➕ Save & add to game"),
          h("button", { class:"btn", onclick:()=> save("approved", false) }, "👍 Approve, feedback only"),
          canRevise
            ? h("button", { class:"btn", onclick:()=> save("needs_revision", false) }, "↩ Send back to revise")
            : h("span", { class:"cls-hint" }, "Revision limit reached (" + MAX_REVISIONS + ")."),
          h("button", { class:"btn", onclick:()=> save("not_selected", false) }, "✕ Not selected + feedback"),
          h("button", { class:"btn", onclick:viewDash }, "◀ Cancel")));
    }
  
    window.EcoClassroom = { isStudentJoined, submitIdea, onChoice, loadApprovedOptions, getAssignment, openMyIdeas:viewMine };
  
    // on page load: refresh the class assignment and the "new feedback" count
    if(student && sb){ refreshAssignment(); refreshNew(); setInterval(refreshNew, 60000); }
  })();