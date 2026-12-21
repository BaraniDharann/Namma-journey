# Multi-owner Trip quotes (demo for LinkedIn)

**Status:** approved by the user 2026-12-20 (chat). Sub-project 3 in demo form: the traveller sees
two owners' prices for the same Trip and picks one.

## Goal

A traveller going more than 100 km is offered a Trip (cheaper than a City ride), chooses 1 or 2
days, then sees **every demo owner's price side by side** (cars) plus the **buses** on that route,
and books the one they like. The owner accepts, assigns a driver, the driver starts the journey.
Every Trip goes to the two demo owners only.

## Decisions (user)

- Demo owners: **NJO-0002** (existing test owner) and a **new NJO-0003**. NJO-0001 (real platform
  owner) is NOT in the demo list.
- Price = road km **one way x 2** (up and down) x the owner's per-km rate for the car category.
  Same maths for 1-day and 2-day trips (round trip). Hour-based pricing is not offered here.
- 1 day: `toDate = fromDate`. 2 days: `toDate = fromDate + 1`.
- Demo accounts are **locked**: password and email cannot be changed, so a tester cannot lock
  everyone else out.
- City rides are NOT touched.

## Rules

- **> 100 km popup.** On the booking page, once From and To are set and the road distance is over
  `maxKm` (the City limit, 100), a modal opens: "This is N km. Book it as a Trip - usually cheaper
  than a City ride." Buttons: "Book as Trip" / "Stay with City ride" (City is refused by the
  server anyway past the limit, so staying only closes the modal and keeps the existing warning).
  Accept -> asks "1 day (up & down same day) or 2 days?" -> loads quotes.
- **Allow-list.** `app.trip.owner-codes` (comma list, default `NJO-0002,NJO-0003`). Only these
  owners are quoted and only these can be booked. Empty list = fall back to today's behaviour
  (platform owner only).
- **Eligibility per quote.** Owner is APPROVED, has a rate for the category, and has at least one
  active Trip car of that category with enough seats (and AC if asked). A quote is still returned
  when the owner is MANUAL-assign (owner assigns after booking), flagged `autoAssign=false`.

## API contract (backend <-> frontend; keep exact)

`GET {public-or-user-api-prefix}/trip-quotes` (same security as `/trip-rates`'s siblings; choose
the right controller)

Query: `fromLat, fromLon, toLat, toLon` (required), `fromDate` (yyyy-MM-dd), `days` (1|2),
`members` (int, default 1), `acType` (`AC`|`NON_AC`, default `AC`).

Response 200:
```json
{
  "distanceKm": 461.2, "roundTripKm": 922.4, "minutes": 480, "days": 2,
  "fromDate": "2026-12-25", "toDate": "2026-12-26",
  "quotes": [
    { "ownerId": 12, "ownerCode": "NJO-0003", "travelsName": "Southern Star Travels",
      "avgRating": 4.6, "ratingCount": 31,
      "category": "SEDAN", "perKm": 14.00, "total": 12914.00,
      "seats": 4, "autoAssign": false, "carsAvailable": 2 }
  ]
}
```
One entry per (owner, category) that is eligible, sorted by `total` ascending. `total` is rounded
to paise with `Money.times` like bookings. 400 with a message when the route cannot be found,
`days` is not 1 or 2, or the date is in the past.

Booking: `TravelBookingRequest` gains `ownerId` (Long, optional). For Trip bookings: if the
allow-list is non-empty, `ownerId` is required and must be on it; the booking is priced at that
owner's rate x `roundTripKm`, `travelDays`/dates from the request, and assigned per that owner's
assignment mode. Without an allow-list the old platform-owner behaviour stays. The booking's
`totalAmount` must equal the quote's `total` for the same inputs.

## Buses

`BusSearchService` already compares owners; no code change expected. NJO-0003 only needs a
published Chennai - Madurai route with a bus and trips (seed).

## Demo data (SQL, idempotent, new files; never edit `seed-demo-owner.sql`)

- `scripts/seed-demo-owner3.sql`: owner NJO-0003 "Southern Star Travels", email
  `testowner2@nammajourneys.site`, password `TestOwner@123`, APPROVED, MANUAL or AUTO (pick AUTO so
  both modes are demoed; NJO-0002 is MANUAL), `fleet_type BOTH`, service area `INDIA`, rates for
  all 4 categories cheaper than NJO-0002 (about 12% lower so Chennai-Madurai round trip shows
  roughly Rs 3,500 vs Rs 4,000 style gaps), 3 Travel cars + drivers (mobiles 9000000111-113,
  password `TestDriver@123`), 1 sleeper bus with a published Chennai-Madurai route and trips for the
  next 30 days. Refuses to run twice.
- `scripts/demo-coverage.sql`: sets NJO-0002's service area to `INDIA` (idempotent) and ensures it
  has a rate for every category.

## Demo lock

`app.demo.locked-logins` (comma list of emails and driver mobiles). For those accounts the
change-password and profile email/password edit endpoints return 403 "This is a shared demo
account - its password and email can't be changed." Everything else (bookings, trips, accepting)
stays open. Default list: `testowner@nammajourneys.site, testowner2@nammajourneys.site,
testuser@nammajourneys.site, 9000000101..9000000105, 9000000111..9000000113`.

## Out of scope

City-ride changes, service-area based matching, hour pricing for Trips, payments changes.
