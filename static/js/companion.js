
let cameraStream = null;
let photoData = null;
let photoAnalysis = "";
let conversationHistory = [];

let speechRecognition = null;
let isListening = false;
let recognitionStarting = false;
let automaticCompanionEnabled = false;
let moodCheckinAwaitingResponse = false;

const automaticStartButton = document.getElementById("enable-auto-companion-btn");
const automaticStopButton = document.getElementById("stop-auto-companion-btn");
const automaticStatus = document.getElementById("automatic-companion-status");
const automaticConsentKey = `seniorcare:auto-companion:${document.body.dataset.seniorId || "senior"}`;

const video = document.getElementById("camera-video");
const canvas = document.getElementById("camera-canvas");
const preview = document.getElementById("photo-preview");

const startButton = document.getElementById("start-camera-btn");
const captureButton = document.getElementById("capture-photo-btn");
const stopButton = document.getElementById("stop-camera-btn");
const analyzeButton = document.getElementById("analyze-photo-btn");

const result = document.getElementById("analysis-result");
const chatInput = document.getElementById("chat-input");
const chatMessages = document.getElementById("chat-messages");


async function startVoiceInput() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        updateVoiceStatus("Voice recognition is unavailable. Please use Chrome or Edge.");
        automaticCompanionEnabled = false;
        localStorage.removeItem(automaticConsentKey);
        updateAutomaticControls(false, "Voice recognition is unavailable. You can still type messages.");
        return;
    }
    if (isListening || recognitionStarting) return;

    try {
        updateVoiceStatus("Listening for your message...");
        recognitionStarting = true;
        let receivedSpeech = false;
        speechRecognition = new SpeechRecognition();
        speechRecognition.lang = "en-IN";
        speechRecognition.continuous = false;
        speechRecognition.interimResults = false;
        speechRecognition.maxAlternatives = 1;

        speechRecognition.onstart = function () {
            isListening = true;
            recognitionStarting = false;
            updateVoiceStatus("Listening. Speak when you are ready.");
        };
        speechRecognition.onresult = function (event) {
            receivedSpeech = true;
            const transcript = event.results[0][0].transcript.trim();
            if (transcript && chatInput) {
                handleRecognizedSpeech(transcript);
            }
        };
        speechRecognition.onerror = function (event) {
            console.error("Speech recognition error:", event.error);
            recognitionStarting = false;
            updateVoiceStatus(event.error === "not-allowed" || event.error === "service-not-allowed"
                ? "Microphone permission was denied. Enable it in your browser to continue."
                : "Microphone listening stopped. Please try again.");
            if (event.error === "not-allowed" || event.error === "service-not-allowed") {
                automaticCompanionEnabled = false;
                localStorage.removeItem(automaticConsentKey);
                updateAutomaticControls(false, "Automatic listening is off because microphone access is unavailable.");
            }
        };
        speechRecognition.onend = function () {
            isListening = false;
            recognitionStarting = false;
            if (automaticCompanionEnabled && !receivedSpeech) {
                window.setTimeout(startVoiceInput, 800);
            }
        };
        speechRecognition.start();
    } catch (error) {
        console.error("Microphone error:", error);
        isListening = false;
        recognitionStarting = false;
        updateVoiceStatus("Unable to start microphone listening. Check browser permission.");
    }
}

// ==========================================
// VOICE CONTROLS
// ==========================================

function createVoiceControls() {
    if (!chatInput || document.getElementById("senior-mic-btn")) {
        return;
    }

    const micButton = document.createElement("button");
    micButton.type = "button";
    micButton.id = "senior-mic-btn";
    micButton.textContent = "🎤";
    micButton.title = "Speak your message";

    const stopVoiceButton = document.createElement("button");
    stopVoiceButton.type = "button";
    stopVoiceButton.id = "senior-stop-voice-btn";
    stopVoiceButton.textContent = "🔇 Stop Speaking";

    const status = document.createElement("p");
    status.id = "senior-voice-status";
    status.textContent = "🎤 Voice assistant ready.";
    status.setAttribute("aria-live", "polite");

    chatInput.insertAdjacentElement("afterend", micButton);
    micButton.insertAdjacentElement("afterend", stopVoiceButton);
    stopVoiceButton.insertAdjacentElement("afterend", status);

    micButton.addEventListener("click", startVoiceInput);
    stopVoiceButton.addEventListener("click", stopSpeaking);
}

