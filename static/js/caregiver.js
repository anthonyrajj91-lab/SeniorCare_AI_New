let latestCaregiverPhotoStamp = null;
let latestCaregiverPhotoUrl = null;

async function loadCaregiverLatestPhoto() {
    const image = document.getElementById("caregiver-latest-photo");
    const status = document.getElementById("caregiver-photo-status");
    if (!image || !status) return;

    try {
        const metadataResponse = await fetch("/api/caregiver/latest-photo?metadata=1", {
            cache: "no-store"
        });
        if (metadataResponse.status === 404) {
            status.textContent = "No photo has been shared yet.";
            image.hidden = true;
            image.removeAttribute("src");
            if (latestCaregiverPhotoUrl) URL.revokeObjectURL(latestCaregiverPhotoUrl);
            latestCaregiverPhotoUrl = null;
            latestCaregiverPhotoStamp = null;
            return;
        }
        const metadata = await metadataResponse.json();
        if (!metadataResponse.ok || metadata.status !== "success") {
            throw new Error(metadata.message || "Unable to check for a shared photo.");
        }

        if (metadata.captured_at !== latestCaregiverPhotoStamp) {
            const photoResponse = await fetch("/api/caregiver/latest-photo", {
                cache: "no-store"
            });
            if (!photoResponse.ok) throw new Error("Unable to load the shared photo.");
            const photoBlob = await photoResponse.blob();
            const newUrl = URL.createObjectURL(photoBlob);
            const previousUrl = latestCaregiverPhotoUrl;
            image.onload = () => {
                if (previousUrl) URL.revokeObjectURL(previousUrl);
            };
            image.src = newUrl;
            image.hidden = false;
            latestCaregiverPhotoUrl = newUrl;
            latestCaregiverPhotoStamp = metadata.captured_at;
        }

        status.textContent = "Latest photo shared " + metadata.captured_at_label;
    } catch (error) {
        status.textContent = "Unable to load the latest shared photo.";
        console.error("Caregiver photo:", error);
    }
}


function renderWeeklyMoodChart(moodCounts) {
    const chart = document.getElementById("weekly-mood-chart");
    if (!chart) return;
    const heading = document.createElement("h3");
    heading.textContent = "Reported moods this week";
    chart.replaceChildren(heading);

    const moods = ["Very Happy", "Happy", "Okay", "Sad", "Lonely"];
    const totalEntries = moods.reduce((sum, mood) => sum + (Number(moodCounts[mood]) || 0), 0);
    const total = Math.max(1, totalEntries);
    if (totalEntries === 0) {
        const empty = document.createElement("p");
        empty.className = "mood-chart-empty";
        empty.textContent = "No mood check-ins recorded this week yet. The graph updates when the senior checks in.";
        chart.appendChild(empty);
    }
    moods.forEach(mood => {
        const value = Number(moodCounts[mood]) || 0;
        const row = document.createElement("div");
        row.className = "mood-chart-row";
        row.dataset.mood = mood;
        const label = document.createElement("span");
        label.className = "mood-chart-label";
        label.textContent = mood;
        const track = document.createElement("div");
        track.className = "mood-chart-track";
        const bar = document.createElement("div");
        bar.className = "mood-chart-bar";
        bar.style.width = `${value / total * 100}%`;
        track.appendChild(bar);
        const count = document.createElement("strong");
        count.className = "mood-chart-count";
        count.textContent = value;
        row.append(label, track, count);
        chart.appendChild(row);
    });
}


function renderCaregiverWeeklySummary(data) {
    const grid = document.getElementById("weekly-day-grid");
    const daysLogged = document.getElementById("weekly-days-logged");
    const checkinCount = document.getElementById("weekly-checkin-count");
    const rangeText = document.getElementById("weekly-range-text");
    const liveStatus = document.getElementById("weekly-live-status");

    if (!grid || !Array.isArray(data.weekly_days)) return;
    if (daysLogged) daysLogged.textContent = data.weekly_days_logged;
    if (checkinCount) checkinCount.textContent = data.weekly_checkin_count;
    if (rangeText) rangeText.textContent = data.weekly_range + " | Latest mood recorded for each day";
    renderWeeklyMoodChart(data.weekly_mood_counts || {});

    grid.replaceChildren();
    data.weekly_days.forEach(day => {
        const card = document.createElement("article");
        card.className = "weekly-day-card" + (day.mood ? " has-checkin" : "");
        const weekday = document.createElement("span");
        weekday.className = "weekly-day-name";
        weekday.textContent = day.weekday;
        const date = document.createElement("span");
        date.className = "weekly-day-date";
        date.textContent = day.date;
        const icon = document.createElement("span");
        icon.className = "weekly-mood-icon";
        icon.textContent = day.mood_icon || "-";
        const mood = document.createElement("strong");
        mood.className = "weekly-day-mood";
        mood.textContent = day.mood || "No check-in";
        const count = document.createElement("small");
        count.textContent = day.count ? `${day.count} check-in${day.count === 1 ? "" : "s"}` : "Not recorded";
        card.append(weekday, date, icon, mood, count);
        grid.appendChild(card);
    });

    if (liveStatus) {
        liveStatus.textContent = "Live | Updated " + new Date().toLocaleTimeString([], {
            hour: "numeric", minute: "2-digit"
        });
    }
}


