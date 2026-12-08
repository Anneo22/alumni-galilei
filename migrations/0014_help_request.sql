-- «Chiedi una verifica» (src/area.js): an unverified member who knows nobody on the site asks the founders once.
-- Only the time of the request is kept; it goes with the member.
ALTER TABLE members ADD COLUMN help_asked INTEGER;
