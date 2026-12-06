import os
import re
import json
import socket
import traceback
import urllib.parse
import urllib.request
import psycopg2
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
DAILY_TARGET = int(os.environ.get("DAILY_EXTRACT_TARGET", "50"))
_orig_getaddrinfo = socket.getaddrinfo
def _ipv4_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    return _orig_getaddrinfo(host, port, socket.AF_INET, type, proto, flags)
socket.getaddrinfo = _ipv4_getaddrinfo
OVERPASS_URLS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
]
QUERIES = [
    '[out:json][timeout:20];node["amenity"~"clinic|doctors|dentist|pharmacy"](22.95,72.48,23.12,72.68);out tags;',
    '[out:json][timeout:20];node["shop"~"beauty|hairdresser|optician|chemist|electronics"](22.95,72.48,23.12,72.68);out tags;',
]
def clean_indian_phone(raw):
    digits = re.sub(r"\D", "", str(raw or ""))
    if len(digits) == 10:
        return f"91{digits}"
    if len(digits) == 12 and digits.startswith("91"):
        return digits
    if len(digits) == 11 and digits.startswith("0"):
        return f"91{digits[1:]}"
    return ""
def fetch_overpass(q):
    data = urllib.parse.urlencode({"data": q}).encode("utf-8")
    for url in OVERPASS_URLS:
        try:
            req = urllib.request.Request(
                url,
                data=data,
                headers={
                    "Content-Type": "application/x-www-form-urlencoded",
                    "User-Agent": "MDP-Autopilot-GHAction/1.0",
                    "Accept": "application/json",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=25) as resp:
                raw = resp.read().decode("utf-8", errors="ignore").strip()
                if raw.startswith("{"):
                    return json.loads(raw).get("elements", [])
                print(f"Source non-JSON ({url}): {raw[:60]}")
        except Exception as exc:
            print(f"Source warning ({url}): {exc}")
    return []
def main():
    if not DATABASE_URL:
        print("DATABASE_URL missing in GitHub Secrets; skipping DB insert.")
        return
    saved = 0
    conn = None
    try:
        conn = psycopg2.connect(DATABASE_URL)
        with conn.cursor() as cur:
            for q in QUERIES:
                if saved >= DAILY_TARGET:
                    break
                elements = fetch_overpass(q)
                for el in elements:
                    if saved >= DAILY_TARGET:
                        break
                    tags = el.get("tags") or {}
                    name = (tags.get("name") or "").strip()
                    website = (tags.get("website") or tags.get("contact:website") or tags.get("url") or "").strip()
                    if not name or website:
                        continue
                    raw_phone = (
                        tags.get("phone")
                        or tags.get("contact:phone")
                        or tags.get("contact:whatsapp")
                        or tags.get("contact:mobile")
                        or ""
                    )
                    phone = clean_indian_phone(raw_phone)
                    if not phone:
                        continue
                    cur.execute('SELECT 1 FROM "ProtectedContact" WHERE "phone" = %s LIMIT 1', (phone,))
                    if cur.fetchone():
                        continue
                    cur.execute(
                        '''
                        INSERT INTO "Lead" (
                            "id", "businessName", "phone", "category", "city",
                            "hasWebsite", "label", "unsubscribed", "createdAt", "updatedAt"
                        )
                        VALUES (
                            gen_random_uuid()::text, %s, %s, %s, %s,
                            false, 'Queued', false, NOW(), NOW()
                        )
                        ON CONFLICT ("phone") DO NOTHING
                        ''',
                        (
                            name,
                            phone,
                            tags.get("amenity") or tags.get("shop") or "Local Business",
                            tags.get("addr:city") or "Ahmedabad",
                        ),
                    )
                    if cur.rowcount > 0:
                        saved += 1
            conn.commit()
    except Exception:
        print("Database/sync error occurred:")
        traceback.print_exc()
        raise
    finally:
        if conn:
            conn.close()
    print(f"Daily lead sync finished: {saved}/{DAILY_TARGET} new leads added.")
if __name__ == "__main__":
    main()