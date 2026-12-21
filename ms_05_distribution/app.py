import json
import uuid
from contextlib import closing

from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException

from config import Config
from database import get_db_connection
from models import couriers
from models import shipment_trackings
from models import shipments

app = Flask(__name__)

STATUSES = ["CREATED", "SHIPPED", "DELIVERED", "FAILED"]

TRANSITIONS = {
    "CREATED": ["SHIPPED"],
    "SHIPPED": ["DELIVERED", "FAILED"],
    "DELIVERED": [],
    "FAILED": []
}

def error(message, status):
    return jsonify({"error": message}), status


@app.errorhandler(Exception)
def handle_error(exception):
    if isinstance(exception, HTTPException):
        return error(exception.description, exception.code)
    app.logger.exception(exception)
    return error("Terjadi kesalahan pada server distribusi", 500)


@app.get("/health")
def health():
    with closing(get_db_connection()) as conn:
        conn.execute("SELECT 1")
    return jsonify({"status": "ok"})


@app.get("/summary")
def summary():
    with closing(get_db_connection()) as conn:
        data = shipments.summary(conn, STATUSES)
    return jsonify({"data": data})


@app.get("/shipments")
def shipment_list():
    status = request.args.get("status", "").upper()
    if status:
        if status not in STATUSES:
            return error("Status tidak dikenal", 400)

    with closing(get_db_connection()) as conn:
        data = shipments.list_shipments(
            conn,
            status=status or None,
            retail_id=request.args.get("retail_id", "").strip() or None,
            warehouse_id=request.args.get("warehouse_id", "").strip() or None,
            courier_id=request.args.get("courier_id", "").strip() or None,
        )
    return jsonify({"data": data})


@app.get("/shipments/<shipment_id>")
def shipment_detail(shipment_id):
    with closing(get_db_connection()) as conn:
        shipment = shipments.detail(conn, shipment_id)

    if shipment is None:
        return error("Shipment tidak ditemukan.", 404)
    return jsonify({"data": shipment})


@app.get("/couriers")
def courier_list():
    with closing(get_db_connection()) as conn:
        data = couriers.list_couriers(conn)
    return jsonify({"data": data})


@app.post("/couriers")
def courier_create():
    body = request.get_json(silent=True) or {}
    name = str(body.get("name") or "").strip()
    if not name:
        return error("Nama kurir wajib diisi.", 400)
    courier_id = str(body.get("id") or "").strip() or None
    phone = body.get("phone")
    phone = str(phone).strip() if phone is not None else None
    is_active = body.get("is_active", True)

    with closing(get_db_connection()) as conn, conn:
        if courier_id and couriers.find(conn, courier_id):
            return error("Kurir sudah ada.", 409)
        try:
            courier = couriers.create(conn, courier_id, name, phone, is_active)
        except Exception as exc:
            if "UNIQUE" in str(exc).upper():
                return error("Kurir sudah ada.", 409)
            raise
    return jsonify({"data": courier}), 201


@app.route("/couriers/<courier_id>", methods=["PATCH", "PUT"])
def courier_update(courier_id):
    body = request.get_json(silent=True) or {}
    name = str(body.get("name")).strip() if body.get("name") is not None else None
    phone = str(body.get("phone")).strip() if body.get("phone") is not None else None
    is_active = body.get("is_active")

    with closing(get_db_connection()) as conn, conn:
        courier = couriers.update(conn, courier_id, name, phone, is_active)
    if courier is None:
        return error("Kurir tidak ditemukan.", 404)
    return jsonify({"data": courier})


@app.delete("/couriers/<courier_id>")
def courier_delete(courier_id):
    with closing(get_db_connection()) as conn, conn:
        deleted = couriers.delete(conn, courier_id)
    if not deleted:
        return error("Kurir tidak ditemukan.", 404)
    return jsonify({"data": {"id": courier_id, "deleted": True}})


def courier_id_from_request():
    return (
        request.headers.get("X-Courier-ID", "").strip()
        or request.args.get("courier_id", "").strip()
    )


@app.get("/couriers/me/shipments")
def courier_tasks():
    courier_id = courier_id_from_request()
    if not courier_id:
        return error("X-Courier-ID wajib diisi.", 400)

    with closing(get_db_connection()) as conn:
        if couriers.find(conn, courier_id) is None:
            return error("Kurir tidak ditemukan.", 404)
        data = shipments.list_shipments(conn, courier_id=courier_id)
    return jsonify({"data": data})


@app.get("/couriers/me/shipments/<shipment_id>")
def courier_task_detail(shipment_id):
    courier_id = courier_id_from_request()
    if not courier_id:
        return error("X-Courier-ID wajib diisi.", 400)

    with closing(get_db_connection()) as conn:
        if couriers.find(conn, courier_id) is None:
            return error("Kurir tidak ditemukan.", 404)
        if shipments.courier_id_for_shipment(conn, shipment_id) != courier_id:
            return error("Shipment bukan tugas kurir ini.", 404)
        shipment = shipments.detail(conn, shipment_id)
    if shipment is None:
        return error("Shipment tidak ditemukan.", 404)
    return jsonify({"data": shipment})


def add_outbox(conn, event_type, payload):
    conn.execute(
        "INSERT INTO outbox_events (id, event_type, payload) VALUES (?, ?, ?)",
        (str(uuid.uuid4()), event_type, json.dumps(payload, ensure_ascii=False)),
    )


