# Abs Interval Timer

A mobile-first interval workout timer built as a static PWA in plain HTML, CSS, and JavaScript. No build step, no backend, no external dependencies.

## Deploy to GitHub Pages

1. Push this folder to a repository (or copy it into a project subfolder).
2. In repository **Settings → Pages**, set **Source** to a branch and the root (or the subfolder containing `index.html`).
3. Open `https://<username>.github.io/<repo>/` — all paths are relative, so it works under any project path.

The first visit caches the app shell and `workouts.json` for offline use. After that it opens and runs in airplane mode.

## Adding or editing workouts

Edit `workouts.json` only — no code changes needed. Changes appear on the next reload (network-first fetch for `workouts.json`).

```json
{
  "defaults": { "work": 40, "rest": 20, "rounds": 2 },
  "workouts": [
    {
      "id": "my-workout",
      "name": "My Workout",
      "work": 30,
      "rest": 15,
      "rounds": 3,
      "moves": [
        "Plank",
        { "name": "Hollow hold", "note": "tuck knees to make it easier" },
        { "name": "Mountain climbers", "work": 20, "rest": 10 }
      ]
    }
  ]
}
```

- `defaults` sets `work` and `rest` (seconds) and `rounds` for all workouts.
- Any `work`, `rest`, or `rounds` on a workout overrides the defaults for that workout.
- Any `work` or `rest` on a move overrides the workout's values for that move.
- A move can be a plain string or an object with `name`, optional `note`, and optional `work`/`rest`.
- The final rest is included in the displayed total time.

`workouts.json` is validated on load. If it is invalid, a clear error is shown and the last valid copy (saved in `localStorage` under `abs.lastGoodWorkouts`) is used instead.

## Features

- Timestamp-based countdown that stays accurate across backgrounding and screen sleep.
- Distinct work (orange) and rest (blue) color themes, plus a paused state.
- Web Audio beep for the last 3 seconds of each interval and a transition cue at phase changes.
- Speech synthesis announces the next move (toggleable with the speaker button).
- Screen Wake Lock, re-acquired when the page becomes visible again.
- Pause/resume, previous/restart interval, and skip.
- History stored in `localStorage` with `abs.`-prefixed keys, keyed to workout id, with a JSON export via the share sheet (falling back to a download).
