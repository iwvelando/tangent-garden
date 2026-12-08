// The #704 fixtures, written by engine/threebody's
// research704_fixtures_test.go: long histories made for this research, and
// the shipped configurations run for longer.
import {
  configurationStudy,
  type ThreeBodyBodies,
  type ThreeBodyStudy,
} from "../threebody/model";
import {
  spaceConfigurationStudy,
  type SpaceStudy,
} from "../threebody/space-model";
import type { SpatialBodies } from "../threebody/spatial";

const rosette: ThreeBodyBodies = [
  {
    mass: 0.3333333333333333,
    position: { x: -0.9700043572546402, y: 0.24308752931200026 },
    velocity: { x: -0.2491628234128452, y: -0.24962647095712237 },
  },
  {
    mass: 0.3333333333333333,
    position: { x: 0.9700043572546402, y: -0.24308752931200026 },
    velocity: { x: -0.2791628234128452, y: -0.24962647095712237 },
  },
  {
    mass: 0.3333333333333333,
    position: { x: 0, y: 0 },
    velocity: { x: 0.5283256468256904, y: 0.49925294191424474 },
  },
];
const breaks: ThreeBodyBodies = [
  {
    mass: 0.3333333333333333,
    position: { x: -0.9700043572546402, y: 0.24308752931200026 },
    velocity: { x: -0.2441628234128452, y: -0.24962647095712237 },
  },
  {
    mass: 0.3333333333333333,
    position: { x: 0.9700043572546402, y: -0.24308752931200026 },
    velocity: { x: -0.2816628234128452, y: -0.24962647095712237 },
  },
  {
    mass: 0.3333333333333333,
    position: { x: 0, y: 0 },
    velocity: { x: 0.5258256468256904, y: 0.49925294191424474 },
  },
];
const band: ThreeBodyBodies = [
  {
    mass: 0.48,
    position: { x: -0.15, y: -0.0624 },
    velocity: { x: 0.026795, y: -0.894427 },
  },
  {
    mass: 0.48,
    position: { x: 0.15, y: -0.0624 },
    velocity: { x: 0.026795, y: 0.894427 },
  },
  {
    mass: 0.04,
    position: { x: 0, y: 1.4976 },
    velocity: { x: -0.64307, y: 0 },
  },
];
const shell: SpatialBodies = [
  {
    mass: 0.48,
    position: { x: -0.175, y: -0.019132, z: -0.049212 },
    velocity: { x: 0.033029, y: -0.828079, z: 0 },
  },
  {
    mass: 0.48,
    position: { x: 0.175, y: -0.019132, z: -0.049212 },
    velocity: { x: 0.033029, y: 0.828079, z: 0 },
  },
  {
    mass: 0.04,
    position: { x: 0, y: 0.45918, z: 1.18108 },
    velocity: { x: -0.792694, y: 0, z: 0 },
  },
];
const polar: SpatialBodies = [
  {
    mass: 0.495,
    position: { x: -0.2625, y: 0, z: -0.013 },
    velocity: { x: 0.008771, y: -0.485504, z: 0 },
  },
  {
    mass: 0.495,
    position: { x: 0.2625, y: 0, z: -0.013 },
    velocity: { x: 0.008771, y: 0.485504, z: 0 },
  },
  {
    mass: 0.01,
    position: { x: 0, y: 0, z: 1.287 },
    velocity: { x: -0.868287, y: 0, z: 0 },
  },
];
const moon: SpatialBodies = [
  {
    mass: 3e-6,
    position: { x: 0.999967371, y: 0, z: 0 },
    velocity: { x: 0, y: 0.99955628, z: -3.9679e-5 },
  },
  {
    mass: 3.7e-8,
    position: { x: 1.002396278, y: 0, z: 0 },
    velocity: { x: 0, y: 1.035728009, z: 0.0032172 },
  },
  {
    mass: 0.999996963,
    position: { x: -3.037e-6, y: 0, z: 0 },
    velocity: { x: 0, y: -3.037e-6, z: 0 },
  },
];