function updateVoiceStatus(message) {
    const status = document.getElementById("senior-voice-status");

    if (status) {
        status.textContent = message;
    }
}


// ==========================================
// TEXT TO SPEECH
// ==========================================

function speakAIReply(message) {
    if (!("speechSynthesis" in window) || !message) {
        if (automaticCompanionEnabled) window.setTimeout(startVoiceInput, 300);
        return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.lang = "en-IN";
    utterance.rate = 0.95;
    utterance.pitch = 1;
    utterance.onstart = function () {
        updateVoiceStatus("SeniorCare AI is speaking...");
    };
    utterance.onend = function () {
        updateVoiceStatus("AI finished speaking. Listening again...");
        if (automaticCompanionEnabled) window.setTimeout(startVoiceInput, 500);
    };
    utterance.onerror = function () {
        updateVoiceStatus("Voice playback is unavailable.");
        if (automaticCompanionEnabled) window.setTimeout(startVoiceInput, 500);
    };
    window.speechSynthesis.speak(utterance);
}

function stopSpeaking() {
    if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
    }

    updateVoiceStatus("🔇 Voice playback stopped.");
}


// ==========================================
// SPEECH TO TEXT
// ==========================================


function detectSpokenMood(transcript) {
    const text = transcript.toLowerCase().replace(/[?']/g, " ").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
    if (/\b(not|never|dont|do not|isnt|arent)\s+(feeling\s+)?(very\s+)?(happy|sad|lonely|okay|ok)\b/.test(text)) {
        return null;
    }
    if (/\b(very happy|really happy|extremely happy)\b/.test(text)) return "Very Happy";
    if (/\blonely\b/.test(text)) return "Lonely";
    if (/\bsad\b/.test(text)) return "Sad";
    if (/\b(okay|ok|alright)\b/.test(text)) return "Okay";
    if (/\bhappy\b/.test(text)) return "Happy";
    return null;
}

async function handleRecognizedSpeech(transcript) {
    if (automaticCompanionEnabled && moodCheckinAwaitingResponse) {
        const mood = detectSpokenMood(transcript);
        if (!mood) {
            updateVoiceStatus("Please say one check-in option: Very Happy, Happy, Okay, Sad, or Lonely.");
            speakAIReply("For your daily check-in, please say one of these options: Very Happy, Happy, Okay, Sad, or Lonely.");
            return;
        }
        moodCheckinAwaitingResponse = false;
        updateVoiceStatus("Saving your spoken mood check-in...");
        chatInput.value = transcript;
        await sendPhotoMessage(true, mood);
        return;
    }

    chatInput.value = transcript;
    updateVoiceStatus("I heard you. Sending your message...");
    await sendPhotoMessage(true);
}

async function sendPhotoMessage(voiceInput = false, checkinMood = null) {
    const message = chatInput.value.trim();
    const automaticRequest = automaticCompanionEnabled;
    if (!message) return;

    if (checkinMood) {
        try {
            const checkinResponse = await fetch("/api/checkin", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    mood: checkinMood,
                    note: "",
                    source: "voice_companion"
                })
            });
            const checkinData = await checkinResponse.json();
            if (!checkinResponse.ok || checkinData.status !== "success") {
                throw new Error(checkinData.message || "Check-in could not be saved.");
            }
            updateVoiceStatus(`Your spoken check-in was saved as ${checkinMood}.`);
            if (typeof loadHistory === "function") await loadHistory();
        } catch (error) {
            console.error("Spoken mood check-in error:", error);
            updateVoiceStatus("I heard your mood, but could not save the check-in.");
        }
    }

    addChatMessage(message, "user");
    chatInput.value = "";

    const previousHistory = [...conversationHistory];

    conversationHistory.push({
        role: "user",
        content: message
    });

    const loading = document.createElement("div");

    loading.className = "bot-message";
    loading.textContent = "Thinking... 😊";

    chatMessages.appendChild(loading);

    try {
        const response = await fetch("/api/photo-chat", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                message: message,
                history: previousHistory,
                photo_analysis: photoAnalysis,
                voice_input: voiceInput === true
            })
        });

        const data = await response.json();

        if (!response.ok || data.status !== "success") {
            throw new Error(data.message || "Please try again.");
        }

        loading.textContent = data.reply;

        conversationHistory.push({
            role: "assistant",
            content: data.reply
        });

        if (!automaticRequest || automaticCompanionEnabled) speakAIReply(data.reply);

    } catch (error) {
        console.error("Chat error:", error);

        loading.textContent =
            error.message || "Sorry, I could not connect. Please try again.";
        if (automaticRequest && automaticCompanionEnabled) {
            window.setTimeout(startVoiceInput, 1200);
        }

    } finally {
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }
}



