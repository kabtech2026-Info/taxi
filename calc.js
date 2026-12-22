/*
 * Fleet Manager – shared money rules (no DOM, safe to unit test).
 * The same rules are enforced again on the server in Code.gs.
 */
(function (root) {
  "use strict";

  var OTHER_SPECIFY = "Other (Specify)";
  var OTHER_REASONS = [
    "Tyre vulcanizing",
    "Police/Council toll",
    "Car wash",
    "Engine oil top-up",
    "Spare parts/bulbs",
    "Union/Station dues",
    "Traffic fine",
    "Brake pad adjustment",
    "Parking fee",
    OTHER_SPECIFY,
  ];

  function round2(n) {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  // Turns any input into a money amount; blanks and bad input count as 0.
  function amount(v) {
    var n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/,/g, ""));
    return isFinite(n) ? round2(n) : 0;
  }

  // Total Expenses = Fuel + Wages + Maintenance + Other; Net Remittance = Gross Sales - Total Expenses.
  function totals(log) {
    var gross = amount(log.gross);
    var fuel = amount(log.fuel);
    var wages = amount(log.wages);
    var maintenance = amount(log.maintenance);
    var other = amount(log.other);
    var totalExpenses = round2(fuel + wages + maintenance + other);
    return {
      gross: gross,
      fuel: fuel,
      wages: wages,
      maintenance: maintenance,
      other: other,
      totalExpenses: totalExpenses,
      net: round2(gross - totalExpenses),
    };
  }

  // Returns a list of problems; an empty list means the daily log can be submitted.
  function validateLog(log) {
    var errors = [];
    var t = totals(log);
    if (String(log.gross == null ? "" : log.gross).trim() === "") errors.push("Enter the gross sales for this record.");
    ["gross", "fuel", "wages", "maintenance", "other"].forEach(function (k) {
      if (t[k] < 0) errors.push("Amounts cannot be negative.");
    });
    if (t.other > 0) {
      var reason = String(log.otherReason || "").trim();
      if (OTHER_REASONS.indexOf(reason) === -1) {
        errors.push("Choose a reason for the other expenses.");
      } else if (reason === OTHER_SPECIFY && !String(log.otherSpecify || "").trim()) {
        errors.push("Describe the other expense.");
      }
    }
    return errors.filter(function (e, i) {
      return errors.indexOf(e) === i;
    });
  }

  // The reason text saved with the log ("" when there are no other expenses).
  function reasonText(log) {
    if (amount(log.other) <= 0) return "";
    var reason = String(log.otherReason || "").trim();
    if (reason === OTHER_SPECIFY) return "Other: " + String(log.otherSpecify || "").trim();
    return reason;
  }

  function isGhanaCard(v) {
    return /^GHA-\d{9}-\d$/.test(String(v || ""));
  }

  // Formats typing into GHA-XXXXXXXXX-X.
  function formatGhanaCard(v) {
    var digits = String(v || "").replace(/\D/g, "").slice(0, 10);
    var out = "GHA-" + digits.slice(0, 9);
    if (digits.length > 9) out += "-" + digits.slice(9);
    return digits.length ? out : "";
  }

  function isPin(v) {
    return /^\d{4}$/.test(String(v || ""));
  }

  /* ---- review rules: receipt, acknowledgement and return for correction ---- */
  var STATUSES = ["Submitted", "Resubmitted", "Acknowledged", "Returned"];

  // A record with no status yet counts as Submitted (waiting for the owner).
  function statusOf(log) {
    var s = String((log && log.status) || "");
    return STATUSES.indexOf(s) === -1 ? "Submitted" : s;
  }
  function isPending(log) {
    var s = statusOf(log);
    return s === "Submitted" || s === "Resubmitted";
  }
  // "" when the owner may take this decision, otherwise the reason it is refused.
  function reviewError(log, decision, note) {
    var s = statusOf(log);
    if (decision === "acknowledge") {
      if (s === "Acknowledged") return "This record is already acknowledged.";
      if (s === "Returned") return "This record was returned and is waiting for the driver's correction.";
      return "";
    }
    if (decision === "return") {
      if (s === "Returned") return "This record has already been returned.";
      if (!String(note || "").trim()) return "Say what needs to be corrected.";
      return "";
    }
    return "Unknown decision.";
  }
  // A driver may change a record only after the owner returned it.
  function canCorrect(log) {
    return statusOf(log) === "Returned";
  }
  function receiptNo(date, n) {
    var num = String(Math.max(1, Math.floor(Number(n) || 1)));
    while (num.length < 4) num = "0" + num;
    return "RCP-" + String(date || "").replace(/-/g, "") + "-" + num;
  }

  /* ---- daily / weekly recording periods and monthly sales targets ---- */
  var RECORD_TYPES = ["Daily", "Weekly"];
  var MANAGER_SECTIONS = ["dashboard", "targets", "inbox", "letters", "analytics", "logs", "reports", "drivers", "setup"];
  function permissionsOf(user) {
    var permissions = user && user.permissions;
    return Array.isArray(permissions) ? MANAGER_SECTIONS.filter(function (key) { return permissions.indexOf(key) !== -1; }) : [];
  }
  function canAccess(user, section) {
    return !!user && (user.role === "Owner" || (user.role === "Manager" && permissionsOf(user).indexOf(section) !== -1));
  }
  function recordType(log) {
    return log && log.recordType === "Weekly" ? "Weekly" : "Daily";
  }
  function addDays(date, n) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return "";
    var d = new Date(date + "T00:00:00Z");
    if (!isFinite(d.getTime())) return "";
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  // Sales weeks run Monday through Sunday, using calendar dates rather than the browser time zone.
  function weekStart(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return "";
    var d = new Date(date + "T00:00:00Z");
    if (!isFinite(d.getTime())) return "";
    return addDays(date, -((d.getUTCDay() + 6) % 7));
  }
  function weekEnd(date) {
    var start = weekStart(date);
    return start ? addDays(start, 6) : "";
  }
  function periodFor(type, date) {
    var weekly = type === "Weekly";
    return {
      recordType: weekly ? "Weekly" : "Daily",
      date: date,
      periodStart: weekly ? weekStart(date) : date,
      periodEnd: weekly ? weekEnd(date) : date,
    };
  }
  function samePeriod(log, type, date) {
    var p = periodFor(type, date);
    if (recordType(log) !== p.recordType) return false;
    return p.recordType === "Weekly" ? String(log.periodStart || weekStart(log.date)) === p.periodStart : log.date === date;
  }
  function overlapsPeriod(log, type, date) {
    var p = periodFor(type, date), old = periodFor(recordType(log), log.date);
    return (log.periodStart || old.periodStart) <= p.periodEnd && (log.periodEnd || old.periodEnd) >= p.periodStart;
  }
  function submissionDue(logs, date, time, reminderTime, type) {
    type = type === "Weekly" ? "Weekly" : "Daily";
    // A weekly reminder becomes late on Sunday, not on every day of the week.
    if (time < reminderTime || (type === "Weekly" && date !== weekEnd(date))) return false;
    return !logs.some(function (l) { return samePeriod(l, type, date); });
  }
  function validateTarget(target) {
    var errors = [];
    if (!String(target.username || "").trim()) errors.push("Choose a driver.");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(target.month || ""))) errors.push("Choose the target month and year.");
    if (["Daily", "Weekly"].indexOf(target.frequency) === -1) errors.push("Choose a daily or weekly target.");
    if (amount(target.amount) <= 0) errors.push("Enter a target amount above zero.");
    if (amount(target.amount) > 1000000) errors.push("The target amount is too large. Please check it.");
    return errors;
  }
  function daysInMonth(month) {
    var p = String(month || "").split("-");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ""))) return 0;
    return new Date(Date.UTC(+p[0], +p[1], 0)).getUTCDate();
  }
  // A weekly target counts the Monday-starting sales weeks whose Monday falls in the selected month.
  function weeksInMonth(month) {
    if (!daysInMonth(month)) return 0;
    var first = weekStart(month + "-01"), count = 0, d = first;
    if (d.slice(0, 7) !== month) d = addDays(d, 7);
    while (d && d.slice(0, 7) === month) { count++; d = addDays(d, 7); }
    return count;
  }
  function monthlyTarget(target) {
    var units = target.frequency === "Weekly" ? weeksInMonth(target.month) : daysInMonth(target.month);
    return round2(amount(target.amount) * units);
  }
  function targetProgress(target, logs) {
    var actual = round2((logs || []).reduce(function (total, l) {
      return total + (l.username === target.username && String(l.date || "").slice(0, 7) === target.month ? amount(l.gross) : 0);
    }, 0));
    var goal = monthlyTarget(target);
    return {
      actualSales: actual,
      monthlyTarget: goal,
      progress: goal > 0 ? Math.round((actual / goal) * 1000) / 10 : 0,
      remaining: round2(Math.max(0, goal - actual)),
    };
  }

  root.FleetCalc = {
    RECORD_TYPES: RECORD_TYPES,
    MANAGER_SECTIONS: MANAGER_SECTIONS,
    permissionsOf: permissionsOf,
    canAccess: canAccess,
    recordType: recordType,
    addDays: addDays,
    weekStart: weekStart,
    weekEnd: weekEnd,
    periodFor: periodFor,
    samePeriod: samePeriod,
    overlapsPeriod: overlapsPeriod,
    validateTarget: validateTarget,
    daysInMonth: daysInMonth,
    weeksInMonth: weeksInMonth,
    monthlyTarget: monthlyTarget,
    targetProgress: targetProgress,
    submissionDue: submissionDue,
    statusOf: statusOf,
    isPending: isPending,
    reviewError: reviewError,
    canCorrect: canCorrect,
    receiptNo: receiptNo,
    OTHER_REASONS: OTHER_REASONS,
    OTHER_SPECIFY: OTHER_SPECIFY,
    amount: amount,
    totals: totals,
    validateLog: validateLog,
    reasonText: reasonText,
    isGhanaCard: isGhanaCard,
    formatGhanaCard: formatGhanaCard,
    isPin: isPin,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
