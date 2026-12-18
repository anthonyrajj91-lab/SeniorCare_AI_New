
let cameraStream = null;
let photoData = null;
let photoAnalysis = "";
let detectedEmotion = "UNKNOWN";
let conversationHistory = [];

let speechRecognition = null;
let isListening = false;
let recognitionStarting = false;
let transcriptionFallbackEnabled = false;
let transcriptionFallbackRecording = false;
let transcriptionFailureCount = 0;
let automaticCompanionEnabled = false;
let moodCheckinAwaitingResponse = false;
const companionLanguage = document.getElementById("companion-language");
if (companionLanguage) {
    const languageLabels = { en: "English", kn: "Kannada", hi: "Hindi" };
    Array.from(companionLanguage.options).forEach(option => {
        option.textContent = languageLabels[option.value] || option.textContent;
    });
    const savedLanguage = localStorage.getItem("seniorcare:companion-language");
    if (["en", "hi", "kn"].includes(savedLanguage)) companionLanguage.value = savedLanguage;
    companionLanguage.addEventListener("change", () => {
        localStorage.setItem("seniorcare:companion-language", companionLanguage.value);
        updateVoiceStatus("Conversation language updated.");
    });
}

function getCompanionLanguage() {
    return companionLanguage?.value || "en";
}

function getSpeechLocale() {
    return { en: "en-IN", hi: "hi-IN", kn: "kn-IN" }[getCompanionLanguage()] || "en-IN";
}

function getMoodPromptLegacy() {
    const prompts = {
        en: "For your daily check-in, say one option: Very Happy, Happy, Okay, Sad, or Lonely. I will save the mood you say.",
        hi: "आज की भावनात्मक जाँच के लिए कहें: बहुत खुश, खुश, ठीक, दुखी, या अकेला। मैं आपका जवाब सहेज लूँगा।",
        kn: "ಇಂದಿನ ಭಾವನೆ ಪರಿಶೀಲನೆಗೆ ಹೇಳಿ: ತುಂಬಾ ಸಂತೋಷ, ಸಂತೋಷ, ಪರವಾಗಿಲ್ಲ, ದುಃಖ, ಅಥವಾ ಒಂಟಿತನ. ನೀವು ಹೇಳಿದ ಭಾವನೆಯನ್ನು ಉಳಿಸುತ್ತೇನೆ."
    };
    return prompts[getCompanionLanguage()] || prompts.en;
}

async function getMoodPrompt() {
    const languageNames = { en: "English", hi: "Hindi", kn: "Kannada" };
    const language = getCompanionLanguage();
    try {
        const response = await fetch("/api/photo-chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                message: `Please give me a short daily mood check-in prompt in ${languageNames[language] || "English"}. Ask me to say one of these moods, translating the choices: Very Happy, Happy, Okay, Sad, or Lonely. Say you will save my answer. Ask no other question.`,
                history: [], language, emotion: detectedEmotion
            })
        });
        const data = await readPhotoApiResponse(response, "The multilingual check-in");
        return data.reply;
    } catch (error) {
        console.error("Localized mood prompt:", error);
        return "For your daily check-in, please say: Very Happy, Happy, Okay, Sad, or Lonely.";
    }
}

async function getCompanionOpening() {
    const languageNames = { en: "English", hi: "Hindi", kn: "Kannada" };
    const language = getCompanionLanguage();
    const response = await fetch("/api/photo-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            message: `Greet me warmly in ${languageNames[language] || "English"} and ask how my day is going. Do not claim to know how I feel from my face.`,
            history: [], photo_analysis: photoAnalysis, emotion: detectedEmotion, language
        })
    });
    const data = await readPhotoApiResponse(response, "The companion conversation");
    return data.reply;
}

const automaticStartButton = document.getElementById("enable-auto-companion-btn");
const automaticStopButton = document.getElementById("stop-auto-companion-btn");
const automaticStatus = document.getElementById("automatic-companion-status");
const removeSharedPhotoButton = document.getElementById("remove-shared-photo-btn");
const sharedPhotoDeleteStatus = document.getElementById("shared-photo-delete-status");
const automaticConsentKey = `seniorcare:auto-companion:v2:${document.body.dataset.seniorId || "senior"}`;
localStorage.removeItem(`seniorcare:auto-companion:${document.body.dataset.seniorId || "senior"}`);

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
const companionAvatarExpression = document.getElementById("companion-avatar-expression");
const companionAvatarStatus = document.getElementById("companion-avatar-status");

