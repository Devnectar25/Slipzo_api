# Dynamic multi-business architecture: business categories, shop types and products

Status: **approved 08 Dec 2026, being built.** Decisions: Hotel / Restaurant goes under POS; migrated products start as dedicated to their old shop type (identical catalogs; the admin marks items common later); product groups are admin-managed in this project.

## 1. Goal in one paragraph

Billqt serves three main **business categories**: Token-Based, Inventory and POS. Each category contains any number of **shop types** (Tea Shop, Cafe, Kirana, Clothing…), and the admin creates them without code changes. Products are stored once and are either **dedicated** (shown only for the shop types they are assigned to) or **common** (shown for every shop type in their category). When a shop type is selected, its dedicated products come first and its category's common products after, in an order the admin controls.

---

## 2. What exists today (analysis of the current project)

### 2.1 Stack and conventions

| Area | Today |
|---|---|
| API | Express, ES modules, models in `src/models/*` with `query / queryOne / insert` (`?` placeholders, converted for Postgres) |
| Database | Postgres on Supabase in production, SQLite for local fallback (`DATABASE_PATH`) |
| Schema changes | No migration files and no `schema_migrations` table. Tables are created and altered at start-up in `src/config/database.js` (`ensureInventorySchema()` with one `step()` per change, plus a SQLite list) |
| IDs | `TEXT` primary keys (UUIDs, or readable slugs such as `kirana_015_tata-sampann-urad-dal-1kg`) |
| Files | Supabase Storage, one bucket per shop type (`small_business`, `kirana_store`, …) |

### 2.2 Tables involved (live counts, read-only check on 08 Dec 2026)

| Table | Rows | What it is |
|---|---|---|
| `shops` | 152 | One per owner. `business_type TEXT`: `small_business` 82, `kirana_grocery` 38, `clothing_garments` 20, `hotel_food` 12 |
| `small_business` | 64 | Ready-made products for cafe / tea / snack shops |
| `kirana_store` | 89 | Ready-made products for kirana / grocery (has extra `brand`, `unit`, `status`) |
| `clothing_garments` | 28 | Ready-made products for clothing shops |
| `hotel_food` | 24 | Ready-made products for hotels / restaurants |
| `menu_items` | 55 | 13 shop-made items (`user_id` set) + 42 old global rows (`user_id IS NULL`) |
| `user_menu_items` | 383 | A shop's own menu: `(user_id, menu_item_id, custom_price, is_active, barcode_active)`. `menu_item_id` points at a row in **any** of the five tables above (no foreign key) |
| `saved_bills` / `print_bills` + item tables | – | Bill lines keep a **copy** of name, rate, quantity, unit, GST. They have no foreign key to products, so changing the catalog never changes old bills |
| `stock_movements`, `restaurant_tables`, `khata_*` | – | Features that depend on the shop's type |

### 2.3 How the shop type is used today (all hard-coded)

* **Backend.**
  * `models/Catalog.js` maps `business_type` to a table name with a `switch`.
  * `models/UserMenuItem.js` `LEFT JOIN`s all five product tables to find a menu item.
  * `models/Inventory.js` uses `isInventoryType()` (kirana, clothing).
  * `models/AdminCatalog.js` has a fixed `CATALOG_TYPES` map.
  * `authController`, `shopController` and `menuController` validate `business_type` against fixed lists.
* **Frontend.**
  * The sign-up options are in `Auth.jsx`, and the same list is in `ChangeCategoryModal.jsx`.
  * Shop features are decided in `lib/utils.js`: `isInventoryShop`, `hasKhataBook`, and table billing for hotels.
  * Menu groups ("Tea & Coffee", "South Indian") come from `lib/productGroups.js`.
  * Other places with the same lists: `Menu.jsx`, `Bill.jsx`, `AddYourItemsModal.jsx`, the admin tabs in `AdminMenuManagement.jsx`, and the type names in `locales/*.json`.

### 2.4 Findings that shape the design

