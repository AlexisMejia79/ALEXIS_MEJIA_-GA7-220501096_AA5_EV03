CREATE TABLE IF NOT EXISTS tenants (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO tenants (id, name) VALUES (1, 'Comercio inicial');

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS tenant_id BIGINT UNSIGNED NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS supplier_id BIGINT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS cost DECIMAL(12, 2) NULL,
  ADD COLUMN IF NOT EXISTS image_url VARCHAR(2048) NULL,
  ADD COLUMN IF NOT EXISTS image_attribution VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS sync_id CHAR(36) NULL,
  ADD COLUMN IF NOT EXISTS version INT UNSIGNED NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS deleted_at DATETIME NULL,
  ADD INDEX IF NOT EXISTS idx_products_tenant_name (tenant_id, name),
  ADD UNIQUE INDEX IF NOT EXISTS uq_products_tenant_sync (tenant_id, sync_id);

UPDATE products SET sync_id = UUID() WHERE sync_id IS NULL;

ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS tenant_id BIGINT UNSIGNED NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS user_id BIGINT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS customer_id BIGINT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS sync_id CHAR(36) NULL,
  ADD COLUMN IF NOT EXISTS version INT UNSIGNED NOT NULL DEFAULT 1,
  ADD INDEX IF NOT EXISTS idx_sales_tenant_created (tenant_id, created_at),
  ADD INDEX IF NOT EXISTS idx_sales_tenant_seller_created (tenant_id, user_id, created_at),
  ADD UNIQUE INDEX IF NOT EXISTS uq_sales_tenant_sync (tenant_id, sync_id);

UPDATE sales SET sync_id = UUID() WHERE sync_id IS NULL;

ALTER TABLE sale_items
  ADD COLUMN IF NOT EXISTS unit_cost DECIMAL(12, 2) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS product_name VARCHAR(100) NULL;

UPDATE sale_items si
JOIN products p ON p.id = si.product_id
SET si.product_name = p.name
WHERE si.product_name IS NULL;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  email VARCHAR(254) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'seller') NOT NULL DEFAULT 'seller',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  token_version INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE INDEX uq_users_email (email),
  INDEX idx_users_tenant_role (tenant_id, role),
  CONSTRAINT fk_users_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenants (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS refresh_sessions (
  id CHAR(36) NOT NULL,
  tenant_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE INDEX uq_refresh_sessions_hash (token_hash),
  INDEX idx_refresh_sessions_user (tenant_id, user_id, expires_at),
  CONSTRAINT fk_refresh_sessions_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS suppliers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  sync_id CHAR(36) NOT NULL,
  name VARCHAR(120) NOT NULL,
  contact_name VARCHAR(100) NULL,
  email VARCHAR(254) NULL,
  phone VARCHAR(30) NULL,
  tax_id VARCHAR(40) NULL,
  address VARCHAR(255) NULL,
  notes VARCHAR(500) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  deleted_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE INDEX uq_suppliers_tenant_sync (tenant_id, sync_id),
  INDEX idx_suppliers_tenant_name (tenant_id, name),
  CONSTRAINT fk_suppliers_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenants (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  sync_id CHAR(36) NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NULL,
  phone VARCHAR(30) NULL,
  address VARCHAR(255) NULL,
  notes VARCHAR(500) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  deleted_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE INDEX uq_customers_tenant_sync (tenant_id, sync_id),
  INDEX idx_customers_tenant_name (tenant_id, name),
  CONSTRAINT fk_customers_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenants (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_movements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  quantity_change INT NOT NULL,
  movement_type ENUM('restock', 'sale', 'return', 'damage', 'adjustment') NOT NULL,
  unit_cost DECIMAL(12, 2) NULL,
  reference_type VARCHAR(30) NULL,
  reference_id BIGINT UNSIGNED NULL,
  notes VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_movements_tenant_created (tenant_id, created_at),
  INDEX idx_movements_tenant_product (tenant_id, product_id, created_at),
  INDEX idx_movements_reference (reference_type, reference_id, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO inventory_movements (
  tenant_id, product_id, user_id, quantity_change, movement_type,
  reference_type, reference_id, notes, created_at
)
SELECT s.tenant_id, si.product_id, s.user_id, -si.quantity, 'sale',
       'sale', s.id, 'Venta registrada antes de activar el historial de inventario.', s.created_at
FROM sales s
JOIN sale_items si ON si.sale_id = s.id
WHERE NOT EXISTS (
  SELECT 1
  FROM inventory_movements movement
  WHERE movement.reference_type = 'sale'
    AND movement.reference_id = s.id
    AND movement.product_id = si.product_id
);

CREATE TABLE IF NOT EXISTS sync_changes (
  sequence_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  entity_type VARCHAR(30) NOT NULL,
  entity_id CHAR(36) NOT NULL,
  operation ENUM('upsert', 'delete') NOT NULL,
  entity_version INT UNSIGNED NOT NULL,
  payload LONGTEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (sequence_id),
  INDEX idx_sync_changes_tenant_sequence (tenant_id, sequence_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_operations (
  tenant_id BIGINT UNSIGNED NOT NULL,
  idempotency_key CHAR(36) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_json LONGTEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, idempotency_key),
  INDEX idx_sync_operations_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tenant_settings (
  tenant_id BIGINT UNSIGNED NOT NULL,
  setting_key VARCHAR(60) NOT NULL,
  setting_value LONGTEXT NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, setting_key),
  CONSTRAINT fk_settings_tenant FOREIGN KEY (tenant_id)
    REFERENCES tenants (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
