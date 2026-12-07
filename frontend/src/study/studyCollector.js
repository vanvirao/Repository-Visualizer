const endpoint = import.meta.env.VITE_STUDY_ENDPOINT?.trim() || "";

export const studyCollectionConfigured = Boolean(endpoint);

export async function submitStudyRecord(record) {
  if (!endpoint) return { preview: true };

  // A text/plain JSON body is a simple request accepted by Apps Script. The
  // no-cors response is opaque, so the browser can report delivery but cannot
  // inspect the script's JSON acknowledgement.
  await fetch(endpoint, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(record),
    keepalive: true,
  });

  return { preview: false };
}

export const studyLinks = {
  consent: import.meta.env.VITE_STUDY_CONSENT_URL?.trim() || "",
  background: import.meta.env.VITE_STUDY_BACKGROUND_URL?.trim() || "",
  comments: import.meta.env.VITE_STUDY_COMMENTS_URL?.trim() || "",
};
