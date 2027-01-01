-- Platform/account operator switch for the QR loyalty card.
-- Additive and data-preserving: existing businesses keep loyalty enabled by
-- default so live QR codes and cards continue working after deployment.

ALTER TABLE businesses ADD COLUMN loyalty_enabled INTEGER NOT NULL DEFAULT 1;

INSERT INTO platform_settings (key, value, updated_at)
SELECT 'loyalty_enabled', '1', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE NOT EXISTS (SELECT 1 FROM platform_settings WHERE key = 'loyalty_enabled');
