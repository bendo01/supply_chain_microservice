from . import rows
from .shipment_items import for_shipment as shipment_items
from .shipment_trackings import for_shipment as shipment_trackings
import uuid


SHIPMENT_COLUMNS = """
    s.id, s.restock_request_id, s.warehouse_id, s.retail_id, s.courier_id,
    c.name AS courier_name, s.status, s.shipped_at, s.delivered_at, s.created_at
"""


def find(conn, shipment_id):
    row = conn.execute(
        f"SELECT {SHIPMENT_COLUMNS} FROM shipments s "
        "LEFT JOIN couriers c ON c.id = s.courier_id WHERE s.id = ?",
        (shipment_id,),
    ).fetchone()
    return dict(row) if row else None


def detail(conn, shipment_id):
    shipment = find(conn, shipment_id)
    if shipment is None:
        return None

    shipment["items"] = shipment_items(conn, shipment_id)
    shipment["trackings"] = shipment_trackings(conn, shipment_id)
    return shipment


def list_shipments(conn, status=None, retail_id=None, warehouse_id=None, courier_id=None):
    query = (
        f"SELECT {SHIPMENT_COLUMNS} FROM shipments s "
        "LEFT JOIN couriers c ON c.id = s.courier_id WHERE 1 = 1"
    )
    params = []

    if status:
        query += " AND s.status = ?"
        params.append(status)
    for column, value in (("retail_id", retail_id), ("warehouse_id", warehouse_id)):
        if value:
            query += f" AND s.{column} LIKE ?"
            params.append(f"%{value}%")
    if courier_id:
        query += " AND s.courier_id = ?"
        params.append(courier_id)

    query += " ORDER BY s.created_at DESC"
    return rows(conn.execute(query, params))


def summary(conn, statuses):
    counts = dict(conn.execute(
        "SELECT status, COUNT(*) FROM shipments GROUP BY status"
    ).fetchall())
    data = {status.lower(): counts.get(status, 0) for status in statuses}
    data["total"] = sum(counts.values())
    return data


def assign_courier(conn, shipment_id, courier_id):
    conn.execute(
        "UPDATE shipments SET courier_id = ? WHERE id = ?",
        (courier_id, shipment_id),
    )


def status(conn, shipment_id):
    row = conn.execute(
        "SELECT status FROM shipments WHERE id = ?",
        (shipment_id,),
    ).fetchone()
    return row["status"] if row else None


def courier_id_for_shipment(conn, shipment_id):
    row = conn.execute(
        "SELECT courier_id FROM shipments WHERE id = ?",
        (shipment_id,),
    ).fetchone()
    return row["courier_id"] if row else None


def update_status(conn, shipment_id, new_status):
    conn.execute("""
        UPDATE shipments
        SET status = ?,
            shipped_at = CASE WHEN ? = 'SHIPPED' THEN CURRENT_TIMESTAMP ELSE shipped_at END,
            delivered_at = CASE WHEN ? = 'DELIVERED' THEN CURRENT_TIMESTAMP ELSE delivered_at END
        WHERE id = ?
    """, (new_status, new_status, new_status, shipment_id))


def create_from_restock(conn, restock_request_id, warehouse_id, retail_id, items):
    existing = conn.execute(
        "SELECT id FROM shipments WHERE restock_request_id = ?",
        (restock_request_id,),
    ).fetchone()
    if existing:
        return existing["id"], False

    shipment_id = str(uuid.uuid4())
    conn.execute(
        """INSERT INTO shipments
           (id, restock_request_id, warehouse_id, retail_id, status)
           VALUES (?, ?, ?, ?, 'CREATED')""",
        (shipment_id, restock_request_id, warehouse_id, retail_id),
    )
    for item in items:
        conn.execute(
            "INSERT INTO shipment_items (id, shipment_id, commodity_id, quantity) "
            "VALUES (?, ?, ?, ?)",
            (str(uuid.uuid4()), shipment_id, item["commodity_id"], item["quantity"]),
        )
    conn.execute(
        "INSERT INTO shipment_trackings "
        "(id, shipment_id, status, note) VALUES (?, ?, 'CREATED', 'Shipment dibuat otomatis')",
        (str(uuid.uuid4()), shipment_id),
    )
    return shipment_id, True
