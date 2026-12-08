#!/usr/bin/env python3
"""Clone Keboola configs of a template shop for a new shop in the Hlidac shopu project (641).

Two templates:
  main  lekarna_cz pipeline (flow 489457375): transformations 01-07, S3 writers, sleep, flow.
        Used for every shop. Input is in.c-black-friday.<raw_table>.
  feed  Alza_cz_FEED (flow 489457695): HTTP extractor -> <shop>_feed_raw,
        transformation 00_feed -> in.c-black-friday.<shop>_feed, feed flow.
        Only for shops whose data come from a product feed instead of an Apify actor.

Commands:
  create-table --raw-table T [--dry-run]   create the empty raw table an Apify actor uploads into
  check        --raw-table T               verify the raw input table exists and looks right
  plan         --shop S --raw-table T --origin O --out DIR
                                           plan the main pipeline (writes DIR/plan.json)
  plan-feed    --shop S --origin O --base-url URL --endpoint E [--endpoint E ...] --out DIR
                                           plan the feed part (writes DIR/plan.json)
  apply        --plan DIR                  create everything in DIR/plan.json (writes DIR/result.json)

Only the Python standard library is used. Auth: header X-StorageApi-Token from $KBC_TOKEN
(in a Claude cloud session the proxy injects the real token, so any placeholder works).
"""

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

API = os.environ.get("KBC_URL", "https://connection.europe-west3.gcp.keboola.com").rstrip("/")
TOKEN = os.environ.get("KBC_TOKEN", "proxy-injected")
PROJECT_ID = 641
RAW_BUCKET = "in.c-black-friday"

TEMPLATES = {
    "main": {
        "shop": "lekarna_cz",
        "origin": "lekarna.cz",
        "rawTable": "lekarna_cz",
        "flowId": "489457375",
        "flowName": "{shop}",
    },
    "feed": {
        "shop": "alza_cz",
        "origin": "alza.cz",
        "rawTable": None,
        "flowId": "489457695",
        "flowName": "{Shop}_FEED",
        # internal table aliases inside 00_feed (alza_feed, alza_feed_raw)
        "extraPairs": [("alza_feed", "shop_feed")],
    },
}

EXTRACTOR = "ex-generic-v2"

# Tasks not cloned: the Google Sheets writer needs OAuth and its own spreadsheet, so it is
# set up by hand in the UI and added to the flow afterwards.
SKIPPED_COMPONENTS = {"keboola.wr-google-sheets"}

REQUIRED_RAW_COLUMNS = [
    "itemId", "itemName", "itemUrl", "img", "currentPrice", "originalPrice",
    "shop", "shopOrigin", "slug", "date",
]

SHOP_RE = r"[a-z0-9]+(_[a-z0-9]+)*_(cz|sk|hu|at|de|pl)"


def request(method, path, form=None):
    url = path if path.startswith("http") else f"{API}{path}"
    data = urllib.parse.urlencode(form).encode() if form is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"X-StorageApi-Token": TOKEN})
    if data is not None:
        req.add_header("Content-Type", "application/x-www-form-urlencoded")
    try:
        with urllib.request.urlopen(req) as resp:
            body = resp.read()
            return json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        sys.exit(f"HTTP {e.code} {method} {url}\n{e.read().decode(errors='replace')[:2000]}")


def get_config(component_id, config_id):
    return request("GET", f"/v2/storage/components/{component_id}/configs/{config_id}")


def list_config_names(component_id):
    return {c["name"] for c in request("GET", f"/v2/storage/components/{component_id}/configs")}


def table_exists(table_id):
    req = urllib.request.Request(f"{API}/v2/storage/tables/{table_id}", headers={"X-StorageApi-Token": TOKEN})
    try:
        with urllib.request.urlopen(req):
            return True
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return False
        raise


def ui_link(component_id, config_id):
    if component_id == "keboola.flow":
        return f"{API}/admin/projects/{PROJECT_ID}/flows-v2/{config_id}"
    if component_id == "keboola.snowflake-transformation":
        return f"{API}/admin/projects/{PROJECT_ID}/transformations-v2/{component_id}/{config_id}"
    return f"{API}/admin/projects/{PROJECT_ID}/components/{component_id}/{config_id}"