@app.post("/events/shipment.requested")
def shipment_requested_event():
    body = request.get_json(silent=True) or {}
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    event_id = str(body.get("event_id") or data.get("event_id") or "").strip()
    restock_request_id = str(data.get("restock_request_id") or "").strip()
    warehouse_id = str(data.get("warehouse_id") or "").strip()
    retail_id = str(data.get("retail_id") or "").strip()
    items = data.get("items") or []

    if not restock_request_id or not warehouse_id or not retail_id or not items:
        return error("restock_request_id, warehouse_id, retail_id, dan items wajib diisi.", 400)

    normalized_items = []
    for item in items:
        try:
            quantity = int(item["quantity"])
            commodity_id = str(item["commodity_id"]).strip()
        except (KeyError, TypeError, ValueError):
            return error("Item shipment tidak valid.", 400)
        if not commodity_id or quantity <= 0:
            return error("Item shipment tidak valid.", 400)
        normalized_items.append({"commodity_id": commodity_id, "quantity": quantity})

    event_key = event_id or restock_request_id
    with closing(get_db_connection()) as conn, conn:
        processed = conn.execute(
            "SELECT 1 FROM processed_events WHERE event_id = ?", (event_key,)
        ).fetchone()
        if processed:
            existing = conn.execute(
                "SELECT id FROM shipments WHERE restock_request_id = ?",
                (restock_request_id,),
            ).fetchone()
            if existing:
                return jsonify({"data": shipments.detail(conn, existing["id"]), "idempotent": True})

        shipment_id, created = shipments.create_from_restock(
            conn, restock_request_id, warehouse_id, retail_id, normalized_items
        )
        conn.execute(
            "INSERT OR IGNORE INTO processed_events (event_id, event_type) VALUES (?, 'shipment.requested')",
            (event_key,),
        )
        if created:
            add_outbox(conn, "shipment.created", {
                "shipment_id": shipment_id,
                "restock_request_id": restock_request_id,
            })
        shipment_detail = shipments.detail(conn, shipment_id)

    return jsonify({"data": shipment_detail}), 201 if created else 200


@app.get("/events/outbox")
def outbox_list():
    status = request.args.get("status", "").strip().upper() or None
    query = "SELECT id, event_type, payload, status, created_at, published_at FROM outbox_events"
    params = []
    if status:
        query += " WHERE status = ?"
        params.append(status)
    query += " ORDER BY created_at DESC"
    with closing(get_db_connection()) as conn:
        data = [dict(row) for row in conn.execute(query, params).fetchall()]
    for event in data:
        event["payload"] = json.loads(event["payload"])
    return jsonify({"data": data})


@app.post("/events/outbox/<event_id>/published")
def outbox_published(event_id):
    with closing(get_db_connection()) as conn, conn:
        cursor = conn.execute(
            "UPDATE outbox_events SET status = 'PUBLISHED', published_at = CURRENT_TIMESTAMP "
            "WHERE id = ?",
            (event_id,),
        )
        if cursor.rowcount == 0:
            return error("Event outbox tidak ditemukan.", 404)
    return jsonify({"data": {"id": event_id, "status": "PUBLISHED"}})


@app.route("/shipments/<shipment_id>/assign", methods=["PATCH", "POST"])
def assign_courier(shipment_id):
    body = request.get_json(silent=True) or {}
    courier_id = body.get("courier_id")
    courier_id = str(courier_id).strip() if courier_id is not None else ""

    with closing(get_db_connection()) as conn, conn:
        if shipments.find(conn, shipment_id) is None:
            return error("Shipment tidak ditemukan.", 404)

        if not courier_id or couriers.find_active(conn, courier_id) is None:
            return error("Kurir tidak ditemukan atau tidak aktif.", 400)

        shipments.assign_courier(conn, shipment_id, courier_id)
        return jsonify({"data": shipments.detail(conn, shipment_id)})


@app.route("/shipments/<shipment_id>/status", methods=["PATCH", "POST"])
def update_shipment_status(shipment_id):
    body = request.get_json(silent=True) or {}
    new_status = str(body.get("status", "")).upper()
    note = str(body.get("note") or "").strip()
    created_by = body.get("created_by")

    with closing(get_db_connection()) as conn, conn:
        # Mengunci data shipment saat diperbarui
        conn.execute("BEGIN IMMEDIATE")
        current_status = shipments.status(conn, shipment_id)

        if current_status is None:
            return error("Shipment tidak ditemukan.", 404)

        courier_id = courier_id_from_request()
        if courier_id and shipments.courier_id_for_shipment(conn, shipment_id) != courier_id:
            return error("Shipment bukan tugas kurir ini.", 403)

        # Validasi perubahan status
        if new_status not in TRANSITIONS.get(current_status, []):
            return error("Perubahan status tidak diizinkan.", 400)

        shipments.update_status(conn, shipment_id, new_status)

        # Mencatat riwayat tracking
        shipment_trackings.create(
            conn,
            shipment_id,
            new_status,
            note or "Status pengiriman diperbarui",
            created_by,
        )
        event_types = {
            "SHIPPED": "shipment.shipped",
            "DELIVERED": "shipment.delivered",
            "FAILED": "shipment.failed",
        }
        add_outbox(conn, event_types[new_status], {
            "shipment_id": shipment_id,
            "status": new_status,
            "note": note or "Status pengiriman diperbarui",
        })

        return jsonify({"data": shipments.detail(conn, shipment_id)})


if __name__ == "__main__":
    app.run(host=Config.BIND_HOST, port=Config.PORT, debug=Config.DEBUG)
