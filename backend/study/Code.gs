const RESPONSE_FIELDS = [
  ["Response ID", "eventId"],
  ["Session ID", "sessionId"],
  ["Participant number", "participantNumber"],
  ["Counterbalance cycle", "assignmentCycle"],
  ["Response type", "eventType"],
  ["Study version", "studyVersion"],
  ["Timestamp", "createdAt"],
  ["Repository", "repository"],
  ["Repository commit", "repositoryCommit"],
  ["Repository size", "repositoryTier"],
  ["Repository order", "repositoryOrder"],
  ["Graph layout", "layout"],
  ["Question number", "taskNumber"],
  ["Question ID", "taskId"],
  ["Question type", "taskKind"],
  ["Answer", "answer"],
  ["Correct?", "correct"],
  ["Time taken (seconds)", "elapsedMs"],
  ["Timed out?", "timedOut"],
  ["Effort rating (1–7)", "effortRating"],
  ["Participant name", "participantName"],
  ["Tab switches", "tabSwitchCount"],
  ["Hidden time (seconds)", "hiddenDurationMs"],
  ["Completed questions", "completedQuestions"],
  ["Completed effort ratings", "completedEffortRatings"],
  ["Timeout count", "timeoutCount"],
  ["Timeout limit", "timeoutLimit"],
  ["High-timeout flag", "highTimeout"],
  ["Consent version", "consentVersion"],
  ["Consent confirmed at", "consentConfirmedAt"],
];
const RESPONSE_COLUMNS = RESPONSE_FIELDS.map(([label]) => label);
const PARTICIPANT_NAME_COLUMN = RESPONSE_FIELDS.findIndex(([label]) => label === "Participant name") + 1;

function doGet(event) {
  const parameters = event && event.parameter || {};
  if (parameters.action === "allocate") return allocateParticipant(parameters);
  return jsonResponse({ ok: true, service: "repository-visualizer-study" });
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Study analysis")
    .addItem("Refresh analysis summary", "refreshStudyAnalysis")
    .addToUi();
}

