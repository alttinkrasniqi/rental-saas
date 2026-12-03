-- Mileage-based service reminders (2.X.5).
-- A service is flagged when vehicles.mileage reaches last_service_km + service_interval_km.
alter table vehicles
  add column if not exists service_interval_km integer,
  add column if not exists last_service_km integer;
