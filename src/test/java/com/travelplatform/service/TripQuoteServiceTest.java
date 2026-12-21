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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TripQuoteServiceTest {

    private OwnerRepository owners;
    private OwnerTripRateRepository rates;
    private VehicleRepository vehicles;
    private ReviewRepository reviews;
    private RoutingService routing;
    private TripQuoteService service;
    private final LocalDate date = LocalDate.now().plusDays(10);

    @BeforeEach
    void setUp() {
        owners = mock(OwnerRepository.class);
        rates = mock(OwnerTripRateRepository.class);
        vehicles = mock(VehicleRepository.class);
        reviews = mock(ReviewRepository.class);
        routing = mock(RoutingService.class);
        service = new TripQuoteService(owners, rates, vehicles, reviews, routing, "NJO-0002, NJO-0003");
        when(routing.calculateRoute(anyDouble(), anyDouble(), anyDouble(), anyDouble()))
                .thenReturn(new RouteInfo(461.237, 480L, "NH"));
        when(vehicles.findFreeVehicles(any(), any(), anyInt(), anyBoolean(), any(), any(), any())).thenReturn(List.of());
    }

    private Owner owner(long id, String code, Owner.AssignmentMode mode, OwnerStatus status) {
        Owner o = new Owner();
        o.setId(id);
        o.setOwnerCode(code);
        o.setTravelsName("Travels " + code);
        o.setAssignmentMode(mode);
        o.setStatus(status);
        when(owners.findByOwnerCode(code)).thenReturn(Optional.of(o));
        when(owners.findById(id)).thenReturn(Optional.of(o));
        return o;
    }

    private void rate(long ownerId, CarCategory c, String perKm) {
        OwnerTripRate r = new OwnerTripRate();
        r.setOwnerId(ownerId);
        r.setCategory(c);
        r.setPerKm(new BigDecimal(perKm));
        r.setPerHour(new BigDecimal("100"));
        when(rates.findByOwnerIdOrderByCategoryAsc(ownerId)).thenAnswer(i -> allRates.stream().filter(x -> x.getOwnerId() == ownerId).toList());
        allRates.add(r);
    }

    private final java.util.List<OwnerTripRate> allRates = new java.util.ArrayList<>();

    private Vehicle car(CarCategory c, int seats, boolean ac, boolean active, Vehicle.Mode mode) {
        Vehicle v = new Vehicle();
        v.setCategory(c);
        v.setSeats(seats);
        v.setAc(ac);
        v.setActive(active);
        v.setMode(mode);
        return v;
    }

    private TripQuoteService.QuoteResult quote(int days, int members, String ac) {
        return service.quote(13.0, 80.2, 9.9, 78.1, date, days, members, ac);
    }

    @Test
    void quotesAreSortedByTotalAndPricedRoundTrip() {
        owner(1, "NJO-0002", Owner.AssignmentMode.MANUAL, OwnerStatus.APPROVED);
        owner(2, "NJO-0003", Owner.AssignmentMode.AUTO, OwnerStatus.APPROVED);
        rate(1, CarCategory.SEDAN, "16.00");
        rate(2, CarCategory.SEDAN, "14.00");
        when(vehicles.findByOwnerIdOrderByIdAsc(1L)).thenReturn(List.of(car(CarCategory.SEDAN, 4, true, true, Vehicle.Mode.TRAVEL)));
        when(vehicles.findByOwnerIdOrderByIdAsc(2L)).thenReturn(List.of(car(CarCategory.SEDAN, 4, true, true, Vehicle.Mode.TRAVEL)));
        when(reviews.averageRatingForOwner(2L)).thenReturn(4.55);
        when(reviews.countByOwnerId(2L)).thenReturn(31L);

        TripQuoteService.QuoteResult r = quote(2, 3, "AC");

        assertEquals(2, r.quotes().size());
        assertEquals("NJO-0003", r.quotes().get(0).ownerCode());
        assertEquals(Money.times(new BigDecimal("14.00"), 461.237 * 2), r.quotes().get(0).total());
        assertTrue(r.quotes().get(0).total().compareTo(r.quotes().get(1).total()) < 0);
        assertTrue(r.quotes().get(0).autoAssign());
        assertFalse(r.quotes().get(1).autoAssign());
        assertEquals(31L, r.quotes().get(0).ratingCount());
        assertNull(r.quotes().get(1).avgRating());
        assertEquals(date.plusDays(1), r.toDate());
        assertEquals(922.5, r.roundTripKm());
    }

    @Test
    void ineligibleOwnersAndCategoriesAreLeftOut() {
        owner(1, "NJO-0002", Owner.AssignmentMode.MANUAL, OwnerStatus.APPROVED);
        owner(2, "NJO-0003", Owner.AssignmentMode.AUTO, OwnerStatus.PENDING_REVIEW);
        rate(1, CarCategory.SEDAN, "16.00");
        rate(1, CarCategory.SUV, "20.00");   // no SUV car
        rate(1, CarCategory.HATCHBACK, "10.00"); // car is inactive
        rate(2, CarCategory.SEDAN, "14.00");
        when(vehicles.findByOwnerIdOrderByIdAsc(1L)).thenReturn(List.of(
                car(CarCategory.SEDAN, 4, true, true, Vehicle.Mode.TRAVEL),
                car(CarCategory.HATCHBACK, 4, true, false, Vehicle.Mode.TRAVEL)));

        assertEquals(List.of(CarCategory.SEDAN), quote(1, 2, "AC").quotes().stream().map(TripQuoteService.Quote::category).toList());
    }

    @Test
    void seatsAcAndCityCarsAreRespected() {
        owner(1, "NJO-0002", Owner.AssignmentMode.MANUAL, OwnerStatus.APPROVED);
        rate(1, CarCategory.SEDAN, "16.00");
        when(vehicles.findByOwnerIdOrderByIdAsc(1L)).thenReturn(List.of(
                car(CarCategory.SEDAN, 4, false, true, Vehicle.Mode.TRAVEL),
                car(CarCategory.SEDAN, 7, true, true, Vehicle.Mode.CITY)));

        assertEquals(1, quote(1, 4, "NON_AC").quotes().size());
        assertTrue(quote(1, 4, "AC").quotes().isEmpty());   // the AC car is a City car
        assertTrue(quote(1, 5, "NON_AC").quotes().isEmpty()); // too few seats
    }

    @Test
    void badInputsAreRefused() {
        assertThrows(IllegalArgumentException.class, () -> quote(3, 1, "AC"));
        assertThrows(IllegalArgumentException.class,
                () -> service.quote(13.0, 80.2, 9.9, 78.1, LocalDate.now().minusDays(1), 1, 1, "AC"));
    }

    @Test
    void allowListRejectsOtherOwners() {
        owner(1, "NJO-0002", Owner.AssignmentMode.MANUAL, OwnerStatus.APPROVED);
        owner(9, "NJO-0001", Owner.AssignmentMode.AUTO, OwnerStatus.APPROVED);
        owner(3, "NJO-0003", Owner.AssignmentMode.AUTO, OwnerStatus.PENDING_REVIEW);

        assertEquals(1L, service.requireAllowedOwner(1L).getId());
        assertThrows(IllegalArgumentException.class, () -> service.requireAllowedOwner(null));
        assertThrows(IllegalArgumentException.class, () -> service.requireAllowedOwner(9L));
        assertThrows(IllegalArgumentException.class, () -> service.requireAllowedOwner(3L));
        assertThrows(IllegalArgumentException.class, () -> service.requireAllowedOwner(404L));
    }

    @Test
    void emptyListMeansNoAllowList() {
        assertFalse(new TripQuoteService(owners, rates, vehicles, reviews, routing, "").allowListActive());
        assertTrue(service.allowListActive());
    }
}