function refreshStudyAnalysis() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheetId = properties.getProperty("STUDY_SPREADSHEET_ID");
  if (!spreadsheetId) throw new Error("Missing STUDY_SPREADSHEET_ID script property.");
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  const responseName = properties.getProperty("STUDY_SHEET_NAME") || "Responses";
  const source = spreadsheet.getSheetByName(responseName) || spreadsheet.insertSheet(responseName);
  ensureHeaders(source);

  const rows = source.getDataRange().getValues();
  const columns = Object.fromEntries(rows[0].map((label, index) => [String(label), index]));
  const required = ["Session ID", "Participant number", "Response type", "Repository size", "Graph layout", "Question number", "Correct?", "Time taken (seconds)", "Timed out?", "Effort rating (1–7)", "Repository", "Repository order", "Timestamp"];
  const missing = required.filter((label) => columns[label] === undefined);
  if (missing.length) throw new Error(`Responses is missing required columns: ${missing.join(", ")}`);

  const sessions = new Map();
  rows.slice(1).forEach((row) => {
    const sessionId = String(row[columns["Session ID"]] || "");
    if (!sessionId) return;
    if (!sessions.has(sessionId)) sessions.set(sessionId, { id: sessionId, participant: Number(row[columns["Participant number"]]), rows: [], started: false, completedAt: null });
    const session = sessions.get(sessionId);
    session.rows.push(row);
    if (row[columns["Response type"]] === "session-start") session.started = true;
    if (row[columns["Response type"]] === "session-complete") {
      const completedAt = new Date(row[columns["Timestamp"]]);
      session.completedAt = Number.isNaN(completedAt.getTime()) ? new Date(0) : completedAt;
    }
  });

  const completedByParticipant = new Map();
  let startedCount = 0;
  let completeCount = 0;
  let incompleteCount = 0;
  let highTimeoutCount = 0;
  sessions.forEach((session) => {
    if (session.started) startedCount += 1;
    const answers = session.rows.filter((row) => row[columns["Response type"]] === "answer");
    const efforts = session.rows.filter((row) => row[columns["Response type"]] === "effort");
    const numbers = new Set(answers.map((row) => Number(row[columns["Question number"]])));
    const orders = new Set(efforts.map((row) => Number(row[columns["Repository order"]])));
    const complete = Boolean(session.completedAt) && answers.length === 18 && numbers.size === 18 &&
      Array.from({ length: 18 }, (_, index) => numbers.has(index + 1)).every(Boolean) &&
      efforts.length === 6 && orders.size === 6 &&
      Array.from({ length: 6 }, (_, index) => orders.has(index + 1)).every(Boolean);
    if (!complete) {
      if (session.started) incompleteCount += 1;
      return;
    }
    completeCount += 1;
    const timeouts = answers.filter((row) => row[columns["Timed out?"]] === true).length;
    if (timeouts > 3) highTimeoutCount += 1;
    if (!completedByParticipant.has(session.participant)) completedByParticipant.set(session.participant, []);
    completedByParticipant.get(session.participant).push({ ...session, answers, efforts, timeouts });
  });

  const selectedSessions = [];
  let repeatCompletedCount = 0;
  completedByParticipant.forEach((list) => {
    list.sort((a, b) => a.completedAt - b.completedAt);
    repeatCompletedCount += Math.max(0, list.length - 1);
    selectedSessions.push(list[0]);
  });
  const eligibleSessions = selectedSessions.filter((session) => session.timeouts <= 3);
  const tiers = ["small", "medium", "large"];
  const layouts = ["tb", "force"];
  const perParticipant = new Map();

  eligibleSessions.forEach((session) => {
    const personKey = String(session.participant);
    if (!perParticipant.has(personKey)) perParticipant.set(personKey, new Map());
    const cells = perParticipant.get(personKey);
    tiers.forEach((tier) => layouts.forEach((layout) => {
      const key = `${tier}|${layout}`;
      const answers = session.answers.filter((row) => row[columns["Repository size"]] === tier && row[columns["Graph layout"]] === layout);
      const efforts = session.efforts.filter((row) => row[columns["Repository size"]] === tier && row[columns["Graph layout"]] === layout);
      if (answers.length !== 3 || efforts.length !== 1) return;
      const effort = Number(efforts[0][columns["Effort rating (1–7)"]]);
      if (!Number.isInteger(effort) || effort < 1 || effort > 7) return;
      const times = answers.map((row) => Number(row[columns["Time taken (seconds)"]])).filter(Number.isFinite);
      const timeouts = answers.filter((row) => row[columns["Timed out?"]] === true).length;
      cells.set(key, {
        participant: session.participant,
        sessionId: session.id,
        repository: String(answers[0][columns["Repository"]] || ""),
        correct: answers.filter((row) => row[columns["Correct?"]] === true).length,
        accuracy: answers.filter((row) => row[columns["Correct?"]] === true).length / 3,
        times,
        timeoutCount: timeouts,
        timeoutRate: timeouts / 3,
        effort,
      });
    }));
  });

  const summaryRows = [];
  const detailRows = [];
  const aggregate = new Map();
  tiers.forEach((tier) => layouts.forEach((layout) => {
    const key = `${tier}|${layout}`;
    const cells = [...perParticipant.values()].map((person) => person.get(key)).filter(Boolean);
    const taskTimes = cells.flatMap((cell) => cell.times);
    const effortValues = cells.map((cell) => cell.effort).filter(Number.isFinite);
    const result = {
      tier, layout, n: cells.length,
      accuracy: cells.length ? average(cells.map((cell) => cell.accuracy)) : "",
      accuracyCi: bootstrapMeanCI(cells.map((cell) => cell.accuracy), `${tier}|${layout}`),
      medianTime: quantile(taskTimes, 0.5),
      q1Time: quantile(taskTimes, 0.25),
      q3Time: quantile(taskTimes, 0.75),
      timeoutRate: cells.length ? sum(cells.map((cell) => cell.timeoutCount)) / (cells.length * 3) : "",
      effortMedian: quantile(effortValues, 0.5),
      effortQ1: quantile(effortValues, 0.25),
      effortQ3: quantile(effortValues, 0.75),
    };
    aggregate.set(key, cells);
    summaryRows.push([tier, layout === "tb" ? "Hierarchical top-down" : "Force-directed", result.n, result.accuracy, result.medianTime, result.q1Time, result.q3Time, result.timeoutRate, result.effortMedian, result.effortQ1, result.effortQ3, result.accuracyCi[0], result.accuracyCi[1]]);
    cells.forEach((cell) => detailRows.push([cell.participant, tier, layout === "tb" ? "Hierarchical top-down" : "Force-directed", cell.repository, cell.correct, 3, cell.accuracy, quantile(cell.times, 0.5), quantile(cell.times, 0.25), quantile(cell.times, 0.75), cell.timeoutCount, cell.timeoutRate, cell.effort]));
  }));

  const contrastRows = tiers.map((tier) => {
    const top = new Map((aggregate.get(`${tier}|tb`) || []).map((cell) => [cell.participant, cell]));
    const force = new Map((aggregate.get(`${tier}|force`) || []).map((cell) => [cell.participant, cell]));
    const paired = [...top.keys()].filter((participant) => force.has(participant));
    const accuracyDiff = paired.map((participant) => (top.get(participant).accuracy - force.get(participant).accuracy) * 100);
    const timeDiff = paired.map((participant) => quantile(top.get(participant).times, 0.5) - quantile(force.get(participant).times, 0.5));
    const effortDiff = paired.map((participant) => top.get(participant).effort - force.get(participant).effort);
    return [tier, paired.length, average(accuracyDiff), average(timeDiff), average(effortDiff)];
  });

  const summary = getOrCreateSheet(spreadsheet, "Analysis Summary");
  summary.clear();
  summary.getRange("A1").setValue("Repository layout study analysis").setFontSize(14).setFontWeight("bold");
  summary.getRange("A2").setValue(`Refreshed ${new Date().toLocaleString()}. Primary summary uses the earliest completed session per participant and excludes sessions with more than three timeouts.`);
  summary.getRange("A4:M4").setValues([["Repository size", "Layout", "Participants (n)", "Mean accuracy", "Median task time (sec)", "Time Q1 (sec)", "Time Q3 (sec)", "Timeout rate", "Effort median", "Effort Q1", "Effort Q3", "Accuracy 95% CI low", "Accuracy 95% CI high"]]);
  if (summaryRows.length) summary.getRange(5, 1, summaryRows.length, 13).setValues(summaryRows);
  summary.getRange("A13:E13").setValues([["Size", "Paired participants (n)", "Mean paired accuracy difference (top-down minus force, points)", "Mean paired median-time difference (sec, top-down minus force)", "Mean paired effort difference (top-down minus force)"]]);
  summary.getRange(14, 1, contrastRows.length, 5).setValues(contrastRows);
  summary.getRange("A19:B19").setValues([["Session checks", "Count"]]);
  summary.getRange("A20:B25").setValues([
    ["Sessions started", startedCount],
    ["Complete sessions", completeCount],
    ["Incomplete started sessions", incompleteCount],
    ["Complete sessions over timeout limit", highTimeoutCount],
    ["Additional completed sessions for repeat participants", repeatCompletedCount],
    ["Sessions included in primary summary", eligibleSessions.length],
  ]);
  summary.setFrozenRows(4);
  summary.getRange("A4:M4").setFontWeight("bold").setBackground("#233B50").setFontColor("#FFFFFF").setWrap(true);
  summary.getRange("A13:E13").setFontWeight("bold").setBackground("#336B87").setFontColor("#FFFFFF").setWrap(true);
  summary.getRange("A19:B19").setFontWeight("bold").setBackground("#233B50").setFontColor("#FFFFFF");
  summary.getRange("D5:D10").setNumberFormat("0.0%");
  summary.getRange("L5:M10").setNumberFormat("0.0%");
  summary.getRange("H5:H10").setNumberFormat("0.0%");
  summary.getRange("C5:K25").setVerticalAlignment("middle");
  summary.autoResizeColumns(1, 11);
  summary.setColumnWidth(2, 190);
  summary.setColumnWidth(4, 150);
  summary.setColumnWidth(5, 155);
  summary.setColumnWidth(7, 115);
  summary.setColumnWidth(8, 110);
  summary.setColumnWidth(9, 100);
  summary.setColumnWidth(12, 135);
  summary.setColumnWidth(13, 135);

  const guide = getOrCreateSheet(spreadsheet, "Analysis Guide");
  guide.clear();
  guide.getRange("A1").setValue("Study analysis guide").setFontSize(14).setFontWeight("bold");
  guide.getRange("A3:B12").setValues([
    ["Refresh", "Open the Study analysis menu in this spreadsheet and choose Refresh analysis summary after collection or data corrections."],
    ["Primary sessions", "The summary selects the earliest completed session per participant. It includes only sessions with 18 distinct question numbers, six effort ratings, and at most three timeouts."],
    ["Incomplete and repeated sessions", "Analysis Summary reports started, incomplete, completed, high-timeout, and repeat-session counts. Incomplete sessions and later completed repeats are not used in the primary summary."],
    ["Accuracy", "Each participant contributes their correct answers divided by three for each repository-size and layout cell. Mean accuracy averages those participant scores. A timeout is incorrect."],
    ["Accuracy uncertainty", "The low and high bounds use a reproducible participant-level bootstrap percentile 95% interval. They describe uncertainty in the mean cell accuracy."],
    ["Question types", "Question Type Results shows accuracy, a participant-level bootstrap 95% interval, median time, and timeout rate for direct-import count, shortest-path, and most-imported-file questions."],
    ["Time", "Median and quartiles summarize scored question times in seconds. Timeout tasks are recorded as 120 seconds. Timeout rate is also shown separately."],
    ["Effort", "Median and quartiles summarize the 1–7 rating after the repository. Higher values mean greater reported effort."],
    ["Paired layout differences", "Differences are hierarchical top-down minus force-directed. Positive accuracy differences favor top-down. Negative time and effort differences favor top-down."],
    ["Main research question", "The primary question is whether the layout difference changes across small, medium, and large repositories. The generated summaries are descriptive. For inferential analysis, fit participant- and repository-aware mixed-effects models with layout, size, and their interaction. Use a binomial model for correctness, a suitable skew-aware model for time, and an ordinal model for effort."],
  ]);
  guide.setColumnWidth(1, 190);
  guide.setColumnWidth(2, 760);
  guide.getRange("A3:A12").setFontWeight("bold");
  guide.getRange("A3:B12").setWrap(true).setVerticalAlignment("top");
  guide.setRowHeights(3, 10, 54);
  guide.setFrozenRows(2);

  const detail = getOrCreateSheet(spreadsheet, "Participant Results");
  detail.clear();
  detail.getRange("A1:M1").setValues([["Participant number", "Repository size", "Layout", "Repository", "Correct answers", "Questions", "Accuracy", "Median task time (sec)", "Time Q1 (sec)", "Time Q3 (sec)", "Timeouts", "Timeout rate", "Effort rating"]]);
  if (detailRows.length) detail.getRange(2, 1, detailRows.length, 13).setValues(detailRows);
  detail.setFrozenRows(1);
  detail.getRange("A1:M1").setFontWeight("bold").setBackground("#233B50").setFontColor("#FFFFFF").setWrap(true);
  if (detailRows.length) {
    detail.getRange(2, 7, detailRows.length, 1).setNumberFormat("0.0%");
    detail.getRange(2, 12, detailRows.length, 1).setNumberFormat("0.0%");
  }
  detail.autoResizeColumns(1, 13);
  detail.setColumnWidth(3, 190);
  detail.setColumnWidth(8, 155);
  detail.setColumnWidth(9, 115);
  detail.setColumnWidth(10, 115);

  const typeRows = [];
  const typeNames = { count: "Direct import count", path: "Shortest import path", file: "Most-imported file" };
  tiers.forEach((tier) => layouts.forEach((layout) => ["count", "path", "file"].forEach((kind) => {
    const observations = [];
    eligibleSessions.forEach((session) => {
      const response = session.answers.find((row) => row[columns["Repository size"]] === tier && row[columns["Graph layout"]] === layout && row[columns["Question type"]] === kind);
      if (!response) return;
      observations.push({
        correct: response[columns["Correct?"]] === true ? 1 : 0,
        time: Number(response[columns["Time taken (seconds)"]]),
        timedOut: response[columns["Timed out?"]] === true ? 1 : 0,
      });
    });
    const values = observations.map((item) => item.correct);
    const ci = bootstrapMeanCI(values, `${tier}|${layout}|${kind}`);
    typeRows.push([tier, layout === "tb" ? "Hierarchical top-down" : "Force-directed", typeNames[kind], observations.length, values.length ? average(values) : "", ci[0], ci[1], quantile(observations.map((item) => item.time), 0.5), observations.length ? sum(observations.map((item) => item.timedOut)) / observations.length : ""]);
  })));

  const typeSheet = getOrCreateSheet(spreadsheet, "Question Type Results");
  typeSheet.clear();
  typeSheet.getRange("A1:I1").setValues([["Repository size", "Layout", "Question type", "Participants (n)", "Accuracy", "Accuracy 95% CI low", "Accuracy 95% CI high", "Median time (sec)", "Timeout rate"]]);
  if (typeRows.length) typeSheet.getRange(2, 1, typeRows.length, 9).setValues(typeRows);
  typeSheet.setFrozenRows(1);
  typeSheet.getRange("A1:I1").setFontWeight("bold").setBackground("#233B50").setFontColor("#FFFFFF").setWrap(true);
  if (typeRows.length) {
    typeSheet.getRange(2, 5, typeRows.length, 1).setNumberFormat("0.0%");
    typeSheet.getRange(2, 6, typeRows.length, 2).setNumberFormat("0.0%");
    typeSheet.getRange(2, 9, typeRows.length, 1).setNumberFormat("0.0%");
  }
  typeSheet.autoResizeColumns(1, 9);
  typeSheet.setColumnWidth(2, 190);
  typeSheet.setColumnWidth(6, 135);
  typeSheet.setColumnWidth(7, 135);
  SpreadsheetApp.flush();
  return { participants: eligibleSessions.length, sizeLayoutCells: summaryRows.length };
}

