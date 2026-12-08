const SESSION_PREFIX = "repository-visualizer-study-session-v1:";
const PENDING_PREFIX = "repository-visualizer-study-pending-v1:";
const TASK_PREFIX = "repository-visualizer-study-task-v1:";
const CONSENT_KEY = "repository-visualizer-study-consent-v1";

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function studyProgressStorageAvailable() {
  const key = `${SESSION_PREFIX}storage-check`;
  try {
    localStorage.setItem(key, "ok");
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function loadStudyConsent() {
  return readJson(CONSENT_KEY);
}

export function saveStudyConsent(receipt) {
  return writeJson(CONSENT_KEY, receipt);
}

export function loadStudySession(participantNumber) {
  return readJson(`${SESSION_PREFIX}${participantNumber}`);
}

export function saveStudySession(participantNumber, session) {
  return writeJson(`${SESSION_PREFIX}${participantNumber}`, session);
}

export function loadPendingStudyRecord(participantNumber) {
  return readJson(`${PENDING_PREFIX}${participantNumber}`);
}

export function savePendingStudyRecord(participantNumber, pending) {
  return writeJson(`${PENDING_PREFIX}${participantNumber}`, pending);
}

export function clearPendingStudyRecord(participantNumber) {
  try {
    localStorage.removeItem(`${PENDING_PREFIX}${participantNumber}`);
  } catch {
    // The response can still be retried during this page session.
  }
}

export function loadStudyTaskProgress(taskKey) {
  return readJson(`${TASK_PREFIX}${taskKey}`);
}

export function saveStudyTaskProgress(taskKey, progress) {
  return writeJson(`${TASK_PREFIX}${taskKey}`, progress);
}

export function clearStudyTaskProgress(taskKey) {
  try {
    localStorage.removeItem(`${TASK_PREFIX}${taskKey}`);
  } catch {
    // Task progression remains in component state until this page closes.
  }
}
