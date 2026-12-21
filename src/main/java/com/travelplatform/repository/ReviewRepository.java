package com.travelplatform.repository;

import com.travelplatform.entity.Review;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface ReviewRepository extends JpaRepository<Review, UUID> {
    Optional<Review> findByBookingId(UUID bookingId);
    List<Review> findByDriverId(Long driverId);
    List<Review> findAllByOrderByCreatedAtDesc();

    @org.springframework.data.jpa.repository.Query("SELECT AVG(r.rating) FROM Review r WHERE r.ownerId = :ownerId")
    Double averageRatingForOwner(@org.springframework.data.repository.query.Param("ownerId") Long ownerId);

    long countByOwnerId(Long ownerId);
}