function getOrCreateSheet(spreadsheet, name) {
  return spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function average(values) {
  return values.length ? sum(values) / values.length : "";
}

function quantile(values, probability) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return "";
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const fraction = position - lower;
  return sorted[lower] + (sorted[Math.ceil(position)] - sorted[lower]) * fraction;
}

function bootstrapMeanCI(values, seedText) {
  const data = values.filter(Number.isFinite);
  if (!data.length) return ["", ""];
  let seed = 2166136261;
  for (const character of seedText) {
    seed ^= character.charCodeAt(0);
    seed = Math.imul(seed, 16777619);
  }
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const estimates = [];
  for (let iteration = 0; iteration < 2000; iteration += 1) {
    let total = 0;
    for (let sample = 0; sample < data.length; sample += 1) total += data[Math.floor(random() * data.length)];
    estimates.push(total / data.length);
  }
  return [quantile(estimates, 0.025), quantile(estimates, 0.975)];
}

function allocateParticipant(parameters) {
  const callback = String(parameters.callback || "");
  if (!/^[A-Za-z_$][A-Za-z0-9_$]{0,80}$/.test(callback)) {
    return jsonResponse({ ok: false, error: "Invalid callback." });
  }

  let result;
  try {
    const allocationId = String(parameters.allocationId || "");
    if (!/^[A-Za-z0-9-]{16,100}$/.test(allocationId)) throw new Error("Invalid allocation ID.");

    const properties = PropertiesService.getScriptProperties();
    const spreadsheetId = properties.getProperty("STUDY_SPREADSHEET_ID");
    if (!spreadsheetId) throw new Error("Missing STUDY_SPREADSHEET_ID script property.");

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
      const sheetName = properties.getProperty("STUDY_ASSIGNMENTS_SHEET_NAME") || "Assignments";
      const sheet = spreadsheet.getSheetByName(sheetName) || spreadsheet.insertSheet(sheetName);
      ensureAssignmentHeaders(sheet);
      const existing = findAssignment(sheet, allocationId);
      if (existing) {
        result = { ok: true, participantNumber: existing, participantName: participantName(existing) };
      } else {
        const lastRow = sheet.getLastRow();
        const priorNumbers = lastRow > 1
          ? sheet.getRange(2, 2, lastRow - 1, 1).getValues().flat().map(Number).filter(Number.isFinite)
          : [];
        const storedValue = Number(properties.getProperty("NEXT_PARTICIPANT_NUMBER") || 1);
        const storedNext = Number.isSafeInteger(storedValue) && storedValue > 0 ? storedValue : 1;
        const participantNumber = Math.max(1, storedNext, ...priorNumbers.map((number) => number + 1));
        sheet.appendRow([allocationId, participantNumber, new Date().toISOString(), participantName(participantNumber)]);
        properties.setProperty("NEXT_PARTICIPANT_NUMBER", String(participantNumber + 1));
        result = { ok: true, participantNumber: participantNumber, participantName: participantName(participantNumber) };
      }
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    result = { ok: false, error: String(error && error.message || error) };
  }

  return ContentService.createTextOutput(`${callback}(${JSON.stringify(result)});`)
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function doPost(event) {
  try {
    const body = event && event.postData && event.postData.contents;
    const record = JSON.parse(body || "{}");
    validateRecord(record);

    const properties = PropertiesService.getScriptProperties();
    const spreadsheetId = properties.getProperty("STUDY_SPREADSHEET_ID");
    if (!spreadsheetId) throw new Error("Missing STUDY_SPREADSHEET_ID script property.");

    const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    const sheetName = properties.getProperty("STUDY_SHEET_NAME") || "Responses";
    const sheet = spreadsheet.getSheetByName(sheetName) || spreadsheet.insertSheet(sheetName);

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      ensureHeaders(sheet);
      if (hasEvent(sheet, record.eventId)) return jsonResponse({ ok: true, duplicate: true });
      if (record.eventType === "session-complete" && !hasCompleteSessionRecords(sheet, record)) {
        throw new Error("The Sheet does not yet contain all 18 questions and six effort ratings for this session.");
      }
      sheet.appendRow(RESPONSE_FIELDS.map(([, field]) => {
        const rawValue = record[field];
        const value = rawValue === undefined || rawValue === null || rawValue === ""
          ? ""
          : ["elapsedMs", "hiddenDurationMs"].includes(field)
            ? Number(rawValue) / 1000
            : rawValue;
        return sheetValue(value);
      }));
    } finally {
      lock.releaseLock();
    }

    return jsonResponse({ ok: true });
  } catch (error) {
    return jsonResponse({ ok: false, error: String(error && error.message || error) });
  }
}

