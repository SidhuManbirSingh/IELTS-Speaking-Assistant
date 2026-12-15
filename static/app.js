const MAX_DURATION_SEC = 120;
const WARNING_THRESHOLD_SEC = 105;
const THEME_STORAGE_KEY = "speakcheck_theme";
const API_KEY_STORAGE_KEY = "speakcheck_gemini_api_key";

const TOPICS = [
  "Describe a daily habit that improved your life and how you started it.",
  "Talk about a memorable trip or place you visited and why it stood out.",
  "Should remote work or in-person work be the default? Explain your view.",
  "Describe a skill you want to learn this year and why it matters to you.",
  "Tell a short story about a challenge you overcame at school or work.",
  "What is one piece of technology you could not live without, and why?",
  "Describe your favorite meal to cook or eat and what makes it special.",
  "If you could give one piece of advice to your younger self, what would it be?",
  "Talk about a book, movie, or podcast that changed how you think.",
  "What makes a great leader or teammate in your experience?",
  "Describe how your hometown has changed over the last few years.",
  "Do you prefer mornings or late nights for getting things done? Why?",
  "Talk about a friend or mentor who had a big impact on you.",
  "Explain a hobby you enjoy as if you were introducing it to a beginner.",
  "What is the best purchase you made in the past year and why was it worth it?",
  "Describe an ideal weekend with no chores or obligations.",
  "Should cities invest more in public transit or bike lanes? Share your opinion.",
  "Talk about a mistake that taught you an important lesson.",
  "Describe a tradition or holiday your family celebrates.",
  "If you could live in another country for one year, where would you go and why?",
  "What helps you stay calm and focused during a busy week?",
  "Talk about a time you tried something completely outside your comfort zone.",
  "How has artificial intelligence changed the way people learn or work?",
  "Describe a small kindness from a stranger that you still remember.",
  "What are three qualities you value most in a close friend?",
  "Talk about a goal you achieved that took months of steady effort.",
  "Is it better to specialize deeply in one field or learn a little bit of everything?",
  "Describe a concert, game, or live event you would love to attend.",
  "What is one everyday problem you wish someone would invent a solution for?",
  "Talk about your favorite season of the year and how you spend it.",
  "Describe how you organize your time when you have multiple deadlines.",
  "What makes a neighborhood feel welcoming and safe?",
  "Talk about a subject you struggled with at first but eventually understood.",
  "If you had an extra hour every single day, how would you use it?",
  "Describe a restaurant, café, or park in your city that everyone should visit.",
  "What motivates you most when starting a brand-new project?",
];

const themeToggleBtn = document.getElementById("themeToggleBtn");
const apiKeyToggleBtn = document.getElementById("apiKeyToggleBtn");
const apiKeyDot = document.getElementById("apiKeyDot");
const apiKeyBar = document.getElementById("apiKeyBar");
const apiKeyInput = document.getElementById("apiKeyInput");
const saveApiKeyBtn = document.getElementById("saveApiKeyBtn");
const topicPromptEl = document.getElementById("topicPrompt");
const newTopicBtn = document.getElementById("newTopicBtn");
const liveVideo = document.getElementById("liveVideo");
const recordedVideo = document.getElementById("recordedVideo");
const cameraNotice = document.getElementById("cameraNotice");
const cameraNoticeText = document.getElementById("cameraNoticeText");
const enableCameraBtn = document.getElementById("enableCameraBtn");
const timerPill = document.getElementById("timerPill");
const timerText = document.getElementById("timerText");
const progressFill = document.getElementById("progressFill");
const recordBtn = document.getElementById("recordBtn");
const analyzeSavedBtn = document.getElementById("analyzeSavedBtn");
const statusBox = document.getElementById("statusBox");
const statusSpinner = document.getElementById("statusSpinner");
const statusMessage = document.getElementById("statusMessage");
const resultsSection = document.getElementById("resultsSection");
const mistakesSummaryBadge = document.getElementById("mistakesSummaryBadge");
const mistakesList = document.getElementById("mistakesList");
const transcriptBox = document.getElementById("transcriptBox");

