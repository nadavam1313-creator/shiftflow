// ShiftFlow — zones, tasks, history
import {
  html, useState, useMemo, sb, q, toast, Spinner, ErrorBox, useLoad, isManagerRole, CATEGORIES, stationLabel,
  todayIL, formatTime, PHASES, Modal, NoAccess, safeUrl, isPaused, LAUNCH_LABEL, isFreshPhoto, stampPhoto, getLocation,
} from "./lib.js";

const MIN_MINUTES_BETWEEN_COMPLETIONS = 30;
// each place has its own logo
const CATEGORY_STYLE = {
  "באולינג": { logo: "logo-bowling.png", brand: "Bowling Park", cls: "c-bowling" },
  "ג'ימבורי": { logo: "logo-walter.png", brand: "וולטר פארק", cls: "c-walter" },
  "פייב": { logo: "logo-five.png", brand: "FIVE Club Events", cls: "c-five" },
};

function visibleZones(zones, profile) {
  if (isManagerRole(profile.role)) return zones;
  const allowed = profile.allowed_zones || [];
  return zones.filter((z) => allowed.includes(z.id));
}

export function Home({ profile }) {
  const { loading, error, data, reload } = useLoad(() => q(sb.from("zones").select("id,category")), []);
  if (loading) return html`<${Spinner} />`;
  if (error) return html`<${ErrorBox} error=${error} retry=${reload} />`;
  const zones = visibleZones(data, profile);
  const cats = CATEGORIES.filter((c) => zones.some((z) => z.category === c));
  return html`<div class="stack">
    <div><h2>בחר רובריקה</h2><p class="muted">בחר את האזור שברצונך לנהל</p></div>
    ${cats.length === 0
      ? html`<div class="empty"><p class="big">אין אזורים מורשים</p><p class="muted">פנה למנהל כדי לקבל גישה לאזורים</p></div>`
      : cats.map((c) => {
          const st = CATEGORY_STYLE[c] || { logo: "logo-bowling.png", brand: "", cls: "c-bowling" };
          return html`<a class=${"cat-card " + st.cls} href=${"#/category/" + encodeURIComponent(c)}>
            <img class="cat-logo" src=${st.logo} alt=${st.brand} />
            <div><b>${c}</b><small><bdi>${st.brand}</bdi> · ${zones.filter((z) => z.category === c).length} אזורים</small></div>
            <span class="chev">‹</span>
          </a>`;
        })}
  </div>`;
}

export function Category({ profile, name }) {
  const today = todayIL();
  const { loading, error, data, reload } = useLoad(async () => {
    const [zones, tasks, comps] = await Promise.all([
      q(sb.from("zones").select("*").eq("category", name).order("sort_order")),
      q(sb.from("tasks").select("id,zone_id")),
      q(sb.from("task_completions").select("zone_id,task_id,status").eq("shift_date", today)),
    ]);
    return { zones, tasks, comps };
  }, [name]);
  if (loading) return html`<${Spinner} />`;
  if (error) return html`<${ErrorBox} error=${error} retry=${reload} />`;
  const zones = visibleZones(data.zones, profile);
  return html`<div class="stack">
    <div class="row gap"><a class="back" href="#/">→</a>
      <div class="place-head grow">${CATEGORY_STYLE[name] && html`<img src=${CATEGORY_STYLE[name].logo} alt="" />`}
        <div><h2>${name}</h2><p class="muted">${CATEGORY_STYLE[name]?.brand && html`<bdi>${CATEGORY_STYLE[name].brand}</bdi> · `}${zones.length} אזורים</p></div></div></div>
    ${zones.length === 0 && html`<div class="empty"><p>אין אזורים עדיין</p></div>`}
    ${zones.map((z) => {
      const total = data.tasks.filter((t) => t.zone_id === z.id).length;
      const done = new Set(data.comps.filter((c) => c.zone_id === z.id && c.status === "done").map((c) => c.task_id)).size;
      const pct = total ? Math.round((done / total) * 100) : 0;
      return html`<a class="zone-card" href=${"#/zone/" + z.id}>
        <div class="row between"><b>${z.name}</b><span class=${"pill " + (total && done === total ? "ok" : "")}>${done}/${total}</span></div>
        <div class="bar"><div style=${`width:${pct}%`} class=${pct === 100 ? "full" : ""}></div></div>
      </a>`;
    })}
  </div>`;
}