function validateRecord(record) {
  if (!record || typeof record !== "object") throw new Error("Invalid response payload.");
  if (!/^[A-Za-z0-9-]{1,80}$/.test(String(record.eventId || ""))) throw new Error("Invalid eventId.");
  if (!/^[A-Za-z0-9-]{1,80}$/.test(String(record.sessionId || ""))) throw new Error("Invalid sessionId.");
  if (!Number.isInteger(Number(record.participantNumber)) || Number(record.participantNumber) < 1) {
    throw new Error("Invalid participant number.");
  }
  if (String(record.participantName || "") !== participantName(Number(record.participantNumber))) {
    throw new Error("Invalid participant name.");
  }
  if (!Number.isInteger(Number(record.assignmentCycle)) || Number(record.assignmentCycle) < 1 || Number(record.assignmentCycle) > 24) {
    throw new Error("Invalid assignment cycle.");
  }
  if (!["session-start", "answer", "effort", "session-complete"].includes(record.eventType)) throw new Error("Invalid event type.");
  if (record.eventType === "session-start") {
    if (typeof record.consentVersion !== "string" || record.consentVersion !== "repository-layout-study-consent-v1") {
      throw new Error("Valid consent confirmation is required before a session can start.");
    }
    if (typeof record.consentConfirmedAt !== "string" || !Number.isFinite(Date.parse(record.consentConfirmedAt))) {
      throw new Error("Invalid consent confirmation timestamp.");
    }
  }
  if (["answer", "effort"].includes(record.eventType) && !["tb", "force"].includes(record.layout)) {
    throw new Error("Invalid layout.");
  }
  if (record.eventType === "answer") {
    if (!Number.isInteger(Number(record.repositoryOrder)) || Number(record.repositoryOrder) < 1 || Number(record.repositoryOrder) > 6) {
      throw new Error("Invalid repository order.");
    }
    if (!Number.isInteger(Number(record.taskNumber)) || Number(record.taskNumber) < 1 || Number(record.taskNumber) > 18) {
      throw new Error("Invalid task number.");
    }
    if (!["direct-import-count", "shortest-import-path", "most-imported-file"].includes(record.taskId)) {
      throw new Error("Invalid task ID.");
    }
    if (!["count", "path", "file"].includes(record.taskKind)) throw new Error("Invalid task kind.");
    if (typeof record.answer !== "string" || record.answer.length > 2000) throw new Error("Invalid answer.");
    if (typeof record.correct !== "boolean") throw new Error("Invalid correctness value.");
    if (!Number.isFinite(Number(record.elapsedMs)) || Number(record.elapsedMs) < 0 || Number(record.elapsedMs) > 120000) {
      throw new Error("Invalid completion time.");
    }
    if (typeof record.timedOut !== "boolean") throw new Error("Invalid timeout value.");
    if (!Number.isInteger(Number(record.tabSwitchCount)) || Number(record.tabSwitchCount) < 0 || Number(record.tabSwitchCount) > 1000) {
      throw new Error("Invalid tab-switch count.");
    }
    if (!Number.isFinite(Number(record.hiddenDurationMs)) || Number(record.hiddenDurationMs) < 0 || Number(record.hiddenDurationMs) > 86400000) {
      throw new Error("Invalid hidden-time value.");
    }
  }
  if (record.repositoryOrder !== undefined &&
      (!Number.isInteger(Number(record.repositoryOrder)) || Number(record.repositoryOrder) < 1 || Number(record.repositoryOrder) > 6)) {
    throw new Error("Invalid repository order.");
  }
  if (record.repository !== undefined && String(record.repository).length > 120) throw new Error("Invalid repository name.");
  if (record.repositoryCommit !== undefined && String(record.repositoryCommit).length > 60) throw new Error("Invalid repository commit.");
  if (record.repositoryTier !== undefined && !["small", "medium", "large"].includes(record.repositoryTier)) throw new Error("Invalid repository tier.");
  if (record.eventType === "effort" && (!Number.isInteger(Number(record.effortRating)) || Number(record.effortRating) < 1 || Number(record.effortRating) > 7)) {
    throw new Error("Invalid effort rating.");
  }
  if (record.eventType === "session-complete") {
    if (Number(record.completedQuestions) !== 18 || Number(record.completedEffortRatings) !== 6) {
      throw new Error("Session is not complete.");
    }
    if (!Number.isInteger(Number(record.timeoutCount)) || Number(record.timeoutCount) < 0 || Number(record.timeoutCount) > 18) {
      throw new Error("Invalid session timeout count.");
    }
    if (!Number.isInteger(Number(record.tabSwitchCount)) || Number(record.tabSwitchCount) < 0) {
      throw new Error("Invalid session tab-switch count.");
    }
    if (!Number.isFinite(Number(record.hiddenDurationMs)) || Number(record.hiddenDurationMs) < 0 || Number(record.hiddenDurationMs) > 18 * 86400000) {
      throw new Error("Invalid session hidden-time value.");
    }
    if (typeof record.highTimeout !== "boolean" || record.highTimeout !== (Number(record.timeoutCount) > 3)) {
      throw new Error("Invalid high-timeout flag.");
    }
  }
}