1. **42 IDs exist twice.** The 42 global `menu_items` rows have exactly the same ids as 42 `kirana_store` rows, and **101 shop menu rows** point at those ids. Today the `COALESCE` in `UserMenuItem` silently picks one. The migration must merge each pair into one product, and keeping the id keeps those 101 menu rows working.
2. **`user_menu_items` has no orphans.** Every `menu_item_id` exists in one of the five tables, so a full backfill can keep every shop's menu intact.
3. **The product tables have drifted apart.** `kirana_store` has `brand / unit / status`, and the others have `user_id / is_available`. One unified table can hold all of these.
4. **There is no POS category yet.** Today's four types fit two of the three main categories (see 6.1).
5. **Bills store copies, not references.** Reorganising the catalog cannot change past bills or reports.

---

## 3. Proposed architecture

### 3.1 Design choices

| Choice | Decision | Why |
|---|---|---|
| Product storage | **One `catalog_products` table** for every category and shop type | Products are stored once and assigned many times. No new table is needed per new shop type, which is what makes "no code change" possible |
| Dedicated vs common | `catalog_products.scope` is `'dedicated'` or `'common'` | It is a property of the product. A common product needs no assignment rows, so it shows automatically for new shop types |
| Shop type ↔ product | `product_shop_type_assignments` (many-to-many) with its own `sort_order` | One product can be dedicated to several shop types, ordered per shop type |
| No cross-category leaks | Composite foreign keys that carry `business_category_id` | The **database** refuses an assignment between a product and a shop type of different categories, so no application check is needed |
| Shop behaviour (stock, tables, khata, token…) | Feature columns on `shop_types`, with defaults on `business_categories` | New shop types get the right screens with no code. The app reads features instead of checking type names |
| Deleting | Soft delete (`is_active`, `deleted_at`) and `ON DELETE RESTRICT` where history exists | Shops, menus and stock keep pointing at valid rows |
| Shop-made items | Stay in `menu_items` (where `user_id` is set) | Out of scope. They are private to one shop and already work |

### 3.2 ER diagram

```mermaid
erDiagram
    business_categories ||--o{ shop_types : "has"
    business_categories ||--o{ catalog_products : "owns"
    business_categories ||--o{ product_groups : "has"
    shop_types ||--o{ product_shop_type_assignments : "shows"
    catalog_products ||--o{ product_shop_type_assignments : "assigned to"
    catalog_products ||--o{ product_images : "has"
    product_groups |o--o{ catalog_products : "groups"
    shop_types ||--o{ shops : "chosen by"
    shops }o--|| users : "owned by"
    users ||--o{ user_menu_items : "menu"
    catalog_products ||--o{ user_menu_items : "added to a menu"

    business_categories {
        text id PK
        text code UK "token_based | inventory | pos"
        text name
        jsonb name_i18n
        text icon
        int sort_order
        bool is_active
        bool default_has_inventory
        bool default_has_tables
        bool default_has_khata
        bool default_has_token
    }
    shop_types {
        text id PK
        text business_category_id FK
        text code UK "tea_shop, kirana_grocery…"
        text name
        jsonb name_i18n
        text description
        text icon
        text image_url
        int sort_order
        bool is_active
        bool show_at_signup
        bool has_inventory
        bool has_tables
        bool has_khata
        bool has_token
        timestamptz deleted_at
    }
    catalog_products {
        text id PK
        text business_category_id FK
        text scope "dedicated | common"
        text product_group_id FK
        text name
        jsonb name_i18n
        text description
        text brand
        numeric price
        text unit
        numeric gst_rate
        text barcode
        text barcode_type
        bool barcode_active
        text image_url "primary picture"
        int sort_order "order among common products"
        bool is_active
        timestamptz deleted_at
        text legacy_table
    }
    product_shop_type_assignments {
        text product_id PK,FK
        text shop_type_id PK,FK
        text business_category_id FK
        int sort_order
        bool is_featured
    }
    product_groups {
        text id PK
        text business_category_id FK
        text name
        jsonb name_i18n
        text icon
        int sort_order
        bool is_active
    }
    product_images {
        text id PK
        text product_id FK
        text url
        int sort_order
        bool is_primary
    }
```

### 3.3 Tables, column by column

