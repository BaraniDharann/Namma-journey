package com.travelplatform.exception;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

import java.util.HashMap;
import java.util.Map;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<Map<String, String>> handleResourceNotFound(ResourceNotFoundException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", ex.getMessage());
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(error);
    }

    @ExceptionHandler(BadCredentialsException.class)
    public ResponseEntity<Map<String, String>> handleBadCredentials(BadCredentialsException ex) {
        Map<String, String> error = new HashMap<>();
        // Every BadCredentialsException message is written to be identical across "unknown account" and
        // "wrong secret", so it is safe to show and keeps hints like "use Continue with Google".
        error.put("error", ex.getMessage() == null ? "Invalid credentials" : ex.getMessage());
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(error);
    }

    @ExceptionHandler(OwnerNotApprovedException.class)
    public ResponseEntity<Map<String, String>> handleOwnerNotApproved(OwnerNotApprovedException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", ex.getMessage());
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(error);
    }

    @ExceptionHandler(DemoAccountLockedException.class)
    public ResponseEntity<Map<String, String>> handleDemoLocked(DemoAccountLockedException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", ex.getMessage());
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(error);
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<Map<String, String>> handleAccessDenied(AccessDeniedException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "Access denied");
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(error);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Map<String, String>> handleValidationExceptions(MethodArgumentNotValidException ex) {
        Map<String, String> errors = new HashMap<>();
        ex.getBindingResult().getAllErrors().forEach((error) -> {
            String fieldName = ((FieldError) error).getField();
            String errorMessage = error.getDefaultMessage();
            errors.put(fieldName, errorMessage);
        });
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(errors);
    }

    @ExceptionHandler(MissingServletRequestParameterException.class)
    public ResponseEntity<Map<String, String>> handleMissingParam(MissingServletRequestParameterException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "Missing required field: " + ex.getParameterName());
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error);
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<Map<String, String>> handleTypeMismatch(MethodArgumentTypeMismatchException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "Invalid value for '" + ex.getName() + "'");
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error);
    }

    /**
     * A request body that is not valid JSON, or has the wrong type in a field ("latitude": "abc").
     * That is the caller's mistake, so a 400 with a plain message, not the generic 500 it fell
     * through to before. The parser's own text (class names, positions) is not echoed back.
     */
    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, String>> handleUnreadableBody(
            org.springframework.http.converter.HttpMessageNotReadableException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "The request could not be read. Check that every field has the right kind of value.");
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error);
    }

    /** A JSON field sent to an endpoint that does not accept that content type. */
    @ExceptionHandler(org.springframework.web.HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<Map<String, String>> handleUnsupportedMediaType(
            org.springframework.web.HttpMediaTypeNotSupportedException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "This request must be sent in a different format");
        return ResponseEntity.status(HttpStatus.UNSUPPORTED_MEDIA_TYPE).body(error);
    }

    /** GET where only POST is allowed, and so on. */
    @ExceptionHandler(org.springframework.web.HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<Map<String, String>> handleMethodNotAllowed(
            org.springframework.web.HttpRequestMethodNotSupportedException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "This action is not allowed here");
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).body(error);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, String>> handleIllegalArgument(IllegalArgumentException ex) {
        Map<String, String> error = new HashMap<>();
        String message = ex.getMessage();
        // Enum.valueOf and similar JDK parsers put fully-qualified class names in their messages
        // ("No enum constant com.travelplatform.entity..."). Validation messages the app writes
        // never contain a package name, so anything that does is replaced.
        if (message == null || message.isBlank() || message.contains("com.travelplatform") || message.startsWith("No enum constant")) {
            log.warn("Invalid request value: {}", message);
            message = "One of the values sent is not valid.";
        }
        error.put("error", message);
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(error);
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<Map<String, String>> handleDataIntegrity(DataIntegrityViolationException ex) {
        // Surface a friendly message rather than leaking SQL/Hibernate detail like
        // "Unique index or primary key violation: PUBLIC.IX_DRIVERS_MOBILE".
        log.warn("Data integrity violation: {}", ex.getMostSpecificCause().getMessage());
        Map<String, String> error = new HashMap<>();
        error.put("error", "This record already exists or violates a database constraint.");
        return ResponseEntity.status(HttpStatus.CONFLICT).body(error);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Map<String, String>> handleMaxUploadSize(MaxUploadSizeExceededException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "Uploaded file is too large. Please use a smaller image.");
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).body(error);
    }

    @ExceptionHandler(ConflictException.class)
    public ResponseEntity<Map<String, String>> handleConflict(ConflictException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", ex.getMessage());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(error);
    }

    @ExceptionHandler({ObjectOptimisticLockingFailureException.class, OptimisticLockingFailureException.class})
    public ResponseEntity<Map<String, String>> handleOptimisticLock(Exception ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "This record was just updated by another request. Please refresh and try again.");
        return ResponseEntity.status(HttpStatus.CONFLICT).body(error);
    }

    /**
     * An unknown URL is a 404. The catch-all Exception handler answered 500, so every scanner
     * probing random paths looked like a server failure and could trip the error-rate alert.
     */
    @ExceptionHandler(org.springframework.web.servlet.resource.NoResourceFoundException.class)
    public ResponseEntity<Map<String, String>> handleNoResource(org.springframework.web.servlet.resource.NoResourceFoundException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", "Not found");
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(error);
    }

    @ExceptionHandler(TooManyRequestsException.class)
    public ResponseEntity<Map<String, String>> handleTooManyRequests(TooManyRequestsException ex) {
        Map<String, String> error = new HashMap<>();
        error.put("error", ex.getMessage());
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).body(error);
    }

    /**
     * Pool exhausted, statement or lock timeout, Redis unreachable, bulkhead full: the request was
     * fine, the server is just busy. 503 + Retry-After instead of 500, so clients retry rather
     * than report a bug. Listed explicitly so Spring picks this over the RuntimeException handler
     * (closest match wins); wrapped occurrences are caught by the unwrapping in the two catch-alls.
     */
    @ExceptionHandler({
            org.springframework.dao.DataAccessResourceFailureException.class, // incl. CannotGetJdbcConnectionException, RedisConnectionFailureException
            org.springframework.dao.TransientDataAccessResourceException.class,
            org.springframework.dao.QueryTimeoutException.class,
            org.springframework.dao.PessimisticLockingFailureException.class,
            org.springframework.transaction.CannotCreateTransactionException.class,
            java.sql.SQLTransientConnectionException.class,
            io.github.resilience4j.bulkhead.BulkheadFullException.class,
            io.github.resilience4j.circuitbreaker.CallNotPermittedException.class,
    })
    public ResponseEntity<Map<String, String>> handleServiceUnavailable(Exception ex) {
        Throwable cause = ServiceUnavailable.transientCause(ex);
        if (cause == null) {
            // CannotCreateTransactionException for a reason other than reaching the database
            // (e.g. a misconfigured transaction manager) is a real failure.
            return handleGenericException(ex);
        }
        ServiceUnavailable.log(log, "request", cause);
        return ServiceUnavailable.response();
    }

    @ExceptionHandler(RuntimeException.class)
    public ResponseEntity<Map<String, String>> handleRuntimeException(RuntimeException ex) {
        Throwable busy = ServiceUnavailable.transientCause(ex);
        if (busy != null) {
            ServiceUnavailable.log(log, "request", busy);
            return ServiceUnavailable.response();
        }
        // Many service methods throw RuntimeException with human-readable messages
        // ("Booking not found", "Unauthorized access", etc). Treat those as 400-class
        // failures rather than 500 so the frontend can surface the real reason.
        String message = ex.getMessage();
        // Only messages the application wrote itself are shown: services throw a plain
        // RuntimeException with text meant for people. Any subclass here (Redis, JDBC, I/O, NPE,
        // IllegalState...) comes from a library or a bug, and its message can carry host names,
        // SQL, file paths or class names - so the client gets a generic message and the detail
        // goes to the log, findable by the request id.
        if (ex.getClass() != RuntimeException.class || message == null || message.isBlank()) {
            log.error("Unhandled runtime exception", ex);
            Map<String, String> error = new HashMap<>();
            error.put("error", "Something went wrong. Please try again.");
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(error);
        }
        String lower = message.toLowerCase();
        HttpStatus status;
        if (lower.contains("not found")) {
            status = HttpStatus.NOT_FOUND;
        } else if (lower.contains("unauthorized") || lower.contains("not assigned to you")) {
            status = HttpStatus.FORBIDDEN;
        } else if (lower.contains("already") || lower.contains("conflict") || lower.contains("overlapping")) {
            status = HttpStatus.CONFLICT;
        } else {
            status = HttpStatus.BAD_REQUEST;
        }
        log.warn("Handled runtime exception ({}): {}", status, message);
        Map<String, String> error = new HashMap<>();
        error.put("error", message);
        return ResponseEntity.status(status).body(error);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, String>> handleGenericException(Exception ex) {
        Throwable busy = ServiceUnavailable.transientCause(ex);
        if (busy != null) {
            ServiceUnavailable.log(log, "request", busy);
            return ServiceUnavailable.response();
        }
        // Log full detail server-side but never echo it to the client.
        log.error("Unexpected exception", ex);
        Map<String, String> error = new HashMap<>();
        error.put("error", "An unexpected error occurred. Please try again.");
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(error);
    }
}