let topicQueue = [];
let currentTopic = "";
let mediaStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let lastRecordedBlob = null;
let lastRecordedMimeType = "video/webm";
let lastObjectUrl = null;
let timerInterval = null;
let recordingStartMs = 0;
let recorderState = "idle"; // "idle" | "recording" | "recorded"
let serverHasApiKey = false;

function formatTime(totalSeconds) {
  const clamped = Math.max(0, Math.min(MAX_DURATION_SEC, totalSeconds));
  const mins = String(Math.floor(clamped / 60)).padStart(2, "0");
  const secs = String(clamped % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function updateThemeButton() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  themeToggleBtn.textContent = current === "dark" ? "☀️ Light" : "🌙 Dark";
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(THEME_STORAGE_KEY, next);
  updateThemeButton();
}

function refillTopicQueue() {
  topicQueue = TOPICS.map((_, index) => index);
  for (let i = topicQueue.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [topicQueue[i], topicQueue[j]] = [topicQueue[j], topicQueue[i]];
  }
}

function pickNextTopic() {
  if (topicQueue.length === 0) {
    refillTopicQueue();
  }
  const idx = topicQueue.pop();
  currentTopic = TOPICS[idx];
  topicPromptEl.textContent = currentTopic;
}

function getEffectiveLocalKey() {
  return (localStorage.getItem(API_KEY_STORAGE_KEY) || "").trim();
}

function hasAnyApiKey() {
  return serverHasApiKey || getEffectiveLocalKey().length > 0;
}

function refreshApiKeyStatusUI() {
  const ready = hasAnyApiKey();
  apiKeyDot.classList.toggle("ready", ready);
}

async function checkServerStatus() {
  try {
    const res = await fetch("/api/status");
    if (res.ok) {
      const data = await res.json();
      serverHasApiKey = Boolean(data.has_api_key);
    }
  } catch {
    serverHasApiKey = false;
  }
  refreshApiKeyStatusUI();
}

async function saveApiKey() {
  const key = apiKeyInput.value.trim();
  if (!key) {
    showStatus("Please paste a valid Gemini API key first.", true);
    return;
  }

  localStorage.setItem(API_KEY_STORAGE_KEY, key);
  try {
    const res = await fetch("/api/save-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: key }),
    });
    if (res.ok) {
      serverHasApiKey = true;
    }
  } catch {
    // Local storage fallback still allows per-request header usage.
  }

  apiKeyInput.value = "";
  apiKeyBar.hidden = true;
  refreshApiKeyStatusUI();
  hideStatus();
}

function showStatus(message, isError = false, loading = false) {
  statusBox.hidden = false;
  statusBox.classList.toggle("error", isError);
  statusSpinner.hidden = !loading;
  statusMessage.textContent = message;
}

function hideStatus() {
  statusBox.hidden = true;
  statusBox.classList.remove("error");
  statusSpinner.hidden = true;
  statusMessage.textContent = "";
}

function setTimerDisplay(elapsedSec) {
  timerText.textContent = `${formatTime(elapsedSec)} / ${formatTime(MAX_DURATION_SEC)}`;
  const pct = Math.min(100, (elapsedSec / MAX_DURATION_SEC) * 100);
  progressFill.style.width = `${pct}%`;
  timerPill.classList.toggle("warning", elapsedSec >= WARNING_THRESHOLD_SEC);
}

function streamIsActive() {
  return (
    mediaStream !== null &&
    mediaStream.getTracks().some((track) => track.readyState === "live")
  );
}

