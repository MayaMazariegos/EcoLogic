# EcoLogic: Mayor of the Wild

EcoLogic is a browser game about environmental decision-making. You are the Mayor. Each round brings a local environmental problem, and every response trades off four stats: **Health, Happiness, Environment, and GDP**.

## Running the game

To visit the live website, click here: https://ecologic-game.netlify.app/ 

To run the game using this repo, there is no build step and nothing to install.

1. Clone or download this repository.
2. Keep `index.html` and `classroom.js` in the same folder.
3. Start a local web server from that folder:

   ```bash
   python -m http.server 8000
   ```

4. Open <http://localhost:8000>.

Single-Player also works if you double-click `index.html`.

**Requirements**

- A modern web browser
- An internet connection for Classroom Mode, which loads `supabase-js` from a CDN and talks to a Supabase project
- Fonts load from Google Fonts, with system fonts as a fallback
- If you host the game online, use HTTPS. Joining a class and submitting ideas need a secure page.

## How to play

1. Read the scenario. Press **?** for background.
2. Choose a response.
3. Predict whether each stat will get better, stay the same, or get worse.
4. See the results and why they matter.

If any stat reaches 0, your city collapses and you get a report explaining why.

**Insight:** you earn 1 point for each correct stat prediction, and 1 for writing your own idea (3 words or more). Insight unlocks 24 restoration projects that appear in your city and boost your stats.

## Game modes

### Single-Player

A campaign with no level limit.

- Each level is 4 rounds.
- Stats carry over between levels.
- After each level you can unlock another district (while any remain) and add a building (while any remain).
- Effects get stronger as the levels go up.

### Classroom Mode

**Students**

1. Join with the class code and a first name or nickname.
2. For each scenario, write your own idea and predict its effects.
3. Pick one of the game's options and predict its effects. The game grades this right away.
4. Check **My Ideas** for your teacher's feedback.

**Teachers**

1. Create an account and sign in.
2. Make a class: name, city, district, and at least 3 scenarios (4 to 6 fits one class period).
3. Share the class code.
4. Review each idea: send it back to revise (up to 3 times), approve it, approve and add it to the game, or mark it not selected.

Approved ideas can appear as extra choices for classmates, up to 2 per scenario.

## Cities and districts

| City | Districts |
|---|---|
| Nashville, TN | Industrial District, The Waterfront, Energy Quarter, Deciduous Hills |
| New York City, NY | Jamaica Bay Coast, Hudson Highlands, Meadowlands Marsh |
| Los Angeles, CA | Santa Monica Bay, San Gabriel Mountains, Mojave Desert |
| Houston, TX | Galveston Bay, Piney Woods, Brazos Bayou |
| Phoenix, AZ | Sonoran Desert, Mogollon Rim |
| Miami, FL | Biscayne Bay, The Everglades |
| Honolulu, HI | Waikiki Coast, Ko'olau Rainforest |

## Project files

| File | Purpose |
|---|---|
| `index.html` | The game: layout, styles, scenarios, and game logic |
| `classroom.js` | Classroom Mode: accounts, classes, submissions, and feedback |

## Using your own Supabase project

You only need this if you are running your own copy of Classroom Mode.

1. Create a Supabase project and turn on email sign-in.
2. Set up these tables: `classes`, `submissions`, `class_options`.
3. Set up these database functions: `get_my_submissions`, `resubmit_idea`, `record_choice`. The functions `class_by_code` and `class_by_id` are used when present.
4. Turn on Row Level Security for every table, so teachers can only reach their own classes and students cannot read each other's submissions.
5. In `classroom.js`, replace `SUPABASE_URL` and `SUPABASE_KEY` with your project's URL and publishable key.

Never put a Supabase secret or `service_role` key in these files.

## Troubleshooting

| Problem | What to check |
|---|---|
| Classroom Mode does nothing | `classroom.js` is in the same folder as `index.html` |
| "The classroom service isn't connected" | Your internet connection, then reload |
| Class code not found | The code is typed correctly and the class exists |
| Single-Player won't start | You are in a class with a game set up. Leave the class first. |
