from . import rows
import uuid


def find_active(conn, courier_id):
    return conn.execute(
        "SELECT id FROM couriers WHERE id = ? AND is_active = 1",
        (courier_id,),
    ).fetchone()


def list_couriers(conn):
    return rows(conn.execute("""
        SELECT c.id, c.name, c.phone, c.is_active, COUNT(s.id) AS total_shipments
        FROM couriers c
        LEFT JOIN shipments s ON s.courier_id = c.id
        GROUP BY c.id, c.name, c.phone, c.is_active
        ORDER BY c.name
    """))


def create(conn, courier_id, name, phone, is_active):
    courier_id = courier_id or str(uuid.uuid4())
    conn.execute(
        "INSERT INTO couriers (id, name, phone, is_active) VALUES (?, ?, ?, ?)",
        (courier_id, name, phone, 1 if is_active else 0),
    )
    return find(conn, courier_id)


def find(conn, courier_id):
    row = conn.execute(
        "SELECT id, name, phone, is_active FROM couriers WHERE id = ?",
        (courier_id,),
    ).fetchone()
    return dict(row) if row else None


def update(conn, courier_id, name=None, phone=None, is_active=None):
    courier = find(conn, courier_id)
    if courier is None:
        return None
    conn.execute(
        """UPDATE couriers
           SET name = COALESCE(?, name),
               phone = COALESCE(?, phone),
               is_active = COALESCE(?, is_active)
           WHERE id = ?""",
        (name, phone, None if is_active is None else (1 if is_active else 0), courier_id),
    )
    return find(conn, courier_id)


def delete(conn, courier_id):
    conn.execute("UPDATE shipments SET courier_id = NULL WHERE courier_id = ?", (courier_id,))
    cursor = conn.execute("DELETE FROM couriers WHERE id = ?", (courier_id,))
    return cursor.rowcount > 0