// ==========================================
// DISPLAY CHAT MESSAGES
// ==========================================

function addChatMessage(message, sender) {
    const bubble = document.createElement("div");

    bubble.className = sender === "user"
        ? "user-message"
        : "bot-message";

    bubble.textContent = message;

    chatMessages.appendChild(bubble);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}


// ==========================================
// OPEN LIVE CAMERA
// ==========================================

async function openCamera() {
    try {
        closeCamera();
        photoData = null;
        photoAnalysis = "";
        conversationHistory = [];
        preview.hidden = true;
        if (analyzeButton) analyzeButton.disabled = true;
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Camera access is not supported by this browser.");
        }
        cameraStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "user" }, audio: false
        });
        video.srcObject = cameraStream;
        await video.play();
        video.hidden = false;
        if (captureButton) captureButton.disabled = false;
        if (stopButton) stopButton.disabled = false;
        result.textContent = "Camera is ready.";
        return true;
    } catch (error) {
        console.error(error);
        result.textContent = error.message || "Could not open camera. Allow camera access and try again.";
        return false;
    }
}

// ==========================================
// CLOSE CAMERA
// ==========================================

function closeCamera() {
    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }

    if (video) {
        video.srcObject = null;
        video.hidden = true;
    }

    if (captureButton) captureButton.disabled = true;
    if (stopButton) stopButton.disabled = true;
}


// ==========================================
// CAPTURE PHOTO AND AUTOMATICALLY ANALYZE
// ==========================================

async function capturePhoto(automaticFlow = false) {
    if (automaticFlow && !automaticCompanionEnabled) return;
    if (!cameraStream || !video.videoWidth) {
        result.textContent = "The camera is not ready.";
        return;
    }
    if (captureButton) captureButton.disabled = true;
    try {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
        photoData = canvas.toDataURL("image/jpeg", 0.85);
        const blob = await (await fetch(photoData)).blob();
        if (!blob || blob.size > 5 * 1024 * 1024) {
            throw new Error("The captured photo is too large. Please try again.");
        }
        preview.src = photoData;
        preview.hidden = false;
        closeCamera();
        conversationHistory = [];
        photoAnalysis = "";
        result.textContent = "Photo captured. AI is analyzing it now...";
        await analyzePhoto(automaticFlow);
    } catch (error) {
        console.error(error);
        result.textContent = error.message;
        if (automaticCompanionEnabled) {
            automaticCompanionEnabled = false;
            localStorage.removeItem(automaticConsentKey);
            updateAutomaticControls(false, "Automatic photo capture failed. Try enabling the companion again.");
        }
    }
}

// ==========================================
// AUTOMATIC FACE ANALYSIS
// ==========================================

