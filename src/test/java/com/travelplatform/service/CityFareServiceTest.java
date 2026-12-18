package com.travelplatform.service;

import com.travelplatform.dto.RouteInfo;
import com.travelplatform.entity.CityFare;
import com.travelplatform.entity.VehicleType;
import com.travelplatform.repository.CityFareRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CityFareServiceTest {

    private CityFareRepository repository;
    private RoutingService routingService;
    private CityFareService service;

    @BeforeEach
    void setUp() {
        repository = mock(CityFareRepository.class);
        routingService = mock(RoutingService.class);
        service = new CityFareService(repository, routingService, 50);
        when(repository.findById(VehicleType.AUTO)).thenReturn(Optional.of(fare(VehicleType.AUTO, "30", "12", "1.50", "40")));
        when(repository.findAll()).thenReturn(List.of(
                fare(VehicleType.CAR, "50", "16", "2", "80"),
                fare(VehicleType.BIKE, "20", "6", "1", "30"),
                fare(VehicleType.AUTO, "30", "12", "1.50", "40")));
        when(repository.save(any(CityFare.class))).thenAnswer(i -> i.getArgument(0));
    }

    private static CityFare fare(VehicleType type, String base, String perKm, String perMinute, String minimum) {
        CityFare f = new CityFare();
        f.setVehicleType(type);
        f.setBaseFare(new BigDecimal(base));
        f.setPerKm(new BigDecimal(perKm));
        f.setPerMinute(new BigDecimal(perMinute));
        f.setMinimumFare(new BigDecimal(minimum));
        return f;
    }

    @Test
    @DisplayName("base + per km + per minute, rounded to the paisa")
    void meteredFare() {
        // 30 + 12 x 7.333 + 1.5 x 21 = 30 + 87.996 + 31.5 = 149.496
        assertEquals(new BigDecimal("149.50"), service.fare(VehicleType.AUTO, 7.333, 21));
    }

    @Test
    @DisplayName("past 30 km the driver's empty drive back is paid: half the per-km rate on each extra km")
    void returnChargePastThirtyKm() {
        // 30 km: no return charge. 30 + 12 x 30 + 1.5 x 60 = 480
        assertEquals(new BigDecimal("480.00"), service.fare(VehicleType.AUTO, 30, 60));
        // 45 km (Kanchipuram -> Arakkonam): 30 + 540 + 135 = 705, plus 12 x 15 x 50% = 90 -> 795
        assertEquals(new BigDecimal("795.00"), service.fare(VehicleType.AUTO, 45, 90));
        // Switched off, the 45 km ride is metered only.
        service.setReturnCharge(30, 0);
        assertEquals(new BigDecimal("705.00"), service.fare(VehicleType.AUTO, 45, 90));
    }

    @Test
    @DisplayName("a short hop pays the minimum fare")
    void minimumFare() {
        // 30 + 12 x 0.5 + 1.5 x 2 = 39, under the 40 minimum
        assertEquals(new BigDecimal("40.00"), service.fare(VehicleType.AUTO, 0.5, 2));
    }

    @Test
    @DisplayName("the estimate lists bike, auto and car in that order, and flags rides beyond the city limit")
    void estimate() {
        when(routingService.calculateRoute(anyDouble(), anyDouble(), anyDouble(), anyDouble()))
                .thenReturn(new RouteInfo(62.0, 95L, "r"));

        Map<String, Object> e = service.estimate(13.0, 80.2, 13.5, 80.6);

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> options = (List<Map<String, Object>>) e.get("options");
        assertEquals(List.of("BIKE", "AUTO", "CAR"), options.stream().map(o -> o.get("vehicleType")).toList());
        assertEquals(1, options.get(0).get("maxPassengers"));
        assertEquals(false, e.get("withinCity"));
    }

    @Test
    @DisplayName("V25's auto fare is the Bengaluru meter: Rs 36 for the first 2 km, Rs 18 a km after")
    void autoMatchesBengaluruMeter() {
        CityFare meter = fare(VehicleType.AUTO, "0", "18", "0", "36");
        assertEquals(new BigDecimal("36.00"), CityFareService.priced(meter, 1.2, 5));
        assertEquals(new BigDecimal("36.00"), CityFareService.priced(meter, 2, 6));
        assertEquals(new BigDecimal("90.00"), CityFareService.priced(meter, 5, 15));   // 36 + 18 x 3
        assertEquals(new BigDecimal("180.00"), CityFareService.priced(meter, 10, 30)); // 36 + 18 x 8
    }

    @Test
    @DisplayName("the owner cannot set a negative fare")
    void refusesNegativeFare() {
        when(repository.findById(VehicleType.BIKE)).thenReturn(Optional.empty());
        assertThrows(IllegalArgumentException.class, () -> service.update(VehicleType.BIKE,
                new BigDecimal("-1"), BigDecimal.ONE, BigDecimal.ONE, BigDecimal.ONE, 1L));
        assertEquals(new BigDecimal("6.50"), service.update(VehicleType.BIKE,
                new BigDecimal("15"), new BigDecimal("6.5"), BigDecimal.ONE, new BigDecimal("25"), 1L).getPerKm());
    }

    @Test
    @DisplayName("the public rate card lists bike, auto, car with their rates and nothing about who set them")
    void publicRateCard() {
        Map<String, Object> card = service.publicRates();

        assertEquals(50.0, card.get("maxKm"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rates = (List<Map<String, Object>>) card.get("rates");
        assertEquals(List.of("BIKE", "AUTO", "CAR"), rates.stream().map(r -> r.get("vehicleType")).toList());
        Map<String, Object> bike = rates.get(0);
        assertEquals(new BigDecimal("20"), bike.get("baseFare"));
        assertEquals(new BigDecimal("6"), bike.get("perKm"));
        assertEquals(new BigDecimal("1"), bike.get("perMinute"));
        assertEquals(new BigDecimal("30"), bike.get("minimumFare"));
        assertEquals(1, bike.get("maxPassengers"));
        assertEquals(java.util.Set.of("vehicleType", "baseFare", "perKm", "perMinute", "minimumFare", "maxPassengers"), bike.keySet());
    }
}
