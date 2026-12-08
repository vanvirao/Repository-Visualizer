import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import GraphView from "../Graphview";
import { buildGraph } from "../graphUtils";
import repositories from "./data/repositories.json";
import {
  assignRepositories,
  makeRepositoryQuestions,
  parseParticipantNumber,
  PRACTICE_QUESTIONS,
  PRACTICE_REPOSITORY,
} from "./studyDesign";
import { assignParticipant, studyCollectionConfigured, studyLinks, submitStudyRecord } from "./studyCollector";
import {
  clearPendingStudyRecord,
  clearStudyTaskProgress,
  loadPendingStudyRecord,
  loadStudySession,
  loadStudyTaskProgress,
  savePendingStudyRecord,
  saveStudySession,
  saveStudyTaskProgress,
  studyProgressStorageAvailable,
  loadStudyConsent,
  saveStudyConsent,
} from "./studySessionStore";
import { consentDetails, consentDetailsComplete, STUDY_CONSENT_VERSION } from "./studyConsent";
import "./study.css";

const NO_FILTERS = new Set();
const NOOP = () => {};

function buildStudyGraph(repository) {
  const stableRepository = {
    ...repository,
    graph: {
      ...repository.graph,
      nodes: [...repository.graph.nodes].sort((a, b) => a.id.localeCompare(b.id)),
      edges: [...repository.graph.edges].sort((a, b) =>
        `${a.source}\0${a.target}`.localeCompare(`${b.source}\0${b.target}`)
      ),
    },
  };
  return buildGraph(stableRepository);
}

