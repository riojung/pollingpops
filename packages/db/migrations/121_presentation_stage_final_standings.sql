-- Keep the finale authorization out of settings JSON, which older readers project verbatim.
ALTER TABLE presentation_live_sessions
  ADD COLUMN show_stage_final_standings boolean NOT NULL DEFAULT false;

CREATE FUNCTION enforce_presentation_stage_final_standings_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Presentation stage final standings authorization is immutable'
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER presentation_stage_final_standings_immutable
  BEFORE UPDATE OF show_stage_final_standings ON presentation_live_sessions
  FOR EACH ROW
  WHEN (OLD.show_stage_final_standings IS DISTINCT FROM NEW.show_stage_final_standings)
  EXECUTE FUNCTION enforce_presentation_stage_final_standings_immutable();
