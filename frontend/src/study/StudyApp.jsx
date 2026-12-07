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
  taskNumber,
  taskTotal,
  layoutReady,
  saving,
  isPractice,
  onAnswer,
  onContinuePractice,
}) {
  const [answer, setAnswer] = useState("");
  const [practiceResult, setPracticeResult] = useState(null);
  const startTime = useRef(null);
  const submitted = useRef(false);
  const submitRef = useRef(null);
  const [secondsLeft, setSecondsLeft] = useState(120);

  const submit = useCallback(async (timedOut = false) => {
    if (submitted.current || !layoutReady || (!timedOut && !answer)) return;
    submitted.current = true;
    const elapsedMs = Math.min(120000, Math.round(performance.now() - startTime.current));
    const finalAnswer = timedOut ? "" : answer;

    if (isPractice) {
      setPracticeResult(finalAnswer === question.correctAnswer);
      return;
    }

    await onAnswer({ answer: finalAnswer, elapsedMs, timedOut });
  }, [answer, isPractice, layoutReady, onAnswer, question.correctAnswer]);

  submitRef.current = submit;

  // Start the cap only after the graph layout is settled and the question is
  // visible. Each new task gets a fresh 120-second clock.
  useEffect(() => {
    submitted.current = false;
    startTime.current = null;
    setSecondsLeft(120);
    setPracticeResult(null);
    setAnswer("");
    if (!layoutReady) return undefined;

    startTime.current = performance.now();
    const timer = window.setInterval(() => {
      if (!startTime.current || submitted.current) return;
      const remaining = Math.max(0, 120 - (performance.now() - startTime.current) / 1000);
      setSecondsLeft(remaining);
      if (remaining <= 0) void submitRef.current?.(true);
    }, 200);
    return () => window.clearInterval(timer);
  }, [layoutReady, question.id]);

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
            onClick={() => setAnswer(option.value)}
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
    </section>
  );
}

function EffortCard({ repositoryName, saving, onSubmit }) {
  const [rating, setRating] = useState("");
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
            onClick={() => setRating(value)}
          >
            {value}
          </button>
        ))}
      </div>
      <div className="study-effort-anchors"><span>Very low effort</span><span>Very high effort</span></div>
      <button className="study-primary-button" type="button" disabled={!rating || saving} onClick={() => void onSubmit(Number(rating))}>
        {saving ? "Saving rating…" : "Continue"}
      </button>
    </section>
  );
}

