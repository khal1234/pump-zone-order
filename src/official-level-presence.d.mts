import type { PublicContract } from "./types";
export function clearPendingLevelPositions(contract: PublicContract): boolean;
export function applyOfficialChartPresence(contract: PublicContract, evidence: Array<{title:string;chart:string;notice:number;line:number;sha256:string}>): boolean;
