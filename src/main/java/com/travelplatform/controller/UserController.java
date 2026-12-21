package com.travelplatform.controller;

import com.travelplatform.dto.*;
import com.travelplatform.service.PaymentService;
import com.travelplatform.service.ReviewService;
import com.travelplatform.service.RoutingService;
import com.travelplatform.service.TripSummaryService;
import com.travelplatform.service.UserService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/user")
@RequiredArgsConstructor
public class UserController {

    private final UserService userService;
    private final ReviewService reviewService;
    private final PaymentService paymentService;
    private final com.travelplatform.service.RazorpayPaymentService razorpayPaymentService;
    private final TripSummaryService tripSummaryService;
    private final RoutingService routingService;
    private final com.travelplatform.service.CityFareService cityFareService;

    // SpEL guard reused on every per-user endpoint: the authenticated principal (JWT subject)
    // must match the {userId} path variable, otherwise a logged-in user could read or mutate
    // any other user's data simply by changing the URL.
    private static final String SAME_USER = "hasRole('USER') and #userId.toString() == authentication.principal";

    @PostMapping("/{userId}/bookings")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<TravelBookingResponse> createBooking(
            @PathVariable UUID userId,
            @Valid @RequestBody TravelBookingRequest request) {
        TravelBookingResponse response = userService.createBooking(userId, request);
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping("/{userId}/bookings")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<List<TravelBookingResponse>> getAllBookings(@PathVariable UUID userId) {
        List<TravelBookingResponse> bookings = userService.getAllBookings(userId);
        return ResponseEntity.ok(bookings);
    }

    @GetMapping("/{userId}/bookings/{bookingId}")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<TravelBookingResponse> getBookingById(
            @PathVariable UUID userId,
            @PathVariable UUID bookingId) {
        TravelBookingResponse booking = userService.getBookingById(bookingId, userId);
        return ResponseEntity.ok(booking);
    }

    @PutMapping("/{userId}/bookings/{bookingId}")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<TravelBookingResponse> updateBooking(
            @PathVariable UUID userId,
            @PathVariable UUID bookingId,
            @Valid @RequestBody TravelBookingRequest request) {
        TravelBookingResponse response = userService.updateBooking(userId, bookingId, request);
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{userId}/bookings/{bookingId}")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<Void> deleteBooking(
            @PathVariable UUID userId,
            @PathVariable UUID bookingId) {
        userService.deleteBooking(userId, bookingId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{userId}/bookings/{bookingId}/reviews")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<ReviewResponse> submitReview(
            @PathVariable UUID userId,
            @PathVariable UUID bookingId,
            @Valid @RequestBody ReviewRequest request) {
        ReviewResponse response = reviewService.submitReview(userId, bookingId, request);
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @PostMapping("/{userId}/bookings/{bookingId}/payment")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<PaymentResponse> initiatePayment(
            @PathVariable UUID userId,
            @PathVariable UUID bookingId,
            @Valid @RequestBody PaymentRequest request) {
        PaymentResponse response = paymentService.initiatePayment(userId, bookingId, request);
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    /** Opens online payment: creates (or reuses) the Razorpay order the checkout popup pays. */
    @PostMapping("/{userId}/bookings/{bookingId}/payment/razorpay/order")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<RazorpayOrderResponse> createRazorpayOrder(
            @PathVariable UUID userId,
            @PathVariable UUID bookingId) {
        return ResponseEntity.ok(razorpayPaymentService.createOrder(userId, bookingId));
    }

    /** Checkout's success callback: a valid signature settles the fare immediately. */
    @PostMapping("/{userId}/bookings/{bookingId}/payment/razorpay/verify")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<PaymentResponse> verifyRazorpayPayment(
            @PathVariable UUID userId,
            @PathVariable UUID bookingId,
            @Valid @RequestBody RazorpayVerifyRequest request) {
        return ResponseEntity.ok(razorpayPaymentService.verifyCheckout(userId, bookingId, request));
    }

    @GetMapping("/{userId}/payments")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<List<PaymentResponse>> getUserPayments(@PathVariable UUID userId) {
        List<PaymentResponse> payments = paymentService.getUserPayments(userId);
        return ResponseEntity.ok(payments);
    }

    /**
     * Returns full trip summary after trip is completed — includes booking, driver, payment info, and review status.
     */
    @GetMapping("/{userId}/bookings/{bookingId}/summary")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<TripSummaryResponse> getTripSummary(
            @PathVariable UUID userId,
            @PathVariable UUID bookingId) {
        TripSummaryResponse summary = tripSummaryService.getTripSummary(userId, bookingId);
        return ResponseEntity.ok(summary);
    }

    @PutMapping("/{userId}/profile")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<java.util.Map<String, Object>> updateProfile(
            @PathVariable UUID userId,
            @RequestBody com.travelplatform.dto.UserUpdateRequest request) {
        com.travelplatform.entity.User updated = userService.updateProfile(userId, request);
        java.util.Map<String, Object> response = new java.util.HashMap<>();
        response.put("userId", updated.getId());
        response.put("name", updated.getName());
        response.put("email", updated.getEmail());
        response.put("mobile", updated.getPhone());
        response.put("role", updated.getRole());
        return ResponseEntity.ok(response);
    }

    /** Lets a Google-only traveller save a password once; see UserService#setPassword. */
    @PutMapping("/{userId}/password")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<java.util.Map<String, String>> setPassword(
            @PathVariable UUID userId,
            @RequestBody java.util.Map<String, String> body) {
        userService.setPassword(userId, body.get("password"));
        return ResponseEntity.ok(java.util.Map.of("message", "Password saved"));
    }

    @GetMapping("/route-preview")
    public ResponseEntity<RouteInfo> getRoutePreview(
            @RequestParam double fromLat,
            @RequestParam double fromLon,
            @RequestParam double toLat,
            @RequestParam double toLon) {
        RouteInfo routeInfo = routingService.calculateRoute(fromLat, fromLon, toLat, toLon);
        return ResponseEntity.ok(routeInfo);
    }

    // Optional so controller tests need not supply it.
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.travelplatform.service.TripQuoteService tripQuoteService;

    /** Every allow-listed owner's price for this Trip (round trip x per-km), cheapest first. */
    @GetMapping("/trip-quotes")
    @PreAuthorize("hasRole('USER')")
    public ResponseEntity<java.util.Map<String, Object>> tripQuotes(
            @RequestParam double fromLat, @RequestParam double fromLon,
            @RequestParam double toLat, @RequestParam double toLon,
            @RequestParam @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate fromDate,
            @RequestParam(defaultValue = "1") int days,
            @RequestParam(defaultValue = "1") int members,
            @RequestParam(defaultValue = "AC") String acType) {
        var r = tripQuoteService.quote(fromLat, fromLon, toLat, toLon, fromDate, days, members, acType);
        var body = new java.util.LinkedHashMap<String, Object>();
        body.put("distanceKm", r.distanceKm());
        body.put("roundTripKm", r.roundTripKm());
        body.put("minutes", r.minutes());
        body.put("days", r.days());
        body.put("fromDate", r.fromDate());
        body.put("toDate", r.toDate());
        body.put("quotes", r.quotes().stream().map(q -> {
            var m = new java.util.LinkedHashMap<String, Object>();
            m.put("ownerId", q.ownerId());
            m.put("ownerCode", q.ownerCode());
            m.put("travelsName", q.travelsName());
            m.put("avgRating", q.avgRating());
            m.put("ratingCount", q.ratingCount());
            m.put("category", q.category());
            m.put("perKm", q.perKm());
            m.put("total", q.total());
            m.put("seats", q.seats());
            m.put("autoAssign", q.autoAssign());
            m.put("carsAvailable", q.carsAvailable());
            return m;
        }).toList());
        return ResponseEntity.ok(body);
    }

    /** Distance, time and the fare in a bike, an auto and a car - shown before a City ride is booked. */
    // Optional so controller tests need not supply it.
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.travelplatform.service.CityAvailabilityService cityAvailabilityService;

    /**
     * Before booking a City ride: is this pickup in a zone, and how many free drivers of each
     * vehicle are near it, with the nearest one's rough pickup time.
     */
    @GetMapping("/city-availability")
    @PreAuthorize("hasRole('USER')")
    public ResponseEntity<java.util.Map<String, Object>> cityAvailability(@RequestParam double lat,
                                                                          @RequestParam double lon) {
        return ResponseEntity.ok(cityAvailabilityService.check(lat, lon));
    }

    @GetMapping("/city-fares/estimate")
    @PreAuthorize("hasRole('USER')")
    public ResponseEntity<java.util.Map<String, Object>> estimateCityFares(
            @RequestParam double fromLat,
            @RequestParam double fromLon,
            @RequestParam double toLat,
            @RequestParam double toLon) {
        return ResponseEntity.ok(cityFareService.estimate(fromLat, fromLon, toLat, toLon));
    }

    @PostMapping("/forgot-password")
    public ResponseEntity<java.util.Map<String, String>> forgotPassword(
            @Valid @RequestBody com.travelplatform.dto.ForgotPasswordRequest request) {
        return ResponseEntity.ok(userService.forgotPassword(request));
    }

    @org.springframework.beans.factory.annotation.Autowired
    private com.travelplatform.service.AccountClosureService accountClosureService;

    /**
     * Closes the traveller's own account (see AccountClosureService). {@code password} is needed
     * when the account has one; a Google-only account confirms on screen instead.
     */
    @PostMapping("/{userId}/close")
    @PreAuthorize(SAME_USER)
    public ResponseEntity<java.util.Map<String, String>> closeAccount(
            @PathVariable UUID userId,
            @RequestBody(required = false) java.util.Map<String, String> body) {
        accountClosureService.closeUser(userId, body == null ? null : body.get("password"));
        return ResponseEntity.ok(java.util.Map.of("message", "Your account is closed"));
    }
}
