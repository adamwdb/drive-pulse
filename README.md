# ⚡ Drive Pulse

**Drive Pulse** is a local security audit and health dashboard for your Google Drive. It analyzes your file metadata in seconds—identifying security risks, public exposures, stale files, and orphaned assets—while keeping everything private on your own machine.

---

## 🚀 Features

- **Dual Health Scoring:** Separate **My Drive Health** and **Shared Asset Health** gauges (with a **My Drive / Shared** ownership toggle) that measure the percentage of files that are private, internal-only, or explicitly acknowledged.
- **Security Audit Explorer:** A dedicated page (`/audit`) to search and filter your files by name, severity (`All`, `Critical`, `High`, `Medium`, `Low`, `Safe`), and ownership (`My Drive` / `Shared`).
- **Severity Classification:**
  - 🔥 **Critical:** Publicly shared with full **Editor** access.
  - 🌍 **High:** Publicly shared with **View-only** access.
  - 🔑 **Medium:** Shared with email addresses outside your trusted domain.
  - ⏳ **Low:** Shared assets that haven't been modified in over 6 months.
  - ⚠️ **Unorganized:** Orphaned files with no parent folder (flagged with an **Unorganized** badge in the Audit Explorer).
- **Risk Acknowledgment:** Verify known public or external files you own and mark them as safe to improve your local **My Drive Health** score.
- **Storage & Stale Data Analysis:** Visual distribution of your Drive payload by file type (**Videos**, **Images**, **Documents**, and **Others**), plus stale data tracking (files >100 MB untouched for over 2 years).
- **Session Visibility & Themes:** Active session indicator showing the signed-in Google account, plus Light and Dark modes on the main dashboard.

---

## 🛠️ Local Setup & Installation

### 1. Prerequisites
- **Python 3.11+** (as specified in `pyproject.toml` and `.python-version`)
- **[uv](https://github.com/astral-sh/uv)** (Recommended for dependency management)
- A **Google Cloud Project** with the Google Drive API enabled.

### 2. Google API Configuration
To connect to your Drive, you need to create your own OAuth credentials:
1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project named `Drive-Pulse`.
3. Go to **APIs & Services > Library**, search for **Google Drive API**, and click **Enable**.
4. Configure the **OAuth Consent Screen** (**Google Auth Platform > Audience** or **APIs & Services > OAuth consent screen**):
   - Set User Type to **External**.
   - Add your own Gmail address under **Test Users** (required while in Testing mode).
5. Create **OAuth Client Credentials** (**Google Auth Platform > Clients** or **APIs & Services > Credentials**):
   - Click `+ Create Credentials` > `OAuth client ID`.
   - Select Application type: **`Desktop app`** *(important: do **not** choose `Web application`, or Google will reject sign-in with `Error 400: redirect_uri_mismatch`)*.
6. Download the JSON file, rename it to **`credentials.json`**, and place it in the project root folder.
   - *Sanity check:* the downloaded file should start with `{"installed": ...}` (not `{"web": ...}`).

### 3. Installation
```bash
# Clone the repository
git clone https://github.com/adamwdb/drive-pulse.git
cd drive-pulse

# Sync dependencies and create virtual environment using uv
uv sync
```

### 4. Running the App
Run from the project root directory (the FastAPI app lives in `src/main.py`):
```bash
# Start the FastAPI server
uv run uvicorn src.main:app --reload
```
Once started, visit **http://localhost:8000** in your browser.

---

## 🧭 How to Use

1. **Initial Sync:** Click the **Sync** button in the top bar. A browser tab will open for Google Authentication.
   - If Google shows *"Google hasn't verified this app"* (normal for your own personal GCP project), click **Continue** (or **Advanced > Go to Drive Pulse (unsafe)**) rather than *Back to safety*.
   - Once granted, Drive Pulse crawls your metadata (file contents are never downloaded) and updates the **Last synced** timestamp in the header.
2. **Dashboard Review:** Check your **My Drive Health** (and **Shared Asset Health** via the **My Drive / Shared** toggle). If it's low, review the **Priority Risk Items** table below or click any risk card to jump directly into a filtered Audit Explorer view.
3. **Acknowledgment:**
   - You can mark files you own as safe by clicking the **Safe** / **Mark Safe** button.
   - Once marked safe, the file is hidden from your main dashboard's priority risk list to help you focus on remaining risks.
   - You can view and un-acknowledge files anytime in the **Audit Explorer**.
   - *Note:* Acknowledgment only works for **My Drive** files because you have direct control over their permissions. Shared files are informational only.
4. **Detailed Search:** Click **Audit Explorer** in the top nav (or **Open Audit Explorer**) to search through your entire file list and filter by specific risk levels.

---

## ❓ Troubleshooting

### `Error 400: redirect_uri_mismatch`
This means `credentials.json` was created as a **Web application** client instead of a **Desktop app** client. Create a new **Desktop app** OAuth client in Google Cloud Console, replace `credentials.json` (it should begin with `{"installed": ...}`), delete `token.json` if present, and click **Sync** again.

### Sign-in Window Closed Mid-Flow
If you clicked **Back to safety** or closed the Google sign-in tab without completing authorization, simply click **Sync** again — Drive Pulse automatically cancels the previous pending sign-in window and opens a fresh one (or times out automatically after 90 seconds).

### Token Expired or Authentication Error
If you see an error banner or authentication failure:
1. Delete `token.json` in the project root (or let Drive Pulse clear stale tokens on the next sync).
2. Click **Sync** to trigger a fresh Google login.
*Tip: If your token expires every 7 days, go to your Google Cloud Console and set your App Status to "In Production" instead of "Testing".*

---

## 🔒 Privacy & Security
- **Local Database:** All file metadata is stored in a local SQLite file (`drive_health.db`).
- **Private Sessions:** Your `token.json` and `credentials.json` are excluded from Git to prevent accidental exposure.
- **Read-Only:** The app uses the `drive.metadata.readonly` scope. It cannot delete or modify your actual Google Drive files.

---

## 📄 License
This project is open-source and available under the [MIT License](LICENSE).
