---
name: keboola-add-shop
description: Add a new shop to the Hlídač shopů Keboola project (id 641). Two input sources - an Apify actor (create the raw upload table) or a product feed (clone the Alza feed extractor, 00_feed transformation and FEED flow) - then clone the lekarna_cz pipeline (transformations 01-07, S3 writers, sleep step, flow), the manual steps (trigger, schedule, Google Sheet, shared transformations) and a check after the first run. Use when someone asks to add, onboard or connect a new shop/e-shop or shop feed in Keboola.
---

# Add a new shop to Keboola

The pipeline for one shop has two parts:

1. **Input** - raw data land in `in.c-black-friday.<raw_table>`. Two ways:
   - **Actor**: the shop's Apify actor calls `uploadToKeboola("<raw_table>")`
     (`actors/common/keboola.js`) and the uploader writes the rows.
   - **Feed**: the shop publishes a JSON product feed. Template **Alza_cz_FEED**
     (flow `489457695`, scheduled daily 11:01 Europe/Prague): HTTP extractor
     `Alza_cz_feed` (`ex-generic-v2` / `404671971`) downloads the feed into
     `in.c-black-friday.alza_cz_feed_raw`, transformation `alza_cz_00_feed` (`404848651`)
     turns it into the actor format in `in.c-black-friday.alza_cz_feed`.
2. **Main pipeline** - a table trigger on the raw table starts the shop's flow, which cleans
   the data, and the S3 writers publish it to `data.hlidacshopu.cz` for the extension and web.
   Template **lekarna_cz** (flow `489457375`), the same for both input types.

The script clones the template configs and renames `lekarna_cz` / `Lekarna_cz` / `lekarna.cz`
(or `alza_cz` / `Alza_cz` / `alza.cz` for the feed) to the new shop.

Scope: only Keboola. For the actor way, the actor must already exist in the Apify console.
Changes to actors, the web or the extension are not part of this skill.

## Rules

- Talk to the user the way their preferences say (Czech, simple words, no jargon).
- **Never write to Keboola without the user's explicit yes.** Show what will change first.
  This applies to `create-table`, `apply`, the trigger, the schedule and every edit of a shared
  transformation.
- Project 641, stack `https://connection.europe-west3.gcp.keboola.com`. In a Claude cloud session
  the proxy adds the Storage API token for that host, so `curl`/the script need no real key.
  Elsewhere set `KBC_TOKEN`. The Keboola MCP connector may point to a different stack; if its
  calls fail, use the Storage API directly.
- Run the script with `python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py ...`
  from the repository root. Put plans in the session scratchpad, not in the repo.

## Steps

### 1. Get the inputs

First ask where the data come from: **Apify actor** or **feed**. Then ask for (or find) the
values and confirm them with the user:

| Value | What it is | Actor example | Feed example |
|---|---|---|---|
| `--shop` | pipeline id, lowercase, ends with the country | `lekarna_cz` | `alza_cz` |
| `--origin` | shop domain, value of `shopOrigin` | `lekarna.cz` | `alza.cz` |
| `--raw-table` | input table of the main pipeline | name passed to `uploadToKeboola()`, e.g. `lekarna_cz` | always `<shop>_feed` |
| `--base-url`, `--endpoint` | feed only: feed address split into base and file(s) | - | `https://interchange.alza.cz/new/` + `apify_cz.json` |

Actor: find the raw table with `grep -rn uploadToKeboola actors/<actor>/`. It can differ from
the pipeline id (e.g. `kosik` → pipeline `kosik_cz`).

Then continue with **2A** (actor) or **2B** (feed), and both continue with step 3.

### 2A. Actor: create the raw table for the uploads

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

### 2B. Feed: clone the Alza feed part

Skip `create-table`: the extractor and `00_feed` create their tables on the first run.

1. **Look at the feed.** Download one feed file (`curl -s <base-url><endpoint> | head -c 3000`;
   if the host is blocked, ask the user for a sample). It must be JSON with one object per
   product. If it is XML/CSV, stop and tell the user: the Alza extractor cannot read it, it
   needs another solution.
2. **Build the plan:**

   ```bash
   python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py plan-feed \
     --shop <shop> --origin <origin> --base-url <base-url> \
     --endpoint <file1> [--endpoint <file2> ...] --out <scratchpad>/plan-<shop>-feed
   ```

   It plans the extractor `<Shop>_feed`, the transformation `<shop>_00_feed` and the flow
   `<Shop>_FEED`.
