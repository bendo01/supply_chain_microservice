from . import rows


def for_shipment(conn, shipment_id):
    return rows(conn.execute(
        "SELECT commodity_id, quantity FROM shipment_items WHERE shipment_id = ?",
        (shipment_id,),
    ))
