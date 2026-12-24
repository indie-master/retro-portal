import type { Game, LegacyResponse } from '../../../shared/legacy-api';
export type DemoGame = Pick<Game,'id'|'gameId'|'title'|'system'|'core'|'controlScheme'|'controls'|'description'|'history'|'year'|'players'|'tags'|'cover'|'screenshots'|'featured'|'demo'|'playable'|'romUrl'|'biosUrl'|'sort'>;
export const escapeHtml = (value: unknown = ''): string => String(value).replace(/[&<>'\"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'} as Record<string,string>)[char]);
// EJS numeric game IDs are persisted in the browser. Preserve the legacy hash exactly.
export function stableNumericGameId(game: Pick<Game,'id'|'gameId'|'title'>): number {
  const configured = Number(game.gameId);
  if (Number.isSafeInteger(configured) && configured > 0) return configured;
  let hash = 2166136261;
  for (const char of String(game.id || game.title || 'retro-portal')) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) || 1;
}
export function jsonResponse<T>(response: Response): Promise<T> { return response.json() as Promise<T>; }
export function legacyResponse<R extends keyof import('../../../shared/legacy-api').LegacyRoutes>(response: Response): Promise<LegacyResponse<R>> { return jsonResponse<LegacyResponse<R>>(response); }
export function requireElement<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`Missing frontend element: ${selector}`);
  return node;
}
export function errorDetails(cause: unknown): Error & {status?:number;body?:{needsSystem?:boolean}} {
  return cause instanceof Error ? cause : new Error(String(cause));
}
