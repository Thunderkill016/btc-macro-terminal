-- Apply separately to D1 before enabling the Phase 2 producers. No ledger migration.
CREATE TABLE IF NOT EXISTS macro_vintages (
  series_id TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  ingested_at TEXT NOT NULL CHECK (ingested_at >= observed_at),
  value REAL NOT NULL,
  source TEXT NOT NULL,
  formula_version TEXT NOT NULL,
  PRIMARY KEY(series_id,source,formula_version,observed_at,ingested_at)
) WITHOUT ROWID;

CREATE TRIGGER IF NOT EXISTS vintages_no_update BEFORE UPDATE ON macro_vintages
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER IF NOT EXISTS vintages_no_delete BEFORE DELETE ON macro_vintages
BEGIN SELECT RAISE(ABORT,'append only'); END;
-- SQLite REPLACE can bypass delete triggers. Reject collisions even with recursive triggers off.
CREATE TRIGGER IF NOT EXISTS vintages_no_replace BEFORE INSERT ON macro_vintages
WHEN EXISTS (SELECT 1 FROM macro_vintages WHERE series_id=NEW.series_id AND source=NEW.source
  AND formula_version=NEW.formula_version AND observed_at=NEW.observed_at AND ingested_at=NEW.ingested_at)
BEGIN SELECT RAISE(ABORT,'vintage already recorded'); END;

CREATE TABLE IF NOT EXISTS shadow_runs (
  version TEXT NOT NULL, day TEXT NOT NULL, logged_at TEXT NOT NULL, snapshot_id TEXT,
  live_multiplier REAL, score REAL, full_kelly_pct REAL, candidate REAL,
  anchor REAL, pending INTEGER NOT NULL, pending_since TEXT,
  multiplier REAL NOT NULL CHECK(multiplier BETWEEN 0 AND 2.5), reason TEXT NOT NULL,
  PRIMARY KEY(version,day)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS drift_metrics (
  version TEXT NOT NULL, day TEXT NOT NULL, logged_at TEXT NOT NULL,
  reference_n INTEGER NOT NULL, recent_n INTEGER NOT NULL, psi REAL, psi_band TEXT,
  ledger_version TEXT NOT NULL, brier_n INTEGER NOT NULL, brier_first TEXT, brier_last TEXT,
  brier REAL, baseline_brier REAL, concept_drift INTEGER CHECK(concept_drift IN (0,1)),
  PRIMARY KEY(version,day)
) WITHOUT ROWID;
