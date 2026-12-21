package com.travelplatform.service;

import com.travelplatform.dto.RouteInfo;
import com.travelplatform.dto.TravelBookingRequest;
import com.travelplatform.entity.Driver;
import com.travelplatform.entity.Owner;
import com.travelplatform.entity.OwnerStatus;
import com.travelplatform.entity.TravelBooking;
import com.travelplatform.entity.User;
import com.travelplatform.repository.DriverRepository;
import com.travelplatform.repository.OwnerRepository;
import com.travelplatform.repository.TravelBookingRepository;
import com.travelplatform.repository.TripDriverPhotoRepository;
import com.travelplatform.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Trips booked with an owner picked from the allow-listed quotes (and the old platform-owner path). */
class UserServiceOwnerSelectedTripTest {

    private static final UUID USER_ID = UUID.fromString("aaaaaaaa-1111-2222-3333-444444444444");
    private static final long CHOSEN = 52L;

    private TravelBookingRepository bookings;
    private DriverRepository drivers;
    private NotificationService notifications;
    private OwnerRepository owners;
    private UserService service;
    private TripQuoteService quotes;

    @BeforeEach
    void setUp() {
        bookings = mock(TravelBookingRepository.class);
        drivers = mock(DriverRepository.class);
        notifications = mock(NotificationService.class);
        owners = mock(OwnerRepository.class);
        RoutingService routing = mock(RoutingService.class);
        UserRepository users = mock(UserRepository.class);
        TripDriverPhotoRepository photos = mock(TripDriverPhotoRepository.class);
        service = new UserService(bookings, routing, drivers, mock(OwnerService.class), users, mock(OtpService.class),
                mock(PasswordEncoder.class), notifications, photos, new TransactionTemplate(mock(PlatformTransactionManager.class)));

        User user = new User();
        user.setId(USER_ID);
        user.setPhone("9876543210");
        when(users.findById(USER_ID)).thenReturn(Optional.of(user));
        when(routing.calculateRoute(anyDouble(), anyDouble(), anyDouble(), anyDouble()))
                .thenReturn(new RouteInfo(461.237, 480L, "NH38"));
        when(photos.findByBookingId(any())).thenReturn(Optional.empty());
        when(bookings.saveAndFlush(any(TravelBooking.class))).thenAnswer(i -> {
            TravelBooking b = i.getArgument(0);
            b.setId(UUID.randomUUID());
            return b;
        });
        ReflectionTestUtils.setField(service, "tripRates", TestTripRates.flat("14.00", "150.00"));
        ReflectionTestUtils.setField(service, "ownerRepository", owners);

        Owner chosen = owner(CHOSEN, "NJO-0003", Owner.AssignmentMode.AUTO);
        owner(53L, "NJO-0001", Owner.AssignmentMode.AUTO);
        quotes = new TripQuoteService(owners, mock(com.travelplatform.repository.OwnerTripRateRepository.class),
                mock(com.travelplatform.repository.VehicleRepository.class), mock(com.travelplatform.repository.ReviewRepository.class),
                routing, "NJO-0002,NJO-0003");
        ReflectionTestUtils.setField(service, "tripQuotes", quotes);
        assertNotNull(chosen);
    }

    private Owner owner(long id, String code, Owner.AssignmentMode mode) {
        Owner o = new Owner();
        o.setId(id);
        o.setOwnerCode(code);
        o.setAssignmentMode(mode);
        o.setStatus(OwnerStatus.APPROVED);
        when(owners.findById(id)).thenReturn(Optional.of(o));
        when(owners.findByOwnerCode(code)).thenReturn(Optional.of(o));
        return o;
    }

    private static TravelBookingRequest request(Long ownerId) {
        TravelBookingRequest r = new TravelBookingRequest();
        r.setUserName("Kavya");
        r.setUserPhone("9876543210");
        r.setFromPlace("Chennai");
        r.setToPlace("Madurai");
        r.setFromLat(13.08);
        r.setFromLon(80.27);
        r.setToLat(9.93);
        r.setToLon(78.12);
        r.setFromDate(LocalDate.of(2026, 11, 1));
        r.setToDate(LocalDate.of(2026, 11, 2));
        r.setTravelMembers(4);
        r.setAcType("AC");
        r.setOwnerId(ownerId);
        return r;
    }

