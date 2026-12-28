/* ===== FIREBASE SETUP ===== */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut }
from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getDatabase, ref, get, onValue, remove, runTransaction }
from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';

const firebaseConfig = {
    apiKey: "AIzaSyBmT1-vA_ryvO4Tb9t1GHJhuJyZiByW1Sg",
    authDomain: "live-employee-tracking.firebaseapp.com",
    databaseURL: "https://live-employee-tracking-default-rtdb.firebaseio.com",
    projectId: "live-employee-tracking",
    storageBucket: "live-employee-tracking.firebasestorage.app",
    messagingSenderId: "776580397031",
    appId: "1:776580397031:web:bcd174e93f5a2987efaf42",
    measurementId: "G-CCM5KLB9X9"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

/* ===== MAP (from step1.html) ===== */

// Default location: Chennai
var latitude = 13.0827;
var longitude = 80.2707;

var map = L.map('map').setView([latitude, longitude], 12);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);

var defaultMarker = L.marker([latitude, longitude]).addTo(map);
defaultMarker.bindPopup('<b>Employee Attendance Map</b><br>Default Location: Chennai');

document.getElementById('mapStatus').innerHTML = 'Map Loaded Successfully!';

map.on('click', function(event) {
    console.log('Latitude:', event.latlng.lat);
    console.log('Longitude:', event.latlng.lng);
});

/* ===== ATTENDANCE ===== */



const EMPLOYEE_KEY = 'attendanceEmployee'; // only remembers the last typed employee
const $ = (id) => document.getElementById(id);

let records = []; // live copy of the Firebase data
let stopListening = null; // unsubscribe function for the history listener
let connected = false;
let busy = false;
let restored = false;

// Show feedback under the buttons
function showMessage(text, isError = false) {
    $('message').textContent = text;
    $('message').className = isError ? 'message error' : 'message';
}

function showLoginMessage(text, isError = false) {
    $('loginMessage').textContent = text;
    $('loginMessage').className = isError ? 'message error' : 'message';
}

// Turn Firebase errors into plain messages
function explain(error) {
    const code = String(error.code || error.message || '').toLowerCase();
    if (code.includes('permission')) return 'Permission denied by the database. Check the security rules and your staff entry.';
    if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'Wrong email or password.';
    if (code.includes('invalid-email')) return 'Enter a valid email address.';
    if (code.includes('user-disabled')) return 'This account has been disabled.';
    if (code.includes('too-many-requests')) return 'Too many attempts. Wait a few minutes and try again.';
    if (code.includes('operation-not-allowed')) return 'Email/Password login is not enabled in the Firebase Console.';
    if (code.includes('network') || code.includes('disconnect') || code.includes('offline')) return 'Network problem. Check your internet connection and try again.';
    return error.message || 'Something went wrong. Please try again.';
}

function requireConnection() {
    if (!connected) throw new Error('Not connected to Firebase. Check your internet connection and try again.');
}

// Writes wait for the server, so tell the user if it is taking long
async function waitFor(promise) {
    const timer = setTimeout(() => showMessage('Still waiting for Firebase. Keep this page open.', true), 8000);
    try {
        return await promise;
    } finally {
        clearTimeout(timer);
    }
}

