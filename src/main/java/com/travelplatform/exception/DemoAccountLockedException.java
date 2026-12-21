package com.travelplatform.exception;

/** A shared demo account's password, email or mobile cannot be changed, nor the account closed. Answered 403. */
public class DemoAccountLockedException extends RuntimeException {
    public static final String MESSAGE = "This is a shared demo account - its password and email can't be changed.";

    public DemoAccountLockedException() {
        super(MESSAGE);
    }
}
