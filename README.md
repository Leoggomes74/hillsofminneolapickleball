# Pickleball Tournaments — Hills of Minneola

Live tournament site. Everything is stored server-side, so every visitor with
the link sees the same schedule and the same scores.

## Files

- `index.html` — shell and styles (no build step)
- `app-core.js` — schedule generation, formats, standings, knockout, court order
- `app-views.js` — all screens
- `app-state.js` — state, API calls, events, **the passcode constant**
- `api/data.js` — serverless function: tournaments, events, event types, scores, comments
- `package.json` — marks the API route as an ES module
- `vercel.json` — caching headers

## Data model

```
db
├── eventTypes[]        maintainable master table (Men's Singles, Mixed Doubles, …)
└── tournaments[]
    ├── name, director, date, time, locked, archived
    ├── order[]         one court sequence across every event
    ├── notes[]         public comments (Say tab)
    ├── events[]        one per event type in this tournament
        ├── eventTypeId, date, time
        ├── regOpen, maxTeams          public self-registration
        ├── poolCount, knockout, poolFormat, koFormat, finalFormat
        ├── teams[]     name + players + pool + registered
        └── results{}   scores for this event only
```

Older data upgrades itself on first read: a pre-existing tournament becomes a
single event matching its old category, with its scores intact.

## Event types

Home screen → **⚙ Manage event types** (passcode). Ships with Men's Singles,
Women's Singles, Men's Doubles, Women's Doubles and Mixed Doubles. You can
rename any of them, flag a type as singles (one player per entry) or doubles,
and add your own. A type that is used by any tournament cannot be deleted.

## Tournaments and events

**+ Create tournament** (passcode) is three steps:

1. **Tournament** — name, director, start date and time.
2. **Event types** — add one or more events. Each event has its own date, start
   time, number of teams/players, number of pools, pool game format, knockout
   on/off, and semifinal/final formats.
3. **Entries** — the roster for each event: add or remove entries, edit names,
   and tap pool letters to move an entry. Self-registered entries carry a green
   dot.

## Self-registration

Each event has **Let people register themselves** (on by default) and an
optional maximum. When it is on, anyone can open the tournament, pick the event
from the chip row, and register on the **Teams** tab: team name, their name and
their partner's name — no passcode. The entry lands in the roster and in the
emptiest pool, so the schedule, standings and bracket update immediately.

Rejected automatically: duplicate team names, a player who is already entered in
that event, and anything past the maximum. The panel disappears when the event
is full, registration is closed, or the tournament is locked.

Organizers correct or delete any registration in **⋯ → Edit setup & events →
Entries**.

Each event generates its own round robin and bracket:

- 1 pool → top four to the semifinals (1v4, 2v3)
- 2 pools → semifinals cross over (A1–B2, B1–A2)
- 3+ pools → pool winners, filled to four by the best runners-up on differential
- Knockout off → pool play only, winner is top of the table

On the tournament screen, a chip row switches between events. Now, Groups,
Bracket, Teams and Recap are per event; Order, Say and Info cover the whole
tournament.

## Court order

All events share the same courts, so the **Order** tab shows one running order
for the entire tournament. The automatic order is planned on your courts: it
estimates each game's length from its format (about 13 min to 11, 19 min to 15,
35 min best of 3), respects each division's courts and start time, and fills
each court as it frees up so that, in this balance:

- nobody plays two games in a row (players are matched by name, so someone in
  two divisions counts once),
- each court switches to a different division when another one can use it,
- the day ends as early as possible.

A back-to-back game is only accepted when avoiding it would make the day more
than about 10 minutes longer. Pool play still finishes before the semifinals,
third place and finals (unless setup says otherwise), and games already played
stay at the top when you rebuild mid-event. "One division at a time" works as
before. Under the button, the Order tab shows the estimated playing time and how
many pool games are still back to back.