export function ZoneTasks({ profile, zoneId }) {
  const today = todayIL();
  const [phase, setPhase] = useState(null);
  const { loading, error, data, reload, setData } = useLoad(async () => {
    const [zone, tasks, comps, station] = await Promise.all([
      q(sb.from("zones").select("*").eq("id", zoneId).maybeSingle()),
      q(sb.from("tasks").select("*").eq("zone_id", zoneId).order("sort_order")),
      q(sb.from("task_completions").select("*").eq("zone_id", zoneId).eq("shift_date", today)),
      sb.rpc("station_info", { p_zone: zoneId }).then((r) => r.data || null, () => null),
    ]);
    return { zone, tasks, comps, station };
  }, [zoneId]);

  if (loading) return html`<${Spinner} />`;
  if (error) return html`<${ErrorBox} error=${error} retry=${reload} />`;
  if (!data.zone) return html`<div class="empty"><p>אזור לא נמצא</p></div>`;
  const mgr = isManagerRole(profile.role);
  if (!mgr && !(profile.allowed_zones || []).includes(zoneId)) return html`<${NoAccess} />`;

  const { zone, tasks, comps, station } = data;
  const activePhase = phase || PHASES.find((p) => tasks.some((t) => t.shift_phases.includes(p))) || PHASES[0];
  // one completion per task per day per shift phase
  const compFor = (taskId) => comps.find((c) => c.task_id === taskId && c.shift_phase === activePhase);
  const doneIds = new Set(comps.filter((c) => c.status === "done").map((c) => c.task_id));
  const doneCount = tasks.filter((t) => doneIds.has(t.id)).length;
  const phaseTasks = tasks.filter((t) => t.shift_phases.includes(activePhase));
  // a task is done once an hour, by one employee: a mark of it (in any part of the shift) in the last 60 minutes locks it
  // restrooms may repeat every hour; every other task only once every 3 hours (also enforced on the server)
  const gapMin = zone?.name?.includes("שירותים") ? 60 : 180;
  const gapLabel = gapMin === 60 ? "שעה" : "3 שעות";
  const recentDone = (taskId, exceptId) => comps
    .filter((c) => c.task_id === taskId && c.id !== exceptId && c.status === "done" && !c.void_reason && Date.now() - new Date(c.updated_at).getTime() < gapMin * 60000)
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))[0];

  // station zones: at the opening and during the shift only whoever is placed on that station today may mark; end of shift is open to all
  const END_PHASE = "סוף משמרת";
  const stName = station ? stationLabel(station.station) : "";
  const stationLocked = !!station && !station.allowed && activePhase !== END_PHASE;
  const stationMsg = stationLocked ? `🎯 משימת עמדת ${stName} — היום רק ${station.names.join(", ")} ${station.names.length > 1 ? "יכולים" : "יכול/ה"} לבצע. בסוף המשמרת פתוח לכולם` : null;

  const update = async (task, updates) => {
    const existing = compFor(task.id);
    if (stationLocked && updates.status === "done") { toast(stationMsg, "bad"); return false; }
    // 30-minute rule only for marking the same thing again (switching between "done" variants is allowed)
    if (updates.status === "done" && existing?.status === "done" && !updates.photo_url && (updates.notes ?? null) === (existing.notes ?? null)) {
      const mins = (Date.now() - new Date(existing.updated_at).getTime()) / 60000;
      if (mins < MIN_MINUTES_BETWEEN_COMPLETIONS) {
        toast(`לא ניתן לסמן שוב — יש להמתין עוד ${Math.ceil(MIN_MINUTES_BETWEEN_COMPLETIONS - mins)} דקות`, "bad");
        return false;
      }
    }
    const recent = updates.status === "done" && existing?.status !== "done" && recentDone(task.id, existing?.id);
    if (recent && !mgr) {
      toast(`המשימה כבר סומנה כבוצעה ב-${formatTime(recent.updated_at)} — אפשר לבצע אותה שוב רק ${gapLabel} אחרי`, "bad");
      return false;
    }
    if (existing && existing.completed_by !== profile.email && !mgr) {
      toast("המשימה כבר סומנה ע״י עובד אחר", "bad");
      return false;
    }
    // every mark carries the phone's location (required for employees, checked against the park)
    let loc = null;
    try { loc = await getLocation(); } catch (e) {
      if (!mgr) { toast(e.message, "bad"); return false; }
    }
    const row = { ...updates, updated_at: new Date().toISOString(), ...(loc ? { lat: loc.lat, lng: loc.lng, loc_accuracy: loc.accuracy } : {}) };
    try {
      let saved;
      if (existing) {
        saved = await q(sb.from("task_completions").update(row).eq("id", existing.id).select().single());
      } else {
        saved = await q(sb.from("task_completions").insert({
          task_id: task.id, zone_id: zone.id, shift_date: today,
          shift_phase: activePhase, completed_by: profile.email, ...row,
        }).select().single());
      }
      setData((d) => ({ ...d, comps: [...d.comps.filter((c) => c.id !== saved.id), saved] }));
      return true;
    } catch (e) {
      toast(e.code === "23505" ? "מישהו אחר כבר סימן את המשימה הזאת — רעננו את הדף" : e.code === "P0001" ? e.message : "השמירה נכשלה: " + e.message, "bad");
      return false;
    }
  };

  return html`<div class="stack">
    <div class="row gap">
      <a class="back" href=${"#/category/" + encodeURIComponent(zone.category)}>→</a>
      <div class="grow"><h2>${zone.name}</h2><p class="muted">${doneCount}/${tasks.length} משימות הושלמו היום</p></div>
    </div>
    ${tasks.length > 0 && html`<div class="bar"><div style=${`width:${(doneCount / tasks.length) * 100}%`} class=${doneCount === tasks.length ? "full" : ""}></div></div>`}
    <div class="tabs">${PHASES.map((p) => html`<button class=${p === activePhase ? "on" : ""} onClick=${() => setPhase(p)}>${p}</button>`)}</div>
    ${station && station.names.length > 0 && html`<div class=${"note small " + (stationLocked ? "warn" : "")}>🎯 <b>עמדת ${stName}</b> — משובצים היום: ${station.names.join(", ")}${station.mine ? " (את/ה)" : ""}.
      משימות הפתיחה ובמהלך המשמרת — רק למי שמשובץ לעמדה. <b>סוף משמרת — פתוח לכולם.</b></div>`}
    ${phaseTasks.some((t) => t.requires_photo && (t.extra?.photo_count || 1) > 1) && html`<div class="note small">📸 <b>משימות עם כמה תמונות:</b> צריך לצלם תמונות <b>שונות</b> — כל תמונה ממקום או פריט אחר. למשל: בהחלפת פחים מצלמים כל פח בנפרד, ברב מרחב מצלמים כמה אזורים שונים במתקן. המשימה נחשבת כבוצעה רק אחרי שצולמו כל התמונות.</div>`}
    ${phaseTasks.length === 0
      ? html`<div class="empty"><p>אין משימות לשלב זה</p></div>`
      : phaseTasks.map((t) => {
          const c = compFor(t.id);
          const lockedByOther = !!c && c.completed_by !== profile.email && !mgr;
          const recent = !mgr && c?.status !== "done" && recentDone(t.id, c?.id);
          const hourLock = stationMsg && c?.status !== "done" ? stationMsg : recent ? `⏱️ ✓ בוצעה ב-${formatTime(recent.updated_at)}${recent.completed_by !== profile.email ? " ע״י עובד אחר" : ""} · אפשר לבצע שוב אחרי ${formatTime(new Date(new Date(recent.updated_at).getTime() + gapMin * 60000).toISOString())}` : null;
          return html`<${TaskItem} key=${t.id + activePhase} task=${t} completion=${c} lockedByOther=${lockedByOther} hourLock=${hourLock} paused=${isPaused(profile)} who=${profile.full_name || profile.email} onUpdate=${(u) => update(t, u)} />`;
        })}
  </div>`;
}

