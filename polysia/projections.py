"""Check structured SQL projections before Psycopg maps any repeated names."""

from psycopg.rows import dict_row


def projected(db, model, statement, params=None):
    cursor = db.cursor(row_factory=dict_row)
    cursor.execute(statement, params)
    names = [column.name for column in cursor.description]
    if len(names) != len(set(names)) or set(names) != model.model_fields.keys():
        cursor.close()
        raise ValueError(f"Unexpected columns for {model.__name__}")
    return cursor
