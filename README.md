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
| `config.js` | Supabase address and public key |
| `supabase/setup.sql` | Tables, security rules and scorer logins |
| `memories.jpg` | Cartoon group picture on the Scores page |
| `trophies.jpg` | This year's trophies on the Scores page |
| `tests/` | Rules tests: `node --test tests/*.test.js` |

## Live site

GitHub Pages publishes `main` at https://vharsh62-bot.github.io/LCTT/

- Anyone with the link watches live, with no sign-in.
- Four scorer logins (two per team) can change lineups and scores.

## Database

Supabase, in tables starting with `lctt_`. Run `supabase/setup.sql` once in the SQL Editor after putting the four
passwords at the top. Run it again to change passwords; scores are kept. Never commit real passwords here.
The key in `config.js` is public by design: it can only read. Saving goes through `lctt_write`, which needs a scorer sign-in.
Until the tables exist, the site runs in practice mode and keeps scores on that device only.
Use one scorer per match: if two people score the same match at once, the last tap wins.

## House choices not set by the official rules

- Serve changes every 5 points (switchable to 2 on the Rules tab), and every point from 20–20.
- The cup is shown as clinched once the other team cannot catch up. Remaining matches can still be played.
- The deciding singles match carries no points. Its winner takes the cup.
