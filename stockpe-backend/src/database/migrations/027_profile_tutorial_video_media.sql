ALTER TABLE profile_tutorials
    ADD COLUMN IF NOT EXISTS video_object_key TEXT,
    ADD COLUMN IF NOT EXISTS video_content_type TEXT,
    ADD COLUMN IF NOT EXISTS video_size_bytes BIGINT,
    ADD COLUMN IF NOT EXISTS video_duration_seconds INTEGER;

CREATE INDEX IF NOT EXISTS profile_tutorials_video_object_key_idx
    ON profile_tutorials (video_object_key)
    WHERE video_object_key IS NOT NULL;