async function initCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    cameraNoticeText.textContent =
      "Camera recording is not supported in this browser. Open http://localhost:8080 in Chrome or Edge.";
    cameraNotice.hidden = false;
    enableCameraBtn.hidden = true;
    return false;
  }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
      audio: true,
    });
    liveVideo.srcObject = mediaStream;
    cameraNotice.hidden = true;
    return true;
  } catch {
    cameraNoticeText.textContent =
      "Camera or microphone permission was denied. Allow access and click Enable Camera.";
    cameraNotice.hidden = false;
    enableCameraBtn.hidden = false;
    return false;
  }
}

function pickSupportedMimeType() {
  const candidates = [
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9,opus",
    "video/webm",
    "video/mp4",
  ];
  if (typeof MediaRecorder === "undefined") {
    return "";
  }
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return "";
}

function createRecorder(stream) {
  const mimeType = pickSupportedMimeType();
  const options = mimeType
    ? { mimeType, videoBitsPerSecond: 600000, audioBitsPerSecond: 64000 }
    : { videoBitsPerSecond: 600000, audioBitsPerSecond: 64000 };

  try {
    return new MediaRecorder(stream, options);
  } catch {
    return mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  }
}

async function startRecording() {
  hideStatus();
  resultsSection.hidden = true;
  analyzeSavedBtn.hidden = true;

  if (!streamIsActive()) {
    const ok = await initCamera();
    if (!ok) {
      return;
    }
  }

  recordedChunks = [];
  lastRecordedBlob = null;
  mediaRecorder = createRecorder(mediaStream);
  lastRecordedMimeType = mediaRecorder.mimeType || "video/webm";

  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      recordedChunks.push(event.data);
    }
  };

  mediaRecorder.onstop = () => {
    clearInterval(timerInterval);
    timerInterval = null;
    timerPill.classList.remove("active");

    lastRecordedBlob = new Blob(recordedChunks, { type: lastRecordedMimeType });
    if (lastObjectUrl) {
      URL.revokeObjectURL(lastObjectUrl);
    }
    lastObjectUrl = URL.createObjectURL(lastRecordedBlob);

    recordedVideo.src = lastObjectUrl;
    liveVideo.hidden = true;
    recordedVideo.hidden = false;

    recorderState = "recorded";
    recordBtn.textContent = "Record Again";
    recordBtn.classList.remove("recording");
    newTopicBtn.disabled = false;

    submitAnalysis();
  };

  mediaRecorder.start(500);
  recordingStartMs = Date.now();
  recorderState = "recording";
  setTimerDisplay(0);
  timerPill.classList.add("active");
  recordBtn.textContent = "Stop Recording";
  recordBtn.classList.add("recording");
  newTopicBtn.disabled = true;

  timerInterval = setInterval(() => {
    const elapsedMs = Date.now() - recordingStartMs;
    const elapsedSec = Math.floor(elapsedMs / 1000);
    setTimerDisplay(elapsedSec);
    if (elapsedMs >= MAX_DURATION_SEC * 1000) {
      stopRecording();
    }
  }, 200);
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
  }
}

async function resetToLivePreview() {
  recordedVideo.pause();
  recordedVideo.hidden = true;
  liveVideo.hidden = false;
  resultsSection.hidden = true;
  analyzeSavedBtn.hidden = true;
  hideStatus();
  setTimerDisplay(0);
  timerPill.classList.remove("active", "warning");
  recorderState = "idle";
  recordBtn.textContent = "Start Recording";
  recordBtn.classList.remove("recording");

  if (!streamIsActive()) {
    await initCamera();
  }
}