async function analyzePhoto(automaticFlow = false) {
    if (!photoData) {
        result.textContent = "No photo is available to analyze.";
        return;
    }
    if (analyzeButton) {
        analyzeButton.disabled = true;
        analyzeButton.textContent = "Analyzing...";
    }
    if (captureButton) captureButton.disabled = true;
    result.textContent = "AI is analyzing the photo. Please wait...";
    try {
        const blob = await (await fetch(photoData)).blob();
        const formData = new FormData();
        formData.append("photo", blob, "camera-photo.jpg");
        const response = await fetch("/api/analyze-photo", { method: "POST", body: formData });
        const data = await response.json();
        if (!response.ok || data.status !== "success") {
            throw new Error(data.message || "Photo analysis failed.");
        }
        photoAnalysis = data.analysis;
        result.textContent = photoAnalysis;
        if (automaticFlow && !automaticCompanionEnabled) return;
        addChatMessage(photoAnalysis, "bot");
        conversationHistory.push({ role: "assistant", content: photoAnalysis });
        if (automaticFlow) {
            moodCheckinAwaitingResponse = true;
            const moodPrompt = "For your daily check-in, say one option: Very Happy, Happy, Okay, Sad, or Lonely. I will save the mood you say.";
            addChatMessage(moodPrompt, "bot");
            conversationHistory.push({ role: "assistant", content: moodPrompt });
            speakAIReply(photoAnalysis + " " + moodPrompt);
        } else {
            speakAIReply(photoAnalysis);
        }
    } catch (error) {
        console.error("Analysis error:", error);
        result.textContent = "Photo analysis failed: " + error.message;
        if (!automaticFlow || automaticCompanionEnabled) {
            addChatMessage("I couldn't analyze the photo, but I'm here with you. How are you feeling today?", "bot");
        }
        if (automaticFlow && automaticCompanionEnabled) {
            moodCheckinAwaitingResponse = true;
            const fallbackPrompt = "For your daily check-in, say one option: Very Happy, Happy, Okay, Sad, or Lonely. I will save the mood you say.";
            addChatMessage(fallbackPrompt, "bot");
            speakAIReply("I couldn't analyze the photo, but I'm here with you. " + fallbackPrompt);
        }
    } finally {
        if (analyzeButton) {
            analyzeButton.disabled = false;
            analyzeButton.textContent = "Analyze Photo";
        }
        if (captureButton) captureButton.disabled = true;
    }
}

// ==========================================
// EMOJI PICKER
// ==========================================

function addEmoji(emoji) {
    chatInput.value += emoji;
    chatInput.focus();
}


// ==========================================
// ENTER TO SEND
// ==========================================

if (chatInput) {
    chatInput.addEventListener("keydown", function(event) {
        if (event.key === "Enter") {
            event.preventDefault();
            sendPhotoMessage();
        }
    });
}


function updateAutomaticControls(enabled, message) {
    if (automaticStartButton) automaticStartButton.hidden = enabled;
    if (automaticStopButton) automaticStopButton.hidden = !enabled;
    if (automaticStatus && message) automaticStatus.textContent = message;
}

async function startAutomaticCompanion(saveConsent = true) {
    if (automaticCompanionEnabled) return;
    automaticCompanionEnabled = true;
    updateAutomaticControls(true, "Requesting camera and microphone permission...");
    if (saveConsent) localStorage.setItem(automaticConsentKey, "enabled");
    try {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Camera and microphone access are not supported by this browser.");
        }
        const micPermission = await navigator.mediaDevices.getUserMedia({ audio: true });
        micPermission.getTracks().forEach(track => track.stop());
        if (!automaticCompanionEnabled) return;
        const cameraOpened = await openCamera();
        if (!cameraOpened) throw new Error("Camera access was not granted.");
        if (!automaticCompanionEnabled) {
            closeCamera();
            return;
        }
        updateAutomaticControls(true, "Taking one photo for AI analysis...");
        await new Promise(resolve => window.setTimeout(resolve, 900));
        if (!automaticCompanionEnabled) return;
        await capturePhoto(true);
    } catch (error) {
        console.error("Automatic companion could not start:", error);
        automaticCompanionEnabled = false;
        localStorage.removeItem(automaticConsentKey);
        closeCamera();
        updateAutomaticControls(false, error.message || "Check camera and microphone permissions.");
    }
}

function stopAutomaticCompanion() {
    automaticCompanionEnabled = false;
    localStorage.removeItem(automaticConsentKey);
    if (speechRecognition && (isListening || recognitionStarting)) speechRecognition.stop();
    stopSpeaking();
    closeCamera();
    updateAutomaticControls(false, "Automatic camera and microphone use is off.");
}

// ==========================================
// CAMERA BUTTONS
// ==========================================


if (startButton) {
    startButton.addEventListener("click", openCamera);
}

if (captureButton) {
    captureButton.addEventListener("click", capturePhoto);
}

if (stopButton) {
    stopButton.addEventListener("click", closeCamera);
}

if (analyzeButton) {
    analyzeButton.addEventListener("click", analyzePhoto);
}
if (automaticStartButton) {
    automaticStartButton.addEventListener("click", () => startAutomaticCompanion(true));
}
if (automaticStopButton) {
    automaticStopButton.addEventListener("click", stopAutomaticCompanion);
}

// ==========================================
// STOP CAMERA AND VOICE WHEN LEAVING
// ==========================================

window.addEventListener("pagehide", function() {
    closeCamera();
    stopSpeaking();

    if (speechRecognition && isListening) {
        speechRecognition.stop();
    }
});


