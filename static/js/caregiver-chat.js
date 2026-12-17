
let caregiverHistory = [];
let caregiverRecognition = null;
let caregiverListening = false;

const caregiverInput = document.getElementById("caregiver-chat-input");
const caregiverMessages = document.getElementById("caregiver-chat-messages");
const caregiverMic = document.getElementById("caregiver-mic-btn");
const caregiverSend = document.getElementById("caregiver-send-btn");
const caregiverStop = document.getElementById("caregiver-stop-voice-btn");
const caregiverStatus = document.getElementById("caregiver-voice-status");


// ==========================================
// STATUS
// ==========================================

function caregiverVoiceStatus(message) {
    caregiverStatus.textContent = message;
}


// ==========================================
// DISPLAY MESSAGES
// ==========================================

function caregiverAddMessage(message, sender) {
    const bubble = document.createElement("div");

    bubble.className = sender === "user"
        ? "user-message"
        : "bot-message";

    bubble.textContent = message;

    caregiverMessages.appendChild(bubble);
    caregiverMessages.scrollTop = caregiverMessages.scrollHeight;
}


// ==========================================
// AI SPOKEN REPLIES
// ==========================================

function caregiverSpeak(message) {
    if (!("speechSynthesis" in window)) {
        caregiverVoiceStatus("Voice playback is not supported.");
        return;
    }

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(message);

    utterance.lang = "en-IN";
    utterance.rate = 0.95;
    utterance.pitch = 1;

    utterance.onstart = () => {
        caregiverVoiceStatus("🔊 AI Companion is speaking...");
    };

    utterance.onend = () => {
        caregiverVoiceStatus("🎤 Microphone is ready.");
    };

    utterance.onerror = () => {
        caregiverVoiceStatus("Voice playback unavailable.");
    };

    window.speechSynthesis.speak(utterance);
}


// ==========================================
// STOP AI VOICE
// ==========================================

function caregiverStopSpeaking() {
    if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
    }

    caregiverVoiceStatus("🔇 Voice playback stopped.");
}


// ==========================================
// MICROPHONE INPUT
// ==========================================

function caregiverStartListening() {
    const SpeechRecognition =
        window.SpeechRecognition ||
        window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
        caregiverVoiceStatus(
            "Microphone input is not supported. Please use Chrome or Edge."
        );
        return;
    }

    if (caregiverListening && caregiverRecognition) {
        caregiverRecognition.stop();
        return;
    }

    caregiverRecognition = new SpeechRecognition();

    caregiverRecognition.lang = "en-IN";
    caregiverRecognition.continuous = false;
    caregiverRecognition.interimResults = false;
    caregiverRecognition.maxAlternatives = 1;

    caregiverRecognition.onstart = () => {
        caregiverListening = true;
        caregiverMic.textContent = "⏹️";
        caregiverVoiceStatus("🎤 Listening... Speak now.");
    };

    caregiverRecognition.onresult = (event) => {
        const transcript =
            event.results[0][0].transcript.trim();

        if (transcript) {
            caregiverInput.value = transcript;
            caregiverVoiceStatus("Message recognised. Sending...");
            caregiverSendMessage();
        }
    };

    caregiverRecognition.onerror = (event) => {
        console.error("Caregiver speech error:", event.error);

        if (event.error === "not-allowed") {
            caregiverVoiceStatus("Please allow microphone permission.");
        } else if (event.error === "no-speech") {
            caregiverVoiceStatus("No speech detected. Try again.");
        } else {
            caregiverVoiceStatus("Microphone error. Please try again.");
        }
    };

    caregiverRecognition.onend = () => {
        caregiverListening = false;
        caregiverMic.textContent = "🎤";
    };

    try {
        caregiverRecognition.start();
    } catch (error) {
        console.error(error);
        caregiverVoiceStatus("Could not start microphone.");
    }
}


// ==========================================
// SEND MESSAGE TO GEMINI
// ==========================================

async function caregiverSendMessage() {
    const message = caregiverInput.value.trim();

    if (!message || caregiverSend.disabled) {
        return;
    }

    caregiverAddMessage(message, "user");
    caregiverInput.value = "";

    const previousHistory = [...caregiverHistory];

    caregiverHistory.push({
        role: "user",
        content: message
    });

    const loading = document.createElement("div");

    loading.className = "bot-message";
    loading.textContent = "Thinking... 😊";

    caregiverMessages.appendChild(loading);

    caregiverSend.disabled = true;

    try {
        const response = await fetch("/api/caregiver/chat", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                message: message,
                history: previousHistory
            })
        });

        const data = await response.json();

        if (!response.ok || data.status !== "success") {
            throw new Error(
                data.message || "AI companion is unavailable."
            );
        }

        loading.textContent = data.reply;

        caregiverHistory.push({
            role: "assistant",
            content: data.reply
        });

        caregiverSpeak(data.reply);

    } catch (error) {
        console.error("Caregiver chat error:", error);

        loading.textContent =
            error.message || "Sorry, please try again.";

    } finally {
        caregiverSend.disabled = false;
        caregiverMessages.scrollTop = caregiverMessages.scrollHeight;
    }
}


// ==========================================
// BUTTON EVENTS
// ==========================================

caregiverMic.addEventListener(
    "click",
    caregiverStartListening
);

caregiverSend.addEventListener(
    "click",
    caregiverSendMessage
);

caregiverStop.addEventListener(
    "click",
    caregiverStopSpeaking
);

caregiverInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        event.preventDefault();
        caregiverSendMessage();
    }
});


// ==========================================
// CLEANUP
// ==========================================

window.addEventListener("pagehide", () => {
    caregiverStopSpeaking();

    if (caregiverRecognition && caregiverListening) {
        caregiverRecognition.stop();
    }
});
