# Study data collection setup

The study page sends one row for each scored answer and each effort rating. Participants receive a study label such as **Participant 001**; this is a pseudonymous ID, not a real name. No names, email addresses, or consent-form answers are sent to the Sheet. A participant must first read and accept the in-site consent form. Only then does the browser request an ID from Apps Script. The participant must then select **Start practice** to create a consented session-start row. The browser reuses that assignment on reload.

## Set up Google Sheets and Apps Script

1. Create or open the private Google Sheet where study data should go. Copy its ID from the URL: the text between `/d/` and `/edit`.
2. In that Sheet, open **Extensions → Apps Script**. Replace the editor contents with [`backend/study/Code.gs`](../backend/study/Code.gs), then save.
3. In Apps Script, open **Project Settings → Script Properties → Add script property**. Add `STUDY_SPREADSHEET_ID` with the Sheet ID you copied. The tab names are optional: the script creates `Responses` and `Assignments` automatically. If you want different names, add `STUDY_SHEET_NAME` and/or `STUDY_ASSIGNMENTS_SHEET_NAME` with the desired tab names.
4. Click **Deploy → New deployment**. Choose **Web app**, set **Execute as** to your account, and set access to **Anyone**. Deploy and approve Google’s authorization prompt.
5. Copy the web app URL ending in `/exec`. Keep the Sheet itself private.
6. In the deployed backend service settings, set `STUDY_APPS_SCRIPT_URL` to that `/exec` URL. Set `ALLOWED_ORIGINS` to the exact public frontend origin, without a trailing slash (for example, `https://your-site.example`). Redeploy the backend.
7. In the frontend host’s project settings, set `VITE_STUDY_ENDPOINT` to the Apps Script `/exec` URL and `VITE_STUDY_RECORD_ENDPOINT` to the backend URL ending in `/study/record`. Redeploy the frontend after saving both values. A local `.env.local` file only configures your computer.
8. Set the consent environment values described below on the frontend host. Set `VITE_STUDY_CONSENT_FINALIZED=true` only after the study supervisor/relevant institution has reviewed the wording and details. Redeploy the frontend.
9. Whenever you edit `Code.gs`, use **Deploy → Manage deployments → Edit → New version → Deploy**. The existing `/exec` URL stays the same when updating that deployment.

The script creates an `Assignments` tab after the participant accepts consent, and creates the `Responses` tab when the participant starts the session. Assignments are made under a lock, so simultaneous visitors get different numbers. The `Assignments` tab includes the readable participant label and a browser assignment ID used to prevent duplicate allocations. The frontend writes through the project API, which waits for the Apps Script response and only advances after receiving a successful acknowledgement. A retry reuses the same response ID, so Apps Script can ignore duplicate writes. Before accepting a completion record, Apps Script checks that the Sheet already contains all 18 distinct scored question numbers and six effort ratings for that session.

The `Responses` tab uses readable headers such as **Participant number**, **Participant name**, **Repository size**, **Graph layout**, **Question type**, **Correct?**, **Time taken (seconds)**, **Effort rating (1–7)**, **Tab switches**, and **Hidden time (seconds)**. A `session-start` row records the consent version and confirmation timestamp; each question answer/timeout and effort rating is a separate row; and a final `session-complete` row records the timeout count, the four-timeout review flag, total tab switches, and total hidden time. A complete session has 26 rows including the two session marker rows. If response data already exists from the previous script version, its columns stay in place and the new fields are added at the end.

## Consent details

The study consent form is displayed inside the study link before participant assignment. Fill these frontend environment variables with the final, approved study details: `VITE_STUDY_RESEARCHER_NAME`, `VITE_STUDY_INSTITUTION`, `VITE_STUDY_CONTACT_EMAIL`, `VITE_STUDY_ELIGIBILITY`, `VITE_STUDY_DATA_RETENTION`, `VITE_STUDY_COMPENSATION`, and `VITE_STUDY_ETHICS_INFO`. Then set `VITE_STUDY_CONSENT_FINALIZED=true` and redeploy the frontend. The production study remains gated until all details are present and finalized. Keep this value false while details are placeholders. Check local institutional/supervisor requirements before recruiting; do not treat the included general wording as a substitute for required review.

The consent explains the purpose, six-repository procedure, 18 scored questions and two practice questions, time cap, effort ratings, recorded measures including tab visibility, approximate duration, potential fatigue, voluntary withdrawal, pseudonymous storage, retention, benefits/compensation, eligibility, researcher contact, and ethics review status. The browser stores the consent version and timestamp locally. The subsequent `session-start` row records that version and timestamp. No participant number is allocated before the agree action. A participant can still stop after accepting consent and receiving an ID but before starting the practice; this leaves an assignment entry but no session-start response row.

## Results template

After deploying the updated `Code.gs`, reopen the Google Sheet and choose **Study analysis → Refresh analysis summary**. The script creates or refreshes `Analysis Summary`, `Participant Results`, `Question Type Results`, and `Analysis Guide` tabs. Refresh again after new responses arrive or after correcting source rows.

