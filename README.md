# Employee Attendance System

A college mini project: staff log in, employees check in and out, and the check-in location is shown on an OpenStreetMap map. Records are stored in Firebase Realtime Database.

## Features
- Email/password login and logout
- Check In / Check Out with validation; one check-in per Employee ID per day
- Realtime attendance history
- One-time location capture (no background tracking)
- Admin-only "Clear records"
- Connection, permission and login error messages

## Technology
HTML, CSS, JavaScript (ES modules), Firebase 13.4.0 (modular CDN), Leaflet 1.9.4, OpenStreetMap, Geolocation API

## Database structure
```
staff/<auth uid>: "admin" or "staff"
attendance/<employeeId>/<YYYY-MM-DD>/
    employeeName, employeeId, date, checkIn, checkOut,
    latitude, longitude, status ("Present" or "Checked Out")
```

## Firebase setup
1. Open https://console.firebase.google.com and select **live-employee-tracking**.
2. **Realtime Database**: open it from the left menu. If none exists, create one in **locked mode** and make sure its URL matches `databaseURL` in `script.js`.
3. **Authentication > Sign-in method**: enable **Email/Password**. Under **Settings > User actions**, turn off user sign-up.
4. **Authentication > Users**: add a user, then copy its **User UID**.
5. **Realtime Database > Data**: at the root add a child `staff`, inside it a child whose key is the UID and whose value is `admin` (or `staff`), as a string.
6. **Realtime Database > Rules**: paste the rules below and click **Publish**.

The configuration is already in `script.js`. The web API key only identifies the project; the rules are what protect the data.

## Security rules
```json
{
  "rules": {
    "staff": {
      "$uid": { ".read": "auth != null && auth.uid === $uid" }
    },
    "attendance": {
      ".read": "auth != null && root.child('staff').child(auth.uid).exists()",
      ".write": "auth != null && root.child('staff').child(auth.uid).val() === 'admin' && !newData.exists()",
      "$employeeId": {
        "$date": {
          ".write": "auth != null && root.child('staff').child(auth.uid).exists() && newData.exists() && (!data.exists() || data.child('checkOut').val() === '')",
          ".validate": "$employeeId.matches(/^[A-Z0-9-]{2,20}$/) && newData.hasChildren(['employeeName','employeeId','date','checkIn','checkOut','latitude','longitude','status']) && newData.child('employeeId').val() === $employeeId && newData.child('date').val() === $date && ((!data.exists() && newData.child('checkOut').val() === '' && newData.child('status').val() === 'Present') || (data.exists() && newData.child('checkOut').val() !== '' && newData.child('status').val() === 'Checked Out' && newData.child('employeeName').val() === data.child('employeeName').val() && newData.child('checkIn').val() === data.child('checkIn').val() && newData.child('latitude').val() === data.child('latitude').val() && newData.child('longitude').val() === data.child('longitude').val()))",
          "employeeName": { ".validate": "newData.isString() && newData.val().length >= 2 && newData.val().length <= 50" },
          "employeeId": { ".validate": "newData.isString()" },
          "date": { ".validate": "newData.isString() && newData.val().length === 10" },
          "checkIn": { ".validate": "newData.isString() && newData.val().length <= 30" },
          "checkOut": { ".validate": "newData.isString() && newData.val().length <= 30" },
          "latitude": { ".validate": "newData.isNumber() && newData.val() >= -90 && newData.val() <= 90" },
          "longitude": { ".validate": "newData.isNumber() && newData.val() >= -180 && newData.val() <= 180" },
          "status": { ".validate": "newData.isString()" },
          "$other": { ".validate": false }
        }
      }
    }
  }
}
```

## Run in VS Code
1. Open the `Employee-Attendance-System` folder.
2. Install the **Live Server** extension.
3. Right-click `index.html`, choose **Open with Live Server** (opening the file directly will not work).
4. Log in and allow location access. Internet is required.

If login reports an unauthorized domain, add `127.0.0.1` under **Authentication > Settings > Authorized domains**.

## Testing
| Test | Steps | Expected |
|---|---|---|
| Login | Wrong password, then correct one | Error, then dashboard |
| Check in | Valid name and ID, Check In | Status Present, row added, marker moves |
| Duplicate | Check In again | Rejected |
| Check out | Check Out | Same row shows Checked Out |
| No check-in | Check Out with a new ID | Error |
| Invalid details | Leave fields blank | Validation message |
| Location denied | Block location, use a new ID | Error, no record |
| Realtime | Open two tabs, check in on one | Other tab updates by itself |
| Offline | DevTools > Network > Offline | Warning appears, actions are refused |
| Logout | Log out | Dashboard and records hidden |

If the offline test shows no warning, turn off Wi-Fi instead: DevTools does not always drop an open database connection.

## Verify the data
Open **Realtime Database > Data** and expand `attendance > EMP001 > today's date`. After check-out, `checkOut` is filled and `status` is `Checked Out`.

## Limitations
- One staff login can check in any Employee ID; accounts are not linked to employees.
- Every approved staff account can see all records, including locations.
- Times come from the device clock, and browser location can be simulated. No office geofence.
- Check Out works only on the same date as Check In.
- Old LocalStorage records are not moved to Firebase.
