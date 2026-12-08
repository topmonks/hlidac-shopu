---
name: keboola-add-shop
description: Add a new shop to the Hlídač shopů Keboola project (id 641) - create the raw table the Apify actor uploads into, clone the lekarna_cz pipeline (transformations 01-07, S3 writers, sleep step, flow), then the manual steps (trigger, Google Sheet, shared transformations) and a check after the first run. Use when someone asks to add, onboard or connect a new shop/e-shop in Keboola.
---

# Add a new shop to Keboola

The pipeline for one shop: the shop's Apify actor calls `uploadToKeboola("<raw_table>")`
(`actors/common/keboola.js`), the uploader writes rows into `in.c-black-friday.<raw_table>`,
a table trigger starts the shop's flow, the flow cleans the data and the S3 writers publish it
to `data.hlidacshopu.cz` for the extension and the web.

The template shop is **lekarna_cz** (flow `489457375`). The script clones every enabled task of
that flow, renaming `lekarna_cz` / `Lekarna_cz` / `lekarna.cz` / the raw table to the new shop.

Scope: only Keboola. The actor must already exist in the Apify console. Changes to the actor, the
web or the extension are not part of this skill.

## Rules

- Talk to the user the way their preferences say (Czech, simple words, no jargon).
- **Never write to Keboola without the user's explicit yes.** Show what will change first.
  This applies to `create-table`, `apply`, the trigger and every edit of a shared transformation.
- Project 641, stack `https://connection.europe-west3.gcp.keboola.com`. In a Claude cloud session
  the proxy adds the Storage API token for that host, so `curl`/the script need no real key.
  Elsewhere set `KBC_TOKEN`. The Keboola MCP connector may point to a different stack; if its
  calls fail, use the Storage API directly.
- Run the script with `python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py ...`
  from the repository root. Put plans in the session scratchpad, not in the repo.

## Steps

### 1. Get the inputs

Ask for (or find in the actor's code) three values and confirm them with the user:

| Value | What it is | lekarna example |
|---|---|---|
| `--shop` | pipeline id, lowercase, ends with the country | `lekarna_cz` |
| `--raw-table` | name passed to `uploadToKeboola()` in the actor | `lekarna_cz` |
| `--origin` | value of `shopOrigin` in the data (shop domain) | `lekarna.cz` |

Find the raw table: `grep -rn uploadToKeboola actors/<actor>/`. The raw table can differ from
the pipeline id (e.g. `kosik` → pipeline `kosik_cz`).

### 2. Create the raw table for the actor's uploads

The actor (run from the Apify console) can only upload once `in.c-black-friday.<raw_table>`
exists. The table starts with a single column `itemId` (template:
`assets/raw_table_header.csv`, no primary key); the uploader adds the remaining columns on
the first upload.

Show the user the table name and ask before creating it:

```bash
python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py create-table --raw-table <raw_table> --dry-run
python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py create-table --raw-table <raw_table>
```

- `EXISTS`: the table is already there, go on.
- If the API refuses (401/403 or another error), give the user the manual steps: Keboola →
  Storage → bucket `in.c-black-friday` → Create table → upload `assets/raw_table_header.csv`
  (send them the file), table name `<raw_table>`, no primary key.

Then tell the user to run the actor once from the Apify console with upload on, and wait for
the run to finish before step 3.

### 3. Check the raw data

```bash
python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py check --raw-table <raw_table>
```

- `MISSING`: the table does not exist, go back to step 2.
- Only the `itemId` column, or 0 rows: the actor has not uploaded yet. Stop and ask the user to
  run it from the Apify console and wait for it to finish.
- Missing required columns: stop, the transformations would fail. Show which ones.
- Also look at the `shopOrigin` value in the data and check it matches `--origin`
  (Keboola MCP `query_data`, or a data preview in the UI).

### 4. Build the plan and show it

```bash
python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py plan \
  --shop <shop> --raw-table <raw_table> --origin <origin> --out <scratchpad>/plan-<shop>
```

The script prints what it will create (6 transformations 01-06, 07 audit dashboard, two S3
writers, the sleep step, the flow). It refuses when a config with the same name exists or when
a template name stayed somewhere in the new config. Summarise the list for the user in plain
words and ask: create it?

### 5. Create the configs (after a yes)

```bash
python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py apply --plan <scratchpad>/plan-<shop>
```

It is safe to run again: `result.json` remembers what was created and skips it. If the API
returns 401/403, the token cannot write configs: tell the user, and offer to create them with
the Keboola MCP tools or let them do it in the UI (Copy configuration on each lekarna_cz item).

Notes on what the clone keeps:
- Transformations keep the shared variables config `521325145` (`days_back` = 2).
- S3 writers keep the encrypted AWS secret; it is bound to the project and the component, so the
  copy works.
- Output buckets `out.c-<shop>` and `out.c-<shop>_07_audit_dashboard` are created by the first run.

### 6. Manual steps in the Keboola UI

The token cannot set these up, so give the user exact click-by-click steps and links (use the
flow link from `result.json`):

1. **Trigger** (required, otherwise the flow never runs): open the new flow → Schedule →
   Set up trigger → table `in.c-black-friday.<raw_table>`, cooldown 120 minutes (same as lekarna).
2. **Google Sheet audit** (optional): copy the config "Lekarna_cz - Audit slev / daily dashboard"
   (`keboola.wr-google-sheets` / `416558246`), point it to a new spreadsheet and the tables
   `out.c-<shop>.<shop>_dashboard`, `_false_discounts`, `_incr_origPrice`, then add it to the
   flow as the last phase. It needs the user's Google login.

### 7. Register the shop in shared transformations

These transformations list every shop by name. For each one: read the config, find the
lekarna_cz parts (input mapping + the SQL `union all` block or list entry), prepare the same
for the new shop, **show the change and ask** before saving it with `update_sql_transformation`
(Keboola MCP) or the Storage API.

| Transformation | Id | Why |
|---|---|---|
| `_daily_dashboard` | `411305467` | live dashboard on hlidacshopu.cz (input `out.c-<shop>.<shop>_dashboard`) |
| `agent_checks` | `01m5yphqzhnvkn8dm95eagaxvy` | daily data checks (list entry + freshness and count `union all`) |
| `all_shops` | `400817933` | all-shops table (input `<shop>_03_complete`) |
| `all_shops_for_extension_check` | `14896704` | extension check (input `<shop>_03_complete`) |

Black Friday transformations (`BF <year> data`, `BF <year> dash CZ`) are seasonal: only ask
whether to add the shop when Black Friday is coming.

Do these after the first successful run, so the input tables exist.

### 8. Check after the first run

The token cannot start jobs: the flow starts from the trigger after the next actor upload,
or the user clicks Run in the UI. Then check:

1. Flow job of the new flow finished with success (Keboola MCP `get_jobs` with
   `component_id="keboola.flow"`, `config_id=<new flow id>`; or the job queue
   `https://connection.europe-west3.gcp.keboola.com/admin/projects/641/queue`).
2. `out.c-<shop>.<shop>_03_complete` has rows for today's date.
3. Both S3 writer jobs succeeded and `out.c-<shop>.<shop>_s3_pricehistory` and
   `_s3_metadata` were updated today.
4. `out.c-item_count_check.item_count_check` has a row for `<origin>` with today's date.
5. Item counts are close to the raw table (big drop = something filtered rows out).

Report the result in plain words: what works, what failed and what the user should do next.

## Finish

Tell the user what was created (names + links from `result.json`), what is still on them
(trigger, Google Sheet, running the actor) and what you will do next.
