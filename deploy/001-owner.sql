DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nobody') THEN
        CREATE ROLE nobody LOGIN;
    END IF;
END;
$$;
ALTER DATABASE polysia OWNER TO nobody;