Use ▲▼ to move any match (passcode required) — the manual sequence
is saved per tournament and survives edits; new matches append to the end.
Courts follow the order: each game goes to the allowed court that frees up first.
**Rebuild automatic order** resets it. Tapping a row opens that match's score
sheet.

## Printable score sheets

**Order** tab → **⎘ Printable score sheets**. One line per match in court order:
number, event type, stage, both entries on a dotted write-on line, empty boxes
for the score (three when the format is best of 3), and blanks for Court, Time
and Initials. Print strips the app chrome and prints full-width black-on-white.

## Who can do what

| | Visitor | Organizer (passcode) |
| --- | --- | --- |
| View schedule, standings, brackets, recap | ✓ | ✓ |
| Leave a comment on **Say** | ✓ | ✓ |
| Register a team for an open event | ✓ | ✓ |
| Enter or edit scores | | ✓ |
| Create / edit / duplicate / lock / archive / delete tournaments | | ✓ |
| Add or edit event types | | ✓ |
| Change the court order | | ✓ |
| Remove a comment | | ✓ |

Every write except posting a comment is checked **on the server**, not in the
browser.

## Deploy (about 5 minutes)

1. **Push these files** to your repo root (or drag the folder onto vercel.com/new).
2. **Add a store.** Vercel dashboard → your project → **Storage** →
   **Create Database** → **Upstash Redis** (this is what "Vercel KV" is now) →
   Free plan → connect it to this project. That adds the env vars the API route
   needs (`KV_REST_API_URL` / `KV_REST_API_TOKEN`, or the `UPSTASH_…` equivalents).
3. **Set the organizer passcode** (next section) — required.
4. **Redeploy** so the new env vars are picked up.

## Setting the passcode

The organizer passcode lives in **one place only: Vercel**. The page never
contains it; it asks the server whether a code is right. There is no default —
until `SCORE_PASSCODE` is set, nobody can make organizer changes.

1. Open your project on **vercel.com** → **Settings** → **Environment Variables**.
2. Key: `SCORE_PASSCODE`  Value: **4 to 12 digits** (6 or more is safer).
   Type the code on the keypad, then tap **Enter**.
   Don't reuse an old code, and don't put it in any file in this repo.
3. Tick **Production** → **Save**.
4. **Deployments** tab → **⋯** on the newest deployment → **Redeploy**.
   Environment variables only take effect on a new deployment.

Each tournament can also have its own **results passcode**, 4 to 12 digits (set in
tournament setup) that only enters and clears scores for that tournament.
Scorekeepers type it, then tap **Enter**. It must differ from the organizer
passcode.

## How it works

- Anyone can read; writing requires the passcode, checked server-side.
- The page re-fetches every 10 seconds and whenever it regains focus, so
  spectators see scores appear without reloading. Auto-refresh pauses while you
  are typing in any field.
- If the server is unreachable the badge turns **RETRY** and the app falls back
  to that device's cached copy.

## Saving, backups and restoring

- **No lost saves.** Every save only goes through if nobody else saved since it
  read the data; otherwise it re-reads and tries again (up to 10 times). If the
  server is very busy, the page shows "Busy — please try again" instead of
  losing anything.
- **Never overwritten blindly.** If the stored data is ever unreadable or
  missing, the server refuses to save and returns an error instead of
  replacing it with fresh data. Restore a backup (below).
- **Daily backups.** The first save of each day (UTC) copies the previous data
  to `hom:backup:YYYY-MM-DD`, kept for 30 days.

To restore: Vercel → project → **Storage** → your Redis database → open it in
Upstash → **CLI**, then run (with the date you want):

    COPY hom:backup:2026-12-14 hom:db REPLACE

## Preview deployments are read-only

Only the Production deployment can change anything. Preview deployments (and
`vercel dev`) show the live data but refuse every save, registration, comment
and passcode with "This is a preview copy of the site — it can't save." They
don't touch the database at all, not even the passcode counters.

