// Internal read-only access to the imported legacy projection. These are
// discovery candidates, NOT authorized or playable games. Live JSON runtime
// remains the only writable catalog until cutover is separately implemented.
const MAX_PAGE_SIZE = 100;
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,79}$/.test(id);

export function createImportedCatalogReader(pool) {
  return {
    async find(legacyId) {
      if (!validId(legacyId)) return null;
      const { rows } = await pool.query(
        'SELECT legacy_record AS record FROM retro.game_variants WHERE legacy_id = $1', [legacyId]);
      return rows[0]?.record ?? null;
    },
    async page({ after = null, limit = 30, publicOnly = false } = {}) {
      if (after !== null && !validId(after)) throw new TypeError('invalid-cursor');
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) throw new RangeError('invalid-page-limit');
      if (typeof publicOnly !== 'boolean') throw new TypeError('invalid-public-filter');
      const { rows } = await pool.query(
        `SELECT legacy_id, legacy_record AS record
         FROM retro.game_variants
         WHERE legacy_id IS NOT NULL
           AND ($1::text IS NULL OR legacy_id COLLATE "C" > $1::text COLLATE "C")
           AND (NOT $2::boolean OR (enabled AND public AND NOT experimental AND engine = 'emulatorjs'))
         ORDER BY legacy_id COLLATE "C"
         LIMIT $3`, [after, publicOnly, limit + 1]);
      const items = rows.slice(0, limit);
      return {
        records: items.map(row => row.record),
        next: rows.length > limit ? items.at(-1).legacy_id : null
      };
    }
  };
}
