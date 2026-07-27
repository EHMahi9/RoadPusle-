// ==========================================================================
// 1. CONFIGURATION & MAP INITIALIZATION
// ==========================================================================

const API_BASE_URL = window.ROADPULSE_API_BASE_URL || 'http://localhost:5000/api';

// Default view set to Dhaka, Bangladesh [lat, lng], zoom 13
const defaultLat = 23.8103;
const defaultLng = 90.4125;

const map = L.map('map').setView([defaultLat, defaultLng], 13);

// OpenStreetMap Tiles
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors'
}).addTo(map);

// Variables for managing markers
let temporaryMarker = null;
const incidentMarkersMap = new Map(); // Store markers by incidentId
let rawIncidentsData = []; // Store fetched incidents globally for quick filtering

// DOM Elements
const latitudeInput = document.getElementById('latitude');
const longitudeInput = document.getElementById('longitude');
const incidentForm = document.getElementById('incident-form');
const reportsFeed = document.getElementById('reports-feed');
const trustScoreElement = document.getElementById('trust-score');
const userNameElement = document.getElementById('user-name');

// Check logged in user from localStorage
const loggedInUser = JSON.parse(localStorage.getItem('user'));

if (!loggedInUser) {
    // If not logged in, redirect to login page
    window.location.href = 'login.html';
}

const CURRENT_USER_ID = loggedInUser.user_id;

// ==========================================================================
// 2. INITIAL DATA LOADING (API FETCH)
// ==========================================================================

// Run when page loads
document.addEventListener('DOMContentLoaded', () => {
    fetchUserProfile();
    fetchIncidentsFromAPI();
    fetchActiveAlert(); // Fetch live public alert
});

reportsFeed.addEventListener('click', async (e) => {
    const upvoteButton = e.target.closest('.btn-upvote');
    if (!upvoteButton) return;

    await upvoteIncident(upvoteButton);
});

// Fetch User Profile and Trust Score from Database
async function fetchUserProfile() {
    try {
        const response = await fetch(`${API_BASE_URL}/users/${CURRENT_USER_ID}`);
        if (!response.ok) throw new Error('Failed to fetch user profile');
        
        const user = await response.json();
        trustScoreElement.innerText = user.trust_score;
        userNameElement.innerText = `${user.name} (${user.role})`;
    } catch (error) {
        console.error('Error loading user profile:', error);
    }
}
// Fetch All Incidents from Cloud DB via Backend API
async function fetchIncidentsFromAPI() {
    try {
        const response = await fetch(`${API_BASE_URL}/incidents`);
        if (!response.ok) throw new Error('Failed to fetch incidents');
        
        rawIncidentsData = await response.json(); // Cache data globally
        applyFilters(); // Render filtered data
    } catch (error) {
        console.error('Error fetching incidents:', error);
        reportsFeed.innerHTML = `<div class="placeholder-feed" style="color: var(--danger-color);">Failed to load live reports from cloud database.</div>`;
    }
}

// ==========================================================================
// 3. MAP CLICK HANDLING (Select Coordinates)
// ==========================================================================

map.on('click', function (e) {
    const lat = e.latlng.lat.toFixed(6);
    const lng = e.latlng.lng.toFixed(6);

    latitudeInput.value = lat;
    longitudeInput.value = lng;

    if (temporaryMarker) {
        map.removeLayer(temporaryMarker);
    }

    temporaryMarker = L.marker([lat, lng], { draggable: true }).addTo(map);
    temporaryMarker.bindPopup("<b>Selected Location</b><br>Submit form to publish.").openPopup();

    temporaryMarker.on('dragend', function (event) {
        const position = event.target.getLatLng();
        latitudeInput.value = position.lat.toFixed(6);
        longitudeInput.value = position.lng.toFixed(6);
    });
});

// ==========================================================================
// 4. FORM SUBMISSION (POST Request to Cloud DB)
// ==========================================================================

incidentForm.addEventListener('submit', async function (e) {
    e.preventDefault();

    const type = document.getElementById('incident-type').value;
    const lat = parseFloat(latitudeInput.value);
    const lng = parseFloat(longitudeInput.value);
    const description = document.getElementById('description').value;

    if (!lat || !lng) {
        alert("Please click on the map to select an incident location!");
        return;
    }

    const newIncidentData = {
        user_id: CURRENT_USER_ID,
        type: type,
        latitude: lat,
        longitude: lng,
        description: description
    };

    try {
        const submitBtn = document.getElementById('submit-btn');
        submitBtn.disabled = true;
        submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Saving to Cloud...`;

        // Send POST request to Node.js Backend API
        const response = await fetch(`${API_BASE_URL}/incidents`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newIncidentData)
        });

        if (!response.ok) throw new Error('Failed to save report');

        // Remove temporary pin
        if (temporaryMarker) {
            map.removeLayer(temporaryMarker);
            temporaryMarker = null;
        }

        // Reset Form
        incidentForm.reset();
        latitudeInput.value = "";
        longitudeInput.value = "";

        // Reload data directly from Cloud DB
        await fetchIncidentsFromAPI();
        await fetchUserProfile(); // Refresh trust score

        alert("Incident saved successfully to Aiven Cloud DB!");
    } catch (error) {
        console.error('Error submitting incident:', error);
        alert("Failed to submit report. Please check if server.js is running.");
    } finally {
        const submitBtn = document.getElementById('submit-btn');
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Submit Incident`;
    }
});

