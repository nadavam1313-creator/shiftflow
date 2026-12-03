// ShiftFlow — shift requests, schedule, schedule editor
import {
  html, useState, useEffect, useRef, sb, q, toast, Spinner, ErrorBox, useLoad, isManagerRole, NoAccess, WeekToggle, isPaused, LAUNCH_LABEL,
  DAYS, DAY_SHIFTS, SHIFT_LABELS, SHIFT_HOURS, ALL_SLOTS, currentWeekSunday, nextWeekSunday, formatWeekRange,
  dayOfWeekIL, addDaysKey, formatShort, formatDateTime, WEEKDAY_MORNINGS, slotChecker, loadWeekSettings, morningState, EXTRA_ROLES, holidayFor, Modal,
  STATIONS, stationKey, stationLabel, EVENING_SLOTS,
} from "./lib.js";

const MIN_SHIFTS = 3;
// at least one weekend shift (Thursday, Friday or Saturday night) is required
const WEEKEND_SLOTS = ["thursday_morning", "thursday_evening", "friday_morning", "saturday_night"];
const MANAGER_NAME = "מיכל"; // shown in the "locked" message

// ================= employee: submit availability =================
export function ShiftRequest({ profile }) {
  if (isPaused(profile)) return html`<div class="stack"><h2>הגשת משמרות</h2>
    <div class="empty"><p>⏸️ הגשת המשמרות נפתחת ב${LAUNCH_LABEL}.</p><p class="muted">בינתיים רק נרשמים ומתחברים — המנהל מגדיר את כולם.</p></div></div>`;
  return html`<${ShiftRequestForm} profile=${profile} />`;
}