async function readPhotoApiResponse(response, actionLabel) {
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
        if (response.redirected) {
            throw new Error(`${actionLabel} was redirected. Sign in with the senior account, then reload the page.`);
        }
        if (response.status === 404) {
            const detail = actionLabel === "Photo sharing"
                ? "Caregiver photo sharing is not available on this server; the photo will not reach the caregiver."
                : `${actionLabel} is missing from this server. Deploy or restart the latest backend.`;
            throw new Error(detail);
        }
        throw new Error(`${actionLabel} returned a web page instead of data (HTTP ${response.status}). Check the Flask terminal for the server error.`);
    }
    const data = await response.json();
    if (!response.ok || data.status !== "success") {
        throw new Error(data.message || `${actionLabel} failed. Please try again.`);
    }
    return data;
}

function updateCompanionAvatarMood(message) {
    if (!companionAvatarExpression) return;
    let words = String(message || "").toLowerCase();
    const negatesMood = /\b(?:not|never|don't|dont|do not)\s+(?:feeling\s+)?(?:sad|lonely|angry|mad|happy)\b/.test(words);
    words = words.replace(/\b(?:not|never|don't|dont|do not)\s+(?:feeling\s+)?(?:sad|lonely|angry|mad|happy)\b/g, "");
    let expression = "\u{1F642}";
    let mood = "neutral";
    if (/\b(angry|mad|furious|frustrated)\b|\u0917\u0941\u0938\u094d\u0938\u093e|\u0C95\u0CCB\u0CAA/.test(words)) {
        expression = "\u{1F61F}";
        mood = "concerned";
    } else if (/\b(sad|lonely|down|upset|unhappy|miss someone)\b|\u0926\u0941\u0916\u0940|\u0909\u0926\u093e\u0938|\u0905\u0915\u0947\u0932\u093e|\u0C92\u0C82\u0C9F\u0CBF|\u0CA6\u0CC1\u0C83\u0C96|\u0CAC\u0CC7\u0CB8\u0CB0/.test(words)) {
        expression = "\u{1F97A}";
        mood = "caring";
    } else if (/\b(happy|glad|excited|wonderful|great|good day|joyful)\b|\u0916\u0941\u0936|\u0CB8\u0C82\u0CA4\u0CCB\u0CB7|\u0C96\u0CC1\u0CB7\u0CBF/.test(words)) {
        expression = "\u{1F604}";
        mood = "happy";
    } else if (negatesMood || /\b(okay|ok|fine|alright|well|not bad)\b|\u0920\u0940\u0915|\u0CB8\u0CB0\u0CBF|\u0CAA\u0CB0\u0CB5\u0CBE\u0C97\u0CBF\u0CB2\u0CCD\u0CB2/.test(words)) {
        expression = "\u{1F642}";
        mood = "neutral";
    } else if (detectedEmotion === "SAD") {
        expression = "\u{1F97A}";
        mood = "caring";
    } else if (detectedEmotion === "ANGRY") {
        expression = "\u{1F61F}";
        mood = "concerned";
    } else if (detectedEmotion === "HAPPY") {
        expression = "\u{1F604}";
        mood = "happy";
    }
    companionAvatarExpression.textContent = expression;
    companionAvatarExpression.closest(".companion-avatar-card")?.setAttribute("data-mood", mood);
}

function updateCompanionAvatarActivity(message) {
    if (companionAvatarStatus) companionAvatarStatus.textContent = message;
}

updateCompanionAvatarMood("");


async function startAudioTranscriptionFallback() {
    if (transcriptionFallbackRecording) return;
    const automaticAtStart = automaticCompanionEnabled;
    transcriptionFallbackRecording = true;
    try {
        updateVoiceStatus(`Listening in ${getSpeechLocale()}... Speak now.`);
        const audioBlob = await recordVoiceAsWav(5000);
        if (automaticAtStart && !automaticCompanionEnabled) return;
        const formData = new FormData();
        formData.append("audio", audioBlob, "voice-message.wav");
        formData.append("language", getCompanionLanguage());
        const response = await fetch("/api/transcribe-audio", { method: "POST", body: formData });
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) {
            if (response.status === 404) throw new Error("Multilingual microphone support is not installed on this server. Deploy the latest routes/ai_routes.py.");
            throw new Error("The voice transcription service returned an unexpected page. Check the server and reload.");
        }
        const data = await response.json();
        if (!response.ok || data.status !== "success") throw new Error(data.message || "Voice transcription failed.");
        transcriptionFailureCount = 0;
        const transcript = String(data.transcript || "").trim();
        if (transcript) {
            if (chatInput) chatInput.value = transcript;
            await handleRecognizedSpeech(transcript);
        } else if (automaticCompanionEnabled) {
            updateVoiceStatus("I did not hear words yet. Listening again...");
            window.setTimeout(startVoiceInput, 500);
        } else {
            updateVoiceStatus("I did not hear words. Tap the microphone and try again.");
        }
    } catch (error) {
        console.error("Audio transcription fallback:", error);
        updateVoiceStatus(error.message || "Microphone transcription failed. Check microphone permission.");
        if (automaticCompanionEnabled) {
            transcriptionFailureCount += 1;
            if (error.name === "NotAllowedError" || error.name === "SecurityError") {
                automaticCompanionEnabled = false;
                localStorage.removeItem(automaticConsentKey);
                updateAutomaticControls(false, "Microphone permission is unavailable. Allow microphone access, then enable the companion again.");
            } else if (error.message?.includes("not installed on this server") || transcriptionFailureCount >= 3) {
                automaticCompanionEnabled = false;
                localStorage.removeItem(automaticConsentKey);
                updateAutomaticControls(false, error.message || "Voice transcription is unavailable. Check the server and try again later.");
            } else {
                window.setTimeout(startVoiceInput, 2500);
            }
        }
    } finally {
        transcriptionFallbackRecording = false;
    }
}

async function startVoiceInput() {
    if (transcriptionFallbackEnabled) {
        startAudioTranscriptionFallback();
        return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        transcriptionFallbackEnabled = true;
        updateVoiceStatus("Using multilingual voice transcription...");
        startAudioTranscriptionFallback();
        return;
    }
    if (isListening || recognitionStarting || transcriptionFallbackRecording) return;

    try {
        updateVoiceStatus("Listening for your message...");
        updateCompanionAvatarActivity("Listening to you...");
        recognitionStarting = true;
        let receivedSpeech = false;
        speechRecognition = new SpeechRecognition();
        speechRecognition.lang = getSpeechLocale();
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
            if (["language-not-supported", "network", "service-not-allowed"].includes(event.error)) {
                transcriptionFallbackEnabled = true;
                updateVoiceStatus("Switching to multilingual voice transcription...");
            } else {
                updateVoiceStatus(event.error === "not-allowed"
                    ? "Microphone permission was denied. Enable it in your browser to continue."
                    : "Microphone listening stopped. Please try again.");
            }
            if (event.error === "not-allowed") {
                automaticCompanionEnabled = false;
                localStorage.removeItem(automaticConsentKey);
                updateAutomaticControls(false, "Automatic listening is off because microphone access is unavailable.");
            }
        };
        speechRecognition.onend = function () {
            isListening = false;
            recognitionStarting = false;
            if (!automaticCompanionEnabled) updateCompanionAvatarActivity("Ready to listen");
            if (transcriptionFallbackEnabled && !receivedSpeech) {
                window.setTimeout(startAudioTranscriptionFallback, 250);
                return;
            }
            if (automaticCompanionEnabled && !receivedSpeech) {
                window.setTimeout(() => {
                    if (transcriptionFallbackEnabled) startAudioTranscriptionFallback();
                    else startVoiceInput();
                }, 800);
            }
        };
        speechRecognition.start();
    } catch (error) {
        console.error("Microphone error:", error);
        isListening = false;
        recognitionStarting = false;
        if (error.name === "language-not-supported" || error.name === "NotSupportedError") {
            transcriptionFallbackEnabled = true;
            startAudioTranscriptionFallback();
        } else {
            updateVoiceStatus("Unable to start microphone listening. Check browser permission.");
        }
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
    const locale = getSpeechLocale();
    const voiceList = window.speechSynthesis.getVoices();
    const selectedVoice = voiceList.find(voice => voice.lang.replace("_", "-").toLowerCase() === locale.toLowerCase())
        || voiceList.find(voice => voice.lang.toLowerCase().startsWith(locale.slice(0, 2).toLowerCase()));
    if (selectedVoice) utterance.voice = selectedVoice;
    updateCompanionAvatarActivity("Speaking with you...");
    utterance.lang = locale;
    utterance.rate = 0.95;
    utterance.pitch = 1;
    utterance.onstart = function () {
        const languageNames = { en: "English", hi: "Hindi", kn: "Kannada" };
        updateVoiceStatus(selectedVoice || locale === "en-IN"
            ? "SeniorCare AI is speaking..."
            : `The reply is in ${languageNames[getCompanionLanguage()]}. This device has no matching speech voice, so the text reply is available on screen.`);
    };
    utterance.onend = function () {
        updateVoiceStatus("AI finished speaking. Listening again...");
        updateCompanionAvatarActivity(automaticCompanionEnabled ? "Listening to you..." : "Ready to listen");
        if (automaticCompanionEnabled) window.setTimeout(startVoiceInput, 500);
    };
    utterance.onerror = function () {
        updateVoiceStatus("Voice playback is unavailable.");
        updateCompanionAvatarActivity("Ready to listen");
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


function detectSpokenMoodLegacy(transcript) {
    const spoken = transcript.toLowerCase();
    if (/[\u0900-\u097f]/.test(spoken)) {
        if (spoken.includes("बहुत खुश")) return "Very Happy";
        if (spoken.includes("खुश")) return "Happy";
        if (spoken.includes("ठीक")) return "Okay";
        if (spoken.includes("अकेला") || spoken.includes("अकेली") || spoken.includes("अकेलापन")) return "Lonely";
        if (spoken.includes("दुखी") || spoken.includes("उदास")) return "Sad";
    }
    if (/[\u0c80-\u0cff]/.test(spoken)) {
        if (spoken.includes("ತುಂಬಾ ಸಂತೋಷ")) return "Very Happy";
        if (spoken.includes("ಸಂತೋಷ")) return "Happy";
        if (spoken.includes("ಪರವಾಗಿಲ್ಲ") || spoken.includes("ಸರಿ")) return "Okay";
        if (spoken.includes("ಒಂಟಿ") || spoken.includes("ಒಂಟಿತನ")) return "Lonely";
        if (spoken.includes("ದುಃಖ") || spoken.includes("ಖಿನ್ನ")) return "Sad";
    }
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

function detectSpokenMood(transcript) {
    const spoken = String(transcript || "").toLowerCase();
    if (/\b(?:not|never|dont|don't|do not)\s+(?:feeling\s+)?(?:very\s+)?(?:happy|sad|lonely|okay|ok)\b/.test(spoken)) return null;
    if (spoken.includes("\u092c\u0939\u0941\u0924 \u0916\u0941\u0936")) return "Very Happy";
    if (spoken.includes("\u0916\u0941\u0936")) return "Happy";
    if (spoken.includes("\u0920\u0940\u0915")) return "Okay";
    if (["\u0905\u0915\u0947\u0932\u093e", "\u0905\u0915\u0947\u0932\u0940", "\u0905\u0915\u0947\u0932\u093e\u092a\u0928"].some(word => spoken.includes(word))) return "Lonely";
    if (["\u0926\u0941\u0916\u0940", "\u0909\u0926\u093e\u0938"].some(word => spoken.includes(word))) return "Sad";
    if (spoken.includes("\u0CA4\u0CC1\u0C82\u0CAC\u0CBE \u0CB8\u0C82\u0CA4\u0CCB\u0CB7")) return "Very Happy";
    if (spoken.includes("\u0CB8\u0C82\u0CA4\u0CCB\u0CB7")) return "Happy";
    if (["\u0CAA\u0CB0\u0CB5\u0CBE\u0C97\u0CBF\u0CB2\u0CCD\u0CB2", "\u0CB8\u0CB0\u0CBF"].some(word => spoken.includes(word))) return "Okay";
    if (["\u0C92\u0C82\u0C9F\u0CBF", "\u0C92\u0C82\u0C9F\u0CBF\u0CA4\u0CA8"].some(word => spoken.includes(word))) return "Lonely";
    if (["\u0CA6\u0CC1\u0C83\u0C96", "\u0C96\u0CBF\u0CA8\u0CCD\u0CA8"].some(word => spoken.includes(word))) return "Sad";
    const text = spoken.replace(/[?']/g, " ").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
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
        moodCheckinAwaitingResponse = false;
        chatInput.value = transcript;
        if (mood) {
            updateVoiceStatus("Saving your spoken check-in and sending your message...");
            await sendPhotoMessage(true, mood);
        } else {
            updateVoiceStatus("I heard you. Sending your message to the companion...");
            await sendPhotoMessage(true);
        }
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

    updateCompanionAvatarMood(message);
    updateCompanionAvatarActivity("Thinking about what you said...");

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
                emotion: detectedEmotion,
                voice_input: voiceInput === true,
                language: getCompanionLanguage()
            })
        });

        const data = await response.json();

        if (!response.ok || data.status !== "success") {
            throw new Error(data.message || "Please try again.");
        }

        loading.textContent = data.reply;
        updateCompanionAvatarActivity("Here with you");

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
        detectedEmotion = "UNKNOWN";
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

        let sharingWarning = "";
        const photoForm = new FormData();
        photoForm.append("photo", blob, "senior-photo.jpg");
        try {
            const shareResponse = await fetch("/api/senior/photo", {
                method: "POST",
                body: photoForm
            });
            await readPhotoApiResponse(shareResponse, "Photo sharing");
        } catch (shareError) {
            sharingWarning = `The photo was not shared with your caregiver: ${shareError.message} `;
            console.warn(sharingWarning);
        }

        preview.src = photoData;
        preview.hidden = false;
        closeCamera();
        conversationHistory = [];
        photoAnalysis = "";
        result.textContent = `${sharingWarning}AI is analyzing the photo now.`;
        updateAutomaticControls(true, `${sharingWarning}AI is analyzing the photo now.`);
        await analyzePhoto(automaticFlow, sharingWarning);
    } catch (error) {
        console.error(error);
        closeCamera();
        result.textContent = error.message || "The photo could not be shared. Please try again.";
        if (automaticCompanionEnabled) {
            automaticCompanionEnabled = false;
            localStorage.removeItem(automaticConsentKey);
            updateAutomaticControls(false, `Automatic photo capture stopped: ${error.message || "photo sharing failed."}`);
        }
    }
}

// ==========================================
// AUTOMATIC FACE ANALYSIS
// ==========================================

async function analyzePhoto(automaticFlow = false, sharingWarning = "") {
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
        formData.append("language", getCompanionLanguage());
        const response = await fetch("/api/analyze-photo", { method: "POST", body: formData });
        const data = await readPhotoApiResponse(response, "Photo analysis");
        photoAnalysis = data.analysis;
        detectedEmotion = ["ANGRY", "SAD", "HAPPY", "NEUTRAL", "UNKNOWN"].includes(data.emotion)
            ? data.emotion
            : "UNKNOWN";
        result.textContent = `${sharingWarning}Photo analysis is complete.`;
        if (automaticFlow && !automaticCompanionEnabled) return;
        if (automaticFlow) {
            moodCheckinAwaitingResponse = true;
            const moodPrompt = await getMoodPrompt();
            addChatMessage(moodPrompt, "bot");
            conversationHistory.push({ role: "assistant", content: moodPrompt });
            speakAIReply(moodPrompt);
        } else {
            const opening = await getCompanionOpening();
            addChatMessage(opening, "bot");
            conversationHistory.push({ role: "assistant", content: opening });
            speakAIReply(opening);
        }
    } catch (error) {
        console.error("Analysis error:", error);
        result.textContent = "Photo analysis failed: " + error.message;
        if (automaticFlow && automaticCompanionEnabled) {
            moodCheckinAwaitingResponse = true;
            const fallbackPrompt = await getMoodPrompt();
            addChatMessage(fallbackPrompt, "bot");
            speakAIReply(fallbackPrompt);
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


async function removeSharedPhoto() {
    if (sharedPhotoDeleteStatus) sharedPhotoDeleteStatus.textContent = "Removing shared photo...";
    try {
        const response = await fetch("/api/senior/photo", { method: "DELETE" });
        const data = await response.json();
        if (!response.ok || data.status !== "success") {
            throw new Error(data.message || "Could not remove the shared photo.");
        }
        if (preview) preview.hidden = true;
        photoData = null;
        if (sharedPhotoDeleteStatus) sharedPhotoDeleteStatus.textContent = data.message;
    } catch (error) {
        if (sharedPhotoDeleteStatus) sharedPhotoDeleteStatus.textContent = error.message;
    }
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
if (removeSharedPhotoButton) {
    removeSharedPhotoButton.addEventListener("click", removeSharedPhoto);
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

