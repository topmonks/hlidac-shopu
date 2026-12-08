#!/usr/bin/env python3
"""Clone the Keboola pipeline of a template shop (default: lekarna_cz) for a new shop.

Commands:
  create-table --raw-table T [--dry-run]  create the empty raw table the actor uploads into
  check  --raw-table T                   verify the raw input table exists and looks right
  plan   --shop S --raw-table T --origin O --out DIR
                                          build every config to create, write them to DIR for review
  apply  --plan DIR                       create the configs from DIR in Keboola (writes DIR/result.json)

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

TEMPLATE_SHOP = "lekarna_cz"
TEMPLATE_RAW_TABLE = "lekarna_cz"
TEMPLATE_ORIGIN = "lekarna.cz"
TEMPLATE_FLOW_ID = "489457375"

# Components whose flow tasks are cloned. The Google Sheets writer needs OAuth and its own
# spreadsheet, so it is set up by hand in the UI and added to the flow afterwards.
SKIPPED_COMPONENTS = {"keboola.wr-google-sheets"}

REQUIRED_RAW_COLUMNS = [
    "itemId", "itemName", "itemUrl", "img", "currentPrice", "originalPrice",
    "shop", "shopOrigin", "slug", "date",
]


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


def ui_link(component_id, config_id):
    if component_id == "keboola.flow":
        return f"{API}/admin/projects/{PROJECT_ID}/flows-v2/{config_id}"
    if component_id == "keboola.snowflake-transformation":
        return f"{API}/admin/projects/{PROJECT_ID}/transformations-v2/{component_id}/{config_id}"
    return f"{API}/admin/projects/{PROJECT_ID}/components/{component_id}/{config_id}"


def make_replacer(shop, raw_table, origin):
    pairs = [
        (f"{RAW_BUCKET}.{TEMPLATE_RAW_TABLE}", f"{RAW_BUCKET}.{raw_table}"),
        (TEMPLATE_ORIGIN, origin),
        (TEMPLATE_SHOP, shop),
        (TEMPLATE_SHOP.capitalize(), shop.capitalize()),
    ]

    def replace(text):
        for old, new in pairs:
            text = text.replace(old, new)
        return text

    return replace


def leftovers(text):
    return sorted(set(m.group(0) for m in re.finditer(r"[\w.\-]*lekarna[\w.\-]*", text, re.I)))


# ---------------------------------------------------------------- create-table

HEADER_CSV = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "raw_table_header.csv")


def table_exists(table_id):
    req = urllib.request.Request(f"{API}/v2/storage/tables/{table_id}", headers={"X-StorageApi-Token": TOKEN})
    try:
        with urllib.request.urlopen(req):
            return True
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return False
        raise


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
    url = f"/v2/storage/tables/{table_id}"
    req = urllib.request.Request(f"{API}{url}", headers={"X-StorageApi-Token": TOKEN})
    try:
        with urllib.request.urlopen(req) as resp:
            table = json.load(resp)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            print(f"MISSING: table {table_id} does not exist yet. Run the shop's actor once (with upload).")
            return 1
        raise
    missing = [c for c in REQUIRED_RAW_COLUMNS if c not in table["columns"]]
    print(json.dumps({
        "table": table_id,
        "rows": table.get("rowsCount"),
        "lastImportDate": table.get("lastImportDate"),
        "columns": table["columns"],
        "missingRequiredColumns": missing,
    }, indent=2, ensure_ascii=False))
    if missing:
        print("PROBLEM: required columns are missing, the transformations would fail.")
        return 1
    print("OK")
    return 0


# ---------------------------------------------------------------- plan

def cmd_plan(args):
    shop, raw, origin = args.shop, args.raw_table, args.origin
    if not re.fullmatch(r"[a-z0-9]+(_[a-z0-9]+)*_(cz|sk|hu|at|de|pl)", shop):
        sys.exit(f"--shop must look like 'newshop_cz', got {shop!r}")
    replace = make_replacer(shop, raw, origin)
    os.makedirs(args.out, exist_ok=True)

    flow = get_config("keboola.flow", TEMPLATE_FLOW_ID)["configuration"]
    tasks = [t for t in flow["tasks"] if t.get("enabled", True)
             and t["task"]["componentId"] not in SKIPPED_COMPONENTS]
    skipped = [t["task"] for t in flow["tasks"] if t not in tasks]

    configs = []
    problems = []
    existing_names = {}
    for t in tasks:
        comp, cid = t["task"]["componentId"], str(t["task"]["configId"])
        src = get_config(comp, cid)
        new_name = replace(src["name"])
        body = replace(json.dumps(src["configuration"], ensure_ascii=False))
        rows = [{"name": replace(r["name"]),
                 "configuration": json.loads(replace(json.dumps(r["configuration"], ensure_ascii=False)))}
                for r in src.get("rows", [])]
        for what in [new_name, body] + [json.dumps(r, ensure_ascii=False) for r in rows]:
            for left in leftovers(what):
                problems.append(f"{comp}/{cid} ({src['name']}): template name left in config: {left}")
        if comp not in existing_names:
            existing_names[comp] = list_config_names(comp)
        if new_name in existing_names[comp]:
            problems.append(f"{comp}: a config named {new_name!r} already exists")
        configs.append({
            "templateComponentId": comp,
            "templateConfigId": cid,
            "templateName": src["name"],
            "name": new_name,
            "description": f"Cloned from {src['name']} ({comp}/{cid}) by the keboola-add-shop skill.",
            "configuration": json.loads(body),
            "rows": rows,
        })

    # flow: keep phases that still have tasks, re-link "next" over removed phases
    kept_phase_ids = {str(t["phase"]) for t in tasks}
    phases = {str(p["id"]): p for p in flow["phases"]}

    def resolve(goto, seen=()):
        goto = str(goto)
        if goto in kept_phase_ids or goto not in phases or goto in seen:
            return goto if goto in kept_phase_ids else None
        nxt = phases[goto].get("next", [])
        return resolve(nxt[0]["goto"], seen + (goto,)) if nxt else None

    new_phases = []
    for p in flow["phases"]:
        if str(p["id"]) not in kept_phase_ids:
            continue
        p = json.loads(json.dumps(p))
        nexts = []
        for n in p.get("next", []):
            target = resolve(n["goto"])
            if target:
                nexts.append({**n, "goto": target})
        p["next"] = nexts
        new_phases.append(p)

    plan = {
        "shop": shop, "rawTable": f"{RAW_BUCKET}.{raw}", "origin": origin,
        "template": {"shop": TEMPLATE_SHOP, "flowId": TEMPLATE_FLOW_ID},
        "configs": configs,
        "flow": {"name": shop, "phases": new_phases,
                 "tasks": [json.loads(json.dumps(t)) for t in tasks]},
        "skippedTemplateTasks": skipped,
        "problems": problems,
    }
    with open(os.path.join(args.out, "plan.json"), "w") as f:
        json.dump(plan, f, indent=2, ensure_ascii=False)

    print(f"Plan written to {os.path.join(args.out, 'plan.json')}\n")
    print("Will create:")
    for c in configs:
        extra = f" (+{len(c['rows'])} row)" if c["rows"] else ""
        print(f"  {c['templateComponentId']:38} {c['name']}{extra}")
    print(f"  {'keboola.flow':38} {shop}")
    print("\nFlow phases:", " -> ".join(p["name"] for p in new_phases))
    print("\nNot cloned (template tasks disabled or set up by hand):")
    for s in skipped:
        print(f"  {s['componentId']}/{s['configId']}")
    if problems:
        print("\nPROBLEMS (fix before apply):")
        for p in problems:
            print("  -", p)
        return 1
    return 0


# ---------------------------------------------------------------- apply

def cmd_apply(args):
    with open(os.path.join(args.plan, "plan.json")) as f:
        plan = json.load(f)
    if plan["problems"]:
        sys.exit("The plan has problems, run plan again after fixing them.")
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
            t = json.loads(json.dumps(t))
            old = str(t["task"]["configId"])
            t["task"]["configId"] = id_map[old]
            t["name"] = f"{t['task']['componentId']}-{id_map[old]}"
            tasks.append(t)
        flow_cfg = {"phases": plan["flow"]["phases"], "tasks": tasks}
        created = request("POST", "/v2/storage/components/keboola.flow/configs", {
            "name": plan["flow"]["name"],
            "description": f"Cloned from flow {TEMPLATE_SHOP} by the keboola-add-shop skill.",
            "configuration": json.dumps(flow_cfg, ensure_ascii=False),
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
    a = sub.add_parser("apply")
    a.add_argument("--plan", required=True, help="directory with plan.json from the plan command")
    args = p.parse_args()
    commands = {"create-table": cmd_create_table, "check": cmd_check, "plan": cmd_plan, "apply": cmd_apply}
    sys.exit(commands[args.cmd](args))


if __name__ == "__main__":
    main()