function TaskItem({ task, completion, lockedByOther, hourLock, paused, who, onUpdate }) {
  const [busy, setBusy] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const status = completion?.status;
  const photo = safeUrl(completion?.photo_url);
  const photos = (completion?.photo_urls?.length ? completion.photo_urls : completion?.photo_url ? [completion.photo_url] : []).map(safeUrl).filter(Boolean);
  // how many different photos this task needs (set per task); photos taken so far are kept on the phone until all are in
  const need = task.requires_photo ? Math.max(1, Number(task.extra?.photo_count) || 1) : 0;
  const pendKey = `sf-shots-${task.id}-${todayIL()}`;
  const [pending, setPending] = useState(() => { try { return JSON.parse(localStorage.getItem(pendKey) || "[]"); } catch { return []; } });
  const savePending = (list) => { setPending(list); try { list.length ? localStorage.setItem(pendKey, JSON.stringify(list)) : localStorage.removeItem(pendKey); } catch {} };
  // optional second way to complete a task, e.g. "checked — nothing to refill" (set per task by the manager)
  const altLabel = (task.extra?.alt_done_label || "").trim();
  const altPoints = Math.round((task.points || 0) / 2); // the alternative marking is worth half the points

  const mark = async (newStatus, extra = {}) => {
    setBusy(true);
    await onUpdate({ status: newStatus, ...extra });
    setBusy(false);
  };

  const uploadPhoto = async (input) => {
    const file = input.files && input.files[0];
    input.value = ""; // allow picking the same file again
    if (!file) return;
    setBusy(true);
    try {
      // live photos only: a picture from the gallery (older than a few minutes) is refused
      if (!(await isFreshPhoto(file))) {
        toast("אפשר להעלות רק תמונה שצולמה עכשיו במצלמה — לא מהגלריה", "bad");
        return;
      }
      const small = await stampPhoto(file, who || "");
      const isJpeg = small !== file || /jpe?g$/i.test(file.name);
      const ext = isJpeg ? "jpg" : (file.name.split(".").pop() || "jpg").toLowerCase();
      const path = `${todayIL()}/${task.id}-${Date.now()}.${ext}`;
      const { error } = await sb.storage.from("task-photos").upload(path, small, { contentType: isJpeg ? "image/jpeg" : file.type });
      if (error) throw error;
      const url = sb.storage.from("task-photos").getPublicUrl(path).data.publicUrl;
      if (need > 1) {
        const list = [...pending, url];
        if (list.length < need) {
          savePending(list);
          toast(`תמונה ${list.length} מתוך ${need} נשמרה — צלמו עוד ${need - list.length} במקום אחר`);
          return;
        }
        const ok = await onUpdate({ status: "done", photo_url: list[0], photo_urls: list, notes: null, alt_done: false });
        if (ok !== false) { savePending([]); toast(`כל ${need} התמונות נשמרו — המשימה סומנה כבוצעה ✓`); }
        return;
      }
      const ok = await onUpdate({ status: "done", photo_url: url, photo_urls: [url], notes: null, alt_done: false });
      if (ok !== false) toast("התמונה נשמרה — המשימה סומנה כבוצעה ✓");
    } catch (e) {
      toast("העלאת התמונה נכשלה: " + e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  return html`<div class=${"task " + (status === "done" ? "done" : status === "not_done" ? "notdone" : "")}>
    <div class="row between gap">
      <div class="grow">
        <b>${task.title}</b>
        ${task.description && html`<p class="muted small">${task.description}</p>`}
        ${completion && html`<p class="small muted">${status === "done" ? "✓ בוצע" : "✗ לא בוצע"} · ${completion.completed_by} · ${formatTime(completion.updated_at)}</p>`}
        ${completion?.notes && html`<p class="small note-line">📝 ${completion.notes}</p>`}
        ${completion?.void_reason && html`<p class="small warn-text">🚫 לא נספר: ${completion.void_reason}</p>`}
        ${status === "done" && (completion?.photos_needed || 0) > 0 && html`<p class=${"small " + (completion.photo_review === "rejected" ? "warn-text" : "muted")}>${completion.photo_review === "approved" ? "✓ התמונות אושרו — הנקודות נספרו" : completion.photo_review === "rejected" ? `✗ המנהל דחה את המשימה${completion.review_note ? ` — ${completion.review_note}` : ""}. בצעו שוב וצלמו מחדש` : "⏳ ממתין לאישור המנהל על התמונות — הנקודות ייספרו אחרי האישור"}</p>`}
        ${completion?.off_schedule && html`<p class="small warn-text">${completion.review_status === "approved" ? "✓ אושר ע״י המנהל" : completion.review_status === "rejected" ? "✗ נדחה ע״י המנהל — לא נספרות נקודות" : "⏳ לא היית משובץ במשמרת — ממתין לאישור מנהל לפני שהנקודות נספרות"}</p>`}
      </div>
      <div class="stack-xs">
        <span class="pill">${task.points} נק׳</span>
        ${task.requires_photo && html`<span class="pill warn">📷 ${need > 1 ? `${need} תמונות` : "חובה"}</span>`}
      </div>
    </div>
    ${paused
      ? html`<p class="small muted" style="margin-top:8px">⏸️ סימון משימות ייפתח ב${LAUNCH_LABEL}</p>`
      : lockedByOther
      ? html`<p class="small muted" style="margin-top:8px">🔒 סומן ע״י עובד אחר</p>`
      : hourLock
      ? html`<p class="small muted" style="margin-top:8px">${hourLock}</p>`
      : html`<div class="row gap wrap" style="margin-top:8px">
          ${task.requires_photo
            ? html`<label class=${"btn sm ok" + (busy ? " busy" : "")}>${busy ? "מעלה…" : need > 1 ? `📷 צלם ${Math.min(pending.length + 1, need)} מתוך ${need}` : "📷 בוצע — צלם"}<input type="file" accept="image/*" capture="environment" hidden disabled=${busy} onChange=${(e) => uploadPhoto(e.target)} /></label>`
            : html`<button class="btn sm ok" disabled=${busy} onClick=${() => mark("done", { notes: null, alt_done: false })}>✓ בוצע</button>`}
          <button class="btn sm" disabled=${busy} onClick=${() => mark("not_done", { notes: null, alt_done: false })}>✗ לא בוצע</button>
          ${!task.requires_photo && html`<label class=${"btn sm" + (busy ? " busy" : "")}>${busy ? "מעלה…" : "📷 תמונה"}<input type="file" accept="image/*" capture="environment" hidden onChange=${(e) => uploadPhoto(e.target)} /></label>`}
          ${photos.map((ph) => html`<img class="thumb" src=${ph} onClick=${() => setLightbox(ph)} />`)}
          ${altLabel && html`<button class=${"btn sm wide alt-done" + (completion?.alt_done ? " on" : "")} disabled=${busy}
            onClick=${() => mark("done", { notes: altLabel, alt_done: true })}>☑️ ${altLabel} <span class="muted">(${altPoints} נק׳)</span></button>`}
        </div>`}
    ${need > 1 && !paused && !lockedByOther && status !== "done" && html`<div class="shots">
      <p class="small">📸 צריך <b>${need} תמונות שונות</b> — כל אחת ממקום או פריט אחר${pending.length ? ` · צולמו ${pending.length}` : ""}</p>
      ${pending.length > 0 && html`<div class="row gap wrap">${pending.map((u, i) => html`<span class="shot-pend"><img class="thumb" src=${safeUrl(u)} onClick=${() => setLightbox(safeUrl(u))} />
        <button class="icon-btn" title="צלם מחדש" onClick=${() => savePending(pending.filter((_, j) => j !== i))}>✕</button></span>`)}</div>`}
    </div>`}
    ${lockedByOther && photos.length > 0 && html`<div class="row gap wrap mt">${photos.map((ph) => html`<img class="thumb" src=${ph} onClick=${() => setLightbox(ph)} />`)}</div>`}
    ${lightbox && html`<div class="lightbox" onClick=${() => setLightbox(false)}><img src=${lightbox === true ? photo : lightbox} /></div>`}
  </div>`;
}

export function History({ profile }) {
  const [date, setDate] = useState(todayIL());
  const [lightbox, setLightbox] = useState(null);
  const { loading, error, data, reload } = useLoad(async () => {
    const [comps, zones, tasks] = await Promise.all([
      q(sb.from("task_completions").select("*").eq("shift_date", date).order("updated_at", { ascending: false }).limit(300)),
      q(sb.from("zones").select("id,name")),
      q(sb.from("tasks").select("id,title")),
    ]);
    return { comps, zones, tasks };
  }, [date]);

  const names = useMemo(() => {
    if (!data) return { z: {}, t: {} };
    return {
      z: Object.fromEntries(data.zones.map((z) => [z.id, z.name])),
      t: Object.fromEntries(data.tasks.map((t) => [t.id, t.title])),
    };
  }, [data]);

  return html`<div class="stack">
    <div><h2>היסטוריית משימות</h2><p class="muted">צפה במשימות שבוצעו</p></div>
    <input type="date" class="date-in" value=${date} onInput=${(e) => e.target.value && setDate(e.target.value)} />
    ${loading ? html`<${Spinner} />` : error ? html`<${ErrorBox} error=${error} retry=${reload} />`
      : data.comps.length === 0 ? html`<div class="empty"><p>אין משימות לתאריך זה</p></div>`
      : data.comps.map((c) => html`<div class="list-item">
          <span>${c.status === "done" ? "✅" : "❌"}</span>
          <div class="grow">
            <b class="small">${names.t[c.task_id] || "משימה שנמחקה"}</b>
            <p class="small muted">${names.z[c.zone_id] || ""} • ${c.shift_phase || ""} • ${c.completed_by || ""} • ${formatTime(c.updated_at)}</p>
            ${c.notes && html`<p class="small note-line">📝 ${c.notes}</p>`}
          </div>
          ${safeUrl(c.photo_url) && html`<img class="thumb" src=${safeUrl(c.photo_url)} onClick=${() => setLightbox(safeUrl(c.photo_url))} />`}
        </div>`)}
    ${lightbox && html`<div class="lightbox" onClick=${() => setLightbox(null)}><img src=${lightbox} /></div>`}
  </div>`;
}
