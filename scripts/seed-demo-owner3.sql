-- Namma Journeys: second demo owner (Southern Star Travels) so a Trip / bus search shows two owners' prices.
-- Run once on production AFTER seed-demo-owner.sql:  psql -v ON_ERROR_STOP=1 -f seed-demo-owner3.sql
-- Everything is in one transaction; it refuses to run twice. Logins:
--   owner  testowner2@nammajourneys.site / TestOwner@123
--   drivers 9000000111, 9000000112, 9000000113 / TestDriver@123
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = 0;
SET LOCAL lock_timeout = '10s';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM owners WHERE lower(email) = 'testowner2@nammajourneys.site') THEN
    RAISE EXCEPTION 'Demo owner 3 already exists - nothing changed';
  END IF;
END $$;

SELECT setseed(0.2027);

DO $seed$
DECLARE
  h_owner  CONSTANT text := '$2a$10$gT9o4GTRRFLadyydTvva4O5UnskJQeOlNiSaPMPHpv/pHuYT0RcG6'; -- TestOwner@123
  h_driver CONSTANT text := '$2a$10$1L67adZiRcaYXgovN28UNu4EH.fZmkyGvRnfEVkJjEbosx12hYMMW'; -- TestDriver@123

  today   date := current_date;
  start_d date := current_date - 30;

  v_owner bigint;
  v_code  text;
  v_city  bigint;
  v_comm  numeric;

  -- 3 Travel cars, each with its own driver
  d_name  text[] := ARRAY['Senthil Nathan','Balaji Rajan','Gopal Krishnan'];
  d_mob   text[] := ARRAY['9000000111','9000000112','9000000113'];
  v_reg   text[] := ARRAY['TN09SS2001','TN09SS2002','TN09SS2003'];
  v_cat   text[] := ARRAY['SEDAN','SUV','TEMPO_TRAVELLER'];
  v_model text[] := ARRAY['Toyota Etios','Mahindra XUV700','Force Traveller'];
  v_seats int[]  := ARRAY[4,7,12];
  d       bigint[] := '{}';
  v       bigint[] := '{}';

  u_name  text[] := ARRAY['Anitha Raj','Kiran Babu','Farhana Begum','Naveen Kumar'];
  u_mail  text[] := ARRAY['anitha.demo2@example.com','kiran.demo2@example.com','farhana.demo2@example.com','naveen.demo2@example.com'];
  u_ph    text[] := ARRAY['9000000211','9000000212','9000000213','9000000214'];
  u       uuid[] := '{}';

  -- completed intercity trips from Chennai (index into the arrays below)
  t_to    text[]   := ARRAY['Puducherry','Tirupati','Bengaluru','Madurai','Vellore','Kanchipuram'];
  t_lat   float8[] := ARRAY[11.9416,13.6288,12.9716,9.9252,12.9165,12.8342];
  t_lon   float8[] := ARRAY[79.8083,79.4192,77.5946,78.1198,79.1325,79.7036];
  t_km    int[]    := ARRAY[150,135,346,462,140,75];
  t_min   int[]    := ARRAY[210,200,390,480,180,105];
  t_car   int[]    := ARRAY[1,2,3,1,2,1];
  t_rate  int[]    := ARRAY[5,4,4,5,4,5];
  feedback text[]  := ARRAY['Very punctual and polite driver.','Clean car, smooth drive. Will book again.','Driver knew the route well.',
                            'Comfortable ride for the family.','Safe driving, on time pickup.','Excellent trip, highly recommended!'];

  i int; a bigint; uix int; days int; amt numeric; rate numeric; dd date; ts timestamp; te timestamp; b_id uuid; t_id uuid;
  bus_id_ bigint; rt bigint; st0 bigint; st1 bigint; st2 bigint; v_trip bigint; dep timestamp; arr timestamp;
  pol jsonb := '[{"minHours":48,"percent":10},{"minHours":24,"percent":25},{"minHours":12,"percent":50},{"minHours":0,"percent":100}]';
