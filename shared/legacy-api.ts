/** Existing unversioned HTTP/WS compatibility contract. No authorization implied by publication. */
export type GameId = string;
export type ScreenshotKind = 'snap' | 'title';
export type GameStatus = 'experimental' | 'rom-missing' | 'bios-missing' | 'runtime-missing' | 'ready';
export interface MetadataProposal {
  title: string; year: string; players: string; description: string; history: string;
  cover: string; sources: string[]; proposedAt: string;
}
export interface Game {
  id: GameId; gameId: number | null; title: string; system: string; engine: string;
  core?: string; controlScheme?: string; controls: object | null;
  rom?: string; romBytes: number; romFormat: string; romExpected: string | null;
  biosExpected: string[]; missingBios: string[]; cover: string; screenshots: string[];
  year: string; players: string; description: string; history: string; license: string;
  source: string; tags: string[]; featured: boolean; demo: boolean; experimental: boolean;
  status: GameStatus; sort: number; installed: boolean; biosRequired: boolean;
  biosInstalled: boolean; runtimeReady: boolean; playable: boolean; autoManaged: boolean;
  metadataSource: string; public: boolean; publicVisible: boolean;
  romUrl: string | null; biosUrls: string[]; biosUrl: string | null;
}
export interface AdminGame extends Game {
  screenshotStatus: Record<ScreenshotKind, boolean>;
  pendingMetadata: MetadataProposal | object | null;
}
export type GamePatch = Partial<Pick<Game, 'title'|'year'|'players'|'description'|'history'|'featured'|'public'|'sort'>>;
export type ErrorResponse = { error: string; needsSystem?: boolean; maxUploadBytes?: number };
export type Presence = { online: number; playing: number; byGame: Record<GameId, number> };
export type Card = Pick<Game,'id'|'title'|'system'|'cover'>;
export type Activity = Presence & { current: (Card & { players: number })[]; popular7d: (Card & { launches: number })[]; real: true };
export type Health = { ok: boolean; runtimeReady: boolean };
export type Status = Presence & { ok: true; real: true; ts: number };
export type AdminStatus = {
  ok: true; metadataProvider: string | null; maxUploadBytes: number;
  security: { zipUploads: boolean; uploadByAdminOnly: true; serverExecRom: false; metadataApproval: true; uniqueOnlineSessions: true };
  systems: Record<string, { label: string; experimental: boolean; bios: string[] }>;
  bios: string[];
  summary: Record<'total'|'ready'|'missingRom'|'missingBios'|'missingImages'|'missingRuntime'|'pendingMetadata'|'experimental', number>;
};
export type Upload = { bytes: number; sha256: string; md5: string };
export type RomUpload = { upload: Upload; originalName: string; storedName: string; game: AdminGame; proposal?: MetadataProposal; proposalError?: string };
export type BiosUpload = { upload: Upload; system: string; storedAs: string; recognized: boolean };
export type ImageUpload = { bytes: number; sha256: string; changed: boolean; game?: AdminGame } & ({ cover?: string } | { screenshot: string | null });
export type DeleteResponse = { ok: true; id: GameId; purge: boolean; removed: string[] };
export type ScanResponse = { imported: Pick<Game,'id'|'title'|'system'|'rom'>[]; games: AdminGame[] };
export type ClientPresenceMessage = { type: 'hello'; sessionId: string } | { type: 'ping' } | { type: 'playing'; gameId: GameId } | { type: 'idle' };
export type ServerPresenceMessage = (Presence & { type: 'presence'; ts: number }) | { type: 'pong'; ts: number };
/** Request/response mapping for consumers; binary upload body is the raw file. */
export interface LegacyRoutes {
  'GET /readyz': { response: Health };
  'GET /api/status': { response: Status };
  'GET /api/activity': { response: Activity };
  'GET /api/games': { response: { games: Game[] } };
  'GET /api/games/{id}': { params: {id: GameId}; response: {game: Game} };
  'POST /api/play/{id}': { params: {id: GameId}; headers?: {'x-session-id'?: string}; response: {ok: true} };
  'GET /api/admin/status': { response: AdminStatus };
  'GET /api/admin/games': { response: {games: AdminGame[]} };
  'POST /api/admin/scan': { response: ScanResponse };
  'POST /api/admin/upload/rom': { headers: {'x-file-name': string; 'x-system'?: string}; body: Uint8Array; response: RomUpload };
  'POST /api/admin/upload/bios': { headers: {'x-file-name': string; 'x-system': string; 'x-bios-name'?: string}; body: Uint8Array; response: BiosUpload };
  'POST /api/admin/upload/cover/{id}': { params: {id: GameId}; headers: {'x-file-name': string}; body: Uint8Array; response: ImageUpload };
  'POST /api/admin/upload/screenshot/{id}/{kind}': { params: {id: GameId; kind: ScreenshotKind}; headers: {'x-file-name': string}; body: Uint8Array; response: ImageUpload };
  'POST /api/admin/metadata/propose/{id}': { params: {id: GameId}; response: {proposal: MetadataProposal} };
  'POST /api/admin/metadata/approve/{id}': { params: {id: GameId}; response: {game?: AdminGame} };
  'POST /api/admin/metadata/reject/{id}': { params: {id: GameId}; response: {game?: AdminGame} };
  'PATCH /api/admin/games/{id}': { params: {id: GameId}; body: GamePatch; response: {game?: AdminGame} };
  'DELETE /api/admin/library/{id}': { params: {id: GameId}; query?: {purge?: '1'}; response: DeleteResponse };
}
export type LegacyResponse<R extends keyof LegacyRoutes> = LegacyRoutes[R]['response'];
