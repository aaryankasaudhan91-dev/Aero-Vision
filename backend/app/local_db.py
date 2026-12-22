"""
Local SQLite storage for alert signups, the email outbox and the last real API
responses. It holds no sample data: environmental values only come from Supabase.
"""

import sqlite3
import os
import json
from typing import List, Dict, Any, Optional

DB_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "aerovision.db")


def _add_column_if_not_exists(cur: sqlite3.Cursor, table: str, col_def: str):
    """Safely append column to SQLite table if not already present."""
    col_name = col_def.split()[0]
    cur.execute(f"PRAGMA table_info({table})")
    existing_cols = [row[1] for row in cur.fetchall()]
    if col_name not in existing_cols:
        cur.execute(f"ALTER TABLE {table} ADD COLUMN {col_def}")


def init_db():
    """Create all required tables in SQLite if they don't exist and run non-destructive schema migrations."""
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    cur.executescript("""
    CREATE TABLE IF NOT EXISTS cpcb_stations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        station_id TEXT UNIQUE NOT NULL,
        station_name TEXT NOT NULL,
        city TEXT NOT NULL,
        state TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        elevation_m REAL DEFAULT 0,
        station_type TEXT DEFAULT 'CAAQMS',
        is_active INTEGER DEFAULT 1,
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS cpcb_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        station_id TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        pm25 REAL,
        pm10 REAL,
        no2 REAL,
        so2 REAL,
        co REAL,
        o3 REAL,
        nh3 REAL,
        aqi INTEGER,
        aqi_category TEXT,
        prominent_pollutant TEXT,
        quality_flag INTEGER DEFAULT 1,
        created_at TEXT,
        UNIQUE(station_id, observed_at)
    );

    CREATE TABLE IF NOT EXISTS tropomi_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_type TEXT NOT NULL,
        observed_date TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        column_value REAL,
        column_unit TEXT DEFAULT 'mol/m2',
        tropospheric_column REAL,
        qa_value REAL DEFAULT 0.9,
        cloud_fraction REAL DEFAULT 0.1,
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS hcho_hotspots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        detection_method TEXT NOT NULL,
        hotspot_date TEXT NOT NULL,
        period_type TEXT NOT NULL,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        region_name TEXT,
        state TEXT,
        latitude REAL,
        longitude REAL,
        mean_hcho REAL,
        peak_hcho REAL,
        significance_z REAL,
        confidence_level REAL,
        fire_correlation REAL,
        season TEXT DEFAULT 'annual',
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS fire_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT DEFAULT 'VIIRS',
        detected_at TEXT NOT NULL,
        detected_date TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        frp REAL,
        brightness REAL,
        confidence INTEGER DEFAULT 80,
        satellite TEXT DEFAULT 'NOAA-20',
        daynight TEXT DEFAULT 'D',
        state TEXT,
        district TEXT,
        fire_type TEXT DEFAULT 'Crop Residue',
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS meteorological_data (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT DEFAULT 'ERA5',
        observed_date TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        temperature_2m REAL,
        relative_humidity REAL,
        wind_speed_10m REAL,
        wind_direction REAL,
        u_wind_10m REAL,
        v_wind_10m REAL,
        u_wind_850hpa REAL,
        v_wind_850hpa REAL,
        pbl_height REAL,
        surface_pressure REAL,
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS model_predictions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        prediction_date TEXT NOT NULL,
        model_name TEXT NOT NULL,
        target_variable TEXT DEFAULT 'aqi',
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        predicted_value REAL,
        predicted_aqi INTEGER,
        aqi_category TEXT,
        confidence_lower REAL,
        confidence_upper REAL,
        state TEXT,
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS aqi_maps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        map_type TEXT NOT NULL,
        map_date TEXT NOT NULL,
        region_type TEXT DEFAULT 'india',
        region_name TEXT,
        grid_resolution REAL DEFAULT 0.1,
        geojson_url TEXT,
        raster_url TEXT,
        mean_aqi REAL,
        max_aqi REAL,
        dominant_pollutant TEXT DEFAULT 'PM2.5',
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS model_metadata (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_name TEXT UNIQUE NOT NULL,
        model_type TEXT NOT NULL,
        target_variable TEXT NOT NULL,
        version TEXT DEFAULT '1.0.0',
        features TEXT,
        rmse REAL,
        mae REAL,
        r_squared REAL,
        training_samples INTEGER,
        trained_at TEXT,
        is_active INTEGER DEFAULT 1,
        artifacts_path TEXT
    );

    CREATE TABLE IF NOT EXISTS fire_hcho_correlations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        analysis_date TEXT NOT NULL,
        region_name TEXT NOT NULL,
        state TEXT,
        correlation_coefficient REAL,
        p_value REAL,
        lag_days INTEGER DEFAULT 0,
        fire_count INTEGER DEFAULT 0,
        mean_hcho REAL,
        period_start TEXT,
        period_end TEXT,
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS transport_analysis (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        analysis_date TEXT NOT NULL,
        source_region TEXT NOT NULL,
        receptor_region TEXT,
        transport_probability REAL,
        trajectory_path TEXT,
        estimated_travel_hours REAL,
        pollutant_dispersion_index REAL,
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS ai_insights (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        insight_type TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        detailed_text TEXT,
        region TEXT,
        state TEXT,
        period_start TEXT,
        period_end TEXT,
        severity TEXT DEFAULT 'warning',
        metrics TEXT,
        created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_type TEXT NOT NULL,
        title TEXT NOT NULL,
        abstract TEXT,
        content TEXT,
        pdf_path TEXT,
        generated_at TEXT,
        status TEXT DEFAULT 'completed'
    );

    CREATE TABLE IF NOT EXISTS alert_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        region TEXT NOT NULL,
        threshold TEXT NOT NULL,
        subscribed_at TEXT NOT NULL,
        is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS email_dispatches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subscription_id INTEGER,
        recipient TEXT NOT NULL,
        recipient_type TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_html TEXT,
        dispatched_at TEXT NOT NULL,
        status TEXT DEFAULT 'SENT'
    );
    """)

    # Run column migrations in case tables were previously created without certain columns
    _add_column_if_not_exists(cur, "hcho_hotspots", "season TEXT DEFAULT 'annual'")
    _add_column_if_not_exists(cur, "hcho_hotspots", "centroid_lat REAL")
    _add_column_if_not_exists(cur, "hcho_hotspots", "centroid_lon REAL")
    _add_column_if_not_exists(cur, "hcho_hotspots", "max_hcho REAL")
    _add_column_if_not_exists(cur, "hcho_hotspots", "percentile_rank REAL")
    _add_column_if_not_exists(cur, "hcho_hotspots", "pixel_count INTEGER")
    _add_column_if_not_exists(cur, "hcho_hotspots", "area_sq_km REAL")
    _add_column_if_not_exists(cur, "hcho_hotspots", "confidence REAL")
    _add_column_if_not_exists(cur, "hcho_hotspots", "cluster_id INTEGER")
    _add_column_if_not_exists(cur, "hcho_hotspots", "z_score REAL")
    _add_column_if_not_exists(cur, "hcho_hotspots", "p_value REAL")
    _add_column_if_not_exists(cur, "meteorological_data", "u_wind_10m REAL")
    _add_column_if_not_exists(cur, "meteorological_data", "v_wind_10m REAL")
    _add_column_if_not_exists(cur, "meteorological_data", "u_wind_850hpa REAL")
    _add_column_if_not_exists(cur, "meteorological_data", "v_wind_850hpa REAL")

    conn.commit()

    conn.close()