BEGIN
  SELECT id, commission_percent INTO v_city, v_comm FROM cities WHERE name = 'Chennai';

  ------------------------------------------------------------------ owner
  v_code := 'NJO-' || lpad(nextval('owner_code_seq')::text, 4, '0');
  IF v_code <> 'NJO-0003' THEN
    RAISE NOTICE 'owner_code_seq gave % instead of NJO-0003 - add it to app.trip.owner-codes / the demo allow-list', v_code;
  END IF;
  INSERT INTO owners (created_at, email, password, role, owner_code, status, travels_name, contact_name, phone,
                      aadhaar_last4, pan_masked, submitted_at, reviewed_at, must_change_password,
                      assignment_mode, fleet_type, bus_commission_percent, bank_account_holder, bank_ifsc, bank_name)
  VALUES (start_d - 6 + time '10:15', 'testowner2@nammajourneys.site', h_owner, 'ROLE_OWNER', v_code, 'APPROVED',
          'Southern Star Travels', 'Demo Owner Two', '9000000002', '0000', 'XXXXX0000X',
          start_d - 6 + time '10:15', start_d - 5 + time '12:00', false, 'AUTO', 'BOTH', 8,
          'Southern Star Travels', 'SBIN0000002', 'State Bank of India')
  RETURNING id INTO v_owner;

  INSERT INTO owner_service_areas (owner_id, area) VALUES (v_owner, 'INDIA');
  IF v_city IS NOT NULL THEN
    INSERT INTO owner_cities (owner_id, city_id) VALUES (v_owner, v_city);
  END IF;
  -- about 12% under NJO-0002 (12 / 14 / 18 / 24 per km)
  INSERT INTO owner_trip_rates (owner_id, category, per_km, per_hour) VALUES
    (v_owner, 'HATCHBACK', 10.5, 130), (v_owner, 'SEDAN', 12.3, 160), (v_owner, 'SUV', 15.8, 220), (v_owner, 'TEMPO_TRAVELLER', 21.1, 310);

  ------------------------------------------------------------------ drivers + cars (all Travel cars)
  FOR i IN 1..3 LOOP
    INSERT INTO drivers (created_at, license_number, mobile, name, password, role, status, email, first_login, email_verified,
                         vehicle_type, vehicle_model, vehicle_seats, vehicle_ac, serves_city, serves_trip, fleet,
                         verification_status, submitted_at, reviewed_at, owner_id, aadhaar_last4)
    VALUES (start_d - 4 + time '09:00', 'TN09SSTR' || lpad(i::text, 7, '0'), d_mob[i], d_name[i], h_driver, 'ROLE_DRIVER', 'ACTIVE',
            'ss.driver' || i || '.demo@example.com', false, true,
            'CAR', v_model[i], v_seats[i], true, false, true, 'OWNER_FLEET',
            'APPROVED', start_d - 4 + time '09:00', start_d - 4 + time '11:00', v_owner, '010' || i)
    RETURNING id INTO a;
    d := d || a;
    INSERT INTO vehicles (owner_id, category, registration_number, model, seats, ac, active, created_at, mode, city_driver_id)
    VALUES (v_owner, v_cat[i], v_reg[i], v_model[i], v_seats[i], true, true, start_d - 4 + time '09:30', 'TRAVEL', NULL)
    RETURNING id INTO a;
    v := v || a;
    UPDATE drivers SET default_vehicle_id = a, vehicle_number = NULL WHERE id = d[i];
  END LOOP;

  ------------------------------------------------------------------ customers
  FOR i IN 1..4 LOOP
    INSERT INTO users (id, created_at, email, login_type, name, phone, role, password)
    VALUES (gen_random_uuid(), start_d - 10 + (i || ' hours')::interval, u_mail[i], 'EMAIL', u_name[i], u_ph[i], 'ROLE_USER', NULL)
    RETURNING id INTO t_id;
    u := u || t_id;
  END LOOP;

  ------------------------------------------------------------------ a little completed Trip history (rating shows ~4.5)
  FOR i IN 1..6 LOOP
    dd := start_d + i * 4;
    uix := 1 + (i % 4);
    days := CASE WHEN t_km[i] > 300 THEN 2 ELSE 1 END;
    SELECT per_km INTO rate FROM owner_trip_rates WHERE owner_id = v_owner AND category = v_cat[t_car[i]];
    amt := round(t_km[i] * 2 * rate / 10) * 10;
    ts := dd - 3 + time '11:00';
    te := dd + days - 1 + time '19:30';
    INSERT INTO travel_bookings (id, booking_date, distance_km, estimated_time_minutes, from_place, to_place, status, travel_days,
                                 user_id, user_name, user_phone, ac_type, from_date, to_date, travel_members, driver_id, total_amount,
                                 from_lat, from_lon, to_lat, to_lon, booking_type, version, dispatch_mode, service_mode, vehicle_type,
                                 owner_id, car_category, vehicle_id, trip_ended_at)
    VALUES (gen_random_uuid(), ts, t_km[i] * 2, t_min[i] * 2, 'Chennai', t_to[i], 'COMPLETED', days,
            u[uix], u_name[uix], u_ph[uix], 'AC', dd, dd + days - 1, 3,
            d[t_car[i]], amt, 13.0827, 80.2707, t_lat[i], t_lon[i], 'DISTANCE_BASED', 0, 'SCHEDULED', 'TRIP', 'CAR',
            v_owner, v_cat[t_car[i]], v[t_car[i]], te)
    RETURNING id INTO b_id;
    INSERT INTO payments (id, amount, booking_id, created_at, driver_id, payment_date, payment_method, status, upi_transaction_id,
                          user_id, verified_date, verified_by, version, razorpay_order_id, razorpay_payment_id, purpose, owner_id)
    VALUES (gen_random_uuid(), amt, b_id, te, d[t_car[i]], te, 'RAZORPAY', 'VERIFIED', NULL,
            u[uix], te + interval '5 minutes', 'razorpay', 0,
            'order_demo' || substr(md5(b_id::text || 'o'), 1, 14), 'pay_demo' || substr(md5(b_id::text || 'p'), 1, 14), 'FARE', v_owner);
    INSERT INTO reviews (id, booking_id, created_at, driver_id, driver_name, feedback, rating, user_id, user_name, owner_id)
    VALUES (gen_random_uuid(), b_id, te + interval '3 hours', d[t_car[i]], d_name[t_car[i]], feedback[i], t_rate[i],
            u[uix], u_name[uix], v_owner);
  END LOOP;

  ------------------------------------------------------------------ one sleeper bus, Chennai - Trichy - Madurai
  INSERT INTO buses (owner_id, registration_number, name, ac, permit_type, amenities, status, submitted_at, reviewed_at, created_at)
  VALUES (v_owner, 'TN09SB8001', 'Southern Star Sleeper', true, 'CONTRACT_CARRIAGE',
          'Charging point,Blanket,Water bottle,Reading light,CCTV,Emergency exit', 'APPROVED',
          start_d - 5 + time '15:00', start_d - 4 + time '12:00', start_d - 5 + time '14:00')
  RETURNING id INTO bus_id_;

  -- 30 berths: 5 rows x (1 single + 1 double pair) on each deck
  INSERT INTO bus_seats (bus_id, owner_id, label, deck, row_no, col_no, kind, berth, pair_label, ladies_only)
  SELECT bus_id_, v_owner,
         CASE WHEN dk = 0 THEN 'L' ELSE 'U' END || (r * 3 + c.n),
         dk, r * 2, c.col, 'SLEEPER', c.berth,
         CASE WHEN c.berth = 'DOUBLE' THEN CASE WHEN dk = 0 THEN 'L' ELSE 'U' END || (r * 3 + c.n + CASE WHEN c.col = 2 THEN 1 ELSE -1 END) END,
         false
    FROM generate_series(0, 1) dk, generate_series(0, 4) r,
         (VALUES (1, 0, 'SINGLE'), (2, 2, 'DOUBLE'), (3, 3, 'DOUBLE')) c(n, col, berth);

  INSERT INTO bus_documents (bus_id, owner_id, type, path, expires_on, uploaded_at)
  SELECT bus_id_, v_owner, t, 'demo/bus-docs/' || lower(t) || '-' || bus_id_ || '.pdf', (today + interval '10 months')::date, start_d - 5 + time '15:00'
    FROM unnest(ARRAY['RC','PERMIT','INSURANCE','FITNESS']) t;

  INSERT INTO bus_routes (owner_id, bus_id, name, run_days, active_from, max_seats_per_booking, cancellation_policy, status, created_at)
  VALUES (v_owner, bus_id_, 'Chennai - Madurai Southern Star Sleeper', 127, start_d, 6, pol, 'PUBLISHED', start_d - 3 + time '16:00')
  RETURNING id INTO rt;
  INSERT INTO bus_route_stops (route_id, owner_id, seq, place_id) SELECT rt, v_owner, 0, id FROM bus_places WHERE lower(name) = 'chennai' RETURNING id INTO st0;
  INSERT INTO bus_route_stops (route_id, owner_id, seq, place_id) SELECT rt, v_owner, 1, id FROM bus_places WHERE lower(name) = 'trichy' RETURNING id INTO st1;
  INSERT INTO bus_route_stops (route_id, owner_id, seq, place_id) SELECT rt, v_owner, 2, id FROM bus_places WHERE lower(name) = 'madurai' RETURNING id INTO st2;
  IF st0 IS NULL OR st1 IS NULL OR st2 IS NULL THEN RAISE EXCEPTION 'Bus places Chennai/Trichy/Madurai missing'; END IF;
  INSERT INTO bus_route_points (stop_id, owner_id, kind, name, address, landmark, lat, lng, day_offset, "time") VALUES
    (st0, v_owner, 'BOARDING', 'Koyambedu Omni Bus Stand', 'Jawaharlal Nehru Salai, Koyambedu', 'Near CMBT Metro', 13.0694, 80.1948, 0, '21:30'),
    (st0, v_owner, 'BOARDING', 'Guindy', 'GST Road, Guindy', 'Near Kathipara Junction', 13.0067, 80.2206, 0, '22:10'),
    (st1, v_owner, 'BOTH', 'Trichy Central Bus Stand', 'Rockins Road, Cantonment', 'Central Bus Stand', 10.7985, 78.6836, 1, '03:15'),
    (st2, v_owner, 'DROPPING', 'Mattuthavani Bus Stand', 'Mattuthavani, Madurai', 'MGR Bus Stand', 9.9406, 78.1528, 1, '06:00'),
    (st2, v_owner, 'DROPPING', 'Periyar Bus Stand', 'Periyar, Madurai', 'Near Meenakshi Temple', 9.9160, 78.1132, 1, '06:25');
  -- a bit under NJO-0002's 1250 / 1150 / 1100 / 999
  INSERT INTO bus_route_fares (route_id, owner_id, from_seq, to_seq, seat_class, fare)
  SELECT rt, v_owner, s.f, s.t, c.cls, round(c.base * s.mult / 10) * 10
    FROM (VALUES (0, 2, 1.0), (0, 1, 0.7), (1, 2, 0.4)) s(f, t, mult),
         (VALUES ('LOWER_SINGLE', 1090), ('LOWER_DOUBLE', 1000), ('UPPER_SINGLE', 960), ('UPPER_DOUBLE', 880)) c(cls, base);

  -- one trip per day, today .. today+30
  FOR dd IN SELECT generate_series(today, today + 30, interval '1 day')::date LOOP
    SELECT dd + min(p.day_offset) + min(p."time") INTO dep
      FROM bus_route_points p JOIN bus_route_stops s ON s.id = p.stop_id WHERE s.route_id = rt AND s.seq = 0;
    SELECT dd + max(p.day_offset) + max(p."time") INTO arr
      FROM bus_route_points p JOIN bus_route_stops s ON s.id = p.stop_id WHERE s.route_id = rt AND s.seq = 2;
    INSERT INTO bus_trips (route_id, bus_id, owner_id, travel_date, departure_at, arrival_at, status, driver_name, driver_phone,
                           conductor_name, conductor_phone, reminder_sent_at, created_at)
    VALUES (rt, bus_id_, v_owner, dd, dep, arr,
            CASE WHEN arr < now() THEN 'COMPLETED' WHEN dep < now() THEN 'DEPARTED' ELSE 'SCHEDULED' END,
            'Ramesh S', '9000000311', 'Joseph A', '9000000312',
            CASE WHEN dep < now() THEN dep - interval '3 hours' END, start_d + time '01:00')
    RETURNING id INTO v_trip;
  END LOOP;

  RAISE NOTICE 'Demo owner 3 created: % (id %), login testowner2@nammajourneys.site', v_code, v_owner;
END
$seed$;

-- what was created
SELECT o.owner_code, o.email, o.travels_name,
       (SELECT count(*) FROM drivers WHERE owner_id = o.id) AS drivers,
       (SELECT count(*) FROM vehicles WHERE owner_id = o.id) AS cars,
       (SELECT count(*) FROM owner_trip_rates WHERE owner_id = o.id) AS rates,
       (SELECT count(*) FROM travel_bookings WHERE owner_id = o.id) AS car_bookings,
       (SELECT count(*) FROM reviews WHERE owner_id = o.id) AS reviews,
       (SELECT round(avg(rating), 2) FROM reviews WHERE owner_id = o.id) AS avg_rating,
       (SELECT count(*) FROM buses WHERE owner_id = o.id) AS buses,
       (SELECT count(*) FROM bus_seats WHERE owner_id = o.id) AS bus_seats,
       (SELECT count(*) FROM bus_trips WHERE owner_id = o.id) AS bus_trips
  FROM owners o WHERE lower(o.email) = 'testowner2@nammajourneys.site';

COMMIT;
