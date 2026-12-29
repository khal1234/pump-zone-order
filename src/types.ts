export type FilterKey = "all" | "nofull" | "nofullremix" | "normal" | "onlyshort" | "p_nofull" | "p_nofullremix" | "p_onlyshort";
export type TabKey = "search" | "zones" | "recent";

export interface PositionSet {
  all?: number;
  nofull?: number;
  nofullremix?: number;
  normal?: number;
  onlyshort?: number;
  // 프리미엄 크레딧 하트 3·2·1 — 불러올 때 data.ts 가 전체 곡 순서에서 계산한다.
  p_nofull?: number;
  p_nofullremix?: number;
  p_onlyshort?: number;
}

export interface FinderEntry {
  t: string;
  f: PositionSet;
}

export interface NavIndex {
  alias: Record<string, string>;
  cats: Record<string, Array<{ tile: string; pos: number; total: number; src?: string }>>;
  channel: Record<string, { kind: string; pos: number; total: number; fix?: boolean }>;
  chartsOf: Record<string, string[]>;
  levels: Record<string, PositionSet>;
  levelTotals: Record<string, PositionSet>;
  levelFold: Record<string, string>;
  series: Record<string, { zone: string; pos: PositionSet }>;
  seriesTotals: Record<string, PositionSet>;
  categoryMirrors?: Record<string, string>;
  gone?: string[];
}

export interface ChartMetaEntry {
  const5key?: number;
  twistTags?: string[];
  twistSec?: number;
  // 5key 성향 태그(tagsKo 가중치 0.5 이상, 상위 3개) — 틀기·체중이동 같은 일반어는 뺀다.
  tags?: string[];
}

export interface EstimatedPositions {
  series: string[];
  levels: Record<string, string[]>;
  categories?: Record<string, string[]>;
}

export interface FinderData {
  alias: Record<string, string>;
  catSongs: Record<string, string[]>;
  categoryMirrors?: Record<string, string>;
  channelSongs: Record<string, string[]>;
  coopSongs: Array<{ t: string; n: number; people?: string; peopleSrc?: string; peopleUnknown?: boolean }>;
  modeSongs?: Record<string, string[]>;
  modeRows?: Record<string, string[]>;
  levelSongs: Record<string, FinderEntry[]>;
  levelTotals: Record<string, PositionSet>;
  subs: Record<string, string[]>;
  seriesOrder: string[];
  seriesSongs: Record<string, FinderEntry[]>;
  seriesTotals: Record<string, PositionSet>;
  tiles: Array<{ name: string; ch: string; locked: boolean }>;
  chartsOf?: Record<string, string[]>;
  estimated?: EstimatedPositions;
  chartMeta?: Record<string, Record<string, ChartMetaEntry>>;
  pendingNoticePositions?: Record<string, { category: string; premiumOnly: boolean; steamLink: boolean }>;
  pendingLevelPositions?: Record<string, { titles: string[]; additions: string[]; previousPositions?: Record<string, PositionSet>; previousTotals?: PositionSet; previousEstimated?: string[]; estimatedFilters?: string[] }>;
}

export interface PublicContract {
  schemaVersion: number;
  contentHash: string;
  generatedAt: string | null;
  dataDate?: string;
  game: { name: string; contentThrough: string };
  songs: Array<{ id: string; title: string }>;
  navIndex: NavIndex;
  finder: FinderData;
  search: { schemaVersion: number; file: string; sha256: string };
}

export interface CurrentPointer {
  schemaVersion: number;
  contentHash: string;
  dataUrl: string;
  searchUrl: string;
  game: { name: string; contentThrough: string };
}

export interface LocationItem {
  id: string;
  kind: "level" | "series" | "channel" | "category";
  label: string;
  sublabel: string;
  position: number;
  total: number;
  listKey: string;
}

export interface ZoneSelection {
  kind: "level" | "series" | "channel" | "category";
  key: string;
  label: string;
  // 홈에서 타일만 묶은 난이도존(예: S1~2) — key 는 지금 보고 있는 실제 채널(S1 또는 S2)이고 pair 로 전환한다.
  pair?: string[];
}

export interface AddSongOperation {
  op: "add_song";
  title: string;
  artist?: string;
  bpm?: string;
  category?: string;
  seriesZone?: string;
  premiumOnly?: boolean;
  steamLink?: boolean;
  charts?: string[];
  certainty?: "confirmed" | "estimated";
}

export interface RepositionOperation {
  op: "reposition";
  zoneKind: "series" | "level" | "category";
  zoneKey: string;
  filter: "all" | "normal" | "nofull" | "nofullremix" | "onlyshort";
  title: string;
  previousPosition?: number;
  confirmedPosition: number;
  confirmedTotal?: number;
  leftNeighbors?: string[];
  rightNeighbors?: string[];
  certainty?: "confirmed" | "estimated";
}

export type LivePatchOperation = AddSongOperation | RepositionOperation;

export interface LiveOverridePatch {
  id: string;
  kind: "anchor_reposition" | "notice_new_songs";
  source: "photo_ai" | "notice_cron" | "admin_approved";
  status: "active" | "reverted";
  createdAt: string;
  confidence?: number;
  summary: string;
  noticeWrId?: string;
  operations: LivePatchOperation[];
}

export interface LiveOverridesResponse {
  schemaVersion: 1;
  updatedAt: string | null;
  patches: LiveOverridePatch[];
}
