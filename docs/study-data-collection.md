# Study data collection setup

The study page sends one row-shaped event for each scored answer and each effort rating. It does not send names, email addresses, IP addresses, or consent-form answers. The shared study link asks Apps Script to allocate each browser a participant number for its counterbalance assignment. The number is kept in local storage so reloading the link in the same browser does not assign a second number.

## Configure the Google Sheet receiver

1. Create a Google Sheet for this study.
2. From the Sheet, open **Extensions → Apps Script** and replace the starter code with [`backend/study/Code.gs`](../backend/study/Code.gs).
3. In Apps Script, open **Project Settings → Script Properties** and add:
   - `STUDY_SPREADSHEET_ID`: the ID between `/d/` and `/edit` in the Sheet URL.
   - `STUDY_SHEET_NAME`: `Responses` (optional; this is the default).
   - `STUDY_ASSIGNMENTS_SHEET_NAME`: `Assignments` (optional; this is the default).
4. Deploy as a **Web app**, executing as your account and accessible to **Anyone** so participants do not need to sign in.
5. Copy the deployed URL ending in `/exec`.
6. Whenever `Code.gs` changes, update the existing deployment to the new script version.

The web app creates an `Assignments` tab and allocates numbers under a lock, preventing two simultaneous first-time visits from getting the same number. The web app URL is public to anyone who receives it; it is an ingestion endpoint, not participant access control. Keep the Sheet private. The receiver validates event fields and ignores duplicate response event IDs.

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

Share the same public frontend URL with everyone, adding `?study=1` (for example, `https://your-site.example/?study=1`). Apps Script assigns a new participant number on the first visit. Reloading in the same browser reuses its assignment. The counterbalance repeats every 24 participants; numbers above 24 retain unique response IDs and reuse the corresponding layout/order. For manual allocation, `?study=1&p=N` still accepts a specific positive participant number. The study entry is not linked from the regular home page. Automatic assignment does not authenticate or restrict access.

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
