// The legacy read projection retains filesystem/runtime verification on every
// requested record. A public flag alone is never evidence of playability.
export function createCatalogReader({ readCatalog, hydrate, placeholderCover, hydrateBatch = records => Promise.all(records.map(record => hydrate(record))) }) {
  async function select(ids, publicOnly) {
    const wanted = ids === undefined ? null : new Set(ids);
    const records = (await readCatalog(ids)).filter(record =>
      record.enabled !== false && (!wanted || wanted.has(record.id)) &&
      (!publicOnly || record.public !== false));
    const games = await hydrateBatch(records);
    if (!publicOnly) return games;
    return publicProjection(games);
  }
  async function publicProjection(games) {
    const visible = games.filter(game => game.publicVisible);
    const placeholder = visible.some(game => !game.cover) ? await placeholderCover() : '';
    return visible.map(({ screenshotStatus, pendingMetadata, ...game }) => ({
      ...game, cover: game.cover || placeholder
    }));
  }
  return {
    projectPublic: async records => publicProjection(await hydrateBatch(records)),
    getGames: () => select(undefined, false),
    getPublicGames: ids => select(ids, true),
    async getGame(id) { return (await select([id], false))[0]; },
    async getPublicGame(id) { return (await select([id], true))[0]; }
  };
}

export function rankLaunches(launches, cutoff, limit) {
  // Preserve legacy Object.entries ordering (including integer-like IDs), but
  // do not allow user-controlled IDs to resolve inherited object properties.
  const counts = Object.create(null);
  for (const item of launches) {
    if (item.ts >= cutoff && typeof item.gameId === 'string') {
      counts[item.gameId] = (counts[item.gameId] || 0) + 1;
    }
  }
  return rankCounts(counts, limit);
}

export function rankCounts(counts, limit) {
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, limit);
}

export async function readActivity({ presence, launches, cutoff, getPublicGames, limit = 6, rankedPopular }) {
  const current = rankCounts(presence.byGame, limit);
  const popular = rankedPopular ?? rankLaunches(launches, cutoff, limit);
  // Apply the top-N limit BEFORE filtering invisible records, as in the legacy
  // HTTP contract; never backfill results with lower-ranked games.
  const ids = [...new Set([...current, ...popular].map(([id]) => id))];
  const games = new Map();
  for (const game of await getPublicGames(ids)) {
    if (!games.has(game.id)) games.set(game.id, game);
  }
  function project(ranked, metric) {
    return ranked.flatMap(([id, count]) => {
      const game = games.get(id);
      return game ? [{ id, title: game.title, system: game.system, cover: game.cover, [metric]: count }] : [];
    });
  }
  return { ...presence, current: project(current, 'players'), popular7d: project(popular, 'launches'), real: true };
}