function createId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function FileLocator({ graph, query, onQueryChange, onLocate }) {
  const matches = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    if (!term) return [];
    return graph.connected
      .filter((node) => `${node.path} ${node.name}`.toLocaleLowerCase().includes(term))
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, 8);
  }, [graph, query]);

  return (
    <div className="study-locator">
      <label htmlFor="study-file-locator">Find a file by name</label>
      <input
        id="study-file-locator"
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Type a filename"
        autoComplete="off"
      />
      {query.trim() && (
        <div className="study-locator-results" role="listbox" aria-label="Matching files">
          {matches.length === 0 ? (
            <p>No connected files match that name.</p>
          ) : matches.map((node) => (
            <button key={node.id} type="button" onClick={() => onLocate(node)} role="option">
              <strong>{node.label}</strong>
              <span>{node.path}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TaskCard({
  question,
  taskTimerKey,
  taskNumber,
  taskTotal,
  layoutReady,
  saving,
  isPractice,
  onAnswer,
  onContinuePractice,
}) {
  const initialProgress = useRef(loadStudyTaskProgress(taskTimerKey));
  const mountedAtEpochMs = useRef(Date.now());
  const [answer, setAnswer] = useState(() => initialProgress.current?.answer || "");
  const [practiceResult, setPracticeResult] = useState(null);
  const startTime = useRef(null);
  const answerRef = useRef(answer);
  const progressRef = useRef(null);
  const lastCheckpointAt = useRef(0);
  const [returnedFromBackground, setReturnedFromBackground] = useState(false);
  const submitted = useRef(false);
  const submitRef = useRef(null);
  const [secondsLeft, setSecondsLeft] = useState(120);
  const savingRef = useRef(saving);
  savingRef.current = saving;

  const submit = useCallback(async (timedOut = false) => {
    if (submitted.current || !layoutReady || !startTime.current || (!timedOut && !answer)) return;
    submitted.current = true;
    const elapsedMs = Math.min(120000, Math.round(performance.now() - startTime.current));
    const metrics = progressRef.current || { tabSwitchCount: 0, hiddenDurationMs: 0, hiddenAtEpochMs: null };
    const hiddenDurationMs = metrics.hiddenDurationMs + (metrics.hiddenAtEpochMs
      ? Math.max(0, Date.now() - metrics.hiddenAtEpochMs)
      : 0);
    const finalAnswer = timedOut ? "" : answer;
    clearStudyTaskProgress(taskTimerKey);

    if (isPractice) {
      setPracticeResult(finalAnswer === question.correctAnswer);
      return;
    }

    await onAnswer({
      answer: finalAnswer,
      elapsedMs,
      timedOut,
      tabSwitchCount: metrics.tabSwitchCount,
      hiddenDurationMs,
    });
  }, [answer, isPractice, layoutReady, onAnswer, question.correctAnswer, taskTimerKey]);

  submitRef.current = submit;

  // Start the cap only after the graph layout is settled and the question is
  // visible. Each new task gets a fresh 120-second clock.
  useEffect(() => {
    if (!layoutReady || savingRef.current) {
      if (savingRef.current && !startTime.current) submitted.current = true;
      return undefined;
    }
    submitted.current = false;
    startTime.current = null;
    setSecondsLeft(120);
    setPracticeResult(null);

    const now = mountedAtEpochMs.current;
    const saved = initialProgress.current;
    const elapsedBeforeMount = Math.min(120000, Math.max(0,
      Number(saved?.elapsedMs || 0) + (saved?.savedAtEpochMs ? now - saved.savedAtEpochMs : 0)
    ));
    const hiddenDurationMs = Math.max(0, Number(saved?.hiddenDurationMs || 0)) +
      (saved?.hiddenAtEpochMs ? Math.max(0, now - saved.hiddenAtEpochMs) : 0);
    progressRef.current = {
      tabSwitchCount: Math.max(0, Number(saved?.tabSwitchCount || 0)) + (document.visibilityState === "hidden" ? 1 : 0),
      hiddenDurationMs,
      hiddenAtEpochMs: document.visibilityState === "hidden" ? Date.now() : null,
    };
    answerRef.current = saved?.answer || "";
    setAnswer(answerRef.current);
    startTime.current = performance.now() - elapsedBeforeMount;
    setSecondsLeft(Math.max(0, 120 - elapsedBeforeMount / 1000));
    lastCheckpointAt.current = 0;

    const saveProgress = () => {
      if (!startTime.current || submitted.current) return;
      const metrics = progressRef.current;
      saveStudyTaskProgress(taskTimerKey, {
        answer: answerRef.current,
        elapsedMs: Math.min(120000, Math.round(performance.now() - startTime.current)),
        savedAtEpochMs: Date.now(),
        tabSwitchCount: metrics.tabSwitchCount,
        hiddenDurationMs: metrics.hiddenDurationMs,
        hiddenAtEpochMs: metrics.hiddenAtEpochMs,
      });
    };

    const handleVisibilityChange = () => {
      const metrics = progressRef.current;
      if (document.visibilityState === "hidden") {
        metrics.tabSwitchCount += 1;
        metrics.hiddenAtEpochMs = Date.now();
        saveProgress();
      } else if (metrics.hiddenAtEpochMs) {
        metrics.hiddenDurationMs += Math.max(0, Date.now() - metrics.hiddenAtEpochMs);
        metrics.hiddenAtEpochMs = null;
        setReturnedFromBackground(true);
        saveProgress();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    const timer = window.setInterval(() => {
      if (!startTime.current || submitted.current) return;
      const remaining = Math.max(0, 120 - (performance.now() - startTime.current) / 1000);
      setSecondsLeft(remaining);
      if (Date.now() - lastCheckpointAt.current >= 1000) {
        saveProgress();
        lastCheckpointAt.current = Date.now();
      }
      if (remaining <= 0) void submitRef.current?.(true);
    }, 200);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      saveProgress();
    };
  }, [layoutReady, question.id, taskTimerKey]);

  const practiceAnswered = practiceResult !== null;
  return (
    <section className="study-task-panel" aria-labelledby="study-question-title">
      <div className="study-task-kicker">
        {isPractice ? `Practice ${taskNumber} of ${taskTotal}` : `Question ${taskNumber} of ${taskTotal}`}
        <span className={secondsLeft <= 15 ? "study-timer urgent" : "study-timer"}>
          {layoutReady ? `${Math.ceil(secondsLeft)} sec` : "Preparing graph…"}
        </span>
      </div>
      <h2 id="study-question-title">{layoutReady ? question.prompt : "Preparing graph…"}</h2>
      {layoutReady && <div className="study-answer-options" role="group" aria-label="Answer choices">
        {question.options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={answer === option.value ? "study-answer selected" : "study-answer"}
            aria-pressed={answer === option.value}
            disabled={!layoutReady || practiceAnswered || saving || submitted.current}
            onClick={() => {
              answerRef.current = option.value;
              setAnswer(option.value);
              if (startTime.current && progressRef.current) {
                saveStudyTaskProgress(taskTimerKey, {
                  answer: option.value,
                  elapsedMs: Math.min(120000, Math.round(performance.now() - startTime.current)),
                  savedAtEpochMs: Date.now(),
                  tabSwitchCount: progressRef.current.tabSwitchCount,
                  hiddenDurationMs: progressRef.current.hiddenDurationMs,
                  hiddenAtEpochMs: progressRef.current.hiddenAtEpochMs,
                });
              }
            }}
          >
            {option.label}
          </button>
        ))}
      </div>}
      {practiceAnswered ? (
        <div className="study-practice-feedback" role="status">
          <span>{practiceResult ? "That’s right." : `The correct answer is ${question.options.find((option) => option.value === question.correctAnswer)?.label}.`}</span>
          <button className="study-primary-button" type="button" onClick={onContinuePractice}>
            Continue practice
          </button>
        </div>
      ) : (
        <button
          className="study-primary-button"
          type="button"
          disabled={!layoutReady || !answer || saving || submitted.current}
          onClick={() => void submit(false)}
        >
          {saving ? "Saving response…" : "Submit answer"}
        </button>
      )}
      <p className="study-task-help">
        {isPractice
          ? "Practice answers are not recorded. Use the graph and file locator."
          : "Use the graph and file locator. Connections are not highlighted."}
      </p>
      {returnedFromBackground && <p className="study-task-help" role="status">This tab was inactive during the question. The timer continued.{isPractice ? "" : " The inactive time was recorded."}</p>}
    </section>
  );
}

function EffortCard({ repositoryName, progressKey, saving, onSubmit }) {
  const [rating, setRating] = useState(() => loadStudyTaskProgress(progressKey)?.rating || "");
  return (
    <section className="study-task-panel" aria-labelledby="study-effort-title">
      <div className="study-task-kicker">After repository tasks</div>
      <h2 id="study-effort-title">How much mental effort did answering the questions for {repositoryName} require?</h2>
      <div className="study-effort-scale" role="radiogroup" aria-label="Mental effort rating">
        {Array.from({ length: 7 }, (_, index) => String(index + 1)).map((value) => (
          <button
            key={value}
            className={rating === value ? "study-effort-choice selected" : "study-effort-choice"}
            type="button"
            role="radio"
            aria-checked={rating === value}
            disabled={saving}
            onClick={() => {
              setRating(value);
              saveStudyTaskProgress(progressKey, { rating: value });
            }}
          >
            {value}
          </button>
        ))}
      </div>
      <div className="study-effort-anchors"><span>Very low effort</span><span>Very high effort</span></div>
      <button className="study-primary-button" type="button" disabled={!rating || saving} onClick={() => { clearStudyTaskProgress(progressKey); void onSubmit(Number(rating)); }}>
        {saving ? "Saving rating…" : "Continue"}
      </button>
    </section>
  );
}

function ConsentForm({ details, previewMode, error, onAccept }) {
  const [agreed, setAgreed] = useState(false);
  return (
    <section className="study-intro study-consent-form">
      <p className="study-eyebrow">Repository Visualizer · Participant information</p>
      <h1>Consent to take part in the study</h1>
      <p className="study-lede">Please read this information before deciding whether to participate.</p>
      {previewMode && <p className="study-preview-notice">Local preview. The researcher details below must be completed before the live study can accept participants.</p>}
      <div className="study-consent-sections">
        <section><h2>Purpose</h2><p>This study examines whether repository size affects how easy it is to understand code dependencies using force-directed and hierarchical top-down graph layouts.</p></section>
        <section><h2>What you will do</h2><p>You will answer two unscored practice questions, then answer 18 questions across six fixed repositories: two small, two medium, and two large. Each repository appears in one layout. Your participant number determines the repository order and layout assignment under a counterbalancing schedule that repeats every 24 assignments. After each repository, you will rate the mental effort required on a 1–7 scale.</p><p>Questions ask about direct imports, a shortest import path, and the file imported by the most other files. You may use the study’s file-name search. Each question has a 120-second limit. The study records answers, correctness, time, timeouts, layout, repository size, tab visibility changes, inactive time, and effort ratings. Sessions with more than three timeouts are flagged and excluded from the primary analysis.</p></section>
        <section><h2>Time and possible discomfort</h2><p>The session may take about 20–45 minutes. The question timers allow up to 40 minutes across practice and scored questions, with additional time for graph loading and effort ratings. Looking at graphs and answering timed questions may cause mild eye strain, fatigue, or frustration. You may take a break or stop at any time.</p></section>
        <section><h2>Voluntary participation and stopping</h2><p>Taking part is your choice. You may stop before finishing. Incomplete sessions will not be included in the primary analysis. Responses already sent may remain in the study records; contact the researcher below with your participant ID to ask about withdrawal or deletion, subject to the stated research and institutional requirements.</p></section>
        <section><h2>Privacy and data</h2><p>The study uses a label such as Participant 001 rather than asking for your name or email in the study task. Your answers and study measures are stored in a restricted Google Sheet. A separate form may ask for background information or comments. The study page also saves progress in this browser so you can resume; please use your own browser profile and do not share your participant link. Tab changes are detected and recorded when the browser reports them; the site cannot prevent you from switching tabs.</p><p>Data retention: <strong>{details.retention || "Researcher must specify before launch"}</strong></p></section>
        <section><h2>Benefits and compensation</h2><p>No direct personal benefit is expected. Compensation: <strong>{details.compensation || "Researcher must specify before launch"}</strong></p></section>
        <section><h2>Research contacts and review</h2><p>Researcher: <strong>{details.researcher || "Researcher must specify before launch"}</strong></p><p>Institution: <strong>{details.institution || "Researcher must specify before launch"}</strong></p><p>Eligibility: <strong>{details.eligibility || "Researcher must specify before launch"}</strong></p><p>Questions or withdrawal requests: <strong>{details.contact || "Researcher must specify before launch"}</strong></p><p>Ethics review information: <strong>{details.ethics || "Researcher must specify before launch"}</strong></p></section>
      </div>
      {error && <div className="study-save-error" role="alert">{error}</div>}
      <label className="study-consent-check"><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />I have read this information, meet the eligibility requirements above, and voluntarily agree to participate.</label>
      <button className="study-primary-button" type="button" disabled={!agreed} onClick={onAccept}>I agree and continue</button>
    </section>
  );
}

export default function StudyApp({ participantValue }) {
  const hasProvidedParticipant = participantValue !== null && participantValue !== undefined;
  const [progressStorageAvailable] = useState(studyProgressStorageAvailable);
  const [consentReceipt, setConsentReceipt] = useState(loadStudyConsent);
  const consentAccepted = consentReceipt?.version === STUDY_CONSENT_VERSION;
  const consentReady = consentDetailsComplete && import.meta.env.VITE_STUDY_CONSENT_FINALIZED === "true";
  const manualParticipantNumber = parseParticipantNumber(participantValue);
  const previewMode = import.meta.env.DEV && !studyCollectionConfigured;
  const canRunInThisBuild = studyCollectionConfigured || import.meta.env.DEV;
  const [allocationAttempt, setAllocationAttempt] = useState(0);
  const [participantAssignment, setParticipantAssignment] = useState(() => {
    if (!consentAccepted) return { status: "waiting-consent" };
    if (hasProvidedParticipant) {
      return manualParticipantNumber
        ? { status: "ready", participantNumber: manualParticipantNumber }
        : { status: "invalid" };
    }
    if (previewMode) return { status: "ready", participantNumber: 1 };
    if (!studyCollectionConfigured) return { status: "missing" };
    return { status: "loading" };
  });

  useEffect(() => {
    if (!consentAccepted || (!previewMode && !consentReady) || hasProvidedParticipant || previewMode || !studyCollectionConfigured || !progressStorageAvailable) return undefined;
    let active = true;
    setParticipantAssignment({ status: "loading" });
    assignParticipant()
      .then(({ participantNumber }) => {
        if (active) setParticipantAssignment({ status: "ready", participantNumber });
      })
      .catch((error) => {
        if (active) setParticipantAssignment({ status: "error", message: error.message });
      });
    return () => { active = false; };
  }, [allocationAttempt, consentAccepted, consentReady, hasProvidedParticipant, previewMode, progressStorageAvailable]);

  const participantNumber = hasProvidedParticipant
    ? manualParticipantNumber
    : participantAssignment.status === "ready"
      ? participantAssignment.participantNumber
      : null;
  const participantName = participantNumber
    ? `Participant ${String(participantNumber).padStart(3, "0")}`
    : null;
  const [sessionReadyFor, setSessionReadyFor] = useState(null);
  const [sessionId, setSessionId] = useState(null);
  const [phase, setPhase] = useState("intro");
  const [practiceIndex, setPracticeIndex] = useState(0);
  const [repositoryIndex, setRepositoryIndex] = useState(0);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [layoutReady, setLayoutReady] = useState(false);
  const [focusNodeId, setFocusNodeId] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [pendingRecord, setPendingRecord] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [timeoutCount, setTimeoutCount] = useState(0);
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [hiddenDurationMs, setHiddenDurationMs] = useState(0);
  const afterSaveRef = useRef(null);
  const localPreviewRecords = useRef([]);

  const acceptStudyConsent = useCallback(() => {
    const receipt = { version: STUDY_CONSENT_VERSION, acceptedAt: new Date().toISOString() };
    if (!saveStudyConsent(receipt)) {
      setSaveError("We could not save your consent in this browser. Enable site storage and try again.");
      return;
    }
    setSaveError("");
    setConsentReceipt(receipt);
    if (previewMode) setParticipantAssignment({ status: "ready", participantNumber: 1 });
    else if (hasProvidedParticipant && manualParticipantNumber) {
      setParticipantAssignment({ status: "ready", participantNumber: manualParticipantNumber });
    }
  }, [hasProvidedParticipant, manualParticipantNumber, previewMode]);

  useEffect(() => {
    if (!participantNumber) return;
    const saved = loadStudySession(participantNumber);
    const pending = loadPendingStudyRecord(participantNumber);
    const validPhases = ["intro", "practice", "question", "effort", "complete"];
    setSessionId(typeof saved?.sessionId === "string" ? saved.sessionId : createId());
    setPhase(validPhases.includes(saved?.phase) ? saved.phase : "intro");
    setPracticeIndex(Number.isInteger(saved?.practiceIndex) ? Math.min(1, Math.max(0, saved.practiceIndex)) : 0);
    setRepositoryIndex(Number.isInteger(saved?.repositoryIndex) ? Math.min(5, Math.max(0, saved.repositoryIndex)) : 0);
    setQuestionIndex(Number.isInteger(saved?.questionIndex) ? Math.min(2, Math.max(0, saved.questionIndex)) : 0);
    setTimeoutCount(Math.max(0, Number(saved?.timeoutCount || 0), Number(pending?.timeoutCount || 0)));
    setTabSwitchCount(Math.max(0, Number(saved?.tabSwitchCount || 0)));
    setHiddenDurationMs(Math.max(0, Number(saved?.hiddenDurationMs || 0)));
    setPendingRecord(pending?.record || null);
    setPendingAction(pending?.action || null);
    if (pending?.record) {
      setSaveError("A response was in progress when this page closed. Retry it before continuing.");
    }
    setSessionReadyFor(participantNumber);
  }, [participantNumber]);

  useEffect(() => {
    if (!participantNumber || sessionReadyFor !== participantNumber || !sessionId) return;
    saveStudySession(participantNumber, {
      sessionId,
      phase,
      practiceIndex,
      repositoryIndex,
      questionIndex,
      timeoutCount,
      tabSwitchCount,
      hiddenDurationMs,
    });
  }, [participantNumber, sessionReadyFor, sessionId, phase, practiceIndex, repositoryIndex, questionIndex, timeoutCount, tabSwitchCount, hiddenDurationMs]);
  const assignment = useMemo(
    () => participantNumber ? assignRepositories(repositories, participantNumber) : [],
    [participantNumber]
  );
  const repositoryQuestions = useMemo(
    () => repositories.map((repository) => {
      const graph = buildStudyGraph(repository);
      return makeRepositoryQuestions(repository, graph);
    }),
    []
  );

  const activePractice = phase === "practice";
  const currentAssignment = assignment[repositoryIndex];
  const activeRepository = activePractice
    ? PRACTICE_REPOSITORY
    : currentAssignment?.repository;
  const activeLayout = activePractice ? "tb" : currentAssignment?.layout;
  const activeGraph = useMemo(
    () => activeRepository ? buildStudyGraph(activeRepository) : null,
    [activeRepository]
  );
  const questions = activePractice
    ? PRACTICE_QUESTIONS
    : repositoryQuestions[repositories.indexOf(activeRepository)];
  const currentQuestion = questions?.[activePractice ? practiceIndex : questionIndex];
  const studyTaskNumber = repositoryIndex * 3 + questionIndex + 1;
  const scoreTotal = repositories.length * 3;
  const taskTimerKey = currentQuestion && sessionId
    ? `${participantNumber}:${sessionId}:${activePractice ? "practice" : `repository-${repositoryIndex}`}:${currentQuestion.id}`
    : null;
  const effortProgressKey = sessionId ? `${participantNumber}:${sessionId}:effort:${repositoryIndex}` : null;

  const continueAfterSaved = useCallback(() => {
    const action = afterSaveRef.current;
    afterSaveRef.current = null;
    if (participantNumber) clearPendingStudyRecord(participantNumber);
    setPendingRecord(null);
    setPendingAction(null);
    setSaveError("");
    action?.();
  }, [participantNumber]);

  const retryPendingStudyRecord = useCallback(async () => {
    if (!pendingRecord) return;
    setSaving(true);
    setSaveError("");
    try {
      await submitStudyRecord(pendingRecord);
      setSaving(false);
      continueAfterSaved();
    } catch (error) {
      setSaving(false);
      setSaveError(error.message || "The response still could not be sent. Retry when the connection is available.");
    }
  }, [continueAfterSaved, pendingRecord]);

  const saveRecord = useCallback(async (record, next, action) => {
    const nextTimeoutCount = record.eventType === "answer" && record.timedOut
      ? timeoutCount + 1
      : timeoutCount;
    if (nextTimeoutCount !== timeoutCount) setTimeoutCount(nextTimeoutCount);
    if (previewMode) {
      localPreviewRecords.current.push(record);
      next();
      return;
    }

    if (participantNumber) savePendingStudyRecord(participantNumber, { record, action, timeoutCount: nextTimeoutCount });
    setPendingRecord(record);
    setPendingAction(action);
    setSaving(true);
    setSaveError("");
    try {
      await submitStudyRecord(record);
      setSaving(false);
      if (participantNumber) clearPendingStudyRecord(participantNumber);
      setPendingRecord(null);
      setPendingAction(null);
      next();
    } catch {
      setSaving(false);
      afterSaveRef.current = next;
      setSaveError("We couldn’t send this response. Check the connection and retry before continuing.");
    }
  }, [participantNumber, previewMode, timeoutCount]);

  const baseEvent = useCallback((eventType, details = {}) => ({
    eventId: createId(),
    sessionId,
    participantNumber,
    participantName,
    assignmentCycle: ((participantNumber - 1) % 24) + 1,
    eventType,
    studyVersion: "repository-layout-v1",
    createdAt: new Date().toISOString(),
    ...details,
  }), [participantName, participantNumber, sessionId]);

  const finalizeSession = useCallback(async () => {
    const record = baseEvent("session-complete", {
      completedQuestions: scoreTotal,
      completedEffortRatings: repositories.length,
      timeoutCount,
      timeoutLimit: 3,
      highTimeout: timeoutCount > 3,
      tabSwitchCount,
      hiddenDurationMs,
    });
    await saveRecord(record, () => setPhase("complete"), "complete");
  }, [baseEvent, hiddenDurationMs, saveRecord, scoreTotal, tabSwitchCount, timeoutCount]);

  const advanceScoredQuestion = useCallback(() => {
    setSearchQuery("");
    setFocusNodeId(null);
    if (questionIndex < 2) {
      setQuestionIndex((index) => index + 1);
    } else {
      setPhase("effort");
    }
  }, [questionIndex]);

  const advanceAfterEffort = useCallback(() => {
    setSearchQuery("");
    setFocusNodeId(null);
    setLayoutReady(false);
    if (repositoryIndex < assignment.length - 1) {
      setQuestionIndex(0);
      setRepositoryIndex((index) => index + 1);
      setPhase("question");
    } else {
      void finalizeSession();
    }
  }, [assignment.length, finalizeSession, repositoryIndex]);

  useEffect(() => {
    if (sessionReadyFor !== participantNumber || !pendingRecord || !pendingAction || afterSaveRef.current) return;
    if (pendingAction === "answer") afterSaveRef.current = advanceScoredQuestion;
    if (pendingAction === "effort") afterSaveRef.current = advanceAfterEffort;
    if (pendingAction === "complete") afterSaveRef.current = () => setPhase("complete");
    if (pendingAction === "start") afterSaveRef.current = () => setPhase("practice");
  }, [sessionReadyFor, participantNumber, pendingRecord, pendingAction, advanceScoredQuestion, advanceAfterEffort]);

  const startStudySession = useCallback(async () => {
    const record = baseEvent("session-start", {
      consentVersion: consentReceipt?.version || "",
      consentConfirmedAt: consentReceipt?.acceptedAt || "",
    });
    await saveRecord(record, () => setPhase("practice"), "start");
  }, [baseEvent, consentReceipt, saveRecord]);

  const handleScoredAnswer = useCallback(async ({ answer, elapsedMs, timedOut, tabSwitchCount: taskTabSwitches, hiddenDurationMs: taskHiddenMs }) => {
    const task = currentQuestion;
    const correct = answer === task.correctAnswer;
    const record = baseEvent("answer", {
      repository: activeRepository.repository,
      repositoryCommit: activeRepository.commit,
      repositoryTier: activeRepository.tier,
      repositoryOrder: repositoryIndex + 1,
      layout: activeLayout,
      taskNumber: studyTaskNumber,
      taskId: task.id,
      taskKind: task.kind,
      answer,
      correct,
      elapsedMs,
      timedOut,
      tabSwitchCount: taskTabSwitches,
      hiddenDurationMs: taskHiddenMs,
    });
    setTabSwitchCount((count) => count + taskTabSwitches);
    setHiddenDurationMs((total) => total + taskHiddenMs);
    await saveRecord(record, advanceScoredQuestion, "answer");
  }, [activeLayout, activeRepository, advanceScoredQuestion, baseEvent, currentQuestion, repositoryIndex, saveRecord, studyTaskNumber]);

  const handleEffort = useCallback(async (rating) => {
    const record = baseEvent("effort", {
      repository: activeRepository.repository,
      repositoryCommit: activeRepository.commit,
      repositoryTier: activeRepository.tier,
      repositoryOrder: repositoryIndex + 1,
      layout: activeLayout,
      effortRating: rating,
    });
    await saveRecord(record, advanceAfterEffort, "effort");
  }, [activeLayout, activeRepository, advanceAfterEffort, baseEvent, saveRecord]);

  if (!canRunInThisBuild) {
    return <StudyShell previewMode={false}>
      <section className="study-gate"><h1>Study setup is incomplete</h1><p>Response collection has not been configured yet. The study is not accepting participants.</p></section>
    </StudyShell>;
  }

  if (!progressStorageAvailable) {
    return <StudyShell previewMode={previewMode}>
      <section className="study-gate"><h1>Progress saving is unavailable</h1><p>This browser is blocking local storage, which the study needs to preserve your participant assignment and resume your session. Please use a regular browser window with site storage enabled.</p></section>
    </StudyShell>;
  }

  if (!previewMode && !consentReady) {
    return <StudyShell previewMode={false}>
      <section className="study-gate"><h1>Consent information is not ready</h1><p>The researcher must complete the consent details and set VITE_STUDY_CONSENT_FINALIZED=true before participants can be assigned an ID.</p></section>
    </StudyShell>;
  }

  if (hasProvidedParticipant && !manualParticipantNumber) {
    return <StudyShell previewMode={previewMode}>
      <section className="study-gate"><h1>Invalid participant number</h1><p>The study link must use a positive whole number after <code>p=</code>.</p></section>
    </StudyShell>;
  }

  if (!consentAccepted) {
    return <StudyShell previewMode={previewMode}>
      <ConsentForm
        details={consentDetails}
        previewMode={previewMode}
        error={saveError}
        onAccept={acceptStudyConsent}
      />
    </StudyShell>;
  }

  if (participantNumber && sessionReadyFor !== participantNumber) {
    return <StudyShell previewMode={previewMode}>
      <section className="study-gate"><h1>Restoring your study session</h1><p>Loading your saved progress. Please keep this tab open.</p></section>
    </StudyShell>;
  }

  if (!participantNumber) {
    return <StudyShell previewMode={previewMode}>
      <section className="study-gate">
        {participantAssignment.status === "error" ? (
          <>
            <h1>Could not assign a study session</h1>
            <p>{participantAssignment.message || "The assignment service could not be reached."} Please check your connection and retry.</p>
            <button className="study-primary-button" type="button" onClick={() => setAllocationAttempt((attempt) => attempt + 1)}>Retry assignment</button>
          </>
        ) : (
          <>
            <h1>Preparing your study session</h1>
            <p>Your participant number and layout order are being assigned. This usually takes a moment.</p>
          </>
        )}
      </section>
    </StudyShell>;
  }

  if (phase === "intro") {
    return <StudyShell previewMode={previewMode}>
      <section className="study-intro">
        <p className="study-eyebrow">Repository Visualizer · Research session</p>
        <h1>Code comprehension study</h1>
        <p className="study-lede">Your study ID: <strong>{participantName}</strong></p>
        <p className="study-lede">This session compares two graph layouts while you answer questions about repository imports.</p>
        {previewMode && <p className="study-preview-notice">Preview mode: responses stay in this browser session and are not sent to a Sheet.</p>}
        {saveError && <div className="study-save-error" role="alert"><p>{saveError}</p><button className="study-secondary-button" type="button" disabled={saving} onClick={() => void retryPendingStudyRecord()}>{saving ? "Retrying…" : "Retry saving session"}</button></div>}
        <ul className="study-instructions">
          <li>Answer two unscored practice questions, then questions about six repositories.</li>
          <li>Each repository appears once, in either hierarchical top-down or force-directed layout.</li>
          <li>There are three questions per repository. Each question has a 120-second limit.</li>
          <li>After each repository, rate the mental effort on a 1–7 scale.</li>
          <li>Use the filename locator when needed. Hover highlighting and layout changes are disabled.</li>
          <li>Keep this tab visible while answering. Tab switches are recorded and the 120-second timer continues.</li>
        </ul>
        {previewMode && <p className="study-preview-notice">Preview mode: participant assignment is simulated and nothing is sent to the Sheet.</p>}
        <button className="study-primary-button" type="button" disabled={saving || Boolean(pendingRecord)} onClick={() => void startStudySession()}>
          {saving ? "Starting session…" : previewMode ? "Start practice preview" : "Start practice"}
        </button>
      </section>
    </StudyShell>;
  }

  if (phase === "complete") {
    return <StudyShell previewMode={previewMode}>
      <section className="study-intro study-complete">
        <p className="study-eyebrow">Session complete</p>
        <h1>Thank you for taking part.</h1>
        <p className="study-lede">Your study ID: <strong>{participantName}</strong></p>
        {timeoutCount > 3 && <p className="study-preview-notice">This session has been marked for data-quality review because more than three questions timed out.</p>}
        <p>{previewMode ? `${localPreviewRecords.current.length} preview records were created locally; none were sent.` : "Your task responses have been sent."}</p>
        {studyLinks.background && <a className="study-form-link" href={studyLinks.background} target="_blank" rel="noreferrer">Complete the background form</a>}
        {studyLinks.comments && <a className="study-form-link" href={studyLinks.comments} target="_blank" rel="noreferrer">Leave comments about the experience</a>}
        {(!studyLinks.background || !studyLinks.comments) && <p className="study-form-missing">The researcher will provide any separate background or comments forms.</p>}
      </section>
    </StudyShell>;
  }

  const phaseLabel = activePractice
    ? "Practice"
    : phase === "effort"
      ? `Repository ${repositoryIndex + 1} of ${repositories.length} · Mental effort rating`
      : `Repository ${repositoryIndex + 1} of ${repositories.length} · Question ${studyTaskNumber} of ${scoreTotal}`;

  return (
    <StudyShell previewMode={previewMode}>
      <header className="study-session-header">
        <div><span className="study-eyebrow">{phaseLabel}</span><strong>{activeRepository?.repository}</strong></div>
        <span className="study-layout-chip">{activePractice ? "Practice · top-down" : activeLayout === "tb" ? "Hierarchical · top-down" : "Force-directed"}</span>
      </header>
      <div className="study-workspace">
        <main className="study-graph-area">
          {activeGraph && <GraphView
            key={`${activeRepository.repository}:${activeLayout}`}
            graph={activeGraph}
            repoName={activeRepository.repository}
            theme="dark"
            onToggleTheme={() => {}}
            selectedId={null}
            onSelect={() => {}}
            hiddenGroups={NO_FILTERS}
            hiddenLangs={NO_FILTERS}
            onHiddenGroupsChange={NOOP}
            onHiddenLangsChange={NOOP}
            studyMode
            initialLayout={activeLayout}
            focusNodeId={focusNodeId}
            onLayoutReady={() => setLayoutReady(true)}
          />}
        </main>
        <aside className="study-side-panel">
          {activeGraph && layoutReady && phase !== "effort" && <FileLocator graph={activeGraph} query={searchQuery} onQueryChange={setSearchQuery} onLocate={(node) => { setFocusNodeId(node.id); setSearchQuery(""); }} />}
          {saveError && <div className="study-save-error" role="alert"><p>{saveError}</p><button className="study-secondary-button" type="button" disabled={saving} onClick={() => void retryPendingStudyRecord()}>{saving ? "Retrying…" : "Retry sending"}</button></div>}
          {activePractice && currentQuestion && <TaskCard
            key={taskTimerKey}
            question={currentQuestion}
            taskTimerKey={taskTimerKey}
            taskNumber={practiceIndex + 1}
            taskTotal={PRACTICE_QUESTIONS.length}
            layoutReady={layoutReady}
            saving={saving}
            isPractice
            onAnswer={() => {}}
            onContinuePractice={() => {
              if (practiceIndex < PRACTICE_QUESTIONS.length - 1) setPracticeIndex((index) => index + 1);
              else { setPhase("question"); setLayoutReady(false); }
            }}
          />}
          {phase === "question" && currentQuestion && <TaskCard
            key={taskTimerKey}
            question={currentQuestion}
            taskTimerKey={taskTimerKey}
            taskNumber={studyTaskNumber}
            taskTotal={scoreTotal}
            layoutReady={layoutReady}
            saving={saving || Boolean(pendingRecord)}
            isPractice={false}
            onAnswer={handleScoredAnswer}
          />}
          {phase === "effort" && <EffortCard repositoryName={activeRepository.repository.split("/").pop()} progressKey={effortProgressKey} saving={saving || Boolean(pendingRecord)} onSubmit={handleEffort} />}
          {phase === "practice" && !currentQuestion && <p>Preparing practice…</p>}
          {phase === "question" && !layoutReady && <p className="study-layout-wait" role="status">Preparing the graph. The task timer starts once it is ready.</p>}
          {phase === "question" && !currentQuestion && <p>Preparing task…</p>}
        </aside>
      </div>
    </StudyShell>
  );
}

function StudyShell({ children, previewMode }) {
  return <div className="app study-app" data-theme="dark">
    <header className="study-brand-header"><span>REPOSITORY VISUALIZER</span><span>{previewMode ? "LOCAL PREVIEW · NO DATA SENT" : "RESEARCH SESSION"}</span></header>
    {children}
  </div>;
}
