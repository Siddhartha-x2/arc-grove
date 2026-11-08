import type { ComponentType } from "react";
import { InkScene } from "./Ink";
import { OrbitScene } from "./Orbit";
import { FlameScene } from "./Flame";
import { HeavenScene } from "./Heaven";
import { SealScene } from "./Seal";
import { SwordsScene } from "./Swords";
import { TwinScene } from "./Twin";
import { VoidScene } from "./Void";

/** Animated scenes for the conversation area. Add a new one here and it appears in the picker. */
export type { SceneProps } from "./engine";
import type { SceneProps } from "./engine";
export type SceneInfo = { id: string; name: string; short: string; note: string; swatch: string; Component: ComponentType<SceneProps> | null };

export const SCENES: SceneInfo[] = [
  { id: "ink", name: "Ink and steel", short: "Ink", note: "A swordsman under a copper moon", swatch: "linear-gradient(160deg,#2a2a30,#0c0c0e 60%,#c0623a)", Component: InkScene },
  { id: "orbit", name: "Arcane orbit", short: "Orbit", note: "Planet, magic circle and swords", swatch: "radial-gradient(circle at 50% 40%,#e6a774 0 22%,#1d1d20 23% 60%,#0d0d0f)", Component: OrbitScene },
  { id: "swords", name: "Ten thousand swords", short: "Swords", note: "A host of blades and a falling great sword", swatch: "radial-gradient(circle at 50% 15%,#8fe3ff 0 8%,#3d6aa8 9% 30%,#08111f)", Component: SwordsScene },
  { id: "heaven", name: "Heaven-splitting sword", short: "Heaven", note: "A painted storm parted by light", swatch: "linear-gradient(90deg,#2b5aa0,#cfe6ff 45%,#ffffff 50%,#cfe6ff 55%,#2b5aa0)", Component: HeavenScene },
  { id: "twin", name: "Twin dragons", short: "Twin", note: "Silver and gold chasing a flaming pearl", swatch: "linear-gradient(135deg,#d7e1ef 0 30%,#14112e 31% 69%,#f2c45a 70%)", Component: TwinScene },
  { id: "flame", name: "Silver dragon, golden flame", short: "Flame", note: "A dragon coiled round a dark moon", swatch: "radial-gradient(circle at 55% 45%,#05040a 0 28%,#ffd36a 29% 33%,#2a1838 34%)", Component: FlameScene },
  { id: "seal", name: "Celestial seal", short: "Seal", note: "Jade discs and golden spirits", swatch: "radial-gradient(circle,#fff2c2 0 8%,#3a62d6 9% 35%,#f2c45a 36% 39%,#0a1238 40%)", Component: SealScene },
  { id: "void", name: "Void orb", short: "Void", note: "A galaxy held in a dark orb", swatch: "radial-gradient(circle at 50% 50%,#1a2558 0 30%,#dcd2ff 31% 35%,#1b1430 36%)", Component: VoidScene },
  { id: "off", name: "No backdrop", short: "None", note: "Just ARC's presence (default)", swatch: "#131315", Component: null },
];

export const DEFAULT_SCENE = "off";
export const sceneById = (id: string) => SCENES.find((s) => s.id === id) ?? SCENES.find((s) => s.id === DEFAULT_SCENE)!;