def make_replacer(tpl, shop, origin, raw_table=None):
    pairs = []
    if raw_table and tpl["rawTable"]:
        pairs.append((f"{RAW_BUCKET}.{tpl['rawTable']}", f"{RAW_BUCKET}.{raw_table}"))
    pairs += [
        (tpl["origin"], origin),
        (tpl["shop"], shop),
        (tpl["shop"].capitalize(), shop.capitalize()),
    ] + list(tpl.get("extraPairs", []))

    def replace(text):
        for old, new in pairs:
            text = text.replace(old, new)
        return text

    return replace


def leftovers(text, word):
    return sorted(set(m.group(0) for m in re.finditer(rf"[\w.\-/]*{word}[\w.\-/]*", text, re.I)))


def jcopy(obj):
    return json.loads(json.dumps(obj))


# ---------------------------------------------------------------- create-table

HEADER_CSV = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "raw_table_header.csv")


def cmd_create_table(args):
    """Create the empty raw table the uploader writes into. The uploader adds the other columns."""
    if not re.fullmatch(r"[a-z0-9_]+", args.raw_table):
        sys.exit(f"--raw-table must be lowercase letters, digits and _, got {args.raw_table!r}")
    table_id = f"{RAW_BUCKET}.{args.raw_table}"
    if table_exists(table_id):
        print(f"EXISTS: {table_id} already exists, nothing to do.")
        return 0
    with open(HEADER_CSV) as f:
        header = f.read().strip()
    if args.dry_run:
        print(f"Would create {table_id} with header {header} (no primary key).")
        return 0
    request("POST", f"/v2/storage/buckets/{RAW_BUCKET}/tables", {"name": args.raw_table, "dataString": header + "\n"})
    if not table_exists(table_id):
        sys.exit(f"Create call returned, but {table_id} is not visible. Check the job queue in Keboola.")
    print(f"CREATED: {table_id}")
    print(f"{API}/admin/projects/{PROJECT_ID}/storage/{RAW_BUCKET}/table/{args.raw_table}")
    return 0


# ---------------------------------------------------------------- check

def cmd_check(args):
    table_id = f"{RAW_BUCKET}.{args.raw_table}"
    if not table_exists(table_id):
        print(f"MISSING: table {table_id} does not exist yet.")
        return 1
    table = request("GET", f"/v2/storage/tables/{table_id}")
    missing = [c for c in REQUIRED_RAW_COLUMNS if c not in table["columns"]]
    print(json.dumps({
        "table": table_id,
        "rows": table.get("rowsCount"),
        "lastImportDate": table.get("lastImportDate"),
        "columns": table["columns"],
        "missingRequiredColumns": missing,
    }, indent=2, ensure_ascii=False))
    if missing:
        print("PROBLEM: required columns are missing (or no data uploaded yet), the transformations would fail.")
        return 1
    print("OK")
    return 0


# ---------------------------------------------------------------- plan

