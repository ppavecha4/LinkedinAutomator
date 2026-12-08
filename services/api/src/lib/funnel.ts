/**
 * How far each prospect got, for funnel counts.
 *
 * prospects.status holds only where someone is NOW (a person who replied is no longer 'CONTACTED'), so
 * counting by it alone empties the earlier stages as people move on. Here every stage counts everyone who
 * got at least that far: from their status, or from what was sent and received, so that someone who later
 * opted out still counts as contacted and as having replied.
 */

/** One row per prospect: id, campaign_id and a true/false column per stage. Use as `FROM (...) s`. */
export const PROSPECT_STAGES = `
  SELECT p.id, p.campaign_id,
         (p.status IN ('ENRICHED','CONTACTED','REPLIED','MEETING_BOOKED')
           OR sent.contacted IS TRUE OR got.prospect_id IS NOT NULL) AS enriched,
         (p.status IN ('CONTACTED','REPLIED','MEETING_BOOKED')
           OR sent.contacted IS TRUE OR got.prospect_id IS NOT NULL) AS contacted,
         (p.status IN ('REPLIED','MEETING_BOOKED')
           OR sent.opened IS TRUE OR got.prospect_id IS NOT NULL)    AS opened,
         (p.status IN ('REPLIED','MEETING_BOOKED')
           OR got.prospect_id IS NOT NULL)                           AS replied,
         (p.status = 'MEETING_BOOKED')                               AS meeting_booked
    FROM prospects p
    LEFT JOIN (
      SELECT c.prospect_id,
             bool_or(m.status IN ('SENT','DELIVERED','OPENED','REPLIED','OPERATOR_SENT')) AS contacted,
             bool_or(m.status IN ('OPENED','REPLIED'))                                    AS opened
        FROM messages m
        JOIN contacts c ON c.id = m.contact_id
       WHERE m.direction = 'outbound'
       GROUP BY c.prospect_id
    ) sent ON sent.prospect_id = p.id
    LEFT JOIN (
      SELECT DISTINCT c.prospect_id
        FROM conversation_messages cm
        JOIN conversations v ON v.id = cm.conversation_id
        JOIN contacts c      ON c.id = v.contact_id
       WHERE cm.direction = 'inbound'
    ) got ON got.prospect_id = p.id
`;