3. **Adapt the plan to the feed** by editing `plan.json`. The template is Alza's:
   - Extractor `configuration.parameters.config.mappings.<shop>_feed_raw`: maps feed fields
     to columns. Alza fields: `itemId`, `itemName`, `itemUrl`, `img`, `currentPrice`,
     `voucherPrice`, `originalPrice`, `isUsed`→`usedGoods`, `currency`, `discounted`,
     `itemCode`, `rating`, `Category`→`breadCrumbs`, plus `extractionDate`→`date`.
     Change the left side to the new feed's field names; drop fields the feed does not have.
     Keep `itemId` and `date` as primary key.
   - Transformation `00_feed` SQL: must output `itemId`, `itemName`, `itemUrl`, `img`,
     `currentPrice`, `originalPrice`, `shop`, `shopOrigin`, `slug`, `date`, `id`. Fix the parts
     that are Alza-only: the voucher price logic (`voucherPrice`, `hasVoucher`, `usedGoods`)
     and above all the **`slug`**, which is cut from Alza's URL format. The slug must match
     what the extension uses for the product URL; ask the user how the shop's slug looks.
   - Then set `mappingNeedsReview` to `false` on the extractor (apply refuses until then).
4. Show the user the mapping and the SQL changes in plain words and ask: create it?
5. `apply --plan <scratchpad>/plan-<shop>-feed` (see step 5 for notes on apply).
6. **Schedule** (manual, UI): open the new `<Shop>_FEED` flow → Schedule → daily, Europe/Prague.
   Alza runs at 11:01; offer the same unless the user knows when the feed updates.
7. Ask the user to click **Run** on the `<Shop>_FEED` flow once and wait for it to finish.

### 3. Check the raw data

```bash
python3 -I .claude/skills/keboola-add-shop/scripts/clone_shop.py check --raw-table <raw_table>
```

- `MISSING`: the table does not exist. Actor: go back to 2A. Feed: the FEED flow has not
  finished successfully yet; look at its job.
- Only the `itemId` column, or 0 rows: the actor has not uploaded yet. Stop and ask the user to
  run it from the Apify console and wait for it to finish.
- Missing required columns: stop, the transformations would fail. Show which ones (for a feed,
  fix the `00_feed` SQL).
- Also look at the `shopOrigin` value in the data and check it matches `--origin`
  (Keboola MCP `query_data`, or a data preview in the UI).

### 4. Build the main pipeline plan and show it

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
the Keboola MCP tools or let them do it in the UI (Copy configuration on each template item).

Notes on what the clone keeps:
- Main transformations keep the shared variables config `521325145` (`days_back` = 2);
  `00_feed` keeps Alza's variables config `4168202` (`days_back_recompute`).
- S3 writers keep the encrypted AWS secret; it is bound to the project and the component, so the
  copy works.
- Output buckets `out.c-<shop>` and `out.c-<shop>_07_audit_dashboard` are created by the first run.
- Notification tasks (e-mails on warning) are not cloned; offer to add them in the UI.

### 6. Manual steps in the Keboola UI

The token cannot set these up, so give the user exact click-by-click steps and links (use the
flow link from `result.json`):

1. **Trigger** (required, otherwise the flow never runs): open the new main flow → Schedule →
   Set up trigger → table `in.c-black-friday.<raw_table>` (for a feed `<shop>_feed`),
   cooldown 120 minutes (same as lekarna and alza).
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
| `agent_checks` | `01m5yphqzhnvkn8dm95eagaxvy` | daily data checks (list entry + freshness and count `union all`; raw table is `<raw_table>`) |
| `all_shops` | `400817933` | all-shops table (input `<shop>_03_complete`) |
| `all_shops_for_extension_check` | `14896704` | extension check (input `<shop>_03_complete`) |

Black Friday transformations (`BF <year> data`, `BF <year> dash CZ`) are seasonal: only ask
whether to add the shop when Black Friday is coming.

Do these after the first successful run, so the input tables exist.

### 8. Check after the first run

The token cannot start jobs: the main flow starts from the trigger after new raw data arrive
(actor upload or FEED flow run), or the user clicks Run in the UI. Then check:

1. Feed only: the `<Shop>_FEED` job succeeded and `<shop>_feed_raw` and `<shop>_feed` have
   today's rows.
2. Job of the new main flow finished with success (Keboola MCP `get_jobs` with
   `component_id="keboola.flow"`, `config_id=<new flow id>`; or the job queue
   `https://connection.europe-west3.gcp.keboola.com/admin/projects/641/queue`).
3. `out.c-<shop>.<shop>_03_complete` has rows for today's date.
4. Both S3 writer jobs succeeded and `out.c-<shop>.<shop>_s3_pricehistory` and
   `_s3_metadata` were updated today.
5. `out.c-item_count_check.item_count_check` has a row for `<origin>` with today's date.
6. Item counts are close to the raw table (big drop = something filtered rows out).

Report the result in plain words: what works, what failed and what the user should do next.

## Finish

Tell the user what was created (names + links from each `result.json`), what is still on them
(trigger, schedule, Google Sheet, running the actor or the FEED flow) and what you will do next.
