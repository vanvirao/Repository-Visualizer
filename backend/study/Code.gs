const RESPONSE_COLUMNS = [
  "eventId",
  "sessionId",
  "participantNumber",
  "assignmentCycle",
  "eventType",
  "studyVersion",
  "createdAt",
  "repository",
  "repositoryCommit",
  "repositoryTier",
  "repositoryOrder",
  "layout",
  "taskNumber",
  "taskId",
  "taskKind",
  "answer",
  "correct",
  "elapsedMs",
  "timedOut",
  "effortRating",
];

function doGet() {
  return jsonResponse({ ok: true, service: "repository-visualizer-study" });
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
      sheet.appendRow(RESPONSE_COLUMNS.map((column) => sheetValue(record[column])));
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
  if (!Number.isInteger(Number(record.assignmentCycle)) || Number(record.assignmentCycle) < 1 || Number(record.assignmentCycle) > 24) {
    throw new Error("Invalid assignment cycle.");
  }
  if (!["answer", "effort"].includes(record.eventType)) throw new Error("Invalid event type.");
  if (!["tb", "force"].includes(record.layout)) throw new Error("Invalid layout.");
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
}

function ensureHeaders(sheet) {
  const current = sheet.getLastRow() > 0
    ? sheet.getRange(1, 1, 1, RESPONSE_COLUMNS.length).getValues()[0]
    : [];
  const matches = RESPONSE_COLUMNS.every((column, index) => current[index] === column);
  if (!matches) sheet.getRange(1, 1, 1, RESPONSE_COLUMNS.length).setValues([RESPONSE_COLUMNS]);
  sheet.setFrozenRows(1);
}

function hasEvent(sheet, eventId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  const first = Math.max(2, lastRow - 999);
  const ids = sheet.getRange(first, 1, lastRow - first + 1, 1).getDisplayValues();
  return ids.some((row) => row[0] === eventId);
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
