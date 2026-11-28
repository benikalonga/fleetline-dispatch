-- Fleet & dispatch bounded context. Places are hub/site codes, people are opaque codes.

CREATE TABLE IF NOT EXISTS hubs (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  label VARCHAR(80) NOT NULL,
  hub_type ENUM('DEPOT', 'CUSTOMER_SITE', 'PARTNER') NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vehicles (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  vehicle_type ENUM('VAN', 'TRUCK', 'MOTORBIKE') NOT NULL,
  capacity_parcels INT NOT NULL,
  odometer_km INT UNSIGNED NOT NULL DEFAULT 0,
  fuel_baseline_l100 DECIMAL(5, 1) NOT NULL,
  vehicle_status ENUM('AVAILABLE', 'IN_USE', 'MAINTENANCE') NOT NULL DEFAULT 'AVAILABLE'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS drivers (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  label VARCHAR(64) NOT NULL,
  licence_class VARCHAR(8) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS trips (
  id CHAR(36) NOT NULL PRIMARY KEY,
  trip_no VARCHAR(20) NOT NULL,
  origin_hub VARCHAR(32) NOT NULL,
  trip_status ENUM('PLANNED', 'ASSIGNED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'PLANNED',
  driver_code VARCHAR(32) NULL,
  vehicle_code VARCHAR(32) NULL,
  planned_start DATETIME(3) NOT NULL,
  started_at DATETIME(3) NULL,
  finished_at DATETIME(3) NULL,
  start_odometer INT UNSIGNED NULL,
  end_odometer INT UNSIGNED NULL,
  cancel_reason VARCHAR(200) NULL,
  created_by VARCHAR(64) NOT NULL,
  UNIQUE KEY uq_trip_no (trip_no),
  KEY idx_trip_driver (driver_code, trip_status),
  CONSTRAINT fk_trip_origin FOREIGN KEY (origin_hub) REFERENCES hubs (code),
  CONSTRAINT fk_trip_driver FOREIGN KEY (driver_code) REFERENCES drivers (code),
  CONSTRAINT fk_trip_vehicle FOREIGN KEY (vehicle_code) REFERENCES vehicles (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS trip_stops (
  id CHAR(36) NOT NULL PRIMARY KEY,
  trip_id CHAR(36) NOT NULL,
  seq SMALLINT UNSIGNED NOT NULL,
  destination_code VARCHAR(32) NOT NULL,
  consignee_ref VARCHAR(24) NOT NULL,
  parcels INT NOT NULL,
  delivered_parcels INT NOT NULL DEFAULT 0,
  stop_status ENUM('PENDING', 'ARRIVED', 'DELIVERED', 'PARTIAL', 'FAILED') NOT NULL DEFAULT 'PENDING',
  failure_reason VARCHAR(32) NULL,
  arrived_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  UNIQUE KEY uq_stop_seq (trip_id, seq),
  CONSTRAINT fk_stop_trip FOREIGN KEY (trip_id) REFERENCES trips (id),
  CONSTRAINT fk_stop_destination FOREIGN KEY (destination_code) REFERENCES hubs (code),
  CONSTRAINT chk_stop_parcels CHECK (delivered_parcels <= parcels)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS fuel_logs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  vehicle_code VARCHAR(32) NOT NULL,
  driver_code VARCHAR(32) NOT NULL,
  odometer_km INT UNSIGNED NOT NULL,
  centilitres INT UNSIGNED NOT NULL,
  cost BIGINT NOT NULL,
  l_per_100km DECIMAL(5, 1) NULL,
  anomaly TINYINT(1) NOT NULL DEFAULT 0,
  logged_at DATETIME(3) NOT NULL,
  KEY idx_fuel_vehicle (vehicle_code, odometer_km),
  CONSTRAINT fk_fuel_vehicle FOREIGN KEY (vehicle_code) REFERENCES vehicles (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS maintenance_plans (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  vehicle_type ENUM('VAN', 'TRUCK', 'MOTORBIKE') NOT NULL,
  label VARCHAR(80) NOT NULL,
  every_km INT UNSIGNED NOT NULL,
  every_days SMALLINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS maintenance_records (
  id CHAR(36) NOT NULL PRIMARY KEY,
  vehicle_code VARCHAR(32) NOT NULL,
  plan_code VARCHAR(32) NOT NULL,
  odometer_km INT UNSIGNED NOT NULL,
  service_date DATE NOT NULL,
  cost BIGINT NOT NULL,
  recorded_by VARCHAR(64) NOT NULL,
  KEY idx_maint_vehicle (vehicle_code, plan_code, service_date),
  CONSTRAINT fk_maint_vehicle FOREIGN KEY (vehicle_code) REFERENCES vehicles (code),
  CONSTRAINT fk_maint_plan FOREIGN KEY (plan_code) REFERENCES maintenance_plans (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