class LocalQueryExecutor:
    """Supabase-compatible query builder backed by SQLite."""

    def __init__(self, table_name: str):
        self.table_name = table_name
        self._select_cols = "*"
        self._filters: List[tuple] = []
        self._order_by: Optional[str] = None
        self._limit: Optional[int] = None
        self._count_mode: Optional[str] = None
        self._is_delete: bool = False
        self._update_data: Optional[Dict[str, Any]] = None
        self._is_single: bool = False

    def select(self, cols: str = "*", count: Optional[str] = None):
        self._select_cols = cols
        self._count_mode = count
        return self

    def eq(self, col: str, val: Any):
        self._filters.append((col, "=", val))
        return self

    def neq(self, col: str, val: Any):
        self._filters.append((col, "!=", val))
        return self

    def gte(self, col: str, val: Any):
        self._filters.append((col, ">=", val))
        return self

    def lte(self, col: str, val: Any):
        self._filters.append((col, "<=", val))
        return self

    def in_(self, col: str, vals: List[Any]):
        self._filters.append((col, "IN", vals))
        return self

    def single(self):
        self._is_single = True
        self._limit = 1
        return self

    def ilike(self, col: str, val: str):
        self._filters.append((col, "LIKE", val))
        return self

    def like(self, col: str, val: str):
        self._filters.append((col, "LIKE", val))
        return self

    @property
    def not_(self):
        parent = self
        class NotProxy:
            def is_(self, col: str, val: Any):
                if val is None or str(val).lower() == "null":
                    parent._filters.append((col, "IS NOT NULL", None))
                else:
                    parent._filters.append((col, "IS NOT", val))
                return parent
            def eq(self, col: str, val: Any):
                return parent.neq(col, val)
        return NotProxy()

    def order(self, col: str, desc: bool = False):
        self._order_by = f"{col} {'DESC' if desc else 'ASC'}"
        return self

    def limit(self, n: int):
        self._limit = n
        return self

    def delete(self):
        self._is_delete = True
        return self

    def update(self, data: Dict[str, Any]):
        self._update_data = data
        return self

    def insert(self, data: Any):
        self._insert_data = data if isinstance(data, list) else [data]
        return self

    def upsert(self, data: Any, on_conflict: Optional[str] = None):
        self._insert_data = data if isinstance(data, list) else [data]
        return self

    def execute(self):
        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()

        # Handle INSERT / UPSERT
        if hasattr(self, "_insert_data"):
            # Ensure all columns exist in the target table
            cur.execute(f"PRAGMA table_info({self.table_name})")
            existing_cols = {row[1] for row in cur.fetchall()}
            for item in self._insert_data:
                for col in item.keys():
                    if col not in existing_cols:
                        cur.execute(f"ALTER TABLE {self.table_name} ADD COLUMN {col} TEXT")
                        existing_cols.add(col)

            inserted_rows = []
            for item in self._insert_data:
                # Filter out None values or keys that don't match table
                cols = list(item.keys())
                vals = [item[c] if not isinstance(item[c], (dict, list)) else json.dumps(item[c]) for c in cols]
                placeholders = ", ".join(["?"] * len(cols))
                col_names = ", ".join(cols)
                cur.execute(
                    f"INSERT OR REPLACE INTO {self.table_name} ({col_names}) VALUES ({placeholders})",
                    vals
                )
                if "id" not in item:
                    item["id"] = cur.lastrowid
                inserted_rows.append(item)
            conn.commit()
            conn.close()
            return QueryResult(data=inserted_rows, count=len(inserted_rows))

        # Build WHERE clauses
        where_clauses = []
        params = []

        for item in self._filters:
            col = item[0].split(".")[-1]
            op = item[1]
            val = item[2] if len(item) > 2 else None

            if op == "IS NOT NULL":
                where_clauses.append(f"{col} IS NOT NULL")
            elif op == "IS NOT":
                where_clauses.append(f"{col} IS NOT ?")
                params.append(val)
            elif op == "IN":
                if isinstance(val, (list, tuple)) and len(val) > 0:
                    qmarks = ", ".join(["?"] * len(val))
                    where_clauses.append(f"{col} IN ({qmarks})")
                    params.extend(val)
                else:
                    where_clauses.append("1=0")
            else:
                where_clauses.append(f"{col} {op} ?")
                params.append(val)

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        # Handle DELETE
        if self._is_delete:
            cur.execute(f"DELETE FROM {self.table_name} {where_sql}", params)
            conn.commit()
            conn.close()
            return QueryResult(data=[], count=0)

        # Handle UPDATE
        if self._update_data is not None:
            set_cols = []
            update_vals = []
            for k, v in self._update_data.items():
                set_cols.append(f"{k} = ?")
                update_vals.append(v if not isinstance(v, (dict, list)) else json.dumps(v))
            update_sql = f"UPDATE {self.table_name} SET {', '.join(set_cols)} {where_sql}"
            cur.execute(update_sql, update_vals + params)
            conn.commit()
            conn.close()
            return QueryResult(data=[self._update_data], count=1)

        # Handle SELECT queries
        order_sql = f"ORDER BY {self._order_by}" if self._order_by else ""
        limit_sql = f"LIMIT {self._limit}" if self._limit else ""

        # Handle join for cpcb_observations and cpcb_stations if requested
        if self.table_name == "cpcb_observations" and "cpcb_stations" in self._select_cols:
            query_sql = f"""
            SELECT o.*, s.station_name, s.city, s.state, s.latitude, s.longitude
            FROM cpcb_observations o
            JOIN cpcb_stations s ON o.station_id = s.station_id
            {where_sql} {order_sql} {limit_sql}
            """
            cur.execute(query_sql, params)
            rows = cur.fetchall()
            data = []
            for r in rows:
                d = dict(r)
                d["cpcb_stations"] = {
                    "station_name": d.get("station_name"),
                    "city": d.get("city"),
                    "state": d.get("state"),
                    "latitude": d.get("latitude"),
                    "longitude": d.get("longitude"),
                }
                data.append(d)
        else:
            query_sql = f"SELECT * FROM {self.table_name} {where_sql} {order_sql} {limit_sql}"
            cur.execute(query_sql, params)
            rows = cur.fetchall()
            data = [dict(r) for r in rows]

        conn.close()
        if self._is_single:
            single_row = data[0] if data else None
            return QueryResult(data=single_row, count=1 if single_row else 0)
        return QueryResult(data=data, count=len(data))


class QueryResult:
    def __init__(self, data: List[Dict[str, Any]], count: int = 0):
        self.data = data
        self.count = count


class LocalDBEngine:
    """Entry point matching Supabase interface."""

    def table(self, name: str) -> LocalQueryExecutor:
        return LocalQueryExecutor(name)
