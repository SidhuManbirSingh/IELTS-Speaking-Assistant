# SpeakCheck — 2-Minute Video Speaking & Grammar Coach

A minimal web app that gives you a speaking topic, records up to **2 minutes (`02:00`)** of webcam video + audio, transcribes what you said verbatim, and extracts your **5 biggest spoken grammar mistakes** using Gemini (`gemini-4-hydrogen`).

## Run with Docker

The `speakcheck` container is built in Docker Engine and can be started or stopped anytime:

```powershell
docker start speakcheck
```

Or rebuild/run with Docker Compose from `E:\video-grammar-coach`:

```powershell
cd E:\video-grammar-coach
docker compose up -d --build
```

Then open **http://localhost:8080** in your browser.

## Run Locally (Python)

1. Open a terminal in this folder:
   ```powershell
   cd E:\video-grammar-coach
   ```
2. Start the server:
   ```powershell
   python app.py
   ```
3. Open **http://localhost:8080** in your browser.
4. Click **API Key** in the top right (or create a `.env` file from `.env.example`) to save your Gemini API key.
