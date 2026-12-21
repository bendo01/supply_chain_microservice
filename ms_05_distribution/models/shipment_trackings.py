import uuid

from . import rows


def for_shipment(conn, shipment_id):
    return rows(conn.execute(
        "SELECT status, note, created_by, created_at FROM shipment_trackings "
        "WHERE shipment_id = ? ORDER BY created_at DESC, rowid DESC",
        (shipment_id,),
    ))


def create(conn, shipment_id, status, note, created_by):
    conn.execute(
        "INSERT INTO shipment_trackings (id, shipment_id, status, note, created_by) "
        "VALUES (?, ?, ?, ?, ?)",
        (str(uuid.uuid4()), shipment_id, status, note, created_by),
    )
