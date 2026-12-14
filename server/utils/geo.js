const EARTH_RADIUS_METERS = 6371000;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Compute Haversine distance in metres between two coordinates.
 */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

/**
 * Format distance cleanly for mobile display (e.g. "420 m" or "1.8 km").
 */
export function formatDistance(meters) {
  if (!Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

/**
 * Compute ETA in whole minutes (minimum 1 min) from distance in metres and speed in km/h.
 */
export function computeEtaMinutes(meters, speedKmh = 25) {
  const km = meters / 1000;
  const safeSpeed = speedKmh > 0 ? speedKmh : 25;
  const minutes = (km / safeSpeed) * 60;
  return Math.max(1, Math.ceil(minutes));
}