def build_plan(kind, shop, origin, replace, out, customize=None, extra=None):
    tpl = TEMPLATES[kind]
    flow = get_config("keboola.flow", tpl["flowId"])["configuration"]
    tasks, skipped = [], []
    for t in flow["tasks"]:
        comp = t["task"].get("componentId")
        if not t.get("enabled", True) or comp is None or comp in SKIPPED_COMPONENTS:
            skipped.append({"name": t.get("name"), "task": t["task"]})
        else:
            tasks.append(t)

    word = tpl["shop"].split("_")[0]
    configs, problems, existing_names = [], [], {}
    for t in tasks:
        comp, cid = t["task"]["componentId"], str(t["task"]["configId"])
        src = get_config(comp, cid)
        cfg = {
            "templateComponentId": comp,
            "templateConfigId": cid,
            "templateName": src["name"],
            "name": replace(src["name"]),
            "description": f"Cloned from {src['name']} ({comp}/{cid}) by the keboola-add-shop skill.",
            "configuration": json.loads(replace(json.dumps(src["configuration"], ensure_ascii=False))),
            "rows": [{"name": replace(r["name"]),
                      "configuration": json.loads(replace(json.dumps(r["configuration"], ensure_ascii=False)))}
                     for r in src.get("rows", [])],
        }
        if customize:
            customize(cfg)
        for what in [cfg["name"], json.dumps(cfg["configuration"], ensure_ascii=False),
                     json.dumps(cfg["rows"], ensure_ascii=False)]:
            for left in leftovers(what, word):
                problems.append(f"{comp}/{cid} ({src['name']}): template name left in config: {left}")
        if comp not in existing_names:
            existing_names[comp] = list_config_names(comp)
        if cfg["name"] in existing_names[comp]:
            problems.append(f"{comp}: a config named {cfg['name']!r} already exists")
        configs.append(cfg)

    # flow: keep phases that still have tasks, re-link "next" over removed phases
    kept = {str(t["phase"]) for t in tasks}
    phases = {str(p["id"]): p for p in flow["phases"]}

    def resolve(goto, seen=()):
        goto = str(goto)
        if goto in kept:
            return goto
        if goto not in phases or goto in seen:
            return None
        nxt = [n for n in phases[goto].get("next", []) if n.get("goto") is not None]
        return resolve(nxt[0]["goto"], seen + (goto,)) if nxt else None

    new_phases = []
    for p in flow["phases"]:
        if str(p["id"]) not in kept:
            continue
        p = jcopy(p)
        nexts = []
        for n in p.get("next", []):
            if n.get("goto") is None:
                nexts.append(n)
                continue
            target = resolve(n["goto"])
            if target:
                nexts.append({**n, "goto": target})
        p["next"] = nexts
        new_phases.append(p)

    flow_name = tpl["flowName"].format(shop=shop, Shop=shop.capitalize())
    if flow_name in list_config_names("keboola.flow"):
        problems.append(f"keboola.flow: a flow named {flow_name!r} already exists")

    plan = {
        "kind": kind, "shop": shop, "origin": origin,
        "template": {"shop": tpl["shop"], "flowId": tpl["flowId"]},
        **(extra or {}),
        "configs": configs,
        "flow": {"name": flow_name, "phases": new_phases, "tasks": [jcopy(t) for t in tasks]},
        "skippedTemplateTasks": skipped,
        "problems": problems,
    }
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, "plan.json")
    with open(path, "w") as f:
        json.dump(plan, f, indent=2, ensure_ascii=False)

    print(f"Plan written to {path}\n\nWill create:")
    for c in configs:
        extra_rows = f" (+{len(c['rows'])} row)" if c["rows"] else ""
        print(f"  {c['templateComponentId']:38} {c['name']}{extra_rows}")
    print(f"  {'keboola.flow':38} {flow_name}")
    print("\nFlow phases:", " -> ".join(p["name"] for p in new_phases))
    if skipped:
        print("\nNot cloned (disabled in the template, notifications, or set up by hand):")
        for s in skipped:
            print(f"  {s['task'].get('componentId', s['task'].get('type'))}/{s['task'].get('configId', '')} {s['name'] or ''}")
    if problems:
        print("\nPROBLEMS (fix before apply):")
        for p in problems:
            print("  -", p)
        return 1
    return 0


def check_shop(shop):
    if not re.fullmatch(SHOP_RE, shop):
        sys.exit(f"--shop must look like 'newshop_cz', got {shop!r}")


def cmd_plan(args):
    check_shop(args.shop)
    replace = make_replacer(TEMPLATES["main"], args.shop, args.origin, args.raw_table)
    return build_plan("main", args.shop, args.origin, replace, args.out,
                      extra={"rawTable": f"{RAW_BUCKET}.{args.raw_table}"})


def cmd_plan_feed(args):
    check_shop(args.shop)
    tpl = TEMPLATES["feed"]
    replace = make_replacer(tpl, args.shop, args.origin)
    data_type = f"{args.shop}_feed_raw"

    def customize(cfg):
        if cfg["templateComponentId"] != EXTRACTOR:
            return
        conf = cfg["configuration"]["parameters"]["config"]
        cfg["configuration"]["parameters"]["api"]["baseUrl"] = args.base_url
        conf["jobs"] = [{"dataType": data_type, "endpoint": e, "method": "GET"} for e in args.endpoint]
        # The field mapping is Alza's. It must be checked against the new feed before apply.
        cfg["mappingNeedsReview"] = True

    return build_plan("feed", args.shop, args.origin, replace, args.out, customize, extra={
        "feedRawTable": f"{RAW_BUCKET}.{data_type}",
        "rawTable": f"{RAW_BUCKET}.{args.shop}_feed",
        "baseUrl": args.base_url,
        "endpoints": args.endpoint,
    })


# ---------------------------------------------------------------- apply