The primary summary uses the earliest completed session per participant, requires all 18 distinct question numbers and six ratings, and excludes sessions with more than three timeouts. Timeouts count as incorrect and 120 seconds. The results show mean participant accuracy with a reproducible participant-level bootstrap 95% interval, median question time and quartiles, timeout rate, effort median and quartiles, and paired top-down-minus-force differences by repository size. `Question Type Results` breaks accuracy, time, and timeouts down by question type. The session checks show incomplete sessions, high-timeout sessions and repeat completed sessions. The generated tables are descriptive; use a participant- and repository-aware mixed-effects analysis of layout, size, and layout-by-size interaction for inferential conclusions. The `Analysis Guide` tab records these definitions and the direction of each difference.

### Safe collection check

Before recruiting, use a temporary test Sheet and Apps Script deployment, and configure a test backend with its `STUDY_APPS_SCRIPT_URL`. Accept the consent form on `?study=1` and confirm that only then an assignment appears in `Assignments`. Complete a run to confirm one session-start row with consent version/time, 18 answers/timeouts, six ratings, and one session-complete row appear in `Responses`. Check that each answer row includes tab-switch and hidden-time values, including zeros. Refresh the analysis summary and confirm the three results tabs populate. Practice answers are not recorded. Then configure production with the real Sheet ID and Apps Script URL. This avoids test rows consuming participant numbers in the real study. Do not use the live participant link yourself for testing after recruitment starts.

## Configure the frontend

Create `frontend/.env.local` (do not commit it) with:

```dotenv
VITE_STUDY_ENDPOINT=https://script.google.com/macros/s/DEPLOYMENT_ID/exec
VITE_STUDY_RECORD_ENDPOINT=https://your-api.example/study/record
VITE_STUDY_BACKGROUND_URL=
VITE_STUDY_COMMENTS_URL=
VITE_STUDY_RESEARCHER_NAME=
VITE_STUDY_INSTITUTION=
VITE_STUDY_CONTACT_EMAIL=
VITE_STUDY_ELIGIBILITY=
VITE_STUDY_DATA_RETENTION=
VITE_STUDY_COMPENSATION=
VITE_STUDY_ETHICS_INFO=
VITE_STUDY_CONSENT_FINALIZED=false
```

Set `VITE_STUDY_ENDPOINT` to Apps Script for participant allocation and `VITE_STUDY_RECORD_ENDPOINT` to the backend `/study/record` route for answer and rating writes. The backend needs `STUDY_APPS_SCRIPT_URL` and the frontend origin in `ALLOWED_ORIGINS`. In production, set these variables in the relevant hosting dashboards and redeploy both services; a local `.env.local` does not configure hosted builds. The deployed study stays unavailable until both endpoints and all finalized consent details are present. In local development without collection endpoints, the page is a preview and does not send records to the Sheet.

The browser uses a normal CORS-enabled request to the project API. The API forwards the event to Apps Script and returns its acknowledgement, so the page can keep the question in place and offer a retry if the receiver rejects or cannot save the row.

## Participant link

Share the same public frontend URL with everyone, adding `?study=1` (for example, `https://your-site.example/?study=1`). Apps Script assigns a new participant number on the first visit. The page displays a matching label such as **Participant 001**. Reloading in the same browser restores the same session, task progress, selected answer, timer, and pending response. The 120-second timer continues while the page is hidden; each question records tab switches and hidden duration. A website cannot reliably prevent a participant from switching tabs, so the study detects and records visibility changes instead. More than three timed-out questions flags the completed session for review but does not erase its data. Progress saving requires browser storage; the page blocks the study if storage is unavailable. Use one browser profile per participant. For manual allocation, `?study=1&p=N` still accepts a specific positive participant number. The study entry is not linked from the regular home page. Automatic assignment does not authenticate or restrict access.

## Fixed study repositories

Graphs and questions are pinned to these commits. Size is the number of connected source files shown in the graph; tests and examples are excluded from the study data. The study set keeps all graphs below the 85-node cap.

| Tier | Repository | Connected files | Dependencies | Pinned commit |
| --- | --- | ---: | ---: | --- |
| Small | `pypa/packaging` | 21 | 41 | `1eb66ee0a5259a2f6ffb23735bf9a6757abc1e7b` |
| Small | `python-attrs/attrs` | 19 | 43 | `024bf0140284fa1c8134d3b0e2d950438c54ee4a` |
| Medium | `jazzband/pip-tools` | 32 | 75 | `9dcca0a8c9c9b5534b2cae23bd809b33be4f0342` |
| Medium | `fastapi/fastapi` | 43 | 129 | `0124309edd2a59c8413716739e267c4f4e6e2d14` |
| Large | `benoitc/gunicorn` | 68 | 177 | `5ced50eedef45f46fa77702f6a6c5e3272bb9278` |
| Large | `pypa/virtualenv` | 81 | 231 | `a908893f8a982fe0ce4eab74b1e1ba3f48ad1bb2` |

Each repository has one deterministic question of each scored type: direct imports, a unique shortest path of two to four edges, and the uniquely most-imported file. Distractor choices are derived from that same graph. Question and answer-choice order is the same for every participant.
