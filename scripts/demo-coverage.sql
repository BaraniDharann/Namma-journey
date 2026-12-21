-- Namma Journeys: make demo owner NJO-0002 serve all of India and quote every car category. Idempotent.
--   psql -v ON_ERROR_STOP=1 -f demo-coverage.sql
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE o bigint;
BEGIN
  SELECT id INTO o FROM owners WHERE owner_code = 'NJO-0002' OR lower(email) = 'testowner@nammajourneys.site' ORDER BY id LIMIT 1;
  IF o IS NULL THEN
    RAISE EXCEPTION 'Demo owner NJO-0002 not found - run seed-demo-owner.sql first';
  END IF;

  -- service area: the single row INDIA
  DELETE FROM owner_service_areas WHERE owner_id = o AND area <> 'INDIA';
  INSERT INTO owner_service_areas (owner_id, area) VALUES (o, 'INDIA') ON CONFLICT DO NOTHING;

  -- a trip rate for every car category (existing rates are left alone)
  INSERT INTO owner_trip_rates (owner_id, category, per_km, per_hour) VALUES
    (o, 'HATCHBACK', 12, 150), (o, 'SEDAN', 14, 180), (o, 'SUV', 18, 250), (o, 'TEMPO_TRAVELLER', 24, 350)
  ON CONFLICT (owner_id, category) DO NOTHING;

  -- the Travel drivers must be online
  UPDATE drivers SET status = 'ACTIVE'
   WHERE owner_id = o AND mobile IN ('9000000103', '9000000104', '9000000105') AND status <> 'ACTIVE';
END $$;

SELECT o.owner_code,
       (SELECT string_agg(area, ',') FROM owner_service_areas WHERE owner_id = o.id) AS service_area,
       (SELECT string_agg(category || '=' || per_km, ' ' ORDER BY category) FROM owner_trip_rates WHERE owner_id = o.id) AS rates,
       (SELECT string_agg(mobile || ':' || status, ' ' ORDER BY mobile) FROM drivers WHERE owner_id = o.id AND mobile IN ('9000000103','9000000104','9000000105')) AS travel_drivers
  FROM owners o WHERE o.owner_code = 'NJO-0002' OR lower(o.email) = 'testowner@nammajourneys.site';

COMMIT;