#### `business_categories`: the 3 main categories

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `code` | TEXT UNIQUE NOT NULL | Stable key used by code and URLs: `token_based`, `inventory`, `pos`. Never shown to users |
| `name` | TEXT NOT NULL | "Token-Based Management" |
| `name_i18n` | JSONB | `{"hi": "…", "mr": "…"}`. Replaces the type names hard-coded in `locales/*.json` |
| `description`, `icon` | TEXT | Icon is an emoji or a lucide icon name |
| `sort_order` | INT DEFAULT 0 | Order on the sign-up screen and the admin screens |
| `is_active` | BOOL DEFAULT TRUE | Hide a whole category |
| `default_has_inventory`, `default_has_tables`, `default_has_khata`, `default_has_token` | BOOL | Pre-filled into a **new** shop type of this category. They do not apply at run time |
| `created_at`, `updated_at` | TIMESTAMPTZ | |

#### `shop_types`: what a shop picks at sign-up (Tea Shop, Kirana…)

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `business_category_id` | TEXT NOT NULL FK → `business_categories.id` ON DELETE RESTRICT | Its main category |
| `code` | TEXT UNIQUE NOT NULL | Slug (`tea_shop`). The four existing types keep their codes (`small_business`, `kirana_grocery`, `clothing_garments`, `hotel_food`), so `shops.business_type` stays valid |
| `name`, `name_i18n`, `description` | | Shown at sign-up and in the admin screens |
| `icon`, `image_url` | TEXT | Image in a Supabase bucket `catalog`, path `shop-types/<id>.webp` |
| `sort_order` | INT | |
| `is_active` | BOOL DEFAULT TRUE | Inactive types disappear from sign-up and the catalog. Shops already using one keep working |
| `show_at_signup` | BOOL DEFAULT TRUE | Lets a type be set up before it is offered |
| `has_inventory` | BOOL | Stock tracking, stock checks on bills, the supplies page |
| `has_tables` | BOOL | Restaurant tables and table billing |
| `has_khata` | BOOL | Khata (monthly credit customers) |
| `has_token` | BOOL | Token / order numbers (Token-Based category) |
| `deleted_at` | TIMESTAMPTZ NULL | Soft delete (see 7) |
| UNIQUE (`id`, `business_category_id`) | | Target of the composite foreign key in assignments |

#### `catalog_products`: every ready-made product, stored once

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | **Legacy ids are kept** during migration, so `user_menu_items.menu_item_id` keeps working unchanged |
| `business_category_id` | TEXT NOT NULL FK → `business_categories.id` ON DELETE RESTRICT | Owner category. A product never appears in another category |
| `scope` | TEXT NOT NULL CHECK (`scope IN ('dedicated','common')`) | `common` appears for every shop type of the category. `dedicated` appears only where assigned |
| `product_group_id` | TEXT NULL FK → `product_groups.id` ON DELETE SET NULL | Menu group ("Tea & Coffee") |
| `name`, `name_i18n`, `description`, `brand` | | |
| `price` | NUMERIC(10,2) NOT NULL DEFAULT 0 | Suggested price. A shop's own price stays in `user_menu_items.custom_price` |
| `unit` | TEXT NULL | `kg`, `litre`… for loose items (from `kirana_store.unit`) |
| `gst_rate` | NUMERIC(5,2) NULL | |
| `barcode`, `barcode_type`, `barcode_active` | | As today |
| `image_url` | TEXT | Primary picture, kept on the row so list queries need no join |
| `sort_order` | INT DEFAULT 0 | Order inside the **common** section |
| `is_active` | BOOL DEFAULT TRUE | Hidden from the catalog. Shops that already added it keep it |
| `deleted_at` | TIMESTAMPTZ NULL | Soft delete |
| `legacy_table` | TEXT NULL | Which old table the row came from. Kept for audit and rollback |
| `created_at`, `updated_at` | TIMESTAMPTZ | |
| UNIQUE (`id`, `business_category_id`) | | Target of the composite foreign key in assignments |

#### `product_shop_type_assignments`: dedicated products per shop type

