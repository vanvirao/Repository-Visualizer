const assignmentEndpoint = import.meta.env.VITE_STUDY_ENDPOINT?.trim() || "";
const recordEndpoint = import.meta.env.VITE_STUDY_RECORD_ENDPOINT?.trim() || "";

export const studyCollectionConfigured = Boolean(assignmentEndpoint && recordEndpoint);

const ASSIGNMENT_KEY = "repository-visualizer-study-assignment-v1";

function newAllocationId() {
  return globalThis.crypto?.randomUUID?.() ||
    `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function readSavedAssignment() {
  try {
    const saved = JSON.parse(localStorage.getItem(ASSIGNMENT_KEY) || "null");
    if (saved && /^[A-Za-z0-9-]{16,100}$/.test(saved.allocationId || "")) return saved;
  } catch {
    // A new assignment will be requested if storage is unavailable or invalid.
  }
  return null;
}

export function assignParticipant() {
  if (!assignmentEndpoint) return Promise.reject(new Error("Participant assignment is not configured."));

  const saved = readSavedAssignment();
  if (Number.isSafeInteger(saved?.participantNumber) && saved.participantNumber > 0) {
    return Promise.resolve(saved);
  }

  const allocationId = saved?.allocationId || newAllocationId();
  const callbackName = `rvStudyAssign_${newAllocationId().replace(/-/g, "")}`;
  try {
    localStorage.setItem(ASSIGNMENT_KEY, JSON.stringify({ allocationId }));
  } catch {
    // The assignment still works for this visit; it may not survive a reload.
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    let timeoutId;
    let finished = false;

    const finish = (error, assignment) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeoutId);
      delete window[callbackName];
      script.remove();
      if (error) reject(error);
      else {
        try {
          localStorage.setItem(ASSIGNMENT_KEY, JSON.stringify(assignment));
        } catch {
          // The current session can proceed; storage only prevents reassignment on reload.
        }
        resolve(assignment);
      }
    };

    window[callbackName] = (result) => {
      if (!result?.ok || !Number.isSafeInteger(result.participantNumber) || result.participantNumber < 1) {
        finish(new Error(result?.error || "The study could not assign a participant number."));
        return;
      }
      finish(null, { allocationId, participantNumber: result.participantNumber });
    };

    timeoutId = window.setTimeout(
      () => finish(new Error("The participant assignment request timed out.")),
      15000
    );
    script.onerror = () => finish(new Error("Could not reach the study assignment service."));

    const url = new URL(assignmentEndpoint);
    url.searchParams.set("action", "allocate");
    url.searchParams.set("allocationId", allocationId);
    url.searchParams.set("callback", callbackName);
    script.src = url.toString();
    document.head.appendChild(script);
  });
}

export async function submitStudyRecord(record) {
  if (!recordEndpoint) throw new Error("The study response receiver is not configured.");

  const response = await fetch(recordEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });
  const acknowledgement = await response.json();
  if (!response.ok || acknowledgement?.ok !== true) {
    throw new Error(acknowledgement?.detail || acknowledgement?.error || "The study response was not saved.");
  }
  return acknowledgement;
}

export const studyLinks = {
  consent: import.meta.env.VITE_STUDY_CONSENT_URL?.trim() || "",
  background: import.meta.env.VITE_STUDY_BACKGROUND_URL?.trim() || "",
  comments: import.meta.env.VITE_STUDY_COMMENTS_URL?.trim() || "",
};
