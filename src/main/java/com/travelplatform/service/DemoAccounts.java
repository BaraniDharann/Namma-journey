package com.travelplatform.service;

import com.travelplatform.exception.DemoAccountLockedException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * The shared demo logins (test owner, test traveller, test drivers) that visitors sign in to.
 * Their credentials are locked: password, email and mobile edits, password resets and account
 * closure are refused so one visitor cannot lock the next one out. Everything else works.
 * Configured by {@code app.demo.locked-logins}, a comma list of emails and driver mobiles;
 * an empty list locks nothing.
 */
@Component
public class DemoAccounts {

    private final Set<String> locked;

    public DemoAccounts(@Value("${app.demo.locked-logins:}") String lockedLogins) {
        this.locked = lockedLogins == null ? Set.of() : Arrays.stream(lockedLogins.split(","))
                .map(s -> s.trim().toLowerCase(Locale.ROOT))
                .filter(s -> !s.isEmpty())
                .collect(Collectors.toUnmodifiableSet());
    }

    /** True if the email or the mobile (either may be null) is a locked demo login; case-insensitive. */
    public boolean isLocked(String email, String mobile) {
        return matches(email) || matches(mobile);
    }

    /** Throws {@link DemoAccountLockedException} (HTTP 403) for a locked login. */
    public void assertUnlocked(String email, String mobile) {
        if (isLocked(email, mobile)) {
            throw new DemoAccountLockedException();
        }
    }

    /** Null-tolerant form for services that tests build without the lock wired in. */
    public static void assertUnlocked(DemoAccounts demo, String email, String mobile) {
        if (demo != null) {
            demo.assertUnlocked(email, mobile);
        }
    }

    private boolean matches(String value) {
        return value != null && locked.contains(value.trim().toLowerCase(Locale.ROOT));
    }
}
