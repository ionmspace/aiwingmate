"""Small Psycopg adapter for the repository's parameterized queries."""

from contextlib import ExitStack, contextmanager


class PostgresConnection:
    def __init__(self, database_url: str) -> None:
        from psycopg import IntegrityError, OperationalError, connect
        from psycopg.rows import dict_row

        self.integrity_error = IntegrityError
        self._operational_error = OperationalError
        self._open = lambda: connect(
            database_url, autocommit=True, row_factory=dict_row,
            connect_timeout=10, prepare_threshold=None,
        )
        self._connection = self._open()
        self._writing = False

    def _connected(self):
        if self._connection.closed and not self._writing:
            self._connection = self._open()
        return self._connection

    def execute(self, sql, params=()):
        query = sql.replace("?", "%s")
        connection = self._connected()
        try:
            return connection.execute(query, params or None)
        except self._operational_error:
            if self._writing or not connection.broken or not query.lstrip().upper().startswith("SELECT "):
                raise
            # A read can outlive the pooled connection between requests.
            return self._connected().execute(query, params or None)

    @contextmanager
    def _begin_write(self):
        connection = self._connected()
        with connection.transaction():
            connection.execute("SELECT pg_advisory_xact_lock(1870662479)")
            yield

    @contextmanager
    def write_transaction(self):
        with ExitStack() as stack:
            try:
                stack.enter_context(self._begin_write())
            except self._operational_error:
                if not self._connection.broken:
                    raise
                # Starting the transaction can be repeated before caller code
                # runs. Never repeat work or a commit after caller code runs.
                stack.enter_context(self._begin_write())
            self._writing = True
            try:
                yield
            finally:
                self._writing = False

    def close(self) -> None:
        self._connection.close()
