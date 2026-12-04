-- Search for the AI assistants (src/search.js): one row per findable member with the Workers AI embeddings (bge-m3)
-- of their card fields: settore, università, each «Può aiutare» tag and each interest. Never names, contacts or city.
-- Vectors are int8, concatenated and base64-encoded; fields lists which card field each vector belongs to.
-- text_hash (SHA-256 of the model and the embedded texts) tells when the card changed. The row is deleted with the
-- member (cascade) and whenever the card stops being findable (hidden, under 18, «Trovabile dagli assistenti AI» off).
CREATE TABLE IF NOT EXISTS member_embeddings (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  dims INTEGER NOT NULL,
  text_hash TEXT NOT NULL,
  fields TEXT NOT NULL,
  vecs TEXT NOT NULL,
  updated INTEGER NOT NULL
);