| Column | Type | Notes |
|---|---|---|
| `product_id` | TEXT NOT NULL | |
| `shop_type_id` | TEXT NOT NULL | |
| `business_category_id` | TEXT NOT NULL | Copied from both sides; it exists so the two composite foreign keys below can be enforced |
| `sort_order` | INT DEFAULT 0 | Order inside this shop type's **dedicated** section |
| `is_featured` | BOOL DEFAULT FALSE | Optional badge or pin to the top |
| `created_at` | TIMESTAMPTZ | |
| **PK** (`shop_type_id`, `product_id`) | | No duplicate assignment |
| **FK** (`product_id`, `business_category_id`) → `catalog_products(id, business_category_id)` ON DELETE CASCADE | | Product must be in the same category… |
| **FK** (`shop_type_id`, `business_category_id`) → `shop_types(id, business_category_id)` ON DELETE CASCADE | | …as the shop type. Cross-category assignment is **impossible** |

A `common` product may also be assigned. That pins it into a shop type's dedicated section, for example to show Water Bottle at the top for Juice Shop. The retrieval query de-duplicates it (see 4).

#### `product_groups`: groups inside a category ("Tea & Coffee", "Snacks")

`id` PK, `business_category_id` FK, `name`, `name_i18n`, `icon`, `sort_order`, `is_active`, UNIQUE (`business_category_id`, LOWER(`name`)). This replaces both the free-text `category` column and the hard-coded `lib/productGroups.js`. *Optional in phase 1:* the existing `category` text can be copied into `catalog_products.category` first and normalised later.

#### `product_images`: extra pictures (optional)

`id` PK, `product_id` FK → `catalog_products` ON DELETE CASCADE, `url`, `sort_order`, `is_primary`. Use a partial UNIQUE index on (`product_id`) WHERE `is_primary`. `catalog_products.image_url` stays a copy of the primary picture so lists stay a single-table read. Skip this table until a gallery is actually needed.

#### Changes to existing tables (additive only)

| Table | Change |
|---|---|
| `shops` | `+ shop_type_id TEXT NULL FK → shop_types.id ON DELETE RESTRICT`. `business_type` stays and is kept equal to `shop_types.code` until every reader has moved over |
| `user_menu_items` | No change. `menu_item_id` keeps pointing at `catalog_products.id` (same ids) or at `menu_items.id` for shop-made items. A real FK is impossible while it may point at two tables; integrity is guaranteed by the backfill and by "never hard-delete a product a menu uses" |
| `schema_migrations` (new) | `version TEXT PK, applied_at TIMESTAMPTZ`. Lets the start-up steps run **once each**, in order, as proper migrations (see 8) |

### 3.4 Indexes and constraints

```sql
-- look-ups used on every catalog screen
CREATE INDEX idx_shop_types_category      ON shop_types (business_category_id, sort_order) WHERE deleted_at IS NULL;
CREATE INDEX idx_products_common          ON catalog_products (business_category_id, sort_order)
       WHERE scope = 'common' AND is_active AND deleted_at IS NULL;
CREATE INDEX idx_products_category_active ON catalog_products (business_category_id, is_active) WHERE deleted_at IS NULL;
CREATE INDEX idx_assign_shop_type_order   ON product_shop_type_assignments (shop_type_id, sort_order);
CREATE INDEX idx_assign_product           ON product_shop_type_assignments (product_id);  -- "which shop types use this product"
CREATE INDEX idx_shops_shop_type          ON shops (shop_type_id);

-- integrity
CREATE UNIQUE INDEX uq_product_name_per_category ON catalog_products (business_category_id, LOWER(TRIM(name)))
       WHERE deleted_at IS NULL;                                   -- no two "Masala Tea" in Token-Based
CREATE UNIQUE INDEX uq_product_barcode ON catalog_products (barcode)
       WHERE barcode IS NOT NULL AND barcode <> '' AND deleted_at IS NULL;
ALTER TABLE catalog_products ADD CONSTRAINT chk_price CHECK (price >= 0);

-- search over a large catalog (Postgres)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX idx_products_name_trgm ON catalog_products USING gin (LOWER(name) gin_trgm_ops);
```

SQLite (local fallback) supports everything above except `pg_trgm` and JSONB. There it uses `TEXT` holding JSON, and search falls back to `LIKE`.

---

## 4. Product retrieval: dedicated first, then common

### 4.1 Rules

For a selected shop type `S` in category `C`:

1. **Section 1 (dedicated):** active products assigned to `S`, ordered by `assignment.sort_order`, then name.
2. **Section 2 (common):** active `scope = 'common'` products of `C` that are **not already in section 1**, ordered by `product.sort_order`, then name.
3. Products and shop types that are inactive or soft-deleted never appear, and an inactive `S` returns nothing.
4. Products of other categories cannot appear, because section 1 is constrained by FK and section 2 filters on `C`.

