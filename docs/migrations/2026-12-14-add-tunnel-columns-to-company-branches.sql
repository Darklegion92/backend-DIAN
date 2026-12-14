ALTER TABLE company_branches
  ADD COLUMN connection_mode ENUM('HTTP', 'TUNNEL') NOT NULL DEFAULT 'HTTP' AFTER company_code,
  ADD COLUMN tunnel_token_hash VARCHAR(64) NULL AFTER connection_mode,
  ADD COLUMN tunnel_connected_at DATETIME NULL AFTER tunnel_token_hash,
  ADD INDEX idx_company_branches_tunnel_token (tunnel_token_hash);