## Limits

| What | Limit |
| --- | --- |
| Wrong passcodes, per device | 10 per 15 minutes |
| Wrong results passcode, per tournament | 50 per hour (organizer passcode still works) |
| Wrong organizer passcode, all devices | 1,000 per day |
| Registration / waitlist, per device | 8 per 10 minutes |
| Comments, per device | 6 per 10 minutes |
| Waiver signatures, per device | 30 per 10 minutes |
| Waiver code requests, per device | 10 per 10 minutes |
| Waiver codes to one email | 4 per hour (150 per club per hour) |
| Comment emails to the director, total | 30 per hour |

Organizers (correct passcode) are never held by the form limits. Players on
one shared Wi-Fi count as one device.

## Organizations (DinkCup)

On every screen people see, an organization is called a **club** ("Find your club",
"New club"). Behind the scenes (code, data keys, server actions, this README) it stays "organization".

**Addresses**

- `/<link-name>` (for example `/hills-of-minneola`): that organization's tournaments.
  Every DinkCup page's browser tab ends with "DinkCup Tournament" (for example
  "Christmas Cup · Hills of Minneola · DinkCup Tournament"); the original site keeps its old title.
  The organization's name is the heading; its passcode and the browser's saved copy
  belong to that organization only. Capitals and a trailing slash are tidied
  (`vercel.json`: `trailingSlash: false` plus a rewrite of one-word addresses to `index.html`;
  real files always win over the rewrite).
- `/`: the DinkCup landing page (search by name or city) **once at least one organization
  exists**. Until then `/` is the original Hills site, exactly as before, so uploading
  these pages early changes nothing for visitors.
- An unknown link name shows "Not found" with a button to the list.
- Each phone remembers the last club it opened: plain `dinkcup.com` goes straight there.
  `dinkcup.com/?clubs` (the "All clubs on DinkCup" link) always shows the list.
- `app-org.js` holds the organization and landing-page code.

**Administrator screens: `/admin`**

Sign in with `DINKCUP_ADMIN_PASSCODE` (kept only for that browser visit). Then:

- see every organization (listed or hidden), its link, and how many tournaments it holds;
- **New organization**: name, link name (suggested from the name; can't change later),
  city, state, shown on the public list or not, organizer passcode (typed twice);
- **Edit**: name, city, state, listed/hidden;
- **Passcode**: replace an organization's organizer passcode (the old one stops at once);
- **Copy Hills data**: copies the original site's data into an organization that has none,
  then shows the original and the copy side by side. The original is only read. It can
  happen once: after that the button disappears and the server refuses another copy.
  From that moment the original data is frozen (`hom:moved` holds the link name): it refuses
  changes, and pages on the original site go to the organization by themselves, keeping
  `?waiver=` links working. To roll back, `DEL hom:moved` in the Upstash console.
- A tournament's results passcode can never equal its organization's organizer passcode:
  setting such a passcode, or copying data that would cause it, is refused.

**Server**

- **No organization named** (today's site): the original store `hom:db`, opened by
  `SCORE_PASSCODE`. Nothing about it changed.
- **`/api/data?org=<link-name>`**: that organization's own store `org:<link-name>:db`,
  with its own save stamp, daily backups (`org:<link-name>:backup:YYYY-MM-DD`),
  form limits and comment-email cap. Its organizer passcode is stored only as a
  salted scrypt hash in the organization list (`dc:orgs`), never in plain text.
- **`DINKCUP_ADMIN_PASSCODE`** (Vercel environment variable, 4–12 digits, Production only):
  the DinkCup administrator passcode. It opens every organization and is the only
  passcode for the organization actions below. Unset, those actions are switched off.
  Set it only in Vercel — never in a file or a chat.
- **Wrong guesses**: the per-device limit (10 per 15 minutes) is shared across all
  organizations; each organization has its own daily total; administrator misses
  have their own daily total (`dc:fail:admin`).

Organization actions (POST `/api/data`, `pin` = administrator passcode):

| action | does |
|---|---|
| `orgCheck` | confirms the administrator passcode |
| `orgList` | every organization, listed or not |
| `orgCreate` | `slug` (link name: lowercase letters, numbers, dashes), `name`, `city`, `state`, `listed`, `passcode` |
| `orgUpdate` | change `name`, `city`, `state`, `listed` (the link name can't change) |
| `orgSetPasscode` | new organizer `passcode` |
| `orgCopyLegacy` | copies the original store into an organization that has no data yet; the original is only read. Returns both counts side by side (`same: true` when they match) |

Public: `GET /api/data?orgs=1` lists the listed organizations (name, link name, city, state).

## Repeated round robin (pool play)

Each pool division has **Times to play the round robin** (1×, 2× or 3×; default 1×) in setup →
Divisions. With 2× or 3×, each pair in a pool plays again after the first round robin, with the
two teams swapped; game ids gain `-R2`, `-R3` (the first time keeps its original ids, so existing
divisions don't change). Labels read "Match 13 · Group A · 2nd round robin". All games count in
the standings, and the knockout starts after every pool game is finished. Stored as
`poolRepeat` on the division (1 for single elimination and the individual round robin).

## Club waiver, disabling and deleting clubs

- **Club waiver:** `waiverTemplate` on the club (organizers: Home → Club waiver; action `clubWaiver`;
  "" = the app's standard text). A tournament with no `waiverText` uses it. The first signature
  copies it into the tournament (`waiverText`, `waiverFromClub: true`), so later template changes
  never change a signed waiver. Edit setup → Registration: "Club's waiver" or "Own text for this
  tournament". Players sign once per tournament, as before.
- **Disable a club** (/admin → Edit → Disable club; `orgUpdate` with `disabled`): hidden from the
  public list; every request to the club, its organizers' included, needs the DinkCup
  administrator passcode (wrong tries are limited). Nothing is deleted. Enable it again the same way.
- **Delete a club** (/admin → Edit → Delete club; `orgDelete`): type the link name to confirm.
  Removes every `org:<link>:*` key (data, stamp, backups, counters) and the club from the list.
  Permanent. The club holding the original data (`hom:moved`) can't be deleted.
- **Comments:** organizers remove comments on the Say tab; a "sign in to remove comments" link
  appears there before the passcode is entered.

## Club players (Player Master)

Each club keeps one list of its players (`players` in the club's data).

- **Linking:** every save of a club links each name on a team or waitlist to a player record
  (`team.pids[i]` belongs to `team.players[i]`), matched ignoring capitals, accents and
  punctuation. A new name creates a record. New registrations and waitlist sign-ups are saved
  with the club's spelling of a matching name; past tournaments keep the spelling they had.
- **First open:** a club without a list gets one built from all its tournaments (names only).
- **Waivers:** contact details are never copied from waivers automatically (a waiver can carry
  someone else's details). Each player's page lists their signed waivers with contact details,
  newest first; **Use these** fills the form for the organizer to check and save.
  `playerClearWaiverCopies` removes details that match any waiver (clean-up of earlier copies).
- **Privacy:** the public data has names only; email, phone, emergency contact and rating are
  sent only with the organizer passcode.
- **Organizer actions:** `playerAdd`, `playerUpdate` (renaming changes the name on teams,
  waitlists, automatic team names, byes, mixer schedules and waivers), `playerMerge`
  (same, then removes the merged player and keeps contact details from both), `playerDelete`
  (only players on no team), `playerNotDup` (hides a pair from the duplicate review), `playerClearWaiverCopies`.
- **Screen:** Home → Club players (shown only after the organizer passcode has been entered): search, add, edit, history, merge,
  possible duplicates. Name boxes in registration, the waitlist and team editing suggest club names.
- Waivers are still signed once per tournament.

## API

`GET /api/data` → `{ t, db }`

`POST /api/data` with `{ action, pin, … }`:

| Action | Payload | Passcode |
| --- | --- | --- |
| `score` / `clearScore` | tournamentId, eventId, id, a, b, status | ✓ |
| `create` / `update` | tournament {…, events[]} | ✓ |
| `duplicate` / `remove` / `restore` / `purge` / `lock` / `setDefault` | tournamentId | ✓ |
| `setOrder` | tournamentId, order[] | ✓ |
| `addEventType` / `renameEventType` / `removeEventType` | id, name, singles | ✓ |
| `note` | tournamentId, who, text | — |
| `register` | tournamentId, eventId, team, p1, p2 | — |
| `removeNote` | tournamentId, id | ✓ |


## Email
DinkCup sends four kinds of email: waiver codes, codes for joining a club's player list, Say comments to the tournament's director (from the director list), and **Message players**.

- Sent through **Resend** (`resend` package) from the verified `dinkcup.com` domain.
- Vercel environment variables:
  - `RESEND_API_KEY` (required)
  - `MAIL_FROM` (optional, default `DinkCup <tournaments@dinkcup.com>`)
  - `MAIL_REPLY_TO` (optional, default `tournaments@dinkcup.com`, which lands in the iCloud inbox)
  - `APP_URL` (optional, adds a link back to the app)
- Replies go to `tournaments@dinkcup.com`, except for **Message players**, where they go to the tournament's contact email when one is set.
- Message players sends one Resend batch request per 100 players. Each player still gets their own email.
- Fallback: `GMAIL_USER` + `GMAIL_APP_PASSWORD` are only used while `RESEND_API_KEY` is missing. Once Resend is confirmed working, delete both from Vercel and revoke the Gmail app password.
- Without any of these, everything still works and no email is sent.

## Waiver signing checks

- **Signature = signer's name:** the typed signature must have the same first and last word as the
  player's registered name (the parent's name for a minor), with every word of the name in order;
  a middle name or initial is allowed. Checked on the page and on the server.
- **Email code:** `waiverCode` (open) emails a 6-digit code to the signer (Resend
  settings needed). It is stored hashed at `org:<slug>:wvcode:<tournament>:<player>` for 15
  minutes, 5 tries, and works once. `signWaiver` needs it (`code`) unless an organizer is signed
  in, which records `verified: "desk"` instead of `"email"`.
- **Shared contacts:** if the email or phone is already used by another club player or another
  waiver in the club, `signWaiver` answers 409 with `clash` (no names). Signing again with
  `shared: true` saves the waiver with `flag` and `flagWith` (organizers only). Records show
  "Check contacts"; `waiverFlagOk` clears it.
- `MAIL_OUTBOX_KEY` is for tests only (emails go to a Redis list). Never set it on Vercel.

## Inter-club tournaments

- **Setup (administrator only):** in Admin, tick **Inter-club** on a club and pick at least two
  member clubs. Stored on the club record as `inter: true, members: [slugs]`. An inter-club
  can't be a member of another, a member club can't become an inter-club, and deleting a club
  removes it from every member list.
- **Player names:** `GET /api/data?org=<inter>&roster=1` returns each member club's player
  names (names only — the same names the clubs already show publicly). Name suggestions use the
  chosen club's list.
- **Teams:** every team has `club` (a member club's slug). Both players must play for that
  club: a name on another member club's list is refused (server and page). Guests on no list
  are allowed once a club is picked. Checked on registration, waitlist, quick edit and setup save.
- **Guests join their club's list:** after a registration or waitlist entry is saved, each guest
  (a name on no member club's list) is added to the picked club's player list with
  `review: { from, org, tour, at }` — names only. That club's Club players screen shows them as
  **New** with Keep / Fix or merge / Delete (`playerReviewOk` with `ids` or `all`); saving the
  player's page also counts as reviewed. Teams added by organizers in setup are not copied.
- **Pools:** registration and promotion from the waitlist put a team in the pool with fewest
  teams of its club, keeping pool sizes even; **Redistribute pools** deals each club's teams
  around the pools. Setup warns when a pool has two teams of the same club.
- **Scoring:** `tournament.clubScore = { p: [1st, 2nd, 3rd, 4th], win }` (default 10/7/5/3 and 1
  per match won). The **Clubs** tab adds placement points (counted once a division's final is
  played; semifinal losers share 3rd when there is no third-place match) and match-win points.
  Ties: more match wins, then point difference. The winning club is named once every division
  is decided. In individual round robins each game win is shared by the two winners' clubs.

## Join link (players add themselves)

- `/<club>?join` opens a form: full name, email, phone (required); emergency contact and skill
  rating (optional); consent box. The email is confirmed with a 6-digit code (`joinCode`, then
  `joinClub`; 15 minutes, 5 tries, one use; at most 4 codes an hour per email, 150 per club).
- A new name is added to the club's player list with `review: { join: true, at }`. A name already
  on the list is not changed: the details go to `review.pending`, and the organizer accepts them
  with **Use these details** on the player's page (then Save) or dismisses them.
- Club players shows the link (Share / Copy). Inter-clubs don't take sign-ups.

## Player score card

- Club players → a player → **Score card** (`app-stats.js`). Built from public data only (teams,
  results, names), so `/<club>?player=<id>` shows the same card to the player without sign-in.
- Counts finished matches the player played (matched by player id, `team.pids`), in every format
  including individual round robins. Win rate, games and points, close games (decided by 2 points
  or less), group play (`pool`/`mix` stages) against playoffs (every other stage), placings 1st–4th
  (same rules as inter-club scoring), streaks, last 10 results, partners and opponents, and one
  history row per division entered. A best-of-3 match counts once; its games count in Games.
- **Finding cards:** **Player stats** on the club home (search by name) and **My score card** on
  the Me tab. Setting `db.scoreCards === false` (Club players → **Make private**, action
  `clubScoreCards`) limits cards to organizers and shared links. Shared links carry a per-player
  key (`playerCardLink` → `player.cardKey`, never in the public data), checked with
  `GET ?card=<id>&k=<key>`, so they keep working when cards are private.

## Tournament and division dates

- A new tournament's end date starts equal to its start date and follows the start date until it
  is set later; it can never be before the start (field `min`, page check, server check).
- Each division has a start and an end date (`event.endDate`), defaulting to the tournament's
  days and following them while they match. A division can't start before the tournament
  starts or end after it ends, and can't end before it starts. Out-of-range picks are reset to
  the nearest allowed day with a message; saving re-checks (page and server, `datesErr`).
- Older tournaments without end dates are treated as one-day (end = start) when edited.

## Game alerts and messages to players

- **Players** turn alerts on from the Me tab (pick your name, then *Alert me when I'm up*). The phone gets a notification when the player is on deck (second game left on a court) and when it's their turn (first game left on a court). Someone already playing doesn't also get an on-deck alert. Each alert goes out once. On iPhone, alerts need DinkCup added to the Home Screen (iOS 16.4 or later).
- **Organizers** start and stop alerts on the Now tab. Alerts follow the same running order and courts the Now tab shows, and they only cover the current day of play. Any score, order, court or setup change checks them.
- **Message players** (Now tab, organizers) sends email and/or phone alerts to everyone, a division or the waitlist. Emails come from the newest signed waiver, then Club players (member clubs too for inter-clubs). Replies go to the tournament's contact email. There's a limit of 20 messages per tournament per day, and the last 20 are listed.
- How it works: standard Web Push, through `sw.js`. It is a service worker that only shows notifications and caches nothing. The push key pair is created on first use and kept in Redis (`dc:vapid`), so nothing needs setting up in Vercel. Phones are stored per tournament under `<club>:push:<tournament>`. The server only sends to the Chrome/Android, Firefox, Apple and Microsoft push services. The `web-push` package is in `package.json`.
- Test-only: `PUSH_OUTBOX_KEY` puts pushes into a Redis list instead of sending them. Never set it on Vercel.

## Players enter their own scores (optional, per tournament)

- Setup has a **Player scoring** switch, under Results passcode. It is off by default, and with it off, scores are entered with the organizer or results passcode only, as before.
- With it on, players pick their name on the Me tab and tap **Enter score** under any of their unfinished games (one or more game scores for best-of-3). The server checks that the name plays in that game, that there are no ties, and that the game isn't already official. The report is stored in `tournament.reports["<division>|<match>"]`, one per match; a newer report from either team replaces it.
- The Now tab shows organizers and scorers **Scores to approve**. *Approve* writes the scores as official (and moves game alerts on); *Reject* discards the report. A score entered with a passcode is official at once and clears any report for that match. A copied tournament starts with no reports; a locked tournament takes none.

## Tournament day: check-in, TV display, partner finder, DUPR file

- **Check-in** (⋯ menu or the Now tab, organizers and scorers): tick players in, search, filter to who's not here yet. Organizers can let players check themselves in from the Me tab. Stored in `tournament.checkin` (name → time) and `tournament.checkinOpen`.
- **TV display**: `/<club>?tv=<tournament>`. A full-screen page with each court's game (live scores), the next game per court, and the latest results. It keeps the screen awake where the browser allows and refreshes every 10 seconds.
- **Looking for a partner**: on a doubles division's Teams tab while registration is open. Posts (`tournament.partners`) hold name, note and an optional contact the poster chooses to show. The removal key is a hash and never public; the poster's phone keeps the key. Posts from people who have since registered in that division are dropped.
- **DUPR results file** (⋯ menu, organizers): a CSV of all finished games with match type, event, bracket, date, players with their DUPR IDs (new optional field on Club players), winner and up to five game scores. Games where a side has only a team name, or a one-word name, are skipped. Cells that look like spreadsheet formulas are made safe.

## Club vs. club (inter-club divisions)

- In an inter-club tournament, a division's format can be **Club vs. club** (a Format button next to Pool play; stored as pool play with `event.crossClub`). The division is one group (`poolCount` 1), and teams only meet teams of other clubs. With two clubs, every round pairs each team of the smaller club with a rotating opponent from the other (`crossRounds` in app-core.js), so each team plays once per round; with three or more clubs, rounds are packed greedily. "Times to play each opponent" (1\u00d7 or 2\u00d7) repeats it with sides swapped. An optional knockout uses the single table.
- Teams without a club play everyone. Elimination and individual round robin ignore the setting. Club scoring (Clubs tab) works as before; for a pure club match use 0 points for placings and 1 per win.

## Elimination: single, with consolation, double

- The Elimination format (button renamed from "Single elimination") has a **Bracket type**: `event.elimType` = `single` (default, unchanged, can still use several brackets), `cons` or `double` (both one bracket, `poolCount` 1).
- `elimTwoWay` in app-core.js builds both new types. Entries are seeded in list order; byes go to the top seeds and pass automatically. Each game has a section (`sec`: main/back/final/cons) and column (`col`) for the Bracket tab.
  - **double**: winners bracket, losers bracket (losers of each winners round drop in, alternating order to avoid quick rematches), and a final between the two champions; with `deReset` (default on) a deciding match `GF2` is added when the losers-bracket team wins `GF`. Places: final winner, final loser, loser of the losers-bracket final. 2n−2 games (+1).
  - **cons**: an ordinary single-elimination main draw (optional third-place game) plus a consolation bracket of everyone's first loss (a team with a round-1 bye: its round-2 loss).
- Single elimination now passes automatic byes too (before, top seeds sat against "To be decided" unless a bye was given by hand).
