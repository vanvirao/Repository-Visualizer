export const STUDY_CONSENT_VERSION = "repository-layout-study-consent-v1";

export const consentDetails = {
  researcher: import.meta.env.VITE_STUDY_RESEARCHER_NAME?.trim() || "",
  institution: import.meta.env.VITE_STUDY_INSTITUTION?.trim() || "",
  contact: import.meta.env.VITE_STUDY_CONTACT_EMAIL?.trim() || "",
  eligibility: import.meta.env.VITE_STUDY_ELIGIBILITY?.trim() || "",
  retention: import.meta.env.VITE_STUDY_DATA_RETENTION?.trim() || "",
  compensation: import.meta.env.VITE_STUDY_COMPENSATION?.trim() || "",
  ethics: import.meta.env.VITE_STUDY_ETHICS_INFO?.trim() || "",
};

export const consentDetailsComplete = Object.values(consentDetails).every(Boolean);