// ==========================================
// INITIALIZE VOICE CONTROLS
// ==========================================

createVoiceControls();

if (localStorage.getItem(automaticConsentKey) === "enabled") {
    updateAutomaticControls(true, "Starting your automatic companion...");
    window.setTimeout(() => startAutomaticCompanion(false), 400);
}

// ==========================================
// MAKE FUNCTIONS AVAILABLE TO HTML
// ==========================================

window.openCamera = openCamera;
window.closeCamera = closeCamera;
window.capturePhoto = capturePhoto;
window.analyzePhoto = analyzePhoto;
window.sendPhotoMessage = sendPhotoMessage;
window.startVoiceInput = startVoiceInput;
window.startAutomaticCompanion = startAutomaticCompanion;
window.stopAutomaticCompanion = stopAutomaticCompanion;
window.addEmoji = addEmoji;

async function recordVoiceAsWav(durationMs = 4000) {
    const stream = await navigator.mediaDevices.getUserMedia({
        audio: true
    });

    try {
        const recorder = new MediaRecorder(stream);
        const chunks = [];

        recorder.ondataavailable = event => {
            if (event.data.size > 0) {
                chunks.push(event.data);
            }
        };

        const recording = new Promise((resolve, reject) => {
            recorder.onstop = () => {
                resolve(new Blob(chunks, {
                    type: recorder.mimeType
                }));
            };

            recorder.onerror = () => {
                reject(new Error("Audio recording failed."));
            };
        });

        recorder.start();

        await new Promise(resolve => setTimeout(resolve, durationMs));

        recorder.stop();

        const audioBlob = await recording;

        const audioContext = new AudioContext({
            sampleRate: 16000
        });

        try {
            const audioBuffer = await audioContext.decodeAudioData(
                await audioBlob.arrayBuffer()
            );

            const offlineContext = new OfflineAudioContext(
                1,
                Math.ceil(audioBuffer.duration * 16000),
                16000
            );

            const source = offlineContext.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(offlineContext.destination);
            source.start();

            const rendered = await offlineContext.startRendering();
            const samples = rendered.getChannelData(0);

            const wavBuffer = new ArrayBuffer(44 + samples.length * 2);
            const view = new DataView(wavBuffer);

            function writeText(offset, value) {
                for (let i = 0; i < value.length; i++) {
                    view.setUint8(offset + i, value.charCodeAt(i));
                }
            }

            writeText(0, "RIFF");
            view.setUint32(4, 36 + samples.length * 2, true);
            writeText(8, "WAVE");
            writeText(12, "fmt ");
            view.setUint32(16, 16, true);
            view.setUint16(20, 1, true);
            view.setUint16(22, 1, true);
            view.setUint32(24, 16000, true);
            view.setUint32(28, 32000, true);
            view.setUint16(32, 2, true);
            view.setUint16(34, 16, true);
            writeText(36, "data");
            view.setUint32(40, samples.length * 2, true);

            let offset = 44;

            for (let i = 0; i < samples.length; i++) {
                const sample = Math.max(-1, Math.min(1, samples[i]));
                view.setInt16(
                    offset,
                    sample < 0 ? sample * 32768 : sample * 32767,
                    true
                );
                offset += 2;
            }

            return new Blob([wavBuffer], {
                type: "audio/wav"
            });
        } finally {
            await audioContext.close();
        }
    } finally {
        stream.getTracks().forEach(track => track.stop());
    }
}

async function verifySeniorVoice() {
    try {
        updateVoiceStatus("🎤 Recording voice for verification...");

        const audioBlob = await recordVoiceAsWav(4000);

        const formData = new FormData();
        formData.append("audio", audioBlob, "senior-voice.wav");

        updateVoiceStatus("🔐 Verifying your voice...");

        const response = await fetch("/api/voice/verify", {
            method: "POST",
            body: formData
        });

        const result = await response.json();

        if (!response.ok || !result.verified) {
            updateVoiceStatus(
                result.message || "Voice verification failed."
            );
            return false;
        }

        updateVoiceStatus("✅ Voice verified successfully.");
        return true;

    } catch (error) {
        console.error("Senior voice verification error:", error);
        updateVoiceStatus(
            "Voice verification could not be completed. Please try again."
        );
        return false;
    }
}