### 4.2 Practical example

Data:

| Product | Category | Scope | Assigned to |
|---|---|---|---|
| Masala Tea | Token-Based | dedicated | Tea Shop (1), Cafe (5) |
| Ginger Tea | Token-Based | dedicated | Tea Shop (2) |
| Cold Coffee | Token-Based | dedicated | Cafe (1) |
| Mango Juice | Token-Based | dedicated | Juice Shop (1) |
| Water Bottle | Token-Based | common | Juice Shop (2), pinned |
| Cold Drink | Token-Based | common | – |
| Tata Salt 1 kg | Inventory | common | – |

Results:

* **Tea Shop:** Masala Tea, Ginger Tea │ Water Bottle, Cold Drink
* **Cafe:** Cold Coffee, Masala Tea │ Water Bottle, Cold Drink
* **Juice Shop:** Mango Juice, Water Bottle │ Cold Drink *(Water Bottle is pinned, so it appears once, in section 1)*
* **Tea Shop never sees** Mango Juice (dedicated elsewhere) or Tata Salt (another category).

### 4.3 SQL (Postgres)

```sql
-- :shop_type_id  the selected shop type
-- :search        '' or text, :limit / :offset for paging
WITH st AS (
    SELECT id, business_category_id
    FROM shop_types
    WHERE id = :shop_type_id AND is_active AND deleted_at IS NULL
),
dedicated AS (
    SELECT p.*, 1 AS section, a.sort_order AS section_order
    FROM st
    JOIN product_shop_type_assignments a ON a.shop_type_id = st.id
    JOIN catalog_products p ON p.id = a.product_id
    WHERE p.is_active AND p.deleted_at IS NULL
),
common AS (
    SELECT p.*, 2 AS section, p.sort_order AS section_order
    FROM st
    JOIN catalog_products p ON p.business_category_id = st.business_category_id
    WHERE p.scope = 'common' AND p.is_active AND p.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM dedicated d WHERE d.id = p.id)      -- no duplicates
)
SELECT *
FROM (SELECT * FROM dedicated UNION ALL SELECT * FROM common) x
WHERE (:search = '' OR LOWER(x.name) LIKE '%' || LOWER(:search) || '%')
ORDER BY x.section, x.section_order, LOWER(x.name)
LIMIT :limit OFFSET :offset;
```

The total for paging is the same query with `SELECT COUNT(*)`. The section boundary comes from the `section` column, so the frontend draws the "Tea Shop products" and "Other Token-Based products" headings without a second call.

**The catalog a shop sees** (with its own menu marked) is the query above plus:

```sql
LEFT JOIN user_menu_items umi ON umi.menu_item_id = x.id AND umi.user_id = :user_id
-- is_added = umi.id IS NOT NULL, the shop's price = COALESCE(umi.custom_price, x.price)
```

**A shop's own menu** (today `UserMenuItem` joins five tables) becomes:

```sql
SELECT umi.*, COALESCE(p.name, mi.name) AS name, COALESCE(p.image_url, mi.image_url) AS image_url, …
FROM user_menu_items umi
LEFT JOIN catalog_products p ON p.id = umi.menu_item_id
LEFT JOIN menu_items mi ON mi.id = umi.menu_item_id AND mi.user_id = umi.user_id   -- shop-made items
WHERE umi.user_id = :user_id;
```

**Admin: "where is this product shown?"**

```sql
SELECT st.name, a.sort_order FROM product_shop_type_assignments a
JOIN shop_types st ON st.id = a.shop_type_id WHERE a.product_id = :product_id ORDER BY st.sort_order;
```

### 4.4 Performance

* Both sections are index range scans: `idx_assign_shop_type_order` and `idx_products_common`.
* The cost grows with the size of **one** shop type's catalog, not the whole table. That is fine for thousands of shop types and hundreds of thousands of products.
* Shop types and categories change rarely, so they can be cached in the API for a few minutes and in the app (`getCachedData`), and invalidated when the admin saves.

---

## 5. Shop behaviour without hard-coded type names

