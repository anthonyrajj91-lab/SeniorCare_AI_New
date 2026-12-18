(function () {
    const form = document.getElementById("community-search-form");
    const results = document.getElementById("community-search-results");
    const locationInput = document.getElementById("community-location");
    if (!form || !results || !locationInput) return;

    const searches = [
        { title: "Senior citizen clubs", terms: "senior citizen clubs" },
        { title: "Walking groups", terms: "walking groups for seniors" },
        { title: "Community events", terms: "community events for seniors" },
        { title: "Cultural activities", terms: "cultural activities community events" },
        { title: "NGOs and volunteer groups", terms: "NGO volunteers senior citizens" },
        { title: "Senior activity and day centers", terms: "senior activity center" }
    ];

    form.addEventListener("submit", event => {
        event.preventDefault();
        const location = locationInput.value.trim();
        if (!location) return;
        results.replaceChildren();
        const intro = document.createElement("p");
        intro.textContent = `Explore options near ${location}:`;
        results.appendChild(intro);
        searches.forEach(item => {
            const query = `${item.terms} near ${location}`;
            const link = document.createElement("a");
            link.className = "community-search-card";
            link.href = `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query })}`;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = `${item.title} →`;
            results.appendChild(link);
        });
        const eventsLink = document.createElement("a");
        eventsLink.className = "community-search-card community-web-search";
        eventsLink.href = `https://www.google.com/search/?${new URLSearchParams({ q: `upcoming senior citizen events ${location}` })}`;
        eventsLink.target = "_blank";
        eventsLink.rel = "noopener noreferrer";
        eventsLink.textContent = "Search upcoming events on the web →";
        results.appendChild(eventsLink);
    });
})();
