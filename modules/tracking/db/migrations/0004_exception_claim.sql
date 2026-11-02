-- Claim (compensation) state for exceptions. Nullable so existing rows keep
-- working; readers treat null as NONE (no claim opened).
alter table tracking.exception add column if not exists claim_status text;
alter table tracking.exception add column if not exists claim_note text;
alter table tracking.exception add column if not exists claim_updated_at timestamptz;
