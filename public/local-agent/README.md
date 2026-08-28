# Worldwide YouTube Creator Discovery Engine - Standalone Local Agent

This package allows your local physical computer (Windows / macOS / Linux) to act as a **Real Local Browser Scraper Worker** for your hosted YouTube Creator Discovery Engine.

---

## 🚀 Quick Setup Instructions (Windows PC / CMD / PowerShell)

### Step 1: Extract Package
Unzip the downloaded `youtube-local-agent.zip` into any folder on your computer (e.g. `C:\youtube-local-agent`).

### Step 2: Open Command Prompt or PowerShell in the Folder
Open CMD or Terminal in that folder and run:
```bash
npm install
```
*This installs Puppeteer for launching REAL Chrome browser automation windows.*

### Step 3: Run the Local Agent
```bash
node local_agent.js
```

Or customize with parameters:
```bash
node local_agent.js --server=YOUR_HOSTED_APP_URL --workers=8 --mode=live
```

---

## ⚙️ Parameters & Features

- **`--server=<URL>`**: Target hosted web app server address.
- **`--workers=<COUNT>`**: Number of parallel local browser worker instances (default: 8).
- **`--mode=live`**: Launches REAL, visible Chrome browser windows so you can see live scraping in action.
- **`--mode=headless`**: Runs browser scraping silently in the background.

---

## 🟢 Connection Verification

When you run `node local_agent.js`:
1. The agent connects to your hosted server.
2. Registers worker instances with unique IDs.
3. Sends heartbeats every 3 seconds.
4. Your hosted web dashboard will immediately display:
   **🟢 LOCAL WORKER CONNECTED**
   along with active worker count, heartbeat status, and live task progress!