// ==========================================================================
// 5. HELPER FUNCTIONS & UI RENDERERS
// ==========================================================================

function addIncidentPinOnMap(incident) {
    // Custom Icon apply
    const customIcon = getCustomIcon(incident.type);
    const marker = L.marker([incident.latitude, incident.longitude], { icon: customIcon }).addTo(map);

    const timeString = new Date(incident.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const popupContent = `
        <div class="popup-content">
            <h4>${getCategoryIcon(incident.type)} ${incident.type}</h4>
            <p>${incident.description || 'No description provided.'}</p>
            <small><b>Status:</b> ${incident.status}</small><br>
            <small><b>Reported:</b> ${timeString}</small>
        </div>
    `;

    marker.bindPopup(popupContent);
    incidentMarkersMap.set(incident.incident_id, marker);
}

function clearAllMarkers() {
    incidentMarkersMap.forEach(marker => map.removeLayer(marker));
    incidentMarkersMap.clear();
}

function getCategoryIcon(type) {
    switch (type) {
        case 'Accident': return '🚗';
        case 'Traffic Jam': return '🚦';
        case 'Waterlogging': return '🌧️';
        case 'Road Hazard': return '⚠️';
        default: return '📍';
    }
}

function renderFeed(incidents) {
    if (incidents.length === 0) {
        reportsFeed.innerHTML = `<div class="placeholder-feed">No active incidents reported nearby.</div>`;
        return;
    }

    reportsFeed.innerHTML = "";

    incidents.forEach(incident => {
        const card = document.createElement('div');
        card.className = 'feed-card';
        
        const timeString = new Date(incident.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        card.innerHTML = `
            <div class="feed-card-header">
                <span class="feed-title">${getCategoryIcon(incident.type)} ${incident.type}</span>
                <span class="status-tag ${incident.status.toLowerCase().replace(/\s+/g, '-')}">
                    ${incident.status}
                </span>
            </div>
            <p class="feed-desc">${incident.description || 'No description'}</p>
            <div class="feed-card-footer">
                <small>${timeString}</small>
                <button class="btn-upvote" data-incident-id="${incident.incident_id}">
                    <i class="fa-solid fa-thumbs-up"></i>
                    <span>${incident.upvotes_count || 0}</span>
                </button>
            </div>
        `;
        reportsFeed.appendChild(card);
    });
}

async function upvoteIncident(upvoteButton) {
    const incidentId = Number(upvoteButton.dataset.incidentId);

    try {
        upvoteButton.disabled = true;

        const response = await fetch(`${API_BASE_URL}/incidents/${incidentId}/upvote`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: CURRENT_USER_ID })
        });

        const data = await response.json();

        if (response.ok) {
            const incident = rawIncidentsData.find(item => item.incident_id === incidentId);

            if (incident) {
                incident.upvotes_count = data.upvotes_count;
                incident.status = data.status;
            }

            upvoteButton.querySelector('span').innerText = data.upvotes_count;
            applyFilters();
            fetchUserProfile();
        } else {
            alert(data.message || 'Could not register upvote.');
        }
    } catch (error) {
        console.error('Error upvoting:', error);
    } finally {
        upvoteButton.disabled = false;
    }
}

function getCustomIcon(type) {
    let pinClass = 'pin-default';
    let emoji = '📍';

    if (type.includes('Accident')) {
        pinClass = 'pin-accident';
        emoji = '🚗';
    } else if (type.includes('Traffic')) {
        pinClass = 'pin-traffic';
        emoji = '🚦';
    } else if (type.includes('Waterlogging')) {
        pinClass = 'pin-water';
        emoji = '🌧️';
    } else if (type.includes('Hazard')) {
        pinClass = 'pin-hazard';
        emoji = '⚠️';
    }

    return L.divIcon({
        className: 'custom-pin-wrapper',
        html: `<div class="custom-map-pin ${pinClass}">${emoji}</div>`,
        iconSize: [38, 38],
        iconAnchor: [19, 19],
        popupAnchor: [0, -20]
    });
}

// Filter Logic
function applyFilters() {
    const selectedType = document.getElementById('filter-type').value;
    const selectedStatus = document.getElementById('filter-status').value;

    const filtered = rawIncidentsData.filter(incident => {
        const matchesType = (selectedType === 'ALL') || (incident.type === selectedType);
        const matchesStatus = (selectedStatus === 'ALL') || (incident.status === selectedStatus);
        return matchesType && matchesStatus;
    });

    // Clear and redraw map pins
    clearAllMarkers();
    filtered.forEach(incident => addIncidentPinOnMap(incident));

    // Render feed
    renderFeed(filtered);
}
async function fetchActiveAlert() {
    try {
        const response = await fetch(`${API_BASE_URL}/alerts/active`);
        const alertData = await response.json();

        const banner = document.getElementById('emergency-banner');
        if (alertData) {
            document.getElementById('banner-title').innerText = alertData.title;
            document.getElementById('banner-message').innerText = alertData.message;
            banner.style.display = 'block';
        } else {
            banner.style.display = 'none';
        }
    } catch (error) {
        console.error('Error fetching active alert:', error);
    }
}


// Logout Function
function logout() {
    localStorage.removeItem('user');
    window.location.href = 'login.html';
}
