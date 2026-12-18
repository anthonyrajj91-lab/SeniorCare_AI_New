(function () {
    const form = document.getElementById("medication-plan-form");
    const doseList = document.getElementById("medication-dose-list");
    const alertList = document.getElementById("caregiver-medication-alerts");
    const notificationButton = document.getElementById("enable-medication-notifications");
    const notificationStatus = document.getElementById("medication-notification-status");
    const seniorView = Boolean(notificationButton);

    async function getJson(response) {
        const body = await response.text();
        let data;
        try { data = JSON.parse(body); }
        catch (_) {
            if (response.status === 404) throw new Error("Medication features are not loaded. Restart Flask and reload this page.");
            if (response.redirected) throw new Error("Your session expired. Sign in again and reload.");
            throw new Error(`Medication service returned a page (HTTP ${response.status}). Restart Flask and check its terminal for errors.`);
        }
        if (!response.ok || data.status === "error") throw new Error(data.message || "Medication service is unavailable.");
        return data;
    }

    async function loadSchedule() {
        if (!doseList) return;
        try {
            const data = await getJson(await fetch("/api/medications", { cache: "no-store" }));
            doseList.replaceChildren();
            if (seniorView && data.active_alert_count > 0) {
                const warning = document.createElement("p");
                warning.className = "medication-support-warning";
                warning.textContent = "Several doses were missed or marked not taken recently. Please speak with your caregiver for support.";
                doseList.appendChild(warning);
            }
            if (!data.doses.length) {
                const empty = document.createElement("p");
                empty.textContent = "No active medicine schedules. Add a schedule above using the prescription directions.";
                doseList.appendChild(empty);
                return;
            }
            const heading = document.createElement("h3");
            heading.textContent = "Today's reminders";
            doseList.appendChild(heading);
            data.doses.forEach(dose => {
                const card = document.createElement("article");
                card.className = "medication-dose-card" + (dose.is_due ? " medication-dose-due" : "");
                const name = document.createElement("strong");
                name.textContent = dose.medication_name;
                const time = document.createElement("span");
                time.className = "medication-dose-time";
                time.textContent = dose.scheduled_label;
                const instructions = document.createElement("p");
                instructions.textContent = dose.prescribed_instructions;
                const status = document.createElement("p");
                status.className = "medication-dose-status";
                status.textContent = dose.status === "Pending" && dose.is_due
                    ? "Reminder due now — please confirm."
                    : dose.status === "Missed"
                        ? "No confirmation was received within one hour. Please update the record if you can."
                        : `Status: ${dose.status}`;
                card.append(name, time, instructions, status);

                if (seniorView && ["Pending", "Missed"].includes(dose.status)) {
                    const actions = document.createElement("div");
                    actions.className = "medication-dose-actions";
                    [["taken", "I took it"], ["not_taken", "I did not take it"]].forEach(([action, label]) => {
                        const button = document.createElement("button");
                        button.type = "button";
                        button.textContent = label;
                        button.addEventListener("click", async () => {
                            button.disabled = true;
                            try {
                                const response = await fetch(`/api/medications/doses/${dose.id}`, {
                                    method: "POST", headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ action })
                                });
                                await getJson(response);
                                loadSchedule();
                            } catch (error) {
                                button.disabled = false;
                                window.alert(error.message);
                            }
                        });
                        actions.appendChild(button);
                    });
                    card.appendChild(actions);
                }

                const stop = document.createElement("button");
                stop.type = "button";
                stop.className = "medication-stop-button";
                stop.textContent = "Stop reminders for this medicine";
                stop.addEventListener("click", async () => {
                    if (!window.confirm(`Stop reminders for ${dose.medication_name}?`)) return;
                    try {
                        await getJson(await fetch(`/api/medications/${dose.plan_id}`, { method: "DELETE" }));
                        loadSchedule();
                    } catch (error) { window.alert(error.message); }
                });
                card.appendChild(stop);
                doseList.appendChild(card);

                if (seniorView && dose.is_due && window.Notification?.permission === "granted") {
                    const noticeKey = `seniorcare:medication-notice:${dose.id}`;
                    if (!localStorage.getItem(noticeKey)) {
                        new Notification("Medicine reminder", { body: `${dose.medication_name} — check the directions on your prescription.` });
                        localStorage.setItem(noticeKey, "shown");
                    }
                }
            });
        } catch (error) {
            doseList.textContent = error.message;
        }
    }

    async function loadCaregiverAlerts() {
        if (!alertList) return;
        try {
            const data = await getJson(await fetch("/api/caregiver/medication-alerts", { cache: "no-store" }));
            alertList.replaceChildren();
            if (!data.alerts.length) {
                alertList.textContent = "No repeated missed medication confirmations.";
                return;
            }
            const heading = document.createElement("h3");
            heading.textContent = "Caregiver follow-up needed";
            alertList.appendChild(heading);
            data.alerts.forEach(alert => {
                const card = document.createElement("article");
                card.className = "medication-support-warning";
                const text = document.createElement("p");
                text.textContent = `${alert.medication_name}: ${alert.message} (${alert.created_at})`;
                const contacted = document.createElement("button");
                contacted.type = "button";
                contacted.textContent = "Mark contacted";
                contacted.addEventListener("click", async () => {
                    try {
                        await getJson(await fetch(`/api/caregiver/medication-alerts/${alert.id}/contacted`, { method: "POST" }));
                        loadCaregiverAlerts();
                    } catch (error) { window.alert(error.message); }
                });
                card.append(text, contacted);
                alertList.appendChild(card);
            });
        } catch (error) { alertList.textContent = error.message; }
    }

    form?.addEventListener("submit", async event => {
        event.preventDefault();
        const status = document.getElementById("medication-plan-status");
        const values = new FormData(form);
        const times = values.getAll("times").filter(Boolean);
        try {
            await getJson(await fetch("/api/medications", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    medication_name: values.get("medication_name"),
                    prescribed_instructions: values.get("prescribed_instructions"),
                    times
                })
            }));
            status.textContent = "Medicine schedule saved. Times follow the app's India Standard Time setting.";
            form.reset();
            loadSchedule();
        } catch (error) { status.textContent = error.message; }
    });

    notificationButton?.addEventListener("click", async () => {
        if (!window.Notification) {
            notificationStatus.textContent = "This browser does not support notifications; reminders remain visible in the dashboard.";
            return;
        }
        const permission = await window.Notification.requestPermission();
        notificationStatus.textContent = permission === "granted"
            ? "Browser notifications are enabled while the dashboard is open."
            : "Notifications were not enabled. Reminders remain visible in the dashboard.";
    });

    loadSchedule();
    loadCaregiverAlerts();
    window.setInterval(() => {
        if (document.visibilityState === "visible") {
            loadSchedule();
            loadCaregiverAlerts();
        }
    }, 60000);
})();