The app currently asks "is this shop kirana?". It should ask "does this shop have inventory?".

`GET /api/shop` returns the shop with its type's features:

```json
{ "business_type": "tea_shop",
  "shop_type": { "id": "…", "code": "tea_shop", "name": "Tea Shop", "category": "token_based",
                 "features": { "inventory": false, "tables": false, "khata": true, "token": true } } }
```

Then:

* `isInventoryShop(shop)` becomes `shop.shop_type.features.inventory`.
* `hasKhataBook(shop)` becomes `features.khata`.
* Table billing uses `features.tables`.
* On the API, `isInventoryType(business_type)` becomes a check against the shop's `shop_types.has_inventory`.

**Fallback.** While a shop has no `shop_type_id` (only possible during the rollout), the current name-based helpers stay as the fallback, so nothing breaks.

---

## 6. Admin capabilities

| Action | Behaviour |
|---|---|
| Add shop type | Pick a category. The features are pre-filled from the category's defaults and can be edited. Name/i18n/icon/image, sort order, `show_at_signup` |
| Edit / reorder | Any field. Drag to reorder (`sort_order`) |
| Deactivate | `is_active = false`: gone from sign-up and the catalog, while existing shops keep working |
| Delete | Allowed only when **no shop uses it** (`ON DELETE RESTRICT` plus a friendly message showing how many shops). Otherwise only deactivate. Delete is a soft delete (`deleted_at`) |
| Add product | Choose category and scope. For `dedicated`, tick one or more shop types (all from the same category) |
| Assign / unassign | Per product (tick shop types) or per shop type (pick products), each with its own order |
| Product order | Dedicated order per shop type in `assignments.sort_order`. Common order in `catalog_products.sort_order` |
| Deactivate / delete product | As today in `AdminCatalog.remove`: if any shop's menu uses it, it is **hidden** (`is_active = false`), otherwise soft-deleted |

New API (all `adminCan('menu')`, implemented in `src/routes/catalogV2Routes.js`):

* `GET /api/admin/catalog-v2/status`, `GET /api/admin/catalog-v2/overview` (categories → shop types → groups, with counts)
* `POST/PUT /api/admin/catalog-v2/categories[/:id]`
* `POST/PUT/DELETE /api/admin/catalog-v2/shop-types[/:id]`
* `PUT /api/admin/catalog-v2/shop-types/:id/products` `{ product_ids }`, which sets the dedicated list and its order
* `POST/PUT/DELETE /api/admin/catalog-v2/groups[/:id]`
* `GET/POST/PUT/DELETE /api/admin/catalog-v2/products[/:id]` (`shop_type_ids` sets the assignments)

Public: `GET /api/shop-types?signup=1` (sign-up and "Change category") and `GET /api/shop-types/:code/groups`. Both answer `{ enabled: false }` while `CATALOG_V2` is off, and the app then keeps its built-in lists.

### 6.1 Mapping today's types (approved)

| Main category | Shop types created by the migration |
|---|---|
| Token-Based | `small_business` → "Cafe, Tea & Snacks" |
| Inventory | `kirana_grocery` → "Kirana / Grocery"; `clothing_garments` → "Cloth & Garments" |
| POS | `hotel_food` → "Hotel / Restaurant" |

Products are migrated as follows:

* Every product of today's four tables becomes **dedicated** to its old shop type. That gives exactly the same catalog each shop sees today.
* The admin can later mark items as **common**, for example packaged water or cold drinks.
* `shops.shop_type_id` is set from `shops.business_type` for all 152 shops.

---

## 7. Soft delete and history

* Bills already store copies of item names and prices, so the catalog can change freely.
* `catalog_products`: if a shop's menu references a product, only `is_active = false` is allowed. Otherwise `deleted_at` is set; nothing is hard-deleted.
* `shop_types`: `ON DELETE RESTRICT` from `shops`. Deactivate instead.
* `business_categories`: `ON DELETE RESTRICT` from shop types and products. In practice categories are only deactivated.

---

## 8. Migration plan (no data loss, no downtime)

Each phase is shippable on its own. Old readers keep working until the last phase.

