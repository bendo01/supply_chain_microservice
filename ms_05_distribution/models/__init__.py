def rows(cursor):
    return [dict(row) for row in cursor.fetchall()]
