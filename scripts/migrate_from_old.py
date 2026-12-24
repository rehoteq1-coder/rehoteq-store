#!/usr/bin/env python3
"""Migrate Rehoteq Stores data from the old Firebase project (rehoteq-store)
to the new one (rehoteq-store-v2) over the Firestore REST API.

Default mode (no --push): reads everything readable from the old project and
writes a readable JSON backup to ./backup_local/vendors_full.json (gitignored;
never commit it, it holds real vendor data).

With --push NEW_KEY: also writes every migrated document into the new project,
preserving document IDs. Run it while the new project's Firestore rules are
temporarily open, then lock the rules down again afterwards.
"""
import json, os, sys, urllib.parse, urllib.request

OLD_KEY = "AIzaSyC44MdQg6MYyyYx3t29YOah9BgNOZYZtzI"
OLD_BASE = "https://firestore.googleapis.com/v1/projects/rehoteq-store/databases/(default)/documents"
NEW_BASE = "https://firestore.googleapis.com/v1/projects/rehoteq-store-v2/databases/(default)/documents"
BACKUP_DIR = "backup_local"

def get(url):
    req = urllib.request.Request(url)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)

def list_all(path, key):
    docs, token = [], None
    while True:
        q = [("pageSize", "1000"), ("key", key)]
        if token: q.append(("pageToken", token))
        d = get(f"{path}?{urllib.parse.urlencode(q)}")
        docs += d.get("documents", [])
        token = d.get("nextPageToken")
        if not token: break
    return docs

def unwrap(v):
    if not isinstance(v, dict): return v
    if "stringValue" in v: return v["stringValue"]
    if "integerValue" in v: return int(v["integerValue"])
    if "doubleValue" in v: return float(v["doubleValue"])
    if "booleanValue" in v: return v["booleanValue"]
    if "timestampValue" in v: return v["timestampValue"]
    if "nullValue" in v: return None
    if "mapValue" in v: return {k: unwrap(x) for k, x in v["mapValue"]["fields"].items()}
    if "arrayValue" in v: return [unwrap(x) for x in v["arrayValue"].get("values", [])]
    return v

def doc_id(doc): return doc["name"].rstrip("/").split("/")[-1]

def post(url, fields):
    r = urllib.request.Request(url, data=json.dumps({"fields": fields}).encode(),
        headers={"Content-Type": "application/json"}, method="POST")
    urllib.request.urlopen(r, timeout=30)

def main():
    push = "--push" in sys.argv
    new_key = sys.argv[sys.argv.index("--push") + 1] if push else None
    os.makedirs(BACKUP_DIR, exist_ok=True)
    vendors = list_all(f"{OLD_BASE}/vendors", OLD_KEY)
    out = []
    for v in vendors:
        vid = doc_id(v)
        raw_fields = v.get("fields", {})
        rec = {"id": vid, "_raw_fields": raw_fields,
               "data": {k: unwrap(x) for k, x in raw_fields.items()}}
        for sub in ("products", "groups"):
            try:
                subs = list_all(f"{OLD_BASE}/vendors/{vid}/{sub}", OLD_KEY)
            except Exception as e:
                print(f"  vendor {vid}: {sub} read failed: {e}"); subs = []
            rec[sub] = [{"id": doc_id(d), "fields": d.get("fields", {})} for d in subs]
            rec[sub + "_plain"] = [{"id": doc_id(d), **{k: unwrap(x) for k, x in d.get("fields", {}).items()}} for d in subs]
        out.append(rec)
        print(f"vendor {vid}: {len(rec['products'])} products, {len(rec['groups'])} groups")
    path = os.path.join(BACKUP_DIR, "vendors_full.json")
    with open(path, "w") as f: json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"BACKUP saved: {path} ({len(out)} vendors)")
    if push:
        for rec in out:
            post(f"{NEW_BASE}/vendors?documentId={rec['id']}&key={new_key}", rec["_raw_fields"])
            for sub in ("products", "groups"):
                for d in rec[sub]:
                    post(f"{NEW_BASE}/vendors/{rec['id']}/{sub}?documentId={d['id']}&key={new_key}", d["fields"])
            print(f"pushed {rec['id']}")
        print("PUSH COMPLETE")

if __name__ == "__main__":
    main()