function ensureHeaders(sheet) {
  ensureColumnCapacity(sheet, RESPONSE_COLUMNS.length);
  const current = sheet.getLastRow() > 0
    ? sheet.getRange(1, 1, 1, RESPONSE_COLUMNS.length).getValues()[0]
    : [];
  const matches = RESPONSE_COLUMNS.every((column, index) => current[index] === column);
  if (!matches && current[17] === "elapsedMs" && sheet.getLastRow() > 1) {
    const priorTimes = sheet.getRange(2, 18, sheet.getLastRow() - 1, 1).getValues();
    priorTimes.forEach((row) => {
      if (Number.isFinite(Number(row[0]))) row[0] = Number(row[0]) / 1000;
    });
    sheet.getRange(2, 18, priorTimes.length, 1).setValues(priorTimes);
  }
  if (!matches) sheet.getRange(1, 1, 1, RESPONSE_COLUMNS.length).setValues([RESPONSE_COLUMNS]);
  sheet.setFrozenRows(1);
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const participantNumbers = sheet.getRange(2, 3, lastRow - 1, 1).getValues();
    const participantNames = sheet.getRange(2, PARTICIPANT_NAME_COLUMN, lastRow - 1, 1).getValues();
    let changed = false;
    participantNames.forEach((row, index) => {
      if (!row[0] && Number.isSafeInteger(Number(participantNumbers[index][0])) && Number(participantNumbers[index][0]) > 0) {
        row[0] = participantName(Number(participantNumbers[index][0]));
        changed = true;
      }
    });
    if (changed) sheet.getRange(2, PARTICIPANT_NAME_COLUMN, lastRow - 1, 1).setValues(participantNames);
  }
}

