# LCTT: Delaware Table Tennis Cup

Live scoring for a Laver Cup style team event: 2 teams of 6, 5 rounds, 28 matches, 80 points.

- **Scores**: live team score, race to 41, matches in play, round-by-round results
- **Matches**: lineups checked against the rules, a one-tap legal draw for rounds 1 to 4, and a full-screen umpire view with undo and serve tracking
- **Teams**, **MVP** and **Rules**

## Files

| File | What it holds |
| --- | --- |
| `rules.js` | Format, scoring, lineup limits, clinch and tie-break logic (no page code) |
| `app.js` | Screens, actions and database sync |
| `index.html` | Page shell and styles |
| `tests/` | Rules tests: `node --test tests/*.test.js` |

## Database

The live app is published as a Claude artifact and uses its built-in realtime database:
`teams/a`, `teams/b`, `settings/cup`, and one document per match (`matches/r1s1` … `matches/r5d2`, `matches/tb`).
Use one scorer per match: if two people score the same match at once, the last tap wins.

Opened outside Claude (for example with `python3 -m http.server`), the app runs in practice mode and keeps
scores in that browser only. To host it elsewhere with shared scores, replace the `backend.write` function and the
`receive` calls in `connect()` (`app.js`) with your own database.

## House choices not set by the official rules

- Serve changes every 5 points (switchable to 2 on the Rules tab), and every point from 20–20.
- The cup is shown as clinched once the other team cannot catch up. Remaining matches can still be played.
- The deciding singles match carries no points. Its winner takes the cup.
