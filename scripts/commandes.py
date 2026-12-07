#!/usr/bin/env python3
"""
Suivi des commandes Shopify, en local, sur votre ordinateur.

    python3 scripts/commandes.py           # vos vraies commandes (identifiants : README, « Suivi des commandes »)
    python3 scripts/commandes.py --demo    # essai sans identifiants, avec des commandes fictives
    python3 scripts/commandes.py --check   # vérifie la connexion à Shopify, sans ouvrir le tableau de bord

Le tableau de bord s'ouvre dans le navigateur (http://localhost:8765). Il interroge Shopify toutes les
30 secondes, signale chaque nouvelle commande (notification et son) et montre où en est chacune :
payée, en fabrication, prête, expédiée (avec le suivi du colis), livrée. « En fabrication » et « Prête »
sont vos propres repères (Shopify ne les connaît pas) : ils sont gardés dans scripts/commandes-suivi.json.

Rien n'est publié : le dossier scripts/ n'est pas copié sur le site, le serveur n'écoute que sur votre
ordinateur (127.0.0.1) et les identifiants restent dans scripts/commandes.local.json, ignoré par git.
Bibliothèque standard de Python 3.8+ uniquement, rien à installer.
"""

import argparse
import json
import os
import re
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CONFIG = HERE / "commandes.local.json"
SUIVI = HERE / "commandes-suivi.json"
PRODUCTS = ROOT / "data" / "products.json"

API_VERSION = "2026-10"     # version de l'API Admin (à avancer quand Shopify la retire, environ 1 fois par an)
CACHE_SECONDS = 20          # Shopify n'est pas interrogé plus d'une fois toutes les 20 s
ORDERS_COUNT = 60           # commandes affichées (les plus récentes)
MARKS = ("fabrication", "prete")

SETUP_HELP = """
Identifiants Shopify manquants.

Créez le fichier scripts/commandes.local.json avec, au choix :

  1) l'application créée dans le Dev Dashboard de Shopify (cas général depuis 2026) :
     {"client_id": "…", "client_secret": "…"}

  2) ou le jeton d'une ancienne « application personnalisée » de l'admin Shopify :
     {"admin_token": "shpat_…"}

Étapes détaillées : README.md, section « Suivi des commandes ».
Pour voir le tableau de bord sans identifiants :  python3 scripts/commandes.py --demo
"""


class ShopifyError(Exception):
    """Erreur expliquée en français, affichée telle quelle dans le tableau de bord."""


# --------------------------------------------------------------------------- configuration

def load_config():
    cfg = {}
    if CONFIG.exists():
        try:
            cfg = json.loads(CONFIG.read_text("utf-8"))
        except ValueError as e:
            sys.exit(f"{CONFIG.name} n'est pas un JSON valide : {e}")
    for key, var in (("domain", "SHOPIFY_DOMAIN"), ("admin_token", "SHOPIFY_ADMIN_TOKEN"),
                     ("client_id", "SHOPIFY_CLIENT_ID"), ("client_secret", "SHOPIFY_CLIENT_SECRET")):
        if os.environ.get(var):
            cfg[key] = os.environ[var]
    cfg = {k: str(v).strip() for k, v in cfg.items() if isinstance(v, str) and v.strip()}
    if not cfg.get("domain"):
        try:
            cfg["domain"] = json.loads(PRODUCTS.read_text("utf-8"))["shop"]["shopify"]["domain"]
        except (OSError, ValueError, KeyError, TypeError):
            pass
    if cfg.get("domain"):
        cfg["domain"] = re.sub(r"^https?://", "", cfg["domain"]).strip("/").split("/")[0]
    return cfg


def load_marks():
    try:
        data = json.loads(SUIVI.read_text("utf-8"))
        return {str(k): v for k, v in data.items() if isinstance(v, dict) and v.get("etape") in MARKS}
    except (OSError, ValueError, AttributeError):
        return {}


def save_marks(marks):
    tmp = SUIVI.with_suffix(".tmp")
    tmp.write_text(json.dumps(marks, ensure_ascii=False, indent=1, sort_keys=True), "utf-8")
    tmp.replace(SUIVI)


# --------------------------------------------------------------------------- Shopify

ORDER_FIELDS = """
  id legacyResourceId name createdAt cancelledAt note
  displayFinancialStatus displayFulfillmentStatus
  totalPriceSet { shopMoney { amount currencyCode } }
  shippingLine { title }
  %s
  lineItems(first: 30) { nodes {
    title variantTitle quantity
    image { url(transform: {maxWidth: 200, maxHeight: 200}) }
    customAttributes { key value }
  } }
  fulfillments(first: 10) {
    createdAt displayStatus inTransitAt deliveredAt estimatedDeliveryAt
    trackingInfo(first: 3) { number url company }
  }
"""
# Nom et ville du client : « données client protégées » chez Shopify, demandées à part (voir README)
PII_FIELDS = "customer { displayName } shippingAddress { name city countryCodeV2 }"
QUERY = "query Commandes($first: Int!) { orders(first: $first, sortKey: CREATED_AT, reverse: true) { nodes { %s } } }"

MSG_PROTECTED = ("Shopify refuse l'accès aux commandes : l'application n'a pas l'accès aux « données client protégées ». "
                 "Dans le Dev Dashboard, ouvrez l'application, choisissez la distribution « Personnalisée » (Custom) pour "
                 "votre boutique, puis remplissez la page « Protected customer data » (accès aux commandes) et réinstallez "
                 "l'application. Détails : README, « Suivi des commandes ».")
MSG_SCOPE = ("Permission manquante : l'application doit avoir la permission « read_orders ». Ajoutez-la dans le Dev "
             "Dashboard (Versions > nouvelle version > Scopes), publiez la version, puis réinstallez l'application sur la "
             "boutique.")


def _http_body(err):
    try:
        return err.read().decode("utf-8", "replace")[:2000]
    except Exception:
        return ""