export default function StudyApp({ participantValue }) {
  const hasProvidedParticipant = participantValue !== null && participantValue !== undefined;
  const manualParticipantNumber = parseParticipantNumber(participantValue);
  const previewMode = import.meta.env.DEV && !studyCollectionConfigured;
  const canRunInThisBuild = studyCollectionConfigured || import.meta.env.DEV;
  const [allocationAttempt, setAllocationAttempt] = useState(0);
  const [participantAssignment, setParticipantAssignment] = useState(() => {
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
    if (hasProvidedParticipant || previewMode || !studyCollectionConfigured) return undefined;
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
  }, [allocationAttempt, hasProvidedParticipant, previewMode]);

  const participantNumber = hasProvidedParticipant
    ? manualParticipantNumber
    : participantAssignment.status === "ready"
      ? participantAssignment.participantNumber
      : null;
  const participantName = participantNumber
    ? `Participant ${String(participantNumber).padStart(3, "0")}`
    : null;
  const [phase, setPhase] = useState("intro");
  const [consentCompleted, setConsentCompleted] = useState(false);
  const [practiceIndex, setPracticeIndex] = useState(0);
  const [repositoryIndex, setRepositoryIndex] = useState(0);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [layoutReady, setLayoutReady] = useState(false);
  const [focusNodeId, setFocusNodeId] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [pendingRecord, setPendingRecord] = useState(null);
  const afterSaveRef = useRef(null);
  const sessionId = useRef(createId());
  const localPreviewRecords = useRef([]);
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

  const continueAfterSaved = useCallback(() => {
    const action = afterSaveRef.current;
    afterSaveRef.current = null;
    setPendingRecord(null);
    setSaveError("");
    action?.();
  }, []);

  const saveRecord = useCallback(async (record, next) => {
    if (previewMode) {
      localPreviewRecords.current.push(record);
      next();
      return;
    }

    setSaving(true);
    setSaveError("");
    try {
      await submitStudyRecord(record);
      setSaving(false);
      next();
    } catch {
      setSaving(false);
      setPendingRecord(record);
      afterSaveRef.current = next;
      setSaveError("We couldn’t send this response. Check the connection and retry before continuing.");
    }
  }, [previewMode]);

  const baseEvent = useCallback((eventType, details = {}) => ({
    eventId: createId(),
    sessionId: sessionId.current,
    participantNumber,
    participantName,
    assignmentCycle: ((participantNumber - 1) % 24) + 1,
    eventType,
    studyVersion: "repository-layout-v1",
    createdAt: new Date().toISOString(),
    ...details,
  }), [participantName, participantNumber]);

  const advanceScoredQuestion = useCallback(() => {
    setSearchQuery("");
    setFocusNodeId(null);
    if (questionIndex < 2) {
      setQuestionIndex((index) => index + 1);
    } else {
      setPhase("effort");
    }
  }, [questionIndex]);

  const handleScoredAnswer = useCallback(async ({ answer, elapsedMs, timedOut }) => {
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
    });
    await saveRecord(record, advanceScoredQuestion);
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
    await saveRecord(record, () => {
      setSearchQuery("");
      setFocusNodeId(null);
      setLayoutReady(false);
      if (repositoryIndex < assignment.length - 1) {
        setQuestionIndex(0);
        setRepositoryIndex((index) => index + 1);
        setPhase("question");
      } else {
        setPhase("complete");
      }
    });
  }, [activeLayout, activeRepository, assignment.length, baseEvent, repositoryIndex, saveRecord]);

  if (!canRunInThisBuild) {
    return <StudyShell previewMode={false}>
      <section className="study-gate"><h1>Study setup is incomplete</h1><p>Response collection has not been configured yet. The study is not accepting participants.</p></section>
    </StudyShell>;
  }

  if (hasProvidedParticipant && !manualParticipantNumber) {
    return <StudyShell previewMode={previewMode}>
      <section className="study-gate"><h1>Invalid participant number</h1><p>The study link must use a positive whole number after <code>p=</code>.</p></section>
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
        <ul className="study-instructions">
          <li>Answer two unscored practice questions, then questions about six repositories.</li>
          <li>Each repository appears once, in either hierarchical top-down or force-directed layout.</li>
          <li>There are three questions per repository. Each question has a 120-second limit.</li>
          <li>After each repository, rate the mental effort on a 1–7 scale.</li>
          <li>Use the filename locator when needed. Hover highlighting and layout changes are disabled.</li>
        </ul>
        {previewMode ? (
          <p className="study-form-missing">Local preview only: the consent step is not collected here. Do not use this preview with participants.</p>
        ) : (
          <>
            {studyLinks.consent ? (
              <a className="study-form-link" href={studyLinks.consent} target="_blank" rel="noreferrer">Open the consent form</a>
            ) : <p className="study-form-missing">The researcher will provide the separate consent form link before recruitment.</p>}
            <label className="study-consent-check"><input type="checkbox" checked={consentCompleted} onChange={(event) => setConsentCompleted(event.target.checked)} />I have completed the separate consent form.</label>
          </>
        )}
        <button className="study-primary-button" type="button" disabled={!previewMode && !consentCompleted} onClick={() => setPhase("practice")}>
          {previewMode ? "Start practice preview" : "Start practice"}
        </button>
      </section>
    </StudyShell>;
  }

  if (phase === "complete") {
    return <StudyShell previewMode={previewMode}>
      <section className="study-intro study-complete">
        <p className="study-eyebrow">Session complete</p>
        <h1>Thank you for taking part.</h1>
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
          {saveError && <div className="study-save-error" role="alert"><p>{saveError}</p><button className="study-secondary-button" type="button" disabled={saving} onClick={async () => { if (!pendingRecord) return; setSaving(true); setSaveError(""); try { await submitStudyRecord(pendingRecord); setSaving(false); continueAfterSaved(); } catch { setSaving(false); setSaveError("The response still could not be sent. Retry when the connection is available."); } }}>{saving ? "Retrying…" : "Retry sending"}</button></div>}
          {activePractice && currentQuestion && <TaskCard
            key={currentQuestion.id}
            question={currentQuestion}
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
            key={currentQuestion.id}
            question={currentQuestion}
            taskNumber={studyTaskNumber}
            taskTotal={scoreTotal}
            layoutReady={layoutReady}
            saving={saving}
            isPractice={false}
            onAnswer={handleScoredAnswer}
          />}
          {phase === "effort" && <EffortCard repositoryName={activeRepository.repository.split("/").pop()} saving={saving} onSubmit={handleEffort} />}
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
