import type { Game, Presence } from '../../../shared/legacy-api';
export type ControlGame = Pick<Game,'id'|'title'|'system'> & { controls?: object | null };
export type ControlBinding = { value: string; value2?: string };
export type ControlMap = Record<number, ControlBinding>;
export type ControlsProfile = { labels: Record<number,string>; defaults: Record<number,string>; preview: string[][] };
declare global {
  interface Window {
    loadActivity?: () => Promise<void>;
    RetroPresence?: { sessionId?: string | null; playing(gameId: string): void; idle(): void };
    RetroControls?: { getEJSControls(game: ControlGame): Record<number, ControlMap>; open(game: ControlGame): void; close(): void; reset(): void; preview(game: ControlGame): {action:string;key:string}[]; summary(game: ControlGame): string; profileFor(system: string): ControlsProfile };
    EJS_player?: string; EJS_core?: string; EJS_controlScheme?: string;
    EJS_gameName?: string; EJS_gameID?: number; EJS_gameUrl?: string | null; EJS_biosUrl?: string;
    EJS_pathtodata?: string; EJS_startOnLoaded?: boolean; EJS_fullscreenOnLoaded?: boolean;
    EJS_language?: string; EJS_disableAutoLang?: boolean; EJS_threads?: boolean; EJS_CacheLimit?: number;
    EJS_mobileDiscStream?: boolean; EJS_fixedSaveInterval?: number; EJS_color?: string; EJS_backgroundColor?: string;
    EJS_defaultControls?: Record<number, ControlMap>; EJS_VirtualGamepadSettings?: Array<Record<string, string | number | boolean | number[] | undefined>>;
    EJS_Buttons?: Record<string, boolean>; EJS_onGameStart?: () => void;
  }
  interface WindowEventMap {
    'arcade:presence': CustomEvent<Presence>;
    'retro:emulator-error': CustomEvent<{message?: string}>;
  }
  interface Document { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void | Promise<void> }
  interface HTMLElement { webkitRequestFullscreen?: () => void | Promise<void> }
  interface ScreenOrientation { lock?: (orientation: 'landscape') => Promise<void> }
}
