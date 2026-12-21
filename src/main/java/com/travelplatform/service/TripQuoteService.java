package com.travelplatform.service;

import com.travelplatform.dto.RouteInfo;
import com.travelplatform.entity.CarCategory;
import com.travelplatform.entity.Owner;
import com.travelplatform.entity.OwnerStatus;
import com.travelplatform.entity.OwnerTripRate;
import com.travelplatform.entity.Vehicle;
import com.travelplatform.repository.OwnerRepository;
import com.travelplatform.repository.OwnerTripRateRepository;
import com.travelplatform.repository.ReviewRepository;
import com.travelplatform.repository.VehicleRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Side-by-side Trip prices from the allow-listed demo owners ({@code app.trip.owner-codes}). The
 * price of a Trip is the owner's per-km rate for the category times the ROUND-trip road distance
 * (one way x 2); a booking placed with the same inputs is priced by {@link #roundTripKm} and
 * {@link #price} too, so the quote and the booking can never disagree.
 */
@Service
public class TripQuoteService {

    private final OwnerRepository owners;
    private final OwnerTripRateRepository rates;
    private final VehicleRepository vehicles;
    private final ReviewRepository reviews;
    private final RoutingService routing;
    private final List<String> ownerCodes;

    public TripQuoteService(OwnerRepository owners, OwnerTripRateRepository rates, VehicleRepository vehicles,
                            ReviewRepository reviews, RoutingService routing,
                            @Value("${app.trip.owner-codes:NJO-0002,NJO-0003}") String ownerCodes) {
        this.owners = owners;
        this.rates = rates;
        this.vehicles = vehicles;
        this.reviews = reviews;
        this.routing = routing;
        this.ownerCodes = Arrays.stream(ownerCodes == null ? new String[0] : ownerCodes.split(","))
                .map(String::trim).filter(s -> !s.isEmpty()).map(s -> s.toUpperCase(Locale.ROOT)).toList();
    }

    public record Quote(Long ownerId, String ownerCode, String travelsName, Double avgRating, long ratingCount,
                        CarCategory category, BigDecimal perKm, BigDecimal total, int seats, boolean autoAssign,
                        int carsAvailable) {
    }

    public record QuoteResult(double distanceKm, double roundTripKm, Long minutes, int days, LocalDate fromDate,
                              LocalDate toDate, List<Quote> quotes) {
    }

    /** True when Trips are limited to the demo owners; false keeps the old platform-owner behaviour. */
    public boolean allowListActive() {
        return !ownerCodes.isEmpty();
    }

    /** Up and down: twice the one-way road distance. */
    public static double roundTripKm(double oneWayKm) {
        return oneWayKm * 2;
    }

    public static BigDecimal price(BigDecimal perKm, double oneWayKm) {
        return Money.times(perKm, roundTripKm(oneWayKm));
    }

    /** The chosen owner of an owner-selected Trip: required, on the allow-list and approved (else 400). */
    public Owner requireAllowedOwner(Long ownerId) {
        if (ownerId == null) {
            throw new IllegalArgumentException("Choose a travels owner for this trip");
        }
        Owner owner = owners.findById(ownerId).orElse(null);
        if (owner == null || owner.getOwnerCode() == null
                || !ownerCodes.contains(owner.getOwnerCode().trim().toUpperCase(Locale.ROOT))) {
            throw new IllegalArgumentException("This travels owner is not available for trips");
        }
        if (owner.getStatus() != OwnerStatus.APPROVED) {
            throw new IllegalArgumentException("This travels owner is not available for trips");
        }
        return owner;
    }

    public QuoteResult quote(double fromLat, double fromLon, double toLat, double toLon, LocalDate fromDate,
                             int days, int members, String acType) {
        if (days != 1 && days != 2) {
            throw new IllegalArgumentException("Choose a 1-day or a 2-day trip");
        }
        if (fromDate == null) {
            throw new IllegalArgumentException("Choose the trip date");
        }
        if (fromDate.isBefore(LocalDate.now())) {
            throw new IllegalArgumentException("The trip date cannot be in the past");
        }
        boolean needAc = !"NON_AC".equalsIgnoreCase(acType);
        int seats = Math.max(1, members);
        RouteInfo route = routing.calculateRoute(fromLat, fromLon, toLat, toLon);
        if (route == null || route.getDistanceKm() == null) {
            throw new IllegalArgumentException("We could not find a road route between these places");
        }
        double oneWay = route.getDistanceKm();
        LocalDate toDate = fromDate.plusDays(days - 1L);

        List<Quote> quotes = new ArrayList<>();
        for (String code : ownerCodes) {
            Owner owner = owners.findByOwnerCode(code).orElse(null);
            if (owner == null || owner.getStatus() != OwnerStatus.APPROVED) {
                continue;
            }
            List<Vehicle> cars = vehicles.findByOwnerIdOrderByIdAsc(owner.getId());
            Double avg = null;
            long count = 0;
            boolean ratingLoaded = false;
            for (OwnerTripRate rate : rates.findByOwnerIdOrderByCategoryAsc(owner.getId())) {
                List<Vehicle> fits = cars.stream()
                        .filter(v -> v.isActive() && v.getMode() == Vehicle.Mode.TRAVEL
                                && v.getCategory() == rate.getCategory() && v.getSeats() >= seats
                                && (!needAc || v.isAc()))
                        .toList();
                if (fits.isEmpty()) {
                    continue;
                }
                if (!ratingLoaded) {
                    avg = reviews.averageRatingForOwner(owner.getId());
                    count = reviews.countByOwnerId(owner.getId());
                    ratingLoaded = true;
                }
                int free = (int) vehicles.findFreeVehicles(owner.getId(), rate.getCategory(), seats, needAc,
                        fromDate, toDate, null).stream().filter(v -> v.getMode() == Vehicle.Mode.TRAVEL).count();
                quotes.add(new Quote(owner.getId(), owner.getOwnerCode(), owner.getTravelsName(),
                        avg == null || count == 0 ? null : Math.round(avg * 10.0) / 10.0, count, rate.getCategory(),
                        rate.getPerKm(), price(rate.getPerKm(), oneWay), fits.stream().mapToInt(Vehicle::getSeats).max().orElse(0),
                        owner.getAssignmentMode() == Owner.AssignmentMode.AUTO, free));
            }
        }
        quotes.sort(Comparator.comparing(Quote::total));
        return new QuoteResult(Math.round(oneWay * 10.0) / 10.0, Math.round(roundTripKm(oneWay) * 10.0) / 10.0,
                route.getTimeMinutes(), days, fromDate, toDate, quotes);
    }
}
