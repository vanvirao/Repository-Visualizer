# Study data collection setup

The study page sends one row for each scored answer and each effort rating. Participants receive a study label such as **Participant 001**; this is a pseudonymous ID, not a real name. No names, email addresses, IP addresses, or consent-form answers are sent to the Sheet. The shared study link asks Apps Script to allocate a participant number, and the browser reuses that assignment on reload.

## Set up Google Sheets and Apps Script

1. Create or open the private Google Sheet where study data should go. Copy its ID from the URL: the text between `/d/` and `/edit`.
2. In that Sheet, open **Extensions → Apps Script**. Replace the editor contents with [`backend/study/Code.gs`](../backend/study/Code.gs), then save.
3. In Apps Script, open **Project Settings → Script Properties → Add script property**. Add `STUDY_SPREADSHEET_ID` with the Sheet ID you copied. The tab names are optional: the script creates `Responses` and `Assignments` automatically. If you want different names, add `STUDY_SHEET_NAME` and/or `STUDY_ASSIGNMENTS_SHEET_NAME` with the desired tab names.
4. Click **Deploy → New deployment**. Choose **Web app**, set **Execute as** to your account, and set access to **Anyone**. Deploy and approve Google’s authorization prompt.
5. Copy the web app URL ending in `/exec`. This is the receiver URL; keep the Sheet itself private.
6. In the frontend host’s project settings, add the build environment variable `VITE_STUDY_ENDPOINT` with that `/exec` URL. Redeploy the frontend after saving it. A local `.env.local` file only configures your computer.
7. Whenever you edit `Code.gs`, use **Deploy → Manage deployments → Edit → New version → Deploy**. The existing `/exec` URL stays the same when updating that deployment.

The script creates an `Assignments` tab the first time a participant opens the link, and creates the `Responses` tab on the first answer or effort submission. Assignments are made under a lock, so simultaneous visitors get different numbers. The `Assignments` tab includes the readable participant label and a browser assignment ID used to prevent duplicate allocations. The receiver validates event fields and ignores duplicate response IDs.

The `Responses` tab uses readable headers such as **Participant number**, **Participant name**, **Repository size**, **Graph layout**, **Question type**, **Correct?**, **Time taken (seconds)**, and **Effort rating (1–7)**. Each question answer and effort rating is a separate row. If response data already exists from the previous script version, its columns stay in place, the old millisecond times are converted to seconds, and the participant name is added as a new final column.

### Safe collection check

Before recruiting, point Apps Script to a temporary test Sheet and use a test frontend deployment configured with that endpoint. Open `?study=1` to confirm an assignment appears in `Assignments`, then submit a practice run to confirm scored answers and effort ratings appear in `Responses`. Practice answers are not recorded. Once this works, configure the production Apps Script project with your real study Sheet ID and deploy its new version. This avoids test rows consuming participant numbers in the real study. Do not use the live participant link yourself for testing after recruitment starts.

## Configure the frontend

Create `frontend/.env.local` (do not commit it) with:

```dotenv
VITE_STUDY_ENDPOINT=https://script.google.com/macros/s/DEPLOYMENT_ID/exec
VITE_STUDY_CONSENT_URL=
VITE_STUDY_BACKGROUND_URL=
VITE_STUDY_COMMENTS_URL=
```

Restart the frontend after changing environment variables. In production, set `VITE_STUDY_ENDPOINT` in the frontend host's build environment and redeploy; setting it only in local `.env.local` does not configure the deployed site. The deployed study stays unavailable until that endpoint is included in its build. In local development without an endpoint, the page is a preview and does not send or persist responses.

The browser uses a `no-cors` simple request because Apps Script does not provide a browser-readable cross-origin response. A successful browser request means it was sent, but the page cannot inspect the script's JSON acknowledgement. Check the Sheet during setup with a test deployment before recruiting participants.

## Participant link

Share the same public frontend URL with everyone, adding `?study=1` (for example, `https://your-site.example/?study=1`). Apps Script assigns a new participant number on the first visit. The page displays a matching label such as **Participant 001**. Reloading in the same browser reuses its assignment. The counterbalance repeats every 24 participants; numbers above 24 retain unique response IDs and reuse the corresponding layout/order. For manual allocation, `?study=1&p=N` still accepts a specific positive participant number. The study entry is not linked from the regular home page. Automatic assignment does not authenticate or restrict access.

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
