-- Current students have no card (privacy-e-regole.md, data minimisation): clear every card field already stored for them,
-- their contacts and their assistants' search vectors. A student who becomes an ex student can then create a card.
UPDATE members SET settore = NULL, citta = NULL, universita = NULL, aiuto = NULL, aiuto_tags = NULL, aiuto_modo = NULL,
  interessi = NULL, visible = 0, students_visible = 0
WHERE ruolo = 'studente';
DELETE FROM contacts WHERE member_id IN (SELECT id FROM members WHERE ruolo = 'studente');
DELETE FROM member_embeddings WHERE member_id IN (SELECT id FROM members WHERE ruolo = 'studente');
