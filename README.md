# Delaware Sports

Tournament maker with live scoring for table tennis, badminton, pickleball, tennis, carrom, darts, pool and other sports.
The standard team cup format is 2 teams of 6, 5 rounds, 28 matches, 80 points. Matches are one game to 21 and best of 3 in the final; the admin can choose 1, 3, 5 or 7 games for each round. The points for a win do not change.

- **Scores**: live team score, race to 41, matches in play, round-by-round results
- **Matches**: lineups checked against the rules, a one-tap legal draw for rounds 1 to 4, and a full-screen umpire view with undo and serve tracking
- **Teams**, **MVP** and **Rules**
- **Admin**: create, edit, delete and switch tournaments; set name, year, date, venue and the whole format
- **Sharing**: a link per tournament (`#delaware-smash-2027`), calendar file with reminders, and one-page pictures for invites, reminders, new dates and cancellations

## Tournament types

Chosen when the admin creates a tournament, each with its own options:

- Laver Cup style (two teams)
- Singles or doubles knockout (2 to 32 entries, byes for the top seeds)
- Singles or doubles round robin (3 to 12)
- Singles or doubles groups, then knockout (6 to 32)

In singles and doubles events every match is set from the list of players, and the number of places follows the list. Doubles pairs
are made at random; the admin or scorers can shuffle them before play, or swap players at any time, and the matches follow. The admin can change
the draw on the pyramid, in the groups or between round robin rounds, and the lineups of a team cup; live and finished matches are locked. The live page shows
the knockout as a pyramid, or a one-screen grid, the table and every match of a round robin. The invite shows the same matches before the start. The red and blue scoreboard is only for the Laver Cup style. Its page and invite show every round as a pyramid under the cup; names stay hidden until the teams are final.

Every type is available for every sport. Each sport starts from its usual or official scoring (`sports.js`). Group order follows
the ITTF method: match points, then only the matches between those level.

## Files

| File | What it holds |
| --- | --- |
| `rules.js` | Format, scoring, lineup limits, clinch and tie-break logic (no page code) |
| `poster.js` | Draws the shareable pictures |
| `sports.js` | Scoring rules, wording and defaults for each sport |
| `events.js` | Knockout, round robin and group events: brackets, tables and match rules |
| `app.js` | Screens, actions and database sync |
| `index.html` | Page shell and styles |
| `config.js` | Supabase address and public key |
| `supabase/setup.sql` | Tables, security rules and the admin login |
| `smash-photo.jpg`, `photo-*.jpg` | AI-made photo for each sport on the shareable pictures. `photo-arena.jpg` with the sport’s name is used until a sport has its own |
| `memories.jpg` | Cartoon group picture on the Scores page |
| `trophies.jpg` | This year's trophies on the Scores page |
| `tests/` | Rules tests: `node --test tests/*.test.js` |
| `invite/index.html` | The separate invite link. Its title, text and picture are what WhatsApp shows; update them for each tournament |

## Live site

GitHub Pages publishes `main` at https://delaware-sports.github.io/ds/

- Anyone with the link watches live, with no sign-in.
- One admin password manages every tournament and can change everything. Change it in Admin, Change password.
- The admin can make a 6-digit PIN for each tournament, made when it is created (Edit, Invite and PIN). Whoever signs in with it sees and manages only that
  tournament: they cannot create, delete or restore one, choose which is live, see the PIN or change the password. The database enforces this.
- The admin, or whoever has the PIN, can end a tournament once it has started (Admin, or Edit, End). Every score so far is kept and stays public, even of matches not finished, but the PIN can no longer
  open or change it. Only the admin can edit or reopen it. The database enforces this.
- There are two ways to sign in, both at the bottom of every page: the admin password, or a tournament's PIN. The captains or whoever keeps
  score use the PIN. The earlier 4-digit captain and scorer codes are retired.

## Database

Supabase, in tables starting with `ds_`. Run `supabase/setup.sql` once in the SQL Editor after putting the admin
password at the top. After an update, run it again as it is: the password, codes, PINs and scores stay. If the password is
forgotten, run it with a new one at the top. Never commit real passwords here.
The key in `config.js` is public by design: it can only read. Saving goes through `ds_write`, which needs the admin's sign-in, a tournament's admin PIN or a captain's code.
The admin creates the first tournament in the app; nothing is shown before that.
Until the tables exist, the site runs in practice mode and keeps scores on that device only.
Use one scorer per match: if two people score the same match at once, the last tap wins.

## House choices not set by the official rules

- Serve changes every 5 points (editable in Admin), and every point from 20–20.
- The cup is shown as clinched once the other team cannot catch up. Remaining matches can still be played.
- The deciding singles match carries no points. Its winner takes the cup.

## Android app

`android/` holds the Android app: it shows the live site and adds picture sharing and automatic reminders. Build with `android/build-apk.sh`. The signing key is kept outside this repo.