function ShiftRequestForm({ profile }) {
  const weekStart = nextWeekSunday();
  const day = dayOfWeekIL();
  const hourIL = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const open = day === 2 || day === 3 || (day === 4 && hourIL < 12); // submission window: Tuesday – Thursday 12:00
  const [avail, setAvail] = useState({});
  const [slotNotes, setSlotNotes] = useState({});
  const [notes, setNotes] = useState("");
  const [openNote, setOpenNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [justSubmitted, setJustSubmitted] = useState(false);

  const [settings, setSettings] = useState({ open_slots: [], closed_slots: [], min_evenings: 0, note: "" });
  // Friday rule: after N weeks in a row without a Friday shift, this week must include Friday
  const [friday, setFriday] = useState({});
  const { loading, error, data: existing, reload, setData } = useLoad(async () => {
    const [row, ws, fri] = await Promise.all([
      q(sb.from("shift_submissions").select("*").eq("employee_email", profile.email).eq("week_start", weekStart).maybeSingle()),
      loadWeekSettings(weekStart),
      sb.rpc("my_friday_status", { p_week: weekStart }).then((r) => r.data || {}),
    ]);
    setSettings(ws);
    setFriday(fri);
    return row;
  }, [weekStart]);
  // an employee allowed weekday mornings (e.g. the regular morning worker) can submit every shift
  const isOpen = profile.morning_allowed ? () => true : slotChecker(weekStart, settings);
  const openMornings = WEEKDAY_MORNINGS.map((k) => ({ k, st: morningState(weekStart, k, settings) })).filter((x) => x.st.open);
  const holidayNames = [...new Set(openMornings.map((x) => x.st.auto).filter(Boolean))];

  useEffect(() => {
    if (existing) {
      setAvail(existing.availability || {});
      setSlotNotes(existing.slot_notes || {});
      setNotes(existing.notes || "");
    }
  }, [existing]);

  const count = Object.entries(avail).filter(([k, v]) => v && isOpen(k)).length;
  // the shift manager (Michal) is the only one who may submit without a weekend shift
  const weekendFree = isManagerRole(profile.role);
  const hasWeekend = weekendFree || WEEKEND_SLOTS.some((k) => avail[k] && isOpen(k));
  // special weeks (Hanukkah…): a minimum number of evenings; managers and the regular morning worker are exempt
  const minEvenings = weekendFree || profile.morning_allowed ? 0 : settings.min_evenings || 0;
  const evCount = EVENING_SLOTS.filter((k) => avail[k] && isOpen(k)).length;

  const submit = async () => {
    if (count < MIN_SHIFTS) return toast(`יש לבחור לפחות ${MIN_SHIFTS} משמרות (בחרת ${count})`, "bad");
    if (!hasWeekend) return toast("חובה לבחור לפחות משמרת אחת בסופ״ש — חמישי, שישי או מוצ״ש", "bad");
    if (evCount < minEvenings) return toast(`בשבוע הזה חובה להגיש לפחות ${minEvenings} ערבים (בחרת ${evCount})`, "bad");
    if (friday.status === "required" && !avail.friday_morning) return toast(`השבוע חובה לבחור משמרת שישי — לא הגשת שישי ב-${friday.weeks_without} השבועות האחרונים`, "bad");
    setBusy(true);
    const row = {
      employee_email: profile.email,
      employee_name: profile.full_name || profile.email,
      week_start: weekStart,
      availability: Object.fromEntries(Object.entries(avail).filter(([k]) => isOpen(k))),
      slot_notes: Object.fromEntries(Object.entries(slotNotes).filter(([k]) => isOpen(k))),
      notes,
      locked: true,
      updated_at: new Date().toISOString(),
    };
    try {
      const saved = existing
        ? await q(sb.from("shift_submissions").update(row).eq("id", existing.id).select().single())
        : await q(sb.from("shift_submissions").insert(row).select().single());
      setData(saved);
      setJustSubmitted(true);
      toast("המשמרות הוגשו בהצלחה!");
    } catch (e) {
      toast("ההגשה נכשלה: " + e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const header = html`<div><h2>הגשת משמרות</h2><p class="muted">שבוע: <b>${formatWeekRange(weekStart)}</b></p></div>`;

  if (loading) return html`<${Spinner} />`;
  if (error) return html`<${ErrorBox} error=${error} retry=${reload} />`;

  if (justSubmitted) {
    return html`<div class="empty">
      <p class="huge">✅</p><p class="big">הוגש בהצלחה!</p>
      <p class="muted">המשמרות שלך לשבוע ${formatWeekRange(weekStart)} נשמרו.</p>
      <p class="note warn">🔒 לשינוי משמרות יש לפנות ל${MANAGER_NAME}</p>
    </div>`;
  }

  if (!open) {
    return html`<div class="empty">
      <p class="huge">🕐</p><p class="big">הגשת משמרות</p>
      <p class="muted">ההגשה פתוחה מיום שלישי בבוקר עד יום חמישי בשעה 12:00.</p>
      <p class="muted">השבוע הקרוב: <b>${formatWeekRange(weekStart)}</b></p>
      ${existing && html`<a class="btn" href="#/schedule">לסידור העבודה</a>`}
    </div>`;
  }

  const locked = existing?.locked;

  return html`<div class="stack">
    ${header}
    ${locked && html`<div class="note warn center-text">
      <p class="big">🔒 המשמרות שלך הוגשו ונעולות</p>
      <p>כדי לשנות משמרות יש לפנות ל${MANAGER_NAME} לקבלת אישור עריכה.</p>
    </div>`}
    ${existing && !locked && html`<div class="note ok">✓ המנהלת פתחה לך את ההגשה לעריכה — אפשר לעדכן</div>`}

    ${!locked && html`<div class="note small">📌 לפחות ${MIN_SHIFTS} משמרות${weekendFree ? "" : html`, ומהן <b>לפחות אחת בסופ״ש</b> (חמישי, שישי או מוצ״ש)`}. רוצים לצאת מוקדם או להגיע מאוחר? לחצו על 💬 ליד המשמרת וכתבו הערה — ${MANAGER_NAME} תחליט על השיבוץ. ההגשה נסגרת ביום חמישי בשעה 12:00.</div>`}
    ${!locked && friday.status === "required" && html`<div class="note bad"><b>⚠️ השבוע חובה להגיש משמרת שישי.</b>
      <p class="small">לא הגשת משמרת שישי ב-${friday.weeks_without} השבועות האחרונים. כל עובד מחויב למשמרת שישי אחת לפחות כל ${friday.limit} שבועות — בלי שישי לא ניתן להגיש.</p></div>`}
    ${!locked && friday.status === "warn" && html`<div class="note warn"><b>📅 שים לב — משמרת שישי</b>
      <p class="small">כל עובד מחויב למשמרת שישי אחת לפחות כל ${friday.limit} שבועות. ${friday.limit - 1 === 1 ? "בשבוע שעבר" : `ב-${friday.limit - 1} השבועות האחרונים`} לא הגשת שישי — אם גם השבוע לא תגיש שישי, <b>בשבוע הבא תהיה חייב</b>.</p></div>`}
    ${settings.note && html`<div class="note ok">${settings.note}</div>`}
    ${!locked && minEvenings > 0 && html`<div class=${"note " + (evCount >= minEvenings ? "ok" : "bad")}><b>🌙 השבוע חובה להגיש לפחות ${minEvenings} ערבים</b>
      <p class="small">ערב = משמרת ערב בראשון–חמישי או מוצ״ש. בחרת ${evCount} מתוך ${minEvenings}${evCount >= minEvenings ? " ✓" : " — בלי זה לא ניתן להגיש"}.</p></div>`}
    ${openMornings.length > 0 && html`<div class="note ok">☀️ השבוע אפשר להגיש גם משמרות בוקר${holidayNames.length ? ` (${holidayNames.join(", ")})` : ""}</div>`}
    ${DAYS.map((d, i) => {
      const shifts = DAY_SHIFTS[d.key].filter((s) => isOpen(`${d.key}_${s}`));
      if (!shifts.length) return null;
      return html`<div class="card">
      <b>${d.label} <span class="muted small">${formatShort(addDaysKey(weekStart, i))}</span></b>
      <div class="stack-sm" style="margin-top:8px">
        ${shifts.map((s) => {
          const key = `${d.key}_${s}`;
          const on = !!avail[key];
          const note = slotNotes[key] || "";
          return html`<div>
            <div class="row gap">
              <button class=${"slot " + (on ? "on" : "")} disabled=${locked}
                onClick=${() => setAvail((a) => ({ ...a, [key]: !a[key] }))}>
                <span>${SHIFT_LABELS[s]} <small>(${SHIFT_HOURS[s]})</small></span>
                <b>${on ? "✓ זמין" : "✗ לא זמין"}</b>
              </button>
              ${!locked && html`<button class=${"icon-btn " + (note ? "on" : "")} title="הערה למשמרת"
                onClick=${() => setOpenNote(openNote === key ? null : key)}>${openNote === key ? "✕" : "💬"}</button>`}
            </div>
            ${openNote === key && !locked
              ? html`<input class="mt" value=${note} placeholder="למשל: צריך לצאת ב-21:00 / אגיע ב-17:30" autofocus
                  onInput=${(e) => setSlotNotes((n) => ({ ...n, [key]: e.target.value }))} />`
              : note && html`<p class="small note-line">💬 ${note}</p>`}
          </div>`;
        })}
      </div>
    </div>`;
    })}

    ${locked
      ? notes && html`<p class="note">💬 ${notes}</p>`
      : html`<label>הערות כלליות (לא חובה)<textarea rows="2" value=${notes} onInput=${(e) => setNotes(e.target.value)} placeholder="הערות כלליות לשבוע..."></textarea></label>
        <button class="btn primary wide big-btn" disabled=${busy} onClick=${submit}>
          ${busy ? "שולח…" : `${existing ? "עדכן משמרות" : "הגש משמרות"} (${count} נבחרו${hasWeekend ? "" : " · חסרה משמרת סופ״ש"})`}
        </button>`}
  </div>`;
}

// ================= everyone: published schedule =================
export function PublishedSchedule({ profile }) {
  const [week, setWeek] = useState(currentWeekSunday());
  const [weekNote, setWeekNote] = useState("");
  const [names, setNames] = useState({});
  useEffect(() => {
    sb.from("profiles").select("email,full_name").then(({ data }) => data && setNames(Object.fromEntries(data.map((p) => [p.email, p.full_name || p.email]))));
  }, []);
  const { loading, error, data, reload } = useLoad(async () => {
    const [row, ws] = await Promise.all([
      q(sb.from("published_schedules").select("*").eq("week_start", week).eq("is_published", true).maybeSingle()),
      loadWeekSettings(week),
    ]);
    setWeekNote(ws.note || "");
    return row?.schedule || null;
  }, [week]);

  // schedule entries are emails (or free-text names for people without an account)
  const isMe = (n) => n === profile.email || n === profile.full_name || (!!profile.full_name && names[n] === profile.full_name);
  const label = (n) => names[n] || n;
  // one chip per person, even if they have two accounts with the same name
  const uniq = (list) => { const seen = new Set(); return list.filter((n) => { const l = label(n); if (seen.has(l)) return false; seen.add(l); return true; }); };
  // the schedule is split by place: Bowling (shifts, kitchen, closing) and Walter Park (the Gymboree)
  const SHIFT_ICON = { morning: "☀️", evening: "🌙", night: "🌙" };
  const BOWLING_ROWS = (dayKey) => [...DAY_SHIFTS[dayKey].map((s) => [s, SHIFT_LABELS[s]]), ["kitchen", "מטבח"], ["closing", "סגירה"]];
  const listOf = (dayKey, k) => uniq(data?.[`${dayKey}_${k}`] || []);
  // must be defined before "mine" is built below (it calls myStations)
  const stationsIn = (dayKey, g) => STATIONS.map((st) => [st, uniq(data?.[stationKey(dayKey, g, st.key)] || [])]).filter(([, l]) => l.length);
  const myStations = (dayKey, g) => STATIONS.filter((st) => (data?.[stationKey(dayKey, g, st.key)] || []).some(isMe)).map((st) => "🎯 " + st.label);
  const mine = [];
  if (data) DAYS.forEach((d, i) => {
    BOWLING_ROWS(d.key).forEach(([k, l]) => { if ((data[`${d.key}_${k}`] || []).some(isMe)) mine.push({ day: d.label, date: formatShort(addDaysKey(week, i)), place: "באולינג", what: [l, ...myStations(d.key, "bowling")].join(" · ") }); });
    [["walter", ""], ["walter_morning", "בוקר"], ["walter_evening", "ערב"]].forEach(([k, l]) => {
      if ((data[`${d.key}_${k}`] || []).some(isMe)) mine.push({ day: d.label, date: formatShort(addDaysKey(week, i)), place: "וולטר פארק", what: [l, ...myStations(d.key, "walter")].filter(Boolean).join(" · ") });
    });
  });
  const StationsRow = ({ dayKey, g }) => {
    const sts = stationsIn(dayKey, g);
    if (!sts.length) return null;
    return html`<div class="sched-stations"><span class="sched-label">🎯 עמדות</span>
      <div class="chips">${sts.map(([st, l]) => html`<span class="chip st"><b>${st.label}:</b> ${l.map((n) => html`<span class=${isMe(n) ? "me-name" : ""}>${label(n)}</span>`).reduce((a, x, j) => (j ? [...a, ", ", x] : [x]), [])}</span>`)}</div></div>`;
  };
  const Row = ({ dayKey, k, l }) => {
    const list = listOf(dayKey, k);
    if (!list.length) return null;
    return html`<div class="sched-row"><span class="sched-label">${l}</span>
      <div class="chips">${list.map((n) => html`<span class=${"chip " + (isMe(n) ? "me" : "")}>${label(n)}</span>`)}</div></div>`;
  };

  return html`<div class="stack">
    <div class="row between wrap gap"><h2>סידור עבודה</h2><${WeekToggle} value=${week} onChange=${setWeek} /></div>
    ${weekNote && html`<div class="note ok">${weekNote}</div>`}
    ${loading ? html`<${Spinner} />` : error ? html`<${ErrorBox} error=${error} retry=${reload} />`
      : !data ? html`<div class="empty"><p class="huge">📅</p><p>הסידור לשבוע זה טרם פורסם</p><p class="small muted">כשהמנהלת תפרסם את הסידור הוא יופיע כאן</p></div>`
      : html`
        <div class="card my-shifts">
          <b>המשמרות שלי השבוע</b>
          ${mine.length === 0 ? html`<p class="small muted mt">אין לך משמרות בשבוע זה</p>`
            : mine.map((m) => html`<div class="my-shift"><b>${m.day}</b> <span class="muted">${m.date}</span>
                <span class=${"place-tag " + (m.place === "באולינג" ? "bowling" : "walter")}>${m.place}</span>${m.what && html` <span>${m.what}</span>`}</div>`)}
        </div>
        ${DAYS.map((d, i) => {
          const bowl = BOWLING_ROWS(d.key).filter(([k]) => listOf(d.key, k).length);
          const walter = listOf(d.key, "walter");
          const wShifts = [["walter_morning", "morning"], ["walter_evening", "evening"]].filter(([k]) => listOf(d.key, k).length);
          if (!bowl.length && !walter.length && !wShifts.length) return null;
          return html`<div class="card sched-day">
            <div class="sched-day-head"><b>${d.label}</b> <span class="muted small">${formatShort(addDaysKey(week, i))}</span></div>
            ${bowl.length > 0 && html`<div class="sched-place bowling">
              <div class="sched-place-head"><img src="logo-bowling.png" alt="" />באולינג</div>
              ${DAY_SHIFTS[d.key].map((sh, si, arr) => {
                const people = listOf(d.key, sh);
                const closing = si === arr.length - 1 ? listOf(d.key, "closing") : [];
                if (!people.length && !closing.length) return null;
                return html`<div class=${"shift-block " + sh}>
                  <div class="shift-head"><span>${SHIFT_ICON[sh]} ${SHIFT_LABELS[sh]}</span><small>${SHIFT_HOURS[sh]}</small></div>
                  ${people.length > 0 && html`<div class="chips">${people.map((n) => html`<span class=${"chip " + (isMe(n) ? "me" : "")}>${label(n)}</span>`)}</div>`}
                  ${closing.length > 0 && html`<div class="sched-row"><span class="sched-label">🔒 סגירה</span>
                    <div class="chips">${closing.map((n) => html`<span class=${"chip " + (isMe(n) ? "me" : "")}>${label(n)}</span>`)}</div></div>`}
                </div>`;
              })}
              ${listOf(d.key, "kitchen").length > 0 && html`<div class="shift-block kitchen">
                <div class="shift-head"><span>🍳 מטבח</span></div>
                <div class="chips">${listOf(d.key, "kitchen").map((n) => html`<span class=${"chip " + (isMe(n) ? "me" : "")}>${label(n)}</span>`)}</div>
              </div>`}
              <${StationsRow} dayKey=${d.key} g="bowling" />
            </div>`}
            ${(walter.length > 0 || wShifts.length > 0) && html`<div class="sched-place walter">
              <div class="sched-place-head"><img src="logo-walter.png" alt="" />וולטר פארק</div>
              ${wShifts.map(([k, sh]) => html`<div class=${"shift-block " + sh}>
                <div class="shift-head"><span>${SHIFT_ICON[sh]} ${SHIFT_LABELS[sh]}</span></div>
                <div class="chips">${listOf(d.key, k).map((n) => html`<span class=${"chip " + (isMe(n) ? "me" : "")}>${label(n)}</span>`)}</div>
              </div>`)}
              ${walter.length > 0 && html`<div class="sched-row"><span class="sched-label">${wShifts.length ? "כל היום" : "עובדים"}</span>
                <div class="chips">${walter.map((n) => html`<span class=${"chip " + (isMe(n) ? "me" : "")}>${label(n)}</span>`)}</div></div>`}
              <${StationsRow} dayKey=${d.key} g="walter" />
            </div>`}
          </div>`;
        })}`}
  </div>`;
}

// ================= manager: submissions overview =================
export function ShiftManager({ profile }) {
  const [week, setWeek] = useState(nextWeekSunday());
  const [open, setOpen] = useState({});
  const [settings, setSettings] = useState({ open_slots: [], closed_slots: [], min_evenings: 0, note: "" });
  const { loading, error, data: subs, reload, setData } = useLoad(async () => {
    const [rows, ws] = await Promise.all([
      q(sb.from("shift_submissions").select("*").eq("week_start", week).order("employee_name")),
      loadWeekSettings(week),
    ]);
    setSettings(ws);
    return rows;
  }, [week]);
  const isOpen = slotChecker(week, settings);

  if (!isManagerRole(profile.role)) return html`<${NoAccess} />`;

  const unlock = async (s) => {
    try {
      const rows = await q(sb.from("shift_submissions").update({ locked: false }).eq("id", s.id).select());
      if (!rows.length) throw new Error("אין הרשאה");
      setData((list) => list.map((x) => (x.id === s.id ? { ...x, locked: false } : x)));
      toast(`ההגשה של ${s.employee_name} נפתחה לעריכה`);
    } catch (e) {
      toast("ביטול הנעילה נכשל: " + e.message, "bad");
    }
  };

  return html`<div class="stack">
    <div class="row between wrap gap">
      <div><h2>בקשות משמרות</h2>${subs && html`<p class="muted small">${subs.length} עובדים הגישו</p>`}</div>
      <${WeekToggle} value=${week} onChange=${setWeek} />
    </div>
    ${!loading && !error && html`<${MorningsPanel} week=${week} settings=${settings} onChange=${setSettings} />`}
    ${loading ? html`<${Spinner} />` : error ? html`<${ErrorBox} error=${error} retry=${reload} />`
      : subs.length === 0 ? html`<div class="empty"><p>עדיין אף עובד לא הגיש משמרות לשבוע זה</p></div>`
      : html`
        ${DAYS.map((d) => html`<div class="card">
          <button class="row between wide plain" onClick=${() => setOpen((o) => ({ ...o, [d.key]: !o[d.key] }))}>
            <b>${d.label}</b>
            <span class="muted small">${DAY_SHIFTS[d.key].filter((s) => isOpen(`${d.key}_${s}`)).map((s) => `${SHIFT_LABELS[s]}: ${subs.filter((x) => x.availability?.[`${d.key}_${s}`]).length}`).join(" · ")} ${open[d.key] ? "▲" : "▼"}</span>
          </button>
          ${open[d.key] && DAY_SHIFTS[d.key].filter((s) => isOpen(`${d.key}_${s}`)).map((s) => {
            const key = `${d.key}_${s}`;
            const yes = subs.filter((x) => x.availability?.[key]);
            const no = subs.filter((x) => !x.availability?.[key]);
            return html`<div class="mt">
              <p class="small muted">${SHIFT_LABELS[s]} · ${yes.length} זמינים</p>
              <div class="chips">
                ${yes.map((x) => html`<span class="chip ok" title=${x.slot_notes?.[key] || ""}>${x.employee_name}${x.slot_notes?.[key] ? " 💬" : ""}</span>`)}
                ${no.map((x) => html`<span class="chip off">${x.employee_name}</span>`)}
              </div>
              ${yes.filter((x) => x.slot_notes?.[key]).map((x) => html`<p class="small note-line">💬 ${x.employee_name}: ${x.slot_notes[key]}</p>`)}
            </div>`;
          })}
        </div>`)}

        <h3>לפי עובד</h3>
        ${subs.map((s) => html`<div class="card">
          <div class="row between">
            <div><b>${s.employee_name}</b><p class="small muted" dir="ltr">${s.employee_email}</p></div>
            ${s.locked
              ? html`<button class="btn sm warn" onClick=${() => unlock(s)}>🔓 בטל נעילה</button>`
              : html`<span class="pill ok">✏️ פתוח לעריכה</span>`}
          </div>
          <div class="chips mt">${ALL_SLOTS.filter((x) => isOpen(x.key)).map((x) => html`<span class=${"chip " + (s.availability?.[x.key] ? "ok" : "off")}>${x.day.label} ${SHIFT_LABELS[x.shift]}</span>`)}</div>
          ${s.notes && html`<p class="small note-line">💬 ${s.notes}</p>`}
          <p class="small muted mt">עודכן: ${formatDateTime(s.updated_at)}</p>
        </div>`)}`}
  </div>`;
}

// manager: open weekday mornings for employee requests in a specific week
function MorningsPanel({ week, settings, onChange }) {
  const [busy, setBusy] = useState(false);
  const toggle = async (key) => {
    const st = morningState(week, key, settings);
    const without = (arr) => arr.filter((k) => k !== key);
    // flip the current state; a manual choice that matches the automatic one is simply removed
    let open_slots = without(settings.open_slots), closed_slots = without(settings.closed_slots);
    const wantOpen = !st.open;
    if (wantOpen && !st.auto) open_slots = [...open_slots, key];
    if (!wantOpen && st.auto) closed_slots = [...closed_slots, key];
    const next = { open_slots, closed_slots };
    setBusy(true);
    try {
      await q(sb.from("week_settings").upsert({ week_start: week, ...next, updated_at: new Date().toISOString() }, { onConflict: "week_start" }));
      onChange({ ...settings, ...next });
      toast(wantOpen ? "משמרת הבוקר נפתחה להגשה" : "משמרת הבוקר נסגרה להגשה");
    } catch (e) {
      toast("השמירה נכשלה: " + e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return html`<div class="card">
    <b>☀️ משמרות בוקר (ראשון–חמישי)</b>
    <p class="small muted">נפתחות להגשה אוטומטית בחגים ובחופשות (לפי הלוח העברי ולוח החופשות של משרד החינוך, כולל חנוכה וחופש גדול). בשאר הימים הן סגורות. לחיצה על יום פותחת או סוגרת אותו ידנית לשבוע הזה. בכל מקרה אפשר לשבץ בוקר ידנית ב"עריכת סידור".</p>
    <div class="chips mt">${WEEKDAY_MORNINGS.map((key) => {
      const day = DAYS.find((d) => key.startsWith(d.key));
      const st = morningState(week, key, settings);
      return html`<button class=${"chip " + (st.open ? "sel" : "")} disabled=${busy} onClick=${() => toggle(key)}
        title=${st.auto || ""}>${st.open ? "✓ " : ""}${day.label}${st.auto ? ` · ${st.auto}` : ""}${st.manual ? " ✋" : ""}</button>`;
    })}</div>
    <p class="small muted mt">✓ = פתוח להגשה · ✋ = נקבע ידנית</p>
  </div>`;
}

// ================= manager: build & publish the schedule =================
export function ScheduleEditor({ profile }) {
  const [week, setWeek] = useState(nextWeekSunday());
  const [schedule, setSchedule] = useState({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(null);
  const [manual, setManual] = useState("");
  const inputRef = useRef(null);
  const [placing, setPlacing] = useState(null); // { i: day index, who } — the "where to place" window
  const [verbalEdit, setVerbalEdit] = useState(null); // { email, avail, note } — availability a manager enters for an employee ("בע״פ")
  const [verbalBusy, setVerbalBusy] = useState(false);

  const { loading, error, data, reload, setData } = useLoad(async () => {
    const [subs, pub, people, settings, verbal] = await Promise.all([
      q(sb.from("shift_submissions").select("*").eq("week_start", week)),
      q(sb.from("published_schedules").select("*").eq("week_start", week).maybeSingle()),
      q(sb.from("profiles").select("full_name,email,role").neq("role", "pending").order("full_name")),
      loadWeekSettings(week),
      // managers only: availability entered on the employee's behalf (no submission rules, employees never see it)
      sb.from("manager_availability").select("*").eq("week_start", week).then((r) => (r.error ? null : r.data || []), () => null),
    ]);
    return { subs, pub, people, settings, verbal };
  }, [week]);

  useEffect(() => {
    if (data) { setSchedule(data.pub?.schedule || {}); setDirty(false); }
  }, [data?.pub, week, loading]);
  // warn before leaving with unsaved changes
  useEffect(() => {
    window.__sfDirty = dirty;
    const onUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    addEventListener("beforeunload", onUnload);
    return () => { removeEventListener("beforeunload", onUnload); window.__sfDirty = false; };
  }, [dirty]);
  useEffect(() => { adding && setTimeout(() => inputRef.current?.focus(), 30); }, [adding]);

  if (!isManagerRole(profile.role)) return html`<${NoAccess} />`;

  const changeWeek = (w) => {
    if (w === week) return;
    if (dirty && !window.confirm("יש שינויים שלא נשמרו. לעבור שבוע בלי לשמור?")) return;
    setWeek(w);
  };
  const updateSlot = (key, fn) => { setSchedule((s) => ({ ...s, [key]: fn(s[key] || []) })); setDirty(true); };
  const add = (key, name) => updateSlot(key, (cur) => (cur.includes(name) ? cur : [...cur, name]));
  const remove = (key, name) => updateSlot(key, (cur) => cur.filter((n) => n !== name));

  // publish: true = publish, false = unpublish (back to draft), undefined = keep current state
  const persist = async (publish) => {
    setSaving(true);
    const isPub = publish === undefined ? !!data.pub?.is_published : publish;
    const row = {
      week_start: week, schedule, is_published: isPub,
      published_at: publish ? new Date().toISOString() : data.pub?.published_at || null,
      updated_at: new Date().toISOString(),
    };
    try {
      const saved = await q(sb.from("published_schedules").upsert(row, { onConflict: "week_start" }).select().single());
      setData((d) => ({ ...d, pub: saved }));
      setDirty(false);
      toast(publish === true ? "🎉 הסידור פורסם לכל העובדים!" : publish === false ? "הסידור הוסתר מהעובדים (טיוטה)" : "✅ הסידור נשמר");
    } catch (e) {
      toast("השמירה נכשלה: " + e.message, "bad");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return html`<${Spinner} />`;
  if (error) return html`<${ErrorBox} error=${error} retry=${reload} />`;
  const { pub, people } = data;
  const verbalReady = data.verbal !== null; // false until the database table exists
  const verbal = data.verbal || [];
  const truthy = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v));
  // employees' own submissions + what the manager added for them by word of mouth (marked 🗣️)
  const subs = [
    ...data.subs.map((x) => {
      const v = verbal.find((y) => y.employee_email === x.employee_email);
      return v ? { ...x, availability: { ...truthy(x.availability), ...truthy(v.availability) }, verbalSlots: truthy(v.availability), verbalNote: v.note } : x;
    }),
    ...verbal.filter((v) => !data.subs.some((x) => x.employee_email === v.employee_email))
      .map((v) => ({ employee_email: v.employee_email, employee_name: v.employee_name, availability: truthy(v.availability), slot_notes: {}, verbalSlots: truthy(v.availability), verbalNote: v.note, verbalOnly: true })),
  ];
  const saveVerbal = async (del) => {
    const { email, avail, note } = verbalEdit;
    if (!email) return toast("בחרו עובד", "bad");
    setVerbalBusy(true);
    try {
      if (del || !Object.values(avail).some(Boolean)) {
        await q(sb.from("manager_availability").delete().eq("week_start", week).eq("employee_email", email));
        setData((d) => ({ ...d, verbal: (d.verbal || []).filter((v) => v.employee_email !== email) }));
        toast("הזמינות בע״פ נמחקה");
      } else {
        const row = { week_start: week, employee_email: email, employee_name: byEmail[email] || email, availability: truthy(avail), note: note || null,
          updated_by: profile.full_name || profile.email, updated_at: new Date().toISOString() };
        const saved = await q(sb.from("manager_availability").upsert(row, { onConflict: "week_start,employee_email" }).select().single());
        setData((d) => ({ ...d, verbal: [...(d.verbal || []).filter((v) => v.employee_email !== email), saved] }));
        toast("✅ הזמינות נשמרה — מופיעה בסידור עם 🗣️");
      }
      setVerbalEdit(null);
    } catch (e) {
      toast("השמירה נכשלה: " + e.message, "bad");
    } finally {
      setVerbalBusy(false);
    }
  };
  const openVerbal = (email) => {
    const v = verbal.find((x) => x.employee_email === email);
    setVerbalEdit({ email: email || "", avail: { ...(v?.availability || {}) }, note: v?.note || "" });
  };
  const isPub = !!pub?.is_published;
  const byEmail = Object.fromEntries(people.map((p) => [p.email, p.full_name || p.email]));
  const byName = Object.fromEntries(people.map((p) => [(p.full_name || "").trim(), p.email]));
  const label = (e) => byEmail[e] || e;
  const keyOf = (s) => s.employee_email; // schedule stores emails
  const clash = (dayKey, shift, who) =>
    DAY_SHIFTS[dayKey].filter((x) => x !== shift && (schedule[`${dayKey}_${x}`] || []).includes(who));
  const countFor = (who) => ALL_SLOTS.filter((s) => (schedule[s.key] || []).includes(who)).length;
  const addManual = (key) => {
    const typed = manual.trim();
    if (typed) add(key, byName[typed] || typed);
    setManual(""); setAdding(null);
  };
  // every place a person can be put on a given day: Bowling shifts + kitchen + closing, Walter Park (morning/evening on holidays)
  const placesFor = (dayKey, i) => {
    const holiday = !!holidayFor(addDaysKey(week, i));
    const has = (k) => (schedule[`${dayKey}_${k}`] || []).length > 0;
    const icon = { morning: "☀️", evening: "🌙", night: "🌙" };
    const list = DAY_SHIFTS[dayKey].map((sh) => ({ key: `${dayKey}_${sh}`, group: "bowling", shift: sh, label: `${icon[sh]} ${SHIFT_LABELS[sh]}`, short: `באולינג ${SHIFT_LABELS[sh]}` }));
    list.push({ key: `${dayKey}_kitchen`, group: "bowling", label: "🍳 מטבח", short: "מטבח" });
    list.push({ key: `${dayKey}_closing`, group: "bowling", label: "🔒 סגירה", short: "סגירה" });
    if (holiday || has("walter_morning") || has("walter_evening")) {
      list.push({ key: `${dayKey}_walter_morning`, group: "walter", label: "☀️ בוקר", short: "וולטר בוקר" });
      list.push({ key: `${dayKey}_walter_evening`, group: "walter", label: "🌙 ערב", short: "וולטר ערב" });
    }
    if (!holiday || has("walter")) list.push({ key: `${dayKey}_walter`, group: "walter", label: holiday ? "כל היום" : "🐙 וולטר", short: "וולטר" });
    return list;
  };
  // extra groups of the schedule sheet: kitchen + closing (Bowling), Walter Park — on holidays/vacations Walter has morning & evening
  const EXTRA_TITLES = { kitchen: "🍳 מטבח · באולינג", closing: "🔒 סגירה · באולינג", walter: "🐙 וולטר פארק", walter_morning: "🐙 וולטר פארק · ☀️ בוקר", walter_evening: "🐙 וולטר פארק · 🌙 ערב" };
  const extraRolesFor = (dayKey, i) => {
    const holiday = !!holidayFor(addDaysKey(week, i));
    const has = (k) => (schedule[`${dayKey}_${k}`] || []).length > 0;
    return ["kitchen", "closing", "walter", ...(holiday || has("walter_morning") || has("walter_evening") ? ["walter_morning", "walter_evening"] : [])];
  };
  const ExtraGroup = ({ k, title, cls }) => {
    const selected = schedule[k] || [];
    return html`<div class=${"slot-block extra " + cls}>
      <p class="small"><b>${title}</b> <span class="muted">· ${selected.length} משובצים</span></p>
      ${selected.length > 0 && html`<div class="chips">${selected.map((n) => html`<span class="chip sel">✓ ${label(n)}<button onClick=${() => remove(k, n)}>✕</button></span>`)}</div>`}
      ${adding === k
        ? html`<div class="row gap mt">
            <input ref=${inputRef} list="people" value=${manual} placeholder="שם עובד..." onInput=${(e) => setManual(e.target.value)}
              onKeyDown=${(e) => { if (e.key === "Enter") addManual(k); if (e.key === "Escape") setAdding(null); }} />
            <button class="btn sm primary" onClick=${() => addManual(k)}>הוסף</button>
            <button class="btn sm" onClick=${() => setAdding(null)}>ביטול</button>
          </div>`
        : html`<button class="link small" onClick=${() => { setAdding(k); setManual(""); }}>+ הוסף עובד</button>`}
    </div>`;
  };

  return html`<div class="stack">
    <div class="row between wrap gap">
      <div>
        <h2>עריכת סידור עבודה</h2>
        <div class="row gap">${isPub && html`<span class="pill ok">✅ מפורסם</span>`}${dirty && html`<span class="pill warn">● לא נשמר</span>`}</div>
      </div>
      <${WeekToggle} value=${week} onChange=${changeWeek} />
    </div>
    <div class="row gap sticky-bar">
      <button class="btn grow" disabled=${saving} onClick=${() => persist(undefined)}>💾 ${isPub ? "שמור ועדכן" : "שמור טיוטה"}</button>
      ${!isPub && html`<button class="btn primary grow" disabled=${saving} onClick=${() => persist(true)}>📤 פרסם לכולם</button>`}
    </div>
    ${isPub && html`<div class="row between small"><span class="muted">העובדים רואים את הסידור. שמירה מעדכנת אותם מיד.</span>
      <button class="link small" disabled=${saving} onClick=${() => persist(false)}>הסתר מהעובדים</button></div>`}
    ${data.settings?.note && html`<div class="note ok">${data.settings.note}${data.settings.min_evenings ? ` · חובת הגשה: לפחות ${data.settings.min_evenings} ערבים לעובד` : ""}</div>`}
    ${subs.length === 0 && html`<div class="note warn">⚠️ אין הגשות לשבוע זה — ניתן לשבץ עובדים ידנית.</div>`}
    <div class="card verbal-card">
      <div class="row between wrap gap"><div><b>🗣️ זמינות בע״פ</b>
        <p class="small muted">עובד אמר לכם מתי הוא יכול? הוסיפו כאן — בלי חוקי ההגשה. רק מנהלים רואים את זה.</p></div>
        ${verbalReady ? html`<button class="btn sm primary" onClick=${() => openVerbal("")}>+ הוספה</button>` : html`<span class="pill warn">⏳ יופעל בקרוב</span>`}</div>
      ${verbal.length > 0 && html`<div class="chips mt">${verbal.map((v) => html`<button class="chip verbal" onClick=${() => openVerbal(v.employee_email)}>
        🗣️ ${label(v.employee_email)} · ${Object.values(v.availability || {}).filter(Boolean).length} משמרות ✎</button>`)}</div>`}
    </div>

    <p class="small muted">👆 לחצו על עובד כדי לבחור איפה לשבץ אותו — באולינג או וולטר פארק, בוקר או ערב — ואז באיזו עמדה (בר, קבלה, משחקייה, סדר).</p>
    ${DAYS.map((d, i) => {
      const dayKeys = placesFor(d.key, i).map((pl) => pl.key);
      // who submitted availability for this day (any shift), plus anyone already placed
      const availToday = subs.filter((x) => DAY_SHIFTS[d.key].some((sh) => x.availability?.[`${d.key}_${sh}`])).map(keyOf);
      const placedToday = [...new Set(dayKeys.flatMap((k) => schedule[k] || []))];
      const people = [...new Set([...availToday, ...placedToday])];
      const placesOf = (who) => placesFor(d.key, i).filter((pl) => (schedule[pl.key] || []).includes(who));
      const stationsOf = (who) => ["bowling", "walter"].flatMap((g) => STATIONS.filter((st) => (schedule[stationKey(d.key, g, st.key)] || []).includes(who)).map((st) => `🎯${st.label}`));
      const groups = [["bowling", "🎳 באולינג"], ["walter", "🐙 וולטר פארק"]];
      return html`<div class="card ed-day">
        <div class="ed-day-head"><b>${d.label}</b> <span class="muted small">${formatShort(addDaysKey(week, i))}</span>
          ${holidayFor(addDaysKey(week, i)) && html` <span class="pill ok">${holidayFor(addDaysKey(week, i))}</span>`}</div>

        <p class="small muted mt">זמינים היום (${availToday.length}):</p>
        <div class="ed-people">
          ${people.map((who) => {
            const sub = subs.find((x) => keyOf(x) === who);
            const am = DAY_SHIFTS[d.key].includes("morning") && sub?.availability?.[`${d.key}_morning`];
            const pm = DAY_SHIFTS[d.key].some((sh) => sh !== "morning" && sub?.availability?.[`${d.key}_${sh}`]);
            const note = DAY_SHIFTS[d.key].map((sh) => sub?.slot_notes?.[`${d.key}_${sh}`]).filter(Boolean)[0];
            const pls = placesOf(who);
            const said = DAY_SHIFTS[d.key].some((sh) => sub?.verbalSlots?.[`${d.key}_${sh}`]);
            return html`<button class=${"ed-person " + (pls.length ? "placed" : "") + (said ? " verbal" : "")} onClick=${() => setPlacing({ i, who })}>
              <span class="ed-name">${said ? "🗣️ " : ""}${label(who)}${note ? " 💬" : ""}</span>
              <small>${pls.length ? [...pls.map((pl) => pl.short), ...stationsOf(who)].join(" · ") : [am && "☀️ בוקר", pm && "🌙 ערב"].filter(Boolean).join(" ") || "לא הגיש"}</small>
            </button>`;
          })}
          <button class="ed-person other" onClick=${() => { setAdding(`day_${i}`); setManual(""); }}><span class="ed-name">+ עובד אחר</span><small>שיבוץ ידני</small></button>
        </div>
        ${adding === `day_${i}` && html`<div class="row gap mt">
          <input ref=${inputRef} list="people" value=${manual} placeholder="שם עובד..." onInput=${(e) => setManual(e.target.value)}
            onKeyDown=${(e) => { if (e.key === "Enter" && manual.trim()) { setPlacing({ i, who: byName[manual.trim()] || manual.trim() }); setAdding(null); } if (e.key === "Escape") setAdding(null); }} />
          <button class="btn sm primary" onClick=${() => { if (manual.trim()) setPlacing({ i, who: byName[manual.trim()] || manual.trim() }); setAdding(null); }}>בחר</button>
          <button class="btn sm" onClick=${() => setAdding(null)}>ביטול</button>
        </div>`}

        ${groups.map(([g, title]) => {
          const pls = placesFor(d.key, i).filter((pl) => pl.group === g && (schedule[pl.key] || []).length);
          const sts = STATIONS.filter((st) => (schedule[stationKey(d.key, g, st.key)] || []).length);
          if (!pls.length && !sts.length) return null;
          return html`<div class=${"ed-place " + g}><b class="small">${title}</b>
            ${pls.map((pl) => html`<div class="sched-row"><span class="sched-label">${pl.label}</span>
              <div class="chips">${(schedule[pl.key] || []).map((n) => html`<span class="chip sel">${label(n)}<button title="הסר" onClick=${() => remove(pl.key, n)}>✕</button></span>`)}</div></div>`)}
            ${sts.length > 0 && html`<div class="ed-stations">${sts.map((st) => { const k = stationKey(d.key, g, st.key); return html`<div class="sched-row"><span class="sched-label">${st.icon} ${st.label}</span>
              <div class="chips">${(schedule[k] || []).map((n) => html`<span class="chip st">${label(n)}<button title="הסר" onClick=${() => remove(k, n)}>✕</button></span>`)}</div></div>`; })}</div>`}
          </div>`;
        })}
      </div>`;
    })}

    ${verbalEdit && html`<${Modal} title="🗣️ זמינות בע״פ" onClose=${() => setVerbalEdit(null)}>
      <p class="small muted">שבוע ${formatWeekRange(week)} · מה העובד אמר שהוא יכול. בלי מינימום משמרות, סופ״ש או שישי. העובד לא רואה את זה.</p>
      <label>עובד
        <select value=${verbalEdit.email} onChange=${(e) => { const em = e.target.value; const v = verbal.find((x) => x.employee_email === em); setVerbalEdit({ email: em, avail: { ...(v?.availability || {}) }, note: v?.note || "" }); }}>
          <option value="">בחרו עובד…</option>
          ${people.filter((p) => !isManagerRole(p.role)).map((p) => html`<option value=${p.email}>${p.full_name || p.email}${subs.some((x) => x.employee_email === p.email && !x.verbalOnly) ? " (הגיש)" : ""}</option>`)}
        </select></label>
      ${verbalEdit.email && html`<div class="stack-sm mt">
        ${DAYS.map((d, i) => html`<div class="verbal-day"><b class="small">${d.label} <span class="muted">${formatShort(addDaysKey(week, i))}</span></b>
          <div class="row gap wrap">${DAY_SHIFTS[d.key].map((sh) => {
            const k = `${d.key}_${sh}`;
            const on = !!verbalEdit.avail[k];
            const own = data.subs.find((x) => x.employee_email === verbalEdit.email)?.availability?.[k];
            return html`<button class=${"station-opt " + (on ? "on" : "")} onClick=${() => setVerbalEdit((v) => ({ ...v, avail: { ...v.avail, [k]: !on } }))}>
              ${on ? "✓ " : ""}${SHIFT_LABELS[sh]}${own ? " · הגיש" : ""}</button>`;
          })}</div></div>`)}
        <label>הערה (לא חובה)<input value=${verbalEdit.note} placeholder="למשל: יכול רק עד 21:00" onInput=${(e) => setVerbalEdit((v) => ({ ...v, note: e.target.value }))} /></label>
        <div class="row gap">
          <button class="btn primary grow" disabled=${verbalBusy} onClick=${() => saveVerbal(false)}>${verbalBusy ? "שומר…" : "שמירה"}</button>
          ${verbal.some((x) => x.employee_email === verbalEdit.email) && html`<button class="btn" disabled=${verbalBusy} onClick=${() => saveVerbal(true)}>מחיקה</button>`}
        </div>
      </div>`}
    <//>`}
    ${placing && (() => {
      const d = DAYS[placing.i];
      const who = placing.who;
      const sub = subs.find((x) => keyOf(x) === who);
      const notes = DAY_SHIFTS[d.key].map((sh) => sub?.slot_notes?.[`${d.key}_${sh}`] && `${SHIFT_LABELS[sh]}: ${sub.slot_notes[`${d.key}_${sh}`]}`).filter(Boolean);
      const availFor = (pl) => pl.shift && sub?.availability?.[`${d.key}_${pl.shift}`];
      return html`<${Modal} title=${`איפה לשבץ את ${label(who)}?`} onClose=${() => setPlacing(null)}>
        <p class="muted small">${d.label} ${formatShort(addDaysKey(week, placing.i))}${sub ? (sub.verbalOnly ? " · 🗣️ זמינות בע״פ" : "") : " · לא הגיש זמינות"}</p>
        ${sub?.verbalNote && html`<p class="note-line small">🗣️ ${sub.verbalNote}</p>`}
        ${notes.map((n) => html`<p class="note-line small">💬 ${n}</p>`)}
        ${[["bowling", "🎳 באולינג"], ["walter", "🐙 וולטר פארק"]].map(([g, title]) => html`<div class=${"place-pick " + g}>
          <b>${title}</b>
          <div class="place-opts">${placesFor(d.key, placing.i).filter((pl) => pl.group === g).map((pl) => {
            const on = (schedule[pl.key] || []).includes(who);
            return html`<button class=${"place-opt " + (on ? "on" : "")} onClick=${() => (on ? remove(pl.key, who) : add(pl.key, who))}>
              ${on ? "✓ " : ""}${pl.label}${availFor(pl) ? html` <small>זמין</small>` : ""}
            </button>`;
          })}</div>
          ${placesFor(d.key, placing.i).some((pl) => pl.group === g && (schedule[pl.key] || []).includes(who)) && html`<div class="station-pick">
            <span class="small"><b>🎯 עמדה:</b></span>
            ${STATIONS.map((st) => {
              const k = stationKey(d.key, g, st.key);
              const on = (schedule[k] || []).includes(who);
              return html`<button class=${"station-opt " + (on ? "on" : "")} onClick=${() => (on ? remove(k, who) : add(k, who))}>${st.icon} ${st.label}</button>`;
            })}
          </div>`}
        </div>`)}
        <button class="btn primary wide mt" onClick=${() => setPlacing(null)}>סיום</button>
      <//>`;
    })()}
    <datalist id="people">${people.map((p) => html`<option value=${p.full_name || p.email} />`)}</datalist>
  </div>`;
}
