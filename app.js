/*
 * Fleet Manager – Taxi & Pragia fleet management (static front end for GitHub Pages).
 * Talks to the Google Apps Script backend (Code.gs) set in config.js,
 * or to a built-in demo backend with sample data when no backend is connected.
 */
(function () {
  "use strict";

  var C = window.FleetCalc;
  var API_URL = String((window.FLEET_CONFIG || {}).API_URL || "").trim();
  var TZ = "Africa/Accra";
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var EDUCATION = ["Basic/JHS", "SHS/Vocational", "Tertiary", "None"];
  var DEFAULT_SETUP = {
    businessName: "Fleet Manager",
    email: "",
    phone: "",
    logoUrl: "",
    wallpaperUrl: "",
    primaryColor: "#0B3D2E",
    accentColor: "#F5B301",
    managerName: "", managerPhone: "", reminderTime: "18:00",
  };
  var OWNER_PAGES = [
    ["dashboard", "Dashboard"],
    ["targets", "Sales Targets"],
    ["inbox", "Review submissions"],
    ["letters", "Business Letters"],
    ["analytics", "Sales Days"],
    ["logs", "Transactions"],
    ["reports", "Reports"],
    ["drivers", "Drivers"],
    ["setup", "Setup"],
  ];

  var state = {
    session: null,
    correcting: "", letter: null, recordType: "Daily",
    setup: Object.assign({}, DEFAULT_SETUP),
    users: [],
    logs: [],
    targets: [], targetMonth: todayAccra().slice(0, 7),
    loaded: false,
    filter: { vehicle: "all", month: "", from: "", to: "" },
    search: "",
    logLimit: 100,
    sections: { summary: true, monthly: true, vehicles: true, days: true, targets: true, transactions: false },
    pending: {},
    demoOpen: !API_URL,
  };

  var app = document.getElementById("app");

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) {
    return "GHS " + Number(n || 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function todayAccra() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
  function dow(iso) {
    var p = iso.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]).getDay();
  }
  function fmtDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return iso || "";
    var p = iso.split("-");
    return DAYS[dow(iso)].slice(0, 3) + ", " + +p[2] + " " + MONTHS[+p[1] - 1].slice(0, 3) + " " + p[0];
  }
  function fmtMonth(ym) {
    var p = ym.split("-");
    return MONTHS[+p[1] - 1] + " " + p[0];
  }
  function periodLabel(l) {
    if (C.recordType(l) !== "Weekly") return "Daily";
    return "Weekly · " + fmtDate(l.periodStart || C.weekStart(l.date)) + " – " + fmtDate(l.periodEnd || C.weekEnd(l.date));
  }
  function targetView(t) {
    if (state.session && state.session.user.role !== "Owner") return t;
    return Object.assign({}, t, C.targetProgress(t, state.logs));
  }
  function progressBar(value) {
    var pct = Math.max(0, Number(value) || 0);
    return '<div class="progress-track" role="progressbar" aria-label="Target progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.min(100, pct) + '"><span class="' + (pct >= 100 ? "met" : "") + '" style="width:' + Math.min(100, pct) + '%"></span></div>';
  }
  function safeUrl(u) {
    u = String(u || "");
    if (/^https:\/\/[^\s"'<>()\\]+$/.test(u)) return u;
    if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(u)) return u;
    return "";
  }
  function isHex(c) {
    return /^#[0-9a-fA-F]{6}$/.test(c || "");
  }
  function contrast(hex) {
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#14201B" : "#FFFFFF";
  }
  function toast(msg, bad) {
    var t = document.getElementById("toast");
    t.textContent = msg;
    t.className = "show" + (bad ? " bad" : "");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.className = ""; }, 4200);
  }
  function store(key, val) {
    try {
      if (val === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(val));
    } catch (e) { /* storage full or blocked */ }
  }
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }
  function logoHtml(cls) {
    var u = safeUrl(state.setup.logoUrl);
    return '<img class="' + cls + '" src="' + esc(u || "logo.svg") + '" alt="' + esc(state.setup.businessName) + ' logo" referrerpolicy="no-referrer">';
  }

  /* ---------- theme & live banner ---------- */
  function applyTheme() {
    var s = state.setup, root = document.documentElement.style;
    var p = isHex(s.primaryColor) ? s.primaryColor : DEFAULT_SETUP.primaryColor;
    var a = isHex(s.accentColor) ? s.accentColor : DEFAULT_SETUP.accentColor;
    root.setProperty("--primary", p);
    root.setProperty("--primary-fg", contrast(p));
    root.setProperty("--accent", a);
    root.setProperty("--accent-fg", contrast(a));
    document.title = s.businessName + " — Fleet Manager";
  }
  function tick() {
    var now = new Date();
    var parts = {};
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).formatToParts(now).forEach(function (p) { parts[p.type] = p.value; });
    var h = +parts.hour % 24;
    var greet = h < 12 ? "Good Morning" : h < 17 ? "Good Afternoon" : "Good Evening";
    var name = state.session ? ", " + state.session.user.fullName.split(" ")[0] : "";
    document.getElementById("bGreet").textContent = greet + name;
    document.getElementById("bDate").textContent = parts.weekday + ", " + parts.day + " " + parts.month + " " + parts.year;
    document.getElementById("bClock").textContent = (h < 10 ? "0" + h : h) + ":" + parts.minute + ":" + parts.second;
  }

  /* ---------- demo backend (sample data, kept in this browser only) ---------- */
  var demo = (function () {
    var KEY = "fleet_demo_v3", db = null;
    function rng(seed) {
      return function () {
        seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
        var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    function seed() {
      var users = [
        { id: "U1", fullName: "Demo Owner", dob: "1980-03-14", gender: "Female", username: "owner", pin: "1234", role: "Owner", ghanaCard: "GHA-712345678-1", licenseId: "", licensePictureUrl: "", education: "Tertiary", vehicleId: "", vehicleType: "", status: "Active" },
        { id: "U2", fullName: "Kwame Mensah", dob: "1991-07-02", gender: "Male", username: "0241234567", pin: "1111", role: "Driver", ghanaCard: "GHA-723456789-2", licenseId: "MEN-02079114-01", licensePictureUrl: "", education: "SHS/Vocational", vehicleId: "GR-1432-21", vehicleType: "Taxi", status: "Active" },
        { id: "U3", fullName: "Abena Osei", dob: "1994-11-20", gender: "Female", username: "0552345678", pin: "1111", role: "Driver", ghanaCard: "GHA-734567890-3", licenseId: "OSE-20119422-02", licensePictureUrl: "", education: "Tertiary", vehicleId: "GT-8820-22", vehicleType: "Taxi", status: "Active" },
        { id: "U4", fullName: "Yaw Boateng", dob: "1998-01-09", gender: "Male", username: "0203456789", pin: "1111", role: "Driver", ghanaCard: "GHA-745678901-4", licenseId: "BOA-09019833-03", licensePictureUrl: "", education: "Basic/JHS", vehicleId: "M-23-AS-4410", vehicleType: "Pragia", status: "Active" },
        { id: "U5", fullName: "Kofi Adjei", dob: "1989-05-27", gender: "Male", username: "0274567890", pin: "1111", role: "Driver", ghanaCard: "GHA-756789012-5", licenseId: "ADJ-27058944-04", licensePictureUrl: "", education: "None", vehicleId: "M-24-GR-1178", vehicleType: "Pragia", status: "Active" },
        { id: "U6", fullName: "Ama Darko", dob: "1987-09-12", gender: "Female", username: "manager", pin: "2222", role: "Manager", permissions: ["targets"], ghanaCard: "", licenseId: "", licensePictureUrl: "", education: "Tertiary", vehicleId: "", vehicleType: "", status: "Active" },
      ];
      var r = rng(20240607), logs = [], t = todayAccra().split("-");
      var factor = [0.62, 0.95, 0.9, 1.0, 1.06, 1.32, 1.22];
      for (var i = 120; i >= 1; i--) {
        var date = new Date(Date.UTC(+t[0], +t[1] - 1, +t[2] - i)).toISOString().slice(0, 10);
        users.filter(function (u) { return u.role === "Driver"; }).forEach(function (u) {
          if (u.id === "U2" && date >= C.weekStart(todayAccra())) return;
          if (r() < 0.1) return;
          var base = u.vehicleType === "Taxi" ? 390 : 215;
          var boost = i === 23 ? 1.9 : i === 58 ? 0.35 : 1;
          var gross = Math.round((base * factor[dow(date)] * boost * (0.82 + r() * 0.36)) / 5) * 5;
          var other = r() < 0.3 ? Math.round(5 + r() * 35) : 0;
          var log = {
            gross: gross,
            fuel: Math.round(gross * (0.22 + r() * 0.08)),
            wages: u.vehicleType === "Taxi" ? 60 : 40,
            maintenance: r() < 0.07 ? Math.round((60 + r() * 220) / 10) * 10 : 0,
            other: other,
            otherReason: other ? C.OTHER_REASONS[Math.floor(r() * 9)] : "",
          };
          logs.push(makeLog(u, date, log, logs.length + 1));
        });
      }
      users.forEach(function (u) { u.issuedPin = u.role === "Owner" ? "" : u.pin; u.resetRequested = ""; });
      var month = todayAccra().slice(0, 7);
      var targets = [
        { id: "T1", username: "0241234567", driverName: "Kwame Mensah", month: month, frequency: "Daily", amount: 400, updatedAt: new Date().toISOString(), setBy: "Demo Owner" },
        { id: "T2", username: "0203456789", driverName: "Yaw Boateng", month: month, frequency: "Weekly", amount: 1200, updatedAt: new Date().toISOString(), setBy: "Ama Darko" },
      ];
      return { setup: Object.assign({}, DEFAULT_SETUP, { businessName: "Akwaaba Fleet Services", email: "info@akwaabafleet.example", phone: "+233 24 000 0000", managerName: "Ama Darko", managerPhone: "+233 20 000 0000" }), users: users, logs: logs, targets: targets };
    }
    function makeLog(u, date, input, n) {
      var t = C.totals(input), period = C.periodFor(input.recordType || "Daily", date);
      return {
        status: "Submitted", receiptNo: C.receiptNo(date, n), reviewedAt: "", reviewedBy: "", reviewNote: "",
        id: "L" + n, timestamp: date + "T19:30:00Z", date: date, username: u.username, driverName: u.fullName,
        vehicleId: u.vehicleId, vehicleType: u.vehicleType, gross: t.gross, fuel: t.fuel, wages: t.wages,
        maintenance: t.maintenance, other: t.other, otherReason: C.reasonText(input), totalExpenses: t.totalExpenses, net: t.net,
        recordType: period.recordType, periodStart: period.periodStart, periodEnd: period.periodEnd,
      };
    }
    function load() {
      if (!db) db = read(KEY);
      if (!db || !db.users || !db.logs) db = seed();
      if (!db.targets) db.targets = [];
      return db;
    }
    function save() { store(KEY, db); }
    function pub(u) { var o = Object.assign({}, u); delete o.pin; delete o.issuedPin; delete o.resetRequested; return o; }
    function ownerPub(u) { var o = Object.assign({}, u); delete o.pin; return o; }
    function fail(m) { throw new Error(m); }
    function staffFor(user) {
      if (user.role === "Owner") return db.users.map(ownerPub);
      if (C.canAccess(user, "drivers")) return db.users.filter(function (u) { return u.role === "Driver"; }).map(ownerPub);
      if (["targets", "letters", "inbox"].some(function (key) { return C.canAccess(user, key); })) return db.users.filter(function (u) { return u.role === "Driver"; }).map(function (u) { return {id:u.id,fullName:u.fullName,username:u.username,role:u.role,vehicleId:u.vehicleId,vehicleType:u.vehicleType,status:u.status}; });
      fail("The owner has not allowed you to access this section.");
    }
    function requireSection(user, section) {
      if (!C.canAccess(user, section)) fail(user.role === "Manager" ? "The owner has not allowed you to access this section." : "Only the owner can do this.");
    }
    function targetsFor(user) {
      return db.targets.filter(function (t) { return user.role !== "Driver" || t.username === user.username; }).map(function (t) {
        return Object.assign({}, t, C.targetProgress(t, db.logs));
      }).sort(function (a, b) { return a.month === b.month ? a.driverName.localeCompare(b.driverName) : (a.month < b.month ? 1 : -1); });
    }
    function me(session) {
      var u = session && db.users.find(function (x) { return x.id === session.user.id && x.status === "Active"; });
      return u || fail("Please log in again.");
    }
    function call(action, p, session) {
      load();
      if (action === "getSetup") return db.setup;
      if (action === "login") {
        var name = String(p.username || "").trim().toLowerCase();
        var hit = db.users.find(function (u) { return u.username.toLowerCase() === name && u.pin === p.pin && u.status === "Active"; });
        return hit ? { token: "demo", user: pub(hit) } : fail("Wrong username or PIN.");
      }
      if (action === "requestPinReset") {
        var name = String(p.username || "").trim().toLowerCase();
        if (!name) fail("Enter your username or phone number.");
        var target = db.users.find(function (u) { return u.username.toLowerCase() === name; });
        if (target) { target.resetRequested = new Date().toISOString(); save(); }
        return { sent: true };
      }
      var user = me(session);
      if (action === "getMe") return pub(user);
      if (action === "changePin") {
        if (!C.isPin(p.newPin)) fail("The new PIN must be exactly 4 digits.");
        if (user.pin !== p.currentPin) fail("Your current PIN is not correct.");
        if (p.newPin === p.currentPin) fail("Choose a PIN different from the current one.");
        user.pin = p.newPin; user.issuedPin = ""; user.resetRequested = ""; save();
        return { token: "demo" };
      }
      if (action === "listLogs") {
        if (user.role === "Owner" || ["dashboard", "inbox", "analytics", "logs", "reports"].some(function (key) { return C.canAccess(user, key); })) return db.logs;
        if (user.role !== "Driver") fail("Only owners and drivers can view transaction records.");
        var own = db.logs.filter(function (l) { return l.username === user.username; }), recent = own.slice(-60);
        return own.filter(function (l) { return C.canCorrect(l) || recent.indexOf(l) !== -1; });
      }
      if (action === "submitLog") {
        if (user.role !== "Driver") fail("Only a driver can submit a sales record.");
        var errs = C.validateLog(p.log);
        if (errs.length) fail(errs[0]);
        if (["Daily", "Weekly"].indexOf(p.log.recordType || "Daily") === -1) fail("Choose daily or weekly sales.");
        if (!user.vehicleId) fail("No vehicle is assigned to you yet. Ask the owner.");
        if (p.log.logId) {
          var old = db.logs.find(function (l) { return l.id === p.log.logId && l.username === user.username; });
          if (!old || !C.canCorrect(old)) fail("Only a record returned by the owner can be corrected.");
          Object.assign(old, C.totals(p.log), { otherReason: C.reasonText(p.log), status: "Resubmitted", timestamp: new Date().toISOString() });
          save(); return old;
        }
        var date = todayAccra(), period = C.periodFor(p.log.recordType || "Daily", date);
        if (db.logs.some(function (l) { return l.username === user.username && C.samePeriod(l, period.recordType, date); })) fail(period.recordType === "Weekly" ? "You have already submitted this week's record." : "You have already submitted today's daily record.");
        if (db.logs.some(function (l) { return l.username === user.username && C.overlapsPeriod(l, period.recordType, date); })) fail("This period already contains recorded sales. Switch recording mode for the next uncovered period to avoid counting sales twice.");
        var log = makeLog(user, date, p.log, db.logs.length + 1);
        log.timestamp = new Date().toISOString();
        db.logs.push(log); save();
        return log;
      }
      if (action === "listTargets") { if (user.role !== "Driver") requireSection(user, "targets"); return targetsFor(user); }
      if (action === "saveTarget") {
        requireSection(user, "targets");
        var target = p.target, targetErrors = C.validateTarget(target);
        if (targetErrors.length) fail(targetErrors[0]);
        var driver = db.users.find(function (u) { return u.username === target.username && u.role === "Driver" && u.status === "Active"; });
        if (!driver) fail("Choose an active driver.");
        var existing = target.id ? db.targets.find(function (t) { return t.id === target.id; }) : db.targets.find(function (t) { return t.username === target.username && t.month === target.month; });
        if (target.id && !existing) fail("That target no longer exists.");
        if (db.targets.some(function (t) { return t.username === target.username && t.month === target.month && (!existing || t.id !== existing.id); })) fail("This driver already has a target for that month. Edit the existing target instead.");
        var saved = Object.assign({}, existing || {}, { id: existing ? existing.id : "T" + Date.now(), username: driver.username, driverName: driver.fullName, month: target.month, frequency: target.frequency, amount: C.amount(target.amount), updatedAt: new Date().toISOString(), setBy: user.fullName });
        if (existing) db.targets[db.targets.indexOf(existing)] = saved; else db.targets.push(saved);
        save(); return { targets: targetsFor(user) };
      }
      if (action === "listUsers") return staffFor(user);
      var section = {reviewLog:"inbox",resetPin:"drivers",saveUser:"drivers",saveSetup:"setup",uploadImage:p.kind === "license" ? "drivers" : "setup"}[action];
      if (!section) fail("Unknown action");
      requireSection(user, section);
      if (action === "reviewLog") {
        var log = db.logs.find(function (l) { return l.id === p.logId; });
        if (!log) fail("That record could not be found.");
        var error = C.reviewError(log, p.decision, p.note);
        if (error) fail(error);
        Object.assign(log, { status: p.decision === "acknowledge" ? "Acknowledged" : "Returned", reviewedAt: new Date().toISOString(), reviewedBy: user.fullName, reviewNote: p.decision === "return" ? String(p.note).trim() : "" });
        save(); return log;
      }
      if (action === "resetPin") {
        var target = db.users.find(function (u) { return u.id === p.userId; });
        if (!target || target.id === user.id) fail('Use "Change my PIN" for your own account.');
        if (user.role !== "Owner" && target.role !== "Driver") fail("Only the owner can manage owner or manager accounts.");
        if (p.pin && !C.isPin(p.pin)) fail("The PIN must be exactly 4 digits.");
        var pin = p.pin || ("0000" + Math.floor(Math.random() * 10000)).slice(-4);
        target.pin = pin; target.issuedPin = pin; target.resetRequested = ""; save();
        return { pin: pin, users: staffFor(user) };
      }
      if (action === "uploadImage") return { url: p.dataUrl };
      if (action === "saveSetup") { db.setup = Object.assign({}, db.setup, p.setup); save(); return db.setup; }
      if (action === "saveUser") {
        var d = p.user, existing = d.id && db.users.find(function (u) { return u.id === d.id; });
        if (user.role !== "Owner" && (d.role !== "Driver" || (existing && existing.role !== "Driver"))) fail("Only the owner can manage owner or manager accounts.");
        d.permissions = d.role === "Manager" && user.role === "Owner" ? C.permissionsOf(d) : [];
        if (db.users.some(function (u) { return u.username.toLowerCase() === String(d.username).toLowerCase() && u.id !== d.id; })) fail("That phone/username is already in use.");
        if (existing) {
          if (existing.id === user.id && (d.role !== "Owner" || d.status !== "Active")) fail("You cannot remove your own owner access.");
          var pin = d.pin || existing.pin;
          Object.assign(existing, d, { pin: pin });
          if (d.pin) { existing.issuedPin = existing.id === user.id ? "" : d.pin; existing.resetRequested = ""; }
        } else {
          db.users.push(Object.assign({}, d, { id: "U" + Date.now(), issuedPin: d.pin, resetRequested: "" }));
        }
        save();
        return { users: staffFor(user), token: "" };
      }
      fail("Unknown action");
    }
    return { call: function (a, p, s) { return Promise.resolve().then(function () { return call(a, p || {}, s); }); } };
  })();

  /* ---------- backend calls ---------- */
  function call(action, payload, forceDemo) {
    var s = state.session;
    if (forceDemo || (s && s.demo) || !API_URL) return demo.call(action, payload, s);
    var body = Object.assign({ action: action, token: s ? s.token : "" }, payload || {});
    return fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body),
      redirect: "follow",
    })
      .then(function (r) { return r.json(); })
      .catch(function () { throw new Error("Could not reach the server. Check your internet connection."); })
      .then(function (j) {
        if (j.ok) return j.data;
        if (j.code === "AUTH" && state.session) { logout(); }
        throw new Error(j.error || "Something went wrong.");
      });
  }
  function loadPublicSetup() {
    var cached = read("fleet_setup");
    if (cached) state.setup = Object.assign({}, DEFAULT_SETUP, cached);
    applyTheme();
    return call("getSetup", {}, state.session ? state.session.demo : false)
      .then(function (s) { setSetup(s); })
      .catch(function () { /* keep cached branding */ });
  }
  function setSetup(s) {
    state.setup = Object.assign({}, DEFAULT_SETUP, s);
    if (!(state.session && state.session.demo) && API_URL) store("fleet_setup", state.setup);
    applyTheme();
  }
  function logout() {
    state.correcting = ""; state.letter = null; state.recordType = "Daily";
    state.session = null; state.loaded = false; state.users = []; state.logs = []; state.targets = [];
    state.search = ""; state.logLimit = 100; state.filter = { vehicle: "all", month: "", from: "", to: "" };
    store("fleet_session", null);
    location.hash = "#/login";
    loadPublicSetup().then(route);
    route();
  }
  function canPage(key) { return C.canAccess(state.session && state.session.user, key); }
  function loadData() {
    var session = state.session;
    return call("getMe").then(function (user) {
      if (state.session !== session) return;
      state.session.user = user; store("fleet_session", state.session);
      var role = user.role;
      var logsAllowed = role === "Driver" || ["dashboard", "inbox", "analytics", "logs", "reports"].some(canPage);
      var staffAllowed = role !== "Driver" && ["drivers", "targets", "letters", "inbox"].some(canPage);
      return Promise.all([
        logsAllowed ? call("listLogs") : Promise.resolve([]),
        staffAllowed ? call("listUsers") : Promise.resolve([]),
        role === "Driver" || canPage("targets") ? call("listTargets") : Promise.resolve([]),
      ]).then(function (r) {
        state.logs = r[0].slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
        state.users = r[1]; state.targets = r[2];
        if (role === "Driver" && state.logs.length) state.recordType = C.recordType(state.logs[0]);
        state.loaded = true;
      });
    });
  }

  /* ---------- numbers ---------- */
  function sum(logs) {
    var t = { gross: 0, fuel: 0, wages: 0, maintenance: 0, other: 0, totalExpenses: 0, net: 0, count: logs.length };
    logs.forEach(function (l) {
      t.gross += +l.gross || 0; t.fuel += +l.fuel || 0; t.wages += +l.wages || 0;
      t.maintenance += +l.maintenance || 0; t.other += +l.other || 0;
      t.totalExpenses += +l.totalExpenses || 0; t.net += +l.net || 0;
    });
    return t;
  }
  function groupBy(logs, keyFn) {
    var m = new Map();
    logs.forEach(function (l) { var k = keyFn(l); if (!m.has(k)) m.set(k, []); m.get(k).push(l); });
    return m;
  }
  function filtered() {
    var f = state.filter;
    return state.logs.filter(function (l) {
      return (f.vehicle === "all" || l.vehicleId === f.vehicle) && (!f.from || l.date >= f.from) && (!f.to || l.date <= f.to);
    });
  }
  function analyse(logs) {
    // Weekly totals cannot identify which weekday made the sales.
    logs = logs.filter(function (l) { return C.recordType(l) === "Daily"; });
    var days = [];
    groupBy(logs, function (l) { return l.date; }).forEach(function (list, date) {
      var s = sum(list);
      days.push({ date: date, gross: s.gross, net: s.net, count: s.count });
    });
    days.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var wd = DAYS.map(function (name) { return { name: name, total: 0, net: 0, n: 0, avg: 0, avgNet: 0 }; });
    days.forEach(function (d) { var w = wd[dow(d.date)]; w.total += d.gross; w.net += d.net; w.n++; });
    wd.forEach(function (w) { if (w.n) { w.avg = w.total / w.n; w.avgNet = w.net / w.n; } });
    var active = wd.filter(function (w) { return w.n; });
    var byAvg = active.slice().sort(function (a, b) { return b.avg - a.avg; });
    var n = days.length || 1;
    var mean = days.reduce(function (a, d) { return a + d.gross; }, 0) / n;
    var sd = Math.sqrt(days.reduce(function (a, d) { return a + Math.pow(d.gross - mean, 2); }, 0) / n);
    var byGross = days.slice().sort(function (a, b) { return b.gross - a.gross; });
    return {
      days: days,
      weekdays: wd,
      best: byAvg[0] || null,
      worst: byAvg.length > 1 ? byAvg[byAvg.length - 1] : null,
      meanGross: days.length ? mean : 0,
      avgNet: days.length ? days.reduce(function (a, d) { return a + d.net; }, 0) / n : 0,
      top: byGross.slice(0, 5),
      low: byGross.slice(-5).reverse(),
      outliers: sd > 0 ? days.filter(function (d) { return Math.abs(d.gross - mean) / sd >= 2; }).map(function (d) {
        return { date: d.date, gross: d.gross, high: d.gross > mean, pct: Math.round(((d.gross - mean) / mean) * 100) };
      }) : [],
      losses: logs.filter(function (l) { return l.net < 0; }),
    };
  }

  /* ---------- charts (plain SVG, prints cleanly) ---------- */
  function compact(v) {
    return v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + "k" : String(Math.round(v));
  }
  function barChart(items, o) {
    o = Object.assign({ h: 250, colors: ["var(--primary)", "var(--accent)"], every: 1, label: "Chart" }, o);
    if (!items.length) return '<p class="empty">No records for this selection yet.</p>';
    var W = 720, H = o.h, pl = 46, pr = 8, pt = 14, pb = 30, ih = H - pt - pb;
    var raw = Math.max.apply(null, items.map(function (i) { return Math.max.apply(null, i.values); }).concat([1]));
    var pw = Math.pow(10, Math.floor(Math.log10(raw)));
    var max = Math.ceil(raw / pw) * pw;
    var iw = (W - pl - pr) / items.length, k = items[0].values.length;
    var bw = Math.max(1, Math.min(44, (iw * 0.74) / k));
    var out = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(o.label) + '">';
    for (var g = 0; g <= 4; g++) {
      var y = pt + ih * (1 - g / 4);
      out += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y + '" y2="' + y + '" class="grid"/>';
      out += '<text x="' + (pl - 6) + '" y="' + (y + 4) + '" text-anchor="end" class="axis">' + compact((max * g) / 4) + "</text>";
    }
    items.forEach(function (it, i) {
      var x0 = pl + i * iw + (iw - bw * k) / 2;
      it.values.forEach(function (v, j) {
        var h = Math.max(0, (Math.max(v, 0) / max) * ih);
        out += '<rect x="' + (x0 + j * bw).toFixed(1) + '" y="' + (pt + ih - h).toFixed(1) + '" width="' + Math.max(1, bw - (k > 1 || iw > 8 ? 1.5 : 0)).toFixed(1) +
          '" height="' + h.toFixed(1) + '" rx="' + Math.min(3, bw / 3) + '" fill="' + ((it.colors && it.colors[j]) || o.colors[j]) + '"><title>' +
          esc(it.title || it.label) + ": " + money(v) + "</title></rect>";
      });
      if (i % o.every === 0) out += '<text x="' + (pl + i * iw + iw / 2).toFixed(1) + '" y="' + (H - 9) + '" text-anchor="middle" class="axis">' + esc(it.label) + "</text>";
    });
    return out + "</svg>";
  }

  /* ---------- shared pieces ---------- */
  function vehicles() {
    var seen = {}, list = [];
    state.users.concat(state.logs).forEach(function (x) {
      if (x.vehicleId && !seen[x.vehicleId]) { seen[x.vehicleId] = 1; list.push({ id: x.vehicleId, type: x.vehicleType || "" }); }
    });
    return list.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
  }
  function monthsList() {
    var seen = {};
    state.logs.forEach(function (l) { seen[l.date.slice(0, 7)] = 1; });
    return Object.keys(seen).sort().reverse();
  }
  function filterBar() {
    var f = state.filter;
    return '<form class="filters no-print" data-form="filters" aria-label="Filters">' +
      '<label>Vehicle<select data-f="vehicle"><option value="all">Entire fleet</option>' +
      vehicles().map(function (v) { return '<option value="' + esc(v.id) + '"' + (f.vehicle === v.id ? " selected" : "") + ">" + esc(v.id + (v.type ? " · " + v.type : "")) + "</option>"; }).join("") +
      "</select></label>" +
      '<label>Month<select data-f="month"><option value="">All time</option>' +
      monthsList().map(function (m) { return '<option value="' + m + '"' + (f.month === m ? " selected" : "") + ">" + esc(fmtMonth(m)) + "</option>"; }).join("") +
      "</select></label>" +
      '<label>From<input type="date" data-f="from" value="' + esc(f.from) + '"></label>' +
      '<label>To<input type="date" data-f="to" value="' + esc(f.to) + '"></label>' +
      '<button type="button" class="btn ghost" data-act="clear-filters">Clear</button></form>';
  }
  function filterLabel() {
    var f = state.filter;
    var who = f.vehicle === "all" ? "Entire fleet" : "Vehicle " + f.vehicle;
    var when = f.month ? fmtMonth(f.month) : f.from || f.to ? (f.from ? fmtDate(f.from) : "Start") + " – " + (f.to ? fmtDate(f.to) : "Today") : "All time";
    return who + " · " + when;
  }
  function kpis(t) {
    var cards = [
      ["Gross Sales", t.gross, "k-gross"], ["Fuel", t.fuel, ""], ["Wages / Salary", t.wages, ""],
      ["Maintenance", t.maintenance, ""], ["Other Expenses", t.other, ""], ["Net Profit", t.net, "k-net"],
    ];
    return '<div class="kpis">' + cards.map(function (c) {
      return '<div class="kpi ' + c[2] + '"><span>' + c[0] + "</span><strong>" + money(c[1]) + "</strong></div>";
    }).join("") + "</div>";
  }
  function totalsCells(t) {
    return ["gross", "fuel", "wages", "maintenance", "other", "net"].map(function (k) {
      return '<td class="num' + (k === "net" && t.net < 0 ? " neg" : "") + '">' + money(t[k]) + "</td>";
    }).join("");
  }
  var MONEY_HEAD = '<th class="num">Gross Sales</th><th class="num">Fuel</th><th class="num">Wages</th><th class="num">Maintenance</th><th class="num">Other</th><th class="num">Net Profit</th>';
  function monthlyTable(logs) {
    var groups = groupBy(logs, function (l) { return l.date.slice(0, 7); });
    var keys = Array.from(groups.keys()).sort().reverse();
    if (!keys.length) return '<p class="empty">No records for this selection yet.</p>';
    return '<div class="table-wrap"><table><thead><tr><th>Month</th><th class="num">Records</th>' + MONEY_HEAD + "</tr></thead><tbody>" +
      keys.map(function (k) {
        var t = sum(groups.get(k));
        return "<tr><td>" + esc(fmtMonth(k)) + '</td><td class="num">' + t.count + "</td>" + totalsCells(t) + "</tr>";
      }).join("") +
      '</tbody><tfoot><tr><td>All-time total</td><td class="num">' + logs.length + "</td>" + totalsCells(sum(logs)) + "</tr></tfoot></table></div>";
  }
  function vehicleTable(logs) {
    var groups = groupBy(logs, function (l) { return l.vehicleId; });
    var keys = Array.from(groups.keys()).sort();
    if (!keys.length) return '<p class="empty">No records for this selection yet.</p>';
    return '<div class="table-wrap"><table><thead><tr><th>Vehicle</th><th>Type</th><th class="num">Records</th>' + MONEY_HEAD + "</tr></thead><tbody>" +
      keys.map(function (k) {
        var list = groups.get(k), t = sum(list);
        return "<tr><td>" + esc(k) + "</td><td>" + esc(list[0].vehicleType) + '</td><td class="num">' + t.count + "</td>" + totalsCells(t) + "</tr>";
      }).join("") + "</tbody></table></div>";
  }
  function logsTable(logs) {
    if (!logs.length) return '<p class="empty">No submissions match this selection.</p>';
    return '<div class="table-wrap"><table class="log-table"><thead><tr><th>Date</th><th>Sales period</th><th>Driver</th><th>Vehicle</th><th class="num">Gross</th><th class="num">Fuel</th><th class="num">Wages</th><th class="num">Maint.</th><th class="num">Other</th><th>Other reason</th><th class="num">Total exp.</th><th class="num">Net</th><th>Status / Receipt</th></tr></thead><tbody>' +
      logs.map(function (l) {
        return "<tr><td>" + esc(fmtDate(l.date)) + "</td><td>" + esc(periodLabel(l)) + "</td><td>" + esc(l.driverName) + "</td><td>" + esc(l.vehicleId) + " <small>" + esc(l.vehicleType) + "</small></td>" +
          '<td class="num">' + money(l.gross) + '</td><td class="num">' + money(l.fuel) + '</td><td class="num">' + money(l.wages) + '</td><td class="num">' + money(l.maintenance) +
          '</td><td class="num">' + money(l.other) + "</td><td>" + (esc(l.otherReason) || "—") + '</td><td class="num">' + money(l.totalExpenses) +
          '</td><td class="num' + (l.net < 0 ? " neg" : "") + '"><b>' + money(l.net) + '</b></td><td>' + statusPill(l) + ' <button class="btn ghost no-print" data-act="receipt" data-id="' + esc(l.id) + '">Receipt</button><small>' + esc(l.receiptNo || "") + '</small></td></tr>';
      }).join("") + "</tbody></table></div>";
  }
  function insights(a) {
    if (!a.days.length) return '<p class="empty">No records for this selection yet.</p>';
    function rows(list) {
      return list.map(function (d) { return "<li><span>" + esc(fmtDate(d.date)) + "</span><b>" + money(d.gross) + "</b></li>"; }).join("");
    }
    var tips = [];
    if (a.best) tips.push("<b>" + a.best.name + "</b> is your strongest day, averaging " + money(a.best.avg) + " in sales. Keep every vehicle on the road and avoid servicing on " + a.best.name + "s.");
    if (a.worst) tips.push("<b>" + a.worst.name + "</b> is the quietest day at " + money(a.worst.avg) + " on average — the best day to schedule maintenance and rest days.");
    var alerts = a.outliers.slice(-6).reverse().map(function (o) {
      return '<li class="' + (o.high ? "up" : "down") + '"><span>' + esc(fmtDate(o.date)) + " — unusually " + (o.high ? "high" : "low") + " sales (" + (o.pct > 0 ? "+" : "") + o.pct + "% vs average)</span><b>" + money(o.gross) + "</b></li>";
    }).concat(a.losses.slice(0, 4).map(function (l) {
      return '<li class="down"><span>' + esc(fmtDate(l.date)) + " — " + esc(l.driverName) + " (" + esc(l.vehicleId) + ") spent more than was earned</span><b>" + money(l.net) + "</b></li>";
    }));
    return '<div class="insight-grid">' +
      '<div class="stat"><span>Highest sales day of the week</span><strong>' + (a.best ? a.best.name : "—") + "</strong><small>" + (a.best ? money(a.best.avg) + " average" : "") + "</small></div>" +
      '<div class="stat"><span>Lowest sales day of the week</span><strong>' + (a.worst ? a.worst.name : "—") + "</strong><small>" + (a.worst ? money(a.worst.avg) + " average" : "") + "</small></div>" +
      '<div class="stat"><span>Average daily remittance</span><strong>' + money(a.avgNet) + "</strong><small>across " + a.days.length + " working days</small></div>" +
      '<div class="stat"><span>Average daily sales</span><strong>' + money(a.meanGross) + "</strong><small>gross, all vehicles in selection</small></div></div>" +
      (tips.length ? '<ul class="tips">' + tips.map(function (t) { return "<li>" + t + "</li>"; }).join("") + "</ul>" : "") +
      '<div class="two"><div><h3>Highest sales dates</h3><ol class="rank up">' + rows(a.top) + '</ol></div><div><h3>Lowest sales dates</h3><ol class="rank down">' + rows(a.low) + "</ol></div></div>" +
      "<h3>Outlier alerts</h3>" + (alerts.length ? '<ul class="alerts">' + alerts.join("") + "</ul>" : '<p class="empty">No unusual days in this selection.</p>');
  }
  function weekdayChart(a) {
    var best = a.best && a.best.name, worst = a.worst && a.worst.name;
    return barChart(a.weekdays.map(function (w) {
      return { label: w.name.slice(0, 3), title: w.name + " average", values: [w.avg], colors: [w.name === best ? "var(--good)" : w.name === worst ? "var(--danger)" : "var(--primary)"] };
    }), { label: "Average sales by day of the week" });
  }

  /* ---------- login ---------- */
  function renderLogin() {
    var s = state.setup;
    var contacts = (s.email ? '<li><span>Email</span><a href="mailto:' + esc(s.email) + '">' + esc(s.email) + "</a></li>" : "") +
      (s.phone ? '<li><span>Contact</span><a href="tel:' + esc(s.phone.replace(/[^\d+]/g, "")) + '">' + esc(s.phone) + "</a></li>" : "");
    app.innerHTML =
      '<div class="login"><section class="login-art" id="wall"><div class="login-brand">' + logoHtml("logo-lg") +
      "<h1>" + esc(s.businessName) + '</h1><p class="tagline">Taxi &amp; Pragia fleet management</p>' +
      (contacts ? '<ul class="contacts">' + contacts + "</ul>" : "") + "</div></section>" +
      '<section class="login-panel"><form class="card login-card" data-form="login" novalidate>' +
      "<h2>Sign in</h2><p class=\"sub\">Owners, managers and drivers sign in here.</p>" +
      '<label>Username or phone number<input name="username" autocomplete="username" autocapitalize="none" required></label>' +
      '<label>4-digit PIN<input name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password" placeholder="••••" required></label>' +
      '<p class="error" id="formErr" role="alert"></p>' +
      '<button class="btn primary block" type="submit">Log in</button><button type="button" class="btn ghost" data-act="forgot">Forgot PIN?</button>' +
      '<label class="switch"><input type="checkbox" id="demoToggle"' + (state.demoOpen ? " checked" : "") + "><span></span>Demo Quick-Login</label>" +
      '<div class="demo-box" id="demoBox"' + (state.demoOpen ? "" : " hidden") + ">" +
      "<p>Preview the app with sample data. Nothing is sent to Google Sheets.</p>" +
      '<div class="row"><button type="button" class="btn accent" data-act="demo" data-role="Owner">View as Owner</button>' +
      '<button type="button" class="btn outline" data-act="demo" data-role="Manager">View as Manager</button>' +
      '<button type="button" class="btn outline" data-act="demo" data-role="Driver">View as Driver</button></div></div>' +
      (API_URL ? "" : '<p class="note">Not connected to Google Sheets yet. Add your Apps Script web app link in <code>config.js</code> to go live.</p>') +
      "</form></section></div>";
    var w = safeUrl(s.wallpaperUrl);
    if (w) document.getElementById("wall").style.backgroundImage = 'linear-gradient(180deg, rgba(0,0,0,.25), rgba(0,0,0,.7)), url("' + w + '")';
  }
  function startSession(res, isDemo) {
    state.session = { token: res.token, user: res.user, demo: isDemo };
    state.loaded = false; state.correcting = ""; state.letter = null; state.recordType = "Daily";
    store("fleet_session", state.session);
    location.hash = res.user.role === "Owner" ? "#/dashboard" : res.user.role === "Manager" ? "#/targets" : "#/driver";
    tick();
    call("getSetup").then(setSetup).catch(function () {}).then(route);
  }

  /* ---------- driver portal ---------- */
  function topBar() {
    return '<div class="topbar no-print"><div class="brand">' + logoHtml("logo-sm") + "<span>" + esc(state.setup.businessName) + "</span></div>" +
      (state.session.demo ? '<span class="badge">Demo</span>' : "") +
      '<div class="row"><button class="btn ghost" data-act="pin-change">Change PIN</button><button class="btn ghost" data-act="refresh">Refresh</button><button class="btn ghost" data-act="logout">Log out</button></div></div>';
  }
  function field(name, label, hint) {
    return "<label>" + label + '<span class="money-in"><i>GHS</i><input name="' + name + '" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00"></span>' +
      (hint ? "<small>" + hint + "</small>" : "") + "</label>";
  }
  function periodSwitcher(type) {
    return '<section class="card period-card no-print"><span>How are you recording sales?</span><div class="period-switch" role="group" aria-label="Sales recording frequency">' +
      C.RECORD_TYPES.map(function (t) { return '<button type="button" class="btn ' + (t === type ? "primary" : "ghost") + '" data-act="record-type" data-type="' + t + '" aria-pressed="' + (t === type) + '">' + t + ' sales</button>'; }).join("") +
      '</div><small>Weekly records cover Monday to Sunday. You can switch for your next record.</small></section>';
  }
  function driverTargetHtml() {
    var month = todayAccra().slice(0, 7), target = state.targets.find(function (t) { return t.username === state.session.user.username && t.month === month; });
    if (!target) return '<section class="card target-card"><h2>My sales target</h2><p class="empty">No target has been set for ' + esc(fmtMonth(month)) + '.</p></section>';
    var t = targetView(target);
    return '<section class="card target-card"><div class="target-title"><div><h2>My ' + esc(t.frequency.toLowerCase()) + ' sales target</h2><p>' + esc(fmtMonth(t.month)) + '</p></div><strong>' + money(t.amount) + '<small> per ' + (t.frequency === "Daily" ? "day" : "week") + '</small></strong></div>' +
      '<div class="target-numbers"><span>Recorded sales <b>' + money(t.actualSales) + '</b></span><span>Monthly equivalent <b>' + money(t.monthlyTarget) + '</b></span><span>' + (t.remaining > 0 ? "Remaining <b>" + money(t.remaining) + "</b>" : "Target met" ) + '</span></div>' + progressBar(t.progress) +
      '<p class="hint">' + t.progress + '% of the monthly equivalent. Weekly targets count Monday-starting weeks in this month.</p></section>';
  }
  function renderDriver() {
    var u = state.session.user, today = todayAccra();
    var fix = findLog(state.correcting);
    if (!fix || !C.canCorrect(fix)) { fix = null; state.correcting = ""; }
    var type = fix ? C.recordType(fix) : state.recordType;
    state.recordType = type;
    var baseDate = fix ? fix.date : today, period = C.periodFor(type, baseDate);
    var done = fix ? null : state.logs.find(function (l) { return C.samePeriod(l, type, today); });
    var dateInfo = type === "Weekly" ? '<div><span>Sales week</span><b>' + esc(fmtDate(period.periodStart) + " – " + fmtDate(period.periodEnd)) + '</b></div>' : "";
    var form = (fix ? "" : periodSwitcher(type)) + (done
      ? '<div class="card done"><h2>' + type + ' record is in</h2><p>' + esc(periodLabel(done)) + ". Net remittance: <b>" + money(done.net) + '</b>.</p><p>' + statusPill(done) + '</p><button class="btn outline" data-act="receipt" data-id="' + esc(done.id) + '">View receipt</button></div>'
      : '<form class="card shift" data-form="shift" novalidate><input type="hidden" name="recordType" value="' + type + '"><h2>' + type + ' sales record</h2>' +
        '<div class="auto"><div><span>Record date</span><b>' + esc(fmtDate(baseDate)) + "</b></div>" + dateInfo + '<div><span>Driver</span><b>' + esc(u.fullName) + "</b></div><div><span>Vehicle</span><b>" +
        esc(u.vehicleId ? u.vehicleId + " · " + u.vehicleType : "Not assigned") + "</b></div></div>" +
        field("gross", "Gross Sales", type === "Weekly" ? "Everything collected for this week" : "Everything collected today") +
        "<fieldset><legend>Expense breakdown</legend>" + field("fuel", "Fuel Purchases") + field("wages", "Driver Wages / Salary") +
        field("maintenance", "Vehicle Maintenance") + field("other", "Other Expenses") +
        '<label id="reasonWrap" hidden>Reason for other expenses<select name="otherReason"><option value="">Select a reason…</option>' +
        C.OTHER_REASONS.map(function (r) { return "<option>" + esc(r) + "</option>"; }).join("") + "</select></label>" +
        '<label id="specifyWrap" hidden>Please specify<input name="otherSpecify" maxlength="120" placeholder="What was it for?"></label></fieldset>' +
        '<div class="calc" aria-live="polite"><div><span>Total Expenses</span><b id="tExp">' + money(0) + '</b></div><div class="net"><span>Net Remittance</span><b id="tNet">' + money(0) +
        '</b></div><small>Net Remittance = Gross Sales − Total Expenses</small></div>' +
        '<p class="error" id="formErr" role="alert"></p><button class="btn primary block" type="submit">Submit ' + type.toLowerCase() + ' record</button></form>');
    var recent = state.logs.slice(0, 14).map(function (l) {
      return '<li><div><b>' + esc(fmtDate(l.date)) + "</b><small>" + esc(periodLabel(l)) + "<br>Sales " + money(l.gross) + " · Expenses " + money(l.totalExpenses) + (l.otherReason ? " · " + esc(l.otherReason) : "") +
        '</small></div><strong class="' + (l.net < 0 ? "neg" : "") + '">' + money(l.net) + '</strong><div>' + statusPill(l) + ' <button class="btn ghost" data-act="receipt" data-id="' + esc(l.id) + '">Receipt</button>' + (C.canCorrect(l) ? ' <button class="btn primary" data-act="correct" data-id="' + esc(l.id) + '">Correct it</button>' : '') + '</div></li>';
    }).join("");
    app.innerHTML = '<div class="driver">' + topBar() + '<div class="driver-body"><div id="reminder">' + reminderHtml() + '</div><div id="notifications">' + notificationsHtml() + '</div>' + driverTargetHtml() + form +
      '<section class="card"><h2>My recent records</h2>' + (recent ? '<ul class="recent">' + recent + "</ul>" : '<p class="empty">No records yet. Your submissions will appear here.</p>') + "</section></div></div>";
    if (fix) {
      var f = app.querySelector('[data-form="shift"]');
      f.querySelector("h2").textContent = "Correct your " + type.toLowerCase() + " record";
      f.insertAdjacentHTML("afterbegin", '<input type="hidden" name="logId" value="' + esc(fix.id) + '"><p class="notice bad">' + esc(fix.reviewNote) + '</p>');
      f.querySelector('button[type="submit"]').textContent = "Send corrected record";
      f.insertAdjacentHTML("beforeend", '<button type="button" class="btn ghost" data-act="correct-cancel">Cancel correction</button>');
      ["gross", "fuel", "wages", "maintenance", "other"].forEach(function (k) { f.elements[k].value = fix[k]; });
      var r = String(fix.otherReason || "");
      f.elements.otherReason.value = r.indexOf("Other: ") === 0 ? C.OTHER_SPECIFY : r;
      f.elements.otherSpecify.value = r.indexOf("Other: ") === 0 ? r.slice(7) : "";
      updateCalc(f);
    }
  }
  function shiftValues(form) {
    var d = {};
    ["recordType", "gross", "fuel", "wages", "maintenance", "other", "otherReason", "otherSpecify"].forEach(function (k) { d[k] = form.elements[k].value; });
    if (form.elements.logId) d.logId = form.elements.logId.value;
    return d;
  }
  function updateCalc(form) {
    var d = shiftValues(form), t = C.totals(d);
    document.getElementById("reasonWrap").hidden = !(t.other > 0);
    document.getElementById("specifyWrap").hidden = !(t.other > 0 && d.otherReason === C.OTHER_SPECIFY);
    document.getElementById("tExp").textContent = money(t.totalExpenses);
    var net = document.getElementById("tNet");
    net.textContent = money(t.net);
    net.className = t.net < 0 ? "neg" : "";
  }

  /* ---------- owner pages ---------- */
  function ownerShell(page, body) {
    var u = state.session.user;
    return '<div class="shell"><aside class="side no-print"><div class="brand">' + logoHtml("logo-sm") + "<span>" + esc(state.setup.businessName) + "</span></div>" +
      '<nav aria-label="Main">' + OWNER_PAGES.filter(function (p) { return canPage(p[0]); }).map(function (p) {
        return '<a href="#/' + p[0] + '"' + (p[0] === page ? ' class="on" aria-current="page"' : "") + ">" + p[1] + "</a>";
      }).join("") + "</nav>" +
      '<div class="side-foot"><div class="who"><b>' + esc(u.fullName) + "</b><small>" + esc(u.role) + (state.session.demo ? " · Demo data" : "") + "</small></div>" +
      '<button class="btn ghost" data-act="pin-change">Change my PIN</button><button class="btn ghost" data-act="refresh">Refresh</button><button class="btn ghost" data-act="logout">Log out</button></div></aside>' +
      '<section class="content">' + body + "</section></div>";
  }
  function head(title, sub, extra) {
    return '<div class="page-head"><div><h1>' + title + "</h1><p>" + sub + "</p></div>" + (extra || "") + "</div>";
  }
  var pages = {
    dashboard: function () {
      var logs = filtered(), months = groupBy(logs, function (l) { return l.date.slice(0, 7); });
      var chart = Array.from(months.keys()).sort().slice(-12).map(function (k) {
        var t = sum(months.get(k));
        return { label: MONTHS[+k.slice(5) - 1].slice(0, 3) + " " + k.slice(2, 4), title: fmtMonth(k), values: [t.gross, t.net] };
      });
      return head("Dashboard", esc(filterLabel())) + ownerAlerts() + filterBar() + kpis(sum(logs)) +
        (canPage("targets") ? '<section class="card"><h2>Sales target progress</h2><p class="hint">' + esc(fmtMonth(state.filter.month || todayAccra().slice(0, 7))) + ' · Gross sales targets</p>' + targetListHtml(state.filter.month || todayAccra().slice(0, 7)) + '</section>' : "") +
        '<section class="card"><h2>Gross sales vs net profit by month</h2><p class="legend"><i class="sw p"></i>Gross Sales <i class="sw a"></i>Net Profit</p>' +
        barChart(chart, { label: "Gross sales and net profit by month" }) + "</section>" +
        '<section class="card"><h2>Monthly breakdown</h2>' + monthlyTable(logs) + "</section>" +
        '<section class="card"><h2>Per vehicle</h2>' + vehicleTable(logs) + "</section>";
    },
    analytics: function () {
      var a = analyse(filtered());
      var trend = a.days.slice(-60), hi = a.top[0] && a.top[0].date, lo = a.low[0] && a.low[0].date;
      return head("High &amp; Low Sales Days", esc(filterLabel())) + filterBar() + '<p class="hint">Daily records only: weekly totals remain in fleet summaries but cannot identify sales by weekday.</p>' +
        '<div class="stack"><section class="card"><h2>Average sales by day of the week</h2><p class="legend"><i class="sw g"></i>Highest <i class="sw d"></i>Lowest</p>' + weekdayChart(a) + "</section>" +
        '<section class="card"><h2>Daily sales, last ' + trend.length + " working days</h2><p class=\"legend\"><i class=\"sw g\"></i>Best date <i class=\"sw d\"></i>Worst date</p>" +
        barChart(trend.map(function (d) {
          return { label: d.date.slice(8) + "/" + d.date.slice(5, 7), title: fmtDate(d.date), values: [d.gross], colors: [d.date === hi ? "var(--good)" : d.date === lo ? "var(--danger)" : "var(--primary)"] };
        }), { every: Math.max(1, Math.ceil(trend.length / 8)), label: "Daily sales trend" }) + "</section></div>" +
        '<section class="card"><h2>Insights for scheduling</h2>' + insights(a) + "</section>";
    },
    logs: function () {
      var list = searched();
      return head("Transactions", list.length + " submissions · " + esc(filterLabel()), '<button class="btn outline no-print" data-act="csv">Export CSV</button>') + filterBar() +
        '<input class="search no-print" type="search" id="search" placeholder="Search driver, vehicle or expense reason…" value="' + esc(state.search) + '" aria-label="Search transactions">' +
        '<section class="card flush" id="logList">' + logListHtml(list) + "</section>";
    },
    reports: function () {
      var logs = filtered(), s = state.setup, sec = state.sections, a = analyse(logs);
      var opts = [["summary", "Summary totals"], ["monthly", "Monthly breakdown"], ["vehicles", "Per vehicle"], ["days", "Sales day analysis"], ["targets", "Sales targets"], ["transactions", "Full transaction list"]];
      opts = opts.filter(function (o) { return o[0] !== "targets" || canPage("targets"); });
      return head("Reports", "Choose what to include, then print or save as PDF.", '<button class="btn primary no-print" data-act="print">Print report</button>') + filterBar() +
        '<div class="checks no-print">' + opts.map(function (o) {
          return '<label><input type="checkbox" data-sec="' + o[0] + '"' + (sec[o[0]] ? " checked" : "") + ">" + o[1] + "</label>";
        }).join("") + "</div>" +
        '<article class="report" id="report"><header>' + logoHtml("logo-sm") + "<div><h2>" + esc(s.businessName) + "</h2><p>" + esc([s.phone, s.email].filter(Boolean).join(" · ")) +
        '</p></div><div class="report-meta"><b>Fleet Report</b><span>' + esc(filterLabel()) + "</span><span>Printed " + esc(fmtDate(todayAccra())) + "</span></div></header>" +
        (sec.summary ? "<h3>Summary totals</h3>" + kpis(sum(logs)) : "") +
        (sec.monthly ? "<h3>Monthly breakdown</h3>" + monthlyTable(logs) : "") +
        (sec.vehicles ? "<h3>Per vehicle</h3>" + vehicleTable(logs) : "") +
        (sec.days ? '<div class="avoid"><h3>Sales day analysis</h3>' + weekdayChart(a) + "</div>" + insights(a) : "") +
        (sec.targets && canPage("targets") ? "<h3>Sales target progress · " + esc(fmtMonth(state.filter.month || todayAccra().slice(0, 7))) + "</h3>" + targetListHtml(state.filter.month || todayAccra().slice(0, 7)) : "") +
        (sec.transactions ? "<h3>Transactions (" + logs.length + ")</h3>" + logsTable(logs) : "") +
        "</article>";
    },
    drivers: function () {
      return head("Drivers &amp; Staff", state.users.length + " accounts", '<button class="btn primary" data-act="user-new">Add driver</button>') +
        '<div class="people">' + state.users.map(function (u) {
          var pic = safeUrl(u.licensePictureUrl);
          return '<div class="person' + (u.status === "Active" ? "" : " off") + '"><div class="person-top"><div><h3>' + esc(u.fullName) + "</h3><small>" + esc(u.username) + " · " + esc(u.role) +
            '</small></div><span class="pill ' + (u.status === "Active" ? "ok" : "") + '">' + esc(u.status) + "</span></div><dl>" +
            "<dt>Vehicle</dt><dd>" + (u.vehicleId ? esc(u.vehicleId + " · " + u.vehicleType) : "—") + "</dd>" +
            "<dt>Ghana Card</dt><dd>" + (esc(u.ghanaCard) || "—") + "</dd><dt>Licence</dt><dd>" + (esc(u.licenseId) || "—") +
            (pic ? (pic.indexOf("data:") === 0 ? "" : ' · <a href="' + esc(pic) + '" target="_blank" rel="noopener noreferrer">View picture</a>') : "") + "</dd>" +
            "<dt>Born</dt><dd>" + (u.dob ? esc(fmtDate(u.dob)) : "—") + " · " + (esc(u.gender) || "—") + "</dd><dt>Education</dt><dd>" + (esc(u.education) || "—") + "</dd></dl>" +
            (u.resetRequested ? '<p class="notice bad">PIN reset requested</p>' : "") +
            '<p>Owner-issued PIN: ' + (u.issuedPin ? '<span data-issued="' + esc(u.issuedPin) + '">••••</span> <button class="btn ghost" data-act="pin-show">Show</button>' : "Private") + '</p>' +
            (u.id !== state.session.user.id ? '<button class="btn ghost" data-act="pin-reset" data-id="' + esc(u.id) + '">Reset PIN</button>' : "") +
            (pic && pic.indexOf("data:") === 0 ? '<img class="lic" src="' + esc(pic) + '" alt="Driver\'s licence of ' + esc(u.fullName) + '">' : "") +
            '<button class="btn outline" data-act="user-edit" data-id="' + esc(u.id) + '">Edit profile</button></div>';
        }).join("") + "</div>" + userDialog();
    },
    setup: function () {
      var s = state.setup;
      return head("Business Setup", "Your branding appears on the login page, reports and across the app.") +
        '<form class="card setup" data-form="setup" novalidate><div class="grid2">' +
        '<label>Business name<input name="businessName" maxlength="80" required value="' + esc(s.businessName) + '"></label>' +
        '<label>Email address<input name="email" type="email" maxlength="120" value="' + esc(s.email) + '"></label>' +
        '<label>Contact number<input name="phone" type="tel" maxlength="30" value="' + esc(s.phone) + '"></label></div>' +
        '<fieldset><legend>Manager</legend><div class="grid2"><label>Manager’s name<input name="managerName" maxlength="80" value="' + esc(s.managerName) + '"></label><label>Manager’s phone<input name="managerPhone" type="tel" maxlength="30" value="' + esc(s.managerPhone) + '"></label></div></fieldset><label>Daily record reminder time<input name="reminderTime" type="time" value="' + esc(s.reminderTime || '18:00') + '"><small>Ghana time. Reminders appear while the driver has the app open.</small></label>' +
        '<div class="grid2"><div class="upload"><span class="lbl">Business logo</span><img id="prevLogo" src="' + esc(safeUrl(s.logoUrl) || "logo.svg") + '" alt="Current logo" referrerpolicy="no-referrer">' +
        '<label class="btn outline">Choose logo<input type="file" accept="image/*" data-up="logo" hidden></label></div>' +
        '<div class="upload wide"><span class="lbl">Login page wallpaper</span><div id="prevWall" class="wall-prev"></div>' +
        '<label class="btn outline">Choose wallpaper<input type="file" accept="image/*" data-up="wallpaper" hidden></label></div></div>' +
        '<div class="grid2"><label>Primary colour<span class="color"><input type="color" name="primaryColor" value="' + esc(s.primaryColor) + '"><code>' + esc(s.primaryColor) + "</code></span></label>" +
        '<label>Accent colour<span class="color"><input type="color" name="accentColor" value="' + esc(s.accentColor) + '"><code>' + esc(s.accentColor) + "</code></span></label></div>" +
        '<p class="error" id="formErr" role="alert"></p><div class="row"><button class="btn primary" type="submit">Save setup</button>' +
        '<button class="btn ghost" type="button" data-act="reset-colors">Reset colours</button></div></form>';
    },
  };
  function searched() {
    var q = state.search.trim().toLowerCase();
    var list = filtered();
    if (!q) return list;
    return list.filter(function (l) {
      return (l.driverName + " " + l.vehicleId + " " + l.vehicleType + " " + l.otherReason + " " + l.date + " " + fmtDate(l.date) + " " + periodLabel(l) + " " + (l.receiptNo || "") + " " + C.statusOf(l)).toLowerCase().indexOf(q) !== -1;
    });
  }
  function logListHtml(list) {
    return logsTable(list.slice(0, state.logLimit)) +
      (list.length > state.logLimit ? '<p class="more no-print"><button class="btn outline" data-act="more">Show more (' + (list.length - state.logLimit) + " remaining)</button></p>" : "");
  }
  function opt(list, cur) {
    return list.map(function (v) { return '<option value="' + esc(v) + '"' + (v === cur ? " selected" : "") + ">" + (esc(v) || "—") + "</option>"; }).join("");
  }
  function userDialog() {
    return '<dialog id="userDlg"><form class="user-form" data-form="user" novalidate><h2 id="userTitle">Add driver</h2><input type="hidden" name="id"><div class="grid2">' +
      '<label>Full name<input name="fullName" maxlength="80" required></label>' +
      '<label>Date of birth<input name="dob" type="date"></label>' +
      "<label>Gender<select name=\"gender\">" + opt(["Male", "Female", "Other"], "") + "</select></label>" +
      '<label>Phone / username<input name="username" maxlength="30" autocapitalize="none" required></label>' +
      '<label>4-digit PIN<input name="pin" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="4 digits"><small id="pinHint"></small></label>' +
      "<label>Role<select name=\"role\">" + opt(state.session.user.role === "Owner" ? ["Driver", "Manager", "Owner"] : ["Driver"], "") + "</select><small>Only the Owner can create Managers and choose their permissions.</small></label>" +
      '<label>Ghana Card ID<input name="ghanaCard" maxlength="15" placeholder="GHA-XXXXXXXXX-X"></label>' +
      '<label>Driver\'s licence ID<input name="licenseId" maxlength="40"></label>' +
      "<label>Education level<select name=\"education\">" + opt(EDUCATION, "") + "</select></label>" +
      '<label>Assigned vehicle ID<input name="vehicleId" maxlength="30" placeholder="e.g. GR-1432-21"></label>' +
      "<label>Vehicle type<select name=\"vehicleType\">" + opt(["Taxi", "Pragia"], "") + "</select></label>" +
      "<label>Account status<select name=\"status\">" + opt(["Active", "Inactive"], "") + "</select></label></div>" +
      (state.session.user.role === "Owner" ? '<fieldset id="managerPermissions" hidden><legend>Manager access — allowed by Owner</legend><p class="hint">Select each section this Manager may use. Leaving all unchecked removes all section access. Only the Owner can change these permissions or manage Owner and Manager accounts.</p><div class="checks">' + OWNER_PAGES.map(function (p) { return '<label><input type="checkbox" name="managerPermission" value="' + p[0] + '">' + p[1] + '</label>'; }).join("") + '</div></fieldset>' : "") +
      '<div class="upload"><span class="lbl">Driver\'s licence picture</span><span id="licState" class="hint">No new picture chosen</span>' +
      '<label class="btn outline">Choose picture<input type="file" accept="image/*" data-up="license" hidden></label></div>' +
      '<p class="error" id="formErr" role="alert"></p><div class="row end"><button class="btn ghost" type="button" data-act="user-cancel">Cancel</button>' +
      '<button class="btn primary" type="submit">Save profile</button></div></form></dialog>';
  }
  function openUser(u) {
    var dlg = document.getElementById("userDlg"), f = dlg.querySelector("form");
    f.reset();
    state.pending.license = "";
    u = u || { role: "Driver", status: "Active", gender: "Male", education: "Basic/JHS", vehicleType: "Taxi" };
    ["id", "fullName", "dob", "gender", "username", "role", "ghanaCard", "licenseId", "education", "vehicleId", "vehicleType", "status"].forEach(function (k) {
      f.elements[k].value = u[k] || "";
    });
    var permissions = u.id ? C.permissionsOf(u) : ["targets"];
    f.querySelectorAll('[name="managerPermission"]').forEach(function (input) { input.checked = permissions.indexOf(input.value) !== -1; });
    var permissionField = document.getElementById("managerPermissions"); if (permissionField) permissionField.hidden = u.role !== "Manager";
    if (!f.elements.vehicleType.value) f.elements.vehicleType.value = "Taxi";
    document.getElementById("userTitle").textContent = u.id ? "Edit " + u.fullName : "Add driver";
    document.getElementById("pinHint").textContent = u.id ? "Leave empty to keep the current PIN" : "";
    document.getElementById("licState").textContent = u.licensePictureUrl ? "A picture is already saved" : "No picture yet";
    document.getElementById("formErr").textContent = "";
    dlg.showModal();
  }

  /* ---------- images ---------- */
  function fileToDataUrl(file, maxDim, mime) {
    return new Promise(function (resolve, reject) {
      if (!/^image\//.test(file.type)) return reject(new Error("Please choose an image file."));
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error("Could not read that file.")); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error("That image could not be opened.")); };
        img.onload = function () {
          var k = Math.min(1, maxDim / Math.max(img.width, img.height));
          var c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(img.width * k));
          c.height = Math.max(1, Math.round(img.height * k));
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL(mime, 0.82));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  function upload(kind) {
    var d = state.pending[kind];
    if (!d) return Promise.resolve("");
    return call("uploadImage", { kind: kind, dataUrl: d }).then(function (r) { return r.url; });
  }

  /* ---------- router ---------- */
  function route() {
    closeWorkflow();
    applyTheme();
    var s = state.session;
    if (!s) return renderLogin();
    if (!state.loaded) {
      app.innerHTML = '<p class="loading">Loading your records…</p>';
      return loadData().then(route).catch(function (e) {
        if (!state.session) return;
        app.innerHTML = '<div class="card fail"><h2>Could not load your records</h2><p>' + esc(e.message) +
          '</p><div class="row"><button class="btn primary" data-act="refresh">Try again</button><button class="btn ghost" data-act="logout">Log out</button></div></div>';
      });
    }
    if (s.user.role === "Driver") return renderDriver();
    var page = location.hash.replace(/^#\/?/, "");
    if (!pages[page] || !canPage(page)) {
      var allowed = OWNER_PAGES.filter(function (p) { return canPage(p[0]); });
      if (!allowed.length) { app.innerHTML = ownerShell("", head("No sections enabled", "The Owner has not granted access to any sections. Ask the Owner to update your Manager permissions.")); return; }
      page = allowed[0][0];
    }
    app.innerHTML = ownerShell(page, pages[page]());
    if (page === "setup") {
      state.pending = {};
      var w = safeUrl(state.setup.wallpaperUrl);
      if (w) document.getElementById("prevWall").style.backgroundImage = 'url("' + w + '")';
    }
    window.scrollTo(0, 0);
  }
  function rerenderKeepScroll() {
    var y = window.scrollY;
    route();
    window.scrollTo(0, y);
  }
  function setErr(msg) {
    var el = document.getElementById("formErr");
    if (el) el.textContent = msg || "";
    if (msg && !el) toast(msg, true);
  }
  function busy(form, on) {
    var b = form.querySelector('button[type="submit"]');
    if (b) { b.disabled = on; b.classList.toggle("busy", on); }
  }

  /* ---------- receipts, review, PINs and correspondence ---------- */
  var workflowDlg = document.createElement("dialog");
  workflowDlg.id = "workflowDlg";
  workflowDlg.setAttribute("aria-label", "Record and account actions");
  document.body.appendChild(workflowDlg);
  var STATUS_LABELS = { Submitted: "Awaiting acknowledgement", Resubmitted: "Corrected · awaiting acknowledgement", Acknowledged: "Acknowledged", Returned: "Returned for correction" };
  function findLog(id) { return state.logs.find(function (l) { return l.id === id; }); }
  function replaceLog(log) {
    var i = state.logs.findIndex(function (l) { return l.id === log.id; });
    if (i < 0) state.logs.unshift(log); else state.logs[i] = log;
  }
  function statusPill(l) {
    var s = C.statusOf(l);
    return '<span class="pill ' + (s === "Acknowledged" ? "ok" : s === "Returned" ? "bad" : "wait") + '">' + STATUS_LABELS[s] + '</span>';
  }
  function closeWorkflow() { if (workflowDlg.open) workflowDlg.close(); }
  function showWorkflow(html) {
    workflowDlg.innerHTML = '<div class="workflow">' + html + '<button type="button" class="btn ghost no-print" data-act="workflow-close">Close</button></div>';
    if (!workflowDlg.open) workflowDlg.showModal();
  }
  function letterhead() {
    return '<header class="letterhead">' + logoHtml("logo-sm") + '<div><h2>' + esc(state.setup.businessName) + '</h2><p>' + esc([state.setup.phone, state.setup.email].filter(Boolean).join(" · ")) + '</p></div></header>';
  }
  function reviewButtons(l) {
    if (!canPage("inbox")) return "";
    return (C.isPending(l) ? '<button class="btn primary" data-act="ack" data-id="' + esc(l.id) + '">Acknowledge receipt</button>' : "") +
      (!C.canCorrect(l) ? '<button class="btn outline" data-act="return" data-id="' + esc(l.id) + '">Return for correction</button>' : "");
  }
  function receiptHtml(l) {
    var rows = [["Gross Sales", l.gross], ["Fuel Purchases", l.fuel], ["Driver Wages / Salary", l.wages], ["Vehicle Maintenance", l.maintenance], ["Other Expenses", l.other], ["Total Expenses", l.totalExpenses], ["Net Remittance", l.net]];
    return '<article class="receipt printable">' + letterhead() + '<h2>Submission Receipt</h2><p class="receipt-number">' + esc(l.receiptNo || "Legacy record — no receipt number") + '</p>' +
      '<dl><dt>Record date</dt><dd>' + esc(fmtDate(l.date)) + '</dd><dt>Sales period</dt><dd>' + esc(periodLabel(l)) + '</dd><dt>Submitted</dt><dd>' + esc(String(l.timestamp).replace("T", " ").replace(/\.\d+Z$/, " GMT")) + '</dd><dt>Driver</dt><dd>' + esc(l.driverName) + '</dd><dt>Vehicle</dt><dd>' + esc(l.vehicleId + " · " + l.vehicleType) + '</dd></dl>' +
      '<table><tbody>' + rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td class="num"><b>' + money(r[1]) + '</b></td></tr>'; }).join("") + '</tbody></table>' +
      (l.otherReason ? '<p>Other expense reason: ' + esc(l.otherReason) + '</p>' : "") + '<p>Status: <b>' + STATUS_LABELS[C.statusOf(l)] + '</b></p>' +
      (l.reviewedAt ? '<p>Last decision by ' + esc(l.reviewedBy) + ' · ' + esc(l.reviewedAt.replace("T", " ")) + '</p>' : "") +
      (l.reviewNote ? '<p class="notice bad"><b>Correction note:</b> ' + esc(l.reviewNote) + '</p>' : "") +
      '<p class="hint">This is a record submission receipt, not proof of cash payment. The status shows whether the owner has acknowledged it.</p></article>';
  }
  function showReceipt(l, lead) {
    if (!l) return;
    showWorkflow((lead ? '<p class="notice ok">' + esc(lead) + '</p>' : "") + receiptHtml(l) + '<div class="row no-print">' + reviewButtons(l) + '<button class="btn outline" data-act="print-receipt" data-id="' + esc(l.id) + '">Print receipt</button></div>');
  }
  function printDocument(html) {
    document.getElementById("printDoc").innerHTML = html;
    document.body.classList.add("print-doc");
    window.print();
  }
  window.addEventListener("afterprint", function () { document.body.classList.remove("print-doc"); document.getElementById("printDoc").innerHTML = ""; });
  function accraTime() { return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).replace(/^24/, "00"); }
  function reminderHtml() {
    var type = state.recordType, today = todayAccra();
    if (state.logs.some(function (l) { return C.samePeriod(l, type, today); })) return "";
    var t = state.setup.reminderTime || "18:00", late = C.submissionDue(state.logs, today, accraTime(), t, type);
    var due = type === "Weekly" ? "Weekly record is due Sunday by " : "Today's daily record is due by ";
    return '<div class="notice ' + (late ? "bad" : "") + '" role="status"><b>' + (late ? "Reminder: please submit your " + type.toLowerCase() + " record" : due + esc(t)) + '</b><p>' +
      (type === "Weekly" ? "This sales week ends " + esc(fmtDate(C.weekEnd(today))) + ". " : "") + 'Log your sales and expenses. All times are Ghana time.</p></div>';
  }
  function noteKey() { return "fleet_review_seen_" + (state.session.demo ? "demo_" : "") + state.session.user.id; }
  function noteMark(l) { return C.statusOf(l) + "|" + (l.reviewedAt || ""); }
  function notificationsHtml() {
    var seen = read(noteKey()) || {};
    var list = state.logs.filter(function (l) { return (C.statusOf(l) === "Acknowledged" && seen[l.id] !== noteMark(l)) || C.canCorrect(l); });
    return list.map(function (l) {
      var back = C.canCorrect(l);
      return '<div class="notice ' + (back ? "bad" : "ok") + '" role="status"><b>' + (back ? "Returned for correction" : "The owner acknowledged your record") + '</b><p>' + esc(fmtDate(l.date)) + ' · ' + esc(l.receiptNo || "") + '</p><p>' + esc(back ? l.reviewNote : l.reviewedBy || "Owner") + '</p>' +
        (back ? '<button class="btn primary" data-act="correct" data-id="' + esc(l.id) + '">Correct it</button>' : '<button class="btn ghost" data-act="note-read" data-id="' + esc(l.id) + '">Mark as read</button>') + '</div>';
    }).join("");
  }
  var checking = false;
  function checkUpdates() {
    if (checking || !state.session || !state.loaded || state.session.user.role !== "Driver" || document.hidden) return;
    checking = true;
    var before = {}; state.logs.forEach(function (l) { before[l.id] = noteMark(l); });
    var session = state.session;
    Promise.all([call("listLogs"), call("listTargets")]).then(function (results) {
      if (state.session !== session) return;
      var list = results[0]; state.targets = results[1];
      state.logs = list.slice().sort(function (a, b) { return b.date.localeCompare(a.date); });
      list.forEach(function (l) {
        if (before[l.id] !== noteMark(l) && (C.canCorrect(l) || C.statusOf(l) === "Acknowledged")) toast(C.canCorrect(l) ? "Your record was returned for correction." : "The owner acknowledged your record.", C.canCorrect(l));
      });
      var n = document.getElementById("notifications"), r = document.getElementById("reminder");
      if (n) n.innerHTML = notificationsHtml();
      if (r) r.innerHTML = reminderHtml();
      // Leave amounts being typed alone. Rerender only when no shift form is being filled.
      if (!app.querySelector('[data-form="shift"]')) route();
    }).catch(function () { /* keep the existing records; next minute retries */ }).finally(function () { checking = false; });
  }
  function ownerAlerts() {
    var n = state.logs.filter(C.isPending).length, resets = state.users.filter(function (u) { return u.resetRequested; }).length;
    return (n && canPage("inbox") ? '<a class="notice" href="#/inbox">' + n + ' submissions awaiting acknowledgement →</a>' : "") +
      (resets && canPage("drivers") ? '<a class="notice bad" href="#/drivers">' + resets + ' PIN reset requests →</a>' : "");
  }
  function targetListHtml(month, editable) {
    var list = state.targets.filter(function (t) { return t.month === month; }).map(targetView);
    if (!list.length) return '<p class="empty">No targets have been set for ' + esc(fmtMonth(month)) + '.</p>';
    return '<div class="table-wrap"><table class="target-table"><thead><tr><th>Driver</th><th>Target basis</th><th class="num">Target</th><th class="num">Monthly equivalent</th><th class="num">Recorded sales</th><th>Progress</th><th class="num">Remaining</th><th>Set by</th><th class="no-print"></th></tr></thead><tbody>' +
      list.map(function (t) {
        return '<tr><td><b>' + esc(t.driverName) + '</b><br><small>' + esc(t.username) + '</small></td><td>' + esc(t.frequency) + '</td><td class="num">' + money(t.amount) + '</td><td class="num">' + money(t.monthlyTarget) + '</td><td class="num">' + money(t.actualSales) + '</td><td><div class="progress-cell">' + progressBar(t.progress) + '<b>' + t.progress + '%</b></div></td><td class="num">' + (t.remaining > 0 ? money(t.remaining) : "Met") + '</td><td>' + esc(t.setBy || "—") + '</td><td class="no-print">' + (editable ? '<button class="btn ghost" data-act="target-edit" data-id="' + esc(t.id) + '">Edit</button>' : '<a class="btn ghost" href="#/targets">Manage</a>') + '</td></tr>';
      }).join("") + '</tbody></table></div>';
  }
  pages.targets = function () {
    var month = state.targetMonth;
    var drivers = state.users.filter(function (u) { return u.role === "Driver" && u.status === "Active"; });
    return head("Sales Targets", "Set a daily or weekly gross-sales target for each driver, month and year.", '<div class="row no-print"><button class="btn outline" data-act="target-csv">Export targets CSV</button><button class="btn outline" data-act="print">Print targets</button></div>') +
      '<section class="card target-editor no-print"><h2>Set a driver target</h2><form data-form="target" novalidate><input type="hidden" name="id"><div class="target-form-grid">' +
      '<label>Driver<select name="username"><option value="">Choose a driver…</option>' + drivers.map(function (u) { return '<option value="' + esc(u.username) + '">' + esc(u.fullName + " · " + u.vehicleId) + '</option>'; }).join("") + '</select></label>' +
      '<label>Month and year<input name="month" type="month" value="' + esc(month) + '" required></label>' +
      '<label>Target basis<select name="frequency">' + opt(["Daily", "Weekly"], "Daily") + '</select></label>' +
      '<label>Target amount<span class="money-in"><i>GHS</i><input name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00"></span></label></div>' +
      '<p class="hint">The monthly equivalent is the daily amount × days in the month, or the weekly amount × Monday-starting weeks in the month. Saving the same driver and month again updates its target.</p>' +
      '<p class="error" id="formErr" role="alert"></p><button class="btn primary" type="submit">Save target</button></form></section>' +
      '<section class="card" id="targetProgress"><div class="target-list-head"><div><h2>Target progress</h2><p>' + esc(fmtMonth(month)) + '</p></div><label class="no-print">Show month<input type="month" data-target-filter value="' + esc(month) + '"></label></div>' + targetListHtml(month, true) + '</section>';
  };
  pages.inbox = function () {
    var list = state.logs.filter(function (l) { return C.isPending(l) || C.canCorrect(l); }), today = todayAccra();
    var missing = state.users.filter(function (u) { return u.role === "Driver" && u.status === "Active"; }).map(function (u) {
      var own = state.logs.filter(function (l) { return l.username === u.username; }), type = own.length ? C.recordType(own[0]) : "Daily";
      return { user: u, type: type, missing: !own.some(function (l) { return C.samePeriod(l, type, today); }) };
    }).filter(function (x) { return x.missing; });
    return head("Review submissions", "Check each record, acknowledge it or return it with a note.") +
      '<section class="card"><h2>Pending and returned records</h2><ul class="review-list">' + list.map(function (l) {
        return '<li><div><b>' + esc(l.driverName) + '</b> · ' + esc(periodLabel(l)) + ' · ' + esc(l.vehicleId) + '</div><p>' + statusPill(l) + ' Net: <b>' + money(l.net) + '</b></p>' +
          (l.reviewNote ? '<p>' + esc(l.reviewNote) + '</p>' : "") + '<div class="row"><button class="btn ghost" data-act="receipt" data-id="' + esc(l.id) + '">View details</button>' + reviewButtons(l) + '</div></li>';
      }).join("") + '</ul>' + (!list.length ? '<p class="empty">All records have been reviewed.</p>' : "") + '</section>' +
      '<section class="card"><h2>Missing current sales records</h2><p class="hint">Daily records are checked today; weekly records cover Monday to Sunday. A driver’s latest recording mode is used here. Reminders start at ' + esc(state.setup.reminderTime || "18:00") + ' Ghana time.</p>' +
      (missing.length ? '<ul>' + missing.map(function (x) { return '<li>' + esc(x.user.fullName + " · " + x.user.vehicleId + " · " + x.user.username) + ' — <b>' + x.type + '</b></li>'; }).join("") + '</ul>' : '<p>Every driver has a record for their current sales period.</p>') + '</section>';
  };
  var LETTER_TEMPLATES = {
    "Appointment letter": { subject: "Appointment as [Role]", body: "Dear [Name],\n\nWe are pleased to appoint you as a [Role] with [Business], with effect from [start date]. You will be assigned vehicle [Vehicle].\n\nYour wages will be [amount in GHS and payment frequency]. You are expected to drive safely, care for the vehicle and submit your daily sales and expense record after each shift.\n\nYour working hours are [hours]. Either party may end this appointment by giving [notice period] written notice, subject to applicable law and the agreed terms.\n\nPlease sign and return a copy of this letter to confirm your acceptance. We welcome you to the team." },
    "Recommendation letter": { subject: "Recommendation for [Name]", body: "To Whom It May Concern,\n\nI write to recommend [Name], who worked with [Business] as a [Role] from [start date] to [end date].\n\n[Describe their work, conduct and achievements using facts you can verify.]\n\nBased on our experience, we recommend [Name] for [position or opportunity]. Please contact us if you need further information." },
    "Request letter": { subject: "Request for [request]", body: "Dear Sir/Madam,\n\nOn behalf of [Business], I respectfully request [describe your request].\n\n[Explain the reason, relevant vehicle or documents, and any dates that matter.]\n\nWe would appreciate your consideration and a response by [date]. Please contact us if you need further details.\n\nThank you for your assistance." },
    "Query letter": { subject: "Query regarding [issue]", body: "Dear [Name],\n\nManagement wishes to seek your explanation concerning [describe the issue] on [incident date].\n\n[Set out the facts and the relevant agreed requirement without assuming guilt.]\n\nPlease provide a written response by [response deadline], including any supporting information. Management will consider your response before deciding on further action.\n\nPlease treat this matter with attention." },
    "Warning letter": { subject: "Formal warning regarding [issue]", body: "Dear [Name],\n\nFollowing our discussion on [date] and consideration of your response, management has decided to issue a formal warning concerning [issue].\n\n[State the verified facts and the improvement required.]\n\nWe expect improvement by [date]. We will review progress on [review date]. Any further action will follow the agreed terms and applicable law.\n\nPlease acknowledge receipt of this letter." },
    "General correspondence": { subject: "[Subject]", body: "Dear [Recipient],\n\nI write on behalf of [Business] regarding [purpose].\n\n[Provide the details.]\n\n[State the requested action or next step.]\n\nThank you for your attention." }
  };
  function initLetter(type) {
    var t = LETTER_TEMPLATES[type];
    state.letter = { type: type, staff: "", date: todayAccra(), to: "[Recipient name and address]", subject: t.subject, body: t.body, signature: state.setup.managerName || state.session.user.fullName, title: state.setup.managerName ? "Manager" : "Owner" };
  }
  function fillLetter(text) {
    var u = state.users.find(function (u) { return u.id === state.letter.staff; });
    var map = { Business: state.setup.businessName, Name: u && u.fullName, Role: u && u.role, Vehicle: u && u.vehicleId };
    return String(text || "").replace(/\[(Business|Name|Role|Vehicle)\]/g, function (m, k) { return map[k] || m; });
  }
  function letterHtml() {
    var l = state.letter;
    return '<article class="letter printable">' + letterhead() + '<p class="letter-date">' + esc(fmtDate(l.date)) + '</p><p class="letter-to">' + esc(fillLetter(l.to)) + '</p><h3>' + esc(fillLetter(l.subject)) + '</h3><div class="letter-body">' + esc(fillLetter(l.body)) + '</div><div class="signature">Yours faithfully,<br><br><br><b>' + esc(l.signature) + '</b><br>' + esc(l.title) + '</div></article>';
  }
  pages.letters = function () {
    if (!state.letter) initLetter("Appointment letter");
    var l = state.letter;
    return head("Business Letters", "Edit the ready-made wording, check the preview, then print on your business letterhead.", '<button class="btn primary no-print" data-act="print-letter">Print letter</button>') +
      '<div class="letter-grid"><div class="card letter-editor no-print"><label>Letter type<select data-letter="type">' + opt(Object.keys(LETTER_TEMPLATES), l.type) + '</select></label><label>Staff member<select data-letter="staff"><option value="">Choose a person…</option>' + state.users.map(function (u) { return '<option value="' + esc(u.id) + '"' + (u.id === l.staff ? " selected" : "") + '>' + esc(u.fullName) + '</option>'; }).join("") + '</select></label>' +
      ['date', 'to', 'subject', 'body', 'signature', 'title'].map(function (k) {
        var labels = { date: "Letter date", to: "Addressed to", subject: "Subject", body: "Letter wording", signature: "Signed by", title: "Position" };
        return '<label>' + labels[k] + (k === 'body' || k === 'to' ? '<textarea rows="' + (k === 'body' ? 14 : 3) + '" data-letter="' + k + '">' + esc(l[k]) + '</textarea>' : '<input type="' + (k === 'date' ? 'date' : 'text') + '" data-letter="' + k + '" value="' + esc(l[k]) + '">') + '</label>';
      }).join("") + '<p class="hint">[Name], [Role], [Vehicle] and [Business] are filled automatically. Replace all other bracketed words. Drafts last only for this session; printing saves your finished letter. Review employment letters against your actual terms and local law.</p></div><div id="letterPreview">' + letterHtml() + '</div></div>';
  };
  document.addEventListener("input", function (e) {
    var k = e.target.getAttribute("data-letter");
    if (!k || k === "type" || k === "staff") return;
    state.letter[k] = e.target.value;
    document.getElementById("letterPreview").innerHTML = letterHtml();
  });
  document.addEventListener("change", function (e) {
    var k = e.target.getAttribute("data-letter");
    if (k === "type") { initLetter(e.target.value); route(); }
    else if (k === "staff") { state.letter.staff = e.target.value; document.getElementById("letterPreview").innerHTML = letterHtml(); }
  });
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-act]"); if (!b) return;
    var act = b.getAttribute("data-act"), id = b.getAttribute("data-id"), l = findLog(id);
    if (act === "workflow-close") closeWorkflow();
    else if (act === "receipt") showReceipt(l);
    else if (act === "print-receipt") printDocument(receiptHtml(l));
    else if (act === "print-letter") {
      if (/\[[^\]]+\]/.test(fillLetter(state.letter.body) + fillLetter(state.letter.subject) + fillLetter(state.letter.to)) && !confirm("This letter still has words in square brackets. Print it anyway?")) return;
      printDocument(letterHtml());
    }
    else if (act === "correct") { if (l && C.canCorrect(l)) { state.correcting = l.id; route(); window.scrollTo(0, 0); } }
    else if (act === "correct-cancel") { state.correcting = ""; route(); }
    else if (act === "note-read") { var seen = read(noteKey()) || {}; seen[id] = noteMark(l); store(noteKey(), seen); document.getElementById("notifications").innerHTML = notificationsHtml(); }
    else if (act === "ack") {
      b.disabled = true;
      call("reviewLog", { logId: id, decision: "acknowledge" }).then(function (log) { replaceLog(log); route(); showReceipt(log, "Receipt acknowledged. The driver will see your decision in the app."); }).catch(function (err) { b.disabled = false; toast(err.message, true); });
    }
    else if (act === "return") showWorkflow('<form data-workflow="return" data-id="' + esc(id) + '"><h2>Return for correction</h2><p>' + esc(l.driverName) + ' · ' + esc(fmtDate(l.date)) + '</p><label>What needs to be corrected?<textarea name="note" maxlength="200" rows="4" required></textarea></label><p class="error" role="alert"></p><button class="btn primary" type="submit">Return record</button></form>');
    else if (act === "pin-show") { var el = b.parentElement.querySelector("[data-issued]"); var show = b.textContent === "Show"; el.textContent = show ? el.getAttribute("data-issued") : "••••"; b.textContent = show ? "Hide" : "Show"; }
    else if (act === "pin-reset") {
      var u = state.users.find(function (u) { return u.id === id; });
      showWorkflow('<form data-workflow="reset" data-id="' + esc(id) + '"><h2>Reset PIN for ' + esc(u.fullName) + '</h2><p>Older sessions will be signed out. Share the new PIN privately with this person.</p><label>New 4-digit PIN<input name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"><small>Leave empty to generate one.</small></label><p class="error" role="alert"></p><button class="btn primary" type="submit">Reset PIN</button></form>');
    }
    else if (act === "pin-change") showWorkflow('<form data-workflow="change"><h2>Change my PIN</h2><p>Your new PIN stays private. The owner cannot see it.</p><label>Current PIN<input name="currentPin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password"></label><label>New 4-digit PIN<input name="newPin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></label><label>New PIN again<input name="confirmPin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></label><p class="error" role="alert"></p><button class="btn primary" type="submit">Change PIN</button></form>');
    else if (act === "forgot") showWorkflow('<form data-workflow="forgot"><h2>Request a PIN reset</h2><label>Username or phone number<input name="username" autocomplete="username" required></label><p>The owner will see your request. If you are the only owner, ask the Google Sheet owner to reset your PIN in the Users sheet.</p><p class="error" role="alert"></p><button class="btn primary" type="submit">Request reset</button></form>');
  });
  document.addEventListener("submit", function (e) {
    var f = e.target, kind = f.getAttribute("data-workflow"); if (!kind) return;
    e.preventDefault();
    var el = f.elements, error = f.querySelector(".error"), action, payload, id = f.getAttribute("data-id");
    error.textContent = "";
    if (kind === "return") {
      if (!el.note.value.trim()) { error.textContent = "Say what needs to be corrected."; return; }
      action = "reviewLog"; payload = { logId: id, decision: "return", note: el.note.value.trim() };
    } else if (kind === "reset") {
      if (el.pin.value && !C.isPin(el.pin.value)) { error.textContent = "The PIN must be exactly 4 digits."; return; }
      action = "resetPin"; payload = { userId: id, pin: el.pin.value };
    } else if (kind === "change") {
      if (!C.isPin(el.newPin.value)) { error.textContent = "The new PIN must be exactly 4 digits."; return; }
      if (el.newPin.value !== el.confirmPin.value) { error.textContent = "The new PINs do not match."; return; }
      action = "changePin"; payload = { currentPin: el.currentPin.value, newPin: el.newPin.value };
    } else { action = "requestPinReset"; payload = { username: el.username.value.trim() }; }
    var b = f.querySelector('button[type="submit"]'); b.disabled = true;
    call(action, payload).then(function (res) {
      if (kind === "return") { replaceLog(res); route(); toast("Record returned. The driver can now correct it."); }
      else if (kind === "reset") { state.users = res.users; route(); showWorkflow('<h2>PIN reset</h2><p>New PIN: <b>' + esc(res.pin) + '</b></p><p>Share it privately. It stays visible to you until this person changes it.</p>'); }
      else if (kind === "change") { state.session.token = res.token; store("fleet_session", state.session); state.loaded = false; closeWorkflow(); route(); toast("Your PIN was changed."); }
      else showWorkflow('<h2>Request sent</h2><p>If this is an active account, the owner will see your request. Contact them to receive a new PIN.</p>');
    }).catch(function (err) { b.disabled = false; error.textContent = err.message; });
  });

  /* ---------- events ---------- */
  app.addEventListener("submit", function (e) {
    var form = e.target, kind = form.getAttribute("data-form");
    if (!kind) return;
    e.preventDefault();
    var el = form.elements;
    if (kind === "filters") return;
    setErr("");
    if (kind === "login") {
      var username = el.username.value.trim(), pin = el.pin.value.trim();
      if (!username) return setErr("Enter your username or phone number.");
      if (!C.isPin(pin)) return setErr("Your PIN is 4 digits.");
      busy(form, true);
      call("login", { username: username, pin: pin }).then(function (res) { startSession(res, !API_URL); })
        .catch(function (err) { busy(form, false); setErr(err.message); });
    } else if (kind === "target") {
      var target = {};
      ["id", "username", "month", "frequency", "amount"].forEach(function (k) { target[k] = el[k].value.trim(); });
      var targetErrors = C.validateTarget(target);
      if (targetErrors.length) return setErr(targetErrors[0]);
      busy(form, true);
      call("saveTarget", { target: target }).then(function (res) {
        state.targets = res.targets; state.targetMonth = target.month;
        toast("Sales target saved."); route();
      }).catch(function (err) { busy(form, false); setErr(err.message); });
    } else if (kind === "shift") {
      var d = shiftValues(form), errs = C.validateLog(d);
      if (errs.length) return setErr(errs[0]);
      busy(form, true);
      call("submitLog", { log: d }).then(function (log) {
        replaceLog(log); state.correcting = "";
        call("listTargets").then(function (targets) { state.targets = targets; }).catch(function () {}).then(function () {
          route(); showReceipt(log, "Your record was submitted successfully.");
        });
      }).catch(function (err) { busy(form, false); setErr(err.message); });
    } else if (kind === "setup") {
      var name = el.businessName.value.trim(), email = el.email.value.trim();
      if (!name) return setErr("Enter your business name.");
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setErr("That email address does not look right.");
      busy(form, true);
      Promise.all([upload("logo"), upload("wallpaper")]).then(function (urls) {
        return call("saveSetup", { setup: {
          businessName: name, email: email, phone: el.phone.value.trim(),
          logoUrl: urls[0] || state.setup.logoUrl, wallpaperUrl: urls[1] || state.setup.wallpaperUrl,
          primaryColor: el.primaryColor.value, accentColor: el.accentColor.value,
          managerName: el.managerName.value.trim(), managerPhone: el.managerPhone.value.trim(), reminderTime: el.reminderTime.value,
        } });
      }).then(function (s) { setSetup(s); toast("Setup saved."); route(); })
        .catch(function (err) { busy(form, false); setErr(err.message); });
    } else if (kind === "user") {
      var u = {};
      ["id", "fullName", "dob", "gender", "username", "pin", "role", "ghanaCard", "licenseId", "education", "vehicleId", "vehicleType", "status"].forEach(function (k) {
        u[k] = el[k].value.trim();
      });
      u.permissions = Array.from(form.querySelectorAll('[name="managerPermission"]:checked')).map(function (input) { return input.value; });
      var old = state.users.find(function (x) { return x.id === u.id; });
      if (!u.fullName) return setErr("Enter the full name.");
      if (!/^[A-Za-z0-9+._-]{3,30}$/.test(u.username)) return setErr("Phone/username must be 3–30 letters or digits with no spaces.");
      if (!old && !C.isPin(u.pin)) return setErr("Set a 4-digit PIN.");
      if (u.pin && !C.isPin(u.pin)) return setErr("The PIN must be exactly 4 digits.");
      if (u.ghanaCard && !C.isGhanaCard(u.ghanaCard)) return setErr("Ghana Card ID must look like GHA-XXXXXXXXX-X.");
      if (u.role === "Driver" && !u.vehicleId) return setErr("Assign a vehicle ID to this driver.");
      if (!u.vehicleId) u.vehicleType = "";
      busy(form, true);
      upload("license").then(function (url) {
        u.licensePictureUrl = url || (old ? old.licensePictureUrl : "");
        return call("saveUser", { user: u });
      }).then(function (res) {
        state.users = res.users;
        if (res.token) { state.session.token = res.token; store("fleet_session", state.session); }
        toast("Profile saved.");
        route();
      }).catch(function (err) { busy(form, false); setErr(err.message); });
    }
  });

  app.addEventListener("click", function (e) {
    var b = e.target.closest("[data-act]");
    if (!b) return;
    var act = b.getAttribute("data-act");
    if (act === "logout") logout();
    else if (act === "demo") {
      var role = b.getAttribute("data-role");
      var login = role === "Owner" ? { username: "owner", pin: "1234" } : role === "Manager" ? { username: "manager", pin: "2222" } : { username: "0241234567", pin: "1111" };
      call("login", login, true)
        .then(function (res) { startSession(res, true); })
        .catch(function (err) { setErr(err.message); });
    } else if (act === "refresh") { state.loaded = false; route(); }
    else if (act === "record-type") { state.recordType = b.getAttribute("data-type") === "Weekly" ? "Weekly" : "Daily"; route(); }
    else if (act === "target-edit") {
      var target = state.targets.find(function (t) { return t.id === b.getAttribute("data-id"); }), form = app.querySelector('[data-form="target"]');
      if (target && form) {
        ["id", "username", "month", "frequency", "amount"].forEach(function (k) { form.elements[k].value = target[k]; });
        form.querySelector('button[type="submit"]').textContent = "Update target";
        form.elements.amount.focus();
      }
    }
    else if (act === "clear-filters") { state.filter = { vehicle: "all", month: "", from: "", to: "" }; state.logLimit = 100; rerenderKeepScroll(); }
    else if (act === "more") { state.logLimit += 200; document.getElementById("logList").innerHTML = logListHtml(searched()); }
    else if (act === "print") window.print();
    else if (act === "csv") exportCsv();
    else if (act === "target-csv") exportTargetsCsv();
    else if (act === "user-new") openUser(null);
    else if (act === "user-edit") openUser(state.users.find(function (u) { return u.id === b.getAttribute("data-id"); }));
    else if (act === "user-cancel") document.getElementById("userDlg").close();
    else if (act === "reset-colors") {
      var f = b.closest("form");
      f.elements.primaryColor.value = DEFAULT_SETUP.primaryColor;
      f.elements.accentColor.value = DEFAULT_SETUP.accentColor;
      previewColors(f);
    }
  });

  function previewColors(f) {
    var p = f.elements.primaryColor.value, a = f.elements.accentColor.value, root = document.documentElement.style;
    root.setProperty("--primary", p); root.setProperty("--primary-fg", contrast(p));
    root.setProperty("--accent", a); root.setProperty("--accent-fg", contrast(a));
    f.elements.primaryColor.nextElementSibling.textContent = p.toUpperCase();
    f.elements.accentColor.nextElementSibling.textContent = a.toUpperCase();
  }

  app.addEventListener("input", function (e) {
    var t = e.target, form = t.form;
    if (form && form.getAttribute("data-form") === "shift") { updateCalc(form); setErr(""); }
    else if (t.type === "color") previewColors(form);
    else if (t.name === "ghanaCard") t.value = C.formatGhanaCard(t.value);
    else if (t.name === "pin") t.value = t.value.replace(/\D/g, "").slice(0, 4);
    else if (t.id === "search") {
      state.search = t.value; state.logLimit = 100;
      document.getElementById("logList").innerHTML = logListHtml(searched());
    }
  });

  app.addEventListener("change", function (e) {
    var t = e.target, f = t.getAttribute("data-f"), up = t.getAttribute("data-up"), sec = t.getAttribute("data-sec");
    if (t.id === "demoToggle") {
      state.demoOpen = t.checked;
      document.getElementById("demoBox").hidden = !t.checked;
    } else if (f) {
      state.filter[f] = t.value;
      if (f === "month") {
        if (t.value) {
          var p = t.value.split("-"), last = new Date(+p[0], +p[1], 0).getDate();
          state.filter.from = t.value + "-01"; state.filter.to = t.value + "-" + (last < 10 ? "0" + last : last);
        } else { state.filter.from = ""; state.filter.to = ""; }
      } else if (f === "from" || f === "to") state.filter.month = "";
      state.logLimit = 100;
      rerenderKeepScroll();
    } else if (sec) {
      state.sections[sec] = t.checked;
      rerenderKeepScroll();
    } else if (t.name === "role") {
      var permissions = document.getElementById("managerPermissions"); if (permissions) permissions.hidden = t.value !== "Manager";
    } else if (t.hasAttribute("data-target-filter")) {
      state.targetMonth = t.value || todayAccra().slice(0, 7);
      rerenderKeepScroll();
    } else if (up && t.files && t.files[0]) {
      var logo = up === "logo";
      fileToDataUrl(t.files[0], logo ? 512 : 1600, logo ? "image/png" : "image/jpeg").then(function (d) {
        state.pending[up] = d;
        if (logo) document.getElementById("prevLogo").src = d;
        else if (up === "wallpaper") document.getElementById("prevWall").style.backgroundImage = 'url("' + d + '")';
        else document.getElementById("licState").textContent = "New picture ready — it uploads when you save";
      }).catch(function (err) { toast(err.message, true); });
    }
  });

  function exportTargetsCsv() {
    var cols = ["driverName", "username", "month", "frequency", "amount", "monthlyTarget", "actualSales", "progress", "remaining", "setBy"];
    var headers = ["Driver", "Username", "Month", "Target Basis", "Target Amount (GHS)", "Monthly Equivalent (GHS)", "Recorded Sales (GHS)", "Progress (%)", "Remaining (GHS)", "Set By"];
    var rows = state.targets.filter(function (t) { return t.month === state.targetMonth; }).map(targetView).map(function (t) {
      return cols.map(function (key) {
        var value = String(t[key] == null ? "" : t[key]);
        if (typeof t[key] !== "number" && /^[=+\-@]/.test(value)) value = "\'" + value;
        return '"' + value.replace(/"/g, '""') + '"';
      }).join(",");
    });
    var blob = new Blob(["\ufeff" + headers.join(",") + "\n" + rows.join("\n")], {type:"text/csv;charset=utf-8"});
    var url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = "fleet-targets-" + state.targetMonth + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
  }

  function exportCsv() {
    var cols = ["date", "recordType", "periodStart", "periodEnd", "driverName", "vehicleId", "vehicleType", "gross", "fuel", "wages", "maintenance", "other", "otherReason", "totalExpenses", "net"];
    var headRow = ["Date", "Record Type", "Period Start", "Period End", "Driver", "Vehicle ID", "Vehicle Type", "Gross Sales (GHS)", "Fuel (GHS)", "Wages (GHS)", "Maintenance (GHS)", "Other Expenses (GHS)", "Other Reason", "Total Expenses (GHS)", "Net Remittance (GHS)"];
    var rows = searched().map(function (l) {
      return cols.map(function (c) {
        var v = String(l[c] == null ? "" : l[c]);
        if (typeof l[c] !== "number" && /^[=+\-@]/.test(v)) v = "'" + v;
        return '"' + v.replace(/"/g, '""') + '"';
      }).join(",");
    });
    var blob = new Blob(["\ufeff" + headRow.join(",") + "\n" + rows.join("\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "fleet-transactions-" + todayAccra() + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  /* ---------- start ---------- */
  window.addEventListener("hashchange", function () { if (state.session) route(); });
  state.session = read("fleet_session");
  if (state.session && (!state.session.user || !state.session.token)) state.session = null;
  if (state.session && !state.session.demo && !API_URL) state.session.demo = true;
  tick();
  setInterval(tick, 1000);
  loadPublicSetup().then(function () { if (!state.session) route(); });
  setInterval(checkUpdates, 60000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) checkUpdates(); });
  route();
})();
