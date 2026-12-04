-- DSpace needs pgcrypto (UUID generation). Runs once, on an empty data directory.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
