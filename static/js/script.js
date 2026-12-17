
let selectedMood = null;

const moodIcons = {
    "Very Happy": "😄",
    "Happy": "🙂",
    "Okay": "😐",
    "Sad": "😔",
    "Lonely": "🥺"
};

const today = new Date();

document.getElementById("today").textContent =
    today.toLocaleDateString("en-IN", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
    });

function goToMood() {
    document.getElementById("mood").scrollIntoView({
        behavior: "smooth"
    });
}

function selectMood(button, mood) {

    selectedMood = mood;

    document.querySelectorAll(".mood-option").forEach(item => {
        item.classList.remove("selected");
    });

    button.classList.add("selected");

    document.getElementById("mood-message").textContent =
        "You selected " + mood + ". You can now save your check-in.";
}

async function saveMood() {

    const message = document.getElementById("mood-message");
    const saveButton = document.getElementById("save-mood");
    const note = document.getElementById("mood-note").value.trim();

    if (!selectedMood) {
        message.textContent =
            "Please select how you are feeling first.";
        return;
    }

    saveButton.disabled = true;
    saveButton.textContent = "Saving...";

    try {

        const response = await fetch("/api/checkin", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                mood: selectedMood,
                note: note
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.message || "Could not save check-in."
            );
        }

        message.textContent = "❤️ " + data.message;

        document.getElementById("mood-note").value = "";
        selectedMood = null;

        document.querySelectorAll(".mood-option").forEach(item => {
            item.classList.remove("selected");
        });

        loadHistory();

        // Refresh caregiver alerts after saving a check-in.
        if (typeof loadCaregiverAlerts === "function") {
            loadCaregiverAlerts();
        }

    } catch (error) {

        message.textContent = error.message;

    } finally {

        saveButton.disabled = false;
        saveButton.textContent = "Save My Check-in ❤️";
    }
}

async function loadHistory() {

    const history = document.getElementById("history-list");

    try {

        const response = await fetch("/api/checkins");
        const data = await response.json();

        if (!response.ok) {
            throw new Error("Unable to load history.");
        }

        history.replaceChildren();

        if (!data.checkins || !data.checkins.length) {
            history.textContent =
                "No check-ins yet. Start your first check-in today! ❤️";
            return;
        }

        data.checkins.forEach(entry => {

            const card = document.createElement("div");
            card.className = "history-item";

            const icon = document.createElement("span");
            icon.className = "history-emoji";
            icon.textContent = moodIcons[entry.mood] || "💚";

            const details = document.createElement("div");
            details.className = "history-details";

            const mood = document.createElement("strong");
            mood.textContent = entry.mood;

            const date = document.createElement("small");
            date.textContent = entry.date;

            details.append(mood, date);

            if (entry.note) {
                const note = document.createElement("p");
                note.textContent = entry.note;
                details.appendChild(note);
            }

            card.append(icon, details);
            history.appendChild(card);
        });

    } catch (error) {

        history.textContent =
            "Unable to load your check-in history.";
    }
}

function comingSoon(feature) {
    alert(feature + " is coming soon! 💚");
}

document.addEventListener("DOMContentLoaded", loadHistory);
