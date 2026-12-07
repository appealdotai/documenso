-- Shapes are now authored as envelope contents. Convert the shape fields of
-- unsent v2 envelopes (drafts and templates) so they survive the retirement of
-- the shape field UI.
--
-- Only DRAFT/TEMPLATE envelopes are migrated. Sent envelopes have their fields
-- already imprinted into the sealed PDF, and contents added to a PENDING or
-- COMPLETED envelope are never drawn during signing.

-- Keep a copy of every shape field in scope before anything is deleted. This
-- includes shapes that cannot be represented as contents (only rectangles are
-- supported), which are dropped below. The table lives in its own schema so
-- Prisma does not treat it as schema drift.
CREATE SCHEMA IF NOT EXISTS "backup";

CREATE TABLE IF NOT EXISTS "backup"."_ShapeFieldBackup_20261120" AS
SELECT
  f.*,
  NOW() AS "backedUpAt"
FROM "Field" f
JOIN "Envelope" e ON e."id" = f."envelopeId"
WHERE false;

INSERT INTO "backup"."_ShapeFieldBackup_20261120"
SELECT
  f.*,
  NOW() AS "backedUpAt"
FROM "Field" f
JOIN "Envelope" e ON e."id" = f."envelopeId"
WHERE f."type" = 'SHAPE'
  AND e."internalVersion" = 2
  AND (e."status" = 'DRAFT' OR e."type" = 'TEMPLATE');

INSERT INTO "EnvelopeContent" ("id", "envelopeId", "envelopeItemId", "contentMeta", "dataContentId")
SELECT
  'legacy-shape-' || f."id",
  f."envelopeId",
  f."envelopeItemId",
  jsonb_build_object(
    'type', 'shape',
    'page', f."page",
    'positionX', LEAST(GREATEST(ROUND(f."positionX"::numeric, 5), 0), 100)::float8,
    'positionY', LEAST(GREATEST(ROUND(f."positionY"::numeric, 5), 0), 100)::float8,
    'width', LEAST(GREATEST(ROUND(f."width"::numeric, 5), 0.00001), 100)::float8,
    'height', LEAST(GREATEST(ROUND(f."height"::numeric, 5), 0.00001), 100)::float8,
    'zIndex', LEAST(GREATEST(f."order", 0), 10000),
    'rotation', 0,
    'shape', 'rectangle',
    'strokeWidth', COALESCE(
      LEAST(GREATEST(ROUND(COALESCE((f."fieldMeta"->>'borderWidth')::numeric, 1), 5), 0.5), 20),
      1
    )::float8,
    'strokeColor', CASE
      WHEN LEFT(COALESCE(f."fieldMeta"->>'borderColor', ''), 7) ~ '^#[0-9a-fA-F]{6}$'
        THEN LOWER(LEFT(f."fieldMeta"->>'borderColor', 7))
      ELSE '#000000'
    END,
    'strokeStyle', CASE
      WHEN f."fieldMeta"->>'borderStyle' IN ('solid', 'dashed', 'dotted')
        THEN f."fieldMeta"->>'borderStyle'
      ELSE 'solid'
    END,
    'fillColor', CASE
      WHEN f."fieldMeta"->>'fillColor' IS NULL OR f."fieldMeta"->>'fillColor' = 'transparent' THEN NULL
      WHEN LEFT(f."fieldMeta"->>'fillColor', 7) ~ '^#[0-9a-fA-F]{6}$'
        THEN LOWER(LEFT(f."fieldMeta"->>'fillColor', 7))
      ELSE NULL
    END,
    'fillOpacity', COALESCE(
      LEAST(GREATEST(ROUND(COALESCE((f."fieldMeta"->>'fillOpacity')::numeric, 1), 5), 0), 1),
      1
    )::float8
  ),
  NULL
FROM "Field" f
JOIN "Envelope" e ON e."id" = f."envelopeId"
WHERE f."type" = 'SHAPE'
  AND e."internalVersion" = 2
  AND (e."status" = 'DRAFT' OR e."type" = 'TEMPLATE')
  AND COALESCE(f."fieldMeta"->>'shape', f."fieldMeta"->>'shapeKind') = 'rectangle'
ON CONFLICT ("id") DO NOTHING;

-- Non-rectangle shapes have no content equivalent and are discarded along with
-- the migrated rectangles. The rows are preserved in the backup table above.
DELETE FROM "Field" f
USING "Envelope" e
WHERE f."envelopeId" = e."id"
  AND f."type" = 'SHAPE'
  AND e."internalVersion" = 2
  AND (e."status" = 'DRAFT' OR e."type" = 'TEMPLATE');