function ensureColumnCapacity(sheet, requiredColumns) {
  const currentColumns = sheet.getMaxColumns();
  if (currentColumns < requiredColumns) {
    sheet.insertColumnsAfter(currentColumns, requiredColumns - currentColumns);
  }
}

function ensureAssignmentHeaders(sheet) {
  const columns = ["Browser assignment ID", "Participant number", "Assigned at", "Participant name"];
  const current = sheet.getLastRow() > 0
    ? sheet.getRange(1, 1, 1, columns.length).getValues()[0]
    : [];
  if (!columns.every((column, index) => current[index] === column)) {
    sheet.getRange(1, 1, 1, columns.length).setValues([columns]);
  }
  sheet.setFrozenRows(1);
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const numbers = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
    const names = sheet.getRange(2, 4, lastRow - 1, 1).getValues();
    let changed = false;
    names.forEach((row, index) => {
      if (!row[0] && Number.isSafeInteger(Number(numbers[index][0])) && Number(numbers[index][0]) > 0) {
        row[0] = participantName(Number(numbers[index][0]));
        changed = true;
      }
    });
    if (changed) sheet.getRange(2, 4, lastRow - 1, 1).setValues(names);
  }
}

function participantName(number) {
  return `Participant ${String(number).padStart(3, "0")}`;
}

