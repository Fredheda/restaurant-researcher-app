-- A user's saved places ("Want to try"), private to the user: one row per
-- user and place, newest first. Idempotent; applied by the owner with
-- ./scripts/apply-schema.sh (the apps never run DDL).

IF OBJECT_ID('rr.bookmarks', 'U') IS NULL
CREATE TABLE rr.bookmarks (
    user_id  NVARCHAR(64)  NOT NULL,
    place_id NVARCHAR(300) NOT NULL
        CONSTRAINT fk_rr_bookmarks_place REFERENCES rr.places (id),
    saved_at DATETIME2     NOT NULL,
    CONSTRAINT pk_rr_bookmarks PRIMARY KEY (user_id, place_id)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_rr_bookmarks_user'
               AND object_id = OBJECT_ID('rr.bookmarks'))
    CREATE INDEX ix_rr_bookmarks_user ON rr.bookmarks (user_id, saved_at DESC);
GO

-- The schema-wide grant in 003 has no DELETE; removing a bookmark needs it,
-- on this one table only.
GRANT DELETE ON OBJECT::rr.bookmarks TO [id-restaurant-researcher-backend];
GO
