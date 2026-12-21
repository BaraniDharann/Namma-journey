package com.travelplatform.service;

import com.travelplatform.entity.Driver;
import com.travelplatform.entity.Owner;
import com.travelplatform.exception.DemoAccountLockedException;
import com.travelplatform.repository.DriverRepository;
import com.travelplatform.repository.OwnerRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The shared demo logins cannot have their password, email or mobile changed, or be closed. */
class DemoAccountsTest {

    private static final String LIST = "testowner@nammajourneys.site, testuser@nammajourneys.site, 9000000101";

    @Test
    @DisplayName("a listed email or mobile is locked, case-insensitively and ignoring spaces")
    void listedIsLocked() {
        DemoAccounts demo = new DemoAccounts(LIST);
        assertTrue(demo.isLocked("TestOwner@NammaJourneys.site", null));
        assertTrue(demo.isLocked(" testuser@nammajourneys.site ", null));
        assertTrue(demo.isLocked(null, "9000000101"));
        assertTrue(demo.isLocked("someone@else.com", "9000000101"));
    }

    @Test
    @DisplayName("an ordinary account is not locked")
    void normalIsOpen() {
        DemoAccounts demo = new DemoAccounts(LIST);
        assertFalse(demo.isLocked("someone@else.com", "9876543210"));
        assertFalse(demo.isLocked(null, null));
        demo.assertUnlocked("someone@else.com", "9876543210");
    }

    @Test
    @DisplayName("an empty or missing list locks nothing")
    void emptyConfig() {
        assertFalse(new DemoAccounts("").isLocked("testowner@nammajourneys.site", "9000000101"));
        assertFalse(new DemoAccounts(" , ,").isLocked("", " "));
        assertFalse(new DemoAccounts(null).isLocked("testowner@nammajourneys.site", null));
    }

    @Test
    @DisplayName("assertUnlocked throws the 403 exception with the demo message")
    void assertThrowsMessage() {
        DemoAccountLockedException ex = assertThrows(DemoAccountLockedException.class,
                () -> new DemoAccounts(LIST).assertUnlocked("testowner@nammajourneys.site", null));
        assertEquals("This is a shared demo account - its password and email can't be changed.", ex.getMessage());
        // a service built without the lock wired in (older tests) is simply unlocked
        DemoAccounts.assertUnlocked(null, "testowner@nammajourneys.site", null);
    }

    @Test
    @DisplayName("owner change-password is refused for a demo owner, allowed for others")
    void ownerChangePassword() {
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(4);
        OwnerRepository owners = mock(OwnerRepository.class);
        OwnerAuthService service = new OwnerAuthService();
        ReflectionTestUtils.setField(service, "ownerRepository", owners);
        ReflectionTestUtils.setField(service, "passwordEncoder", encoder);
        ReflectionTestUtils.setField(service, "demoAccounts", new DemoAccounts(LIST));

        Owner demo = new Owner();
        demo.setEmail("testowner@nammajourneys.site");
        demo.setPassword(encoder.encode("OldPass@123"));
        when(owners.findById(any())).thenReturn(Optional.of(demo));
        assertThrows(DemoAccountLockedException.class, () -> service.changePassword(1L, "OldPass@123", "NewPass@456"));
    }

    @Test
    @DisplayName("driver profile email/mobile edit is refused for a demo driver")
    void driverProfileEdit() {
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(4);
        DriverRepository drivers = mock(DriverRepository.class);
        ProfileEditService service = new ProfileEditService(mock(OwnerRepository.class), drivers, encoder,
                mock(EmailService.class));
        ReflectionTestUtils.setField(service, "demoAccounts", new DemoAccounts(LIST));

        Driver d = new Driver();
        d.setMobile("9000000101");
        d.setEmail("d101@nammajourneys.site");
        d.setPassword(encoder.encode("Pass@1234"));
        when(drivers.findById(any())).thenReturn(Optional.of(d));
        assertThrows(DemoAccountLockedException.class, () -> service.updateDriverDetails(1L,
                new ProfileEditService.DriverDetails("Demo Driver", "9000000101", "new@x.com", "Pass@1234")));
    }
}
