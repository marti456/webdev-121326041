-- Sign in with Google (course requirement 8): a person who signs up with Google has no
-- password, so a user row may now have no password hash. The sign-in code treats a missing
-- hash as "no password set", never as an empty password.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
