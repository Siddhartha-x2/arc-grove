import type { ComponentType } from "react";
import type { Phase } from "../../store";
import { InkScene } from "./Ink";
import { OrbitScene } from "./Orbit";

/** Animated scenes for the conversation area. Add a new one here and it appears in the picker. */
export type SceneProps = { phase: Phase; level: number };
export type SceneInfo = { id: string; name: string; note: string; swatch: string; Component: ComponentType<SceneProps> | null };

export const SCENES: SceneInfo[] = [
  { id: "ink", name: "Ink and steel", note: "A swordsman under a copper moon", swatch: "linear-gradient(160deg,#2a2a30,#0c0c0e 60%,#c0623a)", Component: InkScene },
  { id: "orbit", name: "Arcane orbit", note: "Planet, magic circle and swords", swatch: "radial-gradient(circle at 50% 40%,#e6a774 0 22%,#1d1d20 23% 60%,#0d0d0f)", Component: OrbitScene },
  { id: "off", name: "Off", note: "A plain, still background", swatch: "#131315", Component: null },
];

export const DEFAULT_SCENE = "ink";
export const sceneById = (id: string) => SCENES.find((s) => s.id === id) ?? SCENES.find((s) => s.id === DEFAULT_SCENE)!;