class Shopify:
    def __init__(self, domain, admin_token=None, client_id=None, client_secret=None, version=API_VERSION):
        self.domain = domain
        self.static = bool(admin_token)
        self.client_id, self.client_secret = client_id, client_secret
        self.version = version
        self._token = admin_token
        self._expires = float("inf") if admin_token else 0.0
        self.pii = True          # passe à False si Shopify refuse le nom / la ville des clients

    def _post(self, url, body, headers):
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=25) as r:
            return json.loads(r.read().decode("utf-8"))

    def _get_token(self, force=False):
        if self.static or (not force and self._token and time.time() < self._expires - 300):
            return self._token
        # Client credentials grant : jeton valable 24 h, redemandé automatiquement
        body = urllib.parse.urlencode({"grant_type": "client_credentials", "client_id": self.client_id,
                                       "client_secret": self.client_secret}).encode()
        try:
            data = self._post(f"https://{self.domain}/admin/oauth/access_token", body,
                              {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"})
        except urllib.error.HTTPError as e:
            detail = _http_body(e)
            if "shop_not_permitted" in detail or "application_cannot_be_found" in detail:
                raise ShopifyError(f"Shopify ne reconnaît pas l'application sur {self.domain} : vérifiez qu'elle est "
                                   "installée sur cette boutique et créée dans la même organisation Shopify "
                                   f"(réponse : {detail[:160]}).")
            if e.code in (400, 401, 403):
                raise ShopifyError("Identifiants refusés par Shopify : vérifiez client_id et client_secret "
                                   f"(Dev Dashboard > votre application > Paramètres). Réponse : {detail[:160] or e.code}")
            if e.code == 404:
                raise ShopifyError(f"Boutique introuvable : vérifiez le domaine « {self.domain} ».")
            raise ShopifyError(f"Shopify a répondu {e.code} à la demande de jeton, nouvel essai dans 30 s.")
        except urllib.error.URLError as e:
            raise ShopifyError(f"Shopify est injoignable (connexion internet ?) : {e.reason}")
        token = data.get("access_token")
        if not token:
            raise ShopifyError(f"Réponse inattendue de Shopify à la demande de jeton : {str(data)[:160]}")
        self._token = token
        self._expires = time.time() + float(data.get("expires_in") or 86399)
        return token

    def graphql(self, query, variables):
        url = f"https://{self.domain}/admin/api/{self.version}/graphql.json"
        payload = json.dumps({"query": query, "variables": variables}).encode()
        for attempt in (0, 1):
            headers = {"Content-Type": "application/json", "Accept": "application/json",
                       "X-Shopify-Access-Token": self._get_token(force=attempt > 0)}
            try:
                return self._post(url, payload, headers)
            except urllib.error.HTTPError as e:
                detail = _http_body(e)
                if e.code == 401 and attempt == 0 and not self.static:
                    continue                      # jeton expiré : on en redemande un
                if e.code == 401:
                    raise ShopifyError("Jeton refusé par Shopify (401) : l'application a peut-être été désinstallée, "
                                       "ou le jeton admin_token révoqué.")
                if e.code == 403:
                    raise ShopifyError(MSG_PROTECTED if "protected" in detail.lower() else MSG_SCOPE)
                if e.code == 402:
                    raise ShopifyError("Shopify indique que la boutique est en pause ou suspendue (402).")
                if e.code == 404:
                    raise ShopifyError(f"Introuvable (404) : vérifiez le domaine « {self.domain} » ; la version "
                                       f"d'API {self.version} est peut-être retirée (API_VERSION en haut du script).")
                raise ShopifyError(f"Shopify est momentanément indisponible ({e.code}), nouvel essai dans 30 s.")
            except urllib.error.URLError as e:
                raise ShopifyError(f"Shopify est injoignable (connexion internet ?) : {e.reason}")
        raise ShopifyError("Jeton refusé par Shopify.")

    @staticmethod
    def _explain(errors):
        text = " ".join(str(e.get("message", "")) for e in errors)
        codes = {str((e.get("extensions") or {}).get("code", "")) for e in errors}
        if "THROTTLED" in codes:
            return "Shopify demande de ralentir (trop de requêtes), nouvel essai dans 30 s."
        if "not approved" in text or "protected customer data" in text.lower():
            return MSG_PROTECTED
        if "ACCESS_DENIED" in codes or "read_orders" in text:
            return MSG_SCOPE
        return "Shopify a renvoyé une erreur : " + text[:300]

    def fetch_orders(self, count=ORDERS_COUNT):
        resp = self.graphql(QUERY % (ORDER_FIELDS % (PII_FIELDS if self.pii else "")), {"first": count})
        errors = resp.get("errors") or []
        if errors and self.pii and "THROTTLED" not in json.dumps(errors):
            # Souvent : nom / adresse des clients non accordés. On réessaie sans ces champs.
            reduced = self.graphql(QUERY % (ORDER_FIELDS % ""), {"first": count})
            if not reduced.get("errors"):
                self.pii = False
                print("  (Shopify refuse le nom et la ville des clients : affichage sans ces informations. "
                      f"Réponse : {str(errors)[:200]})", file=sys.stderr)
                resp, errors = reduced, []
        if errors:
            raise ShopifyError(self._explain(errors))
        try:
            return resp["data"]["orders"]["nodes"]
        except (KeyError, TypeError):
            raise ShopifyError(f"Réponse inattendue de Shopify : {str(resp)[:200]}")


# --------------------------------------------------------------------------- mise en forme

SHIP_LABELS = {
    "LABEL_PRINTED": "Étiquette imprimée", "LABEL_PURCHASED": "Étiquette achetée",
    "CARRIER_PICKED_UP": "Pris en charge par le transporteur", "IN_TRANSIT": "En transit",
    "OUT_FOR_DELIVERY": "En cours de livraison", "ATTEMPTED_DELIVERY": "Tentative de livraison",
    "READY_FOR_PICKUP": "Disponible en point retrait", "PICKED_UP": "Retiré", "DELIVERED": "Livré",
    "NOT_DELIVERED": "Problème de livraison", "FAILURE": "Problème de livraison",
}
SHIP_PROBLEMS = {"ATTEMPTED_DELIVERY", "NOT_DELIVERED", "FAILURE"}
UNPAID = {"PENDING": "Paiement en attente", "AUTHORIZED": "Paiement autorisé, à encaisser",
          "PARTIALLY_PAID": "Paiement partiel", "EXPIRED": "Paiement expiré"}


def normalize(o, domain, marks):
    oid = str(o.get("legacyResourceId") or str(o.get("id", "")).rsplit("/", 1)[-1])
    fin = o.get("displayFinancialStatus") or ""
    ful = o.get("displayFulfillmentStatus") or ""

    shipments = []
    for f in o.get("fulfillments") or []:
        status = f.get("displayStatus") or ""
        if status in ("CANCELED", "LABEL_VOIDED"):
            continue
        delivered = status in ("DELIVERED", "PICKED_UP") or bool(f.get("deliveredAt"))
        shipments.append({
            "label": SHIP_LABELS.get(status, "Expédié") if not delivered else "Livré",
            "problem": status in SHIP_PROBLEMS,
            "delivered": delivered,
            "shipped_at": f.get("createdAt"),
            "delivered_at": f.get("deliveredAt"),
            "eta": f.get("estimatedDeliveryAt"),
            "tracking": [{"number": t.get("number") or "", "company": t.get("company") or "",
                          "url": t.get("url") if str(t.get("url") or "").startswith("https://") else ""}
                         for t in (f.get("trackingInfo") or [])],
        })

    mark = (marks.get(oid) or {}).get("etape")
    if o.get("cancelledAt"):
        stage = "annulee"
    elif fin in ("REFUNDED", "VOIDED"):
        stage = "remboursee"
    elif shipments and all(s["delivered"] for s in shipments) and ful == "FULFILLED":
        stage = "livree"
    elif shipments or ful in ("FULFILLED", "PARTIALLY_FULFILLED"):
        stage = "expediee"
    elif mark in MARKS:
        stage = mark
    else:
        stage = "payee"

    money = (o.get("totalPriceSet") or {}).get("shopMoney") or {}
    addr = o.get("shippingAddress") or {}
    items = []
    for li in (o.get("lineItems") or {}).get("nodes") or []:
        attrs = [{"key": str(a.get("key") or ""), "value": str(a.get("value") or "")}
                 for a in (li.get("customAttributes") or [])
                 if a.get("value") and not str(a.get("key") or "").startswith("_")]
        variant = li.get("variantTitle") or ""
        items.append({"title": li.get("title") or "", "variant": "" if variant == "Default Title" else variant,
                      "quantity": li.get("quantity") or 1, "image": (li.get("image") or {}).get("url") or "",
                      "attrs": attrs})

    return {
        "id": oid,
        "name": o.get("name") or f"#{oid}",
        "created": o.get("createdAt"),
        "stage": stage,
        "mark_at": (marks.get(oid) or {}).get("le") if stage == mark else None,
        "paid": fin not in UNPAID,
        "payment_label": UNPAID.get(fin, ""),
        "partial": ful == "PARTIALLY_FULFILLED",
        "total": money.get("amount"),
        "currency": money.get("currencyCode") or "EUR",
        "customer": (o.get("customer") or {}).get("displayName") or addr.get("name") or "",
        "city": addr.get("city") or "",
        "country": addr.get("countryCodeV2") or "",
        "shipping": (o.get("shippingLine") or {}).get("title") or "",
        "note": o.get("note") or "",
        "items": items,
        "shipments": shipments,
        "admin_url": f"https://{domain}/admin/orders/{oid}" if domain else "",      # vide en démo
    }


# --------------------------------------------------------------------------- démo

def demo_source(started):
    """Commandes fictives au format de l'API Shopify ; une nouvelle commande « arrive » 40 s après le lancement."""
    try:
        products = [p for p in json.loads(PRODUCTS.read_text("utf-8"))["products"] if p.get("shopify")]
    except (OSError, ValueError, KeyError):
        products = []

    def product(word, fallback):
        for p in products:
            if word.lower() in p.get("title", "").lower():
                title = " ".join(re.split(r"\s[-–]\s?|\s?[-–]\s", p["title"])[0].split())
                img = (p.get("images") or [""])[0].replace("il_794xN", "il_340x270")
                return title, img, float(p["shopify"].get("price") or 20)
        return fallback, "", 19.99

    now = datetime.now(timezone.utc)

    def iso(delta):
        return (now - delta).isoformat(timespec="seconds").replace("+00:00", "Z")

    def order(num, ago, who, city, lines, fin="PAID", ful="UNFULFILLED", ships=(), cancelled=False, note="",
              shipping="Colissimo"):
        total = sum(product(w, w)[2] * q for w, q, _ in lines) + 4.95
        return {
            "id": f"gid://shopify/Order/{5600000000 + num}", "legacyResourceId": str(5600000000 + num),
            "name": f"#{num}", "createdAt": iso(ago), "cancelledAt": iso(ago - timedelta(hours=2)) if cancelled else None,
            "note": note, "displayFinancialStatus": fin, "displayFulfillmentStatus": ful,
            "totalPriceSet": {"shopMoney": {"amount": f"{total:.2f}", "currencyCode": "EUR"}},
            "shippingLine": {"title": shipping},
            "customer": {"displayName": who}, "shippingAddress": {"name": who, "city": city, "countryCodeV2": "FR"},
            "lineItems": {"nodes": [{
                "title": product(w, w)[0], "variantTitle": None, "quantity": q,
                "image": {"url": product(w, w)[1]} if product(w, w)[1] else None,
                "customAttributes": [{"key": k, "value": v} for k, v in attrs],
            } for w, q, attrs in lines]},
            "fulfillments": list(ships),
        }

    def ship(status, ago, number, eta=None, delivered=None, company="Colissimo"):
        return {"createdAt": iso(ago), "displayStatus": status, "inTransitAt": None,
                "deliveredAt": iso(delivered) if delivered else None, "estimatedDeliveryAt": eta,
                "trackingInfo": [{"number": number, "company": company,
                                  "url": f"https://www.laposte.fr/outils/suivre-vos-envois?code={number}"}]}

    orders = [
        order(1012, timedelta(minutes=25), "Camille D.", "Lyon",
              [("Personnalisée", 1, [("Pokémon souhaité", "Lucario"), ("Précisions", "version chromatique, prénom « Théo » au dos")])],
              note="C'est pour un anniversaire le 20 décembre, merci !"),
        order(1011, timedelta(hours=3, minutes=10), "Julien M.", "Nantes",
              [("Lilo et Stitch", 1, []), ("Evolie", 1, [])]),
        order(1010, timedelta(days=1, hours=2), "Sophie L.", "Bordeaux", [("chat en bois", 2, [])]),
        order(1009, timedelta(days=2, hours=5), "Thomas R.", "Lille", [("Tortank", 1, [])], ful="FULFILLED",
              ships=[ship("IN_TRANSIT", timedelta(days=1, hours=3), "6A00000000001",
                          eta=(now + timedelta(days=1)).isoformat(timespec="seconds").replace("+00:00", "Z"))]),
        order(1008, timedelta(days=4), "Léa B.", "Rennes", [("Roi Lion", 1, [])], ful="FULFILLED",
              ships=[ship("FULFILLED", timedelta(days=3), "1L00000000002", company="La Poste")], shipping="Lettre suivie"),
        order(1007, timedelta(days=6), "Nicolas P.", "Toulouse", [("renard", 1, [])], ful="FULFILLED",
              ships=[ship("DELIVERED", timedelta(days=5), "6A00000000003", delivered=timedelta(days=3))]),
        order(1006, timedelta(days=8), "Manon G.", "Strasbourg", [("Florizarre", 1, [])], fin="REFUNDED", cancelled=True),
    ]
    marks = {"5600001011": {"etape": "fabrication", "le": iso(timedelta(hours=1))},
             "5600001010": {"etape": "prete", "le": iso(timedelta(hours=4))}}
    new_order = order(1013, timedelta(0), "Hugo F.", "Marseille", [("Florizarre", 1, [])])
    new_order["createdAt"] = datetime.fromtimestamp(started + 40, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")

    def fetch():
        return ([new_order] if time.time() - started > 40 else []) + orders

    return fetch, marks


# --------------------------------------------------------------------------- serveur

class App:
    def __init__(self, domain, fetch, marks, demo=False, shop=None):
        self.domain, self.fetch, self.marks, self.demo, self.shop = domain, fetch, marks, demo, shop
        self.lock = threading.Lock()
        self.raw, self.updated, self.error, self.fetched_at = [], None, None, 0.0

    def refresh(self, force=False):
        with self.lock:
            if not force and time.time() - self.fetched_at < CACHE_SECONDS:
                return
            try:
                self.raw = self.fetch()
                self.updated = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
                self.error = None
            except ShopifyError as e:
                self.error = str(e)
            except Exception as e:          # ne jamais faire tomber le tableau de bord
                traceback.print_exc()
                self.error = f"Erreur inattendue : {e}"
            self.fetched_at = time.time()

    def payload(self):
        with self.lock:
            return {
                "demo": self.demo, "domain": self.domain, "updated": self.updated, "error": self.error,
                "pii": self.shop.pii if self.shop else True,
                "orders": [normalize(o, self.domain, self.marks) for o in self.raw],
            }

    def set_mark(self, oid, etape):
        with self.lock:
            if etape in MARKS:
                self.marks[oid] = {"etape": etape,
                                   "le": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")}
            else:
                self.marks.pop(oid, None)
            if not self.demo:
                save_marks(self.marks)


STATIC = {".woff2": "font/woff2", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webp": "image/webp"}
CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
       "img-src 'self' https: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


class Handler(BaseHTTPRequestHandler):
    app = None
    port = 8765
    server_version = "WBCommandes"

    def log_message(self, fmt, *args):
        pass

    def _local(self):
        # Protège contre les autres sites ouverts dans le navigateur (DNS rebinding, requêtes croisées)
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        origin = self.headers.get("Origin")
        allowed = {f"http://localhost:{self.port}", f"http://127.0.0.1:{self.port}"}
        return host in ("localhost", "127.0.0.1") and (origin is None or origin in allowed)

    def _send(self, code, body, ctype, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, data, code=200):
        self._send(code, json.dumps(data, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8",
                   {"Cache-Control": "no-store"})

    def do_GET(self):
        if not self._local():
            return self._send(403, b"Interdit", "text/plain; charset=utf-8")
        url = urllib.parse.urlparse(self.path)
        if url.path == "/":
            return self._send(200, PAGE.encode("utf-8"), "text/html; charset=utf-8",
                              {"Cache-Control": "no-store", "Content-Security-Policy": CSP})
        if url.path == "/api/orders":
            self.app.refresh(force="force=1" in url.query)
            return self._json(self.app.payload())
        if url.path == "/assets/css/fonts.css" or re.fullmatch(r"/assets/fonts/[\w.-]+\.woff2", url.path) \
                or re.fullmatch(r"/Images/logo[\w-]*\.(png|webp)", url.path):
            f = ROOT / url.path.lstrip("/")
            if f.is_file():
                return self._send(200, f.read_bytes(), STATIC[f.suffix], {"Cache-Control": "max-age=86400"})
        self._send(404, b"Introuvable", "text/plain; charset=utf-8")

    def do_POST(self):
        if not self._local() or urllib.parse.urlparse(self.path).path != "/api/etape":
            return self._send(403, b"Interdit", "text/plain; charset=utf-8")
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self._send(415, b"JSON attendu", "text/plain; charset=utf-8")
        try:
            length = int(self.headers.get("Content-Length") or 0)
            data = json.loads(self.rfile.read(min(length, 4000)).decode("utf-8"))
            oid, etape = str(data.get("id") or ""), data.get("etape")
            if not oid.isdigit() or etape not in MARKS + (None,):
                raise ValueError
        except (ValueError, AttributeError):
            return self._json({"error": "Requête invalide"}, 400)
        self.app.set_mark(oid, etape)
        self._json(self.app.payload())


def main():
    ap = argparse.ArgumentParser(description="Tableau de bord local des commandes Shopify.")
    ap.add_argument("--demo", action="store_true", help="commandes fictives, sans identifiants")
    ap.add_argument("--check", action="store_true", help="vérifie la connexion à Shopify et quitte")
    ap.add_argument("--port", type=int, default=8765, help="port local (défaut : 8765)")
    ap.add_argument("--no-browser", action="store_true", help="ne pas ouvrir le navigateur")
    args = ap.parse_args()

    if args.demo:
        fetch, marks = demo_source(time.time())
        app = App(None, fetch, marks, demo=True)
    else:
        cfg = load_config()
        if not cfg.get("domain"):
            sys.exit("Domaine de la boutique inconnu : ajoutez \"domain\": \"xxxx.myshopify.com\" dans "
                     f"{CONFIG.relative_to(ROOT)}.")
        if not (cfg.get("admin_token") or (cfg.get("client_id") and cfg.get("client_secret"))):
            sys.exit(SETUP_HELP)
        shop = Shopify(cfg["domain"], cfg.get("admin_token"), cfg.get("client_id"), cfg.get("client_secret"))
        app = App(cfg["domain"], shop.fetch_orders, load_marks(), shop=shop)

    if args.check:
        app.refresh(force=True)
        data = app.payload()
        if data["error"]:
            sys.exit("Échec : " + data["error"])
        print(f"Connexion OK ({app.domain or "démo"}) : {len(data['orders'])} commande(s) lue(s)"
              + ("" if data["pii"] else " — sans nom ni ville des clients (accès refusé par Shopify)") + ".")
        for o in data["orders"][:5]:
            print(f"  {o['name']:>7}  {o['created'][:10]}  {o['stage']:<12} {o['customer']}")
        return

    Handler.app, Handler.port = app, args.port
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError:
        sys.exit(f"Le port {args.port} est déjà pris : le tableau de bord tourne peut-être déjà "
                 f"(http://localhost:{args.port}), sinon lancez avec --port {args.port + 1}.")
    url = f"http://localhost:{args.port}"
    print(f"Suivi des commandes{' (démo)' if args.demo else ''} : {url}   (Ctrl+C pour arrêter)")
    if not args.no_browser:
        threading.Timer(0.5, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nArrêté.")


# --------------------------------------------------------------------------- page

PAGE = r"""<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Commandes · Wooden Brothers</title>
<link rel="icon" href="/Images/logo32.png">
<link rel="stylesheet" href="/assets/css/fonts.css">
<style>
:root{
  --bg:#F7F2E8;--bg-2:#EFE6D3;--surface:#FFFDF8;--ink:#1E2A21;--ink-2:#4F5B52;--ink-3:#7E877F;
  --line:rgba(30,42,33,.12);--forest:#2F5B37;--forest-2:#244A2C;--forest-3:#1B3A23;--moss:#DDE8D8;
  --wood:#D9B46B;--wood-2:#C39B52;--wood-3:#F1E2BC;--caramel:#A3722C;--alert:#9B3B2A;--alert-bg:#F5E0D8;
  --radius:18px;--radius-sm:10px;--shadow-sm:0 1px 2px rgba(30,42,33,.05),0 6px 18px rgba(30,42,33,.06);
  --display:'Fraunces','Iowan Old Style',Georgia,serif;--body:'DM Sans',system-ui,-apple-system,'Segoe UI',sans-serif;
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 var(--body);-webkit-font-smoothing:antialiased}
button{font:inherit;cursor:pointer}
a{color:var(--forest)}
.top{background:var(--forest-3);color:var(--cream,#F7F2E8)}
.top__in{max-width:1080px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.top img{width:40px;height:40px;border-radius:50%;background:#F7F2E8}
.top h1{font:600 22px/1.1 var(--display);margin:0;letter-spacing:-.01em}
.top h1 small{display:block;font:400 13px/1.3 var(--body);opacity:.75;margin-top:3px}
.top__right{margin-left:auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.status{display:flex;align-items:center;gap:7px;font-size:13px;opacity:.9}
.dot{width:9px;height:9px;border-radius:50%;background:#8FC79A;box-shadow:0 0 0 3px rgba(143,199,154,.25)}
.dot.is-err{background:#E8A090;box-shadow:0 0 0 3px rgba(232,160,144,.25)}
.dot.is-load{background:var(--wood)}
.btn{border:1px solid transparent;border-radius:999px;padding:8px 16px;font-weight:600;font-size:14px;line-height:1.2;
  display:inline-flex;align-items:center;gap:6px;text-decoration:none;white-space:nowrap}
.btn--ghost{background:transparent;color:inherit;border-color:rgba(247,242,232,.35)}
.btn--ghost:hover{background:rgba(247,242,232,.1)}
.btn--primary{background:var(--forest);color:#fff}
.btn--primary:hover{background:var(--forest-2)}
.btn--wood{background:var(--wood);color:var(--forest-3)}
.btn--wood:hover{background:var(--wood-2)}
.btn--line{background:var(--surface);color:var(--ink);border-color:var(--line)}
.btn--line:hover{border-color:var(--ink-3)}
.btn--link{background:none;border:0;padding:8px 4px;color:var(--ink-3);font-weight:500}
.btn--link:hover{color:var(--ink)}
.btn[disabled]{opacity:.5;cursor:not-allowed}
.btn:focus-visible,.tab:focus-visible{outline:3px solid var(--wood);outline-offset:2px}
.pill{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600;letter-spacing:.02em}
.pill--demo{background:var(--wood);color:var(--forest-3)}
main{max-width:1080px;margin:0 auto;padding:22px 20px 60px}
.banner{border-radius:var(--radius-sm);padding:12px 16px;margin:0 0 16px;font-size:14px;border:1px solid}
.banner--err{background:var(--alert-bg);border-color:rgba(155,59,42,.25);color:#5E2216}
.banner--info{background:var(--wood-3);border-color:rgba(163,114,44,.25);color:#5A3F14}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:22px}
.stat{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-sm);padding:14px 16px}
.stat b{display:block;font:600 30px/1 var(--display);color:var(--forest)}
.stat span{font-size:13px;color:var(--ink-2)}
.stat.is-hot b{color:var(--caramel)}
.tabs{display:flex;gap:6px;flex-wrap:wrap;border-bottom:1px solid var(--line);margin-bottom:18px}
.tab{background:none;border:0;border-bottom:3px solid transparent;padding:10px 12px;color:var(--ink-2);font-weight:600;margin-bottom:-1px}
.tab[aria-selected=true]{color:var(--forest-3);border-color:var(--forest)}
.tab .n{display:inline-block;min-width:22px;padding:0 6px;margin-left:6px;border-radius:999px;background:var(--bg-2);font-size:12px;text-align:center}
.tab[aria-selected=true] .n{background:var(--forest);color:#fff}
.tabs__right{margin-left:auto;align-self:center}
.list{display:grid;gap:14px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow-sm);padding:18px 20px}
.card.is-new{border-color:var(--wood);box-shadow:0 0 0 3px rgba(217,180,107,.35),var(--shadow-sm)}
.card.is-off{opacity:.6}
.card__head{display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap}
.card__num{font:600 20px/1.2 var(--display);margin:0}
.card__who{font-weight:600}
.card__meta{color:var(--ink-3);font-size:13px}
.card__total{margin-left:auto;text-align:right;font:600 19px/1.2 var(--display)}
.new{background:var(--wood);color:var(--forest-3);border:0;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;margin-left:8px;vertical-align:3px}
.new:hover{background:var(--wood-2)}
.steps{list-style:none;display:grid;grid-template-columns:repeat(5,1fr);margin:16px 0 14px;padding:0;counter-reset:s}
.steps li{position:relative;text-align:center;font-size:12.5px;color:var(--ink-3);padding-top:24px}
.steps li::before{content:"";position:absolute;top:4px;left:50%;width:14px;height:14px;margin-left:-7px;border-radius:50%;
  background:var(--surface);border:2px solid #C9CEC6;z-index:1}
.steps li::after{content:"";position:absolute;top:10px;left:-50%;width:100%;height:2px;background:#DCDFD8}
.steps li:first-child::after{display:none}
.steps li.done{color:var(--ink-2)}
.steps li.done::before{background:var(--forest);border-color:var(--forest)}
.steps li.done::after,.steps li.now::after{background:var(--forest)}
.steps li.now{color:var(--forest-3);font-weight:700}
.steps li.now::before{background:var(--wood);border-color:var(--wood-2);box-shadow:0 0 0 4px rgba(217,180,107,.3)}
.steps li.warn{color:var(--alert);font-weight:700}
.steps li.warn::before{background:var(--alert-bg);border-color:var(--alert)}
.steps small{display:block;font-weight:400;color:var(--ink-3)}
.items{display:grid;gap:10px;margin:0;padding:0;list-style:none}
.item{display:flex;gap:12px;align-items:flex-start}
.item img,.item .ph{width:56px;height:56px;border-radius:10px;object-fit:cover;background:var(--bg-2);flex:none}
.item__t{font-weight:600}
.item__q{color:var(--caramel);font-weight:700;margin-left:4px;white-space:nowrap}
.attrs{margin:4px 0 0;padding:6px 10px;background:var(--wood-3);border-radius:8px;font-size:14px}
.attrs div{white-space:pre-wrap;overflow-wrap:anywhere}
.attrs b{font-weight:600}
.note{margin:12px 0 0;padding:8px 12px;border-left:3px solid var(--wood);background:var(--bg);font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.ship{margin:12px 0 0;font-size:14px;display:grid;gap:4px}
.ship .warn{color:var(--alert);font-weight:600}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:16px;padding-top:14px;border-top:1px dashed var(--line)}
.actions .since{color:var(--ink-3);font-size:13px;margin-right:auto}
.empty{text-align:center;color:var(--ink-2);padding:50px 20px;background:var(--surface);border:1px dashed var(--line);border-radius:var(--radius)}
.empty b{display:block;font:600 20px/1.3 var(--display);color:var(--ink);margin-bottom:4px}
.foot{color:var(--ink-3);font-size:12.5px;text-align:center;margin-top:30px}
@media (max-width:640px){
  .stats{grid-template-columns:repeat(2,1fr)}
  .steps li{font-size:11px}
  .card{padding:16px}
  .card__total{margin-left:0;text-align:left;width:100%}
}
@media (prefers-reduced-motion:no-preference){.card.is-new{animation:pop .5s ease-out}}
@keyframes pop{from{transform:scale(.98);opacity:.4}to{transform:none;opacity:1}}
</style>
</head>
<body>
<header class="top"><div class="top__in">
  <img src="/Images/logo192.png" alt="">
  <h1>Commandes <small>Wooden Brothers · boutique Shopify</small></h1>
  <div class="top__right">
    <span class="status" id="status"><span class="dot is-load"></span><span>Connexion…</span></span>
    <button class="btn btn--ghost" id="alerts" type="button"></button>
    <button class="btn btn--ghost" id="refresh" type="button">Actualiser</button>
  </div>
</div></header>
<main>
  <div id="banners"></div>
  <section class="stats" id="stats" aria-label="Résumé"></section>
  <div class="tabs" role="tablist" id="tabs"></div>
  <section class="list" id="list" aria-live="polite"></section>
  <p class="foot">Mis à jour toutes les 30 secondes tant que cet onglet reste ouvert. « En fabrication » et « Prête » sont
  vos repères à vous : ils restent sur cet ordinateur. L'expédition et le suivi du colis viennent de Shopify.</p>
</main>
<script>
(function () {
  'use strict';
  var POLL = 30000;
  var STEPS = [['payee', 'Payée'], ['fabrication', 'En fabrication'], ['prete', 'Prête'], ['expediee', 'Expédiée'], ['livree', 'Livrée']];
  var TODO = ['payee', 'fabrication', 'prete'];
  var TABS = [
    ['afaire', 'À préparer', function (o) { return TODO.indexOf(o.stage) >= 0; }],
    ['route', 'En route', function (o) { return o.stage === 'expediee'; }],
    ['livrees', 'Livrées', function (o) { return o.stage === 'livree'; }],
    ['toutes', 'Toutes', function () { return true; }]
  ];
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  var state = {
    data: null, offline: false, loading: false,
    tab: store.get('wb-onglet', 'afaire'),
    seen: store.get('wb-vues', null),
    notified: {}, unread: 0,
    alerts: store.get('wb-alertes', false), audio: null
  };

  /* ---------- utilitaires ---------- */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  var rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
  function ago(iso) {
    if (!iso) return '';
    var s = (new Date(iso) - Date.now()) / 1000, a = Math.abs(s);
    if (a < 60) return 'à l’instant';
    if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
    if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
    return rtf.format(Math.round(s / 86400), 'day');
  }
  function date(iso, withTime) {
    if (!iso) return '';
    var o = { weekday: 'short', day: 'numeric', month: 'short' };
    if (withTime) { o.hour = '2-digit'; o.minute = '2-digit'; }
    return new Intl.DateTimeFormat('fr-FR', o).format(new Date(iso));
  }
  function money(o) {
    if (o.total === null || o.total === undefined) return '';
    try { return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: o.currency || 'EUR' }).format(+o.total); }
    catch (e) { return o.total + ' ' + (o.currency || ''); }
  }
  function count(o) { return o.items.reduce(function (n, i) { return n + (i.quantity || 1); }, 0); }
  function itemsText(o) { return o.items.map(function (i) { return (i.quantity > 1 ? i.quantity + ' × ' : '') + i.title; }).join(', '); }

  /* ---------- nouvelles commandes ---------- */
  function isSeen(id) { return !state.seen || state.seen.indexOf(id) >= 0; }
  function markSeen(ids) {
    if (!state.seen) state.seen = [];
    ids.forEach(function (id) { if (state.seen.indexOf(id) < 0) state.seen.push(id); });
    state.seen = state.seen.slice(-800);
    store.set('wb-vues', state.seen);
    render();
  }
  function detectNew() {
    var orders = state.data.orders.filter(function (o) { return o.stage !== 'annulee'; });
    if (!state.seen) { state.seen = orders.map(function (o) { return o.id; }); store.set('wb-vues', state.seen); return; }
    var fresh = orders.filter(function (o) { return !isSeen(o.id) && !state.notified[o.id]; });
    if (!fresh.length) return;
    fresh.forEach(function (o) { state.notified[o.id] = true; });
    if (document.hidden || !document.hasFocus()) { state.unread += fresh.length; updateTitle(); }
    chime();
    if (state.alerts && 'Notification' in window && Notification.permission === 'granted') {
      fresh.slice(0, 3).forEach(function (o) {
        try {
          var n = new Notification('Nouvelle commande ' + o.name + ' · ' + money(o),
            { body: (o.customer ? o.customer + ' — ' : '') + itemsText(o), icon: '/Images/logo192.png', tag: 'wb-' + o.id });
          n.onclick = function () { window.focus(); n.close(); };
        } catch (e) {}
      });
    }
  }
  function updateTitle() {
    document.title = (state.unread ? '(' + state.unread + ') Nouvelle commande · ' : '') + 'Commandes · Wooden Brothers';
  }
  function unlockAudio() {
    if (!state.alerts) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!state.audio) state.audio = new AC();
    if (state.audio.state === 'suspended') state.audio.resume();
  }
  function chime() {
    if (!state.alerts || !state.audio) return;
    var ctx = state.audio, t = ctx.currentTime;
    [[659.25, 0], [880, .16], [1318.5, .32]].forEach(function (n) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = n[0];
      g.gain.setValueAtTime(0, t + n[1]);
      g.gain.linearRampToValueAtTime(.22, t + n[1] + .02);
      g.gain.exponentialRampToValueAtTime(.001, t + n[1] + .6);
      o.connect(g); g.connect(ctx.destination); o.start(t + n[1]); o.stop(t + n[1] + .65);
    });
  }
  function toggleAlerts() {
    if (state.alerts) { state.alerts = false; store.set('wb-alertes', false); renderTop(); return; }
    state.alerts = true; store.set('wb-alertes', true); unlockAudio(); chime();
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().then(renderTop, renderTop);
    }
    renderTop();
  }

  /* ---------- réseau ---------- */
  function load(force) {
    if (state.loading) return;
    state.loading = true; renderTop();
    fetch('/api/orders' + (force ? '?force=1' : ''), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) { state.data = data; state.offline = false; detectNew(); })
      .catch(function () { state.offline = true; })
      .then(function () { state.loading = false; render(); });
  }
  function setStage(o, etape) {
    fetch('/api/etape', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id, etape: etape }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) { state.data = data; markSeen([o.id]); })
      .catch(function () { state.offline = true; render(); });
  }

  /* ---------- rendu ---------- */
  function renderTop() {
    var st = document.getElementById('status'), d = state.data;
    var cls = 'dot', txt;
    if (state.offline) { cls += ' is-err'; txt = 'Script arrêté'; }
    else if (!d) { cls += ' is-load'; txt = 'Connexion…'; }
    else if (d.error) { cls += ' is-err'; txt = 'Shopify ne répond pas'; }
    else if (state.loading) { cls += ' is-load'; txt = 'Mise à jour…'; }
    else txt = 'À jour · ' + new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(d.updated || Date.now()));
    st.replaceChildren(h('span', { class: cls }), h('span', null, txt), d && d.demo ? h('span', { class: 'pill pill--demo' }, 'DÉMO') : null);
    var b = document.getElementById('alerts');
    var denied = 'Notification' in window && Notification.permission === 'denied';
    b.textContent = state.alerts ? (denied ? 'Son activé (notifications bloquées)' : 'Alertes activées') : 'Activer les alertes';
    b.setAttribute('aria-pressed', state.alerts ? 'true' : 'false');
  }

  function renderBanners() {
    var el = document.getElementById('banners'), d = state.data, out = [];
    if (state.offline) out.push(h('p', { class: 'banner banner--err' }, h('b', null, 'Le script ne répond plus. '),
      'Relancez-le dans un terminal : ', h('code', null, 'python3 scripts/commandes.py'), ' (la page se remettra à jour toute seule).'));
    if (d && d.error) out.push(h('p', { class: 'banner banner--err' }, h('b', null, 'Shopify : '), d.error,
      d.updated ? ' Dernières données affichées : ' + ago(d.updated) + '.' : ''));
    if (d && !d.pii) out.push(h('p', { class: 'banner banner--info' },
      'Shopify n’autorise pas encore cette application à lire le nom et la ville des clients : ils sont masqués. ',
      'Pour les afficher, demandez l’accès « Protected customer data » (niveau 2 : nom, adresse) dans le Dev Dashboard, puis relancez le script.'));
    if (d && d.demo) out.push(h('p', { class: 'banner banner--info' },
      h('b', null, 'Mode démo : '), 'commandes fictives. Une nouvelle commande arrive environ 40 secondes après le lancement : ',
      'cliquez sur « Activer les alertes » pour entendre le son et voir la notification.'));
    el.replaceChildren.apply(el, out);
  }

  function renderStats(orders) {
    function n(stage) { return orders.filter(function (o) { return o.stage === stage; }).length; }
    var unseen = orders.filter(function (o) { return o.stage !== 'annulee' && !isSeen(o.id); }).length;
    var tiles = [
      [n('payee'), 'à commencer' + (unseen ? ' · ' + unseen + ' nouvelle' + (unseen > 1 ? 's' : '') : ''), n('payee') > 0],
      [n('fabrication'), 'en fabrication'],
      [n('prete'), 'prête' + (n('prete') > 1 ? 's' : '') + ' à expédier', n('prete') > 0],
      [n('expediee'), 'en route']
    ];
    document.getElementById('stats').replaceChildren.apply(document.getElementById('stats'), tiles.map(function (t) {
      return h('div', { class: 'stat' + (t[2] ? ' is-hot' : '') }, h('b', null, t[0]), h('span', null, t[1]));
    }));
  }

  function renderTabs(orders) {
    var el = document.getElementById('tabs');
    var tabs = TABS.map(function (t) {
      var n = orders.filter(t[2]).length;
      return h('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': state.tab === t[0] ? 'true' : 'false',
        onclick: function () { state.tab = t[0]; store.set('wb-onglet', t[0]); render(); } }, t[1], h('span', { class: 'n' }, n));
    });
    var unseen = orders.filter(function (o) { return o.stage !== 'annulee' && !isSeen(o.id); });
    if (unseen.length > 1) tabs.push(h('span', { class: 'tabs__right' }, h('button', { class: 'btn btn--link', type: 'button',
      onclick: function () { markSeen(unseen.map(function (o) { return o.id; })); state.unread = 0; updateTitle(); } }, 'Tout marquer comme vu')));
    el.replaceChildren.apply(el, tabs);
  }

  function stepper(o) {
    var idx = STEPS.findIndex(function (s) { return s[0] === o.stage; });
    var lastShip = o.shipments[o.shipments.length - 1];
    return h('ol', { class: 'steps', 'aria-label': 'Avancement' }, STEPS.map(function (s, i) {
      var cls = i < idx || o.stage === 'livree' ? 'done' : (i === idx ? 'now' : '');
      var label = s[1], sub = null;
      if (i === 0 && !o.paid) { cls = 'warn'; label = o.payment_label || 'Paiement en attente'; }
      if (i === idx && o.mark_at) sub = ago(o.mark_at);
      if (s[0] === 'expediee' && i === idx && lastShip) {
        if (lastShip.label !== 'Expédié') sub = lastShip.label;
        if (lastShip.problem) cls = 'warn';
      }
      if (s[0] === 'livree' && i === idx && lastShip && lastShip.delivered_at) sub = date(lastShip.delivered_at);
      if (s[0] === 'expediee' && i === idx && o.partial) sub = 'en partie';
      return h('li', { class: cls, 'aria-current': i === idx ? 'step' : null }, label, sub ? h('small', null, sub) : null);
    }));
  }

  function shipping(o) {
    if (!o.shipments.length) return null;
    return h('div', { class: 'ship' }, o.shipments.map(function (s) {
      var parts = [];
      s.tracking.forEach(function (t) {
        var label = [t.company, t.number].filter(Boolean).join(' ') || 'Suivi du colis';
        parts.push(t.url ? h('a', { href: t.url, target: '_blank', rel: 'noopener noreferrer' }, label) : h('span', null, label));
      });
      var info = s.label === 'Expédié' ? [] : [s.label];
      if (s.shipped_at) info.push('expédié ' + date(s.shipped_at));
      if (s.eta && !s.delivered) info.push('livraison prévue ' + date(s.eta));
      if (s.delivered_at) info.push('livré ' + date(s.delivered_at));
      return h('div', null, 'Colis : ', parts.length ? parts : 'sans numéro de suivi', ' · ',
        h('span', { class: s.problem ? 'warn' : '' }, info.join(' · ')));
    }));
  }

  function actions(o) {
    var shop = function (label, cls) {
      if (!o.admin_url) return h('button', { class: 'btn ' + (cls || 'btn--line'), type: 'button', disabled: true, title: 'Indisponible en démo' }, label);
      return h('a', { class: 'btn ' + (cls || 'btn--line'), href: o.admin_url, target: '_blank', rel: 'noopener noreferrer',
        onclick: function () { markSeen([o.id]); } }, label);
    };
    var since = h('span', { class: 'since' }, 'Reçue ' + ago(o.created));
    var back = function (etape) {
      return h('button', { class: 'btn btn--link', type: 'button', onclick: function () { setStage(o, etape); } }, 'Annuler l’étape');
    };
    if (o.stage === 'payee') return [since, h('button', { class: 'btn btn--primary', type: 'button', onclick: function () { setStage(o, 'fabrication'); } }, 'Commencer la fabrication'), shop('Voir dans Shopify ↗')];
    if (o.stage === 'fabrication') return [since, back(null), h('button', { class: 'btn btn--primary', type: 'button', onclick: function () { setStage(o, 'prete'); } }, 'Marquer prête'), shop('Voir dans Shopify ↗')];
    if (o.stage === 'prete') return [since, back('fabrication'), shop('Expédier dans Shopify ↗', 'btn--wood')];
    return [since, shop('Voir dans Shopify ↗')];
  }

  function card(o) {
    var isNew = o.stage !== 'annulee' && !isSeen(o.id);
    var off = o.stage === 'annulee' || o.stage === 'remboursee';
    var place = [o.city, o.country && o.country !== 'FR' ? o.country : ''].filter(Boolean).join(', ');
    return h('article', { class: 'card' + (isNew ? ' is-new' : '') + (off ? ' is-off' : ''), 'aria-label': 'Commande ' + o.name },
      h('div', { class: 'card__head' },
        h('div', null,
          h('h2', { class: 'card__num' }, o.name,
            isNew ? h('button', { class: 'new', type: 'button', title: 'Marquer comme vue', onclick: function () { markSeen([o.id]); state.unread = Math.max(0, state.unread - 1); updateTitle(); } }, 'Nouvelle ✕') : null),
          h('div', null, h('span', { class: 'card__who' }, o.customer || 'Client'), place ? ' · ' + place : ''),
          h('div', { class: 'card__meta' }, date(o.created, true), o.shipping ? ' · ' + o.shipping : '',
            ' · ' + count(o) + ' article' + (count(o) > 1 ? 's' : ''))),
        h('div', { class: 'card__total' }, money(o))),
      off ? h('p', null, h('span', { class: 'pill', style: 'background:var(--alert-bg);color:var(--alert)' }, o.stage === 'annulee' ? 'Annulée' : 'Remboursée'))
          : stepper(o),
      h('ul', { class: 'items' }, o.items.map(function (i) {
        return h('li', { class: 'item' },
          i.image ? h('img', { src: i.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer',
            onerror: function () { this.replaceWith(h('span', { class: 'ph' })); } }) : h('span', { class: 'ph' }),
          h('div', null,
            h('div', null, h('span', { class: 'item__t' }, i.title), h('span', { class: 'item__q' }, '× ' + i.quantity)),
            i.variant ? h('div', { class: 'card__meta' }, i.variant) : null,
            i.attrs.length ? h('div', { class: 'attrs' }, i.attrs.map(function (a) { return h('div', null, h('b', null, a.key + ' : '), a.value); })) : null));
      })),
      o.note ? h('p', { class: 'note' }, h('b', null, 'Note du client : '), o.note) : null,
      shipping(o),
      off ? null : h('div', { class: 'actions' }, actions(o)));
  }

  function render() {
    renderTop(); renderBanners();
    var d = state.data, list = document.getElementById('list');
    if (!d) return;
    var orders = d.orders;
    renderStats(orders); renderTabs(orders);
    var tab = TABS.filter(function (t) { return t[0] === state.tab; })[0] || TABS[0];
    var shown = orders.filter(tab[2]);
    if (!shown.length) {
      var msg = { afaire: ['Rien à préparer', 'Les nouvelles commandes apparaîtront ici, avec une alerte.'],
                  route: ['Aucun colis en route', 'Les commandes expédiées dans Shopify apparaîtront ici.'],
                  livrees: ['Aucune livraison confirmée', 'Elles s’affichent quand le transporteur confirme la livraison à Shopify.'],
                  toutes: ['Aucune commande', 'Shopify ne renvoie aucune commande sur les 60 derniers jours.'] }[tab[0]];
      list.replaceChildren(h('div', { class: 'empty' }, h('b', null, msg[0]), msg[1]));
      return;
    }
    list.replaceChildren.apply(list, shown.map(card));
  }

  /* ---------- démarrage ---------- */
  document.getElementById('refresh').addEventListener('click', function () { load(true); });
  document.getElementById('alerts').addEventListener('click', toggleAlerts);
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { state.unread = 0; updateTitle(); load(false); }
  });
  window.addEventListener('focus', function () { state.unread = 0; updateTitle(); });
  renderTop();
  load(false);
  setInterval(function () { load(false); }, POLL);
  setInterval(function () { if (state.data) render(); }, 60000);   /* « il y a 5 min » reste juste */
})();
</script>
</body>
</html>
"""

if __name__ == "__main__":
    main()