    private TravelBooking saved() {
        ArgumentCaptor<TravelBooking> c = ArgumentCaptor.forClass(TravelBooking.class);
        verify(bookings).saveAndFlush(c.capture());
        return c.getValue();
    }

    @Test
    void bookingGoesToTheChosenOwnerAtTheQuotedRoundTripTotal() {
        when(drivers.findFirstFreeTripPair(eq(CHOSEN), any(), anyInt(), anyBoolean(), any(), any(), anyCollection()))
                .thenReturn(Optional.of(TestTripRates.tripPair(7, 70)));
        Driver d = new Driver();
        d.setId(7L);
        d.setName("Ravi");
        when(drivers.findById(7L)).thenReturn(Optional.of(d));

        service.createBooking(USER_ID, request(CHOSEN));

        TravelBooking b = saved();
        assertEquals(CHOSEN, b.getOwnerId());
        assertEquals(7L, b.getDriverId());
        // Same maths the quote endpoint uses: per-km x 2 x one-way road km.
        assertEquals(TripQuoteService.price(new BigDecimal("14.00"), 461.237), b.getTotalAmount());
        assertEquals(Money.times(new BigDecimal("14.00"), 461.237 * 2), b.getTotalAmount());
        verify(drivers, never()).findFirstFreeTripPair(eq(38L), any(), anyInt(), anyBoolean(), any(), any(), anyCollection());
        ArgumentCaptor<TravelBooking> n = ArgumentCaptor.forClass(TravelBooking.class);
        verify(notifications).notifyBookingCreated(n.capture());
        assertEquals(CHOSEN, n.getValue().getOwnerId()); // the owner feed is read from the booking's own owner
    }

    @Test
    void manualOwnerGetsAnUnassignedBookingAndIsToldToAssign() {
        owner(CHOSEN, "NJO-0003", Owner.AssignmentMode.MANUAL);

        service.createBooking(USER_ID, request(CHOSEN));

        TravelBooking b = saved();
        assertEquals(CHOSEN, b.getOwnerId());
        assertNull(b.getDriverId());
        verify(drivers, never()).findFirstFreeTripPair(any(), any(), anyInt(), anyBoolean(), any(), any(), anyCollection());
        verify(notifications).notifyTripNeedsDriver(any());
    }

    @Test
    void ownerIsRequiredAndMustBeOnTheAllowList() {
        IllegalArgumentException missing = assertThrows(IllegalArgumentException.class,
                () -> service.createBooking(USER_ID, request(null)));
        assertTrue(missing.getMessage().toLowerCase().contains("owner"));
        assertThrows(IllegalArgumentException.class, () -> service.createBooking(USER_ID, request(53L))); // NJO-0001
        assertThrows(IllegalArgumentException.class, () -> service.createBooking(USER_ID, request(999L)));
        verify(bookings, never()).saveAndFlush(any());
    }

    @Test
    void emptyAllowListKeepsTheOldPlatformOwnerOneWayBehaviour() {
        ReflectionTestUtils.setField(service, "tripQuotes",
                new TripQuoteService(owners, null, null, null, null, ""));
        when(drivers.findFirstFreeTripPair(eq(38L), any(), anyInt(), anyBoolean(), any(), any(), anyCollection()))
                .thenReturn(Optional.empty());
        owner(38L, "NJO-0001", Owner.AssignmentMode.AUTO);

        service.createBooking(USER_ID, request(CHOSEN)); // ownerId is ignored

        TravelBooking b = saved();
        assertEquals(38L, b.getOwnerId());
        assertEquals(Money.times(new BigDecimal("14.00"), 461.237), b.getTotalAmount()); // one way, as before
    }
}
