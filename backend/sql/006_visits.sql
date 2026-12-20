-- A user's visits and the dishes of each, private to the user. Idempotent;
-- applied by the owner with ./scripts/apply-schema.sh (the apps never run DDL).
-- name and note have room for twice their limit in the api: it counts
-- characters, and NVARCHAR counts an emoji as two.

IF OBJECT_ID('rr.visits', 'U') IS NULL
CREATE TABLE rr.visits (
    id         NVARCHAR(36)   NOT NULL CONSTRAINT pk_rr_visits PRIMARY KEY,
    user_id    NVARCHAR(64)   NOT NULL,
    place_id   NVARCHAR(300)  NOT NULL
        CONSTRAINT fk_rr_visits_place REFERENCES rr.places (id),
    visited_on DATE           NOT NULL,
    restaurant TINYINT        NULL
        CONSTRAINT ck_rr_visits_restaurant CHECK (restaurant BETWEEN 1 AND 5),
    vibe       TINYINT        NULL
        CONSTRAINT ck_rr_visits_vibe CHECK (vibe BETWEEN 1 AND 5),
    staff      TINYINT        NULL
        CONSTRAINT ck_rr_visits_staff CHECK (staff BETWEEN 1 AND 5),
    service    TINYINT        NULL
        CONSTRAINT ck_rr_visits_service CHECK (service BETWEEN 1 AND 5),
    note       NVARCHAR(4000) NULL,
    created_at DATETIME2      NOT NULL,
    updated_at DATETIME2      NOT NULL
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_rr_visits_user'
               AND object_id = OBJECT_ID('rr.visits'))
    CREATE INDEX ix_rr_visits_user ON rr.visits (user_id, visited_on DESC);
GO

IF OBJECT_ID('rr.visit_items', 'U') IS NULL
CREATE TABLE rr.visit_items (
    visit_id NVARCHAR(36)  NOT NULL
        CONSTRAINT fk_rr_visit_items_visit REFERENCES rr.visits (id),
    position INT           NOT NULL,
    kind     NVARCHAR(10)  NOT NULL
        CONSTRAINT ck_rr_visit_items_kind CHECK (kind IN ('dish', 'cocktail')),
    name     NVARCHAR(400) NOT NULL,
    stars    TINYINT       NULL
        CONSTRAINT ck_rr_visit_items_stars CHECK (stars BETWEEN 1 AND 5),
    CONSTRAINT pk_rr_visit_items PRIMARY KEY (visit_id, position)
);
GO

-- The schema-wide grant in 003 has no DELETE; deleting a visit and replacing
-- its lines need it, on these two tables only.
GRANT DELETE ON OBJECT::rr.visits TO [id-restaurant-researcher-backend];
GRANT DELETE ON OBJECT::rr.visit_items TO [id-restaurant-researcher-backend];
GO