def cmd_apply(args):
    with open(os.path.join(args.plan, "plan.json")) as f:
        plan = json.load(f)
    if plan["problems"]:
        sys.exit("The plan has problems, run plan again after fixing them.")
    unreviewed = [c["name"] for c in plan["configs"] if c.get("mappingNeedsReview")]
    if unreviewed:
        sys.exit(f"Review the feed mapping first, then set mappingNeedsReview to false in plan.json: {unreviewed}")
    result_path = os.path.join(args.plan, "result.json")
    result = json.load(open(result_path)) if os.path.exists(result_path) else {"created": []}
    done = {(c["templateComponentId"], c["templateConfigId"]): c for c in result["created"]}
    id_map = {k[1]: v["id"] for k, v in done.items()}

    def save():
        with open(result_path, "w") as f:
            json.dump(result, f, indent=2, ensure_ascii=False)

    for c in plan["configs"]:
        key = (c["templateComponentId"], c["templateConfigId"])
        if key in done:
            print(f"skip (already created): {c['name']} -> {done[key]['id']}")
            continue
        comp = c["templateComponentId"]
        created = request("POST", f"/v2/storage/components/{comp}/configs", {
            "name": c["name"],
            "description": c["description"],
            "configuration": json.dumps(c["configuration"], ensure_ascii=False),
        })
        for r in c["rows"]:
            request("POST", f"/v2/storage/components/{comp}/configs/{created['id']}/rows", {
                "name": r["name"],
                "configuration": json.dumps(r["configuration"], ensure_ascii=False),
            })
        entry = {"templateComponentId": comp, "templateConfigId": c["templateConfigId"],
                 "name": c["name"], "id": str(created["id"]), "url": ui_link(comp, created["id"])}
        result["created"].append(entry)
        id_map[c["templateConfigId"]] = entry["id"]
        save()
        print(f"created {comp} {c['name']} -> {entry['id']}")

    if result.get("flow"):
        print(f"skip (already created): flow {result['flow']['id']}")
    else:
        tasks = []
        for t in plan["flow"]["tasks"]:
            t = jcopy(t)
            new_id = id_map[str(t["task"]["configId"])]
            t["task"]["configId"] = new_id
            t["name"] = f"{t['task']['componentId']}-{new_id}"
            tasks.append(t)
        created = request("POST", "/v2/storage/components/keboola.flow/configs", {
            "name": plan["flow"]["name"],
            "description": f"Cloned from flow {plan['template']['shop']} by the keboola-add-shop skill.",
            "configuration": json.dumps({"phases": plan["flow"]["phases"], "tasks": tasks}, ensure_ascii=False),
        })
        result["flow"] = {"id": str(created["id"]), "url": ui_link("keboola.flow", created["id"])}
        save()
        print(f"created flow {plan['flow']['name']} -> {created['id']}")

    print(f"\nDone. Result: {result_path}")
    print(f"Flow: {result['flow']['url']}")
    return 0


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    ct = sub.add_parser("create-table")
    ct.add_argument("--raw-table", required=True, help="table name in in.c-black-friday, e.g. newshop_cz")
    ct.add_argument("--dry-run", action="store_true", help="only print what would be created")
    c = sub.add_parser("check")
    c.add_argument("--raw-table", required=True, help="table name in in.c-black-friday, e.g. newshop_cz")
    pl = sub.add_parser("plan")
    pl.add_argument("--shop", required=True, help="pipeline id, e.g. newshop_cz")
    pl.add_argument("--raw-table", required=True, help="raw table name in in.c-black-friday")
    pl.add_argument("--origin", required=True, help="value of shopOrigin in the raw data, e.g. newshop.cz")
    pl.add_argument("--out", required=True, help="directory for plan.json")
    pf = sub.add_parser("plan-feed")
    pf.add_argument("--shop", required=True, help="pipeline id, e.g. newshop_cz")
    pf.add_argument("--origin", required=True, help="shop domain written to shopOrigin, e.g. newshop.cz")
    pf.add_argument("--base-url", required=True, help="feed base URL, ending with /")
    pf.add_argument("--endpoint", required=True, action="append", help="feed file under base URL; repeat for more")
    pf.add_argument("--out", required=True, help="directory for plan.json")
    a = sub.add_parser("apply")
    a.add_argument("--plan", required=True, help="directory with plan.json from plan or plan-feed")
    args = p.parse_args()
    commands = {"create-table": cmd_create_table, "check": cmd_check, "plan": cmd_plan,
                "plan-feed": cmd_plan_feed, "apply": cmd_apply}
    sys.exit(commands[args.cmd](args))


if __name__ == "__main__":
    main()
