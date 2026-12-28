-- Namma Journeys: free the demo owners' cars from test bookings visitors left behind. Run daily.
-- With TRIP_ADVANCE_PERCENT=0 an unfinished booking never lapses, so it would keep its car for
-- those dates for good. Cancels bookings older than a day that never started (or were started,
-- never ended, and their last day has passed). Ended rides awaiting payment, bookings with money
-- received, and the seeded upcoming trips (*.demo@example.com) are left alone. Safe to run again.
--
-- Crontab on the server (02:30 IST = 21:00 UTC), from the app directory:
--   0 21 * * * docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < scripts/demo-cleanup.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TEMP TABLE stale ON COMMIT DROP AS
SELECT b.id
  FROM travel_bookings b
  JOIN owners o ON o.id = b.owner_id AND o.owner_code IN ('NJO-0002', 'NJO-0003')
 WHERE b.booking_date < now() - interval '24 hours'
   AND b.trip_ended_at IS NULL
   AND (b.status IN ('PENDING', 'CONFIRMED')
        OR (b.status = 'STARTED' AND b.to_date < current_date - 1))
   AND b.advance_paid_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.status = 'VERIFIED')
   AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = b.user_id AND u.email LIKE '%.demo@example.com');

UPDATE payments SET status = 'FAILED', version = version + 1
 WHERE status = 'PENDING' AND booking_id IN (SELECT id FROM stale);

UPDATE travel_bookings
   SET status = 'CANCELLED', hold_expires_at = NULL, offer_expires_at = NULL, dispatch_state = NULL, version = version + 1
 WHERE id IN (SELECT id FROM stale);

SELECT count(*) AS cancelled_demo_bookings FROM stale;
COMMIT;
