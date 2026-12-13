-- The credit Google requires beside a place photo. A NULL author means
-- unknown (cached before these columns), so no photo is shown; '' means
-- Google named none. Idempotent; applied by the owner with
-- ./scripts/apply-schema.sh before the api that reads them is deployed.
IF COL_LENGTH('rr.places', 'photo_author') IS NULL
    ALTER TABLE rr.places ADD
        photo_author     NVARCHAR(200)  NULL,
        photo_author_url NVARCHAR(1000) NULL,
        photo_maps_url   NVARCHAR(1000) NULL;
GO
