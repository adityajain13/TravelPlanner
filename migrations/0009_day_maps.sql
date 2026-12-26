-- The small map pictures on the overview's day cards, so every device and traveller gets them ready-made
CREATE TABLE day_maps (trip_id TEXT NOT NULL, key TEXT NOT NULL, url TEXT NOT NULL, pts TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (trip_id, key));
