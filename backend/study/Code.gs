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
];
const RESPONSE_COLUMNS = RESPONSE_FIELDS.map(([label]) => label);
const PARTICIPANT_NAME_COLUMN = RESPONSE_FIELDS.findIndex(([label]) => label === "Participant name") + 1;

function doGet(event) {
  const parameters = event && event.parameter || {};
  if (parameters.action === "allocate") return allocateParticipant(parameters);
  return jsonResponse({ ok: true, service: "repository-visualizer-study" });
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
