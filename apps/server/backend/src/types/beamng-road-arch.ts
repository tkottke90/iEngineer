/**
 * Types for the BeamNG Road Architect track export (track.json).
 *
 * Inferred from a sample export. Fields whose contents were empty in the
 * sample (groups, junctions, placedGroups) are typed loosely.
 */

/** Lane index as a string key, e.g. "-2", "-1", "1", "2". Negative = left side. */
export type LaneKey = `${number}`;

export type LaneType = 'road_lane' | 'shoulder' | 'sidewalk' | 'island';

export type RoadClass = 'urban' | 'highway' | 'dirt';

export interface RoadLane {
  cornerDrop: number;
  cornerLatOff: number;
  heightL: number;
  heightR: number;
  isLeftSide: boolean;
  kerbWidth: number;
  type: LaneType;
  vStart: number;
  width: number;
}

/** Decal / mesh layer painted on a road profile (edge lines, markings, ...). */
export interface ProfileLayer {
  boxXLeft: number;
  boxXRight: number;
  boxYLeft: number;
  boxYRight: number;
  boxZLeft: number;
  boxZRight: number;
  doNotDelete: boolean;
  extentsH: number;
  extentsL: number;
  extentsW: number;
  fadeE: number;
  fadeS: number;
  frame: number;
  isDisplay: boolean;
  isHidden: boolean;
  isLeft: boolean;
  isPaint: boolean;
  isReverse: boolean;
  isSpanLong: boolean;
  jitter: number;
  lane: number;
  laneMax: number;
  laneMin: number;
  latOffset: number;
  mat: string;
  matDisplay: string;
  nMax: number;
  nMin: number;
  name: string;
  numCols: number;
  numRows: number;
  off: number;
  pos: number;
  rot: number;
  size: number;
  spacing: number;
  texLen: number;
  /** Observed values: 0, 1, 3, 4. */
  type: number;
  useWorldZ: boolean;
  vertOffset: number;
  width: number;
}

/** Properties of a profile other than its per-lane entries. */
export interface RoadProfileProperties {
  autoBankingFactor: number;
  blendLeftMat: string;
  blendLeftWidth: number;
  blendRightMat: string;
  blendRightWidth: number;
  centerlineMat: string;
  class: RoadClass;
  condition: number;
  conditionCenterline: boolean;
  conditionEdgesL: boolean;
  conditionEdgesR: boolean;
  conditionEndStopE: boolean;
  conditionEndStopS: boolean;
  conditionLaneMarkings: boolean;
  conditionSeed: number;
  continueLinesToEnd: boolean;
  dirtMat: string;
  edgeLineGapL: number;
  edgeLineGapR: number;
  edgeMatL: string;
  edgeMatR: string;
  endStopMatE: string;
  endStopMatS: string;
  fadeE: number;
  fadeS: number;
  gutterMargin: number;
  gutterMat: string;
  gutterWidth: number;
  isAutoBanking: boolean;
  isDeletable: boolean;
  isEdgeBlendL: boolean;
  isEdgeBlendR: boolean;
  isExtraWidth: boolean;
  isGutter: boolean;
  isGutterShow: boolean;
  isShowEdgeBlend: boolean;
  isStopDecalE: boolean;
  isStopDecalS: boolean;
  laneMarkingsMat: string;
  layers: ProfileLayer[];
  name: string;
  numPatches: number;
  numPotholes: number;
  stopGapE: number;
  stopGapS: number;
  /** Observed values: 0, 1, 2. */
  styleType: number;
}

/**
 * A road profile: the properties above plus lane entries keyed by lane index
 * ("-4".."-1", "1".."4"). Lane keys are optional; which exist depends on the profile.
 */
export type RoadProfile = RoadProfileProperties & {
  [K in LaneKey]?: RoadLane;
};

/** Per-lane numeric values on a node, keyed by lane index. */
export type LaneValueMap = Partial<Record<LaneKey, number>>;

export interface RoadNode {
  heightsL: LaneValueMap;
  heightsR: LaneValueMap;
  incircleRad: number;
  isAutoBanked: boolean;
  isLocked: boolean;
  offset: number;
  posX: number;
  posY: number;
  posZ: number;
  rot: number;
  widths: LaneValueMap;
}

export interface Road {
  bridgeArch: number;
  bridgeDepth: number;
  bridgeWidth: number;
  displayName: string;
  extraE: number;
  extraS: number;
  forceField: number;
  granFactor: number;
  groupIdx: Record<string, unknown>;
  isAllowTunnels: boolean;
  isArc: boolean;
  isBridge: boolean;
  isCivilEngRoads: boolean;
  isConformRoadToTerrain: boolean;
  isDisplayLaneInfo: boolean;
  isDisplayNodeNumbers: boolean;
  isDisplayNodeSpheres: boolean;
  isDisplayRefLine: boolean;
  isDisplayRoadOutline: boolean;
  isDisplayRoadSurface: boolean;
  isDrivable: boolean;
  isHidden: boolean;
  isJctRoad: boolean;
  isOverObject: boolean;
  isOverlay: boolean;
  isRigidTranslation: boolean;
  isVis: boolean;
  /** Road UUID. */
  name: string;
  nodes: RoadNode[];
  overlayMat: string;
  /** Copy of the profile the road uses. */
  profile: RoadProfile;
  protrudeE: number;
  protrudeS: number;
  radGran: number;
  radOffset: number;
  thickness: number;
  treatAsInvisibleInEdit: boolean;
  zOffsetFromRoad: number;
}

export interface RoadArchitectData {
  groups: Record<string, unknown>;
  junctions: Record<string, unknown>;
  mapName: string;
  placedGroups: Record<string, unknown>;
  profiles: RoadProfile[];
  roads: Road[];
}

/** Root of track.json. */
export interface BeamngRoadArchTrack {
  data: RoadArchitectData;
}
