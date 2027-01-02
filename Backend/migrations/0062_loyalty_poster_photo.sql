-- Optional photo shown on loyalty posters (QR scan point studio).
-- Additive and data-preserving: businesses without a photo keep the current
-- text-and-logo poster layouts. Raster formats only (no SVG for security).

CREATE TABLE IF NOT EXISTS loyalty_poster_photos (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL,
  image_data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
