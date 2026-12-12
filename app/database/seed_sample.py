from pathlib import Path
from sqlalchemy import create_engine, text

SAMPLE_DB_PATH = Path("storages/analytics_sample.db")


def ensure_sample_database(db_path: Path = SAMPLE_DB_PATH) -> Path:
    """Create and seed the local sample analytics SQLite database if missing."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    if db_path.exists() and db_path.stat().st_size > 0:
        return db_path

    engine = create_engine(f"sqlite:///{db_path.resolve().as_posix()}")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS customers (
                    customer_id INTEGER PRIMARY KEY,
                    name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    segment TEXT NOT NULL,
                    region TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS products (
                    product_id INTEGER PRIMARY KEY,
                    sku TEXT NOT NULL UNIQUE,
                    name TEXT NOT NULL,
                    category TEXT NOT NULL,
                    unit_price REAL NOT NULL,
                    unit_cost REAL NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS orders (
                    order_id INTEGER PRIMARY KEY,
                    customer_id INTEGER NOT NULL,
                    order_date TEXT NOT NULL,
                    status TEXT NOT NULL,
                    discount_amount REAL NOT NULL DEFAULT 0.0,
                    FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS order_items (
                    order_item_id INTEGER PRIMARY KEY,
                    order_id INTEGER NOT NULL,
                    product_id INTEGER NOT NULL,
                    quantity INTEGER NOT NULL,
                    unit_price REAL NOT NULL,
                    FOREIGN KEY (order_id) REFERENCES orders(order_id),
                    FOREIGN KEY (product_id) REFERENCES products(product_id)
                )
                """
            )
        )

        customers = [
            (1, "Acme Corp", "ops@acmecorp.example", "Enterprise", "North America", "2025-01-12"),
            (2, "Northstar Labs", "billing@northstar.example", "Mid-Market", "North America", "2025-02-03"),
            (3, "Veloce Retail", "finance@veloce.example", "Enterprise", "Europe", "2025-02-19"),
            (4, "Kite & Co", "team@kiteco.example", "SMB", "Europe", "2025-03-08"),
            (5, "Solstice Health", "ap@solstice.example", "Enterprise", "North America", "2025-03-22"),
            (6, "Indigo Freight", "accounts@indigofreight.example", "Mid-Market", "APAC", "2025-04-11"),
            (7, "Boreal Energy", "finance@boreal.example", "Enterprise", "Europe", "2025-05-05"),
            (8, "PixelCraft Studio", "hello@pixelcraft.example", "SMB", "APAC", "2025-05-27"),
            (9, "Harbor Logistics", "billing@harborlog.example", "Mid-Market", "North America", "2025-06-14"),
            (10, "Cobalt Media", "ops@cobaltmedia.example", "SMB", "Europe", "2025-07-09"),
            (11, "Zenith Biotech", "procurement@zenithbio.example", "Enterprise", "APAC", "2025-08-02"),
            (12, "Summit Outfitters", "orders@summitout.example", "Mid-Market", "North America", "2025-09-18"),
        ]
        conn.execute(
            text(
                """
                INSERT INTO customers (customer_id, name, email, segment, region, created_at)
                VALUES (:id, :name, :email, :segment, :region, :created_at)
                """
            ),
            [
                {
                    "id": c[0],
                    "name": c[1],
                    "email": c[2],
                    "segment": c[3],
                    "region": c[4],
                    "created_at": c[5],
                }
                for c in customers
            ],
        )

        products = [
            (1, "CLD-PRO", "Cloud Analytics Pro", "Software", 499.0, 95.0),
            (2, "CLD-ENT", "Cloud Analytics Enterprise", "Software", 1499.0, 260.0),
            (3, "ETL-CON", "Data Pipeline Connector", "Software", 299.0, 55.0),
            (4, "SEC-AUD", "Compliance Audit Pack", "Security", 650.0, 140.0),
            (5, "SEC-SSO", "Enterprise SSO Add-on", "Security", 350.0, 60.0),
            (6, "SUP-247", "24/7 Priority Support", "Services", 800.0, 320.0),
            (7, "TRN-WRK", "Team Onboarding Workshop", "Services", 1200.0, 480.0),
            (8, "API-10M", "High-Volume API Pack", "Infrastructure", 450.0, 130.0),
            (9, "STR-1TB", "Managed Warehouse 1TB", "Infrastructure", 220.0, 75.0),
            (10, "BI-DASH", "Executive BI Templates", "Software", 180.0, 25.0),
        ]
        conn.execute(
            text(
                """
                INSERT INTO products (product_id, sku, name, category, unit_price, unit_cost)
                VALUES (:id, :sku, :name, :category, :price, :cost)
                """
            ),
            [
                {
                    "id": p[0],
                    "sku": p[1],
                    "name": p[2],
                    "category": p[3],
                    "price": p[4],
                    "cost": p[5],
                }
                for p in products
            ],
        )

        orders = [
            (1001, 1, "2026-01-06", "completed", 100.0),
            (1002, 2, "2026-01-14", "completed", 0.0),
            (1003, 3, "2026-01-21", "completed", 150.0),
            (1004, 4, "2026-01-28", "cancelled", 0.0),
            (1005, 5, "2026-02-04", "completed", 200.0),
            (1006, 6, "2026-02-11", "completed", 0.0),
            (1007, 1, "2026-02-18", "completed", 0.0),
            (1008, 7, "2026-02-25", "completed", 100.0),
            (1009, 8, "2026-03-03", "completed", 0.0),
            (1010, 3, "2026-03-10", "completed", 120.0),
            (1011, 9, "2026-03-17", "refunded", 0.0),
            (1012, 11, "2026-03-24", "completed", 250.0),
            (1013, 2, "2026-04-05", "completed", 0.0),
            (1014, 5, "2026-04-12", "completed", 150.0),
            (1015, 10, "2026-04-19", "completed", 0.0),
            (1016, 12, "2026-04-26", "completed", 50.0),
            (1017, 1, "2026-05-04", "completed", 300.0),
            (1018, 6, "2026-05-11", "completed", 0.0),
            (1019, 7, "2026-05-19", "completed", 100.0),
            (1020, 11, "2026-05-27", "completed", 200.0),
            (1021, 3, "2026-06-03", "completed", 0.0),
            (1022, 4, "2026-06-11", "completed", 0.0),
            (1023, 9, "2026-06-18", "completed", 75.0),
            (1024, 12, "2026-06-25", "completed", 0.0),
            (1025, 1, "2026-07-07", "completed", 150.0),
            (1026, 5, "2026-07-15", "completed", 250.0),
            (1027, 8, "2026-07-22", "cancelled", 0.0),
            (1028, 11, "2026-07-29", "completed", 100.0),
            (1029, 2, "2026-08-06", "completed", 50.0),
            (1030, 7, "2026-08-14", "completed", 200.0),
            (1031, 6, "2026-08-21", "completed", 0.0),
            (1032, 10, "2026-08-28", "completed", 0.0),
        ]
        conn.execute(
            text(
                """
                INSERT INTO orders (order_id, customer_id, order_date, status, discount_amount)
                VALUES (:id, :customer_id, :order_date, :status, :discount)
                """
            ),
            [
                {
                    "id": o[0],
                    "customer_id": o[1],
                    "order_date": o[2],
                    "status": o[3],
                    "discount": o[4],
                }
                for o in orders
            ],
        )

        price_map = {p[0]: p[4] for p in products}
        raw_items = [
            (1001, 2, 2), (1001, 4, 1), (1001, 6, 1),
            (1002, 1, 2), (1002, 3, 2),
            (1003, 2, 1), (1003, 5, 2), (1003, 9, 3),
            (1004, 10, 2),
            (1005, 2, 2), (1005, 7, 1), (1005, 8, 2),
            (1006, 1, 3), (1006, 9, 4),
            (1007, 4, 2), (1007, 8, 3),
            (1008, 2, 3), (1008, 6, 1),
            (1009, 1, 1), (1009, 10, 2),
            (1010, 2, 2), (1010, 3, 3),
            (1011, 1, 1),
            (1012, 2, 3), (1012, 4, 2), (1012, 7, 1),
            (1013, 1, 2), (1013, 5, 1), (1013, 9, 2),
            (1014, 2, 2), (1014, 6, 2),
            (1015, 3, 2), (1015, 10, 3),
            (1016, 1, 2), (1016, 8, 2),
            (1017, 2, 4), (1017, 4, 2), (1017, 6, 1),
            (1018, 1, 2), (1018, 3, 2), (1018, 9, 3),
            (1019, 2, 2), (1019, 5, 2),
            (1020, 2, 3), (1020, 4, 1), (1020, 8, 2),
            (1021, 1, 3), (1021, 7, 1),
            (1022, 10, 4), (1022, 3, 1),
            (1023, 1, 2), (1023, 5, 2), (1023, 9, 2),
            (1024, 1, 2), (1024, 8, 1),
            (1025, 2, 3), (1025, 6, 2),
            (1026, 2, 3), (1026, 4, 2), (1026, 7, 1),
            (1027, 1, 1),
            (1028, 2, 2), (1028, 8, 4), (1028, 9, 5),
            (1029, 1, 3), (1029, 3, 2), (1029, 10, 2),
            (1030, 2, 4), (1030, 4, 2),
            (1031, 1, 2), (1031, 5, 2), (1031, 8, 2),
            (1032, 3, 3), (1032, 10, 2),
        ]
        conn.execute(
            text(
                """
                INSERT INTO order_items (order_item_id, order_id, product_id, quantity, unit_price)
                VALUES (:id, :order_id, :product_id, :qty, :price)
                """
            ),
            [
                {
                    "id": idx,
                    "order_id": order_id,
                    "product_id": product_id,
                    "qty": qty,
                    "price": price_map[product_id],
                }
                for idx, (order_id, product_id, qty) in enumerate(raw_items, start=1)
            ],
        )

    engine.dispose()
    return db_path