| Phase | Work | Risk control |
|---|---|---|
| **0. Migrations** | Add `schema_migrations`. New steps in `database.js` run once, in order, inside a transaction (same style as today's `step()`s) | The existing start-up steps stay as they are |
| **1. Create** | Create the new tables and indexes. Add `shops.shop_type_id` | Additive only |
| **2. Seed and backfill** | Insert the 3 categories and 4 shop types (codes = today's `business_type`). Copy the four product tables into `catalog_products` **keeping ids** and setting `legacy_table`, and create one dedicated assignment per row to its old shop type. Merge the **42 duplicate ids** (`menu_items` global rows equal `kirana_store` rows) into one product. Set `shops.shop_type_id` | Idempotent (`ON CONFLICT DO NOTHING`). A check query confirms all 383 `user_menu_items` still resolve |
| **3. Read path** | `Catalog`, `UserMenuItem`, `Inventory` and `AdminCatalog` read the new tables. The old tables are no longer read | Behind one flag (`CATALOG_V2`) so it can be switched back instantly |
| **4. Frontend** | Sign-up and "Change category" load `/api/shop-types`. Features come from `shop.shop_type.features`. Menu groups come from `product_groups`. Admin screens for categories, shop types, products and assignments | Name-based fallback while `shop_type_id` is missing |
| **5. Retire** | After a quiet period: stop writing the old tables, rename them to `legacy_*`, and drop them later | Kept for rollback until then |

**Storage.** New images go to one public bucket `catalog/` (`products/<id>.webp`, `shop-types/<id>.webp`). Existing image URLs stay valid where they are.

---

## 9. Conflicts and risks with current functionality

| Risk | Mitigation |
|---|---|
| 42 duplicate ids (`menu_items` vs `kirana_store`), 101 menu rows use them | Merge into one `catalog_products` row with the same id (prefer the `kirana_store` data). Verify each menu row resolves after the backfill |
| `UserMenuItem` and `Catalog` join five tables | Replaced in phase 3. Keep the old SQL behind the flag until it is verified |
| Shop features keyed on type names in about 10 frontend files | Feature flags plus a fallback (section 5). Migrated file by file |
| `business_type` validated against fixed lists in `authController`, `shopController`, `menuController` | Validate against `shop_types` (`is_active`, `show_at_signup`) instead |
| Per-type storage buckets | Keep the old URLs. New uploads go to `catalog/` |
| Fresh SQLite databases currently fail in `initDatabase` (an existing bug: `bill_items` missing) | Fix while adding `schema_migrations`, so local setups and tests work |
| Product-group chips per type (`lib/productGroups.js`) | Seed `product_groups` from it, then read from the API |
| Token-Based "token" feature does not exist yet | `has_token` column reserved. The feature itself is separate work |

---

## 10. What is intentionally **not** included

* No per-shop-type price lists (a shop's own price stays in `user_menu_items`).
* No product variants or sizes (can be added later as `product_variants` without restructuring).
* No change to bills, reports, stock or khata tables.

## 11. Decisions (08 Dec 2026)

1. Hotel / Restaurant belongs to **POS**.
2. Migrated products start as **dedicated** to their old shop type, so every shop's catalog is identical to today. The admin marks products **common** afterwards.
3. `product_groups` is part of this project. It is seeded from `lib/productGroups.js` and managed by the admin.

## 12. Implementation notes (08 Dec 2026)

* **Switch.** The app reads the new tables only when `CATALOG_V2=1` **and** `npm run catalog:migrate` has applied migrations 001–004. Remove the variable to go back instantly.
* **Kept in step both ways.** Once the tables exist, edits made in the old admin catalog screen are copied to `catalog_products` (`mirrorLegacyProduct`). Edits made in the new screens to a migrated product are written back to its old table. Switching the flag off or on therefore never shows a stale catalog.
* **Same result as today.** Checked on a copy of the live data (152 shops): with the flag on, every shop's catalog (items, prices, order) and menu are identical to the old code. Old admin-list rows in `menu_items` still win in a shop's menu, as before.
* **Uniqueness** (product name once per main category, barcode once overall) is checked by the API rather than a unique index, because the old admin screen can still write to the old tables during the rollout.
* **Sort order.** Migrated products keep `sort_order = 0`, so today's order (newest day, then barcode) applies until the admin reorders a shop type.
