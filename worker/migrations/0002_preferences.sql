-- How the person likes readings shown, encrypted like the readings. Null until a browser saves some.
ALTER TABLE users ADD COLUMN preferences TEXT;
