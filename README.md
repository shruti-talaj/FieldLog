# FieldLog

**Works without signal.** FieldLog is an offline-first React Native application for field agents recording shop visits. It saves locally before attempting synchronization, so losing connectivity does not prevent an agent from completing their work.

## Quick start

**Prerequisites:** Node.js 22.13+ and npm. To run on a physical phone or emulator, use a compatible Expo Go installation or Android Studio.

Clone the repository, open a terminal in its root (the folder containing `package.json`), and run:

```sh
node scripts/run.cjs
```

The launcher installs the locked dependencies on the first run (or when the lockfile changes), then starts Expo. Scan the QR code with Expo Go or press **a** to open a configured Android emulator.

For the browser version, use:

```sh
node scripts/run.cjs --web
```

Other options: `--android`, `--ios` (macOS), and `--clear` to reset the bundler cache. Run `node scripts/run.cjs --help` for usage. The first installation requires internet access. The launcher uses the committed lockfile and works without changing PowerShell's execution policy.

## Screenshots

The screenshots below were captured from the running React Native web build at a mobile viewport, using sample visit data.

<table>
  <tr>
    <td align="center"><strong>Visit dashboard</strong></td>
    <td align="center"><strong>Log a visit</strong></td>
    <td align="center"><strong>Recovered draft</strong></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/screenshots/dashboard.png" width="260" alt="FieldLog dashboard showing offline mode and a pending visit"></td>
    <td valign="top"><img src="docs/screenshots/visit-form.png" width="260" alt="Visit form with selected outcome and optional notes"></td>
    <td valign="top"><img src="docs/screenshots/draft-recovery.png" width="260" alt="Dashboard showing an unfinished visit restored from local storage"></td>
  </tr>
</table>

## Product highlights

- **Today's visits:** a dashboard with visit counts, sync progress, connectivity status, and filters for All, Pending, and Synced records.
- **Fast visit entry:** shop name and outcome are required; visit notes are optional. All records are saved locally first.
- **Reliable sync:** automatic retry with capped exponential backoff, manual retry when connected, and stable visit IDs to prevent duplicate server receipts.
- **Delivery trail:** local save time, queue status, and acknowledgment time are visible for each visit.

### Visit Continuity — the differentiator

FieldLog protects unfinished work as well as submitted records. Each form edit is queued for local persistence, and the status indicator confirms the most recent completed write. After an interruption, the agent can resume a saved draft directly from the dashboard. Submitting the visit and clearing the draft happen in the same serialized storage write, preventing a stale draft from reappearing after a successful submission.

## Implementation

| Layer | Technology / responsibility |
| --- | --- |
| Client | React Native, Expo SDK 58 |
| UI | Native components, Expo Ionicons |
| Local persistence | AsyncStorage; browser storage in web preview |
| Connectivity | NetInfo on mobile; online/offline events on web |
| Sync | Local mock endpoint, retry queue, stable visit IDs |
| Tests | Node.js built-in test runner; no additional testing framework |

```text
fieldlog/
├── App.js                 # Dashboard, form, and lifecycle wiring
├── app.json               # Expo configuration
├── index.js               # Application entry point
├── src/
│   ├── visits.js          # Store, validation, drafts, retry engine
│   ├── runtime.js         # Native storage and sync adapters
│   └── mockApi.js         # Idempotent simulated endpoint
├── scripts/
│   └── run.cjs            # Cross-platform setup and launcher
├── tests/
│   └── visits.test.js     # Automated logic tests
├── docs/
│   └── screenshots/       # Screenshots of the running app
├── package.json
├── package-lock.json
└── README.md
```

### How offline synchronization works

```text
Visit saved locally → Pending → Mock endpoint
                                   │
                       Failure ────┤──── Acknowledgment
                          ↓        │             ↓
                    Retry later ───┘           Synced
```

Visits and the in-progress draft are stored together in a versioned local document. A single write queue prevents draft edits, new visits, and sync acknowledgments from overwriting one another. Only a successful local write changes the visible saved state. The store reads the original array-only format and migrates it on the next write.

The mock endpoint deliberately fails an initial attempt to demonstrate retry behavior; accepted payloads and receipts are retained locally. A repeated visit ID returns the same receipt. The foreground retry loop checks every two seconds and honors backoff after failures.

## Testing and verification

```sh
npm test
```

In Windows PowerShell, use `npm.cmd test` if script execution is blocked.

| Check | Result |
| --- | --- |
| One-command launcher | Passed: clean dependency installation and Expo web server startup on Linux |
| Automated tests | 19 passed; includes omitted, blank, and whitespace-only notes |
| Expo dependency alignment | Passed using local SDK manifest |
| Android bundle export | Passed (not an APK or device launch) |
| Web bundle export | Passed |
| Browser workflow | Passed: required-field validation, optional notes, offline save, draft recovery, reconnection and filtering |
| Windows launcher / native Android device | Pending direct verification; Windows and Android SDK/ADB unavailable in this environment |

The tests cover persistent offline saves, retry and backoff, interrupted sync, concurrency and idempotency, draft recovery, atomic submission, validation, and date filtering.

### Manual review checklist

1. Go offline and log a visit with a shop name and outcome. Leave notes blank.
2. Confirm that the visit is listed as Pending and has a local save timestamp.
3. Restore connectivity; confirm automatic retry and a final Synced status.
4. Start another form, wait for **Draft saved**, then close and reopen the app. Resume the draft and submit it.
5. Confirm the draft disappears without a duplicate visit and the status filters work.

For a fully offline native cold-start check, build and install a local release app with Android Studio's SDK and JDK:

```sh
npx expo run:android --variant release
```

Expo Go may depend on Metro for a development bundle after a cold restart.

## Scope and next improvement

This is a take-home demo, not a production backend. It supports one unfinished draft, retries while the app is active, and uses a local simulated API. AsyncStorage is unencrypted; use non-sensitive sample data. A draft is recoverable after its storage write completes, not before.

With more time, I would move to a SQLite-backed outbox and an authenticated, idempotent server API to support larger visit histories and resilient synchronization.

---

**Development note:** Keep `package-lock.json` committed and use the launcher or `npm ci` rather than regenerating the lockfile. Inspect audit reports with `npm audit`; do not force incompatible SDK upgrades.