const turned = (yaw: number, pitch: number, zoom = 1) => ({
  yaw,
  pitch,
  zoom,
  panX: 0,
  panY: 0,
});
export type Fixture = {
  id: string;
  title: string;
  note: string;
  planar?: ThreeBodyStudy;
  spatial?: SpaceStudy;
};
const eight = configurationStudy("figure-eight");
const inclined = spaceConfigurationStudy("inclined-triple");
export const fixtures: Fixture[] = [
  {
    id: "rosette",
    title: "A figure-eight turns into a rosette",
    note: "2D, 500 time units: the figure-eight, body 1 nudged by 0.02. It keeps its eight while the eight turns.",
    planar: {
      ...eight,
      bodies: rosette,
      duration: 500,
      speed: 12,
      trail: "whole",
      ghost: true,
      weight: "fine",
    },
  },
  {
    id: "band",
    title: "A distant companion weaves a band",
    note: "2D, 500: a light body's ellipse turns slowly about a pair, orbit after orbit.",
    planar: {
      ...configurationStudy("hierarchical"),
      bodies: band,
      duration: 500,
      speed: 15,
      trail: "whole",
      ghost: true,
      weight: "fine",
    },
  },
  {
    id: "breaks",
    title: "An eight that lasts four hundred, then breaks",
    note: "2D, 520: nudged by 0.025 it dances for about 440 time units, then throws a body out.",
    planar: {
      ...eight,
      bodies: breaks,
      duration: 520,
      speed: 12,
      trail: "window",
      window: 12,
      ghost: true,
      framing: "close",
      weight: "fine",
    },
  },
  {
    id: "twisted",
    title: "The twisted eight, three times as long",
    note: "3D, 300: the shipped preset with only its duration raised. Its tipping plane opens into a flower.",
    spatial: {
      ...spaceConfigurationStudy("twisted-eight"),
      duration: 300,
      speed: 10,
      trail: "whole",
      ghost: true,
      weight: "fine",
      view: turned(2.1, 0.9, 2),
    },
  },
  {
    id: "shell",
    title: "A woven shell",
    note: "3D, 600: a light body on a tilted orbit about a pair; its plane turns and weaves a shell.",
    spatial: {
      ...inclined,
      bodies: shell,
      duration: 600,
      speed: 15,
      trail: "whole",
      ghost: true,
      plane: false,
      framing: "whole",
      weight: "fine",
      view: turned(0.6, 0.5, 1.9),
    },
  },
  {
    id: "polar",
    title: "A woven shell over the pole",
    note: "3D, 900: the same over the poles of a stretched pair.",
    spatial: {
      ...inclined,
      bodies: polar,
      duration: 900,
      speed: 20,
      trail: "whole",
      ghost: true,
      plane: false,
      framing: "whole",
      weight: "fine",
      view: turned(0.6, 0.5, 1.9),
    },
  },
  {
    id: "inclined",
    title: "The inclined triple, ten times as long",
    note: "3D, 1,000: the shipped preset. The pair's orbit tips and stretches seven times.",
    spatial: {
      ...inclined,
      duration: 1000,
      speed: 8,
      ghost: false,
      window: 2.5,
    },
  },
  {
    id: "moon",
    title: "The Earth, the Moon and the Sun",
    note: "3D, 240 (38 years), following the Earth and the Moon. Refused today: the Moon is too light and too close.",
    spatial: {
      ...inclined,
      bodies: moon,
      duration: 240,
      speed: 2,
      trail: "window",
      window: 20,
      ghost: false,
      plane: true,
      framing: "pair",
      view: turned(0.6, 0.25, 1.3),
    },
  },
];
// The heaviest the research limits admit: Burrau's problem in space for
// 10,000, whose kept steps nearly fill the memory allowed.
export const heaviest: Fixture = {
  id: "heaviest",
  title: "Burrau's problem, lifted, for 10,000",
  note: "3D: the costliest history that still fits, to stop part way. Nothing to see.",
  spatial: {
    ...spaceConfigurationStudy("spatial-pythagorean"),
    duration: 10000,
    speed: 100,
    trail: "window",
    window: 20,
    ghost: false,
  },
};