// Local date as YYYY-MM-DD
function dateKey(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatTime(iso) {
    return iso ? new Date(iso).toLocaleTimeString('en-IN') : '--';
}

// Today's record for one employee ID
function findToday(id) {
    return records.find((r) => r.date === dateKey() && r.employeeId === id.toUpperCase());
}

// Validate the two inputs; returns null if invalid
function getEmployee() {
    const name = $('employeeName').value.trim();
    const id = $('employeeId').value.trim().toUpperCase();
    if (!/^\p{L}[\p{L}\p{M} .'-]{1,49}$/u.test(name)) {
        showMessage('Enter a valid name (letters only, at least 2 characters).', true);
        return null;
    }
    if (!/^[A-Z0-9-]{2,20}$/.test(id)) {
        showMessage('Enter a valid Employee ID (2-20 letters, numbers or hyphens).', true);
        return null;
    }
    return { name, id };
}

// Move the marker, open the popup and centre the map
function showOnMap(name, id, lat, lng) {
    const popup = document.createElement('div');
    popup.textContent = `${name} (${id})`; // textContent blocks injected HTML
    defaultMarker.setLatLng([lat, lng]).bindPopup(popup);
    map.setView([lat, lng], 16);
    defaultMarker.openPopup();
    $('latValue').textContent = lat.toFixed(6);
    $('lngValue').textContent = lng.toFixed(6);
}

// Ask the browser for the location ONCE (no background tracking)
function getLocation() {
    return new Promise((resolve, reject) => {
        if (!window.isSecureContext || !navigator.geolocation) {
            reject(new Error('Location needs a supported browser on localhost or HTTPS.'));
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (position) => resolve(position.coords),
            (error) => {
                const reasons = {
                    1: 'Location permission denied. Allow it in your browser settings and try again.',
                    2: 'Location unavailable. Turn on device location and check your connection.',
                    3: 'Location request timed out. Please try again.'
                };
                reject(new Error(reasons[error.code] || 'Could not get your location.'));
            }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    });
}

// Stop double clicks while waiting
function setBusy(value) {
    busy = value;
    ['checkInBtn', 'checkOutBtn', 'locateBtn', 'clearBtn', 'logoutBtn', 'employeeName', 'employeeId']
    .forEach((id) => { $(id).disabled = value; });
}

async function checkIn() {
    const employee = getEmployee();
    if (!employee || busy) return;
    setBusy(true);
    try {
        requireConnection();
        const date = dateKey();
        const recordRef = ref(db, `attendance/${employee.id}/${date}`);
        if ((await get(recordRef)).exists()) throw new Error('This Employee ID has already checked in today.');

        showMessage('Getting your location...');
        const coords = await getLocation();
        requireConnection();
        showMessage('Saving...');

        // A transaction writes only if no record exists, even if two devices click together
        const result = await waitFor(runTransaction(recordRef, (current) => {
            if (current !== null) return; // abort
            return {
                employeeName: employee.name,
                employeeId: employee.id,
                date,
                checkIn: new Date().toISOString(),
                checkOut: '',
                latitude: coords.latitude,
                longitude: coords.longitude,
                status: 'Present'
            };
        }, { applyLocally: false }));
        if (!result.committed) throw new Error('This Employee ID has already checked in today.');

        try { localStorage.setItem(EMPLOYEE_KEY, JSON.stringify(employee)); } catch (e) { /* optional */ }
        showOnMap(employee.name, employee.id, coords.latitude, coords.longitude);
        showMessage(`Checked in and saved. Accuracy about ${Math.round(coords.accuracy)} m.`);
    } catch (error) {
        showMessage(explain(error), true);
    } finally {
        setBusy(false);
    }
}

async function checkOut() {
    const employee = getEmployee();
    if (!employee || busy) return;
    setBusy(true);
    try {
        requireConnection();
        const recordRef = ref(db, `attendance/${employee.id}/${dateKey()}`);
        const snapshot = await get(recordRef);
        if (!snapshot.exists()) throw new Error('Check in first. No check-in found for today.');
        if (snapshot.val().checkOut) throw new Error('You have already checked out today.');

        showMessage('Saving...');
        const result = await waitFor(runTransaction(recordRef, (current) => {
            if (current === null) return current; // not cached yet: Firebase retries with server data
            if (current.checkOut) return; // abort
            return {...current, checkOut: new Date().toISOString(), status: 'Checked Out' };
        }, { applyLocally: false }));
        if (!result.committed || !result.snapshot.exists()) {
            throw new Error('Check-out failed. The record was already checked out or removed.');
        }
        showMessage('Checked out successfully.');
    } catch (error) {
        showMessage(explain(error), true);
    } finally {
        setBusy(false);
    }
}

async function locateMe() {
    const employee = getEmployee();
    if (!employee || busy) return;
    setBusy(true);
    showMessage('Getting your location...');
    try {
        const coords = await getLocation();
        showOnMap(employee.name, employee.id, coords.latitude, coords.longitude);
        showMessage('Location shown on the map. Attendance was not changed.');
    } catch (error) {
        showMessage(error.message, true);
    } finally {
        setBusy(false);
    }
}

// Refresh the status panel and the history table
function render(emptyText = 'No records yet. Check in to add one.') {
    const current = findToday($('employeeId').value.trim());

    $('attendanceStatus').textContent = !current ? 'Not checked in' : current.checkOut ? 'Checked Out' : 'Present';
    $('attendanceStatus').className = current && !current.checkOut ? 'badge present' : 'badge';
    $('checkInTime').textContent = formatTime(current && current.checkIn);
    $('checkOutTime').textContent = formatTime(current && current.checkOut);

    const body = $('historyBody');
    body.textContent = '';
    if (!records.length) {
        const cell = body.insertRow().insertCell();
        cell.colSpan = 6;
        cell.textContent = emptyText;
        return;
    }
    records.forEach((r) => {
        const row = body.insertRow();
        [r.employeeId, r.employeeName, r.date, formatTime(r.checkIn), formatTime(r.checkOut), r.status]
        .forEach((value) => { row.insertCell().textContent = value; });
    });
}

async function clearRecords() {
    if (!confirm('Delete ALL attendance records from Firebase for everyone? This cannot be undone.')) return;
    setBusy(true);
    try {
        requireConnection();
        await waitFor(remove(ref(db, 'attendance')));
        showMessage('All records cleared.');
    } catch (error) {
        showMessage(explain(error), true);
    } finally {
        setBusy(false);
    }
}

function updateClock() {
    const now = new Date();
    $('clock').textContent = now.toLocaleTimeString('en-IN');
    $('today').textContent = now.toLocaleDateString('en-IN', { dateStyle: 'full' });
}

// Bring back the last employee and their location after a page refresh
function restore() {
    try {
        const saved = JSON.parse(localStorage.getItem(EMPLOYEE_KEY));
        if (!saved) return;
        $('employeeName').value = saved.name || '';
        $('employeeId').value = saved.id || '';
        const record = findToday(saved.id || '');
        if (record) showOnMap(record.employeeName, record.employeeId, record.latitude, record.longitude);
    } catch (error) { /* ignore damaged data */ }
}

/* ===== REALTIME HISTORY ===== */

function detachHistory() {
    if (stopListening) stopListening();
    stopListening = null;
    records = [];
    restored = false;
}

function listenToHistory() {
    detachHistory(); // never keep two listeners
    render('Loading records...');
    stopListening = onValue(ref(db, 'attendance'), (snapshot) => {
        // attendance / employeeId / date  ->  one flat list, newest first
        records = Object.values(snapshot.val() || {})
            .flatMap((byDate) => Object.values(byDate))
            .sort((a, b) => String(b.checkIn).localeCompare(String(a.checkIn)));
        render();
        if (!restored) {
            restored = true;
            restore();
            render();
        }
    }, (error) => {
        records = [];
        render('Could not load records.');
        showMessage(explain(error), true);
    });
}

/* ===== LOGIN AND LOGOUT ===== */

// Show either the login card or the dashboard
function showDashboard(user) {
    $('dashboard').hidden = !user;
    $('loginCard').hidden = Boolean(user);
    $('logoutBtn').hidden = !user;
    $('userEmail').textContent = user ? user.email : '';
    if (user) map.invalidateSize(); // Leaflet must re-measure a map that was hidden
}

function resetDashboard() {
    detachHistory();
    $('employeeName').value = '';
    $('employeeId').value = '';
    $('clearBtn').hidden = true;
    $('latValue').textContent = '--';
    $('lngValue').textContent = '--';
    defaultMarker.closePopup();
    defaultMarker.setLatLng([latitude, longitude])
        .bindPopup('<b>Employee Attendance Map</b><br>Default Location: Chennai');
    map.setView([latitude, longitude], 12);
    showMessage('');
    render();
}

onAuthStateChanged(auth, async(user) => {
    resetDashboard();
    showDashboard(null);
    $('loginForm').hidden = Boolean(user);
    if (!user) {
        // keep an earlier error such as "not approved" visible
        if ($('loginMessage').textContent === 'Checking login...') showLoginMessage('');
        return;
    }
    showLoginMessage('Checking access...');
    try {
        const staffData = (await get(ref(db, `staff/${user.uid}`))).val();
        if (auth.currentUser?.uid !== user.uid) return;

        if (!staffData || staffData.approved !== true) {
            showLoginMessage('This account is not approved yet.', true);
            await signOut(auth);
            return;
        }

        if (staffData.role !== 'employee' && staffData.role !== 'admin') {
            showLoginMessage('Invalid staff role.', true);
            await signOut(auth);
            return;
        }

        showLoginMessage('');
        showDashboard(user);
        $('clearBtn').hidden = staffData.role !== 'admin';
        listenToHistory();
    } catch (error) {
        showLoginMessage(`${explain(error)} Reload the page to retry.`, true);
        $('logoutBtn').hidden = false;
    }
}, (error) => showLoginMessage(explain(error), true));

$('loginForm').addEventListener('submit', async(event) => {
    event.preventDefault();
    $('loginBtn').disabled = true;
    showLoginMessage('Logging in...');
    try {
        await signInWithEmailAndPassword(auth, $('email').value.trim(), $('password').value);
        $('password').value = '';
    } catch (error) {
        showLoginMessage(explain(error), true);
    } finally {
        $('loginBtn').disabled = false;
    }
});

$('logoutBtn').addEventListener('click', async() => {
    try {
        await signOut(auth);
        localStorage.removeItem(EMPLOYEE_KEY);
        showLoginMessage('Logged out.');
    } catch (error) {
        showMessage(explain(error), true);
    }
});

// Firebase connection state
let warningTimer = setTimeout(showOffline, 5000);

function showOffline() {
    $('connectionStatus').textContent = 'Not connected to Firebase. Check your internet connection.';
    $('connectionStatus').hidden = false;
}
onValue(ref(db, '.info/connected'), (snapshot) => {
    connected = snapshot.val() === true;
    clearTimeout(warningTimer);
    if (connected) $('connectionStatus').hidden = true;
    else warningTimer = setTimeout(showOffline, 3000);
});

$('checkInBtn').addEventListener('click', checkIn);
$('checkOutBtn').addEventListener('click', checkOut);
$('locateBtn').addEventListener('click', locateMe);
$('clearBtn').addEventListener('click', clearRecords);
$('employeeId').addEventListener('input', () => render());

updateClock();
setInterval(updateClock, 1000);