function findAssignment(sheet, allocationId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const rows = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
  const match = rows.find((row) => row[0] === allocationId);
  if (!match) return null;
  const participantNumber = Number(match[1]);
  return Number.isSafeInteger(participantNumber) && participantNumber > 0
    ? participantNumber
    : null;
}

function hasEvent(sheet, eventId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  return sheet.getRange(2, 1, lastRow - 1, 1)
    .createTextFinder(eventId)
    .matchEntireCell(true)
    .findNext() !== null;
}

function hasCompleteSessionRecords(sheet, completionRecord) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  const rows = sheet.getRange(2, 1, lastRow - 1, RESPONSE_COLUMNS.length).getValues();
  const questionNumbers = new Set();
  const effortOrders = new Set();
  let timeoutCount = 0;
  let tabSwitchCount = 0;
  let hiddenDurationSeconds = 0;
  rows.forEach((row) => {
    if (row[1] !== completionRecord.sessionId) return;
    if (row[4] === "answer") {
      questionNumbers.add(Number(row[12]));
      if (row[18] === true) timeoutCount += 1;
      tabSwitchCount += Number(row[21]) || 0;
      hiddenDurationSeconds += Number(row[22]) || 0;
    }
    if (row[4] === "effort") effortOrders.add(Number(row[10]));
  });
  return questionNumbers.size === 18 &&
    Array.from({ length: 18 }, (_, index) => questionNumbers.has(index + 1)).every(Boolean) &&
    effortOrders.size === 6 &&
    Array.from({ length: 6 }, (_, index) => effortOrders.has(index + 1)).every(Boolean) &&
    timeoutCount === Number(completionRecord.timeoutCount) &&
    tabSwitchCount === Number(completionRecord.tabSwitchCount) &&
    Math.abs(hiddenDurationSeconds * 1000 - Number(completionRecord.hiddenDurationMs)) <= 10;
}

function sheetValue(value) {
  if (typeof value === "string" && /^[=+@\-]/.test(value)) return `'${value}`;
  if (value === undefined || value === null) return "";
  return value;
}

function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