function renderResults(data) {
  mistakesList.innerHTML = "";
  const mistakes = Array.isArray(data.mistakes) ? data.mistakes.slice(0, 5) : [];

  if (!data.speech_detected || !data.transcript.trim()) {
    mistakesSummaryBadge.textContent = "No Speech";
    const emptyItem = document.createElement("li");
    emptyItem.className = "empty-state";
    emptyItem.textContent =
      "No clear speech was detected in this recording. Check your microphone and try again.";
    mistakesList.appendChild(emptyItem);
    transcriptBox.textContent = "(No speech detected)";
    resultsSection.hidden = false;
    return;
  }

  mistakesSummaryBadge.textContent =
    mistakes.length === 1 ? "1 Mistake" : `${mistakes.length} Mistakes`;

  if (mistakes.length === 0) {
    const cleanItem = document.createElement("li");
    cleanItem.className = "empty-state";
    cleanItem.textContent =
      "Great job! No significant spoken grammar mistakes were found in this clip.";
    mistakesList.appendChild(cleanItem);
  } else {
    mistakes.forEach((item, index) => {
      const li = document.createElement("li");
      li.className = "mistake-item";

      const top = document.createElement("div");
      top.className = "mistake-top";

      const rank = document.createElement("span");
      rank.className = "mistake-rank";
      rank.textContent = String(index + 1);

      const category = document.createElement("span");
      category.className = "mistake-category";
      category.textContent = item.category || "Grammar";

      top.append(rank, category);

      const orig = document.createElement("div");
      orig.className = "mistake-line mistake-original";
      orig.textContent = `✕ Said: "${item.original || ""}"`;

      const fixed = document.createElement("div");
      fixed.className = "mistake-line mistake-corrected";
      fixed.textContent = `✓ Fix: "${item.corrected || ""}"`;

      const exp = document.createElement("p");
      exp.className = "mistake-explanation";
      exp.textContent = item.explanation || "";

      li.append(top, orig, fixed, exp);
      mistakesList.appendChild(li);
    });
  }

  transcriptBox.textContent = data.transcript;
  resultsSection.hidden = false;
}

async function submitAnalysis() {
  if (!lastRecordedBlob || lastRecordedBlob.size === 0) {
    showStatus("No recorded video available to analyze.", true);
    return;
  }

  if (!hasAnyApiKey()) {
    apiKeyBar.hidden = false;
    analyzeSavedBtn.hidden = false;
    showStatus(
      "Recording saved! Paste your Gemini API key above, then click Analyze Recording.",
      false,
    );
    return;
  }

  analyzeSavedBtn.hidden = true;
  recordBtn.disabled = true;
  showStatus("Transcribing video & checking your top 5 grammar mistakes...", false, true);

  const formData = new FormData();
  const ext = lastRecordedMimeType.includes("mp4") ? "mp4" : "webm";
  formData.append("video", lastRecordedBlob, `recording.${ext}`);
  formData.append("topic", currentTopic);

  const headers = {};
  const localKey = getEffectiveLocalKey();
  if (localKey) {
    headers["X-Gemini-Api-Key"] = localKey;
  }

  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers,
      body: formData,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload.detail || "Failed to analyze recording.");
    }
    hideStatus();
    renderResults(payload);
  } catch (err) {
    analyzeSavedBtn.hidden = false;
    showStatus(err.message || "Analysis failed.", true);
    if (String(err.message || "").toLowerCase().includes("api key")) {
      apiKeyBar.hidden = false;
    }
  } finally {
    recordBtn.disabled = false;
  }
}

themeToggleBtn.addEventListener("click", toggleTheme);

apiKeyToggleBtn.addEventListener("click", () => {
  apiKeyBar.hidden = !apiKeyBar.hidden;
  if (!apiKeyBar.hidden) {
    apiKeyInput.focus();
  }
});

saveApiKeyBtn.addEventListener("click", saveApiKey);
apiKeyInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    saveApiKey();
  }
});

newTopicBtn.addEventListener("click", pickNextTopic);
enableCameraBtn.addEventListener("click", initCamera);
analyzeSavedBtn.addEventListener("click", submitAnalysis);

recordBtn.addEventListener("click", () => {
  if (recorderState === "idle") {
    startRecording();
  } else if (recorderState === "recording") {
    stopRecording();
  } else {
    resetToLivePreview();
  }
});

updateThemeButton();
pickNextTopic();
setTimerDisplay(0);
checkServerStatus();
initCamera();