// ==========================================
// SENIOR DAILY CHECK-IN STATUS
// ==========================================

async function loadCaregiverCheckinStatus() {
    const alertList = document.getElementById("caregiver-alert-list");
    if (!alertList) return;

    let statusCard = document.getElementById("caregiver-checkin-status");

    if (!statusCard) {
        statusCard = document.createElement("div");
        statusCard.id = "caregiver-checkin-status";
        statusCard.className = "history-item";
        alertList.parentNode.insertBefore(statusCard, alertList);
    }

    try {
        const response = await fetch("/api/caregiver/checkin-status");
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || "Unable to load check-in status.");
        }

        statusCard.replaceChildren();
        renderCaregiverWeeklySummary(data);

        const heading = document.createElement("h3");
        heading.textContent = "Today's Senior Check-in";

        const status = document.createElement("p");
        const mood = document.createElement("p");
        const checkinTime = document.createElement("p");

        if (data.checkin_completed) {
            status.textContent = "✅ Check-in Completed";
            mood.textContent = "Mood: " + data.mood;
            checkinTime.textContent = "Check-in time: " + data.checkin_time;
        } else {
            status.textContent = "⏳ Check-in Pending";
            mood.textContent = "No mood check-in has been submitted today.";
            checkinTime.textContent = "No check-in time recorded.";
        }

        statusCard.append(heading, status, mood, checkinTime);

    } catch (error) {
        statusCard.textContent = "Unable to load today's check-in status.";
        console.error("Check-in status:", error);
    }
}


// ==========================================
// EXISTING CAREGIVER MISSED CHECK-IN ALERTS
// ==========================================

async function loadCaregiverAlerts() {

    const alertList = document.getElementById(
        "caregiver-alert-list"
    );

    const pendingCount = document.getElementById(
        "pending-alert-count"
    );

    if (!alertList || !pendingCount) return;

    try {

        const response = await fetch("/api/caregiver/alerts");
        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.message || "Unable to load alerts."
            );
        }

        pendingCount.textContent = data.pending_alerts;

        alertList.replaceChildren();

        if (!data.alerts || data.alerts.length === 0) {

            const empty = document.createElement("p");

            empty.textContent =
                "💚 No missed check-in alerts. Everything looks good!";

            alertList.appendChild(empty);
            return;
        }

        data.alerts.forEach(alert => {

            const card = document.createElement("div");
            card.className = "history-item";

            const details = document.createElement("div");
            details.className = "history-details";

            const title = document.createElement("strong");
            title.textContent = "⚠️ Missed Daily Check-in";

            const message = document.createElement("p");
            message.textContent = alert.message;

            const date = document.createElement("small");
            date.textContent = "Date: " + alert.date;

            const status = document.createElement("p");
            status.textContent = "Status: " + alert.status;

            details.append(title, message, date, status);
            card.appendChild(details);

            if (alert.status === "Pending") {

                const button = document.createElement("button");

                button.type = "button";
                button.textContent = "✓ Mark as Contacted";

                button.addEventListener("click", async () => {

                    button.disabled = true;
                    button.textContent = "Updating...";

                    try {

                        const updateResponse = await fetch(
                            `/api/caregiver/alerts/${alert.id}`,
                            {
                                method: "POST",
                                headers: {
                                    "Content-Type": "application/json"
                                },
                                body: JSON.stringify({
                                    status: "Contacted"
                                })
                            }
                        );

                        const result = await updateResponse.json();

                        if (!updateResponse.ok) {
                            throw new Error(
                                result.message ||
                                "Could not update alert."
                            );
                        }

                        await loadCaregiverAlerts();

                    } catch (error) {

                        window.alert(error.message);

                        button.disabled = false;
                        button.textContent = "✓ Mark as Contacted";
                    }
                });

                card.appendChild(button);
            }

            alertList.appendChild(card);
        });

    } catch (error) {

        alertList.textContent =
            "Unable to load caregiver alerts. Please try again.";

        console.error("Caregiver alerts:", error);
    }
}


// ==========================================
// REFRESH BUTTON AND AUTOMATIC UPDATES
// ==========================================

document.addEventListener("DOMContentLoaded", () => {

    const refreshButton = document.getElementById(
        "refresh-alerts-btn"
    );

    if (refreshButton) {
        refreshButton.addEventListener("click", () => {
            loadCaregiverAlerts();
            loadCaregiverCheckinStatus();
        });
    }

    loadCaregiverAlerts();
    loadCaregiverCheckinStatus();
    loadCaregiverLatestPhoto();

    setInterval(() => {
        if (document.visibilityState === "visible") {
            loadCaregiverCheckinStatus();
            loadCaregiverLatestPhoto();
        }
    }, 15000);

    setInterval(() => {
        if (document.visibilityState === "visible") {
            loadCaregiverAlerts();
        }
    }, 60000);
});
